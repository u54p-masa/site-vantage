// ai-ipc.ts と ipc.ts の AI の配線(詳細設計 §15.1.4・§15.9.1)。Backend は偽の IVION の上の実物、AiService は偽の推論の口と
// 偽の PinSource(Backend が渡す SiteSession の代わり)で動かし、受け口は偽の ipcMain に登録して信頼できる送り手として呼ぶ。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerAiIpc } from '../../../src/main/ai/ai-ipc.ts';
import type { AiBackendHooks, AiService } from '../../../src/main/ai/ai-service.ts';
import { LabelRepository, zlibZip } from '../../../src/main/ai/label-repository.ts';
import { LocalProvider } from '../../../src/main/ai/provider/local-provider.ts';
import type { RecordRead } from '../../../src/main/ai/inference-record.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { AI_CHANNELS as C, AI_EVENTS, type LabelSaveRequest } from '../../../src/shared/ai-api.ts';
import { encodeLabelPoints } from '../../../src/shared/label-codec.ts';
import { loggedIn, makeBackend } from '../backend-harness.ts';
import { fakeIpcMain } from '../fake-electron.ts';
import { useTmp } from '../helpers.ts';
import { jwt } from '../ivion-fake.ts';
import { FakeAdmin, imageRow, makeService, segmentReq } from './ai-service-harness.ts';
import { FakeProvider } from './fake-provider.ts';
import { manifestValue, probeValue, recordValue } from './install-fixtures.ts';
import { clientFail, makeHarness, ok } from './process-fakes.ts';

// 切り出しの結果のまとめ(face-merge.ts の実物)は重く、並べて流すと既定の 5 秒を超えうる。
vi.setConfig({ testTimeout: 120_000 });

const tmp = useTmp();

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** 受け口を偽の ipcMain に登録し、信頼できる送り手として呼ぶ口を返す。 */
function ipcFor(service: AiService) {
  const { ipcMain, routes } = fakeIpcMain();
  const mainFrame = { url: 'app://site-vantage/index.html' };
  const contents = { mainFrame } as unknown as WebContents;
  registerAiIpc(ipcMain, () => contents, service);
  return (channel: string, ...args: unknown[]): Promise<unknown> => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent, ...args);
}

/** Backend に AiService をつなぐ口(開いたサイトの PinSource は偽に替える)。 */
function hooksOf(made: ReturnType<typeof makeService>): AiBackendHooks {
  const { service, site } = made;
  return {
    siteOpened: (s) => service.siteOpened({ ...s, source: site.source }),
    siteClosed: () => service.siteClosed(),
    sessionLost: () => service.sessionLost(),
    instanceRemoved: (url) => service.instanceRemoved(url),
    settingsChanged: () => service.settingsChanged(),
  };
}

const prepare = (handle: number) => ({ handle, method: 'word', text: 'chair', count: 1 });

describe('UT-1773 ai:prepare と ai:segment-pano は開いたサイトでない取り回し番号を aborted にする', () => {
  it('閉じた後・開き直した後の古い番号は aborted で推論の口へ送らず、一覧に無い画像 ID は invalidArgument', async () => {
    const made = makeService({ provider: new FakeProvider({ script: () => 'hold' }) });
    made.service.siteClosed();
    const m = makeBackend(tmp(), {}, { ai: hooksOf(made) });
    loggedIn(m);
    await m.b.sitesList();
    const call = ipcFor(made.service);
    const { handle: h1 } = await m.b.siteOpen(7);
    m.b.siteClose();
    const aborted = { ok: false, error: { kind: 'aborted' } };
    expect(await call(C.prepare, prepare(h1))).toEqual(aborted);
    expect(await call(C.segmentPano, segmentReq({ handle: h1 }))).toEqual(aborted);
    const { handle: h2 } = await m.b.siteOpen(8);
    expect(h2).not.toBe(h1);
    expect(await call(C.prepare, prepare(h1))).toEqual(aborted);
    expect(await call(C.segmentPano, segmentReq({ handle: h1 }))).toEqual(aborted);
    expect(made.provider.submitted).toEqual([]);
    expect(made.provider.capabilityCalls).toEqual([]);
    expect(await call(C.segmentPano, segmentReq({ handle: h2, imageId: 999 }))).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(made.provider.submitted).toEqual([]);
    // 形の違う引数は AiService へ渡さない。
    expect(await call(C.prepare, { ...prepare(h2), extra: 1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  });
});

describe('UT-1774 サイトを閉じる・ログイン状態を失うと実行を取り消す', () => {
  const triggers: readonly [string, (m: ReturnType<typeof makeBackend>) => Promise<unknown> | void][] = [
    ['a site:close', (m) => m.b.siteClose()],
    ['b ログアウト', (m) => m.b.authLogout()],
    [
      'c 更新の拒否で未ログインになる',
      async (m) => {
        // 期限の近いアクセストークンにして次の要求で更新させ、偽の IVION が 401 で拒む。
        const now = Math.floor(Date.now() / 1000);
        m.b.setTokensForTest('https://x.example/iv', { accessToken: jwt({ exp: now + 10, iat: now }), refreshToken: 'r' });
        await m.b.sitesList().catch(() => undefined);
      },
    ],
  ];

  it.each(triggers)('%s は .nvr の取得の signal を切り、ジョブに cancel を送り、ai:segment-pano が aborted', async (_label, trigger) => {
    for (const stage of ['fetch', 'job'] as const) {
      const made = makeService({ provider: new FakeProvider({ script: () => 'hold' }) });
      made.service.siteClosed();
      const m = makeBackend(tmp(), { refresh_access_token: () => new Response('', { status: 401 }) }, { ai: hooksOf(made) });
      loggedIn(m);
      await m.b.sitesList();
      const call = ipcFor(made.service);
      const { handle } = await m.b.siteOpen(7);
      made.site.control.holdFetch = stage === 'fetch';
      const segment = call(C.segmentPano, segmentReq({ handle }));
      if (stage === 'fetch') await vi.waitFor(() => expect(made.site.signals).toHaveLength(1));
      else await vi.waitFor(() => expect(made.provider.heldJobs()).toHaveLength(1));
      await trigger(m);
      expect(await segment, stage).toEqual({ ok: false, error: { kind: 'aborted' } });
      if (stage === 'fetch') expect(made.site.signals[0]!.aborted).toBe(true);
      else expect(made.provider.cancelled).toEqual([made.provider.submitted[0]!.requestId]);
      if (_label.startsWith('c')) expect(m.events.at(-1)).toMatchObject({ state: 'loggedOut', reason: 'refreshRejected' });
    }
  });
});

describe('UT-1778 どの戻りにも鍵・ポート・pid・導入先のパス・token・画像・署名付き URL が無い', () => {
  it('導入から labels:delete までの戻り・知らせ・console に目印が無い', async () => {
    vi.useFakeTimers();
    const consoleCalls: unknown[] = [];
    for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) vi.spyOn(console, method).mockImplementation((...a: unknown[]) => void consoleCalls.push(a));
    const root = tmp();
    const key = Buffer.alloc(32, 0x5c);
    const TOKEN = 'hf_MARKTOKEN123';
    const SIGNED = 'https://cdn.example/b?sig=MARK_SIGNED_URL';
    const h = makeHarness(root, { randomBytes: () => key });
    h.ready = { ...h.ready, port: 50999, pid: 31337 };
    const okRecord: RecordRead = { state: 'ok', record: recordValue() };
    const provider = new LocalProvider({ process: h.process, probe: async () => ({ kind: 'ok', result: probeValue() }), record: () => okRecord, manifest: () => manifestValue() });
    const admin = new FakeAdmin();
    admin.install.mockRejectedValueOnce(Object.assign(new Error(`${root}\\versions ${TOKEN}`), { kind: 'inference', reason: 'envFailed' }));
    const storage = new MemoryStorageProvider({ guarantee: 'A' });
    const made = makeService({
      provider: provider as unknown as FakeProvider,
      admin,
      images: [imageRow(10, { file_url: SIGNED }), imageRow(11)],
      deps: { labels: new LabelRepository(storage) },
    });
    const call = ipcFor(made.service);
    const returned: unknown[] = [];
    const run = async (channel: string, ...args: unknown[]): Promise<unknown> => {
      const r = await call(channel, ...args);
      returned.push(r);
      return r;
    };
    made.service.start();
    await vi.advanceTimersByTimeAsync(0);
    await run(C.install, 'install');
    admin.progress({ stage: 'env', done: 0, total: 1, failure: 'envFailed' });
    await run(C.tokenSet, TOKEN);
    await run(C.status);
    await run(C.panoramas, 1);
    await run(C.prepare, prepare(1));
    // 切り出し: 成功・飛ばし(面 3 の badFormat)・推論の部品の異常(署名の誤り)。
    let n = 0;
    h.script.segment = async (_c, req) => {
      n++;
      if (n === 3) return clientFail('response');
      return ok({ requestId: req.requestId, tier: 2, precision: 'bf16', faces: Array.from({ length: 6 }, (_, i) => ({ face: i, status: n === 2 && i === 3 ? 'badFormat' : 'ok', objects: [], boxesInvalid: 0, boxesOverLimit: 0 })) });
    };
    for (const requestId of [1, 2, 3]) {
      const r = run(C.segmentPano, segmentReq({ requestId }));
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(1_000);
      await r;
    }
    await run(C.cloudVersion, 1, [1]);
    const points = await encodeLabelPoints([{ dataset: 1, nodes: [{ name: 'r0', indices: Uint32Array.from([0, 2, 4]) }] }], zlibZip);
    const record: LabelSaveRequest['record'] = {
      schemaVersion: 1, name: 'A', color: 0, createdAt: '2026-11-03T10:00:00.000Z', method: 'word', prompt: 'chair', samPrompt: 'chair', models: [{ id: 'sam3.1', revision: 'r' }], tier: 2, precision: 'bf16', form: 'native',
      conditions: { radius: 15, ratio: 0.5, threshold: 0.5 }, panoramas: [{ imageId: 10, radius: 15 }], skipped: {}, datasets: { '1': null }, pointCount: 3, bounds: { min: [0, 0, 0], max: [1, 1, 1] },
    };
    const saved = (await run(C.labelsSave, { handle: 1, record, points, replaceId: null })) as { ok: boolean; value: { id: string } };
    expect(saved.ok).toBe(true);
    await run(C.labelsList, 1);
    await run(C.labelsLoad, 1, saved.value.id);
    await run(C.labelsRename, 1, saved.value.id, 'B');
    await run(C.labelsDelete, 1, saved.value.id);

    // 戻りの形の確かめ(成功・飛ばし・異常が揃っている)。
    const segs = returned.filter((r): r is { ok: boolean; error?: { kind: string } } => typeof r === 'object' && r !== null && 'ok' in r);
    expect(segs.some((r) => r.ok === false && r.error?.kind === 'skipped')).toBe(true);
    expect(segs.some((r) => r.ok === false && r.error?.kind === 'inference')).toBe(true);
    expect(h.process.state()).toBe('failed');

    // バイナリは長さだけにして直列化する。
    const flat = (v: unknown): unknown => (v instanceof Uint8Array ? { byteLength: v.byteLength } : Array.isArray(v) ? v.map(flat) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, flat(x)])) : v);
    const text = JSON.stringify([returned.map(flat), made.sent.map(flat), consoleCalls.map(flat)]);
    expect(made.sent.some((e) => e.channel === AI_EVENTS.changed)).toBe(true);
    expect(made.sent.some((e) => e.channel === AI_EVENTS.installProgress)).toBe(true);
    for (const mark of [key.toString('hex'), key.toString('base64'), '50999', '31337', root, TOKEN, 'MARK_SIGNED_URL', 'versions']) expect(text, mark).not.toContain(mark);
    // 生の鍵のバイト列はバイナリの戻りにも無い。
    for (const r of returned.flatMap((x) => Object.values((x as { value?: unknown }).value ?? {}))) if (r instanceof Uint8Array) expect(Buffer.from(r).includes(key)).toBe(false);
  });
});

describe('ai-ipc の引数の確かめ(WhiteBox)', () => {
  it('形の違う引数はどの口も invalidArgument で AiService へ渡さず、正しい引数は渡す', async () => {
    const made = makeService();
    const admin = made.admin as FakeAdmin;
    const call = ipcFor(made.service);
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    const cases: [string, unknown[]][] = [
      [C.install, ['other']],
      [C.installConsent, [['a', 'a'], true]],
      [C.installConsent, [['a'], 'yes']],
      [C.tokenSet, ['short']],
      [C.panoramas, [0]],
      [C.prepare, [{ handle: 1 }]],
      [C.segmentPano, [{ ...segmentReq(), threshold: 0.12 }]],
      [C.cancel, [0]],
      [C.cloudVersion, [1, 'x']],
      [C.labelsList, ['1']],
      [C.labelsLoad, [1, '']],
      [C.labelsSave, [{ handle: 1 }]],
      [C.labelsRename, [1, 'L', '  ']],
      [C.labelsDelete, [1, 'x'.repeat(129)]],
    ];
    for (const [channel, args] of cases) expect(await call(channel, ...args), channel).toEqual(bad);
    expect(admin.install).not.toHaveBeenCalled();
    expect(admin.consent).not.toHaveBeenCalled();
    expect(admin.tokenSet).not.toHaveBeenCalled();
    expect(made.labels.load).not.toHaveBeenCalled();
    expect(await call(C.installConsent, ['a'], true)).toEqual({ ok: true, value: undefined });
    expect(admin.consent).toHaveBeenCalledWith(['a'], true);
    expect(await call(C.installCancel)).toEqual({ ok: true, value: undefined });
    expect(await call(C.tokenClear)).toEqual({ ok: true, value: undefined });
    expect(await call(C.cancel, 5)).toEqual({ ok: true, value: undefined });
    expect(await call(C.labelsRename, 1, 'L', ' B ')).toEqual({ ok: true, value: undefined });
    expect(made.labels.rename).toHaveBeenCalledWith({ instanceUrl: 'https://x.example', siteId: 42 }, 'L', 'B');
  });
});

describe('UT-2802 ai:install の源と continueOlder の検証、ai:open-guide', () => {
  it('源は省けば file、bundled・file は渡り、他は invalidArgument。ai:open-guide は AiService の値を返す', async () => {
    const openGuide = vi.fn(async () => ({ ok: true as const, value: { opened: 'folder' as const } }));
    const made = makeService({ deps: { openGuide } });
    const admin = made.admin as FakeAdmin;
    const call = ipcFor(made.service);
    const done = { ok: true, value: undefined };
    expect(await call(C.install, 'install')).toEqual(done);
    expect(await call(C.install, 'install', 'bundled')).toEqual(done);
    expect(await call(C.install, 'update', 'file')).toEqual(done);
    expect(await call(C.install, 'continueOlder')).toEqual(done);
    expect(admin.install.mock.calls).toEqual([
      ['install', 'file'],
      ['install', 'bundled'],
      ['update', 'file'],
      ['continueOlder', 'file'],
    ]);
    const bad = { ok: false, error: { kind: 'invalidArgument' } };
    expect(await call(C.install, 'install', 'zip')).toEqual(bad);
    expect(await call(C.install, 'install', 1)).toEqual(bad);
    expect(admin.install).toHaveBeenCalledTimes(4);
    expect(await call(C.openGuide)).toEqual({ ok: true, value: { opened: 'folder' } });
    expect(openGuide).toHaveBeenCalledTimes(1);
  });
});

describe('UT-7911 ai:open-install-log(詳細設計 §15.5.8)', () => {
  it('ログの場所を LocalAdmin に問い、在れば showInstallLog に渡す。無ければ notFound、口が無ければ unsupported', async () => {
    const shown: string[] = [];
    const admin = new FakeAdmin();
    let path: string | null = '/root/logs/install-20261107-000000.log';
    Object.assign(admin, { installLogPath: () => path });
    const made = makeService({ admin, deps: { showInstallLog: (p) => void shown.push(p) } });
    const call = ipcFor(made.service);
    expect(await call(C.openInstallLog)).toEqual({ ok: true, value: undefined });
    expect(shown).toEqual(['/root/logs/install-20261107-000000.log']);
    path = null;
    expect(await call(C.openInstallLog)).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(shown).toHaveLength(1);
    // 口が無い(main.ts が渡さない・LocalAdmin が場所を返せない・remote)。
    expect(await ipcFor(makeService({ admin }).service)(C.openInstallLog)).toEqual({ ok: false, error: { kind: 'unsupported' } });
    expect(await ipcFor(makeService({ deps: { showInstallLog: () => undefined } }).service)(C.openInstallLog)).toEqual({ ok: false, error: { kind: 'unsupported' } });
    expect(await ipcFor(makeService({ admin: null, deps: { showInstallLog: () => undefined } }).service)(C.openInstallLog)).toEqual({ ok: false, error: { kind: 'unsupported' } });
  });
});

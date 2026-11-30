// test-hooks.ts(詳細設計 §3.4)。配線は main.ts を実物のまま偽の electron の上で読み込んで確かめる。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, get as httpGet } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cloudKey, objectPath } from '../../src/main/cache/cache-key.ts';
import { CacheService } from '../../src/main/cache/cache-service.ts';
import { ReadGate } from '../../src/main/node-fetcher.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import { RENDERER_MESH_LAYER_EXPRESSION, RENDERER_MESH_RUN_EXPRESSION, RENDERER_MESH_TILED_LAYER_EXPRESSION, RENDERER_MESH_TILED_RUN_EXPRESSION } from '../../src/shared/test-probe.ts';
import { InferenceTraffic, IpcLog, SecretLedger, watchInferenceKey, TEST_CENTER_LAYOUT_ENV, TEST_HOOKS_ENV, TEST_HOOKS_GLOBAL, TEST_STORAGE_ENV, TEST_STORAGE_GRACE_ENV, TestClock, createTestHooks, installTestHooks, readTestOptions, secretMark, testHooksEnabled, type TestHookDeps, type TestHooks } from '../../src/main/test-hooks.ts';
import { TOKENS_FILE } from '../../src/main/token-store.ts';
import { health, translate } from '../../src/main/ai/inference-client.ts';
import { inferenceRoot, sidecarCommand } from '../../src/main/ai/inference-paths.ts';
import type { RunCommand } from '../../src/main/ai/listen-check.ts';
import { signResponse } from '../../src/main/ai/hmac.ts';
import { runProbeCommand } from '../../src/main/ai/provider/local-provider.ts';
import { FakeAdmin } from './ai/ai-service-harness.ts';
import { FakeProvider } from './ai/fake-provider.ts';
import { probeValue } from './ai/install-fixtures.ts';
import { healthValue } from './ai/process-fakes.ts';
import { ok } from '../../src/shared/result.ts';
import { RENDERER_AI_RUN_EXPRESSION, RENDERER_AI_WORK_FILES_EXPRESSION, RENDERER_BUDGET_EXPRESSION, RENDERER_CAD_CONVERT_EXPRESSION, RENDERER_FRAME_TIMES_EXPRESSION, RENDERER_HIDE_VOLUME_EXPRESSION, RENDERER_MASK_EXPRESSION, RENDERER_OVERLAP_EXPRESSION, RENDERER_PLATE_RUN_EXPRESSION, RENDERER_VOLUME_EXPRESSION } from '../../src/shared/test-probe.ts';
import { MARK, NODE_COMPRESSED, NODE_PLAIN, makeBackend, secretRoutes } from './backend-harness.ts';
import { bootMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch, json, jwt } from './ivion-fake.ts';

const tmp = useTmp();
const USER_DATA = 'SITE_VANTAGE_TEST_USER_DATA';
const NO_ENCRYPTION = 'SITE_VANTAGE_TEST_NO_ENCRYPTION';
const LOOPBACK = 'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP';
const hooksGlobal = () => (globalThis as unknown as Record<string, TestHooks | undefined>)[TEST_HOOKS_GLOBAL];
const unset = (name: string) => vi.stubEnv(name, undefined as unknown as string);

beforeEach(() => {
  for (const n of [TEST_HOOKS_ENV, USER_DATA, NO_ENCRYPTION, LOOPBACK, TEST_STORAGE_ENV, TEST_STORAGE_GRACE_ENV]) unset(n);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mandate = { 'mandate/request': () => json({ authorization_token: 'a', exchange_token: 'e', expiration: Math.floor(Date.now() / 1000) + 600 }), 'mandate/validate': () => json({}) };
const settingsInfo = async (fake: Awaited<ReturnType<typeof bootMain>>) => ((await fake.invoke('settings:get')) as { value: { encryptionAvailable: boolean } }).value;

describe('testHooksEnabled', () => {
  it('UT-190 差し込み口は 3 条件がすべて成り立つときだけ有効', () => {
    for (const build of [true, false]) {
      for (const packaged of [true, false]) {
        for (const env of [{ [TEST_HOOKS_ENV]: '1' }, {}]) {
          const expected = build && !packaged && TEST_HOOKS_ENV in env;
          expect(testHooksEnabled(build, packaged, env), JSON.stringify([build, packaged, env])).toBe(expected);
        }
      }
    }
    for (const v of ['0', 'true', '', '1 ', ' 1']) expect(testHooksEnabled(true, false, { [TEST_HOOKS_ENV]: v }), v).toBe(false);
  });
});

describe('readTestOptions', () => {
  it('環境変数を読む', () => {
    const none = { cacheGbBytes: null, storage: null, storageGraceMs: null, inferenceCommand: null, inferenceBundle: null, centerLayout: null };
    expect(readTestOptions({})).toEqual({ userData: null, noEncryption: false, allowLoopbackHttp: false, ...none });
    expect(readTestOptions({ [USER_DATA]: '', [NO_ENCRYPTION]: '0', [LOOPBACK]: '0' })).toEqual({ userData: null, noEncryption: false, allowLoopbackHttp: false, ...none });
    expect(readTestOptions({ [USER_DATA]: '/d', [NO_ENCRYPTION]: '1', [LOOPBACK]: '1' })).toEqual({ userData: '/d', noEncryption: true, allowLoopbackHttp: true, ...none });
    for (const kind of ['memory-a', 'memory-b', 'unknown']) expect(readTestOptions({ [TEST_STORAGE_ENV]: kind }).storage).toBe(kind);
    for (const kind of ['local', 'MEMORY-A', '']) expect(readTestOptions({ [TEST_STORAGE_ENV]: kind }).storage, kind).toBeNull();
    expect(readTestOptions({ [TEST_STORAGE_GRACE_ENV]: '1000' }).storageGraceMs).toBe(1000);
    expect(readTestOptions({ [TEST_STORAGE_GRACE_ENV]: '0' }).storageGraceMs).toBe(0);
    for (const v of ['', '-1', '1.5', 'x']) expect(readTestOptions({ [TEST_STORAGE_GRACE_ENV]: v }).storageGraceMs, v).toBeNull();
    // 同梱の配布物の置き場(詳細設計 §15.5.6)。
    expect(readTestOptions({ SITE_VANTAGE_TEST_INFERENCE_BUNDLE: '/b' }).inferenceBundle).toBe('/b');
    expect(readTestOptions({ SITE_VANTAGE_TEST_INFERENCE_BUNDLE: '' }).inferenceBundle).toBeNull();
  });
});

describe('UT-6507 readTestOptions は SITE_VANTAGE_TEST_CENTER_LAYOUT が legacy か default のときだけ centerLayout に入れる', () => {
  it('UT-6507 legacy・default・空・other は legacy・default・null・null', () => {
    expect(TEST_CENTER_LAYOUT_ENV).toBe('SITE_VANTAGE_TEST_CENTER_LAYOUT');
    expect(readTestOptions({ [TEST_CENTER_LAYOUT_ENV]: 'legacy' }).centerLayout).toBe('legacy');
    expect(readTestOptions({ [TEST_CENTER_LAYOUT_ENV]: 'default' }).centerLayout).toBe('default');
    expect(readTestOptions({ [TEST_CENTER_LAYOUT_ENV]: '' }).centerLayout).toBeNull();
    expect(readTestOptions({ [TEST_CENTER_LAYOUT_ENV]: 'other' }).centerLayout).toBeNull();
    expect(readTestOptions({}).centerLayout).toBeNull();
  });
});

const NO_STATS = { mainQueuedBytes: 0, completedRequests: 0, decompressedCount: 0 };
const HOOK_NAMES = [
  'ai', 'aiRun', 'aiWorkFiles', 'allowlist', 'bimLayer', 'bimRun', 'blocked', 'cacheStats', 'cadConvert', 'failNextDbWrite', 'frameTimes', 'hideVolume', 'ipcLog', 'mask', 'maskService', 'maskServiceKill', 'memoryBudget', 'meshLayer', 'meshRun', 'meshTiledLayer', 'meshTiledRun', 'overlap', 'plateRun',
  'plates', 'secretProbe', 'setTokens', 'storageFault', 'storageRecover', 'storageStats', 'takeOpenedUrls', 'tokenStats', 'viewerStats', 'volumeResult',
];
const NO_MODEL3D_STATS = { writers: 0, copies: 0, watches: 0, recovered: { runs: 0, removed: 0, completed: 0 } };

const ZERO = { hits: 0, fetches: 0, writes: 0, evictions: 0, corrupt: 0, usedBytes: 0 };
const NO_CACHE_STATS = { cloud: ZERO, pano: ZERO };

/** createTestHooks の依存(実物の SecretLedger・IpcLog・OriginAllowlist と、Backend の口だけの偽物)。 */
const NO_PLATES = { run: { state: 'none', stage: null }, submitted: { plateDetect: 0, vlm: 0, ocr: 0 }, lanesMax: { gpu: 0, cpu: 0 }, work: { files: 0, bytes: 0 }, db: null, commits: 0 };

function hookDeps(over: Partial<TestHookDeps> = {}): TestHookDeps {
  const ledger = new SecretLedger();
  return {
    backend: { setTokensForTest: vi.fn(), refreshInfoForTest: vi.fn(() => null), readStatsForTest: () => NO_STATS, cacheStatsForTest: () => NO_CACHE_STATS },
    guard: { blockedCount: 0 },
    allowlist: new OriginAllowlist(),
    opened: [],
    ledger,
    log: new IpcLog(ledger),
    readRenderer: async () => null,
    readVolume: async () => null,
    storage: {
      faulty: { setRule: vi.fn(), status: async () => ({ type: 'memory', state: 'ready', placementsWritable: true, libraryWritable: true, maxFileBytes: 1, freeBytes: null, cachesLocally: false, guarantee: 'A' }) },
      model3d: { statsForTest: () => NO_MODEL3D_STATS, recoverNow: async () => ({ removed: 0, completed: 0 }) },
      clock: new TestClock(),
      graceMs: null,
    },
    ai: { provider: { kind: 'local', state: () => ({ state: 'stopped' }) }, process: null, admin: null, traffic: new InferenceTraffic() },
    readRendererAi: async () => null,
    plates: { probe: async () => NO_PLATES, failNextDbWrite: async () => ({ ok: true, value: undefined }) },
    ...over,
  };
}

describe('createTestHooks', () => {
  it('口を渡し、値を読み返さない', () => {
    const backend = { setTokensForTest: vi.fn(), refreshInfoForTest: vi.fn(() => null), readStatsForTest: () => NO_STATS, cacheStatsForTest: () => NO_CACHE_STATS };
    const hooks = createTestHooks(hookDeps({ backend, guard: { blockedCount: 3 }, opened: ['u'] }));
    // allowlist は実物で、遮断 0。
    expect(hooks.setTokens('https://x', { accessToken: 'a' })).toBeUndefined();
    expect(backend.setTokensForTest).toHaveBeenCalledWith('https://x', { accessToken: 'a' });
    expect(hooks.blocked()).toBe(3);
    expect(hooks.takeOpenedUrls()).toEqual(['u']);
    expect(hooks.takeOpenedUrls()).toEqual([]);
    const target = {};
    installTestHooks(target, hooks);
    expect((target as Record<string, unknown>)[TEST_HOOKS_GLOBAL]).toBe(hooks);
  });
});

describe('main.ts の差し込み口の配線', () => {
  it('UT-191 無効のときは口を何も置かず、既定のブラウザを開く', async () => {
    const f = fakeFetch(mandate);
    const fake = await bootMain({ buildFlag: false, userData: tmp(), fetch: f.fetch });
    expect(hooksGlobal()).toBeUndefined();
    const added = (await fake.invoke('instances:add', 'https://x.example')) as { value: { id: string } };
    await fake.invoke('instances:select', added.value.id);
    expect(await fake.invoke('auth:start')).toEqual({ ok: true, value: undefined });
    expect(fake.shell.openExternal).toHaveBeenCalledOnce();
    await fake.invoke('auth:cancel');
  });

  it.each([
    ['ビルドが偽', false, true],
    ['環境変数が無い', true, false],
  ])('UT-192 環境変数の口は差し込み口が無効なら効かない(%s)', async (_name, buildFlag, hooksEnv) => {
    if (hooksEnv) vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv(USER_DATA, join(tmp(), 'custom'));
    vi.stubEnv(NO_ENCRYPTION, '1');
    vi.stubEnv(LOOPBACK, '1');
    const userData = tmp();
    const fake = await bootMain({ buildFlag, userData, fetch: fakeFetch({}).fetch });
    expect(fake.app.setPath).not.toHaveBeenCalled();
    expect(fake.app.getPath('userData')).toBe(userData);
    expect((await settingsInfo(fake)).encryptionAvailable).toBe(true);
    expect(await fake.invoke('instances:add', 'http://127.0.0.1:1234')).toEqual({ ok: false, error: { kind: 'notHttps' } });
    expect(hooksGlobal()).toBeUndefined();
  });

  it('UT-193 環境変数の口は差し込み口が有効で値がちょうど 1 のときに効く', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const custom = tmp();
    vi.stubEnv(USER_DATA, custom);
    vi.stubEnv(NO_ENCRYPTION, '1');
    vi.stubEnv(LOOPBACK, '1');
    const on = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(on.app.setPath).toHaveBeenCalledWith('userData', custom);
    expect(on.app.getPath('userData')).toBe(custom);
    expect((await settingsInfo(on)).encryptionAvailable).toBe(false);
    expect(await on.invoke('instances:add', 'http://127.0.0.1:1234')).toMatchObject({ ok: true, value: { url: 'http://127.0.0.1:1234' } });
    expect(existsSync(join(custom, 'settings.json'))).toBe(true);

    vi.stubEnv(USER_DATA, tmp());
    vi.stubEnv(NO_ENCRYPTION, '0');
    vi.stubEnv(LOOPBACK, '0');
    const off = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect((await settingsInfo(off)).encryptionAvailable).toBe(true);
    expect(await off.invoke('instances:add', 'http://127.0.0.1:1234')).toEqual({ ok: false, error: { kind: 'notHttps' } });
  });

  it('UT-194 setTokens はインスタンスを足してメモリへ入れ、値を読み返す口を持たない', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const userData = tmp();
    const fake = await bootMain({ buildFlag: true, userData, fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const list = async () => ((await fake.invoke('instances:list')) as { value: { instances: { url: string; auth: string }[] } }).value.instances;
    const tokens = { accessToken: MARK.access, refreshToken: MARK.refresh };

    expect(hooks.setTokens('https://a.example', tokens)).toBeUndefined();
    expect(await list()).toMatchObject([{ url: 'https://a.example', auth: 'loggedIn' }]);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(false);

    expect(hooks.setTokens('https://a.example', tokens)).toBeUndefined();
    expect(await list()).toHaveLength(1);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(false);

    expect(hooks.setTokens('https://a.example', { ...tokens, persist: true })).toBeUndefined();
    expect(await list()).toHaveLength(1);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(true);
    expect(readFileSync(join(userData, TOKENS_FILE), 'utf8')).not.toContain(MARK.refresh);

    const returned = JSON.stringify([hooks.takeOpenedUrls(), hooks.blocked(), Object.keys(hooks)]);
    expect(returned).not.toContain(MARK.access);
    expect(returned).not.toContain(MARK.refresh);
    expect(Object.keys(hooks).sort()).toEqual(HOOK_NAMES);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/MARK_/);
  });

  it('UT-195 takeOpenedUrls は既定のブラウザの代わりに控え、取り出すと空になる', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch(mandate).fetch });
    const added = (await fake.invoke('instances:add', 'https://x.example')) as { value: { id: string } };
    await fake.invoke('instances:select', added.value.id);
    await fake.invoke('auth:start');
    await fake.invoke('auth:reopen');
    expect(fake.shell.openExternal).not.toHaveBeenCalled();
    const hooks = hooksGlobal()!;
    expect(hooks.takeOpenedUrls()).toHaveLength(2);
    expect(hooks.takeOpenedUrls()).toEqual([]);
    await fake.invoke('auth:cancel');
  });

  it('UT-196 blocked は NetworkGuard と OriginAllowlist の遮断の数の和を返す', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const guardListener = fake.defaultListeners[0]!;
    const callback = vi.fn();
    guardListener({ url: 'https://outside.example/a' }, callback);
    guardListener({ url: 'https://outside.example/b' }, callback);
    guardListener({ url: 'app://site-vantage/x' }, callback);
    expect(callback.mock.calls.map((c) => c[0])).toEqual([{ cancel: true }, { cancel: true }, { cancel: false }]);
    expect(hooksGlobal()!.blocked()).toBe(2);
    // 通信専用セッションの取り消し(リダイレクトの先も同じ受け手に来る)も足す。
    const allowListener = fake.ivionListeners[0]!;
    const cb2 = vi.fn();
    allowListener({ url: 'http://127.0.0.1:9/redirected' }, cb2);
    expect(cb2.mock.calls.map((c) => c[0])).toEqual([{ cancel: true }]);
    expect(hooksGlobal()!.blocked()).toBe(3);
  });
});

const SIGNED = `https://cdn.example/b?sig=${MARK.signed}`;

/** ログイン済みで S を開き、データセット 1 を開いた Backend(目印の署名付き URL)。 */
async function openedSite(over: Parameters<typeof makeBackend>[1] = {}) {
  const ledger = new SecretLedger();
  const m = makeBackend(tmp(), { 'signed/url': () => json({ url: SIGNED, expires_at_millis: Date.now() + 300_000 }), 'cloud/octree.bin': secretRoutes()['cloud/octree.bin']!, ...over }, { onSecret: (k, v) => ledger.add(k, v) });
  const v = m.b.instancesAdd('https://x.example', 'X');
  m.b.setTokensForTest('https://x.example', { accessToken: MARK.access, refreshToken: MARK.refresh });
  m.b.instancesSelect(v.id);
  await m.b.sitesList();
  const { handle } = await m.b.siteOpen(7);
  await m.b.datasetOpen(handle, 1);
  const node = { handle, datasetId: 1, layer: 'cloud' as const, offset: 0, size: NODE_COMPRESSED.length, expectedBytes: NODE_PLAIN.length };
  return { m, ledger, handle, node };
}

describe('UT-367 memoryBudget はレンダラの予算とメインの見積もり・数を合わせて返す', () => {
  const renderer = { inFlightBytes: 10, retainedBytes: null, evictedNodes: null, deferredRequests: null };
  const stats = { mainQueuedBytes: 5, completedRequests: 2, decompressedCount: 1 };
  const NULLS = { inFlightBytes: null, retainedBytes: null, evictedNodes: null, deferredRequests: null };
  const budget = (readRenderer: TestHookDeps['readRenderer']) =>
    createTestHooks(hookDeps({ backend: { setTokensForTest: vi.fn(), refreshInfoForTest: vi.fn(() => null), readStatsForTest: () => stats, cacheStatsForTest: () => NO_CACHE_STATS }, readRenderer })).memoryBudget();

  it('レンダラの値を確かめて合わせ、読めない・形が違うときはレンダラの値を null にする', async () => {
    expect(await budget(async () => renderer)).toEqual({ ...renderer, ...stats });
    expect(await budget(async () => ({ ...renderer, retainedBytes: 7, evictedNodes: 1, deferredRequests: 3 }))).toEqual({ ...renderer, retainedBytes: 7, evictedNodes: 1, deferredRequests: 3, ...stats });
    for (const bad of [null, 'x', { ...renderer, inFlightBytes: -1 }, { ...renderer, inFlightBytes: null }, { ...renderer, retainedBytes: '1' }, { ...renderer, deferredRequests: Number.NaN }]) {
      expect(await budget(async () => bad), JSON.stringify(bad)).toEqual({ ...NULLS, ...stats });
    }
    expect(await budget(() => Promise.reject(new Error('x')))).toEqual({ ...NULLS, ...stats });
  });

  it('メインの見積もりは実行中と待ちの size + expectedBytes の和で、応答した読み込みと解凍を数える', async () => {
    const gate = new ReadGate(1, Number.POSITIVE_INFINITY);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const signal = new AbortController().signal;
    const first = gate.run(10, signal, () => held);
    const second = gate.run(20, signal, async () => undefined);
    expect([gate.inflightBytes, gate.queuedBytes]).toEqual([10, 20]);
    release();
    await Promise.all([first, second]);
    expect([gate.inflightBytes, gate.queuedBytes]).toEqual([0, 0]);

    let answer!: () => void;
    const waiting = new Promise<void>((r) => (answer = r));
    const { m, handle, node } = await openedSite({
      'cloud/octree.bin': async (call) => {
        await waiting;
        return secretRoutes()['cloud/octree.bin']!(call);
      },
    });
    expect(m.b.readStatsForTest()).toEqual(NO_STATS);
    await m.b.cloudReadHierarchy({ handle, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1 });
    const reading = m.b.cloudReadNode({ ...node, requestId: 2 });
    await vi.waitFor(() => expect(m.b.readStatsForTest().mainQueuedBytes).toBe(node.size + node.expectedBytes));
    answer();
    await reading;
    expect(m.b.readStatsForTest()).toEqual({ mainQueuedBytes: 0, completedRequests: 2, decompressedCount: 1 });
  });
});

describe('UT-368 tokenStats は更新の回数とアクセストークンの期限だけを返す', () => {
  it('更新の成功で回数が増えて期限が替わる。登録の無い URL は null', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const now = Math.floor(Date.now() / 1000);
      const second = jwt({ exp: now + 3600, iat: now });
      const m = makeBackend(tmp(), { refresh_access_token: () => json({ access_token: second }), update_refresh_token: () => new Response('', { status: 400 }) });
      const v = m.b.instancesAdd('https://x.example', 'X');
      m.b.setTokensForTest('https://x.example', { accessToken: jwt({ exp: now + 10, iat: now }), refreshToken: MARK.refresh });
      m.b.instancesSelect(v.id);
      expect(m.b.refreshInfoForTest('https://x.example/')).toEqual({ refreshCount: 0, accessExpiresAt: (now + 10) * 1000 });
      await m.b.sitesList();
      const after = m.b.refreshInfoForTest('https://x.example');
      expect(after).toEqual({ refreshCount: 1, accessExpiresAt: (now + 3600) * 1000 });
      expect(JSON.stringify(after)).not.toContain(MARK.refresh);
      expect(m.b.refreshInfoForTest('https://other.example')).toBeNull();
      const hooks = createTestHooks(hookDeps({ backend: m.b }));
      expect(hooks.tokenStats('https://x.example')).toEqual(after);
      m.b.setTokensForTest('https://x.example', { accessToken: 'opaque' });
      expect(hooks.tokenStats('https://x.example')).toEqual({ refreshCount: 1, accessExpiresAt: null });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UT-369 ipcLog は全チャネルの向き・引数・応答を、秘密を目印へ伏せて控える', () => {
  it('呼び出し・イベント・拒んだ送り手を順に控え、文字列とバイト列の秘密を伏せる', () => {
    const ledger = new SecretLedger();
    ledger.add('accessToken', MARK.access);
    ledger.add('signedUrl', SIGNED);
    const log = new IpcLog(ledger);
    log.invoke({ channel: 'sites:list', args: [`a ${MARK.access} b`, new Uint8Array(Buffer.from(`x${SIGNED}y`)), 3, null], result: ok({ url: `${SIGNED}&n=1`, list: [MARK.access] }) });
    log.event('auth:changed', { instanceId: 'i', state: 'loggedIn' });
    log.invoke({ channel: 'site:open', args: [7], rejected: true });
    const entries = log.entries;
    expect(entries).toEqual([
      {
        seq: 1,
        direction: 'toMain',
        channel: 'sites:list',
        args: [`a ${secretMark('accessToken')} b`, { byteLength: SIGNED.length + 2, redacted: [secretMark('signedUrl'), secretMark('signedQuery')] }, 3, null],
        result: { ok: true, value: { url: `${secretMark('signedUrl')}&n=1`, list: [secretMark('accessToken')] } },
      },
      { seq: 2, direction: 'toRenderer', channel: 'auth:changed', args: [{ instanceId: 'i', state: 'loggedIn' }] },
      { seq: 3, direction: 'toMain', channel: 'site:open', args: [7], rejected: true },
    ]);
    expect(JSON.stringify(entries)).not.toMatch(/MARK_/);
    // 控えは写しで、読んだ側が書き換えても次の読みに出ない。
    entries.pop();
    expect(log.entries).toHaveLength(3);
    // 伏せた目印は secretProbe が一致に数える。
    const probe = ledger.probe(JSON.stringify(log.entries));
    expect(probe.accessToken.matches).toBe(2);
    expect(probe.signedUrl.matches).toBe(2);
  });
});

describe('UT-370 secretProbe は種類ごとの発行と一致の件数だけを返す', () => {
  it('文字列・バイト列・ArrayBuffer で同じ件数を数え、目印も数える', () => {
    const ledger = new SecretLedger();
    ledger.add('accessToken', 'AT1');
    ledger.add('accessToken', 'AT2');
    ledger.add('accessToken', '');
    ledger.add('refreshToken', 'RT1');
    ledger.add('signedUrl', 'https://cdn.example/b?sig=SQ1');
    ledger.add('signedUrl', 'https://cdn.example/c');
    const text = 'AT1 AT1 RT1 https://cdn.example/b?sig=SQ1/x sig=SQ1';
    const expected = {
      accessToken: { issued: 2, matches: 2 },
      refreshToken: { issued: 1, matches: 1 },
      signedUrl: { issued: 2, matches: 1 },
      signedQuery: { issued: 1, matches: 2 },
      inferenceKey: { issued: 0, matches: 0 },
    };
    expect(ledger.probe(text)).toEqual(expected);
    const bytes = new Uint8Array(Buffer.from(`\u0000${text}\u0000`)).subarray(1, text.length + 1);
    expect(ledger.probe(bytes)).toEqual(expected);
    expect(ledger.probe(bytes.slice().buffer)).toEqual(expected);
    expect(JSON.stringify(ledger.probe(text))).not.toMatch(/AT1|RT1|SQ1/);
    const marks = ledger.probe(`${secretMark('accessToken')} ${secretMark('signedUrl')} ${secretMark('refreshToken')}`);
    expect([marks.accessToken.matches, marks.refreshToken.matches, marks.signedUrl.matches, marks.signedQuery.matches]).toEqual([1, 1, 1, 1]);
    expect(ledger.probe('nothing')).toEqual({ accessToken: { issued: 2, matches: 0 }, refreshToken: { issued: 1, matches: 0 }, signedUrl: { issued: 2, matches: 0 }, signedQuery: { issued: 1, matches: 0 }, inferenceKey: { issued: 0, matches: 0 } });
  });

  it('メインが受け取った秘密(ログイン・保存・更新・署名付き URL)を発行に数える', async () => {
    const { ledger } = await openedSite();
    const r = ledger.probe(`${MARK.access} ${SIGNED}`);
    expect(r).toEqual({ accessToken: { issued: 1, matches: 1 }, refreshToken: { issued: 1, matches: 0 }, signedUrl: { issued: 1, matches: 1 }, signedQuery: { issued: 1, matches: 1 }, inferenceKey: { issued: 0, matches: 0 } });
  });
});

describe('UT-371 allowlist は通信専用セッションの許可のオリジンを返す', () => {
  it('開いている間はインスタンスと署名付き URL のオリジン、閉じるとインスタンスだけ', async () => {
    const a = new OriginAllowlist();
    a.setInstances(['https://y.example/iv', 'https://x.example']);
    a.addSigned(1, 'https://cdn.example');
    a.addSigned(1, 'https://x.example');
    expect(a.origins).toEqual(['https://cdn.example', 'https://x.example', 'https://y.example']);
    a.clearSigned(1);
    expect(a.origins).toEqual(['https://x.example', 'https://y.example']);

    const { m } = await openedSite();
    const hooks = createTestHooks(hookDeps({ allowlist: m.allowlist }));
    expect(hooks.allowlist()).toEqual(['https://cdn.example', 'https://x.example']);
    m.b.siteClose();
    expect(hooks.allowlist()).toEqual(['https://x.example']);
  });
});

describe('UT-372 main.ts は有効のときだけ読み取りの口を配線し、IPC と auth:changed を伏せて控える', () => {
  it('33 の口(本体の 8 つと volumeResult・cacheStats・storageFault・storageStats・storageRecover と、AI の ai・aiRun・frameTimes・aiWorkFiles と、プレートの plates・failNextDbWrite・plateRun と、メッシュ化の meshRun・meshLayer と、タイル化メッシュの meshTiledRun・meshTiledLayer と、部材の当てはめの bimRun・bimLayer と、写真と地図の viewerStats と、スペースクリアの枠線の hideVolume と、マスクの mask・maskService・maskServiceKill と、重なりの整理の overlap と、CAD 変換の部品の cadConvert)を置き、どの戻りにも秘密の値が無い', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({ '/api/sites': () => json([{ id: 7, name: 'S', description: '' }]) }).fetch });
    const hooks = hooksGlobal()!;
    expect(HOOK_NAMES).toHaveLength(33);
    expect(Object.keys(hooks).sort()).toEqual(HOOK_NAMES);
    hooks.setTokens('https://x.example', { accessToken: MARK.access, refreshToken: MARK.refresh });
    const list = (await fake.invoke('instances:list')) as { value: { instances: { id: string }[] } };
    await fake.invoke('instances:select', list.value.instances[0]!.id);
    expect(await fake.invoke('sites:list')).toMatchObject({ ok: true });

    const log = hooks.ipcLog();
    expect(log.filter((e) => e.direction === 'toMain').map((e) => e.channel)).toEqual(['instances:list', 'instances:select', 'sites:list']);
    expect(log.some((e) => e.direction === 'toRenderer' && e.channel === 'auth:changed')).toBe(true);
    expect(log.find((e) => e.channel === 'sites:list')?.result).toEqual({ ok: true, value: { sites: [{ id: 7, name: 'S', description: '' }] } });

    const probe = hooks.secretProbe(JSON.stringify(log));
    expect(probe.accessToken).toEqual({ issued: 1, matches: 0 });
    expect(probe.refreshToken).toEqual({ issued: 1, matches: 0 });
    expect(hooks.secretProbe(`x${MARK.access}`).accessToken.matches).toBe(1);
    expect(hooks.allowlist()).toEqual(['https://x.example']);
    expect(hooks.tokenStats('https://x.example')).toEqual({ refreshCount: 0, accessExpiresAt: null });

    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    expect(await hooks.memoryBudget()).toEqual({ inFlightBytes: null, retainedBytes: null, evictedNodes: null, deferredRequests: null, ...NO_STATS });
    expect(exec).toHaveBeenCalledWith(RENDERER_BUDGET_EXPRESSION);
    exec.mockResolvedValueOnce({ inFlightBytes: 4, retainedBytes: null, evictedNodes: null, deferredRequests: null });
    expect((await hooks.memoryBudget()).inFlightBytes).toBe(4);

    const returned = JSON.stringify([hooks.ipcLog(), probe, hooks.allowlist(), hooks.tokenStats('https://x.example'), await hooks.memoryBudget()]);
    expect(returned).not.toMatch(/MARK_/);
  });
});

describe('UT-6882 main の試験の口 hideVolume() はレンダラの式を評価して parseHideVolumeProbe を通した値を返し、層が無い・形が合わないときは null', () => {
  it('UT-6882 a. 形の合う値 b. null c. outlines の無い値', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    const value = {
      outlines: [{ id: 'a', segments: 12, points: Array.from({ length: 8 }, () => [0, 0, 0]), origin: [0, 0, 0], orientationDeg: [0, 0, 0], color: 0x00e5ff, widthPx: 1.5 }],
      preview: null,
      session: null,
      handles: [],
      grip: null,
      gizmoHandles: [],
      proxy: null,
      plate: false,
      axes: false,
      hoverId: null,
      panel: { dock: 'embed', x: 12, y: 12, width: 280, embedHeight: null, shown: null },
      fill: { mode: 'bottom', faces: [] },
      points: { insideOnly: false, highlight: false, blocked: null, applied: { insideOnly: false, highlight: false } },
    };
    exec.mockResolvedValueOnce(value);
    expect(await hooks.hideVolume()).toEqual(value);
    expect(exec).toHaveBeenLastCalledWith(RENDERER_HIDE_VOLUME_EXPRESSION);
    exec.mockResolvedValueOnce(null);
    expect(await hooks.hideVolume()).toBeNull();
    exec.mockResolvedValueOnce({ layers: 1 });
    expect(await hooks.hideVolume()).toBeNull();
  });
});

describe('UT-9489 main の試験の口 mask() はレンダラの式を評価して parseMaskProbe を通した値を返し、層が無い・形が合わないときは null(詳細設計 §73.6.3)', () => {
  it('UT-9489 a. 形の合う値 b. null c. 行の要約が 1 つだけの値', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    const row = { id: 'm1', name: 'マスク 1', summary: ['mask.method.gaussian', 'mask.cloud.cut'], readable: true, outlined: false };
    const value = { status: 'ready', rows: [row], masks2dCount: 0, editing: false, hoverId: null, outlines: [], preview: null, service: 'idle', counts: [], panoPreview: { on: true, busy: false, imageId: null, changed: null }, overlay: { on: false, imageId: null, coarse: null, volumes: 0, failed: false }, cloudPreview: { on: false, busy: false, failed: false, applied: false } };
    exec.mockResolvedValueOnce(value);
    expect(await hooks.mask()).toEqual(value);
    expect(exec).toHaveBeenLastCalledWith(RENDERER_MASK_EXPRESSION);
    exec.mockResolvedValueOnce(null);
    expect(await hooks.mask()).toBeNull();
    exec.mockResolvedValueOnce({ ...value, rows: [{ ...row, summary: ['x'] }] });
    expect(await hooks.mask()).toBeNull();
  });
});

describe('UT-9793 main の試験の口 overlap() はレンダラの式を評価して parseOverlapProbe を通した値を返し、層が無い・形が合わないときは null。main.ts が式を配線する(詳細設計 §74.5.4)', () => {
  it('UT-9793 a. 形の合う値 b. null c. 鍵の欠けた値', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    const value = { on: true, state: 'counting', percent: 37, generation: 1, resumedLevels: 0, levelsTotal: 6, applied: true, marked: 10, dropped: 3 };
    exec.mockResolvedValueOnce(value);
    expect(await hooks.overlap()).toEqual(value);
    expect(exec).toHaveBeenLastCalledWith(RENDERER_OVERLAP_EXPRESSION);
    exec.mockResolvedValueOnce(null);
    expect(await hooks.overlap()).toBeNull();
    const { dropped: _d, ...partial } = value;
    exec.mockResolvedValueOnce(partial);
    expect(await hooks.overlap()).toBeNull();
  });
  it('UT-9793 d. 配線していなければ null', async () => {
    expect(await createTestHooks(hookDeps()).overlap()).toBeNull();
  });
});

describe('キャッシュの差し込み口(詳細設計 §8.4.3)', () => {
  const GB_ENV = 'SITE_VANTAGE_TEST_CACHE_GB_BYTES';
  const service = (dir: string, gbBytes?: number) => new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), send: () => undefined, ...(gbBytes === undefined ? {} : { gbBytes }) });
  const key = (offset: number, size: number) => cloudKey({ instanceId: 'i', siteId: 1, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset, size });

  it('UT-550 cacheStats は種類ごとのヒット・取得・書き込み・追い出し・壊れた記録の数と使用量を返す', async () => {
    const dir = tmp();
    // 1 GB = 100 バイト。点群の上限 10 GB = 1,000 バイト。
    const svc = service(dir, 100);
    await svc.ready;
    const cache = svc.cloudCache()!;
    const a = key(0, 600);
    const b = key(600, 600);
    cache.noteFetch();
    await cache.put(a, new Uint8Array(600).fill(1));
    expect(await cache.get(a)).not.toBeNull();
    cache.noteFetch();
    await cache.put(b, new Uint8Array(600).fill(2));
    writeFileSync(objectPath(join(dir, 'cache', 'cloud'), b.hash), new Uint8Array(600).fill(9));
    expect(await cache.get(b)).toBeNull();
    cache.noteFetch();
    await cache.put(b, new Uint8Array(600).fill(2));
    const hooks = createTestHooks(hookDeps({ backend: { setTokensForTest: vi.fn(), refreshInfoForTest: vi.fn(() => null), readStatsForTest: () => NO_STATS, cacheStatsForTest: () => svc.stats() } }));
    const stats = hooks.cacheStats();
    expect(stats.cloud).toEqual({ hits: 1, fetches: 3, writes: 3, evictions: 1, corrupt: 1, usedBytes: 600 });
    expect(stats.pano).toEqual({ hits: 0, fetches: 0, writes: 0, evictions: 0, corrupt: 0, usedBytes: 0 });
    const text = JSON.stringify(stats);
    expect(text).not.toContain(dir);
    expect(text).not.toContain('cloud|');
    expect(text).not.toContain(b.hash);
  });

  it('UT-551 SITE_VANTAGE_TEST_CACHE_GB_BYTES は差し込み口が有効で正の整数のときだけ効く', async () => {
    const read = (v: string | undefined) => readTestOptions(v === undefined ? {} : { [GB_ENV]: v }).cacheGbBytes;
    expect(read('1000')).toBe(1000);
    for (const v of ['0', '-1', '1.5', 'abc', undefined]) expect(read(v), String(v)).toBeNull();
    // 無効のときは main.ts が readTestOptions を読まない(testHooksEnabled が偽)。
    expect(testHooksEnabled(true, false, { [GB_ENV]: '1000' })).toBe(false);
    expect(readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8')).toMatch(/testOptions\?\.cacheGbBytes == null \? \{\} : \{ gbBytes: testOptions\.cacheGbBytes \}/);
    // 1 GB = 1,000 バイトなら点群の上限 10 GB は 10,000 バイト。既定は 10^9。
    const small = service(tmp(), 1000);
    await small.ready;
    expect(await small.cloudCache()!.put(key(0, 10_001), new Uint8Array(10_001))).toBe(false);
    expect(await small.cloudCache()!.put(key(0, 10_000), new Uint8Array(10_000))).toBe(true);
    const normal = service(tmp());
    await normal.ready;
    expect(normal.gbBytes).toBe(1_000_000_000);
    expect(await normal.cloudCache()!.put(key(0, 10_001), new Uint8Array(10_001))).toBe(true);
  });
});

describe('UT-963 試験の口 volumeResult は memoryBudget と同じ形でレンダラの口を読む', () => {
  const good = { state: 'done', vertices: 4, result: { fill: 1, cut: 0, area: 2, maxHeight: 3, points: 4, excluded: 0, filledRatio: 0 }, failure: null, vertex: null };
  it('正しい形だけを返し、他は null', async () => {
    const read = (v: () => Promise<unknown>) => createTestHooks(hookDeps({ readVolume: v })).volumeResult();
    expect(await read(async () => good)).toEqual(good);
    expect(await read(async () => null)).toBeNull();
    expect(await read(async () => ({ ...good, state: 'x' }))).toBeNull();
    expect(await read(() => Promise.reject(new Error('x')))).toBeNull();
  });
  it('main.ts は決まった式で executeJavaScript を呼び、差し込み口が無効なら口が無い', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    exec.mockResolvedValueOnce(good);
    expect(await hooks.volumeResult()).toEqual(good);
    expect(exec).toHaveBeenCalledWith(RENDERER_VOLUME_EXPRESSION);
  });
});

const SITE_ROUTES = { '/api/sites': () => json([{ id: 7, name: 'S', description: '' }]), 'site/7/datasets': () => json([]), 'version.json': () => json({ version: '12.1.6' }) };

describe('UT-1322 SITE_VANTAGE_TEST_STORAGE は差し込み口が有効なときだけ保存先を替える', () => {
  const statusOf = async (fake: Awaited<ReturnType<typeof bootMain>>) => ((await fake.invoke('model3d:status')) as { value: { type: string; state: string; guarantee: string } }).value;

  it.each([
    ['真で memory-a', true, 'memory-a', { type: 'memory', state: 'ready', guarantee: 'A' }],
    ['真で memory-b', true, 'memory-b', { type: 'memory', state: 'ready', guarantee: 'B' }],
    ['真で unknown', true, 'unknown', { state: 'unavailable' }],
    ['真で未設定', true, undefined, { type: 'local', state: 'ready', guarantee: 'A' }],
    ['偽で memory-a', false, 'memory-a', { type: 'local', state: 'ready', guarantee: 'A' }],
  ] as const)('%s', async (_label, enabled, kind, expected) => {
    if (enabled) vi.stubEnv(TEST_HOOKS_ENV, '1');
    if (kind !== undefined) vi.stubEnv(TEST_STORAGE_ENV, kind);
    const userData = tmp();
    const fake = await bootMain({ buildFlag: enabled, userData, fetch: fakeFetch({}).fetch });
    expect(await statusOf(fake)).toMatchObject(expected);
    // 偽の保存先は置き場を作らない。
    expect(existsSync(join(userData, 'model3d')), String(kind)).toBe(expected.state === 'ready' && 'type' in expected && expected.type === 'local');
  });
});

describe('UT-1323 storageFault・storageStats・storageRecover の口', () => {
  const OP_A = '5f0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
  const OP_B = '6a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
  const OP_C = '7a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
  const input = { title: 't', description: '', position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, attributes: [], held: {} };

  /** ローカルの保存先で起こし、ログインしてサイト 7 を開く。 */
  async function boot(env: Record<string, string> = {}) {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
    const userData = tmp();
    const fake = await bootMain({ buildFlag: true, userData, fetch: fakeFetch(SITE_ROUTES).fetch });
    const hooks = hooksGlobal()!;
    hooks.setTokens('https://x.example', { accessToken: 'a', refreshToken: 'r' });
    const list = (await fake.invoke('instances:list')) as { value: { instances: { id: string }[] } };
    await fake.invoke('instances:select', list.value.instances[0]!.id);
    await fake.invoke('sites:list');
    const opened = (await fake.invoke('site:open', 7)) as { value: { handle: number } };
    return { fake, hooks, userData, handle: opened.value.handle };
  }
  type Invoke = (channel: string, ...args: unknown[]) => Promise<unknown>;
  const put = (invoke: Invoke, handle: number) => invoke('model3d:placement-put', handle, null, input, null, null) as Promise<{ ok: boolean; error?: { kind: string } }>;

  it('1. 規則の間は conflict、外すと成功する', async () => {
    const { fake, hooks, handle } = await boot();
    hooks.storageFault({ op: 'putPlacement', kind: 'conflict', times: 1 });
    expect(await put(fake.invoke, handle)).toEqual({ ok: false, error: { kind: 'conflict' } });
    hooks.storageFault({ op: 'putPlacement', kind: 'conflict' });
    expect(await put(fake.invoke, handle)).toEqual({ ok: false, error: { kind: 'conflict' } });
    hooks.storageFault(null);
    expect((await put(fake.invoke, handle)).ok).toBe(true);
  });

  it('2. 統計は種類・状態・段・手・写し・監視・回収の累計を持つ', async () => {
    const { fake, hooks } = await boot();
    for (const [op, name] of [[OP_A, 'a.glb'], [OP_B, 'b.glb']]) expect(await fake.invoke('model3d:prepare-begin', op, { kind: 'library' }, 'model', name, 4)).toMatchObject({ ok: true });
    // 写しは取り消すまで走らせる(実物の LocalStorageProvider のメソッドを差し替える。実物に無い口は足さない)。
    const { LocalStorageProvider } = await import('../../src/main/model3d/local-storage.ts');
    vi.spyOn(LocalStorageProvider.prototype, 'prepareCopy').mockImplementation((_op, _from, _role, _name, _progress, signal) => new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))));
    const copy = fake.invoke('model3d:prepare-copy', OP_C, { area: 'library', itemId: OP_A, name: 'a.glb' }, 'model', 'a.glb');
    await vi.waitFor(async () => expect((await hooks.storageStats()).copies).toBe(1));
    const stats = await hooks.storageStats();
    expect(stats).toMatchObject({ type: 'local', state: 'ready', guarantee: 'A', writers: 2, copies: 1, watches: 2 });
    expect(stats.recovered.runs).toBeGreaterThanOrEqual(0);
    await fake.invoke('model3d:cancel', OP_C);
    expect(await copy).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect((await hooks.storageStats()).copies).toBe(0);
  });

  it('3. 猶予 1,000 ms の回収で 2 秒前の準備が消え、累計が増える', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-03T00:00:00Z'));
      const { fake, hooks } = await boot({ [TEST_STORAGE_GRACE_ENV]: '1000' });
      await vi.waitFor(async () => expect((await hooks.storageStats()).recovered.runs).toBe(1));
      const before = (await hooks.storageStats()).recovered;
      const writeId = ((await fake.invoke('model3d:prepare-begin', OP_A, { kind: 'library' }, 'model', 'a.glb', 1)) as { value: string }).value;
      await fake.invoke('model3d:write-chunk', writeId, 0, new Uint8Array([1]));
      expect(await fake.invoke('model3d:write-finish', writeId)).toEqual({ ok: true, value: null });
      expect(await fake.invoke('model3d:op-query', OP_A)).toEqual({ ok: true, value: { state: 'prepared' } });
      // 0.5 秒では猶予の内。
      vi.setSystemTime(Date.now() + 500);
      await hooks.storageRecover();
      expect(await fake.invoke('model3d:op-query', OP_A)).toEqual({ ok: true, value: { state: 'prepared' } });
      vi.setSystemTime(Date.now() + 1500);
      const result = await hooks.storageRecover();
      expect(result.removed).toBeGreaterThanOrEqual(1);
      expect(await fake.invoke('model3d:op-query', OP_A)).toEqual({ ok: true, value: { state: 'none' } });
      const after = (await hooks.storageStats()).recovered;
      expect(after.runs).toBe(before.runs + 2);
      expect(after.removed).toBe(before.removed + result.removed);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('UT-1797 試験の口 ai と secretProbe の inferenceKey', () => {
  it('1. ai は状態・形・pid・ポート・パスごとの回数・拒否の種別ごとの回数・ジョブの段を返し、鍵が無い', async () => {
    const key = Buffer.alloc(32, 0x3d);
    // 推論の部品の代わりの相手: /v1/health は署名した 200、/v1/translate は署名の無い 401。
    const server = createServer((req, res) => {
      const nonce = String(req.headers['x-sv-nonce'] ?? '');
      req.resume();
      req.on('end', () => {
        if (req.url === '/v1/health') {
          const body = Buffer.from(JSON.stringify(healthValue('idle')));
          res.writeHead(200, { 'Content-Type': 'application/json', 'X-SV-Signature': signResponse(key, { nonce, status: 200, body }) });
          res.end(body);
          return;
        }
        res.writeHead(401);
        res.end();
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    const traffic = new InferenceTraffic();
    const stop = traffic.observe();
    try {
      const conn = { port, key, offsetMs: 0 };
      expect((await health(conn)).ok).toBe(true);
      expect((await health(conn)).ok).toBe(true);
      expect((await translate(conn, 'x')).ok).toBe(false);
      // 推論の部品の要求でないもの(X-SV-Time の無い要求)は数えない。
      await new Promise<void>((r) => httpGet({ host: '127.0.0.1', port, path: '/v1/health' }, (res) => res.resume().on('end', r)));
    } finally {
      stop();
      await new Promise<void>((r) => server.close(() => r()));
    }
    const snapshot = { state: 'idle', form: 'native', tier: 2, pid: 4321, port, failure: null, discardedLines: 0 } as const;
    const admin = new FakeAdmin();
    admin.value = { ...admin.value, job: { op: 'install', stage: 'fetch' } };
    const hooks = createTestHooks(hookDeps({ ai: { provider: new FakeProvider({ state: { state: 'idle' } }), process: { snapshot: () => snapshot }, admin, traffic } }));
    const ai = hooks.ai();
    expect(ai).toEqual({ provider: 'local', state: 'idle', form: 'native', tier: 2, pid: 4321, port, failure: null, requests: { '/v1/health': 2, '/v1/translate': 1 }, rejections: { '401': 1 }, job: { op: 'install', stage: 'fetch' } });
    const text = JSON.stringify(ai);
    expect(text).not.toContain(key.toString('hex'));
    expect(text).not.toContain(key.toString('base64'));
    // local でない推論の口は推論の口の状態を返す。
    expect(createTestHooks(hookDeps()).ai()).toMatchObject({ provider: 'local', state: 'stopped', pid: null, port: null, requests: {}, rejections: {}, job: null });
  });

  it('2. 鍵を生・16 進・Base64 のどれか 1 つだけ含む入力のどれも inferenceKey の一致に数え、spawn の包みが標準入力の鍵を控える', () => {
    const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i * 7 + 1));
    const ledger = new SecretLedger();
    const children: { written: string[] }[] = [];
    const spawn = watchInferenceKey(
      () => {
        const written: string[] = [];
        children.push({ written });
        return { pid: 1, stdin: { write: (c: string) => written.push(c) > 0, end: () => undefined }, stdout: null, stderr: null, kill: () => true, once: () => undefined };
      },
      (k) => ledger.addInferenceKey(k),
    );
    const child = spawn('python', ['-m', 'sv_inference', 'serve', '--tier', '2'], { env: {}, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    child.stdin?.write(`${key.toString('hex')}\n`);
    child.stdin?.write('not a key\n');
    expect(children[0]!.written).toEqual([`${key.toString('hex')}\n`, 'not a key\n']);
    expect(child.pid).toBe(1);
    expect(ledger.probe('x').inferenceKey).toEqual({ issued: 1, matches: 0 });
    expect(ledger.probe(`a${key.toString('hex')}b`).inferenceKey.matches).toBe(1);
    expect(ledger.probe(`a${key.toString('base64')}b`).inferenceKey.matches).toBe(1);
    expect(ledger.probe(Buffer.concat([Buffer.from('a'), key, Buffer.from('b')])).inferenceKey.matches).toBe(1);
    // 伏せた写しにも残さない。
    const masked = JSON.stringify(ledger.mask([`k=${key.toString('hex')}`, new Uint8Array(key)]));
    expect(masked).not.toContain(key.toString('hex'));
    expect(masked).toContain(secretMark('inferenceKey'));
  });

  it('3. renderer の 3 つの口は決めた形だけを返し、main.ts は決まった式で読み、無効のときは口が無い', async () => {
    const run = { state: 'running', done: 2, total: 5, skipped: { panoNetwork: 1 }, shrunk: 1, candidates: 300, pointCount: null, pointsSha256: null, workerBytesMax: 1024 };
    const read = (value: unknown) => createTestHooks(hookDeps({ readRendererAi: async () => value }));
    expect(await read(run).aiRun()).toEqual(run);
    expect(await read({ ...run, pointCount: 3, pointsSha256: 'a'.repeat(64) }).aiRun()).toMatchObject({ pointCount: 3 });
    for (const bad of [null, { ...run, done: -1 }, { ...run, pointsSha256: 'x' }, { ...run, skipped: { a: 'x' } }]) expect(await read(bad).aiRun(), JSON.stringify(bad)).toBeNull();
    expect(await read([16.6, 17.1]).frameTimes()).toEqual([16.6, 17.1]);
    expect(await read([1, 'x']).frameTimes()).toBeNull();
    expect(await read({ files: 2, bytes: 100 }).aiWorkFiles()).toEqual({ files: 2, bytes: 100 });
    expect(await read({ files: 2 }).aiWorkFiles()).toBeNull();
    expect(await createTestHooks(hookDeps({ readRendererAi: () => Promise.reject(new Error('x')) })).aiRun()).toBeNull();

    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    exec.mockResolvedValueOnce(run).mockResolvedValueOnce([1, 2]).mockResolvedValueOnce({ files: 0, bytes: 0 });
    expect(await hooks.aiRun()).toEqual(run);
    expect(await hooks.frameTimes()).toEqual([1, 2]);
    expect(await hooks.aiWorkFiles()).toEqual({ files: 0, bytes: 0 });
    expect(exec.mock.calls.slice(-3).map((c) => c[0])).toEqual([RENDERER_AI_RUN_EXPRESSION, RENDERER_FRAME_TIMES_EXPRESSION, RENDERER_AI_WORK_FILES_EXPRESSION]);
    expect(hooks.ai()).toMatchObject({ provider: 'local', state: 'stopped', pid: null, port: null });
    vi.unstubAllEnvs();
    delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
    await bootMain({ buildFlag: false, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(hooksGlobal()).toBeUndefined();
  });
});

describe('UT-1798 推論の部品の置き場と命令の環境変数は差し込み口が有効なときだけ効く', () => {
  const COMMAND = 'SITE_VANTAGE_TEST_INFERENCE_COMMAND';
  const ROOT = 'SITE_VANTAGE_TEST_INFERENCE_ROOT';
  /** main.ts と同じ読み: 差し込み口が有効なときだけ readTestOptions を読む。 */
  const commandOf = (enabled: boolean, env: NodeJS.ProcessEnv): readonly string[] | null => (testHooksEnabled(enabled, false, { ...env, [TEST_HOOKS_ENV]: '1' }) ? readTestOptions(env).inferenceCommand : null);
  const sidecar = (testCommand: readonly string[] | null) => sidecarCommand({ root: '/inf', form: 'native', version: '1.2.3', platform: 'linux', system32: '/s', testCommand });

  it('a 無効なら python -m sv_inference、b 有効で [node, fake.js] は node fake.js probe を起こす、c・d は使わない', async () => {
    const python = { command: join('/inf', 'versions', '1.2.3', '.venv', 'bin', 'python'), args: ['-m', 'sv_inference'] };
    expect(sidecar(commandOf(false, { [COMMAND]: '["node","fake.js"]' }))).toEqual(python);
    const b = sidecar(commandOf(true, { [COMMAND]: '["node","fake.js"]' }));
    expect(b).toEqual({ command: 'node', args: ['fake.js'] });
    const run = vi.fn<RunCommand>(async () => ({ code: 0, stdout: `${JSON.stringify(probeValue())}\n` }));
    expect((await runProbeCommand(b!, {}, run)).kind).toBe('ok');
    expect(run.mock.calls[0]!.slice(0, 2)).toEqual(['node', ['fake.js', 'probe']]);
    for (const v of ['{"a":1}', '["node",1]', '[]', '"node"', 'not json', '']) {
      expect(commandOf(true, { [COMMAND]: v }), v).toBeNull();
      expect(sidecar(commandOf(true, { [COMMAND]: v })), v).toEqual(python);
    }
    // 導入先の置き場も差し込み口が有効なときだけ替わる。
    expect(inferenceRoot({ hooksEnabled: true, env: { [ROOT]: '/t/inf' } })).toBe('/t/inf');
    expect(inferenceRoot({ hooksEnabled: false, env: { [ROOT]: '/t/inf', LOCALAPPDATA: '/l' } })).toBe(join('/l', 'SiteVantage', 'inference'));
    // main.ts は両方を差し込み口の分岐の中でだけ読む。
    const main = readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8');
    const branch = /if \(__SV_TEST_HOOKS__ && probe !== null && testOptions !== null\) \{([\s\S]*?)\n  \}/.exec(main)?.[1] ?? '';
    expect(branch).toContain("inferenceRoot({ hooksEnabled: true, env: process.env })");
    expect(branch).toContain('providerCtx.testCommand = testOptions.inferenceCommand;');
    expect(main.split('inferenceRoot(').length - 1).toBe(1);
  });
});

describe('UT-1950 試験の読み取りの口は plates・failNextDbWrite・plateRun を有効のときだけ置き、パスと秘密を返さない', () => {
  it('a 無効なら口が無い b plates() と plateRun() c failNextDbWrite の後の commit', async () => {
    // a. 判定を偽にして起こすと口(3 つを含む)が無い。
    await bootMain({ buildFlag: false, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(hooksGlobal()).toBeUndefined();
    // b. 値は渡した元をそのまま返し、plateRun は決めた形だけを通す。
    const probe = { run: { state: 'running', stage: 'read' }, submitted: { plateDetect: 2, vlm: 1, ocr: 1 }, lanesMax: { gpu: 1, cpu: 1 }, work: { files: 4, bytes: 400 }, db: { schema: 1, records: 1, readings: 1, images: 2, bytes: 4096 }, commits: 1 };
    const fails: string[] = [];
    const run = { progress: { stage: 'read', panosDone: 2, panosTotal: 3, clustersRead: 1, clustersTotal: 2, skipped: { panoNetwork: 1 }, placeMismatch: 0, readFailed: 0 }, sightings: 3, clusters: 2, heldBytesMax: 1024 };
    const hooks = createTestHooks(
      hookDeps({
        plates: { probe: async () => probe, failNextDbWrite: async (reason) => (fails.push(reason), { ok: true, value: undefined }) },
        readRendererAi: async (name) => (name === 'plateRun' ? run : null),
      }),
    );
    expect(await hooks.plates()).toEqual(probe);
    expect(await hooks.plateRun()).toEqual(run);
    expect(JSON.stringify([await hooks.plates(), await hooks.plateRun()])).not.toMatch(/[\\/]tmp|userData|"path"/);
    for (const bad of [null, { ...run, sightings: -1 }, { ...run, progress: { ...run.progress, stage: 'x' } }, { ...run, progress: { ...run.progress, skipped: { a: 'x' } } }, { progress: null }]) {
      const h = createTestHooks(hookDeps({ readRendererAi: async () => bad }));
      expect(await h.plateRun(), JSON.stringify(bad)).toBeNull();
    }
    // c. failNextDbWrite は dbWrite・dbFull だけを渡す(実際の commit の失敗とやり直しは plate-service.test.ts の UT-1933)。
    expect(await hooks.failNextDbWrite('dbFull')).toBe(true);
    expect(await hooks.failNextDbWrite('other' as never)).toBe(false);
    expect(fails).toEqual(['dbFull']);
    // main.ts の配線: 有効なら決まった式で plateRun を読み、plates() はデータベースを開く前は db が null。
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const live = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    exec.mockResolvedValueOnce(run);
    expect(await live.plateRun()).toEqual(run);
    expect(exec.mock.calls.at(-1)![0]).toBe(RENDERER_PLATE_RUN_EXPRESSION);
    expect(await live.plates()).toMatchObject({ run: { state: 'none', stage: null }, submitted: { plateDetect: 0, vlm: 0, ocr: 0 }, db: null, commits: 0 });
  });
});

describe('UT-2066 試験の口 meshRun() と meshLayer() は renderer の口を aiRun() と同じ形で読み、差し込み口の条件でだけ置く', () => {
  const run = { state: 'running', stage: 'read', readPoints: 1200, representatives: 0, plan: [{ stage: 'read', state: 'run' }, { stage: 'holes', state: 'skip', reason: 'noGpu' }] };
  const layer = { faces: 120, marks: { far: 3, filled: 0, suspect: 2, pointed: 1 } };
  const read = (value: (e: 'meshRun' | 'meshLayer') => unknown) => createTestHooks(hookDeps({ readRendererMesh: async (e) => value(e) }));

  it('a 形の合う値をそのまま返し、パスと鍵を含まない', async () => {
    const asked: string[] = [];
    const hooks = read((e) => {
      asked.push(e);
      return e === 'meshRun' ? run : layer;
    });
    expect(await hooks.meshRun()).toEqual(run);
    expect(await hooks.meshLayer()).toEqual(layer);
    expect(asked).toEqual(['meshRun', 'meshLayer']);
    expect(await read(() => ({ ...run, stage: null })).meshRun()).toMatchObject({ stage: null });
  });

  it('b 形の合わない値(数が負・未知のキー)は null', async () => {
    for (const bad of [{ ...run, readPoints: -1 }, { ...run, extra: 1 }, { ...run, plan: [{ stage: 'read', state: 'maybe' }] }, { ...run, plan: [{ stage: 'read', state: 'run', path: '/x' }] }, { ...run, stage: 3 }])
      expect(await read(() => bad).meshRun(), JSON.stringify(bad)).toBeNull();
    for (const bad of [{ ...layer, faces: -1 }, { ...layer, marks: { ...layer.marks, pointed: -2 } }, { ...layer, marks: { ...layer.marks, other: 1 } }, { ...layer, key: 'k' }])
      expect(await read(() => bad).meshLayer(), JSON.stringify(bad)).toBeNull();
  });

  it('c 読みが reject・d renderer が null なら null。読みの口を配線していなくても null', async () => {
    const rejected = createTestHooks(hookDeps({ readRendererMesh: () => Promise.reject(new Error('x')) }));
    expect(await rejected.meshRun()).toBeNull();
    expect(await rejected.meshLayer()).toBeNull();
    expect(await read(() => null).meshRun()).toBeNull();
    expect(await read(() => null).meshLayer()).toBeNull();
    const unwired = createTestHooks(hookDeps());
    expect(await unwired.meshRun()).toBeNull();
    expect(await unwired.meshLayer()).toBeNull();
  });

  it('式は aiRun と同じ形で globalThis.__siteVantageTestRenderer の meshRun・meshLayer を読む', () => {
    expect(RENDERER_MESH_RUN_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.meshRun?.() ?? null');
    expect(RENDERER_MESH_LAYER_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.meshLayer?.() ?? null');
  });

  it('e §3.4 の条件の 1 つを欠くと口が無い', async () => {
    for (const [build, packaged, env] of [
      [false, false, { [TEST_HOOKS_ENV]: '1' }],
      [true, true, { [TEST_HOOKS_ENV]: '1' }],
      [true, false, {}],
    ] as const)
      expect(testHooksEnabled(build, packaged, env)).toBe(false);
    delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
    await bootMain({ buildFlag: false, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(hooksGlobal()).toBeUndefined();
  });
});

describe('UT-2485 試験の口 meshTiledRun・meshTiledLayer は renderer の口を aiRun() と同じ形で読み、状態・タイルの状態ごとの数・N・実行中のタイルを返す', () => {
  const idle = { state: 'idle', counts: { wait: 0, done: 0, failed: 0, skipped: 0 }, n: null, running: [] };
  const running = { state: 'running', counts: { wait: 3, done: 1, failed: 0, skipped: 0 }, n: 2, running: ['B1', 'B2'] };
  const layer = { tiles: [{ name: 'A1', level: 0, faces: 1000 }, { name: 'B1', level: null, faces: 0 }, { name: 'B2', level: 2, faces: 60 }], faces: 1060, gpuBytes: 1060 * 12 + 600 * 28 };
  const read = (value: (e: 'meshTiledRun' | 'meshTiledLayer') => unknown) => createTestHooks(hookDeps({ readRendererMeshTiled: async (e) => value(e) }));

  it('a 実行の無い状態は state idle で数が 0', async () => {
    expect(await read(() => idle).meshTiledRun()).toEqual(idle);
  });

  it('b N 2 で A1 done・B1 面張り中・B2 準備中の値を返し、パスと鍵が無い', async () => {
    const asked: string[] = [];
    const hooks = read((e) => {
      asked.push(e);
      return e === 'meshTiledRun' ? running : layer;
    });
    const r = await hooks.meshTiledRun();
    expect(r).toEqual(running);
    const l = await hooks.meshTiledLayer();
    expect(l).toEqual(layer);
    expect(asked).toEqual(['meshTiledRun', 'meshTiledLayer']);
    const text = JSON.stringify([r, l]);
    expect(text).not.toMatch(/[\\/]|mesh-tiled|mesh-work|[0-9a-f]{32}/);
  });

  it('c 形の合わない値・読みの reject は null', async () => {
    for (const bad of [{ ...running, n: 0 }, { ...running, counts: { ...running.counts, done: -1 } }, { ...running, path: '/x' }, { ...running, running: ['b1'] }, { ...running, running: ['/tmp/x'] }, { ...running, counts: { ...running.counts, other: 1 } }, 'x', [running]])
      expect(await read(() => bad).meshTiledRun(), JSON.stringify(bad)).toBeNull();
    for (const bad of [{ ...layer, faces: -1 }, { ...layer, tiles: [{ name: 'A1', level: 3, faces: 1 }] }, { ...layer, tiles: [{ name: 'A1', level: 0, faces: 1, file: 'A1-g1-l0.glb' }] }, { ...layer, key: 'k' }, null])
      expect(await read(() => bad).meshTiledLayer(), JSON.stringify(bad)).toBeNull();
    const rejected = createTestHooks(hookDeps({ readRendererMeshTiled: () => Promise.reject(new Error('x')) }));
    expect(await rejected.meshTiledRun()).toBeNull();
    expect(await rejected.meshTiledLayer()).toBeNull();
    const unwired = createTestHooks(hookDeps());
    expect(await unwired.meshTiledRun()).toBeNull();
  });

  it('d 差し込み口が無効なら口が無い(式は meshRun と同じ形で globalThis.__siteVantageTestRenderer を読む)', async () => {
    expect(RENDERER_MESH_TILED_RUN_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.meshTiledRun?.() ?? null');
    expect(RENDERER_MESH_TILED_LAYER_EXPRESSION).toBe('globalThis.__siteVantageTestRenderer?.meshTiledLayer?.() ?? null');
    delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
    await bootMain({ buildFlag: false, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(hooksGlobal()).toBeUndefined();
  });
});

describe('UT-7166 試験の口 cadConvert', () => {
  const value = (badge: 'running' | 'done' | null) => ({ installed: true, lastEngine: 'native', lastMethod: 'native', lastMs: 1200, fallback: null, badge, count: 2 });
  it('a 形の合う値を返し、式が RENDERER_CAD_CONVERT_EXPRESSION', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv('SITE_VANTAGE_TEST_INFERENCE_ROOT', tmp());
    vi.stubEnv('SITE_VANTAGE_TEST_CAD_ROOT', tmp());
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const exec = vi.mocked(fake.webContents()!.executeJavaScript);
    for (const badge of [null, 'running', 'done'] as const) {
      exec.mockResolvedValueOnce(value(badge));
      expect(await hooks.cadConvert()).toEqual(value(badge));
      expect(exec).toHaveBeenLastCalledWith(RENDERER_CAD_CONVERT_EXPRESSION);
    }
    const wasm = { installed: false, lastEngine: 'wasm', lastMethod: 'wasmFallback', lastMs: 3.5, fallback: 'readFailed', badge: null, count: 0 };
    exec.mockResolvedValueOnce(wasm);
    expect(await hooks.cadConvert()).toEqual(wasm);
    exec.mockResolvedValueOnce(null);
    expect(await hooks.cadConvert()).toBeNull();
  });

  it('b 7 キー(count を含む)のどれかを欠かす・型を違える・知らないキーは形違いとして拒む', async () => {
    const read = (v: unknown) => createTestHooks(hookDeps({ readRendererCad: async () => v })).cadConvert();
    const good = value('done');
    for (const key of Object.keys(good)) {
      const { [key]: _omit, ...missing } = good as Record<string, unknown>;
      expect(await read(missing), `欠け ${key}`).toBeNull();
    }
    const wrong: Record<string, unknown> = { installed: 'yes', lastEngine: 'gpu', lastMethod: 'x', lastMs: -1, fallback: 3, badge: 'shown', count: -1 };
    for (const [key, v] of Object.entries(wrong)) expect(await read({ ...good, [key]: v }), key).toBeNull();
    for (const count of [1.5, '2', null]) expect(await read({ ...good, count }), `count ${String(count)}`).toBeNull();
    expect(await read({ ...good, extra: 1 })).toBeNull();
    expect(await read([])).toBeNull();
    expect(await createTestHooks(hookDeps({ readRendererCad: () => Promise.reject(new Error('x')) })).cadConvert()).toBeNull();
    expect(await createTestHooks(hookDeps({})).cadConvert()).toBeNull();
  });

  it('c 差し込み口が無効なら口が無い', async () => {
    await bootMain({ buildFlag: false, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(hooksGlobal()).toBeUndefined();
  });
});

describe('UT-9530 試験の口 maskService・maskServiceKill はマスクのヘルパーの状態・pid と kill をつなぎ、main.ts はヘルパーを配線して bundle を閉じる・終えるときに止める(詳細設計 §73.12.6)', () => {
  it('a 配線していれば probe と kill をそのまま返し、していなければ null と偽', () => {
    const probe = vi.fn(() => ({ state: 'ready' as const, pid: 77 }));
    const kill = vi.fn(() => true);
    const hooks = createTestHooks(hookDeps({ maskService: { probe, kill } }));
    expect(hooks.maskService()).toEqual({ state: 'ready', pid: 77 });
    expect(hooks.maskServiceKill()).toBe(true);
    expect(kill).toHaveBeenCalledTimes(1);
    const bare = createTestHooks(hookDeps());
    expect(bare.maskService()).toBeNull();
    expect(bare.maskServiceKill()).toBe(false);
  });

  it('b main.ts: 試験の口へ渡し、Backend の bundleClosed で MaskBackend と並べて止め、before-quit で上限つきで待つ', () => {
    const src = readFileSync(join(process.cwd(), 'src/main/main.ts'), 'utf8');
    expect(src).toMatch(/bundleClosed: \(\) => \{\n\s+void mask\.bundleClosed\(\);\n\s+void maskService\.bundleClosed\(\);\n\s+overlap\.bundleClosed\(\);\n\s+\}/);
    expect(src).toMatch(/registerMaskServiceIpc\(ipcMain, appContents, maskService, record\)/);
    expect(src).toMatch(/viewer,\n\s+maskService,\n\s+\}\),/);
    const quit = src.slice(src.indexOf("app.on('before-quit'"), src.indexOf("app.on('second-instance'"));
    expect(quit).toContain('const maskServiceDown = Promise.race([maskService.bundleClosed().catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, MASK_SERVICE_STOP_MS * 2 + 1000).unref())]);');
    expect(quit).toMatch(/Promise\.all\(\[[^\]]*maskDown, maskServiceDown\]\)\.finally\(\(\) => app\.quit\(\)\)/);
  });
});

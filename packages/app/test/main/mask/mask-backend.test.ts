// マスクのプロジェクトと書き出しの IPC の main の側(詳細設計 §73.3・§73.8。単体試験仕様 test-unit/mask.yml の UT-9397〜UT-9400・UT-9455〜UT-9461、mask-3.yml の UT-9490・UT-9491、nvd.yml の UT-9804・UT-9805)。
// 読み取りプロセスの口は作り物(呼ばれた回数と引数を記録する)。誤りは readerFailure で、本物の BundleReaderClient と同じ形にする。
// 書き出しは、道具の確かめ・ExportHost・ダイアログ・フォルダの表示・行の足し方を作り物にする。
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { Volume } from '../../../src/shared/be-core.ts';
import { CHANNELS, type InstanceView } from '../../../src/shared/bridge-api.ts';
import { MASK_PANO_DUPLICATE, MASK_PANO_INVALID, MASK_PANO_TARGET } from '../../../src/shared/mask-pano.ts';
import { type BundleKind, MASK_MAX_VOLUMES, type MaskExportEvent } from '../../../src/shared/mask-api.ts';
import { readerFailure } from '../../../src/main/bundle/reader-client.ts';
import type { ReaderOutputCheck, ReaderProjectState } from '../../../src/main/bundle/reader-protocol.ts';
import type { ExportEvent, ExportStartArgs, ExportStartResult } from '../../../src/main/mask/export-host.ts';
import { MaskBackend, MaskPanoRefusal, maskOutputDialog, registerMaskIpc, type MaskBundle, type PickedOutput } from '../../../src/main/mask/mask-backend.ts';
import type { MaskToolsLocation } from '../../../src/main/mask/mask-tools.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const PATH = '/data/site.mask.json';
const VOLUME: Volume = { id: 'v1', name: '区画 1', shape: { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 1, pointCloud: { method: 'cut' }, panorama: { method: 'none' } };

const NO_EXTRAS = { masks2d: [], export: {} };

function fakeReader(state: ReaderProjectState = { kind: 'none', extras: NO_EXTRAS }) {
  return {
    projectLoad: vi.fn(async () => ({ path: PATH, state })),
    projectSave: vi.fn(async (_v: unknown, _m?: readonly unknown[]) => undefined),
    projectReset: vi.fn(async () => undefined),
    checkOutput: vi.fn(async (_output: string): Promise<ReaderOutputCheck | { readonly rejected: string }> => ({ output: '', report: '', existing: [] })),
  };
}

/** 書き出しの作り物(ExportHost の 4 つの口・道具の確かめ・ダイアログ・フォルダの表示・行の足し方・送った出来事)。 */
function exportFakes() {
  let idle: (() => void) | null = null;
  const host = {
    busy: false,
    start: vi.fn(async (_args: ExportStartArgs): Promise<ExportStartResult> => {
      host.busy = true;
      return 'started';
    }),
    abort: vi.fn(() => undefined),
    whenIdle: vi.fn(() => (host.busy ? new Promise<void>((resolve) => (idle = resolve)) : Promise.resolve())),
    /** 書き出しが終わったことにする(whenIdle の待ちを解く)。 */
    finish: () => {
      host.busy = false;
      idle?.();
      idle = null;
    },
  };
  const tools = { locate: vi.fn(async (): Promise<MaskToolsLocation> => ({ ok: true, node: '/n/node', cliEntry: '/c/main.js' })) };
  // confirmed はダイアログが bundle の上書きを確かめたと信じてよいか(maskOutputDialog の値。試験の既定は真)。
  const picked: { value: string | null; confirmed: boolean } = { value: '/out/site_masked.bundle', confirmed: true };
  const pickSave = vi.fn(async (_defaultPath: string, _kind: BundleKind): Promise<PickedOutput | null> => (picked.value === null ? null : { path: picked.value, confirmed: picked.confirmed }));
  const reveal = vi.fn((_path: string) => undefined);
  const view: InstanceView = { id: 'b9', url: '', name: 'x', kind: 'bundle' } as unknown as InstanceView;
  const addBundle = vi.fn(async (_path: string): Promise<InstanceView | null> => view);
  const sent: MaskExportEvent[] = [];
  return { host, tools, picked, pickSave, reveal, view, addBundle, sent, send: (e: MaskExportEvent) => void sent.push(e) };
}

function backend(bundle: { current: MaskBundle | null }, fakes = exportFakes()) {
  return new MaskBackend({ current: () => bundle.current, tools: fakes.tools, exportHost: fakes.host, pickSave: fakes.pickSave, reveal: fakes.reveal, addBundle: fakes.addBundle, send: fakes.send });
}

const kindOf = async (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: unknown) => (e as { kind?: string }).kind ?? 'unknown',
  );

describe('UT-9397 load: 読み取りプロセスの none・ready・mismatch・invalid を MaskProjectView へ写す', () => {
  it('ready は volumes と masks2d の件数、どれも path を持つ', async () => {
    const data = { version: 3, source: { fileName: 'site.bundle', size: 1, serial: 's' }, volumes: [VOLUME], masks2d: [{ id: 'm1' }, { id: 'm2' }], export: {} };
    const cases: readonly [ReaderProjectState, unknown][] = [
      [{ kind: 'none', extras: NO_EXTRAS }, { kind: 'none', path: PATH }],
      [{ kind: 'ready', data, migrated: true, extras: { masks2d: data.masks2d, export: data.export } }, { kind: 'ready', path: PATH, volumes: [VOLUME], masks2d: [{ id: 'm1', mask: { id: 'm1' }, imageId: null }, { id: 'm2', mask: { id: 'm2' }, imageId: null }], migrated: true }],
      [{ kind: 'mismatch', fields: ['size', 'serial'] }, { kind: 'mismatch', path: PATH, fields: ['size', 'serial'] }],
      [{ kind: 'invalid', code: 'PROJECT_VERSION' }, { kind: 'invalid', path: PATH, code: 'PROJECT_VERSION' }],
    ];
    for (const [state, view] of cases) {
      const reader = fakeReader(state);
      expect(await backend({ current: { handle: 3, path: '/data/site.bundle', kind: 'bundle', reader, panos: [] } }).load(3), state.kind).toEqual(view);
      expect(reader.projectLoad).toHaveBeenCalledTimes(1);
    }
  });
});

describe('UT-9398 load・save・reset: 開いている bundle が無ければ unsupported、handle 違いは invalidArgument。読み取りプロセスを呼ばない', () => {
  it('IVION(current が null)と handle 違い', async () => {
    const reader = fakeReader();
    const none = backend({ current: null });
    expect(await kindOf(none.load(1))).toBe('unsupported');
    expect(await kindOf(none.save(1, [], []))).toBe('unsupported');
    expect(await kindOf(none.reset(1))).toBe('unsupported');
    const other = backend({ current: { handle: 2, path: '/data/site.bundle', kind: 'bundle', reader, panos: [] } });
    expect(await kindOf(other.load(1))).toBe('invalidArgument');
    expect(await kindOf(other.save(1, [], []))).toBe('invalidArgument');
    expect(await kindOf(other.reset(1))).toBe('invalidArgument');
    expect(reader.projectLoad).not.toHaveBeenCalled();
    expect(reader.projectSave).not.toHaveBeenCalled();
    expect(reader.projectReset).not.toHaveBeenCalled();
  });
});

describe('UT-9399 save: 配列でない・件数が MASK_MAX_VOLUMES + 1 は invalidArgument。読み取りプロセスを呼ばない', () => {
  it('守りの外は呼ばず、上限ちょうどは渡す', async () => {
    const reader = fakeReader();
    const b = backend({ current: { handle: 1, path: '/data/site.bundle', kind: 'bundle', reader, panos: [] } });
    for (const bad of [null, {}, 'x', 3, { length: 1 }]) expect(await kindOf(b.save(1, bad, [])), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(b.save(1, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => VOLUME), []))).toBe('invalidArgument');
    expect(reader.projectSave).not.toHaveBeenCalled();
    const max = Array.from({ length: MASK_MAX_VOLUMES }, () => VOLUME);
    expect(await b.save(1, max, [])).toBeNull();
    expect(reader.projectSave).toHaveBeenCalledWith(max, []);
    expect(await b.reset(1)).toBeNull();
    expect(reader.projectReset).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9400 save: 読み取りプロセスの failed は、その種類のまま返る(denied は forbidden、internal は invalid)。待ち続けない', () => {
  it('denied・internal', async () => {
    const reader = fakeReader();
    const b = backend({ current: { handle: 1, path: '/data/site.bundle', kind: 'bundle', reader, panos: [] } });
    reader.projectSave.mockRejectedValueOnce(readerFailure({ kind: 'denied' }));
    expect(await kindOf(b.save(1, [VOLUME], []))).toBe('forbidden');
    reader.projectSave.mockRejectedValueOnce(readerFailure({ kind: 'internal' }));
    expect(await kindOf(b.save(1, [VOLUME], []))).toBe('invalid');
    reader.projectReset.mockRejectedValueOnce(readerFailure({ kind: 'denied' }));
    expect(await kindOf(b.reset(1))).toBe('forbidden');
    reader.projectLoad.mockRejectedValueOnce(readerFailure({ kind: 'internal' }));
    expect(await kindOf(b.load(1))).toBe('invalid');
  });
});

// ---- 書き出し(§73.7・§73.8)----

const BUNDLE_PATH = '/data/site.bundle';
const CHECKED: ReaderOutputCheck = { output: '/out/site_masked.bundle', report: '/out/site_masked.report.json', existing: [] };

/** handle 1 の bundle を開いた MaskBackend と作り物。 */
function exporting(check: ReaderOutputCheck | { readonly rejected: string } = CHECKED) {
  const reader = fakeReader();
  reader.checkOutput.mockImplementation(async () => check);
  const bundle: { current: MaskBundle | null } = { current: { handle: 1, path: BUNDLE_PATH, kind: 'bundle', reader, panos: [] } };
  const fakes = exportFakes();
  const b = backend(bundle, fakes);
  return { b, bundle, reader, ...fakes };
}

describe('UT-9455 tools: 道具の確かめの成功は { ok: true }、失敗は理由だけ(パスを含まない)', () => {
  it('ok・nodeNotFound・nodeTooOld・cliNotFound', async () => {
    const s = exporting();
    expect(await s.b.tools()).toEqual({ ok: true });
    for (const reason of ['nodeNotFound', 'nodeTooOld', 'cliNotFound'] as const) {
      s.tools.locate.mockResolvedValueOnce({ ok: false, reason });
      expect(await s.b.tools()).toEqual({ ok: false, reason });
    }
  });
});

describe('UT-9456 exportPick: 既定のパスは <dir>/<name>_masked.bundle。取りやめは null、checkOutput の値とダイアログの confirmed を返し、断られたら { rejected } で覚えない', () => {
  it('a. 既定のパスと checkOutput の existing', async () => {
    const s = exporting({ ...CHECKED, existing: ['bundle', 'report'] });
    expect(await s.b.exportPick(1)).toEqual({ output: CHECKED.output, report: CHECKED.report, existing: ['bundle', 'report'], confirmed: true, kind: 'bundle' });
    // ダイアログの confirmed をそのまま返す(偽なら偽)。
    s.picked.confirmed = false;
    expect(await s.b.exportPick(1)).toMatchObject({ confirmed: false });
    expect(s.pickSave).toHaveBeenCalledWith('/data/site_masked.bundle', 'bundle');
    expect(s.reader.checkOutput).toHaveBeenCalledWith('/out/site_masked.bundle');
    // 拡張子が zip でも、拡張子を除いた名前に _masked.bundle を付ける。
    s.bundle.current = { handle: 1, path: '/d/x.y.zip', kind: 'bundle', reader: s.reader, panos: [] };
    await s.b.exportPick(1);
    expect(s.pickSave).toHaveBeenLastCalledWith('/d/x.y_masked.bundle', 'bundle');
  });

  it('b. 取りやめは null で checkOutput を呼ばない。前に選んだ出力先は残る', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    s.picked.value = null;
    expect(await s.b.exportPick(1)).toBeNull();
    expect(s.reader.checkOutput).toHaveBeenCalledTimes(1);
    expect(await s.b.exportStart(1, false)).toBe('started');
  });

  it('c. 断られた出力先は符号だけを返して覚えない(出力先を選んでいなければ exportStart は invalidArgument)', async () => {
    const s = exporting({ rejected: 'OUTPUT_SAME_AS_INPUT' });
    s.picked.value = BUNDLE_PATH;
    expect(await s.b.exportPick(1)).toEqual({ rejected: 'OUTPUT_SAME_AS_INPUT' });
    expect(await kindOf(s.b.exportStart(1, true))).toBe('invalidArgument');
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('d. IVION(current が null)は unsupported、handle 違いは invalidArgument でダイアログを出さない', async () => {
    const s = exporting();
    expect(await kindOf(s.b.exportPick(2))).toBe('invalidArgument');
    s.bundle.current = null;
    expect(await kindOf(s.b.exportPick(1))).toBe('unsupported');
    expect(s.pickSave).not.toHaveBeenCalled();
  });
});

describe('UT-9457 exportStart: 出力先を選んでいない・existing があって force 偽は invalidArgument。道具が無ければ unavailable で子を起こさない。引数は bundle・projectLoad の path・出力・force', () => {
  it('a. 守り', async () => {
    const s = exporting({ ...CHECKED, existing: ['report'] });
    expect(await kindOf(s.b.exportStart(1, false))).toBe('invalidArgument');
    await s.b.exportPick(1);
    expect(await kindOf(s.b.exportStart(1, false))).toBe('invalidArgument');
    expect(await kindOf(s.b.exportStart(2, true))).toBe('invalidArgument');
    s.tools.locate.mockResolvedValueOnce({ ok: false, reason: 'nodeTooOld' });
    expect(await s.b.exportStart(1, true)).toBe('unavailable');
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('b. 引数と busy', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    expect(await s.b.exportStart(1, false)).toBe('started');
    expect(s.host.start).toHaveBeenCalledWith({ input: BUNDLE_PATH, project: PATH, output: CHECKED.output, force: false });
    expect(await s.b.exportStart(1, false)).toBe('busy');
    expect(s.host.start).toHaveBeenCalledTimes(1);
    s.host.finish();
    expect(await s.b.exportStart(1, true)).toBe('started');
    expect(s.host.start).toHaveBeenLastCalledWith({ input: BUNDLE_PATH, project: PATH, output: CHECKED.output, force: true });
  });
});

describe('UT-9458 出来事の写し: warning・failed は符号だけ(params もパスも含まない)、done の outputName はファイル名だけ、progress は entry を持たない', () => {
  it('5 種類と知らない段', () => {
    const s = exporting();
    const events: ExportEvent[] = [
      { kind: 'progress', phase: 'write', done: 3, total: 9, entry: '/secret/d0/pano/00000.nvr' },
      { kind: 'progress', phase: 'unknown', done: 1, total: 1 },
      { kind: 'warning', code: 'VOLUME_NOT_VISIBLE', params: { volume: 'v1', path: '/secret/x' } },
      { kind: 'failed', code: 'OUTPUT_EXISTS', params: { path: '/secret/out.bundle' } },
      { kind: 'aborted' },
      { kind: 'done', output: '/secret/dir/out.bundle', report: '/secret/dir/out.report.json', elapsedMs: 1500 },
    ];
    for (const e of events) s.b.exportEvent(e);
    expect(s.sent).toEqual([
      { kind: 'progress', phase: 'write', done: 3, total: 9 },
      { kind: 'warning', code: 'VOLUME_NOT_VISIBLE' },
      { kind: 'failed', code: 'OUTPUT_EXISTS' },
      { kind: 'aborted' },
      { kind: 'done', outputName: 'out.bundle', elapsedMs: 1500 },
    ]);
    expect(JSON.stringify(s.sent)).not.toContain('/secret');
  });
});

describe('UT-9459 bundleClosed: 動いている書き出しを abort し、止まるまで待つ。出力先と最後の出力を忘れ、その後の exportReveal・exportOpen は何もしない', () => {
  it('abort と待ち、忘れる', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    await s.b.exportStart(1, false);
    s.b.exportEvent({ kind: 'done', output: CHECKED.output, report: CHECKED.report, elapsedMs: 1 });
    // 2 つめの書き出しを動かしたまま閉じる。
    s.host.busy = false;
    await s.b.exportStart(1, false);
    let closed = false;
    const closing = s.b.bundleClosed().then(() => (closed = true));
    await Promise.resolve();
    expect(s.host.abort).toHaveBeenCalledTimes(1);
    expect(closed).toBe(false);
    // 閉じた後に届いた done は最後の出力にしない。
    s.b.exportEvent({ kind: 'done', output: '/late/out.bundle', report: '', elapsedMs: 1 });
    s.host.finish();
    await closing;
    expect(closed).toBe(true);
    expect(await s.b.exportReveal()).toBeNull();
    expect(await s.b.exportOpen()).toBeNull();
    expect(s.reveal).not.toHaveBeenCalled();
    expect(s.addBundle).not.toHaveBeenCalled();
    expect(await kindOf(s.b.exportStart(1, false))).toBe('invalidArgument');
    // 書き出しが無いときも待たずに終わる。
    await s.b.bundleClosed();
  });
});

describe('UT-9460 exportOpen・exportReveal: 最後の書き出しが done なら、その出力のパスで addBundle・reveal を呼ぶ。done でなければ何もしない', () => {
  it('done の前後と、次の書き出しを始めた後', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    expect(await s.b.exportOpen()).toBeNull();
    await s.b.exportStart(1, false);
    expect(await s.b.exportOpen()).toBeNull();
    // CLI が改名した後のパス(renamed の bundle)を使う。
    s.b.exportEvent({ kind: 'done', output: '/out/site_masked.bundle', report: '/out/site_masked.report.json', elapsedMs: 5 });
    expect(await s.b.exportOpen()).toBe(s.view);
    expect(s.addBundle).toHaveBeenCalledWith('/out/site_masked.bundle');
    expect(await s.b.exportReveal()).toBeNull();
    expect(s.reveal).toHaveBeenCalledWith('/out/site_masked.bundle');
    // 次の書き出しを始めたら、終わるまで前の出力は使わない。失敗で終われば null のまま。
    s.host.finish();
    await s.b.exportStart(1, false);
    s.b.exportEvent({ kind: 'failed', code: 'X', params: {} });
    expect(await s.b.exportOpen()).toBeNull();
    expect(s.addBundle).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9461 registerMaskIpc は書き出しの 6 本を登録し、handle と force の形を見る', () => {
  it('チャネルと引数の守り', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const handlers = {
      load: vi.fn(),
      save: vi.fn(),
      reset: vi.fn(),
      tools: vi.fn(async () => ({ ok: true })),
      exportPick: vi.fn(async () => null),
      exportStart: vi.fn(async () => 'started' as const),
      exportAbort: vi.fn(async () => null),
      exportReveal: vi.fn(async () => null),
      exportOpen: vi.fn(async () => null),
    };
    registerMaskIpc(ipcMain, () => contents, handlers);
    expect(new Set(routes.keys())).toEqual(new Set([CHANNELS.maskLoad, CHANNELS.maskSave, CHANNELS.maskReset, CHANNELS.maskTools, CHANNELS.maskExportPick, CHANNELS.maskExportStart, CHANNELS.maskExportAbort, CHANNELS.maskExportReveal, CHANNELS.maskExportOpen]));
    const call = (channel: string, ...args: unknown[]) => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as never, ...args);
    expect(await call(CHANNELS.maskExportStart, 1, 'yes')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.maskExportStart, 'x', true)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.maskExportPick, -1)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.exportStart).not.toHaveBeenCalled();
    expect(await call(CHANNELS.maskExportStart, 1, true)).toEqual({ ok: true, value: 'started' });
    expect(handlers.exportStart).toHaveBeenCalledWith(1, true);
    expect(await call(CHANNELS.maskTools)).toEqual({ ok: true, value: { ok: true } });
    for (const channel of [CHANNELS.maskExportAbort, CHANNELS.maskExportReveal, CHANNELS.maskExportOpen]) expect(await call(channel)).toEqual({ ok: true, value: null });
  });
});

describe('UT-9490 maskOutputDialog: Linux 以外は showOverwriteConfirmation を渡して confirmed 真、Linux は渡さず confirmed 偽(詳細設計 §73.9.2)', () => {
  it('win32・darwin・linux', () => {
    for (const platform of ['win32', 'darwin'] as const) {
      const d = maskOutputDialog('/d/site_masked.bundle', platform, 'bundle');
      expect(d.confirmed, platform).toBe(true);
      expect(d.options).toEqual({ defaultPath: '/d/site_masked.bundle', filters: [{ name: 'bundle', extensions: ['bundle'] }], properties: ['showOverwriteConfirmation'] });
    }
    const linux = maskOutputDialog('/d/site_masked.bundle', 'linux', 'bundle');
    expect(linux.confirmed).toBe(false);
    expect(linux.options).toEqual({ defaultPath: '/d/site_masked.bundle', filters: [{ name: 'bundle', extensions: ['bundle'] }] });
    expect(linux.options.properties).toBeUndefined();
  });
});

describe('UT-9491 exportPick・exportStart: 待つ間に bundle が替わったら aborted で、出力先を覚えず子を起こさない', () => {
  it('a. ダイアログの間に替わった exportPick は aborted で覚えない', async () => {
    const s = exporting();
    s.pickSave.mockImplementationOnce(async () => {
      s.bundle.current = { handle: 2, path: '/data/other.bundle', kind: 'bundle', reader: s.reader, panos: [] };
      return { path: '/out/site_masked.bundle', confirmed: true };
    });
    expect(await kindOf(s.b.exportPick(1))).toBe('aborted');
    // 覚えていないので、元の handle でも新しい handle でも exportStart は invalidArgument。
    s.bundle.current = { handle: 1, path: BUNDLE_PATH, kind: 'bundle', reader: s.reader, panos: [] };
    expect(await kindOf(s.b.exportStart(1, true))).toBe('invalidArgument');
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('b. 道具を確かめる(locate)間に bundle が替わった exportStart は aborted で子を起こさない', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    s.tools.locate.mockImplementationOnce(async () => {
      s.bundle.current = { handle: 1, path: BUNDLE_PATH, kind: 'bundle', reader: fakeReader(), panos: [] };
      return { ok: true, node: '/n/node', cliEntry: '/c/main.js' };
    });
    expect(await kindOf(s.b.exportStart(1, false))).toBe('aborted');
    expect(s.host.start).not.toHaveBeenCalled();
  });

  it('c. 待つ間に bundleClosed で出力先を忘れた exportStart は aborted で子を起こさない', async () => {
    const s = exporting();
    await s.b.exportPick(1);
    s.tools.locate.mockImplementationOnce(async () => {
      await s.b.bundleClosed();
      return { ok: true, node: '/n/node', cliEntry: '/c/main.js' };
    });
    expect(await kindOf(s.b.exportStart(1, false))).toBe('aborted');
    expect(s.host.start).not.toHaveBeenCalled();
  });
});

describe('UT-9520 extras: 最後の load・reset の区画のほかの中身を覚え、レンダラへの値には入れない(詳細設計 §73.12.4)', () => {
  it('ready・none・mismatch・reset・handle 違い・閉じる・待つ間に替わった bundle', async () => {
    const extras = { masks2d: [{ id: 'm1' }], export: { occlusion: { marginPx: 4 } } };
    const data = { version: 3, source: { fileName: 'site.bundle', size: 1, serial: 's' }, volumes: [VOLUME], masks2d: extras.masks2d, export: extras.export };
    const reader = fakeReader({ kind: 'ready', data, migrated: false, extras });
    const bundle: { current: MaskBundle | null } = { current: { handle: 1, path: '/data/site.bundle', kind: 'bundle', reader, panos: [] } };
    const b = backend(bundle);
    expect(b.extras(1)).toBeNull();
    const view = await b.load(1);
    expect(view).not.toHaveProperty('extras');
    expect(b.extras(1)).toEqual(extras);
    expect(b.extras(2)).toBeNull();
    // reset は空のプロジェクトの中身。
    await b.reset(1);
    expect(b.extras(1)).toEqual({ masks2d: [], export: {} });
    // mismatch は null、none は読み取りプロセスの空の中身。
    reader.projectLoad.mockResolvedValueOnce({ path: PATH, state: { kind: 'mismatch', fields: ['serial'] } });
    await b.load(1);
    expect(b.extras(1)).toBeNull();
    reader.projectLoad.mockResolvedValueOnce({ path: PATH, state: { kind: 'none', extras: NO_EXTRAS } });
    await b.load(1);
    expect(b.extras(1)).toEqual(NO_EXTRAS);
    // 読めなかった load の後は前の中身を残さない。
    reader.projectLoad.mockRejectedValueOnce(readerFailure({ kind: 'internal' }));
    expect(await kindOf(b.load(1))).not.toBeNull();
    expect(b.extras(1)).toBeNull();
    await b.load(1);
    await b.bundleClosed();
    expect(b.extras(1)).toBeNull();
    // 待つ間に bundle が替わったら覚えない(同じ handle の別の bundle にも返さない)。
    let release!: () => void;
    reader.projectLoad.mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ path: PATH, state: { kind: 'ready', data, migrated: false, extras } }))));
    const pending = b.load(1);
    bundle.current = { handle: 1, path: '/data/other.bundle', kind: 'bundle', reader: fakeReader(), panos: [] };
    release();
    await pending;
    expect(b.extras(1)).toBeNull();
  });
});

// ---- パノラマの 2D のマスクの読み書き(詳細設計 §73.18。UT-9641〜UT-9644) ----

const PANOS = [
  { imageId: 1_000_000, dataset: 'dsA', index: 0, format: 'equirect', position: [0, 0, 0] },
  { imageId: 1_000_001, dataset: 'dsA', index: 1, format: 'equirect', position: [1, 0, 0] },
  { imageId: 2_000_000, dataset: 'dsB', index: 0, format: 'equirect', position: [2, 0, 0] },
] as const;
const RECT = { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 } as const;
/** bundle-editor が作った・知らない項目を持つ 2D のマスク(名前なし)と、見つからないパノラマのマスク。 */
const READ = [
  { id: 'm1', target: { dataset: 'dsA', index: 1, 'x-t': 1 }, shape: { ...RECT, 'x-s': 2 }, panorama: { method: 'gaussian', strengthDeg: 1 }, 'x-in-mask': { a: [1] } },
  { id: 'm2', name: '名前', target: { dataset: 'gone', index: 7 }, shape: RECT, panorama: { method: 'fill', fillColor: '#010203' } },
];

async function panoWorld(read: readonly unknown[] = READ) {
  const data = { version: 3, source: { fileName: 'site.bundle', size: 1, serial: 's' }, volumes: [VOLUME], masks2d: read, export: { occlusion: { marginPx: 2 } } };
  const reader = fakeReader({ kind: 'ready', data, migrated: false, extras: { masks2d: read, export: data.export as never } });
  const b = backend({ current: { handle: 1, path: '/data/site.bundle', kind: 'bundle', reader, panos: PANOS } });
  const view = await b.load(1);
  if (view.kind !== 'ready') throw new Error('ready でない');
  /** 読んだ値をそのまま保存に渡す列。 */
  const echo = view.masks2d.map((m) => ({ id: m.id, mask: m.mask, imageId: m.imageId }));
  const saved = (n = 0): unknown[] => reader.projectSave.mock.calls[n]![1] as unknown[];
  return { b, reader, view, echo, saved };
}

describe('UT-9641 load: 2D のマスクは target を除いて(知らない項目は残して)返し、imageId は target から引く。引けなければ null', () => {
  it('値', async () => {
    const w = await panoWorld();
    expect(w.view.masks2d).toEqual([
      { id: 'm1', mask: { id: 'm1', shape: { ...RECT, 'x-s': 2 }, panorama: { method: 'gaussian', strengthDeg: 1 }, 'x-in-mask': { a: [1] } }, imageId: 1_000_001 },
      { id: 'm2', mask: { id: 'm2', name: '名前', shape: RECT, panorama: { method: 'fill', fillColor: '#010203' } }, imageId: null },
    ]);
    for (const m of w.view.masks2d) expect('target' in m.mask).toBe(false);
    // フォルダ名はどこにも出ない。
    expect(JSON.stringify(w.view)).not.toContain('dsA');
  });
});

describe('UT-9642 save: 読んだマスクを触らずに渡すと、ファイルの masks2d は読んだときと同じ(知らない項目・target の中の項目・見つからないマスクも)', () => {
  it('toEqual とキーの順', async () => {
    const w = await panoWorld();
    expect(await w.b.save(1, [VOLUME], w.echo)).toBeNull();
    expect(w.saved()).toEqual(READ);
    expect(w.saved().map((m) => Object.keys(m as object))).toEqual(READ.map((m) => Object.keys(m)));
  });
  it('読んだマスクの id に違う imageId を付けても target は変わらない。形が 64 点を越える・0.2° 未満でも、触っていなければ断らない', async () => {
    const w = await panoWorld();
    await w.b.save(1, [], [{ ...w.echo[0]!, imageId: 2_000_000 }, w.echo[1]!]);
    expect((w.saved()[0] as { target: unknown }).target).toEqual({ dataset: 'dsA', index: 1, 'x-t': 1 });
    const tiny = [{ ...READ[0]!, shape: { type: 'rect', latMin: 0, latMax: 0.1, lonMin: 0, lonMax: 1 } }];
    const t = await panoWorld(tiny);
    await t.b.save(1, [], t.echo);
    expect(t.saved()).toEqual(tiny);
    // 形はそのままで名前・処理だけを直しても断らない(形は読んだ値のまま)。
    const renamed = [{ ...t.echo[0]!, mask: { ...t.echo[0]!.mask, name: 'x', panorama: { method: 'fill' } } }];
    await t.b.save(1, [], renamed);
    expect(t.saved(1)).toEqual([{ ...tiny[0]!, name: 'x', panorama: { method: 'fill' } }]);
    // 形を触れば断る。
    const reshaped = [{ ...t.echo[0]!, mask: { ...t.echo[0]!.mask, shape: { type: 'rect', latMin: 0, latMax: 0.1, lonMin: 0, lonMax: 2 } } }];
    expect(await kindOf(t.b.save(1, [], reshaped))).toBe('invalidArgument');
  });
});

describe('UT-9643 save: 新しいマスクは imageId から target が付く。引けない imageId は MASK_PANO_TARGET で断り、ファイルを書かない', () => {
  const fresh = (id: string, imageId: number | null, extra: object = {}) => ({ id, imageId, mask: { id, shape: RECT, panorama: { method: 'gaussian' }, ...extra } });
  it('target を付ける。書いた後は、足したマスクの target を覚える(次の保存は imageId を見ない)', async () => {
    const w = await panoWorld();
    await w.b.save(1, [], [...w.echo, fresh('n1', 2_000_000)]);
    expect(w.saved()[2]).toEqual({ id: 'n1', target: { dataset: 'dsB', index: 0 }, shape: RECT, panorama: { method: 'gaussian' } });
    await w.b.save(1, [], [...w.echo, fresh('n1', 1_000_000)]);
    expect((w.saved(1)[2] as { target: unknown }).target).toEqual({ dataset: 'dsB', index: 0 });
  });
  it('引けない・null・整数でない imageId', async () => {
    const w = await panoWorld();
    for (const bad of [null, 999, 3_000_000]) {
      const e = await w.b.save(1, [], [...w.echo, fresh('n1', bad)]).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(MaskPanoRefusal);
      expect((e as MaskPanoRefusal).code, String(bad)).toBe(MASK_PANO_TARGET);
      expect((e as MaskPanoRefusal).kind).toBe('invalidArgument');
    }
    for (const bad of [1.5, '1000000', -1]) expect((await w.b.save(1, [], [fresh('n1', bad as never)]).catch((x: unknown) => x) as MaskPanoRefusal).code, String(bad)).toBe(MASK_PANO_INVALID);
    expect(w.reader.projectSave).not.toHaveBeenCalled();
  });
});

describe('UT-9644 save: main がレンダラの値を確かめ直す(配列・件数・id の重なり・形・target の混入)。誤りはファイルを書かない', () => {
  const fresh = (id: string, extra: object = {}, mask: object = {}) => ({ id, imageId: 1_000_000, mask: { id, shape: RECT, panorama: { method: 'gaussian' }, ...mask }, ...extra });
  it('符号', async () => {
    const w = await panoWorld([]);
    const code = async (masks2d: unknown): Promise<string> => ((await w.b.save(1, [], masks2d).catch((x: unknown) => x)) as { code?: string; kind?: string }).code ?? ((await w.b.save(1, [], masks2d).catch((x: unknown) => x)) as { kind: string }).kind;
    expect(await code(null)).toBe('invalidArgument');
    expect(await code({})).toBe('invalidArgument');
    expect(await code(Array.from({ length: 10_001 }, (_, i) => fresh(`m${i}`)))).toBe('invalidArgument');
    expect(await code([fresh('a'), fresh('a')])).toBe(MASK_PANO_DUPLICATE);
    for (const bad of [null, 3, { id: 1 }, { id: 'a' }, { id: 'a', mask: 3 }, fresh('a', {}, { id: 'b' }), fresh('a', {}, { target: { dataset: 'dsA', index: 0 } }), fresh('a', {}, { shape: null }), fresh('a', {}, { panorama: null })]) {
      expect(await code([bad]), JSON.stringify(bad)).toBe(MASK_PANO_INVALID);
    }
    // 形(core の確かめと 64 点・0.2°)。
    const shapes = [
      { type: 'rect', latMin: 0, latMax: 1, lonMin: 0, lonMax: 0.1 },
      { type: 'polygon', points: [[0, 0], [1, 1]] },
      { type: 'polygon', points: [[0, 0], [10, 10], [10, 0], [0, 10]] },
      { type: 'polygon', points: Array.from({ length: 65 }, (_, i) => [Math.sin(i) * 3, Math.cos(i) * 3]) },
    ];
    for (const shape of shapes) expect(await code([fresh('a', {}, { shape })]), JSON.stringify(shape).slice(0, 40)).toBe(MASK_PANO_INVALID);
    expect(w.reader.projectSave).not.toHaveBeenCalled();
    // 継ぎ目を跨ぐ矩形・上限ちょうどは通る。
    await w.b.save(1, [], [fresh('a', {}, { shape: { type: 'rect', latMin: -5, latMax: 5, lonMin: 170, lonMax: -170 } })]);
    expect(w.reader.projectSave).toHaveBeenCalledTimes(1);
  });
  it('読み取りプロセスの failed(core の検査・書けない)はそのまま返り、覚えを替えない', async () => {
    const w = await panoWorld();
    w.reader.projectSave.mockRejectedValueOnce(readerFailure({ kind: 'denied' }));
    expect(await kindOf(w.b.save(1, [], [...w.echo, fresh('n1')]))).toBe('forbidden');
    // 書けなかったマスクの target は覚えていない(imageId が合わなければ断る)。
    expect(((await w.b.save(1, [], [...w.echo, { ...fresh('n1'), imageId: null }]).catch((x: unknown) => x)) as MaskPanoRefusal).code).toBe(MASK_PANO_TARGET);
  });
});

// ---- NVD の書き出し(詳細設計 §75.2)----

describe('UT-9804 maskOutputDialog: 絞り込みは種類で決める(NVD は .nvd、bundle は .bundle)。confirmed の決まりは種類によらない', () => {
  it('nvd・bundle × win32・linux', () => {
    const win = maskOutputDialog('/d/site_masked.nvd', 'win32', 'nvd');
    expect(win.confirmed).toBe(true);
    expect(win.options).toEqual({ defaultPath: '/d/site_masked.nvd', filters: [{ name: 'NVD', extensions: ['nvd'] }], properties: ['showOverwriteConfirmation'] });
    const linux = maskOutputDialog('/d/site_masked.nvd', 'linux', 'nvd');
    expect(linux.confirmed).toBe(false);
    expect(linux.options).toEqual({ defaultPath: '/d/site_masked.nvd', filters: [{ name: 'NVD', extensions: ['nvd'] }] });
    expect(maskOutputDialog('/d/site_masked.bundle', 'win32', 'bundle').options.filters).toEqual([{ name: 'bundle', extensions: ['bundle'] }]);
  });
});

describe('UT-9805 exportPick: 既定の名前と絞り込みは中身の種類で決め(拡張子によらない)、答えに kind を入れる', () => {
  it('a. NVD は <名前>_masked.nvd(.nvd・.zip とも)、bundle は <名前>_masked.bundle', async () => {
    const s = exporting();
    s.bundle.current = { handle: 1, path: '/d/site.nvd', kind: 'nvd', reader: s.reader, panos: [] };
    expect(await s.b.exportPick(1)).toMatchObject({ kind: 'nvd' });
    expect(s.pickSave).toHaveBeenLastCalledWith('/d/site_masked.nvd', 'nvd');
    s.bundle.current = { handle: 1, path: '/d/site.zip', kind: 'nvd', reader: s.reader, panos: [] };
    expect(await s.b.exportPick(1)).toMatchObject({ kind: 'nvd' });
    expect(s.pickSave).toHaveBeenLastCalledWith('/d/site_masked.nvd', 'nvd');
    s.bundle.current = { handle: 1, path: '/d/site.bundle', kind: 'bundle', reader: s.reader, panos: [] };
    expect(await s.b.exportPick(1)).toMatchObject({ kind: 'bundle' });
    expect(s.pickSave).toHaveBeenLastCalledWith('/d/site_masked.bundle', 'bundle');
  });

  it('b. NVD で選んだ後に閉じて bundle を開くと、前の種類が残らない', async () => {
    const s = exporting();
    s.bundle.current = { handle: 1, path: '/d/site.nvd', kind: 'nvd', reader: s.reader, panos: [] };
    await s.b.exportPick(1);
    await s.b.bundleClosed();
    s.bundle.current = { handle: 2, path: '/d/other.bundle', kind: 'bundle', reader: s.reader, panos: [] };
    expect(await s.b.exportPick(2)).toMatchObject({ kind: 'bundle' });
    expect(s.pickSave).toHaveBeenLastCalledWith('/d/other_masked.bundle', 'bundle');
  });
});

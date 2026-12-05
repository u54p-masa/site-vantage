// マスクの写るパノラマの数え上げとパノラマのプレビューと重ね表示(詳細設計 §73.13.2・§73.13.3・§73.14.4・§73.15.2。単体試験仕様 test-unit/mask-4.yml の UT-9536〜UT-9543、mask-5.yml の UT-9559〜UT-9565・UT-9589〜UT-9594)。
// bridge は作り物(応えを試験が返す)、時計は偽(schedule に渡した関数を試験が呼ぶ)、MaskService・サイト・設定・パノラマの表示は signal の作り物。sync() は app.config の effect の代わりに試験が呼ぶ。
import type { MaskPanoSession } from '../../../src/renderer/services/mask-pano-session.ts';
import { computed, signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { Volume } from '../../../src/shared/be-core.ts';
import type { MaskToolsStatus } from '../../../src/shared/mask-api.ts';
import type { MaskPanoPreview, MaskPanoView } from '../../../src/shared/mask-pano.ts';
import type { MaskOverlayValue, MaskServiceEvent } from '../../../src/shared/mask-service-api.ts';
import { newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { MASK_COUNT_DEBOUNCE_MS, MASK_OVERLAY_DRAG_MS, MASK_PREVIEW_DEBOUNCE_MS, MaskPreviewService } from '../../../src/renderer/services/mask-preview.service.ts';
import type { MaskExportState, MaskStatus } from '../../../src/renderer/services/mask.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { mergeSettings } from '../../../src/renderer/services/settings.service.ts';

const SHAPE: MaskShape = { kind: 'rect', origin: [1, 2, 3], orientationDeg: [0, 0, 0], vertices: [[-1, -1], [1, -1], [1, 1], [-1, 1]], bottom: 0, top: 2 };
const MOVED: MaskShape = { ...SHAPE, origin: [4, 2, 3] };
const vol = (id: string, shape: MaskShape = SHAPE, name = id): Volume => newMaskVolume(id, name, shape);
const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

interface Pending {
  readonly run: () => void;
  readonly ms: number;
  cancelled: boolean;
}

function setup(opts: { open?: boolean; volumes?: readonly Volume[]; imageId?: number | null; panoPreview?: boolean; overlay?: boolean } = {}) {
  const status: WritableSignal<MaskStatus> = signal('ready');
  const volumes = signal<readonly Volume[]>(opts.volumes ?? [vol('a'), vol('b', MOVED)]);
  /** セッションの形を当てた列(null なら volumes のまま)。 */
  const effective = signal<readonly Volume[] | null>(null);
  const effectiveVolumes = computed(() => effective() ?? volumes());
  /** 保存した 2D のマスク(MaskService.masks2d。§73.18.4)。 */
  const masks2d = signal<readonly MaskPanoView[]>([]);
  /** パノラマのマスクのセッション(MaskService.panoSession。§73.21.4。中身は読まないので作り物の物でよい)。 */
  const panoSession = signal<MaskPanoSession | null>(null);
  /** パノラマの表示の今の地点(点群の表示は null)。 */
  const imageId = signal<number | null>(opts.imageId ?? null);
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { panels: { mask: { panoPreview: opts.panoPreview ?? true, overlay: opts.overlay ?? false } } }));
  /** 編集中の区画の id(MaskService.editingId)。 */
  const editingId = signal<string | null>(null);
  /** 編集のセッションの間か(MaskService.editing。既定は editingId が null でない間。試験が上書きできる)。 */
  const editingOverride = signal<boolean | null>(null);
  const editing = computed(() => editingOverride() ?? editingId() !== null);
  /** maskOverlay の応えの約束と引数(呼ばれた順)。 */
  const overlays: { readonly args: readonly [number, number, readonly Volume[], boolean]; readonly resolve: (r: Result<MaskOverlayValue>) => void }[] = [];
  const patches: SettingsPatch[] = [];
  const refreshImage = vi.fn(async () => undefined);
  /** maskPreview の応えの約束(呼ばれた順)。 */
  const previews: ((r: Result<{ changed: number }>) => void)[] = [];
  const clears: ((r: Result<null>) => void)[] = [];
  const tools = signal<MaskToolsStatus | null>({ ok: true });
  /** 道具の確かめの IPC が失敗した(MaskService.toolsFailed)。retryTools は MaskService.retryTools。 */
  const toolsFailed = signal(false);
  const retryTools = vi.fn();
  const exportState = signal<MaskExportState>({ kind: 'idle' });
  const handle = signal<number | null>(7);
  const enabled = signal(true);
  /** maskCount の応えの約束(頼みの番号 → 解決)。 */
  const answers = new Map<number, (r: Result<null>) => void>();
  const bridge = {
    maskCount: vi.fn((_h: number, request: number, _v: readonly Volume[]) => new Promise<Result<null>>((resolve) => answers.set(request, resolve))),
    maskCountCancel: vi.fn(async (): Promise<Result<null>> => ok(null)),
    maskServiceRetry: vi.fn(async (_h: number): Promise<Result<null>> => ok(null)),
    maskPreview: vi.fn((_h: number, _imageId: number, _v: readonly Volume[], _m: readonly MaskPanoPreview[]) => new Promise<Result<{ changed: number }>>((resolve) => previews.push(resolve))),
    maskPreviewClear: vi.fn((_h: number) => new Promise<Result<null>>((resolve) => clears.push(resolve))),
    maskOverlay: vi.fn((h: number, imageId: number, v: readonly Volume[], coarse: boolean) => new Promise<Result<MaskOverlayValue>>((resolve) => overlays.push({ args: [h, imageId, v, coarse], resolve }))),
    maskCloudPreview: vi.fn(async (_h: number, _v: readonly { readonly key: string; readonly volume: Volume }[]) => ok({ paints: [], invalid: [] })),
  };
  const timers: Pending[] = [];
  const svc = new MaskPreviewService({
    bridge,
    mask: { status, volumes, tools, toolsFailed, retryTools, exportState, effectiveVolumes, editing, editingId, effectiveMasks2d: masks2d, panoSession },
    site: { handle, mask: enabled },
    settings: {
      settings,
      patch: async (p: SettingsPatch) => {
        patches.push(p);
        settings.set(mergeSettings(settings(), p));
        return true;
      },
    },
    pano: { imageId, refreshImage },
    schedule: (run, ms) => {
      const p: Pending = { run, ms, cancelled: false };
      timers.push(p);
      return () => {
        p.cancelled = true;
      };
    },
  });
  /** 待っている(取り消していない)間引きを進める。 */
  const tick = (): void => {
    for (const p of timers.splice(0)) if (!p.cancelled) p.run();
  };
  const live = (): Pending[] => timers.filter((p) => !p.cancelled);
  svc.sync();
  if (opts.open !== false) svc.setSectionOpen(true);
  const lastRequest = (): number => bridge.maskCount.mock.calls.at(-1)![1];
  const count = (request: number, full: boolean, rows: { id: string; done: number; total: number; found?: number[]; unreadable?: number }[]): MaskServiceEvent => ({
    kind: 'count',
    request,
    full,
    rows: rows.map((r) => ({ id: r.id, done: r.done, total: r.total, found: r.found ?? [], unreadable: r.unreadable ?? 0 })),
  });
  /** 待っている(取り消していない)プレビューの間引き(400 ms)だけを進める。 */
  const tickPreview = (): void => {
    for (const p of timers.filter((x) => !x.cancelled && x.ms === MASK_PREVIEW_DEBOUNCE_MS)) {
      timers.splice(timers.indexOf(p), 1);
      p.run();
    }
  };
  const livePreview = (): Pending[] => live().filter((p) => p.ms === MASK_PREVIEW_DEBOUNCE_MS);
  /** 待っている(取り消していない)重ね表示の粗い追従の間隔(100 ms)を進める。 */
  const tickGate = (): void => {
    for (const p of timers.filter((x) => !x.cancelled && x.ms === MASK_OVERLAY_DRAG_MS)) {
      timers.splice(timers.indexOf(p), 1);
      p.run();
    }
  };
  return { svc, bridge, status, volumes, masks2d, panoSession, effective, imageId, settings, patches, refreshImage, previews, clears, overlays, editingId, tools, toolsFailed, retryTools, exportState, handle, enabled, answers, timers, tick, tickPreview, tickGate, live, livePreview, lastRequest, count };
}

describe('UT-9536 区画を開いていない間は maskCount を呼ばない。開くと、ready・道具がある・書き出していないときに 500 ms の後で 1 回呼ぶ', () => {
  it('開く前は呼ばず、開くと間引きの後で 1 回', () => {
    const t = setup({ open: false });
    t.svc.sync();
    expect(t.live()).toHaveLength(0);
    expect(t.bridge.maskCount).not.toHaveBeenCalled();
    t.svc.setSectionOpen(true);
    expect(t.live().map((p) => p.ms)).toEqual([MASK_COUNT_DEBOUNCE_MS]);
    expect(MASK_COUNT_DEBOUNCE_MS).toBe(500);
    // 何度 sync しても、待ちは 1 つ。
    t.svc.sync();
    t.svc.sync();
    expect(t.live()).toHaveLength(1);
    expect(t.bridge.maskCount).not.toHaveBeenCalled();
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
    const [handle, request, volumes] = t.bridge.maskCount.mock.calls[0]!;
    expect(handle).toBe(7);
    expect(request).toBeGreaterThan(0);
    expect(volumes.map((v) => v.id)).toEqual(['a', 'b']);
    t.svc.sync();
    expect(t.live()).toHaveLength(0);
  });
  it('形の読めない区画は送らない。区画が無ければ頼まない', () => {
    // 面の無い垂直の区画(MaskService の行では shape が null)。
    const broken: Volume = { id: 'x', name: 'x', orientation: 'vertical', shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1]] }, zBottom: 0, zTop: 1, panorama: { method: 'none' }, pointCloud: { method: 'cut' } };
    const t = setup({ volumes: [vol('a'), broken] });
    t.tick();
    expect(t.bridge.maskCount.mock.calls[0]![2].map((v) => v.id)).toEqual(['a']);
    const e = setup({ volumes: [] });
    e.tick();
    expect(e.live()).toHaveLength(0);
    expect(e.bridge.maskCount).not.toHaveBeenCalled();
  });
});

describe('UT-9537 新しい形の区画が保存されると数え直す。名前だけ・処理だけの変更では呼ばない。区画を消すと、その id の数を捨てる', () => {
  it('形・名前・処理・削除', async () => {
    const t = setup();
    t.tick();
    const r1 = t.lastRequest();
    t.svc.serviceEvent(t.count(r1, true, [{ id: 'a', done: 3, total: 3, found: [1000001] }, { id: 'b', done: 3, total: 3 }]));
    t.answers.get(r1)!(ok(null));
    await flush();
    // 名前だけ・処理だけ: 呼ばない。
    t.volumes.set(t.volumes().map((v) => (v.id === 'a' ? { ...v, name: '受付' } : v)));
    t.svc.sync();
    t.volumes.set(t.volumes().map((v) => (v.id === 'a' ? { ...v, panorama: { ...v.panorama, method: 'fill' as const } } : v)));
    t.svc.sync();
    expect(t.live()).toHaveLength(0);
    // 形を替えた: 間引きの後で数え直す。待つ間にもう一度替えると、間引きをやり直す。
    t.volumes.set([vol('a', MOVED), vol('b', MOVED)]);
    t.svc.sync();
    expect(t.live()).toHaveLength(1);
    t.volumes.set([vol('a', SHAPE), vol('b', MOVED), vol('c')]);
    t.svc.sync();
    expect(t.live()).toHaveLength(1);
    expect(t.timers.filter((p) => p.cancelled)).toHaveLength(1);
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
    expect(t.bridge.maskCount.mock.calls[1]![2].map((v) => v.id)).toEqual(['a', 'b', 'c']);
    // 区画を消す: 数を捨て、数え直さない。
    t.svc.serviceEvent(t.count(t.lastRequest(), true, [{ id: 'a', done: 3, total: 3 }, { id: 'b', done: 3, total: 3 }, { id: 'c', done: 1, total: 3 }]));
    // 形を替えた a の数は替えたときに捨てたので、後から入り直す(並びは問わない。UT-9564)。
    expect([...t.svc.counts().keys()].sort()).toEqual(['a', 'b', 'c']);
    t.volumes.set([vol('a', SHAPE), vol('c')]);
    t.svc.sync();
    expect([...t.svc.counts().keys()].sort()).toEqual(['a', 'c']);
    expect(t.live()).toHaveLength(0);
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9538 full の知らせで置き換え、足しの知らせで done と found・unreadable を足す。done === total で done の姿。前の頼みの知らせは捨てる', () => {
  it('置き換え・足し・終わり・前の頼み', () => {
    const t = setup();
    t.tick();
    const r = t.lastRequest();
    // 前の頼みの番号の知らせ・知らない区画の行は捨てる。
    t.svc.serviceEvent(t.count(r - 1, true, [{ id: 'a', done: 9, total: 9, found: [5] }]));
    t.svc.serviceEvent(t.count(r, true, [{ id: 'zz', done: 1, total: 2 }]));
    expect(t.svc.counts().size).toBe(0);
    t.svc.serviceEvent(t.count(r, true, [{ id: 'a', done: 1, total: 3, found: [1000004], unreadable: 0 }, { id: 'b', done: 3, total: 3, found: [], unreadable: 1 }]));
    expect(t.svc.counts().get('a')).toEqual({ kind: 'counting', done: 1, total: 3, found: [1000004], unreadable: 0 });
    expect(t.svc.counts().get('b')).toEqual({ kind: 'done', total: 3, found: [], unreadable: 1 });
    t.svc.serviceEvent(t.count(r, false, [{ id: 'a', done: 2, total: 3, found: [2000001] }]));
    t.svc.serviceEvent(t.count(r, false, [{ id: 'a', done: 3, total: 3, unreadable: 1 }]));
    expect(t.svc.counts().get('a')).toEqual({ kind: 'done', total: 3, found: [1000004, 2000001], unreadable: 1 });
    // full は前の値を置き換える。
    t.svc.serviceEvent(t.count(r, true, [{ id: 'a', done: 0, total: 3 }]));
    expect(t.svc.counts().get('a')).toEqual({ kind: 'counting', done: 0, total: 3, found: [], unreadable: 0 });
    // 地点が 0 の bundle: 0 / 0 は done(写らない)。
    t.svc.serviceEvent(t.count(r, true, [{ id: 'b', done: 0, total: 0 }]));
    expect(t.svc.counts().get('b')).toEqual({ kind: 'done', total: 0, found: [], unreadable: 0 });
  });
});

describe('UT-9539 区画を閉じる・書き出しが始まると maskCountCancel。書き出しが終わる・開き直すと、続きから数える(Review Focus 2)', () => {
  it('閉じる・開き直す', () => {
    const t = setup();
    t.tick();
    const r1 = t.lastRequest();
    t.svc.serviceEvent(t.count(r1, true, [{ id: 'a', done: 1, total: 3 }]));
    t.svc.setSectionOpen(false);
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
    // 取り消した頼みの知らせは捨て、数は残す。
    t.svc.serviceEvent(t.count(r1, false, [{ id: 'a', done: 2, total: 3 }]));
    expect(t.svc.counts().get('a')).toMatchObject({ kind: 'counting', done: 1 });
    t.svc.setSectionOpen(false);
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
    t.svc.setSectionOpen(true);
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
    expect(t.lastRequest()).toBeGreaterThan(r1);
  });
  it('間引きの待ちの間に閉じると、頼まずに取り消しも送らない', () => {
    const t = setup();
    t.svc.setSectionOpen(false);
    expect(t.live()).toHaveLength(0);
    expect(t.bridge.maskCountCancel).not.toHaveBeenCalled();
    t.svc.setSectionOpen(true);
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
  });
  it('書き出しの間', async () => {
    const t = setup();
    t.tick();
    const r1 = t.lastRequest();
    t.exportState.set({ kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'bundle' });
    t.svc.sync();
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
    // main は取り消した頼みを aborted で応える(数え直しの印は残る)。
    t.answers.get(r1)!(err('aborted'));
    await flush();
    expect(t.svc.countFailed()).toBe(false);
    // 書き出しの間は新しい形が出ても頼まない。
    t.volumes.set([vol('a', MOVED)]);
    t.svc.sync();
    expect(t.live()).toHaveLength(0);
    t.exportState.set({ kind: 'done', outputName: 'x.bundle', elapsedMs: 1, warnings: [], format: 'bundle' });
    t.svc.sync();
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
  });
  it('main が先に取りやめた(aborted)ときは頼み直しを繰り返さず、次に入力が変わったときに続きから数える', async () => {
    const t = setup();
    t.tick();
    t.answers.get(t.lastRequest())!(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
    expect(t.live()).toHaveLength(0);
    t.svc.setSectionOpen(false);
    t.svc.setSectionOpen(true);
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9540 機能の口が偽・状態が ready/none でない・道具が無い・ヘルパーが stopped/unavailable のとき IPC を出さず、block に理由が入る(Review Focus 3)', () => {
  it('理由ごと', () => {
    const cases: { name: string; set(t: ReturnType<typeof setup>): void; block: string }[] = [
      { name: 'mask 偽', set: (t) => t.enabled.set(false), block: 'notReady' },
      { name: 'loading', set: (t) => t.status.set('loading'), block: 'notReady' },
      { name: 'mismatch', set: (t) => t.status.set('mismatch'), block: 'notReady' },
      { name: 'Node が古い', set: (t) => t.tools.set({ ok: false, reason: 'nodeTooOld' }), block: 'nodeTooOld' },
      { name: '理由の無い失敗', set: (t) => t.tools.set({ ok: false }), block: 'nodeNotFound' },
      { name: 'stopped', set: (t) => t.svc.serviceEvent({ kind: 'state', state: 'stopped' }), block: 'stopped' },
      { name: 'unavailable', set: (t) => t.svc.serviceEvent({ kind: 'state', state: 'unavailable' }), block: 'unavailable' },
    ];
    for (const c of cases) {
      const t = setup({ open: false });
      c.set(t);
      t.svc.sync();
      t.svc.setSectionOpen(true);
      t.tick();
      t.svc.sync();
      expect(t.svc.block(), c.name).toBe(c.block);
      expect(t.bridge.maskCount, c.name).not.toHaveBeenCalled();
      expect(t.bridge.maskCountCancel, c.name).not.toHaveBeenCalled();
      expect(t.bridge.maskServiceRetry, c.name).not.toHaveBeenCalled();
    }
  });
  it('道具の確かめを待つ間は頼まない(理由は無い)。確かめが通ると頼む', () => {
    const t = setup({ open: false });
    t.tools.set(null);
    t.svc.setSectionOpen(true);
    expect(t.svc.block()).toBeNull();
    expect(t.live()).toHaveLength(0);
    t.tools.set({ ok: true });
    t.svc.sync();
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
  });
  it('数えている途中で stopped になると取り消し、以後は頼まない', () => {
    const t = setup();
    t.tick();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    expect(t.bridge.maskCountCancel).toHaveBeenCalledTimes(1);
    t.volumes.set([vol('z', MOVED)]);
    t.svc.sync();
    expect(t.live()).toHaveLength(0);
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9541 maskCount の失敗(aborted のほか)で countFailed が真になり、次の変更で試し直す', () => {
  it('Result の失敗と reject', async () => {
    for (const how of ['result', 'reject'] as const) {
      const t = setup();
      t.tick();
      const r = t.lastRequest();
      if (how === 'result') t.answers.get(r)!(err('unsupported'));
      else t.bridge.maskCount.mockRejectedValueOnce(new Error('ipc'));
      if (how === 'reject') {
        // reject は次の頼みで試す(1 度目の頼みは応えないまま差し替える)。
        t.volumes.set([vol('a', MOVED)]);
        t.svc.sync();
        t.tick();
      }
      await flush();
      expect(t.svc.countFailed(), how).toBe(true);
      // 失敗の後は、変更が無ければ頼み直さない。
      t.svc.sync();
      expect(t.live(), how).toHaveLength(0);
      t.volumes.set([vol('q', MOVED)]);
      t.svc.sync();
      t.tick();
      expect(t.svc.countFailed(), how).toBe(false);
      expect(t.bridge.maskCount, how).toHaveBeenCalledTimes(how === 'result' ? 2 : 3);
    }
  });
  it('差し替えた前の頼みの失敗は採らない', async () => {
    const t = setup();
    t.tick();
    const r1 = t.lastRequest();
    t.volumes.set([vol('a', MOVED)]);
    t.svc.sync();
    t.tick();
    t.answers.get(r1)!(err('invalid'));
    await flush();
    expect(t.svc.countFailed()).toBe(false);
  });
});

describe('UT-9542 bundle を替えると、数とヘルパーの状態を捨てる(Review Focus 1)', () => {
  it('handle の替わり・mask 偽のサイト', () => {
    const t = setup();
    t.tick();
    const r1 = t.lastRequest();
    t.svc.serviceEvent({ kind: 'state', state: 'ready' });
    t.svc.serviceEvent(t.count(r1, true, [{ id: 'a', done: 3, total: 3, found: [1] }]));
    expect(t.svc.counts().size).toBe(1);
    t.handle.set(8);
    t.volumes.set([]);
    t.svc.sync();
    expect(t.svc.counts().size).toBe(0);
    expect(t.svc.serviceState()).toBe('idle');
    expect(t.svc.countFailed()).toBe(false);
    // 前の bundle の頼みの知らせは捨てる。前の頼みの取り消しは送らない(main が bundle を閉じるときに止める)。
    t.svc.serviceEvent(t.count(r1, false, [{ id: 'a', done: 3, total: 3, found: [1] }]));
    expect(t.svc.counts().size).toBe(0);
    expect(t.bridge.maskCountCancel).not.toHaveBeenCalled();
    // 新しい bundle の区画を読めたら、新しい番号で数える。
    t.volumes.set([vol('a')]);
    t.svc.sync();
    t.tick();
    expect(t.bridge.maskCount.mock.calls.at(-1)!.slice(0, 2)).toEqual([8, r1 + 1]);
    // IVION のサイト(mask 偽)へ替える: 何も送らない。
    const calls = t.bridge.maskCount.mock.calls.length;
    t.enabled.set(false);
    t.handle.set(9);
    t.svc.sync();
    t.tick();
    expect(t.bridge.maskCount.mock.calls.length).toBe(calls);
    expect(t.bridge.maskCountCancel).not.toHaveBeenCalled();
    expect(t.svc.counts().size).toBe(0);
  });
  it('前の bundle で stopped でも、新しい bundle では数える', () => {
    const t = setup();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    expect(t.svc.block()).toBe('stopped');
    t.handle.set(8);
    t.svc.sync();
    expect(t.svc.block()).toBeNull();
    t.tick();
    expect(t.bridge.maskCount.mock.calls.at(-1)![0]).toBe(8);
  });
});

describe('UT-9543 「もう一度試す」は stopped のとき maskServiceRetry を呼び(unavailable は UT-10003)、起こし直せたら(idle の知らせ)数え直す', () => {
  it('stopped の前後', () => {
    const t = setup();
    t.svc.retry();
    expect(t.bridge.maskServiceRetry).not.toHaveBeenCalled();
    t.tick();
    const r1 = t.lastRequest();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    t.answers.get(r1)!(err('unsupported'));
    t.svc.retry();
    expect(t.bridge.maskServiceRetry).toHaveBeenCalledWith(7);
    expect(t.svc.countFailed()).toBe(false);
    expect(t.live()).toHaveLength(0);
    t.svc.serviceEvent({ kind: 'state', state: 'idle' });
    expect(t.svc.block()).toBeNull();
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(2);
  });
  it('mask 偽のサイトでは呼ばない。retry の reject を捨てる', async () => {
    const t = setup();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    t.enabled.set(false);
    t.svc.retry();
    expect(t.bridge.maskServiceRetry).not.toHaveBeenCalled();
    const u = setup();
    u.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    u.bridge.maskServiceRetry.mockRejectedValueOnce(new Error('ipc'));
    u.svc.retry();
    await flush();
    expect(u.bridge.maskServiceRetry).toHaveBeenCalledTimes(1);
  });
});

const RUNNING: MaskExportState = { kind: 'running', phase: null, done: 0, total: 0, aborting: false, format: 'bundle' };

describe('UT-9559 パノラマのプレビューは、パノラマの表示・入切が入・使えるときだけ、区画・地点・入切が変わって 400 ms 静かになったら maskPreview を頼み、応えの後に refreshImage', () => {
  it('UT-9559 a. 点群の表示・入切が切の間は頼まない。パノラマへ入ると 400 ms の後に、形の読める区画だけを送る。応えの後に refreshImage', async () => {
    const broken: Volume = { id: 'x', name: 'x', orientation: 'vertical', shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1]] }, zBottom: 0, zTop: 1, panorama: { method: 'gaussian' }, pointCloud: { method: 'cut' } };
    const t = setup({ volumes: [vol('a'), broken], panoPreview: false });
    t.imageId.set(1000001);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.settings.set(mergeSettings(t.settings(), { panels: { mask: { panoPreview: true } } }));
    t.imageId.set(null);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.imageId.set(1000001);
    t.svc.sync();
    expect(t.livePreview().map((p) => p.ms)).toEqual([MASK_PREVIEW_DEBOUNCE_MS]);
    expect(MASK_PREVIEW_DEBOUNCE_MS).toBe(400);
    // 何度 sync しても待ちは 1 つ(区画「マスク」を閉じたときは UT-9570)。
    t.svc.sync();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    expect(t.bridge.maskPreview).not.toHaveBeenCalled();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    const [handle, imageId, volumes] = t.bridge.maskPreview.mock.calls[0]!;
    expect([handle, imageId, volumes.map((v) => v.id)]).toEqual([7, 1000001, ['a']]);
    expect(t.svc.panoPreviewBusy()).toBe(true);
    expect(t.svc.probePano()).toEqual({ on: true, busy: true, imageId: null, changed: null });
    t.previews[0]!(ok({ changed: 3 }));
    await flush();
    expect(t.svc.panoPreviewBusy()).toBe(false);
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    expect(t.svc.probePano()).toEqual({ on: true, busy: false, imageId: 1000001, changed: 3 });
    // 同じ入力のままなら頼み直さない。
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
  });
  it('UT-9559 b. 続けて変わる間(ドラッグ)は頼まず、静かになってから最後の形で 1 回。地点を移っても出し直す', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 1 }));
    await flush();
    for (const x of [5, 6, 7]) {
      t.effective.set([vol('a', { ...SHAPE, origin: [x, 2, 3] }), vol('b', MOVED)]);
      t.svc.sync();
    }
    expect(t.livePreview()).toHaveLength(1);
    expect(t.timers.filter((p) => p.cancelled && p.ms === MASK_PREVIEW_DEBOUNCE_MS)).toHaveLength(2);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    expect(t.bridge.maskPreview.mock.calls[1]![2][0]!.shape).toEqual(vol('a', { ...SHAPE, origin: [7, 2, 3] }).shape);
    // 中身の同じ新しい列では出し直さない。
    t.effective.set([vol('a', { ...SHAPE, origin: [7, 2, 3] }), vol('b', MOVED)]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.imageId.set(2000001);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview.mock.calls[2]![1]).toBe(2000001);
  });
  it('UT-9559 c. 応えが別の地点のもの(待つ間に移った)なら refreshImage を呼ばない。前の頼みの応えは採らない', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.imageId.set(2000001);
    t.svc.sync();
    t.previews[0]!(ok({ changed: 2 }));
    await flush();
    expect(t.refreshImage).not.toHaveBeenCalled();
    t.tickPreview();
    // 移った先で応えを待つ間に点群の表示へ戻る: 応えは採らない。
    t.imageId.set(null);
    t.svc.sync();
    t.previews[1]!(ok({ changed: 2 }));
    await flush();
    expect(t.refreshImage).not.toHaveBeenCalled();
    expect(t.svc.probePano().imageId).toBeNull();
  });
});

describe('UT-9560 入切を切・パノラマを出る・使えなくなると maskPreviewClear と待ちの印を消す(切のときは refreshImage で元の画像へ)。bundle を替えると IPC を出さずに捨てる', () => {
  it('UT-9560 a. 入切を切: 取り消しの応えの後に refreshImage。待ちの印が消え、次に入にすると頼み直す(Review Focus 4)', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 2 }));
    await flush();
    t.refreshImage.mockClear();
    // 2 回目は応えないヘルパー。
    t.effective.set([vol('a', MOVED)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.svc.panoPreviewBusy()).toBe(true);
    t.svc.setPanoPreview(false);
    expect(t.patches).toEqual([{ panels: { mask: { panoPreview: false } } }]);
    await flush();
    t.svc.sync();
    expect(t.svc.panoPreview()).toBe(false);
    expect(t.svc.panoPreviewBusy()).toBe(false);
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledWith(7);
    expect(t.refreshImage).not.toHaveBeenCalled();
    t.clears[0]!(ok(null));
    await flush();
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    expect(t.svc.probePano()).toEqual({ on: false, busy: false, imageId: null, changed: null });
    // 取り消した頼みの応えは後から届いても採らない。
    t.previews[1]!(ok({ changed: 9 }));
    await flush();
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    // 何度 sync しても取り消しは 1 回。
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(1);
    t.svc.setPanoPreview(true);
    await flush();
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(3);
  });
  it('UT-9560 b. パノラマを出る: maskPreviewClear だけで refreshImage は呼ばない。頼んでいなければ取り消しも送らない', async () => {
    const t = setup({ imageId: 1000001 });
    t.imageId.set(null);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.bridge.maskPreviewClear).not.toHaveBeenCalled();
    t.imageId.set(1000001);
    t.svc.sync();
    t.tickPreview();
    t.previews[0]!(ok({ changed: 1 }));
    await flush();
    t.refreshImage.mockClear();
    t.imageId.set(null);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(1);
    t.clears[0]!(ok(null));
    await flush();
    expect(t.refreshImage).not.toHaveBeenCalled();
  });
  it('UT-9560 c. 使えなくなる(stopped)と、パノラマを見ている間は取り消して元の画像へ。以後は頼まない(Review Focus 3)', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 1 }));
    await flush();
    t.refreshImage.mockClear();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(1);
    t.clears[0]!(ok(null));
    await flush();
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    t.effective.set([vol('q', MOVED)]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    // 取り消しの reject は捨てる。
    const u = setup({ imageId: 1000001 });
    u.tickPreview();
    u.bridge.maskPreviewClear.mockRejectedValueOnce(new Error('ipc'));
    u.svc.setPanoPreview(false);
    await flush();
    u.svc.sync();
    await flush();
    expect(u.refreshImage).not.toHaveBeenCalled();
  });
  it('UT-9560 d. bundle を替える: IPC を出さずに待ちと印を捨て、新しい bundle で頼み直す(Review Focus 1)。mask 偽のサイトへは何も送らない', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    expect(t.svc.panoPreviewBusy()).toBe(true);
    t.handle.set(8);
    t.svc.sync();
    expect(t.svc.panoPreviewBusy()).toBe(false);
    expect(t.bridge.maskPreviewClear).not.toHaveBeenCalled();
    t.previews[0]!(ok({ changed: 1 }));
    await flush();
    expect(t.refreshImage).not.toHaveBeenCalled();
    t.tickPreview();
    expect(t.bridge.maskPreview.mock.calls.at(-1)![0]).toBe(8);
    const calls = t.bridge.maskPreview.mock.calls.length;
    t.enabled.set(false);
    t.handle.set(9);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview.mock.calls.length).toBe(calls);
    expect(t.bridge.maskPreviewClear).not.toHaveBeenCalled();
  });
});

describe('UT-9561 書き出しの間は新しく頼まず、今の表示を保つ(Review Focus 2)。aborted は失敗にせず、書き出しの後に頼み直す。ほかの失敗は panoPreviewFailed', () => {
  it('UT-9561 a. 書き出しの間', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 1 }));
    await flush();
    t.exportState.set(RUNNING);
    t.effective.set([vol('a', MOVED)]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.bridge.maskPreviewClear).not.toHaveBeenCalled();
    expect(t.svc.probePano().imageId).toBe(1000001);
    t.exportState.set({ kind: 'done', outputName: 'x.bundle', elapsedMs: 1, warnings: [], format: 'bundle' });
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
  });
  it('UT-9561 b. aborted は 1 回だけ頼み直し(繰り返さない)、書き出しの後に頼み直す', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(err('aborted'));
    await flush();
    expect(t.svc.panoPreviewFailed()).toBe(false);
    // 書き出しの間でなければ 1 回だけ頼み直す(UT-9615 b)。
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    t.previews[1]!(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.exportState.set(RUNNING);
    t.svc.sync();
    t.exportState.set({ kind: 'idle' });
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(3);
  });
  it('UT-9561 c. 失敗(Result と reject)は panoPreviewFailed。次の変更で頼むときに偽へ戻す', async () => {
    for (const how of ['result', 'reject'] as const) {
      const t = setup({ imageId: 1000001 });
      if (how === 'reject') t.bridge.maskPreview.mockRejectedValueOnce(new Error('ipc'));
      t.tickPreview();
      if (how === 'result') t.previews[0]!(err('invalid'));
      await flush();
      expect(t.svc.panoPreviewFailed(), how).toBe(true);
      expect(t.svc.panoPreviewBusy(), how).toBe(false);
      t.svc.sync();
      expect(t.livePreview(), how).toHaveLength(0);
      t.effective.set([vol('a', MOVED)]);
      t.svc.sync();
      t.tickPreview();
      expect(t.svc.panoPreviewFailed(), how).toBe(false);
    }
  });
});

describe('UT-9562 panoPreview は設定 panels.mask.panoPreview の値で、setPanoPreview は設定に書く。使えないときは入でも頼まない', () => {
  it('UT-9562 設定と block', () => {
    const t = setup({ imageId: 1000001, panoPreview: false });
    expect(t.svc.panoPreview()).toBe(false);
    t.svc.setPanoPreview(true);
    expect(t.patches).toEqual([{ panels: { mask: { panoPreview: true } } }]);
    expect(t.svc.panoPreview()).toBe(true);
    t.tools.set({ ok: false, reason: 'cliNotFound' });
    t.svc.sync();
    t.tickPreview();
    expect(t.svc.block()).toBe('cliNotFound');
    expect(t.bridge.maskPreview).not.toHaveBeenCalled();
    expect(t.svc.probePano()).toEqual({ on: true, busy: false, imageId: null, changed: null });
  });
});

describe('UT-9563 間引きの時計が effect より先に鳴っても、入力を読み直し、進める条件が崩れていれば頼まずに印を残す(数え上げとプレビュー)', () => {
  it('UT-9563 a. 数え上げ: 待つ間に書き出しが始まる・IVION へ替わる・プロジェクトを読み直し始める', () => {
    for (const how of ['export', 'ivion', 'loading'] as const) {
      const t = setup();
      if (how === 'export') t.exportState.set(RUNNING);
      else if (how === 'ivion') {
        t.enabled.set(false);
        t.handle.set(9);
      } else t.status.set('loading');
      t.tick();
      expect(t.bridge.maskCount, how).not.toHaveBeenCalled();
      // 条件が戻ると、effect の流れ(sync)で頼む(印は残っている)。
      if (how === 'export') t.exportState.set({ kind: 'idle' });
      else if (how === 'ivion') {
        t.enabled.set(true);
        t.handle.set(7);
      } else t.status.set('ready');
      t.svc.sync();
      t.tick();
      expect(t.bridge.maskCount, how).toHaveBeenCalledTimes(1);
    }
  });
  it('UT-9563 b. プレビュー: 待つ間に切にする・パノラマを出る・書き出しが始まる', () => {
    for (const how of ['off', 'leave', 'export'] as const) {
      const t = setup({ imageId: 1000001 });
      if (how === 'off') t.settings.set(mergeSettings(t.settings(), { panels: { mask: { panoPreview: false } } }));
      else if (how === 'leave') t.imageId.set(null);
      else t.exportState.set(RUNNING);
      t.tickPreview();
      expect(t.bridge.maskPreview, how).not.toHaveBeenCalled();
      if (how === 'export') {
        t.exportState.set({ kind: 'idle' });
        t.svc.sync();
        t.tickPreview();
        expect(t.bridge.maskPreview, how).toHaveBeenCalledTimes(1);
      }
    }
  });
});

describe('UT-9564 保存してある区画の形が替わると、その id の数をすぐ捨てる(行は数え直しの間「数え中…」)', () => {
  it('UT-9564 形の替わり・名前の替わり', () => {
    const t = setup();
    t.tick();
    t.svc.serviceEvent(t.count(t.lastRequest(), true, [{ id: 'a', done: 3, total: 3, found: [1] }, { id: 'b', done: 3, total: 3 }]));
    t.volumes.set(t.volumes().map((v) => (v.id === 'b' ? { ...v, name: '別名' } : v)));
    t.svc.sync();
    expect([...t.svc.counts().keys()]).toEqual(['a', 'b']);
    t.volumes.set([vol('a', MOVED), t.volumes()[1]!]);
    t.svc.sync();
    expect([...t.svc.counts().keys()]).toEqual(['b']);
    expect(t.live()).toHaveLength(1);
  });
});

describe('UT-9565 道具の確かめは通ったのにヘルパーが unavailable なら、block は unavailable(nodeNotFound に寄せない)', () => {
  it('UT-9565 unavailable と道具の理由', () => {
    const t = setup();
    t.svc.serviceEvent({ kind: 'state', state: 'unavailable' });
    expect(t.svc.block()).toBe('unavailable');
    t.tools.set(null);
    expect(t.svc.block()).toBe('unavailable');
    t.tools.set({ ok: false, reason: 'nodeTooOld' });
    expect(t.svc.block()).toBe('nodeTooOld');
  });
});

describe('UT-9570 パノラマのプレビューは区画「マスク」を開いている間だけ頼む。閉じると取り消して元の画像へ戻し(設定は替えない)、開き直すと 400 ms の後に頼み直す', () => {
  it('UT-9570 a. 閉じている間は、入切が入でパノラマを見ていても頼まない', () => {
    const t = setup({ open: false, imageId: 1000001 });
    t.svc.sync();
    t.tickPreview();
    expect(t.livePreview()).toHaveLength(0);
    expect(t.bridge.maskPreview).not.toHaveBeenCalled();
    t.svc.setSectionOpen(true);
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
  });
  it('UT-9570 b. 出している・待っている間に閉じると、取り消し・refreshImage・待ちの印を消す。設定は入のまま。開き直すと頼み直す', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 2 }));
    await flush();
    t.refreshImage.mockClear();
    t.svc.setSectionOpen(false);
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledWith(7);
    t.clears[0]!(ok(null));
    await flush();
    expect(t.refreshImage).toHaveBeenCalledTimes(1);
    expect(t.svc.probePano()).toEqual({ on: true, busy: false, imageId: null, changed: null });
    expect(t.patches).toEqual([]);
    // 開き直す: 400 ms の後に頼み直す。待っている間に閉じても同じく取り消す。
    t.svc.setSectionOpen(true);
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    expect(t.svc.panoPreviewBusy()).toBe(true);
    t.svc.setSectionOpen(false);
    expect(t.svc.panoPreviewBusy()).toBe(false);
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(2);
    t.previews[1]!(ok({ changed: 2 }));
    await flush();
    expect(t.svc.probePano().imageId).toBeNull();
    // 待ちの間引き(頼む前)に閉じると、頼まず、取り消しも送らない。
    t.svc.setSectionOpen(true);
    t.svc.setSectionOpen(false);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9571 地点が替わると、前の地点の覚えを待ちの前にすぐ捨てさせ(maskPreviewClear)、新しい地点は 400 ms の後に頼む。同じ地点で区画だけ替わったときは捨てさせない', () => {
  it('UT-9571 順', async () => {
    const t = setup({ imageId: 1000001 });
    t.tickPreview();
    t.previews[0]!(ok({ changed: 2 }));
    await flush();
    t.refreshImage.mockClear();
    // 同じ地点で区画だけ: 取り消しは送らない(新しい応えまで前の覚えを残す)。
    t.effective.set([vol('a', MOVED)]);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).not.toHaveBeenCalled();
    t.tickPreview();
    t.previews[1]!(ok({ changed: 1 }));
    await flush();
    t.refreshImage.mockClear();
    // 別の地点: sync の時点で取り消しを送り、待ちの印と覚えを消す。頼みは 400 ms の後。
    t.imageId.set(2000001);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(2);
    expect(t.svc.probePano().imageId).toBeNull();
    expect(t.livePreview()).toHaveLength(1);
    t.clears[0]!(ok(null));
    await flush();
    expect(t.refreshImage).not.toHaveBeenCalled();
    t.tickPreview();
    expect(t.bridge.maskPreview.mock.calls.at(-1)![1]).toBe(2000001);
    // 応えを待っている間に移っても、すぐ取り消す(前の応えは採らない)。
    t.imageId.set(3000001);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(2);
    expect(t.svc.panoPreviewBusy()).toBe(false);
    // 頼む前の地点の替わり(覚えも頼みも無い)では送らない。
    t.imageId.set(1000001);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledTimes(2);
  });
});

/** 重ね表示の応え(区画ごとに 1 画素の矩形)。 */
const overlayAnswer = (imageId: number, ids: readonly string[], invalid: readonly string[] = []): MaskOverlayValue => ({
  imageId,
  format: 'equirect',
  width: 8,
  height: 4,
  volumes: ids.map((id) => ({ id, rects: [{ face: 0, x: 0, y: 0, width: 1, height: 1, classes: Uint8Array.from([1]) }] })),
  invalid,
});
const NONE_A = (shape: MaskShape = SHAPE): Volume => ({ ...vol('a', shape), panorama: { method: 'none' } });

describe('UT-9589 重ね表示は、パノラマの表示・入切が入・使える(区画「マスク」を開いている)ときだけ、地点に入って 400 ms の後に coarse: false で頼む。形の読めない区画は送らず、方式「なし」の区画は送る', () => {
  it('UT-9589 a. 入切が切・点群の表示・区画を閉じている間は頼まない。地点に入ると 400 ms の後に 1 回', async () => {
    const broken: Volume = { id: 'x', name: 'x', orientation: 'vertical', shape: { type: 'polygon', points: [[0, 0], [1, 0], [1, 1]] }, zBottom: 0, zTop: 1, panorama: { method: 'gaussian' }, pointCloud: { method: 'cut' } };
    const t = setup({ volumes: [vol('a'), broken, { ...vol('b', MOVED), panorama: { method: 'none' } }], panoPreview: false, imageId: 1000001 });
    t.tickPreview();
    expect(t.bridge.maskOverlay).not.toHaveBeenCalled();
    expect(t.svc.overlay()).toBe(false);
    t.svc.setOverlay(true);
    expect(t.patches).toEqual([{ panels: { mask: { overlay: true } } }]);
    await flush();
    t.imageId.set(null);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskOverlay).not.toHaveBeenCalled();
    t.svc.setSectionOpen(false);
    t.imageId.set(1000001);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskOverlay).not.toHaveBeenCalled();
    t.svc.setSectionOpen(true);
    expect(t.livePreview()).toHaveLength(1);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskOverlay).toHaveBeenCalledTimes(1);
    const [handle, imageId, volumes, coarse] = t.overlays[0]!.args;
    expect([handle, imageId, volumes.map((v) => v.id), coarse]).toEqual([7, 1000001, ['a', 'b'], false]);
    expect(t.svc.overlayLayer()).toBeNull();
    t.overlays[0]!.resolve(ok(overlayAnswer(1000001, ['a', 'b'])));
    await flush();
    expect(t.svc.overlayLayer()?.value.volumes.map((v) => v.id)).toEqual(['a', 'b']);
    expect(t.svc.overlayLayer()?.editingId).toBeNull();
    expect(t.svc.probeOverlay()).toEqual({ on: true, imageId: 1000001, coarse: false, volumes: 2, failed: false });
    // 同じ入力のままなら頼み直さない。
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
  });
  it('UT-9589 b. 形・方式「なし」への替わりで頼み直す。名前・強さ・色・点群の方式だけでは頼まない。地点を移ると前の面をすぐ消して頼み直す', async () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a')] });
    t.tickPreview();
    t.overlays[0]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    const a = vol('a');
    for (const v of [{ ...a, name: '別名' }, { ...a, panorama: { method: 'fill', fillColor: '#ff0000' } }, { ...a, panorama: { method: 'gaussian', strengthDeg: 3 } }, { ...a, pointCloud: { method: 'fill' } }] as Volume[]) {
      t.volumes.set([v]);
      t.svc.sync();
      expect(t.livePreview(), JSON.stringify(v)).toHaveLength(0);
    }
    t.volumes.set([NONE_A()]);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskOverlay).toHaveBeenCalledTimes(2);
    t.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    t.volumes.set([NONE_A(MOVED)]);
    t.svc.sync();
    // 同じ地点で形だけ替わったときは、新しい応えまで前の面を残す。
    expect(t.svc.overlayLayer()).not.toBeNull();
    t.tickPreview();
    expect(t.overlays[2]!.args[2][0]!.shape).toEqual(NONE_A(MOVED).shape);
    t.imageId.set(2000001);
    t.svc.sync();
    expect(t.svc.overlayLayer()).toBeNull();
    // 前の地点の応えは採らない。
    t.overlays[2]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.overlayLayer()).toBeNull();
    t.tickPreview();
    expect(t.overlays[3]!.args.slice(1)).toEqual([2000001, [NONE_A(MOVED)], false]);
  });
});

describe('UT-9590 マスクの編集のセッションで形が動いている間は、応えを待っていなければ 100 ms に 1 回まで coarse: true で頼み、最後の変更から 400 ms の後に coarse: false で頼む', () => {
  it('UT-9590 a. 粗い追従の間隔と応えの待ち', async () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a')] });
    t.tickPreview();
    t.overlays[0]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    t.editingId.set('a');
    const move = (x: number): void => {
      t.effective.set([vol('a', { ...SHAPE, origin: [x, 2, 3] })]);
      t.svc.sync();
    };
    // セッションを始めただけ(形が同じ)では頼まない。
    t.svc.sync();
    expect(t.bridge.maskOverlay).toHaveBeenCalledTimes(1);
    move(5);
    expect(t.overlays.map((o) => o.args[3])).toEqual([false, true]);
    expect(t.overlays[1]!.args[2][0]!.shape).toEqual(vol('a', { ...SHAPE, origin: [5, 2, 3] }).shape);
    expect(MASK_OVERLAY_DRAG_MS).toBe(100);
    // 応えを待つ間は、間隔が過ぎても頼まない。
    t.tickGate();
    move(6);
    expect(t.overlays).toHaveLength(2);
    t.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.probeOverlay()).toMatchObject({ coarse: true, imageId: 1000001 });
    // 応えの後で、間隔の中は頼まない。
    move(7);
    expect(t.overlays).toHaveLength(3);
    expect(t.overlays[2]!.args[3]).toBe(true);
    t.overlays[2]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    move(8);
    expect(t.overlays).toHaveLength(3);
    t.tickGate();
    move(9);
    expect(t.overlays).toHaveLength(4);
    // 静かになったら最後の形で coarse: false(粗い応えを待っていても頼む。前の頼みは main が取り消す)。
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.overlays).toHaveLength(5);
    expect(t.overlays[4]!.args[3]).toBe(false);
    expect(t.overlays[4]!.args[2][0]!.shape).toEqual(vol('a', { ...SHAPE, origin: [9, 2, 3] }).shape);
    // 取って代わられた粗い頼みの応えは採らない。
    t.overlays[3]!.resolve(ok(overlayAnswer(1000001, ['stale'])));
    await flush();
    expect(t.svc.overlayLayer()?.value.volumes.map((v) => v.id)).toEqual(['a']);
    t.overlays[4]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.probeOverlay()).toMatchObject({ coarse: false });
    expect(t.svc.overlayLayer()?.editingId).toBe('a');
  });
  it('UT-9590 b. セッションの外の変更(保存した区画が替わった)は粗く頼まず、400 ms の後だけ', () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a')] });
    t.tickPreview();
    t.volumes.set([vol('a', MOVED)]);
    t.svc.sync();
    expect(t.overlays).toHaveLength(1);
    t.tickPreview();
    expect(t.overlays.map((o) => o.args[3])).toEqual([false, false]);
  });
});

describe('UT-9591 応えの地点が今の地点と違えば捨てる。invalid の区画は描かない。overlayLayer の editingId は編集中の区画の id', () => {
  it('UT-9591', async () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a'), vol('b', MOVED)] });
    t.tickPreview();
    t.overlays[0]!.resolve(ok(overlayAnswer(3000001, ['a', 'b'])));
    await flush();
    expect(t.svc.overlayLayer()).toBeNull();
    t.volumes.set([vol('a'), vol('b', { ...MOVED, top: 5 })]);
    t.svc.sync();
    t.tickPreview();
    t.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a', 'b'], ['b'])));
    await flush();
    expect(t.svc.overlayLayer()?.value.volumes.map((v) => v.id)).toEqual(['a']);
    expect(t.svc.probeOverlay()).toEqual({ on: true, imageId: 1000001, coarse: false, volumes: 1, failed: false });
    t.editingId.set('sv-mask-draft');
    expect(t.svc.overlayLayer()?.editingId).toBe('sv-mask-draft');
  });
});

describe('UT-9592 入切を切・パノラマを出る・区画「マスク」を閉じる・使えなくなる・bundle を替えると面を消し、待つ頼みを採らない。区画を閉じても設定は替えず、開き直すと頼み直す', () => {
  const shown = async () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a')] });
    t.tickPreview();
    t.overlays[0]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.overlayLayer()).not.toBeNull();
    return t;
  };
  it('UT-9592 a. 入切を切: 面を消し、待っていた頼みの応えは採らない。入にすると 400 ms の後に頼み直す', async () => {
    const t = await shown();
    t.volumes.set([vol('a', MOVED)]);
    t.svc.sync();
    t.tickPreview();
    t.svc.setOverlay(false);
    await flush();
    t.svc.sync();
    expect(t.svc.overlayLayer()).toBeNull();
    expect(t.svc.probeOverlay()).toEqual({ on: false, imageId: null, coarse: null, volumes: 0, failed: false });
    t.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.overlayLayer()).toBeNull();
    t.svc.setOverlay(true);
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.overlays).toHaveLength(3);
  });
  it('UT-9592 b. パノラマを出る・区画を閉じる(設定はそのまま。待ちの 400 ms も取り消す)・開き直す', async () => {
    const t = await shown();
    t.imageId.set(null);
    t.svc.sync();
    expect(t.svc.overlayLayer()).toBeNull();
    t.imageId.set(1000001);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    t.svc.setSectionOpen(false);
    expect(t.livePreview()).toHaveLength(0);
    expect(t.svc.overlay()).toBe(true);
    expect(t.patches).toEqual([]);
    t.svc.setSectionOpen(true);
    t.tickPreview();
    t.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(t.svc.overlayLayer()).not.toBeNull();
    t.svc.setSectionOpen(false);
    expect(t.svc.overlayLayer()).toBeNull();
    t.svc.setSectionOpen(true);
    t.tickPreview();
    expect(t.overlays).toHaveLength(3);
  });
  it('UT-9592 c. 使えなくなる(stopped)と面を消して頼まない(Review Focus 3)。bundle を替えると面を消し、前の bundle の応えを採らない', async () => {
    const t = await shown();
    t.svc.serviceEvent({ kind: 'state', state: 'stopped' });
    expect(t.svc.overlayLayer()).toBeNull();
    t.volumes.set([vol('a', MOVED)]);
    t.svc.sync();
    t.tickPreview();
    expect(t.overlays).toHaveLength(1);
    const u = await shown();
    u.volumes.set([vol('a', MOVED)]);
    u.svc.sync();
    u.tickPreview();
    u.handle.set(8);
    u.svc.sync();
    expect(u.svc.overlayLayer()).toBeNull();
    u.overlays[1]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    expect(u.svc.overlayLayer()).toBeNull();
    // 新しい bundle では 400 ms の後に頼み直す。
    u.tickPreview();
    expect(u.overlays.at(-1)!.args[0]).toBe(8);
  });
});

describe('UT-9593 書き出しの間は新しく頼まず今の面を保つ(Review Focus 2)。aborted は 1 回だけ頼み直し、書き出しの後にも頼み直し、ほかの失敗は面を消して同じ入力では頼み直さない', () => {
  it('UT-9593', async () => {
    const t = setup({ panoPreview: false, overlay: true, imageId: 1000001, volumes: [vol('a')] });
    t.tickPreview();
    t.overlays[0]!.resolve(ok(overlayAnswer(1000001, ['a'])));
    await flush();
    t.exportState.set(RUNNING);
    t.volumes.set([vol('a', MOVED)]);
    t.editingId.set('a');
    t.svc.sync();
    t.tickPreview();
    expect(t.overlays).toHaveLength(1);
    expect(t.svc.overlayLayer()).not.toBeNull();
    t.exportState.set({ kind: 'idle' });
    t.editingId.set(null);
    t.svc.sync();
    t.tickPreview();
    expect(t.overlays).toHaveLength(2);
    t.overlays[1]!.resolve(err('aborted'));
    await flush();
    // 書き出しの間でなければ 1 回だけ頼み直す(UT-9615 c)。
    t.tickPreview();
    expect(t.overlays).toHaveLength(3);
    t.overlays[2]!.resolve(err('aborted'));
    await flush();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    // 書き出しの間を経たら頼み直す。
    t.exportState.set(RUNNING);
    t.svc.sync();
    t.exportState.set({ kind: 'idle' });
    t.svc.sync();
    t.tickPreview();
    expect(t.overlays).toHaveLength(4);
    t.overlays[3]!.resolve(err('invalid'));
    await flush();
    expect(t.svc.overlayLayer()).toBeNull();
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
  });
});

describe('UT-9648 パノラマのプレビューは、今のパノラマに付いた保存済みの 2D のマスクを maskPreview に添える(詳細設計 §73.18.4)', () => {
  const shape = { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 } as const;
  const view = (id: string, imageId: number | null, extra: object = {}): MaskPanoView => ({ id, imageId, mask: { id, shape, panorama: { method: 'fill', fillColor: '#112233' }, 'x-keep': 1, ...extra } });
  it('今のパノラマの分だけを {id, shape, panorama} で送り、別のパノラマ・引けないマスク・形の誤りは送らない。マスクが変われば頼み直す', () => {
    const t = setup({ imageId: 1000001 });
    t.masks2d.set([view('m1', 1000001), view('m2', 1000002), view('m3', null), view('sec', 1000001, { panorama: { method: 'fill', fillColor: 'secret' } }), view('badp', 1000001, { panorama: { method: 'nope' } }), view('bad', 1000001, { shape: { type: 'rect', latMin: 1, latMax: 0, lonMin: 0, lonMax: 5 } })]);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskPreview.mock.calls[0]![3]).toEqual([{ id: 'm1', shape, panorama: { method: 'fill', fillColor: '#112233' } }, { id: 'sec', shape, panorama: { method: 'fill', fillColor: 'secret' } }]);
    // 同じ内容の別の配列では頼み直さない。形が替われば待ちを始め直す。
    t.masks2d.set([...t.masks2d()]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(0);
    t.masks2d.set([view('m1', 1000001, { shape: { ...shape, lonMax: 30 } })]);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
  });
});

describe('UT-9995 パノラマのプレビューは、64 点・0.2° の決まりに外れる古いマスク(書き出しは当てる)も添える(詳細設計 §73.18.4)', () => {
  it('幅 0.1° の矩形と 65 点の多角形を送り、読めない形(latMin > latMax)は送らない', () => {
    const t = setup({ imageId: 1000001 });
    const narrow = { type: 'rect', latMin: 0, latMax: 0.1, lonMin: 0, lonMax: 5 } as const;
    const many = { type: 'polygon', points: Array.from({ length: 65 }, (_, i): [number, number] => [Math.sin((i / 65) * 2 * Math.PI) * 5, Math.cos((i / 65) * 2 * Math.PI) * 5]) } as const;
    const v = (id: string, s: object): MaskPanoView => ({ id, imageId: 1000001, mask: { id, shape: s as MaskPanoView['mask']['shape'], panorama: { method: 'gaussian' } } });
    t.masks2d.set([v('n', narrow), v('k', many), v('bad', { type: 'rect', latMin: 1, latMax: 0, lonMin: 0, lonMax: 5 })]);
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview.mock.calls[0]![3].map((m: { id: string }) => m.id)).toEqual(['n', 'k']);
  });
});

describe('UT-9675 パノラマのマスクのセッションの間は、区画「マスク」を閉じていてもパノラマのプレビューを頼む(3D の区画の編集のセッションと同じ。§73.21.4)', () => {
  it('閉じた区画・セッションの有無', () => {
    const t = setup({ open: false, imageId: 1000001 });
    t.svc.sync();
    t.tickPreview();
    expect(t.bridge.maskPreview).not.toHaveBeenCalled();
    t.panoSession.set({} as MaskPanoSession);
    t.svc.sync();
    expect(t.livePreview()).toHaveLength(1);
    t.tickPreview();
    expect(t.bridge.maskPreview).toHaveBeenCalledTimes(1);
    // セッションが終わると、閉じた区画では取り消す。
    t.panoSession.set(null);
    t.svc.sync();
    expect(t.bridge.maskPreviewClear).toHaveBeenCalledWith(7);
  });
});

describe('UT-9695 panoMaskFill はパノラマのマスクの塗りを出すか(重ね表示の入切と同じ条件。§73.23.6)', () => {
  it('入切・パノラマの表示・区画を開いているか(またはセッション)・道具の確かめに従う', () => {
    const t = setup({ overlay: true, imageId: 1000001 });
    expect(t.svc.panoMaskFill()).toBe(true);
    t.imageId.set(null);
    expect(t.svc.panoMaskFill()).toBe(false);
    t.imageId.set(1000001);
    t.settings.set(mergeSettings(t.settings(), { panels: { mask: { overlay: false } } }));
    expect(t.svc.panoMaskFill()).toBe(false);
    t.settings.set(mergeSettings(t.settings(), { panels: { mask: { overlay: true } } }));
    t.svc.setSectionOpen(false);
    expect(t.svc.panoMaskFill()).toBe(false);
    t.panoSession.set({} as MaskPanoSession);
    expect(t.svc.panoMaskFill()).toBe(true);
    t.tools.set({ ok: false, reason: 'nodeNotFound' });
    expect(t.svc.panoMaskFill()).toBe(false);
  });
});

describe('UT-10003 道具の確かめの IPC が失敗したら block は unavailable。「もう一度試す」は unavailable のときも効き、道具の失敗なら確かめ直し、ヘルパーの unavailable なら maskServiceRetry', () => {
  it('UT-10003 a. 道具の確かめの失敗', () => {
    const t = setup();
    t.tools.set(null);
    expect(t.svc.block()).toBeNull();
    t.toolsFailed.set(true);
    expect(t.svc.block()).toBe('unavailable');
    t.svc.retry();
    expect(t.retryTools).toHaveBeenCalledTimes(1);
    expect(t.bridge.maskServiceRetry).not.toHaveBeenCalled();
  });
  it('UT-10003 b. ヘルパーの unavailable', () => {
    const t = setup();
    t.svc.serviceEvent({ kind: 'state', state: 'unavailable' });
    expect(t.svc.block()).toBe('unavailable');
    t.svc.retry();
    expect(t.bridge.maskServiceRetry).toHaveBeenCalledWith(7);
    expect(t.retryTools).not.toHaveBeenCalled();
    t.svc.serviceEvent({ kind: 'state', state: 'idle' });
    expect(t.svc.block()).toBeNull();
    t.tick();
    expect(t.bridge.maskCount).toHaveBeenCalledTimes(1);
  });
});

describe('UT-10004 b. countRunning は数え上げの頼みを待つ・間引きを待つ間だけ真(道具の確かめの前・区画を閉じた・数え終えた間は偽)', () => {
  it('UT-10004 b', () => {
    const t = setup({ open: false });
    t.tools.set(null);
    t.svc.setSectionOpen(true);
    expect(t.svc.countRunning()).toBe(false);
    t.tools.set({ ok: true });
    t.svc.sync();
    expect(t.svc.countRunning()).toBe(true);
    t.tick();
    expect(t.svc.countRunning()).toBe(true);
    t.answers.get(t.lastRequest())!(ok(null));
    return flush().then(() => {
      expect(t.svc.countRunning()).toBe(false);
      t.volumes.set([vol('c')]);
      t.svc.sync();
      expect(t.svc.countRunning()).toBe(true);
      t.svc.setSectionOpen(false);
      expect(t.svc.countRunning()).toBe(false);
    });
  });
});

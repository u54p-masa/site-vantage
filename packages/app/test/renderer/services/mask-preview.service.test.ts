// マスクの写るパノラマの数え上げ(詳細設計 §73.13.2・§73.13.3。単体試験仕様 test-unit/mask-4.yml の UT-9536〜UT-9543)。
// bridge は作り物(応えを試験が返す)、時計は偽(schedule に渡した関数を試験が呼ぶ)、MaskService とサイトは signal の作り物。sync() は app.config の effect の代わりに試験が呼ぶ。
import { signal, type WritableSignal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { Volume } from '../../../src/shared/be-core.ts';
import type { MaskToolsStatus } from '../../../src/shared/mask-api.ts';
import type { MaskServiceEvent } from '../../../src/shared/mask-service-api.ts';
import { newMaskVolume, type MaskShape } from '../../../src/shared/mask-volume.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import { MASK_COUNT_DEBOUNCE_MS, MaskPreviewService } from '../../../src/renderer/services/mask-preview.service.ts';
import type { MaskExportState, MaskStatus } from '../../../src/renderer/services/mask.service.ts';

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

function setup(opts: { open?: boolean; volumes?: readonly Volume[] } = {}) {
  const status: WritableSignal<MaskStatus> = signal('ready');
  const volumes = signal<readonly Volume[]>(opts.volumes ?? [vol('a'), vol('b', MOVED)]);
  const tools = signal<MaskToolsStatus | null>({ ok: true });
  const exportState = signal<MaskExportState>({ kind: 'idle' });
  const handle = signal<number | null>(7);
  const enabled = signal(true);
  /** maskCount の応えの約束(頼みの番号 → 解決)。 */
  const answers = new Map<number, (r: Result<null>) => void>();
  const bridge = {
    maskCount: vi.fn((_h: number, request: number, _v: readonly Volume[]) => new Promise<Result<null>>((resolve) => answers.set(request, resolve))),
    maskCountCancel: vi.fn(async (): Promise<Result<null>> => ok(null)),
    maskServiceRetry: vi.fn(async (_h: number): Promise<Result<null>> => ok(null)),
  };
  const timers: Pending[] = [];
  const svc = new MaskPreviewService({
    bridge,
    mask: { status, volumes, tools, exportState },
    site: { handle, mask: enabled },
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
  return { svc, bridge, status, volumes, tools, exportState, handle, enabled, answers, timers, tick, live, lastRequest, count };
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
    expect([...t.svc.counts().keys()]).toEqual(['a', 'b', 'c']);
    t.volumes.set([vol('a', SHAPE), vol('c')]);
    t.svc.sync();
    expect([...t.svc.counts().keys()]).toEqual(['a', 'c']);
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
    t.exportState.set({ kind: 'running', phase: null, done: 0, total: 0, aborting: false });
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
    t.exportState.set({ kind: 'done', outputName: 'x.bundle', elapsedMs: 1, warnings: [] });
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
      { name: 'unavailable', set: (t) => t.svc.serviceEvent({ kind: 'state', state: 'unavailable' }), block: 'nodeNotFound' },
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

describe('UT-9543 「もう一度試す」は stopped のときだけ maskServiceRetry を呼び、起こし直せたら(idle の知らせ)数え直す', () => {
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

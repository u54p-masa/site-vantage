// main/mask/service-backend.ts MaskServiceBackend・registerMaskServiceIpc(詳細設計 §73.12.5・§73.12.6・§73.14.1。単体試験仕様 test-unit/mask-4.yml の UT-9523〜UT-9529・UT-9532・UT-9533、
// mask-5.yml の UT-9551〜UT-9554・UT-9578〜UT-9581)。ホストは作り物(本物の HitLedger を持ち、count・preview・overlay の頼みを記録して、試験が onCounted・応え・状態を外から起こす)。
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { HitLedger } from '../../../src/main/mask/hit-ledger.ts';
import type { MaskBundle, MaskProjectExtras } from '../../../src/main/mask/mask-backend.ts';
import { MaskServiceBackend, registerMaskServiceIpc } from '../../../src/main/mask/service-backend.ts';
import { MaskServiceHost as RealHost } from '../../../src/main/mask/service-host.ts';
import type { MaskHostCall, MaskHostCounted, MaskHostDeps, MaskHostError, MaskHostPano, MaskHostState, MaskPreviewTile, MaskServiceHost } from '../../../src/main/mask/service-host.ts';
import type { OverlayValue, ProjectExport, Volume } from '../../../src/shared/be-core.ts';
import { CHANNELS } from '../../../src/shared/bridge-api.ts';
import { MASK_MAX_MASKS2D } from '../../../src/shared/mask-pano.ts';
import { MASK_MAX_VOLUMES } from '../../../src/shared/mask-api.ts';
import { maskShapeKey } from '../../../src/shared/mask-keys.ts';
import type { MaskServiceEvent } from '../../../src/shared/mask-service-api.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const P = 1_000_000;
const Q = 1_000_001;

interface FakeCount {
  readonly call: MaskHostCall<null>;
  readonly args: { readonly volumes: readonly Volume[]; readonly occlusion: ProjectExport['occlusion'] };
  cancelled: number;
  resolve(): void;
  reject(error: MaskHostError): void;
}

interface FakePreview {
  readonly call: MaskHostCall<readonly MaskPreviewTile[]>;
  readonly args: { readonly pano: number; readonly volumes: readonly Volume[]; readonly masks2d: readonly unknown[]; readonly export: ProjectExport };
  cancelled: number;
  resolve(tiles: readonly MaskPreviewTile[]): void;
  reject(error: MaskHostError): void;
}

interface FakeOverlay {
  readonly call: MaskHostCall<OverlayValue>;
  readonly args: { readonly pano: number; readonly volumes: readonly Volume[]; readonly occlusion: ProjectExport['occlusion']; readonly level: number; readonly coarse: boolean };
  cancelled: number;
  resolve(value: OverlayValue): void;
  reject(error: MaskHostError): void;
}

/** 作り物のホスト。hooks は createHost に渡された聞き手。 */
class FakeHost {
  readonly ledger = new HitLedger([P, Q]);
  state: MaskHostState = 'idle';
  pid: number | null = 4321;
  readonly counts: FakeCount[] = [];
  readonly previews: FakePreview[] = [];
  readonly overlays: FakeOverlay[] = [];
  retries = 0;
  kills = 0;
  shutdowns = 0;
  /** shutdown の待ちを解く(null なら待たずに済む)。 */
  release: (() => void) | null = null;
  holdShutdown = false;
  /** 真なら cancel と shutdown は頼みを断らない(取り消しを無視して後から解けるホスト。B1)。 */
  inert = false;
  #nextId = 1;
  readonly bundle: MaskBundle;
  readonly hooks: Pick<MaskHostDeps, 'onState' | 'onCounted'>;
  constructor(bundle: MaskBundle, hooks: Pick<MaskHostDeps, 'onState' | 'onCounted'>) {
    this.bundle = bundle;
    this.hooks = hooks;
  }
  count(args: FakeCount['args']): MaskHostCall<null> {
    let resolve!: () => void;
    let reject!: (error: MaskHostError) => void;
    const promise = new Promise<null>((res, rej) => {
      resolve = () => res(null);
      reject = rej;
    });
    const entry: FakeCount = {
      call: { id: this.#nextId++, promise, cancel: () => (entry.cancelled++, this.inert || reject({ code: 'ABORTED' })) },
      args,
      cancelled: 0,
      resolve,
      reject,
    };
    this.counts.push(entry);
    return entry.call;
  }
  preview(args: FakePreview['args']): MaskHostCall<readonly MaskPreviewTile[]> {
    let resolve!: (tiles: readonly MaskPreviewTile[]) => void;
    let reject!: (error: MaskHostError) => void;
    const promise = new Promise<readonly MaskPreviewTile[]>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const entry: FakePreview = {
      call: { id: this.#nextId++, promise, cancel: () => (entry.cancelled++, this.inert || reject({ code: 'ABORTED' })) },
      args,
      cancelled: 0,
      resolve,
      reject,
    };
    this.previews.push(entry);
    return entry.call;
  }
  overlay(args: FakeOverlay['args']): MaskHostCall<OverlayValue> {
    let resolve!: (value: OverlayValue) => void;
    let reject!: (error: MaskHostError) => void;
    const promise = new Promise<OverlayValue>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const entry: FakeOverlay = {
      call: { id: this.#nextId++, promise, cancel: () => (entry.cancelled++, this.inert || reject({ code: 'ABORTED' })) },
      args,
      cancelled: 0,
      resolve,
      reject,
    };
    this.overlays.push(entry);
    return entry.call;
  }
  retry(): void {
    this.retries++;
  }
  kill(): boolean {
    this.kills++;
    return true;
  }
  shutdown(): Promise<void> {
    this.shutdowns++;
    if (!this.inert) {
      for (const c of this.counts) c.reject({ code: 'ABORTED' });
      for (const c of this.previews) c.reject({ code: 'ABORTED' });
      for (const c of this.overlays) c.reject({ code: 'ABORTED' });
    }
    if (!this.holdShutdown) return Promise.resolve();
    return new Promise((resolve) => (this.release = resolve));
  }
  /** 状態を替えて聞き手へ知らせる。 */
  setState(state: MaskHostState): void {
    this.state = state;
    this.hooks.onState(state);
  }
  /** 地点 1 つぶんを台帳に記して聞き手へ知らせる。 */
  counted(call: number, imageId: number, results: Record<string, 'hit' | 'miss' | 'unreadable'>): void {
    const statuses: MaskHostCounted[] = Object.entries(results).map(([key, result]) => {
      this.ledger.record(imageId, key, result);
      return { key, status: this.ledger.status(key), hit: result === 'hit' ? imageId : null, unreadable: result === 'unreadable' };
    });
    this.hooks.onCounted(call, statuses);
  }
}

const volume = (id: string, x: number, name = id): Volume => ({
  id,
  name,
  shape: { type: 'rect', center: [x, 0], width: 1, depth: 1, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud: { method: 'cut' },
  panorama: { method: 'gaussian' },
});
const A = volume('a', 2);
const B = volume('b', 4);
/** A と同じ形で id・名前の違う区画(鍵が同じ)。 */
const A2 = volume('a2', 2, '別名');
const EXTRAS: MaskProjectExtras = { masks2d: [], export: { occlusion: { marginPx: 3 } } };
const keyOf = (v: Volume): string => maskShapeKey(v, EXTRAS.export.occlusion);
/** プレビューの地点(データセット ds1 の 0 番と 1 番)。 */
const PANOS: readonly MaskHostPano[] = [
  { imageId: P, dataset: 'ds1', index: 0, format: 'equirect', position: [0, 0, 1.5] },
  { imageId: Q, dataset: 'ds1', index: 1, format: 'equirect', position: [3, 0, 1.5] },
];

function world() {
  const bundle1: MaskBundle = { handle: 1, path: '/d/a.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: PANOS };
  const state = { current: bundle1 as MaskBundle | null, extras: EXTRAS as MaskProjectExtras | null, busy: false };
  const hosts: FakeHost[] = [];
  const events: MaskServiceEvent[] = [];
  const backend = new MaskServiceBackend({
    current: () => state.current,
    extras: (handle) => (state.current?.handle === handle ? state.extras : null),
    createHost: (bundle, hooks) => {
      const host = new FakeHost(bundle, hooks);
      hosts.push(host);
      return host as unknown as MaskServiceHost;
    },
    exportBusy: () => state.busy,
    send: (event) => void events.push(event),
  });
  return { backend, state, hosts, events, bundle1, host: () => hosts.at(-1)! };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};
const kindOf = async (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: unknown) => (e as { kind?: string }).kind ?? 'unknown',
  );
const counts = (events: MaskServiceEvent[]) => events.filter((e): e is Extract<MaskServiceEvent, { kind: 'count' }> => e.kind === 'count');

describe('UT-9523 count は引数の形・bundle・区画のほかの中身を見て、守りの外はホストを作らずに断る', () => {
  it('UT-9523 a. request・区画の列・区画の形は invalidArgument。上限ちょうどは通す', async () => {
    const w = world();
    for (const bad of [-1, 1.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) expect(await kindOf(w.backend.count(1, bad, [A])), String(bad)).toBe('invalidArgument');
    for (const bad of [null, {}, 'x', { length: 1 }]) expect(await kindOf(w.backend.count(1, 0, bad)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.count(1, 0, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => A)))).toBe('invalidArgument');
    for (const bad of [null, 3, { id: 1, shape: A.shape }, { ...A, shape: null }]) expect(await kindOf(w.backend.count(1, 0, [bad])), JSON.stringify(bad)).toBe('invalidArgument');
    expect(w.hosts).toHaveLength(0);
    expect(w.events).toEqual([]);
    const max = w.backend.count(1, 0, Array.from({ length: MASK_MAX_VOLUMES }, () => A));
    expect(w.hosts).toHaveLength(1);
    w.host().counts[0]!.resolve();
    expect(await max).toBeNull();
  });
  it('UT-9523 b. bundle でない・handle 違い・extras が null(mismatch・invalid・まだ読んでいない)', async () => {
    const w = world();
    expect(await kindOf(w.backend.count(2, 0, [A]))).toBe('invalidArgument');
    w.state.extras = null;
    expect(await kindOf(w.backend.count(1, 0, [A]))).toBe('invalidArgument');
    w.state.current = null;
    expect(await kindOf(w.backend.count(1, 0, [A]))).toBe('unsupported');
    expect(await kindOf(w.backend.retry(1))).toBe('unsupported');
    expect(w.hosts).toHaveLength(0);
  });
});

describe('UT-9524 count は台帳の今を full: true で送り、地点ごとに full: false の足しを id ごとの行で送り、数え終わったら null', () => {
  it('UT-9524 同じ鍵の 2 つの区画・読めない地点・隠れの設定', async () => {
    const w = world();
    const done = w.backend.count(1, 7, [A, B, A2]);
    const host = w.host();
    // ホストには区画の列と、区画のほかの中身の隠れの設定をそのまま渡す(鍵でまとめるのはホスト)。
    expect(host.counts[0]!.args).toEqual({ volumes: [A, B, A2], occlusion: { marginPx: 3 } });
    expect(counts(w.events)).toEqual([
      {
        kind: 'count',
        request: 7,
        full: true,
        rows: [
          { id: 'a', done: 0, total: 2, found: [], unreadable: 0 },
          { id: 'a2', done: 0, total: 2, found: [], unreadable: 0 },
          { id: 'b', done: 0, total: 2, found: [], unreadable: 0 },
        ],
      },
    ]);
    const cid = host.counts[0]!.call.id;
    host.counted(cid, P, { [keyOf(A)]: 'hit', [keyOf(B)]: 'miss' });
    host.counted(cid, Q, { [keyOf(A)]: 'unreadable', [keyOf(B)]: 'unreadable' });
    expect(counts(w.events).slice(1)).toEqual([
      {
        kind: 'count',
        request: 7,
        full: false,
        rows: [
          { id: 'a', done: 1, total: 2, found: [P], unreadable: 0 },
          { id: 'a2', done: 1, total: 2, found: [P], unreadable: 0 },
          { id: 'b', done: 1, total: 2, found: [], unreadable: 0 },
        ],
      },
      {
        kind: 'count',
        request: 7,
        full: false,
        rows: [
          { id: 'a', done: 2, total: 2, found: [], unreadable: 1 },
          { id: 'a2', done: 2, total: 2, found: [], unreadable: 1 },
          { id: 'b', done: 2, total: 2, found: [], unreadable: 1 },
        ],
      },
    ]);
    host.counts[0]!.resolve();
    expect(await done).toBeNull();
    // 次の count の full: true は台帳の今(それまでの全部)。ホストは作り直さない。
    const again = w.backend.count(1, 8, [A2]);
    expect(counts(w.events).at(-1)).toEqual({ kind: 'count', request: 8, full: true, rows: [{ id: 'a2', done: 2, total: 2, found: [P], unreadable: 1 }] });
    expect(w.hosts).toHaveLength(1);
    host.counts[1]!.resolve();
    await again;
  });
});

describe('UT-9525 新しい count と countCancel は前の count を取り消し、前の頼みは aborted で、その後の知らせを送らない', () => {
  it('UT-9525 新しい count・countCancel・数えていないときの countCancel', async () => {
    const w = world();
    const first = w.backend.count(1, 1, [A]);
    const host = w.host();
    const second = w.backend.count(1, 2, [B]);
    expect(host.counts[0]!.cancelled).toBe(1);
    expect(await kindOf(first)).toBe('aborted');
    // 取り消した頼みの知らせ(ホストが遅れて呼んだもの)は送らない。
    const before = w.events.length;
    host.counted(host.counts[0]!.call.id, P, { [keyOf(A)]: 'hit' });
    expect(w.events).toHaveLength(before);
    host.counted(host.counts[1]!.call.id, P, { [keyOf(B)]: 'hit' });
    expect(counts(w.events).at(-1)).toMatchObject({ request: 2, full: false });
    expect(await w.backend.countCancel()).toBeNull();
    expect(host.counts[1]!.cancelled).toBe(1);
    expect(await kindOf(second)).toBe('aborted');
    expect(await w.backend.countCancel()).toBeNull();
  });
});

describe('UT-9526 書き出しの間の count はヘルパーへ送らずに aborted で、前の count は取り消す', () => {
  it('UT-9526 exportBusy の間と、終わった後', async () => {
    const w = world();
    const first = w.backend.count(1, 1, [A]);
    w.state.busy = true;
    expect(await kindOf(w.backend.count(1, 2, [A]))).toBe('aborted');
    expect(await kindOf(first)).toBe('aborted');
    expect(w.host().counts).toHaveLength(1);
    expect(counts(w.events).map((e) => e.request)).toEqual([1]);
    w.state.busy = false;
    const next = w.backend.count(1, 3, [A]);
    expect(w.host().counts).toHaveLength(2);
    w.host().counts[1]!.resolve();
    expect(await next).toBeNull();
  });
  it('UT-9526 b. 起こす前の書き出しの間はホストを作らない', async () => {
    const w = world();
    w.state.busy = true;
    expect(await kindOf(w.backend.count(1, 0, [A]))).toBe('aborted');
    expect(w.hosts).toHaveLength(0);
  });
});

describe('UT-9527 bundle を閉じる・替えると、ヘルパーを止めて台帳を捨て、待っていた count は aborted。次の bundle は新しいホストと台帳', () => {
  it('UT-9527 a. bundleClosed は shutdown を待ち、古いホストの知らせを送らない', async () => {
    const w = world();
    const pending = w.backend.count(1, 1, [A]);
    const old = w.host();
    old.counted(old.counts[0]!.call.id, P, { [keyOf(A)]: 'hit' });
    old.setState('ready');
    old.holdShutdown = true;
    let closed = false;
    const closing = w.backend.bundleClosed().then(() => (closed = true));
    expect(await kindOf(pending)).toBe('aborted');
    await settle();
    expect([old.shutdowns, closed]).toEqual([1, false]);
    old.release!();
    await closing;
    expect(closed).toBe(true);
    expect(w.events.filter((e) => e.kind === 'state').map((e) => (e as { state: string }).state)).toEqual(['ready', 'idle']);
    // 止めた後の古いホストの知らせは捨てる。
    const before = w.events.length;
    old.setState('stopped');
    old.counted(old.counts[0]!.call.id, Q, { [keyOf(A)]: 'hit' });
    expect(w.events).toHaveLength(before);
    expect(w.backend.probe()).toEqual({ state: 'idle', pid: null });
    // 次の bundle: 新しいホストの台帳は空。
    const bundle2: MaskBundle = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: [] };
    w.state.current = bundle2;
    const next = w.backend.count(2, 2, [A]);
    expect(w.hosts).toHaveLength(2);
    expect(w.host().bundle).toBe(bundle2);
    expect(counts(w.events).at(-1)!.rows).toEqual([{ id: 'a', done: 0, total: 2, found: [], unreadable: 0 }]);
    w.host().counts[0]!.resolve();
    expect(await next).toBeNull();
  });
  it('UT-9527 b. bundleClosed を経ずに別の bundle の count が来ると、古いホストを止めて前の count は aborted。古いホストの数えた地点は新しい台帳に入らない', async () => {
    const w = world();
    const pending = w.backend.count(1, 1, [A]);
    const old = w.host();
    const bundle2: MaskBundle = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: [] };
    w.state.current = bundle2;
    // bundleClosed を経ずに新しい bundle の count が来ると、古いホストを止めて新しいホストを作る。
    const next = w.backend.count(2, 2, [B]);
    expect(old.shutdowns).toBe(1);
    expect(await kindOf(pending)).toBe('aborted');
    expect(w.hosts).toHaveLength(2);
    w.host().counts[0]!.resolve();
    expect(await next).toBeNull();
    // 古いホストの数えた地点は新しい台帳に入らない。
    expect(w.host().ledger.status(keyOf(A)).done).toBe(0);
  });
  it('UT-9527 c. bundleClosed を 2 度呼ぶと、2 度目も 1 度目の止まりを待つ(終了の道)', async () => {
    const w = world();
    void w.backend.count(1, 1, [A]).catch(() => undefined);
    const host = w.host();
    host.holdShutdown = true;
    void w.backend.bundleClosed();
    let second = false;
    const again = w.backend.bundleClosed().then(() => (second = true));
    await settle();
    expect([host.shutdowns, second]).toEqual([1, false]);
    host.release!();
    await again;
    expect(second).toBe(true);
    // ホストを作っていなければ待たずに済む。
    await world().backend.bundleClosed();
  });
});

describe('UT-9528 状態は変わったときだけ送り、試験の口・起こし直し・誤りの写しはホストへつなぐ', () => {
  it('UT-9528 状態・probe・kill・retry・誤りの写し', async () => {
    const w = world();
    expect(w.backend.probe()).toEqual({ state: 'idle', pid: null });
    expect(w.backend.kill()).toBe(false);
    // ホストが無ければ retry は何もしない。
    expect(await w.backend.retry(1)).toBeNull();
    expect(await kindOf(w.backend.retry(2))).toBe('invalidArgument');
    const p1 = w.backend.count(1, 1, [A]);
    const host = w.host();
    host.setState('starting');
    host.setState('starting');
    host.setState('ready');
    expect(w.events.filter((e) => e.kind === 'state')).toEqual([
      { kind: 'state', state: 'starting' },
      { kind: 'state', state: 'ready' },
    ]);
    expect(w.backend.probe()).toEqual({ state: 'ready', pid: 4321 });
    expect(w.backend.kill()).toBe(true);
    expect(host.kills).toBe(1);
    expect(await w.backend.retry(1)).toBeNull();
    expect(host.retries).toBe(1);
    // ヘルパーを使えない(続けて落ちた・道具が無い)は unsupported、ほかのヘルパーの誤りは invalid。
    host.counts[0]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    expect(await kindOf(p1)).toBe('unsupported');
    const p2 = w.backend.count(1, 2, [A]);
    host.counts[1]!.reject({ code: 'PROJECT_INVALID' });
    expect(await kindOf(p2)).toBe('invalid');
  });
});

/** 重ね表示の作り物の応え(IPC の試験)。 */
const OVERLAY_ANSWER = { imageId: P, format: 'equirect' as const, width: 8, height: 4, volumes: [], invalid: [] };

describe('UT-9529 registerMaskServiceIpc は 7 本を登録し、handle の形を見る', () => {
  it('UT-9529 チャネルと引数の守り', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const handlers = { count: vi.fn(async () => null), countCancel: vi.fn(async () => null), retry: vi.fn(async () => null), preview: vi.fn(async () => ({ changed: 2 })), previewClear: vi.fn(async () => null), overlay: vi.fn(async () => OVERLAY_ANSWER), cloudPreview: vi.fn(async () => ({ paints: [], invalid: [] })) };
    registerMaskServiceIpc(ipcMain, () => contents, handlers);
    expect(new Set(routes.keys())).toEqual(new Set([CHANNELS.maskCount, CHANNELS.maskCountCancel, CHANNELS.maskServiceRetry, CHANNELS.maskPreview, CHANNELS.maskPreviewClear, CHANNELS.maskOverlay, CHANNELS.maskCloudPreview]));
    const call = (channel: string, ...args: unknown[]) => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as never, ...args);
    expect(await call(CHANNELS.maskCount, 'x', 0, [])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.maskServiceRetry, -1)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.count).not.toHaveBeenCalled();
    expect(handlers.retry).not.toHaveBeenCalled();
    expect(await call(CHANNELS.maskCount, 3, 9, [A])).toEqual({ ok: true, value: null });
    expect(handlers.count).toHaveBeenCalledWith(3, 9, [A]);
    expect(await call(CHANNELS.maskCountCancel)).toEqual({ ok: true, value: null });
    expect(await call(CHANNELS.maskServiceRetry, 3)).toEqual({ ok: true, value: null });
    expect(handlers.retry).toHaveBeenCalledWith(3);
    // パノラマのプレビュー(§73.14.1): handle の形だけをここで見て、地点と区画はそのまま渡す。
    expect(await call(CHANNELS.maskPreview, -1, P, [A])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await call(CHANNELS.maskPreviewClear, 'x')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.preview).not.toHaveBeenCalled();
    expect(handlers.previewClear).not.toHaveBeenCalled();
    expect(await call(CHANNELS.maskPreview, 3, P, [A], [])).toEqual({ ok: true, value: { changed: 2 } });
    expect(handlers.preview).toHaveBeenCalledWith(3, P, [A], []);
    expect(await call(CHANNELS.maskPreviewClear, 3)).toEqual({ ok: true, value: null });
    expect(handlers.previewClear).toHaveBeenCalledWith(3);
  });
});

describe('UT-9532 鍵は作れてもホストの計算(数える順の中心)で投げる区画は、取り消しと送りの前に invalidArgument', () => {
  /** 面の無い垂直の区画: maskShapeKey は作れるが、volumeCenter(core の volumeCorners)は投げる。 */
  const noPlane = { ...A, id: 'np', orientation: 'vertical' } as Volume;
  it('UT-9532 a. 本物の MaskServiceHost: 子を起こさず、full: true を送らず、ホストの数え上げも始まらない', async () => {
    const spawns: unknown[] = [];
    const events: MaskServiceEvent[] = [];
    let locates = 0;
    const bundle: MaskBundle = { handle: 1, path: '/d/a.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: [{ imageId: P, dataset: 'ds', index: 0, format: 'equirect', position: [0, 0, 1.5] }] };
    const backend = new MaskServiceBackend({
      current: () => bundle,
      extras: () => EXTRAS,
      createHost: (b, hooks) =>
        new RealHost({
          locate: async () => {
            locates++;
            return { ok: false, reason: 'nodeNotFound' };
          },
          spawn: (...a) => {
            spawns.push(a);
            throw new Error('spawn');
          },
          bundlePath: b.path,
          panos: b.panos,
          ...hooks,
        }),
      exportBusy: () => false,
      send: (event) => void events.push(event),
    });
    expect(() => maskShapeKey(noPlane, EXTRAS.export.occlusion)).not.toThrow();
    expect(await kindOf(backend.count(1, 0, [A, noPlane]))).toBe('invalidArgument');
    expect([events, spawns.length, locates]).toEqual([[], 0, 0]);
    expect(backend.probe()).toEqual({ state: 'idle', pid: null });
  });
  it('UT-9532 b. 数えている途中の頼みを取り消さない(作り物のホスト)', async () => {
    const w = world();
    const running = w.backend.count(1, 1, [A]);
    const before = w.events.length;
    expect(await kindOf(w.backend.count(1, 2, [noPlane]))).toBe('invalidArgument');
    expect([w.host().counts[0]!.cancelled, w.events.length, w.host().counts.length]).toEqual([0, before, 1]);
    w.host().counts[0]!.resolve();
    expect(await running).toBeNull();
  });
});

describe('UT-9533 host.count が同期に投げても、今の数え上げを残さず invalid で応える', () => {
  it('UT-9533 投げた後の countCancel・次の count', async () => {
    const w = world();
    void w.backend.count(1, 0, [B]).catch(() => undefined);
    const host = w.host();
    host.counts[0]!.resolve();
    await settle();
    const original = host.count.bind(host);
    host.count = () => {
      throw new Error('同期の誤り');
    };
    expect(await kindOf(w.backend.count(1, 1, [A]))).toBe('invalid');
    host.count = original;
    // 残った頼みが無いので、取り消しは何もせず、次の count は普通に通る。
    expect(await w.backend.countCancel()).toBeNull();
    const next = w.backend.count(1, 2, [A]);
    host.counted(host.counts[1]!.call.id, P, { [keyOf(A)]: 'hit' });
    expect(counts(w.events).at(-1)).toMatchObject({ request: 2, full: false });
    host.counts[1]!.resolve();
    expect(await next).toBeNull();
  });
});

const tile = (region: number, byte = region): MaskPreviewTile => ({ region, mime: 'image/jpeg', bytes: Uint8Array.from([0xff, 0xd8, byte]) });
const NONE: Volume = { ...volume('n', 6), panorama: { method: 'none' } };
const MASK2D = (dataset: string, index: number, id = `${dataset}-${index}`) => ({ id, target: { dataset, index }, shape: { points: [] }, panorama: { method: 'fill' } });
/** プレビューに添える 2D のマスク(レンダラの形。target を持たない。§73.18.4)。 */
const SENT = (id: string, extra: object = {}) => ({ id, shape: { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 }, panorama: { method: 'fill', fillColor: '#112233' }, ...extra });

describe('UT-9551 preview は地点・区画の列・区画の形・bundle・区画のほかの中身を見て、守りの外はホストを作らずに断る', () => {
  it('UT-9551 a. 地点が整数でない・一覧に無い、区画の列・形が合わない、extras が null は invalidArgument。bundle でなければ unsupported', async () => {
    const w = world();
    for (const bad of [-1, 1.5, '1000000', null, 999]) expect(await kindOf(w.backend.preview(1, bad, [A])), String(bad)).toBe('invalidArgument');
    for (const bad of [null, {}, 'x']) expect(await kindOf(w.backend.preview(1, P, bad)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.preview(1, P, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => A)))).toBe('invalidArgument');
    for (const bad of [null, 3, { id: 1, shape: A.shape }, { ...A, shape: null }]) expect(await kindOf(w.backend.preview(1, P, [bad])), JSON.stringify(bad)).toBe('invalidArgument');
    // パノラマの方式が「なし」の区画も確かめる(送らないが、形の読めない区画は頼み全体を断る)。
    expect(await kindOf(w.backend.preview(1, P, [A, { ...NONE, shape: null }]))).toBe('invalidArgument');
    expect(await kindOf(w.backend.preview(2, P, [A]))).toBe('invalidArgument');
    w.state.extras = null;
    expect(await kindOf(w.backend.preview(1, P, [A]))).toBe('invalidArgument');
    w.state.current = null;
    expect(await kindOf(w.backend.preview(1, P, [A]))).toBe('unsupported');
    expect(await kindOf(w.backend.previewClear(1))).toBe('unsupported');
    expect(w.hosts).toHaveLength(0);
    expect(w.backend.panoPatches(1, P)).toBeNull();
  });
});

describe('UT-9552 preview は方式「なし」でない区画とその地点の 2D のマスクと書き出しの設定を送り、返ったタイルを覚えて changed を返す。panoPatches は handle と地点が合うときだけ返す', () => {
  it('UT-9552 a. 送るもの・覚えるもの・panoPatches', async () => {
    const w = world();
    const extras: MaskProjectExtras = { masks2d: [MASK2D('ds1', 1), MASK2D('ds1', 0), MASK2D('ds2', 1), { id: 'broken' }, null], export: { occlusion: { marginPx: 3 }, panorama: { method: 'fill' } } as ProjectExport };
    w.state.extras = extras;
    const pending = w.backend.preview(1, Q, [A, NONE, B], [SENT('m1'), SENT('m2')]);
    const host = w.host();
    expect(host.previews).toHaveLength(1);
    const args = host.previews[0]!.args;
    expect(args.pano).toBe(Q);
    expect(args.volumes.map((v) => v.id)).toEqual(['a', 'b']);
    // main の覚えた masks2d(extras)は使わず、添えたマスクに今の地点の target を付けて渡す(§73.18.4)。
    expect(args.masks2d).toEqual([
      { ...SENT('m1'), target: { dataset: 'ds1', index: 1 } },
      { ...SENT('m2'), target: { dataset: 'ds1', index: 1 } },
    ]);
    expect(args.export).toBe(extras.export);
    // 応えの前は覚えていない。
    expect(w.backend.panoPatches(1, Q)).toBeNull();
    host.previews[0]!.resolve([tile(3), tile(17)]);
    expect(await pending).toEqual({ changed: 2 });
    expect(w.backend.panoPatches(1, Q)).toEqual([
      { region: 3, bytes: Uint8Array.from([0xff, 0xd8, 3]) },
      { region: 17, bytes: Uint8Array.from([0xff, 0xd8, 17]) },
    ]);
    // handle か地点が違えば null。
    expect(w.backend.panoPatches(2, Q)).toBeNull();
    expect(w.backend.panoPatches(1, P)).toBeNull();
    // ヘルパーの知らせ(count)は送らない。
    expect(counts(w.events)).toEqual([]);
  });
  it('UT-9552 b. 当てるものが無い(方式「なし」だけ・その地点の 2D のマスクが無い)ならヘルパーを起こさず changed 0 で、空の覚えにする', async () => {
    const w = world();
    // main の覚えた masks2d はプレビューに使わない(添えなければ当てるものは無い)。
    w.state.extras = { masks2d: [MASK2D('ds1', 1)], export: {} };
    expect(await w.backend.preview(1, P, [NONE])).toEqual({ changed: 0 });
    expect(await w.backend.preview(1, P, [])).toEqual({ changed: 0 });
    expect(await w.backend.preview(1, Q, [], [])).toEqual({ changed: 0 });
    expect(w.hosts).toHaveLength(0);
    expect(w.backend.panoPatches(1, Q)).toEqual([]);
    // 区画が無くても、添えた 2D のマスクがあれば頼む(target は地点のもの)。
    void w.backend.preview(1, Q, [], [SENT('m1')]);
    expect(w.host().previews[0]!.args).toMatchObject({ pano: Q, volumes: [], masks2d: [{ ...SENT('m1'), target: { dataset: 'ds1', index: 1 } }] });
  });
});

describe('UT-9646 preview に添える 2D のマスクは main が確かめ直す(件数・id・形・処理)。誤りはホストを作らずに invalidArgument。target は添えても受け取らない', () => {
  it('UT-9646 a. 守りの外', async () => {
    const w = world();
    const bads: unknown[] = [
      null,
      {},
      'x',
      [null],
      [{ ...SENT('m'), id: 1 }],
      [SENT('m'), SENT('m')],
      [SENT('m', { shape: null })],
      [SENT('m', { panorama: 3 })],
      [SENT('m', { shape: { type: 'rect', latMin: 1, latMax: 0, lonMin: 0, lonMax: 5 } })],
      [SENT('m', { shape: { type: 'polygon', points: [[0, 0], [1, 1]] } })],
      [SENT('m', { shape: { type: 'polygon', points: [[0, 0], [10, 10], [10, 0], [0, 10]] } })],
      [SENT('m', { panorama: { method: 'nope' } })],
      Array.from({ length: MASK_MAX_MASKS2D + 1 }, (_, i) => SENT(`m${i}`)),
    ];
    for (const bad of bads) expect(await kindOf(w.backend.preview(1, P, [A], bad)), JSON.stringify(bad)?.slice(0, 80)).toBe('invalidArgument');
    expect(w.hosts).toHaveLength(0);
  });
  it('UT-9994 b. 64 点・0.2° の決まりに外れる古い形(書き出しは当てる)はプレビューにも渡す', async () => {
    const w = world();
    const narrow = SENT('n', { shape: { type: 'rect', latMin: 0, latMax: 0.1, lonMin: 0, lonMax: 5 } });
    const many = SENT('k', { shape: { type: 'polygon', points: Array.from({ length: 65 }, (_, i) => [Math.sin((i / 65) * 2 * Math.PI) * 5, Math.cos((i / 65) * 2 * Math.PI) * 5]) } });
    void w.backend.preview(1, P, [A], [narrow, many]);
    expect(w.host().previews[0]!.args.masks2d.map((m) => (m as { id: string }).id)).toEqual(['n', 'k']);
  });
  it('UT-9646 b. 添えた target は無視して地点の target を付ける', () => {
    const w = world();
    void w.backend.preview(1, P, [], [SENT('m', { target: { dataset: 'ds2', index: 9 } })]);
    expect(w.host().previews[0]!.args.masks2d).toEqual([{ ...SENT('m'), target: { dataset: 'ds1', index: 0 } }]);
  });
});

describe('UT-9553 覚えは 1 地点ぶん: 別の地点の preview が始まると前の覚えを捨て、同じ地点は新しい応えが届くまで前の覚えを残す。previewClear・bundleClosed で捨てる', () => {
  it('UT-9553 a. 地点を替える・同じ地点で出し直す', async () => {
    const w = world();
    const first = w.backend.preview(1, P, [A]);
    w.host().previews[0]!.resolve([tile(1)]);
    await first;
    // 同じ地点の出し直し: 届くまでは前の覚え、届いたら置き換え。
    const again = w.backend.preview(1, P, [B]);
    expect(w.backend.panoPatches(1, P)?.map((p) => p.region)).toEqual([1]);
    w.host().previews[1]!.resolve([tile(2), tile(5)]);
    expect(await again).toEqual({ changed: 2 });
    expect(w.backend.panoPatches(1, P)?.map((p) => p.region)).toEqual([2, 5]);
    // 別の地点: 始めた時に前の覚えを捨てる。
    const other = w.backend.preview(1, Q, [A]);
    expect(w.backend.panoPatches(1, P)).toBeNull();
    expect(w.backend.panoPatches(1, Q)).toBeNull();
    w.host().previews[2]!.resolve([tile(9)]);
    await other;
    expect(w.backend.panoPatches(1, Q)?.map((p) => p.region)).toEqual([9]);
    expect(w.backend.panoPatches(1, P)).toBeNull();
  });
  it('UT-9553 b. previewClear・bundleClosed で捨てる', async () => {
    const w = world();
    const first = w.backend.preview(1, P, [A]);
    w.host().previews[0]!.resolve([tile(1)]);
    await first;
    expect(await w.backend.previewClear(1)).toBeNull();
    expect(w.backend.panoPatches(1, P)).toBeNull();
    const second = w.backend.preview(1, P, [A]);
    w.host().previews[1]!.resolve([tile(1)]);
    await second;
    await w.backend.bundleClosed();
    expect(w.backend.panoPatches(1, P)).toBeNull();
  });
});

describe('UT-9554 応えを待つ間に bundle が替わる・取り消すと覚えずに aborted。新しい preview と previewClear は前の preview を取り消す。書き出しの間は送らずに aborted で、覚えはそのまま', () => {
  it('UT-9554 a. bundle が替わった(Review Focus 1)', async () => {
    const w = world();
    const pending = w.backend.preview(1, P, [A]);
    const host = w.host();
    w.state.current = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: PANOS };
    host.previews[0]!.resolve([tile(1)]);
    expect(await kindOf(pending)).toBe('aborted');
    expect(w.backend.panoPatches(1, P)).toBeNull();
    expect(w.backend.panoPatches(2, P)).toBeNull();
  });
  it('UT-9554 b. 新しい preview・previewClear は前の頼みを取り消す(Review Focus 4)。取り消した後に解けた応えも覚えない', async () => {
    const w = world();
    const first = w.backend.preview(1, P, [A]);
    const second = w.backend.preview(1, P, [B]);
    const host = w.host();
    expect(host.previews.map((p) => p.cancelled)).toEqual([1, 0]);
    expect(await kindOf(first)).toBe('aborted');
    expect(await kindOf(w.backend.previewClear(1))).toBeNull();
    expect(host.previews[1]!.cancelled).toBe(1);
    expect(await kindOf(second)).toBe('aborted');
    // 取り消しを無視して解ける作り物でも、取り消した頼みの応えは覚えない。
    const third = w.backend.preview(1, P, [A]);
    host.previews[2]!.call.cancel = () => undefined;
    void w.backend.previewClear(1);
    host.previews[2]!.resolve([tile(4)]);
    expect(await kindOf(third)).toBe('aborted');
    expect(w.backend.panoPatches(1, P)).toBeNull();
    // ほかのヘルパーの誤りは invalid、使えないは unsupported(数え上げと同じ写し)。
    const failed = w.backend.preview(1, P, [A]);
    host.previews[3]!.reject({ code: 'PANO_READ_FAILED' });
    expect(await kindOf(failed)).toBe('invalid');
    const down = w.backend.preview(1, P, [A]);
    host.previews[4]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    expect(await kindOf(down)).toBe('unsupported');
  });
  it('UT-9554 c. 書き出しの間(Review Focus 2)', async () => {
    const w = world();
    const first = w.backend.preview(1, P, [A]);
    w.host().previews[0]!.resolve([tile(1)]);
    await first;
    w.state.busy = true;
    expect(await kindOf(w.backend.preview(1, Q, [A]))).toBe('aborted');
    expect(w.host().previews).toHaveLength(1);
    expect(w.backend.panoPatches(1, P)?.map((p) => p.region)).toEqual([1]);
  });
});

/** ヘルパーの重ね表示の値(classes は base64)。 */
const overlayValue = (width: number, volumes: OverlayValue['volumes'] = [], invalid: readonly string[] = []): OverlayValue => ({ format: 'equirect', width, height: width / 2, volumes, invalid });
const b64 = (bytes: readonly number[]): string => Buffer.from(bytes).toString('base64');

describe('UT-9578 overlay は地点・区画の列・区画の形・coarse・bundle・区画のほかの中身を見て、守りの外はホストを作らずに断る', () => {
  it('UT-9578 a. 地点・区画・coarse が合わない、extras が null は invalidArgument。bundle でなければ unsupported', async () => {
    const w = world();
    for (const bad of [-1, 1.5, '1000000', null, 999]) expect(await kindOf(w.backend.overlay(1, bad, [A], false)), String(bad)).toBe('invalidArgument');
    for (const bad of [null, {}, 'x']) expect(await kindOf(w.backend.overlay(1, P, bad, false)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.overlay(1, P, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => A), false))).toBe('invalidArgument');
    for (const bad of [null, 3, { id: 1, shape: A.shape }, { ...A, shape: null }]) expect(await kindOf(w.backend.overlay(1, P, [bad], false)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.overlay(1, P, [A, { ...NONE, shape: null }], false))).toBe('invalidArgument');
    for (const bad of [undefined, 1, 'true', null]) expect(await kindOf(w.backend.overlay(1, P, [A], bad)), String(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.overlay(2, P, [A], false))).toBe('invalidArgument');
    w.state.extras = null;
    expect(await kindOf(w.backend.overlay(1, P, [A], false))).toBe('invalidArgument');
    w.state.current = null;
    expect(await kindOf(w.backend.overlay(1, P, [A], false))).toBe('unsupported');
    expect(w.hosts).toHaveLength(0);
  });
});

describe('UT-9579 overlay は方式「なし」の区画も送り、落ち着いたときは段 2、coarse は段 0 で頼み、区分を Uint8Array に直して地点の imageId を付けて返す', () => {
  it('UT-9579 a. 送るもの・段・返す値', async () => {
    const w = world();
    const fine = w.backend.overlay(1, Q, [A, NONE], false);
    const host = w.host();
    expect(host.overlays[0]!.args).toEqual({ pano: Q, volumes: [A, NONE], occlusion: EXTRAS.export.occlusion, level: 2, coarse: false });
    host.overlays[0]!.resolve(overlayValue(2048, [{ id: 'a', rects: [{ face: 0, x: 3, y: 1, width: 2, height: 1, classes: b64([1, 2]) }] }, { id: 'n', rects: [] }], ['x']));
    const value = await fine;
    expect(value).toEqual({ imageId: Q, format: 'equirect', width: 2048, height: 1024, volumes: [{ id: 'a', rects: [{ face: 0, x: 3, y: 1, width: 2, height: 1, classes: Uint8Array.from([1, 2]) }] }, { id: 'n', rects: [] }], invalid: ['x'] });
    expect(value.volumes[0]!.rects[0]!.classes).toBeInstanceOf(Uint8Array);
    const coarse = w.backend.overlay(1, P, [A], true);
    expect(host.overlays[1]!.args).toMatchObject({ pano: P, level: 0, coarse: true });
    host.overlays[1]!.resolve(overlayValue(256));
    expect((await coarse).imageId).toBe(P);
    // ヘルパーの知らせ(count)は送らない。
    expect(counts(w.events)).toEqual([]);
  });
  it('UT-9579 b. 落ち着いたときの応えの幅が 4,096 を越えたら 1 つ粗い段で頼み直し、そのデータセットでは次から覚えた段で頼む。粗い頼みは頼み直さず、上限を越えれば invalid。bundle を替えると覚えを捨てる', async () => {
    const w = world();
    const first = w.backend.overlay(1, P, [A], false);
    const host = w.host();
    host.overlays[0]!.resolve(overlayValue(8192));
    await settle();
    expect(host.overlays).toHaveLength(2);
    expect(host.overlays[1]!.args).toMatchObject({ level: 1, coarse: false });
    host.overlays[1]!.resolve(overlayValue(4096));
    expect((await first).width).toBe(4096);
    // 同じデータセットの別の地点も、覚えた段で頼む。
    const next = w.backend.overlay(1, Q, [A], false);
    expect(host.overlays[2]!.args.level).toBe(1);
    host.overlays[2]!.resolve(overlayValue(4096));
    await next;
    // 粗い頼みは段 0 のまま頼み直さない。段 0 で上限を越えれば invalid(§73.15.1)。
    const coarse = w.backend.overlay(1, P, [A], true);
    host.overlays[3]!.resolve(overlayValue(8192));
    expect(await kindOf(coarse)).toBe('invalid');
    expect(host.overlays).toHaveLength(4);
    await w.backend.bundleClosed();
    w.state.current = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: PANOS };
    w.state.extras = EXTRAS;
    void w.backend.overlay(2, P, [A], false);
    expect(w.host().overlays[0]!.args.level).toBe(2);
  });
});

describe('UT-9580 新しい overlay は前の overlay を取り消す。応えを待つ間に bundle が替わると aborted。書き出しの間は送らずに aborted。ヘルパーの誤りは数え上げと同じ写し', () => {
  it('UT-9580 a. 取り消し(Review Focus 4)・bundle の替わり(Review Focus 1)', async () => {
    const w = world();
    const first = w.backend.overlay(1, P, [A], true);
    const second = w.backend.overlay(1, P, [A], false);
    const host = w.host();
    expect(host.overlays.map((o) => o.cancelled)).toEqual([1, 0]);
    expect(await kindOf(first)).toBe('aborted');
    // 取り消しを無視して解ける作り物でも、取り消した頼みの応えは返さない(幅の頼み直しもしない)。
    host.overlays[1]!.call.cancel = () => undefined;
    const third = w.backend.overlay(1, P, [A], false);
    host.overlays[1]!.resolve(overlayValue(8192));
    expect(await kindOf(second)).toBe('aborted');
    expect(host.overlays).toHaveLength(3);
    w.state.current = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: PANOS };
    host.overlays[2]!.resolve(overlayValue(2048));
    expect(await kindOf(third)).toBe('aborted');
  });
  it('UT-9580 b. 書き出しの間(Review Focus 2)・誤りの写し・bundleClosed', async () => {
    const w = world();
    w.state.busy = true;
    expect(await kindOf(w.backend.overlay(1, P, [A], false))).toBe('aborted');
    expect(w.hosts).toHaveLength(0);
    w.state.busy = false;
    const failed = w.backend.overlay(1, P, [A], false);
    const host = w.host();
    host.overlays[0]!.reject({ code: 'PANO_READ_FAILED' });
    expect(await kindOf(failed)).toBe('invalid');
    const down = w.backend.overlay(1, P, [A], false);
    host.overlays[1]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    expect(await kindOf(down)).toBe('unsupported');
    const pending = w.backend.overlay(1, P, [A], false);
    await w.backend.bundleClosed();
    expect(host.overlays[2]!.cancelled).toBe(1);
    expect(await kindOf(pending)).toBe('aborted');
  });
});

describe('UT-9581 registerMaskServiceIpc の mask:overlay は handle の形だけを見て、地点・区画・coarse をそのまま渡す', () => {
  it('UT-9581 引数の守りと受け渡し', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const handlers = { count: vi.fn(async () => null), countCancel: vi.fn(async () => null), retry: vi.fn(async () => null), preview: vi.fn(async () => ({ changed: 0 })), previewClear: vi.fn(async () => null), overlay: vi.fn(async () => OVERLAY_ANSWER), cloudPreview: vi.fn(async () => ({ paints: [], invalid: [] })) };
    registerMaskServiceIpc(ipcMain, () => contents, handlers);
    const call = (channel: string, ...args: unknown[]) => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as never, ...args);
    expect(await call(CHANNELS.maskOverlay, 'x', P, [A], true)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.overlay).not.toHaveBeenCalled();
    expect(await call(CHANNELS.maskOverlay, 3, P, [A], true)).toEqual({ ok: true, value: OVERLAY_ANSWER });
    expect(handlers.overlay).toHaveBeenCalledWith(3, P, [A], true);
  });
});

describe('UT-9624 overlay は応えの大きさ・矩形・区分の長さを確かめ、合わなければ invalid(レンダラが面ごとに幅 × 高さ × 4 の画素を作るため)', () => {
  const rect = (r: Partial<OverlayValue['volumes'][number]['rects'][number]> = {}) => ({ face: 0, x: 0, y: 0, width: 2, height: 1, classes: b64([1, 2]), ...r });
  const answer = async (value: unknown): Promise<string | null> => {
    const w = world();
    const p = w.backend.overlay(1, P, [A], false);
    w.host().overlays[0]!.resolve(value as OverlayValue);
    return kindOf(p);
  };
  it('UT-9624 a. 大きさが正の整数でない・方式が知らないものは invalid', async () => {
    for (const bad of [
      { ...overlayValue(8), width: 0 },
      { ...overlayValue(8), height: -4 },
      { ...overlayValue(8), width: 8.5 },
      { ...overlayValue(8), height: '4' },
      { ...overlayValue(8), width: Number.MAX_SAFE_INTEGER + 1 },
      { ...overlayValue(8), format: 'cylinder' },
    ]) expect(await answer(bad), JSON.stringify(bad)).toBe('invalid');
  });
  it('UT-9624 b. 矩形が面の外・面の番号が違う・区分の長さが幅 × 高さでない・id が文字列でないなら invalid。面の端にちょうど収まる矩形は通す', async () => {
    const with_ = (r: unknown, format: 'equirect' | 'cubemap' = 'equirect') => ({ ...overlayValue(8, [{ id: 'a', rects: [r] }] as OverlayValue['volumes']), format });
    for (const bad of [
      with_(rect({ x: 7 })),
      with_(rect({ y: 4 })),
      with_(rect({ x: -1 })),
      with_(rect({ face: 1 })),
      with_(rect({ face: 6 }), 'cubemap'),
      with_(rect({ y: 7, height: 2, classes: b64([1, 1, 1, 1]) }), 'cubemap'),
      with_(rect({ width: 0, classes: '' })),
      with_(rect({ classes: b64([1, 2, 3]) })),
      with_(rect({ classes: 5 as unknown as string })),
      { ...overlayValue(8, [{ id: 3, rects: [] }] as unknown as OverlayValue['volumes']) },
      { ...overlayValue(8, [{ id: 'a', rects: 'x' }] as unknown as OverlayValue['volumes']) },
      { ...overlayValue(8, [null] as unknown as OverlayValue['volumes']) },
      { ...overlayValue(8), invalid: [1] },
    ]) expect(await answer(bad), JSON.stringify(bad)).toBe('invalid');
    // 正距円筒の右下の隅(8 × 4)・キューブの面 5 の下の行(一辺 8)にちょうど収まる矩形は通す。
    expect(await answer(with_(rect({ x: 6, y: 3 })))).toBeNull();
    expect(await answer(with_(rect({ face: 5, x: 6, y: 7 }), 'cubemap'))).toBeNull();
  });
});

describe('UT-9625 overlay の段は最初の応えの大きさから 1 度に決める: 上限(正距円筒 4,096 × 2,048、キューブの面 1,024)に収まるまで下げる段の数を求めて 1 回だけ頼み直し、段 0 でも越えれば invalid', () => {
  const cube = (edge: number): OverlayValue => ({ format: 'cubemap', width: edge, height: edge, volumes: [], invalid: [] });
  it('UT-9625 a. 正距円筒: 幅 16,384(段 2)は段 0 で 1 回だけ頼み直し、覚えた段 0 を次から使う', async () => {
    const w = world();
    const p = w.backend.overlay(1, P, [A], false);
    const host = w.host();
    host.overlays[0]!.resolve(overlayValue(16384));
    await settle();
    expect(host.overlays.map((o) => o.args.level)).toEqual([2, 0]);
    host.overlays[1]!.resolve(overlayValue(4096));
    expect((await p).width).toBe(4096);
    const next = w.backend.overlay(1, Q, [A], false);
    expect(host.overlays[2]!.args.level).toBe(0);
    host.overlays[2]!.resolve(overlayValue(4096));
    await next;
  });
  it('UT-9625 b. 段 0 でも越える(段 2 で幅 32,768)なら頼み直さずに invalid。頼み直しの応えがまだ越えていても invalid', async () => {
    const w = world();
    const p = w.backend.overlay(1, P, [A], false);
    w.host().overlays[0]!.resolve(overlayValue(32768));
    expect(await kindOf(p)).toBe('invalid');
    expect(w.host().overlays).toHaveLength(1);
    const q = w.backend.overlay(1, Q, [A], false);
    w.host().overlays[1]!.resolve(overlayValue(8192));
    await settle();
    expect(w.host().overlays[2]!.args.level).toBe(1);
    w.host().overlays[2]!.resolve(overlayValue(8192));
    expect(await kindOf(q)).toBe('invalid');
  });
  it('UT-9625 c. キューブは面の一辺 1,024 が上限(一辺 2,048 は 1 段下げる、1,024 は通す)。正距円筒は高さ 2,048 も上限', async () => {
    const w = world();
    const p = w.backend.overlay(1, P, [A], false);
    const host = w.host();
    host.overlays[0]!.resolve(cube(2048));
    await settle();
    expect(host.overlays.map((o) => o.args.level)).toEqual([2, 1]);
    host.overlays[1]!.resolve(cube(1024));
    expect(await p).toMatchObject({ format: 'cubemap', width: 1024, height: 1024 });
    const tall = w.backend.overlay(1, P, [A], false);
    host.overlays[2]!.resolve({ ...overlayValue(4096), height: 4096 });
    await settle();
    expect(host.overlays[3]!.args.level).toBe(0);
    host.overlays[3]!.resolve(overlayValue(2048));
    expect((await tall).width).toBe(2048);
  });
});

describe('UT-9626 preview のヘルパーの失敗(aborted のほか)は、その地点の覚えを捨ててから断る。aborted では覚えを残す', () => {
  it('UT-9626', async () => {
    const w = world();
    const first = w.backend.preview(1, P, [A]);
    w.host().previews[0]!.resolve([tile(1)]);
    await first;
    // ヘルパーが取りやめた(ABORTED): 覚えは残す。
    const aborted = w.backend.preview(1, P, [B]);
    w.host().previews[1]!.reject({ code: 'ABORTED' });
    expect(await kindOf(aborted)).toBe('aborted');
    expect(w.backend.panoPatches(1, P)?.map((p) => p.region)).toEqual([1]);
    // ほかの失敗: 前の覚えを捨てる(画像の応えに前の結果を添えない)。
    const failed = w.backend.preview(1, P, [B]);
    w.host().previews[2]!.reject({ code: 'NVR_FORMAT' });
    expect(await kindOf(failed)).toBe('invalid');
    expect(w.backend.panoPatches(1, P)).toBeNull();
    // ヘルパーを使えない(unsupported)も失敗として捨てる。
    const again = w.backend.preview(1, P, [A]);
    w.host().previews[3]!.resolve([tile(2)]);
    await again;
    const unavailable = w.backend.preview(1, P, [B]);
    w.host().previews[4]!.reject({ code: 'MASK_SERVICE_UNAVAILABLE' });
    expect(await kindOf(unavailable)).toBe('unsupported');
    expect(w.backend.panoPatches(1, P)).toBeNull();
  });
});

describe('UT-9627 取り消しを無視して後から解けるホストでも、ホストを替えた後の古い応え・知らせは、新しいホストの台帳にもレンダラにも届かない', () => {
  it('UT-9627', async () => {
    const w = world();
    const pending = w.backend.count(1, 1, [A]);
    const preview = w.backend.preview(1, P, [A]);
    const old = w.host();
    old.inert = true;
    const bundle2: MaskBundle = { handle: 2, path: '/d/b.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: PANOS };
    w.state.current = bundle2;
    const next = w.backend.count(2, 2, [A]);
    expect([old.shutdowns, old.counts[0]!.cancelled, w.hosts.length]).toEqual([1, 1, 2]);
    const before = w.events.length;
    // 古いホストが取り消しを無視して数え続け、後から解ける。
    old.counted(old.counts[0]!.call.id, P, { [keyOf(A)]: 'hit' });
    old.setState('stopped');
    old.counts[0]!.resolve();
    old.previews[0]!.resolve([tile(3)]);
    expect(await kindOf(pending)).toBe('aborted');
    expect(await kindOf(preview)).toBe('aborted');
    expect(w.events).toHaveLength(before);
    expect(w.host().ledger.status(keyOf(A)).done).toBe(0);
    expect(w.backend.panoPatches(2, P)).toBeNull();
    expect(w.backend.probe().state).toBe('idle');
    w.host().counts[0]!.resolve();
    expect(await next).toBeNull();
  });
});

describe('UT-10005 count は同じ id の区画を最初の 1 つにまとめる(知らせに同じ id の行を 2 つ載せない・ホストへも 1 つだけ渡す)', () => {
  it('UT-10005 同じ id で形の違う区画', async () => {
    const w = world();
    const dup = { ...B, id: 'a' };
    const done = w.backend.count(1, 3, [A, dup, B]);
    const host = w.host();
    expect(host.counts[0]!.args.volumes).toEqual([A, B]);
    expect(counts(w.events)[0]!.rows.map((r) => r.id)).toEqual(['a', 'b']);
    host.counted(host.counts[0]!.call.id, P, { [keyOf(A)]: 'hit', [keyOf(B)]: 'miss' });
    expect(counts(w.events)[1]!.rows.map((r) => r.id)).toEqual(['a', 'b']);
    host.counts[0]!.resolve();
    expect(await done).toBeNull();
  });
});

describe('UT-10008 preview: 送る前の確かめで断ったときも、その地点の前の覚えを捨てる。host.preview が同期に投げても今の頼みを残さず invalid', () => {
  it('UT-10008 a. 確かめで断った地点の覚えは捨て、別の地点の覚えは残す', async () => {
    const w = world();
    const first = w.backend.preview(1, Q, [A]);
    w.host().previews[0]!.resolve([tile(3)]);
    await first;
    expect(w.backend.panoPatches(1, Q)).not.toBeNull();
    // 別の地点の断りでは Q の覚えは残す。
    expect(await kindOf(w.backend.preview(1, P, [{ ...A, shape: null }]))).toBe('invalidArgument');
    expect(w.backend.panoPatches(1, Q)).not.toBeNull();
    expect(await kindOf(w.backend.preview(1, Q, [A], [{ id: 1 }]))).toBe('invalidArgument');
    expect(w.backend.panoPatches(1, Q)).toBeNull();
    const again = w.backend.preview(1, Q, [A]);
    w.host().previews[1]!.resolve([tile(5)]);
    await again;
    expect(await kindOf(w.backend.preview(1, Q, [{ ...A, shape: null }]))).toBe('invalidArgument');
    expect(w.backend.panoPatches(1, Q)).toBeNull();
  });
  it('UT-10008 c. 同じ地点の頼みを待つ間に確かめで断ると、待っている頼みは aborted で、後から届いた前の結果を覚えない。別の地点の頼みは取り消さない', async () => {
    const w = world();
    const inflight = w.backend.preview(1, Q, [A]);
    expect(await kindOf(w.backend.preview(1, P, [{ ...A, shape: null }]))).toBe('invalidArgument');
    expect(w.host().previews[0]!.cancelled).toBe(0);
    expect(await kindOf(w.backend.preview(1, Q, [{ ...A, shape: null }]))).toBe('invalidArgument');
    expect(w.host().previews[0]!.cancelled).toBe(1);
    w.host().inert = true;
    w.host().previews[0]!.resolve([tile(3)]);
    expect(await kindOf(inflight)).toBe('aborted');
    expect(w.backend.panoPatches(1, Q)).toBeNull();
  });
  it('UT-10008 b. host.preview が同期に投げる', async () => {
    const w = world();
    void w.backend.preview(1, Q, [A]).catch(() => undefined);
    const host = w.host();
    const original = host.preview.bind(host);
    host.preview = () => {
      throw new Error('同期の誤り');
    };
    expect(await kindOf(w.backend.preview(1, Q, [A]))).toBe('invalid');
    host.preview = original;
    // 残った頼みが無いので previewClear は何も取り消さず、次の頼みは普通に通る。
    expect(await w.backend.previewClear(1)).toBeNull();
    expect(host.previews[0]!.cancelled).toBe(1);
    const next = w.backend.preview(1, Q, [A]);
    host.previews[1]!.resolve([tile(1)]);
    expect(await next).toEqual({ changed: 1 });
  });
});

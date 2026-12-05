// main/mask/service-backend.ts の点群のプレビュー(MaskServiceBackend.cloudPreview と mask:cloud-preview。詳細設計 §73.16.1。単体試験仕様 test-unit/mask-6.yml の UT-9604〜UT-9607)。
// service-backend.test.ts は 40 KB を越えているので、点群のプレビューの分をこのファイルに分ける。ホストは作り物(cloudPreview の頼みを記録し、試験が応えを返す)。
import type { WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { HitLedger } from '../../../src/main/mask/hit-ledger.ts';
import type { MaskBundle, MaskProjectExtras } from '../../../src/main/mask/mask-backend.ts';
import { MaskServiceBackend, isPowerOfTwo, registerMaskServiceIpc, typedFromBase64 } from '../../../src/main/mask/service-backend.ts';
import type { MaskHostCall, MaskHostDeps, MaskHostError, MaskServiceHost } from '../../../src/main/mask/service-host.ts';
import type { CloudPreviewValue, Volume, VoxelGrid } from '../../../src/shared/be-core.ts';
import { CHANNELS } from '../../../src/shared/bridge-api.ts';
import { MASK_MAX_VOLUMES } from '../../../src/shared/mask-api.ts';
import { fakeIpcMain } from '../fake-electron.ts';

interface FakeCloud {
  readonly call: MaskHostCall<CloudPreviewValue>;
  readonly args: { readonly volumes: readonly { readonly id: string; readonly volume: Volume }[] };
  cancelled: number;
  resolve(value: CloudPreviewValue): void;
  reject(error: MaskHostError): void;
}

class FakeHost {
  readonly ledger = new HitLedger([]);
  state = 'idle' as const;
  pid = 1;
  readonly clouds: FakeCloud[] = [];
  #nextId = 1;
  cloudPreview(args: FakeCloud['args']): MaskHostCall<CloudPreviewValue> {
    let resolve!: (value: CloudPreviewValue) => void;
    let reject!: (error: MaskHostError) => void;
    const promise = new Promise<CloudPreviewValue>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    const entry: FakeCloud = { call: { id: this.#nextId++, promise, cancel: () => (entry.cancelled++, reject({ code: 'ABORTED' })) }, args, cancelled: 0, resolve, reject };
    this.clouds.push(entry);
    return entry.call;
  }
  shutdown(): Promise<void> {
    for (const c of this.clouds) c.reject({ code: 'ABORTED' });
    return Promise.resolve();
  }
  retry(): void {}
  kill(): boolean {
    return true;
  }
}

const volume = (id: string, x: number, pointCloud: Volume['pointCloud']): Volume => ({ id, name: id, shape: { type: 'rect', center: [x, 0], width: 1, depth: 1, rotationDeg: 0 }, zBottom: 0, zTop: 2, pointCloud, panorama: { method: 'none' } });
const BLUR = volume('a', 2, { method: 'blur' });
const AVERAGE = volume('b', 4, { method: 'fill' });
const EXTRAS: MaskProjectExtras = { masks2d: [], export: { occlusion: { marginPx: 3 } } };
const GRID: VoxelGrid = { size: 0.05, bx: 0, by: 0, bz: 0, nx: 10, ny: 10, nz: 10 };
const b64 = (a: ArrayBufferView): string => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');

function world() {
  const bundle1: MaskBundle = { handle: 1, path: '/d/a.bundle', kind: 'bundle', reader: {} as MaskBundle['reader'], panos: [] };
  const state = { current: bundle1 as MaskBundle | null, extras: EXTRAS as MaskProjectExtras | null, busy: false };
  const hosts: FakeHost[] = [];
  const backend = new MaskServiceBackend({
    current: () => state.current,
    extras: (handle) => (state.current?.handle === handle ? state.extras : null),
    createHost: (_bundle, _hooks: Pick<MaskHostDeps, 'onState' | 'onCounted'>) => {
      const host = new FakeHost();
      hosts.push(host);
      return host as unknown as MaskServiceHost;
    },
    exportBusy: () => state.busy,
    send: () => undefined,
  });
  return { backend, state, hosts, bundle1, host: () => hosts.at(-1)! };
}

const kindOf = async (p: Promise<unknown>): Promise<string | null> =>
  p.then(
    () => null,
    (e: unknown) => (e as { kind?: string }).kind ?? 'unknown',
  );

describe('UT-9604 cloudPreview は区画の列・鍵・区画の形・bundle・区画のほかの中身を見て、守りの外はホストを作らずに断る', () => {
  it('UT-9604', async () => {
    const w = world();
    for (const bad of [null, {}, 'x', { length: 1 }]) expect(await kindOf(w.backend.cloudPreview(1, bad)), JSON.stringify(bad)).toBe('invalidArgument');
    expect(await kindOf(w.backend.cloudPreview(1, Array.from({ length: MASK_MAX_VOLUMES + 1 }, () => ({ key: 'k', volume: BLUR }))))).toBe('invalidArgument');
    for (const bad of [null, 'k', { key: 1, volume: BLUR }, { key: 'k' }, { key: 'k', volume: { ...BLUR, shape: null } }, { key: 'x'.repeat(100_001), volume: BLUR }]) expect(await kindOf(w.backend.cloudPreview(1, [bad])), JSON.stringify(bad)?.slice(0, 40)).toBe('invalidArgument');
    expect(await kindOf(w.backend.cloudPreview(2, []))).toBe('invalidArgument');
    w.state.extras = null;
    expect(await kindOf(w.backend.cloudPreview(1, []))).toBe('invalidArgument');
    w.state.current = null;
    expect(await kindOf(w.backend.cloudPreview(1, []))).toBe('unsupported');
    expect(w.hosts).toHaveLength(0);
  });
});

describe('UT-9605 cloudPreview は鍵を id にしてホストへ渡し、べた塗りの色と、ボクセルの表(base64 → Float64Array・Uint32Array。長さは capacity)を鍵で返す', () => {
  it('UT-9605 a. 色とボクセルの表、invalid はそのまま', async () => {
    const w = world();
    const done = w.backend.cloudPreview(1, [
      { key: 'k-blur', volume: BLUR },
      { key: 'k-avg', volume: AVERAGE },
    ]);
    const host = w.host();
    expect(host.clouds[0]!.args).toEqual({ volumes: [{ id: 'k-blur', volume: BLUR }, { id: 'k-avg', volume: AVERAGE }] });
    const keys = new Float64Array([1.5, -1, 7, -1]);
    const colors = new Uint32Array([0x112233, 0, 0xffffff, 0]);
    host.clouds[0]!.resolve({
      paints: [
        { id: 'k-blur', kind: 'voxel', grid: GRID, capacity: 4, keys: b64(keys), colors: b64(colors) },
        { id: 'k-avg', kind: 'color', rgb: [10, 20, 30] },
      ],
      invalid: ['k-bad'],
    });
    const value = await done;
    expect(value.invalid).toEqual(['k-bad']);
    expect(value.paints[1]).toEqual({ key: 'k-avg', kind: 'color', rgb: [10, 20, 30] });
    const voxel = value.paints[0]!;
    expect(voxel.kind).toBe('voxel');
    if (voxel.kind !== 'voxel') return;
    expect(voxel.key).toBe('k-blur');
    expect(voxel.grid).toEqual(GRID);
    expect(voxel.capacity).toBe(4);
    expect(voxel.keys).toBeInstanceOf(Float64Array);
    expect(voxel.colors).toBeInstanceOf(Uint32Array);
    expect([...voxel.keys]).toEqual([1.5, -1, 7, -1]);
    expect([...voxel.colors]).toEqual([0x112233, 0, 0xffffff, 0]);
  });
  it('UT-9605 b. 表の長さが capacity と合わない・base64 の長さが 8 / 4 の倍数でない・capacity が 2 のべきでない・空きの鍵が無い応えは invalid', async () => {
    const empty = (n: number): string => b64(new Float64Array(n).fill(-1));
    for (const [capacity, keys, colors] of [
      [4, empty(3), b64(new Uint32Array(4))],
      [4, empty(4), b64(new Uint32Array(2))],
      [1, Buffer.from([1, 2, 3]).toString('base64'), b64(new Uint32Array(1))],
      [3, empty(3), b64(new Uint32Array(3))],
      [0, '', ''],
      [-1, '', ''],
      [2, b64(new Float64Array([1, 2])), b64(new Uint32Array(2))],
    ] as const) {
      const w = world();
      const done = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
      w.host().clouds[0]!.resolve({ paints: [{ id: 'k', kind: 'voxel', grid: GRID, capacity, keys, colors }], invalid: [] });
      expect(await kindOf(done), String(capacity)).toBe('invalid');
    }
  });
  it('UT-9605 c. 区画が無ければホストを起こさずに空で応える', async () => {
    const w = world();
    expect(await w.backend.cloudPreview(1, [])).toEqual({ paints: [], invalid: [] });
    expect(w.hosts).toHaveLength(0);
  });
});

describe('UT-9606 新しい cloudPreview は前を取り消す(前の頼みは aborted)。書き出しの間は送らずに aborted。待つ間に bundle が替わる・閉じると aborted。ヘルパーの誤りは数え上げと同じ写し', () => {
  it('UT-9606', async () => {
    const w = world();
    const first = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
    const second = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
    const host = w.host();
    expect(host.clouds[0]!.cancelled).toBe(1);
    expect(await kindOf(first)).toBe('aborted');
    // 取り消した後に応えが解けても返さない(ここでは 2 つ目の応えで確かめる)。
    host.clouds[1]!.resolve({ paints: [], invalid: [] });
    expect(await second).toEqual({ paints: [], invalid: [] });
    w.state.busy = true;
    expect(await kindOf(w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]))).toBe('aborted');
    expect(host.clouds).toHaveLength(2);
    w.state.busy = false;
    // 待つ間に bundle が替わる。
    const third = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
    w.state.current = { ...w.bundle1, handle: 1 };
    host.clouds[2]!.resolve({ paints: [], invalid: [] });
    expect(await kindOf(third)).toBe('aborted');
    // bundleClosed は待っている頼みを取り消す。
    w.state.current = w.bundle1;
    const fourth = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
    void w.backend.bundleClosed();
    expect(await kindOf(fourth)).toBe('aborted');
    // ヘルパーの誤り: 使えない → unsupported、ほか → invalid。
    for (const [code, kind] of [
      ['MASK_SERVICE_UNAVAILABLE', 'unsupported'],
      ['VOXEL_LIMIT', 'invalid'],
    ] as const) {
      const p = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
      w.host().clouds.at(-1)!.reject({ code } as MaskHostError);
      expect(await kindOf(p), code).toBe(kind);
    }
  });
});

describe('UT-9607 registerMaskServiceIpc は mask:cloud-preview を足して 7 本を登録し、handle の形だけを見て区画の列をそのまま渡す', () => {
  it('UT-9607', async () => {
    const { ipcMain, routes } = fakeIpcMain();
    const mainFrame = { url: 'app://site-vantage/index.html' };
    const contents = { mainFrame } as unknown as WebContents;
    const answer = { paints: [], invalid: [] };
    const handlers = { count: vi.fn(), countCancel: vi.fn(), retry: vi.fn(), preview: vi.fn(), previewClear: vi.fn(), overlay: vi.fn(), cloudPreview: vi.fn(async () => answer) };
    registerMaskServiceIpc(ipcMain, () => contents, handlers);
    expect(routes.has(CHANNELS.maskCloudPreview)).toBe(true);
    expect(routes.size).toBe(7);
    const call = (channel: string, ...args: unknown[]) => routes.get(channel)!({ sender: contents, senderFrame: mainFrame } as never, ...args);
    expect(await call(CHANNELS.maskCloudPreview, 'x', [])).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(handlers.cloudPreview).not.toHaveBeenCalled();
    const volumes = [{ key: 'k', volume: BLUR }];
    expect(await call(CHANNELS.maskCloudPreview, 3, volumes)).toEqual({ ok: true, value: answer });
    expect(handlers.cloudPreview).toHaveBeenCalledWith(3, volumes);
  });
});

describe('UT-9622 空の列の cloudPreview は走っている点群のプレビューの頼みを取り消し(前は aborted)、ホストを作らず起こさずに空で応える', () => {
  it('UT-9622', async () => {
    const w = world();
    const running = w.backend.cloudPreview(1, [{ key: 'k', volume: BLUR }]);
    expect(w.hosts).toHaveLength(1);
    expect(await w.backend.cloudPreview(1, [])).toEqual({ paints: [], invalid: [] });
    expect(w.host().clouds[0]!.cancelled).toBe(1);
    expect(await kindOf(running)).toBe('aborted');
    expect(w.hosts).toHaveLength(1);
    expect(w.host().clouds).toHaveLength(1);
    // ホストの無い間の空の列はホストを作らない。
    const fresh = world();
    expect(await fresh.backend.cloudPreview(1, [])).toEqual({ paints: [], invalid: [] });
    expect(fresh.hosts).toHaveLength(0);
  });
});

describe('UT-10007 守り: 2 のべきの確かめは 2^31 を越えても正しく、型付きの配列は base64 の長さを確かめてから作る', () => {
  it('UT-10007 a. isPowerOfTwo', () => {
    for (const n of [1, 2, 4, 1024, 2 ** 31, 2 ** 32, 2 ** 40, 2 ** 52]) expect(isPowerOfTwo(n), String(n)).toBe(true);
    for (const n of [0, -1, -2, 3, 6, 2 ** 31 + 2 ** 30, 3 * 2 ** 31, 2 ** 32 + 2 ** 31, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, 2 ** 53]) expect(isPowerOfTwo(n), String(n)).toBe(false);
  });
  it('UT-10007 b. typedFromBase64 は長さが合わなければ作らずに invalid', () => {
    const make = vi.fn((n: number) => new Float64Array(n));
    expect(() => typedFromBase64(b64(new Float64Array(2)), 2 ** 40, make, 8)).toThrow(expect.objectContaining({ kind: 'invalid' }));
    expect(make).not.toHaveBeenCalled();
    const out = typedFromBase64(b64(new Float64Array([1, 2])), 2, make, 8);
    expect([...out]).toEqual([1, 2]);
    expect(make).toHaveBeenCalledTimes(1);
  });
});

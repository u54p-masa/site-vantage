// FloorMapService(詳細設計 §21.4.7。単体試験仕様 test-unit/pano-map.yml)。橋と画像の読みを偽物にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { FloorMapList, TiledMapInfo, TiledMapRequest, TiledMapTiles, ViewPano, ViewerBridge } from '../../../src/shared/viewer-api.ts';
import { FloorMapService } from '../../../src/renderer/services/floor-map.service.ts';

const PNG = (n: number): Uint8Array => Uint8Array.from([0x89, n]);
const floor = (f: number, top: number | null, name: string): FloorView => ({ name, building: null, floor: f, top, id: null, region: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 20; j++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  }
};

function harness(
  list: () => Promise<Result<FloorMapList>> = async () => ok({ maps: [{ datasetId: 1, png: PNG(1), resolution: 0.05, origin: [0, 0, 0] }], skipped: [] }),
  floors: FloorView[] | null = [floor(0, 3, '1F'), floor(3, 6, '2F')],
  panos: ViewPano[] = [],
  tiles: (r: TiledMapRequest) => Promise<Result<TiledMapTiles>> = async (r) => ok({ tiles: r.nodes.filter((k) => k < 3).map((node) => ({ node, png: PNG([1, 2, 0][node]!) })) }),
  tiledList: () => Promise<Result<readonly TiledMapInfo[]>> = async () => ok([]),
  now: () => number = () => 0,
) {
  const handle = signal<number | null>(null);
  const bridge: Pick<ViewerBridge, 'viewerFloorMaps' | 'viewerTiledMaps' | 'viewerTiledMap'> = { viewerFloorMaps: vi.fn(list), viewerTiledMaps: vi.fn(tiledList), viewerTiledMap: vi.fn(tiles) };
  const closed: number[] = [];
  const decode = vi.fn(async (png: Uint8Array) => (png[1] === 0 ? null : { image: { close: () => closed.push(png[1]!) } as unknown as ImageBitmap, width: 10, height: 20 }));
  const saved: boolean[] = [];
  const tileClosed: number[] = [];
  const decodeTile = vi.fn(async (png: Uint8Array) => (png[1] === 0 ? null : ({ tag: png[1], close: () => tileClosed.push(png[1]!) } as unknown as ImageBitmap)));
  const service = new FloorMapService({ bridge, site: { handle: () => handle() }, floors: () => floors, panos: () => panos, decode, decodeTile, saveOpen: (open) => saved.push(open), now });
  return { service, bridge, decode, closed, saved, decodeTile, tileClosed };
}

describe('UT-2965 開いているときにサイトが替わると地図を読み、描ける画像と置き方を持つ', () => {
  it('読む・持つ・理由', async () => {
    const h = harness();
    h.service.handleChanged(5);
    expect(h.service.state()).toBe('loading');
    await flush();
    expect(h.service.state()).toBe('ready');
    expect(h.service.maps().map((m) => [m.datasetId, m.width, m.height, m.resolution])).toEqual([[1, 10, 20, 0.05]]);
    expect(h.service.reason()).toBeNull();
    expect(h.bridge.viewerFloorMaps).toHaveBeenCalledWith(5);
  });
});

describe('UT-2966 置ける地図が無ければ noMap、全部が notPinned なら notPinned、読めなければ failed', () => {
  it('3 つの理由と、画像を読めない地図を外す', async () => {
    const a = harness(async () => ok({ maps: [], skipped: [{ datasetId: 1, reason: 'noGridmap' }] }));
    a.service.handleChanged(5);
    await flush();
    expect(a.service.reason()).toBe('noMap');
    const b = harness(async () => ok({ maps: [], skipped: [{ datasetId: 1, reason: 'notPinned' }, { datasetId: 2, reason: 'notPinned' }] }));
    b.service.handleChanged(5);
    await flush();
    expect(b.service.reason()).toBe('notPinned');
    const c = harness(async () => err('network'));
    c.service.handleChanged(5);
    await flush();
    expect(c.service.reason()).toBe('failed');
    const d = harness(async () => ok({ maps: [{ datasetId: 1, png: PNG(0), resolution: 1, origin: [0, 0, 0] }], skipped: [] }));
    d.service.handleChanged(5);
    await flush();
    expect(d.service.maps()).toEqual([]);
    expect(d.service.reason()).toBe('noMap');
  });
});

describe('UT-2967 自動は視点の高さの階、手で選ぶと自動へ戻すまで保ち、サイトが替わると自動へ戻す', () => {
  it('自動・手・戻す・階の無いサイト', async () => {
    const h = harness();
    h.service.handleChanged(5);
    expect(h.service.shownFloor()).toBe(0);
    h.service.camera.set({ position: [0, 0, 4.5], yaw: 0, pitch: 0, fov: 60 });
    expect(h.service.shownFloor()).toBe(1);
    h.service.choice.set(0);
    h.service.camera.set({ position: [0, 0, 5], yaw: 0, pitch: 0, fov: 60 });
    expect(h.service.shownFloor()).toBe(0);
    h.service.choice.set('auto');
    expect(h.service.shownFloor()).toBe(1);
    h.service.choice.set(1);
    h.service.handleChanged(6);
    expect(h.service.choice()).toBe('auto');
    expect(harness(undefined, null).service.shownFloor()).toBeNull();
  });
});

describe('UT-2968 閉じている間は読まず、開いたときに読み、サイトが替わると前の画像を閉じる', () => {
  it('閉じて替える → 開く → 替える', async () => {
    const h = harness();
    h.service.setOpen(false);
    h.service.handleChanged(5);
    await flush();
    expect(h.bridge.viewerFloorMaps).not.toHaveBeenCalled();
    h.service.setOpen(true);
    await flush();
    expect(h.bridge.viewerFloorMaps).toHaveBeenCalledTimes(1);
    h.service.setOpen(false);
    h.service.setOpen(true);
    await flush();
    expect(h.bridge.viewerFloorMaps).toHaveBeenCalledTimes(1);
    h.service.handleChanged(null);
    expect(h.closed).toEqual([1]);
    expect(h.service.maps()).toEqual([]);
    expect(h.service.state()).toBe('idle');
  });
});

describe('UT-W1604 読みの途中でサイトが替わると古い結果を捨て、視点は同じ値なら置き直さない', () => {
  it('遅れた結果・視点の同値', async () => {
    let resolve!: (r: Result<FloorMapList>) => void;
    const h = harness(() => new Promise((r) => (resolve = r)));
    h.service.handleChanged(5);
    const first = resolve;
    h.service.handleChanged(6);
    first(ok({ maps: [{ datasetId: 9, png: PNG(9), resolution: 1, origin: [0, 0, 0] }], skipped: [] }));
    await flush();
    expect(h.service.maps()).toEqual([]);
    expect(h.decode).not.toHaveBeenCalled();
    const cam = { position: [1, 2, 3] as const, yaw: 1, pitch: 2, fov: 3 };
    h.service.camera.set(cam);
    const before = h.service.camera();
    h.service.camera.set({ ...cam, position: [1, 2, 3] });
    expect(h.service.camera()).toBe(before);
    h.service.camera.set(null);
    expect(h.service.camera()).toBeNull();
  });
});

describe('UT-2969 自動の階は、視点の高さの階にパノラマが無ければ(見下ろす視点など)水平に最も近いパノラマの階', () => {
  it('階の外の視点・パノラマの無い階の中の視点・パノラマの在る階の中の視点・視点無し', () => {
    const pano = (imageId: number, x: number, z: number): ViewPano => ({ imageId, datasetId: 1, position: [x, 0, z], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null });
    const h = harness(undefined, [floor(0, 3, '1F'), floor(3, 6, '2F'), floor(6, 9, '3F')], [pano(1, 0, 1.5), pano(2, 50, 4.5)]);
    h.service.camera.set({ position: [49, 0, 30], yaw: 0, pitch: -60, fov: 60 });
    expect(h.service.shownFloor()).toBe(1);
    h.service.camera.set({ position: [1, 0, 7], yaw: 0, pitch: 0, fov: 60 });
    expect(h.service.shownFloor()).toBe(0);
    h.service.camera.set({ position: [1, 0, 4], yaw: 0, pitch: 0, fov: 60 });
    expect(h.service.shownFloor()).toBe(1);
    h.service.camera.set(null);
    expect(h.service.shownFloor()).toBe(0);
  });
});

const tiledInfo = (id: number) => ({ id, floorId: String(3000 + id), center: [0, 0, 0] as const, yaw: 0, sizeM: 8, tilePx: 256, depth: 1, quadtree: '3' });

const floorId = (f: number, top: number, name: string, id: string): FloorView => ({ ...floor(f, top, name), id });
const GRID = async (): Promise<Result<FloorMapList>> => ok({ maps: [{ datasetId: 1, png: PNG(1), resolution: 0.05, origin: [0, 0, 0] }], skipped: [] });

describe('UT-4707 FloorMapService はカラーの地図の一覧をグリッドマップを待たずに置き、グリッドマップの復号は要るときだけ行う', () => {
  it('a 一覧はグリッドマップより先に置く・b どの階にもカラーの地図があれば復号しない', async () => {
    let resolveGrid!: (r: Result<FloorMapList>) => void;
    const h = harness(() => new Promise((r) => (resolveGrid = r)), [floorId(0, 3, '1F', '3001'), floorId(3, 6, '2F', '3002')], [], undefined, async () => ok([tiledInfo(1), tiledInfo(2)]));
    h.service.handleChanged(5);
    await flush();
    expect(h.bridge.viewerTiledMaps).toHaveBeenCalledWith(5);
    expect(h.bridge.viewerFloorMaps).toHaveBeenCalledWith(5);
    expect(h.service.tiled().map((t) => t.info.id)).toEqual([1, 2]);
    expect(h.service.state()).toBe('loading');
    resolveGrid(await GRID());
    await flush();
    expect(h.service.state()).toBe('ready');
    expect(h.decode).not.toHaveBeenCalled();
    expect(h.service.maps()).toEqual([]);
    expect(h.service.reason()).toBeNull();
  });
  it('c カラーの地図の無い階がある・一覧が空・一覧が失敗なら復号する。d グリッドマップが失敗してもカラーの地図があれば ready', async () => {
    const partial = harness(GRID, [floorId(0, 3, '1F', '3001'), floorId(3, 6, '2F', '9999')], [], undefined, async () => ok([tiledInfo(1)]));
    partial.service.handleChanged(5);
    await flush();
    expect(partial.decode).toHaveBeenCalledTimes(1);
    expect(partial.service.maps()).toHaveLength(1);
    const empty = harness(GRID, [floorId(0, 3, '1F', '3001')]);
    empty.service.handleChanged(5);
    await flush();
    expect(empty.service.maps()).toHaveLength(1);
    const failed = harness(GRID, [floorId(0, 3, '1F', '3001')], [], undefined, async () => err('network'));
    failed.service.handleChanged(5);
    await flush();
    expect(failed.service.maps()).toHaveLength(1);
    const noGrid = harness(async () => err('network'), [floorId(0, 3, '1F', '3001')], [], undefined, async () => ok([tiledInfo(1)]));
    noGrid.service.handleChanged(5);
    await flush();
    expect(noGrid.service.state()).toBe('ready');
    expect(noGrid.service.reason()).toBeNull();
  });
  it('e タイルが読めない階が出たらその時点で復号する', async () => {
    const h = harness(GRID, [floorId(0, 3, '1F', '3001')], [], async () => err('skipped', { reason: 'panoCorrupt' }), async () => ok([tiledInfo(1)]));
    h.service.handleChanged(5);
    await flush();
    expect(h.decode).not.toHaveBeenCalled();
    h.service.tilesOf(1);
    await flush();
    expect(h.service.tilesFailed(1)).toBe(true);
    expect(h.decode).toHaveBeenCalledTimes(1);
    expect(h.service.maps()).toHaveLength(1);
  });
  it('f グリッドマップが届く前にタイルが読めないと分かっても、届いたときに復号する', async () => {
    let resolveGrid!: (r: Result<FloorMapList>) => void;
    const h = harness(() => new Promise((r) => (resolveGrid = r)), [floorId(0, 3, '1F', '3001')], [], async () => err('notFound'), async () => ok([tiledInfo(1)]));
    h.service.handleChanged(5);
    await flush();
    h.service.tilesOf(1);
    await flush();
    expect(h.service.tilesFailed(1)).toBe(true);
    expect(h.decode).not.toHaveBeenCalled();
    resolveGrid(await GRID());
    await flush();
    expect(h.decode).toHaveBeenCalledTimes(1);
    expect(h.service.maps()).toHaveLength(1);
    expect(h.service.state()).toBe('ready');
  });
});

describe('UT-4708 tilesOf は初めての階で根を求め、同じフレームの要るノードを 1 回の要求にまとめ、届いたら復号し、届かなかったノードは 2 秒後に求め直す', () => {
  it('a 根と見えているノードを 1 回で・b 求めた・届いたノードは求めない・c 復号できないタイル・d 2 階まで', async () => {
    const h = harness(GRID, [floorId(0, 3, '1F', '3001')], [], undefined, async () => ok([tiledInfo(1), tiledInfo(2), tiledInfo(3)]));
    h.service.handleChanged(5);
    await flush();
    const a = h.service.tilesOf(1)!;
    expect(a.image(2)).toBeNull();
    expect(a.image(1)).toBeNull();
    expect(a.image(2)).toBeNull();
    expect(h.bridge.viewerTiledMap).not.toHaveBeenCalled();
    await flush();
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(1);
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledWith({ handle: 5, mapId: 1, nodes: [0, 2, 1] });
    expect((a.image(0) as unknown as { tag: number }).tag).toBe(1);
    expect(a.has(1)).toBe(true);
    expect(a.image(2)).toBeNull();
    expect(a.has(2)).toBe(false);
    await flush();
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(1);
    expect(h.decodeTile).toHaveBeenCalledTimes(3);
    h.service.tilesOf(2);
    h.service.tilesOf(3);
    await flush();
    expect(h.tileClosed.sort()).toEqual([1, 2]);
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(3);
  });
  it('e 64 を超える分は次の要求・f 届かなかったノードは 2 秒経つまで求めず、経つと描き直しの合図', async () => {
    vi.useFakeTimers();
    try {
      let t = 0;
      const h = harness(GRID, [floorId(0, 3, '1F', '3001')], [], async (r) => ok({ tiles: r.nodes.filter((k) => k === 0).map((node) => ({ node, png: PNG(1) })) }), async () => ok([tiledInfo(1)]), () => t);
      h.service.handleChanged(5);
      await vi.advanceTimersByTimeAsync(10);
      const a = h.service.tilesOf(1)!;
      for (let k = 1; k <= 70; k++) a.image(k);
      await vi.advanceTimersByTimeAsync(10);
      const calls = vi.mocked(h.bridge.viewerTiledMap).mock.calls.map(([r]) => r.nodes.length);
      expect(calls).toEqual([64, 7]);
      a.image(5);
      await vi.advanceTimersByTimeAsync(10);
      expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(2);
      const v = h.service.tilesVersion();
      t = 2_000;
      await vi.advanceTimersByTimeAsync(2_000);
      expect(h.service.tilesVersion()).toBeGreaterThan(v);
      a.image(5);
      await vi.advanceTimersByTimeAsync(10);
      expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(3);
      expect(vi.mocked(h.bridge.viewerTiledMap).mock.calls[2]![0].nodes).toEqual([5]);
    } finally {
      vi.useRealTimers();
    }
  });
  it('g 開閉を設定へ保存する', () => {
    const h = harness();
    h.service.setOpen(false);
    h.service.setOpen(false);
    expect(h.saved).toEqual([false]);
    expect(h.service.open()).toBe(false);
  });
});

describe('UT-7812 FloorMapService の回転は丸めて持ち、save の真の時だけ設定へ残し、設定からの当て直しは残さず、サイトを替えても保つ。北が分からなければ北を上は 0', () => {
  it('置く・残す・当てる・保つ', () => {
    const savedRotation: number[] = [];
    const handle = signal<number | null>(null);
    const bridge: Pick<ViewerBridge, 'viewerFloorMaps' | 'viewerTiledMaps' | 'viewerTiledMap'> = { viewerFloorMaps: vi.fn(async () => ok({ maps: [], skipped: [] })), viewerTiledMaps: vi.fn(async () => ok([])), viewerTiledMap: vi.fn(async () => ok({ tiles: [] })) };
    const service = new FloorMapService({ bridge, site: { handle: () => handle() }, floors: () => [], panos: () => [], decode: async () => null, decodeTile: async () => null, saveOpen: () => undefined, saveRotation: (r) => savedRotation.push(r) });
    expect(service.rotation()).toBe(0);
    expect(service.north()).toBeNull();
    expect(service.northUp()).toBe(0);
    service.setRotation(12.34, false);
    expect(service.rotation()).toBe(12.3);
    expect(savedRotation).toEqual([]);
    service.setRotation(370, true);
    expect(service.rotation()).toBe(10);
    expect(savedRotation).toEqual([10]);
    service.syncRotation(-190);
    expect(service.rotation()).toBe(170);
    expect(savedRotation).toEqual([10]);
    service.handleChanged(5);
    expect(service.rotation()).toBe(170);
    service.north.set(60);
    expect(service.northUp()).toBe(30);
  });
  it('saveRotation が無くても置ける', () => {
    const h = harness();
    h.service.setRotation(45, true);
    expect(h.service.rotation()).toBe(45);
  });
});

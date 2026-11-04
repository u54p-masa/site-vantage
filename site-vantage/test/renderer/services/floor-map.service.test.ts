// FloorMapService(詳細設計 §21.4.7。単体試験仕様 test-unit/pano-map.yml)。橋と画像の読みを偽物にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { FloorMapList, TiledMapRequest, TiledMapTiles, ViewPano, ViewerBridge } from '../../../src/shared/viewer-api.ts';
import { FloorMapService } from '../../../src/renderer/services/floor-map.service.ts';

const PNG = (n: number): Uint8Array => Uint8Array.from([0x89, n]);
const floor = (f: number, top: number | null, name: string): FloorView => ({ name, building: null, floor: f, top, id: null, region: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function harness(
  list: () => Promise<Result<FloorMapList>> = async () => ok({ maps: [{ datasetId: 1, png: PNG(1), resolution: 0.05, origin: [0, 0, 0] }], skipped: [], tiled: [] }),
  floors: FloorView[] | null = [floor(0, 3, '1F'), floor(3, 6, '2F')],
  panos: ViewPano[] = [],
  tiles: (r: TiledMapRequest) => Promise<Result<TiledMapTiles>> = async () => ok({ tiles: [PNG(1), PNG(2), PNG(0)] }),
) {
  const handle = signal<number | null>(null);
  const bridge: Pick<ViewerBridge, 'viewerFloorMaps' | 'viewerTiledMap'> = { viewerFloorMaps: vi.fn(list), viewerTiledMap: vi.fn(tiles) };
  const closed: number[] = [];
  const decode = vi.fn(async (png: Uint8Array) => (png[1] === 0 ? null : { image: { close: () => closed.push(png[1]!) } as unknown as ImageBitmap, width: 10, height: 20 }));
  const saved: boolean[] = [];
  const tileClosed: number[] = [];
  const decodeTile = vi.fn(async (png: Uint8Array) => (png[1] === 0 ? null : ({ tag: png[1], close: () => tileClosed.push(png[1]!) } as unknown as ImageBitmap)));
  const service = new FloorMapService({ bridge, site: { handle: () => handle() }, floors: () => floors, panos: () => panos, decode, decodeTile, saveOpen: (open) => saved.push(open) });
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
    const a = harness(async () => ok({ maps: [], skipped: [{ datasetId: 1, reason: 'noGridmap' }], tiled: [] }));
    a.service.handleChanged(5);
    await flush();
    expect(a.service.reason()).toBe('noMap');
    const b = harness(async () => ok({ maps: [], skipped: [{ datasetId: 1, reason: 'notPinned' }, { datasetId: 2, reason: 'notPinned' }], tiled: [] }));
    b.service.handleChanged(5);
    await flush();
    expect(b.service.reason()).toBe('notPinned');
    const c = harness(async () => err('network'));
    c.service.handleChanged(5);
    await flush();
    expect(c.service.reason()).toBe('failed');
    const d = harness(async () => ok({ maps: [{ datasetId: 1, png: PNG(0), resolution: 1, origin: [0, 0, 0] }], skipped: [], tiled: [] }));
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
    first(ok({ maps: [{ datasetId: 9, png: PNG(9), resolution: 1, origin: [0, 0, 0] }], skipped: [], tiled: [] }));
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

describe('UT-2994 FloorMapService はカラーの地図の諸元を持ち、出している階の地図のタイルだけを読んで 2 階まで持ち、開閉を設定へ保存する', () => {
  it('a 諸元・b 読み始めて届く・c 2 階まで・d 復号できないタイル・e 開閉', async () => {
    const h = harness(async () => ok({ maps: [], skipped: [], tiled: [tiledInfo(1), tiledInfo(2), tiledInfo(3)] }));
    h.service.handleChanged(5);
    await flush();
    expect(h.service.tiled().map((t) => [t.info.id, t.nodes.length])).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(h.service.reason()).toBeNull();
    expect(h.service.tilesOf(1)).toBeNull();
    expect(h.service.tilesOf(1)).toBeNull();
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(1);
    const v0 = h.service.tilesVersion();
    await flush();
    expect(h.service.tilesVersion()).toBeGreaterThan(v0);
    const a = h.service.tilesOf(1)!;
    expect(a.image(0)).toBeNull();
    expect(a.image(2)).toBeNull();
    await flush();
    expect((a.image(0) as unknown as { tag: number }).tag).toBe(1);
    expect(a.has(0)).toBe(true);
    expect(a.image(2)).toBeNull();
    expect(a.has(2)).toBe(false);
    h.service.tilesOf(2);
    h.service.tilesOf(3);
    await flush();
    expect(h.tileClosed).toEqual([1]);
    expect(h.bridge.viewerTiledMap).toHaveBeenCalledTimes(3);
    h.service.setOpen(false);
    h.service.setOpen(false);
    expect(h.saved).toEqual([false]);
    expect(h.service.open()).toBe(false);
  });
});

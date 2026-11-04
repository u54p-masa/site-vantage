// FloorMapService(詳細設計 §21.4.7。単体試験仕様 test-unit/pano-map.yml)。橋と画像の読みを偽物にする。
import { signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { FloorMapList, ViewPano, ViewerBridge } from '../../../src/shared/viewer-api.ts';
import { FloorMapService } from '../../../src/renderer/services/floor-map.service.ts';

const PNG = (n: number): Uint8Array => Uint8Array.from([0x89, n]);
const floor = (f: number, top: number | null, name: string): FloorView => ({ name, building: null, floor: f, top, id: null, region: null });
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function harness(list: () => Promise<Result<FloorMapList>> = async () => ok({ maps: [{ datasetId: 1, png: PNG(1), resolution: 0.05, origin: [0, 0, 0] }], skipped: [] }), floors: FloorView[] | null = [floor(0, 3, '1F'), floor(3, 6, '2F')], panos: ViewPano[] = []) {
  const handle = signal<number | null>(null);
  const bridge: Pick<ViewerBridge, 'viewerFloorMaps'> = { viewerFloorMaps: vi.fn(list) };
  const closed: number[] = [];
  const decode = vi.fn(async (png: Uint8Array) => (png[1] === 0 ? null : { image: { close: () => closed.push(png[1]!) } as unknown as ImageBitmap, width: 10, height: 20 }));
  const service = new FloorMapService({ bridge, site: { handle: () => handle() }, floors: () => floors, panos: () => panos, decode });
  return { service, bridge, decode, closed };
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
    const pano = (imageId: number, x: number, z: number): ViewPano => ({ imageId, datasetId: 1, position: [x, 0, z], quaternion: [1, 0, 0, 0], hidden: false });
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

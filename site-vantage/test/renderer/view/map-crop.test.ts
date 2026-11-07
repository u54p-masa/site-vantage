// map-crop.ts(詳細設計 §10.12、機能設計 §9.11)。期待値は手計算の値で持つ。
// 共通の写し: 中心 (0, 0)・1 px = 0.1 m・画面 400 × 300 px(北が上。x_px = 200 + x / 0.1、y_px = 150 − y / 0.1)。
import { describe, expect, it } from 'vitest';
import type { CropBox } from '../../../src/shared/crop.ts';
import {
  MAP_CROP_DOT_PX,
  MAP_CROP_FILL_OPACITY,
  MAP_CROP_HIT_PX,
  MAP_CROP_LINE_PX,
  MAP_CROP_ROTATE_COLOR,
  MAP_CROP_ROTATE_HIT_PX,
  MAP_CROP_ROTATE_OFFSET_PX,
  MAP_CROP_ROTATE_PX,
  dragMapCrop,
  layoutMapCrop,
  mapCropHandleId,
  pickMapCrop,
  type MapCropHandle,
  type MapCropLayout,
} from '../../../src/renderer/view/map-crop.ts';
import { applyAffine, screenToSite, siteToScreenAffine } from '../../../src/renderer/view/floor-map-geom.ts';

const RAD = Math.PI / 180;
const screen =
  (m = 0.1) =>
  (x: number, y: number): readonly [number, number] => [200 + x / m, 150 - y / m];
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!), `${i}: ${v} vs ${b[i]}`).toBeLessThanOrEqual(eps));
};
const at = (l: MapCropLayout, id: string): [number, number] => {
  const h = l.handles.find((p) => p.id === id);
  if (h === undefined) throw new Error(id);
  return [h.x, h.y];
};
const idOf = (h: MapCropHandle | null): string | null => (h === null ? null : mapCropHandleId(h));
const expectBox = (b: CropBox | null, center: readonly number[], size: readonly number[], yaw: number, eps = 1e-9): void => {
  expect(b).not.toBeNull();
  close(b!.center, center, eps);
  close(b!.size, size, eps);
  expect(Math.abs(b!.yaw - yaw)).toBeLessThanOrEqual(eps);
};

const BOX: CropBox = { center: [1, 2, 5], size: [10, 6, 3], yaw: 0 };

describe('UT-860 layoutMapCrop は 4 隅・4 辺の中点を画面へ写し、回転の取っ手を +y の辺の中点の外 30 px に置く', () => {
  it('yaw 0', () => {
    const l = layoutMapCrop(BOX, screen());
    close(l.corners.flat(), [160, 160, 260, 160, 260, 100, 160, 100]);
    expect(l.handles.map((h) => h.id)).toEqual(['edge:x+', 'edge:x-', 'edge:y+', 'edge:y-', 'corner:++', 'corner:+-', 'corner:-+', 'corner:--', 'rotate']);
    close(at(l, 'edge:x+'), [260, 130]);
    close(at(l, 'edge:x-'), [160, 130]);
    close(at(l, 'edge:y+'), [210, 100]);
    close(at(l, 'edge:y-'), [210, 160]);
    close(at(l, 'corner:+-'), [260, 160]);
    close(at(l, 'corner:++'), [260, 100]);
    close(at(l, 'corner:-+'), [160, 100]);
    close(at(l, 'corner:--'), [160, 160]);
    close(at(l, 'rotate'), [210, 70]);
    close(l.rotateBase, [210, 100]);
  });
});

describe('UT-861 回した箱では回転の取っ手が +y の辺と一緒に回り、取っ手の離れは地図の拡大率に依らず 30 px', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 2, 1], yaw: 90 * RAD };
  it('a. yaw 90°', () => {
    const l = layoutMapCrop(b, screen());
    close(at(l, 'edge:y+'), [190, 150]);
    close(at(l, 'rotate'), [160, 150]);
  });
  it('b. 1 px = 0.01 m', () => {
    const l = layoutMapCrop(b, screen(0.01));
    close(at(l, 'edge:y+'), [100, 150]);
    close(at(l, 'rotate'), [100 - MAP_CROP_ROTATE_OFFSET_PX, 150]);
  });
  it('c. yaw 180°', () => {
    const l = layoutMapCrop({ ...b, yaw: Math.PI }, screen());
    close(at(l, 'edge:y+'), [200, 160]);
    close(at(l, 'rotate'), [200, 190]);
  });
});

describe('UT-862 当たりは回転 → 隅 → 辺の中点の順で、どれでもなければ箱の内側か外(null)', () => {
  const l = layoutMapCrop(BOX, screen());
  it('a〜g', () => {
    expect(idOf(pickMapCrop(l, 210 + 11, 70))).toBe('rotate');
    expect(idOf(pickMapCrop(l, 260 - 8, 100))).toBe('corner:++');
    expect(idOf(pickMapCrop(l, 260, 130))).toBe('edge:x+');
    // d. 辺 0.2 m(2 px)の箱は隅と辺の中点がどれも 9 px の内。隅を取る。
    const tiny = layoutMapCrop({ center: [0, -10, 0], size: [0.2, 0.2, 1], yaw: 0 }, screen());
    expect(pickMapCrop(tiny, 201, 251)?.kind).toBe('corner');
    expect(idOf(pickMapCrop(l, 210, 130))).toBe('inside');
    expect(pickMapCrop(l, 10, 10)).toBeNull();
    expect(pickMapCrop(l, 210, 70 - 13)).toBeNull();
  });
  it('h. 回転と隅の当たりが重なれば回転', () => {
    // 辺 0.2 m を 1 px = 0.01 m で写す: 隅 ++ (210, 140)、回転 (200, 110)。(207, 119) は回転から約 11.4 px、隅から約 21.2 px。
    const both = layoutMapCrop({ center: [0, 0, 0], size: [0.2, 0.2, 1], yaw: 0 }, (x, y) => [200 + x * 100, 150 - y * 100]);
    expect(idOf(pickMapCrop(both, 207, 119))).toBe('rotate');
  });
});

describe('UT-863 隅のドラッグは向かいの隅を固定して 2 辺を変え、裏返る分は下限 0.1 m で止め、高さと角は変えない', () => {
  const B: CropBox = { center: [0, 0, 5], size: [10, 10, 3], yaw: 0 };
  const C: MapCropHandle = { kind: 'corner', sx: 1, sy: 1 };
  it('a. 引き伸ばす b. 向かいの隅の先', () => {
    expectBox(dragMapCrop(B, C, [5, 5], [4, 7]), [-0.5, 1, 5], [9, 12, 3], 0);
    expectBox(dragMapCrop(B, C, [5, 5], [-20, -20]), [-4.95, -4.95, 5], [0.1, 0.1, 3], 0);
  });
  it('c. 90° 回した箱', () => {
    const R = { ...B, yaw: 90 * RAD };
    expectBox(dragMapCrop(R, C, [-5, 5], [-6, 8]), [-0.5, 1.5, 5], [13, 11, 3], 90 * RAD);
  });
});

describe('UT-864 辺の中点のドラッグは向かいの辺を固定して、動きの辺に垂直な成分だけでその辺を動かす', () => {
  const B: CropBox = { center: [0, 0, 5], size: [10, 10, 3], yaw: 0 };
  it('a〜c', () => {
    expectBox(dragMapCrop(B, { kind: 'edge', axis: 0, sign: 1 }, [5, 0], [7, 3]), [1, 0, 5], [12, 10, 3], 0);
    expectBox(dragMapCrop(B, { kind: 'edge', axis: 1, sign: -1 }, [0, -5], [1, -8]), [0, -1.5, 5], [10, 13, 3], 0);
    expectBox(dragMapCrop(B, { kind: 'edge', axis: 0, sign: 1 }, [5, 0], [-30, 0]), [-4.95, 0, 5], [0.1, 10, 3], 0);
  });
  it('d. 90° 回した箱', () => {
    expectBox(dragMapCrop({ ...B, yaw: 90 * RAD }, { kind: 'edge', axis: 0, sign: 1 }, [0, 5], [2, 6]), [0, 0.5, 5], [11, 10, 3], 90 * RAD);
  });
});

describe('UT-865 回転のドラッグは中心から見た方位の差を角に足して正規化し、中心のごく近くでは null', () => {
  const B: CropBox = { center: [10, 20, 5], size: [4, 2, 3], yaw: 0 };
  const R: MapCropHandle = { kind: 'rotate' };
  it('a〜c', () => {
    expectBox(dragMapCrop(B, R, [10, 25], [5, 20]), [10, 20, 5], [4, 2, 3], Math.PI / 2);
    expectBox(dragMapCrop({ ...B, yaw: 170 * RAD }, R, [10, 25], [5, 20]), [10, 20, 5], [4, 2, 3], -100 * RAD);
    expectBox(dragMapCrop(B, R, [10.5, 25], [10, 25]), [10, 20, 5], [4, 2, 3], Math.atan2(5, 0) - Math.atan2(5, 0.5));
  });
  it('d・e', () => {
    expect(dragMapCrop(B, R, [10, 25], [10.0005, 20])).toBeNull();
    expect(dragMapCrop(B, R, [10, 20], [10, 25])).toBeNull();
  });
});

describe('UT-866 内側のドラッグは中心の x・y だけを動かし、大きさ・高さ・角を変えない', () => {
  it('原点から遠い箱', () => {
    const B: CropBox = { center: [400000, -250000, 35], size: [10, 10, 3], yaw: 30 * RAD };
    const copy = structuredClone(B);
    expectBox(dragMapCrop(B, { kind: 'inside' }, [400001, -250001], [400004.5, -249997]), [400003.5, -249996, 35], [10, 10, 3], 30 * RAD, 1e-6);
    expect(B).toEqual(copy);
  });
});

describe('UT-W420 取っ手の識別の全形と、写した +y の向きが潰れたときの回転の取っ手の向き', () => {
  it('a. 識別', () => {
    const ids = [
      { kind: 'corner', sx: 1, sy: 1 },
      { kind: 'corner', sx: 1, sy: -1 },
      { kind: 'corner', sx: -1, sy: 1 },
      { kind: 'corner', sx: -1, sy: -1 },
      { kind: 'edge', axis: 0, sign: 1 },
      { kind: 'edge', axis: 0, sign: -1 },
      { kind: 'edge', axis: 1, sign: 1 },
      { kind: 'edge', axis: 1, sign: -1 },
      { kind: 'rotate' },
      { kind: 'inside' },
    ] satisfies MapCropHandle[];
    expect(ids.map(mapCropHandleId)).toEqual(['corner:++', 'corner:+-', 'corner:-+', 'corner:--', 'edge:x+', 'edge:x-', 'edge:y+', 'edge:y-', 'rotate', 'inside']);
  });
  it('b. どの点も同じ px へ写す', () => {
    const flat = (): readonly [number, number] => [50, 60];
    close(at(layoutMapCrop({ center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }, flat), 'rotate'), [50, 30], 1e-9);
    close(at(layoutMapCrop({ center: [0, 0, 0], size: [1, 1, 1], yaw: 90 * RAD }, flat), 'rotate'), [20, 60], 1e-9);
  });
});

describe('UT-W421 当たりの境界と内側の判定の境界', () => {
  const l = layoutMapCrop(BOX, screen());
  it('a. ちょうど 9 px と 9.001 px', () => {
    expect(idOf(pickMapCrop(l, 160 - MAP_CROP_HIT_PX, 130))).toBe('edge:x-');
    expect(pickMapCrop(l, 160 - 9.001, 130)).toBeNull();
  });
  it('b. 多角形の辺の上', () => {
    expect(idOf(pickMapCrop(l, 185, 160))).toBe('inside');
  });
  it('c. 同じ距離なら置いた順の先', () => {
    // 辺 (0.1, 3) の箱: edge:x+ (200.5, 150) と edge:x- (199.5, 150) は (200, 150) から同じ距離。置いた順は edge:x+ が先。
    const thin = layoutMapCrop({ center: [0, 0, 0], size: [0.1, 3, 1], yaw: 0 }, screen());
    expect(idOf(pickMapCrop(thin, 200, 150))).toBe('edge:x+');
  });
});

describe('map-crop の定数(詳細設計 §10.12.4)', () => {
  it('値', () => {
    expect([MAP_CROP_DOT_PX, MAP_CROP_HIT_PX, MAP_CROP_ROTATE_PX, MAP_CROP_ROTATE_HIT_PX, MAP_CROP_ROTATE_OFFSET_PX, MAP_CROP_LINE_PX]).toEqual([6, 9, 10, 12, 30, 2]);
    expect([MAP_CROP_ROTATE_COLOR, MAP_CROP_FILL_OPACITY]).toEqual(['#f2994a', 0.12]);
  });
});

// 2D フロアマップの回転(単体試験仕様 test-unit/floor-map-rotate.yml)。写しは同じ中心・1 px = 0.1 m・400 × 300 px を、画面の中心のまわりに反時計回り 90° 回したもの。
describe('UT-7810 地図を回すと箱の 4 隅と取っ手が一緒に回り、回転の取っ手は回した +y の辺の外 30 px、潰れた写しの代わりの向きも地図の回転を足す', () => {
  const view = { cx: 0, cy: 0, height: 30 };
  const t = siteToScreenAffine(view, 400, 300, 90);
  const rotated = (x: number, y: number): readonly [number, number] => applyAffine(t, x, y);
  it('置き方', () => {
    const l = layoutMapCrop(BOX, rotated, 90);
    // (−,−) の隅 (−4, −1) は u = −40・v = −10 を 90° 回して (10, −40) → (210, 190)。
    close([...l.corners[0]!], [210, 190]);
    close(at(l, 'edge:y+'), [150, 140]);
    close([...l.rotateBase], [150, 140]);
    // 箱の中心 (1, 2) は (180, 140)。+y の辺の中点はその −x 側なので取っ手は (120, 140)。
    close(at(l, 'rotate'), [120, 140]);
  });
  it('当たりとドラッグ: 回した地図の上でも取っ手を拾い、画面で反時計回りに 90° 回すと yaw が +90°', () => {
    const l = layoutMapCrop(BOX, rotated, 90);
    expect(idOf(pickMapCrop(l, 120, 140))).toBe('rotate');
    const from = screenToSite(view, 120, 140, 400, 300, 90);
    const to = screenToSite(view, 180, 200, 400, 300, 90);
    expectBox(dragMapCrop(BOX, { kind: 'rotate' }, from, to), [1, 2, 5], [10, 6, 3], 90 * RAD, 1e-9);
  });
  it('潰れた写しの代わりの向きは (−sin(yaw + 回転), −cos(yaw + 回転))', () => {
    const flat = (): readonly [number, number] => [5, 5];
    close(at(layoutMapCrop(BOX, flat, 90), 'rotate'), [5 - MAP_CROP_ROTATE_OFFSET_PX, 5]);
    close(at(layoutMapCrop(BOX, flat), 'rotate'), [5, 5 - MAP_CROP_ROTATE_OFFSET_PX]);
  });
});

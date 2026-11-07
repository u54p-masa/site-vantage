// 頂点の回転の取っ手とギズモの純関数(crop-box.ts。詳細設計 §10.14。単体試験仕様 test-unit/crop-gizmo.yml)。期待値は手計算の値で持つ。
import { describe, expect, it } from 'vitest';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import {
  CROP_HIDDEN_DASH_M,
  CROP_HIDDEN_GAP_M,
  ROTATE_HANDLE_COLOR,
  ROTATE_HANDLE_HIT_PX,
  ROTATE_HANDLE_OFFSET_PX,
  ROTATE_HANDLE_PX,
  VERTICAL_HANDLE_COLOR,
  VERTICAL_HANDLE_OFFSET_PX,
  cropCorners,
  cropHandleColor,
  isCornerHoverHandle,
  placeVerticalHandle,
  cropHandleId,
  dragCropBox,
  isCropGizmo,
  pickCropCandidates,
  pickCropHandle,
  placeRotateHandle,
  sameHandle,
  type CropBox,
  type CropHandle,
  type PlacedCropHandle,
  type Ray,
} from '../../../src/renderer/view/crop-box.ts';
import { MAP_CROP_ROTATE_COLOR, MAP_CROP_ROTATE_HIT_PX, MAP_CROP_ROTATE_OFFSET_PX, MAP_CROP_ROTATE_PX } from '../../../src/renderer/view/map-crop.ts';

const BOX: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
const view = (cam: CloudCamera) => ({ cam, width: 200, height: 200, near: 0.1 });

describe('UT-7400 回転の取っ手は画面で箱の中心から頂点へ向かう向きへ 30 px 離し、頂点と同じ奥行きに置く', () => {
  it('a. +x から −x を見る: 頂点 +++ の px (125, 87.5) から (25, −12.5) の向きへ 30 px', () => {
    const cam: CloudCamera = { position: [10, 0, 0], yaw: 180, pitch: 0, fov: 90 };
    const h = placeRotateHandle(BOX, 7, view(cam))!;
    expect(h.handle).toEqual({ kind: 'rotate', corner: 7 });
    expect(h.base![0]).toBeCloseTo(125, 9);
    expect(h.base![1]).toBeCloseTo(87.5, 9);
    const u = [25 / Math.hypot(25, 12.5), -12.5 / Math.hypot(25, 12.5)];
    expect(h.point!.px[0]).toBeCloseTo(125 + 30 * u[0]!, 9);
    expect(h.point!.px[1]).toBeCloseTo(87.5 + 30 * u[1]!, 9);
    expect(h.point!.depth).toBeCloseTo(8, 9);
    // 奥行き 8 m の 1 px は 0.08 m。右の軸は +y、上の軸は +z。
    expect(h.point!.site[0]).toBeCloseTo(2, 9);
    expect(h.point!.site[1]).toBeCloseTo(2 + 30 * u[0]! * 0.08, 9);
    expect(h.point!.site[2]).toBeCloseTo(1 - 30 * u[1]! * 0.08, 9);
  });
  it('b. 箱の中心が近平面より手前なら画面の上向き。頂点が近平面より手前なら出さない', () => {
    const cam: CloudCamera = { position: [1, 0, 0], yaw: 0, pitch: 0, fov: 90 };
    const h = placeRotateHandle(BOX, 7, view(cam))!;
    expect(h.base![0]).toBeCloseTo(-100, 9);
    expect(h.base![1]).toBeCloseTo(0, 9);
    expect(h.point!.px[0]).toBeCloseTo(-100, 9);
    expect(h.point!.px[1]).toBeCloseTo(-30, 9);
    expect(h.point!.site[2]).toBeCloseTo(1.3, 9);
    expect(placeRotateHandle(BOX, 0, view(cam))).toBeNull();
    expect(placeRotateHandle(BOX, 8, view(cam))).toBeNull();
  });
  it('c. 大きさ・当たり・離れ・色は 2D フロアマップの回転の取っ手と同じ値', () => {
    expect([ROTATE_HANDLE_PX, ROTATE_HANDLE_HIT_PX, ROTATE_HANDLE_OFFSET_PX, ROTATE_HANDLE_COLOR]).toEqual([10, 12, 30, '#f2994a']);
    expect([MAP_CROP_ROTATE_PX, MAP_CROP_ROTATE_HIT_PX, MAP_CROP_ROTATE_OFFSET_PX, MAP_CROP_ROTATE_COLOR]).toEqual([ROTATE_HANDLE_PX, ROTATE_HANDLE_HIT_PX, ROTATE_HANDLE_OFFSET_PX, ROTATE_HANDLE_COLOR]);
    expect([CROP_HIDDEN_DASH_M, CROP_HIDDEN_GAP_M]).toEqual([0.07, 0.05]);
  });
});

describe('UT-7401 回転の取っ手は当たり 12 px で、角の四角を含むどの取っ手より先に指し、押した時の候補はその 1 つ', () => {
  const corner: PlacedCropHandle = { handle: { kind: 'corner', corner: 7 }, point: { site: [0, 0, 0], px: [100, 100], depth: 5 } };
  const rotate: PlacedCropHandle = { handle: { kind: 'rotate', corner: 7 }, point: { site: [0, 0, 0], px: [105, 100], depth: 5 }, base: [100, 100] };
  it('a. 重なると回転の取っ手', () => {
    expect(pickCropHandle([corner, rotate], [102, 100])).toEqual({ kind: 'rotate', corner: 7 });
    expect(pickCropCandidates([corner, rotate], [102, 100]).map((h) => h.handle)).toEqual([{ kind: 'rotate', corner: 7 }]);
  });
  it('b. 12 px の内だけ', () => {
    expect(pickCropHandle([rotate], [105, 112])).toEqual({ kind: 'rotate', corner: 7 });
    expect(pickCropHandle([rotate], [105, 112.01])).toBeNull();
  });
  it('c. 識別・同じか・色・ギズモか', () => {
    const r: CropHandle = { kind: 'rotate', corner: 7 };
    expect(cropHandleId(r)).toBe('rotate:+++');
    expect(cropHandleId({ kind: 'rotate', corner: 0 })).toBe('rotate:---');
    expect(sameHandle(r, { kind: 'rotate', corner: 7 })).toBe(true);
    expect(sameHandle(r, { kind: 'rotate', corner: 6 })).toBe(false);
    expect(sameHandle(r, { kind: 'corner', corner: 7 })).toBe(false);
    expect([cropHandleColor(r, false), cropHandleColor(r, true)]).toEqual(['#f2994a', '#f2994a']);
    const kinds: [CropHandle, boolean][] = [
      [{ kind: 'axis', axis: 0 }, true],
      [{ kind: 'arc' }, true],
      [{ kind: 'corner', corner: 1 }, false],
      // 面の丸もギズモ(2026-11-07 ユーザー指示「ギズモを非表示のときは、XYZ の丸も非表示にして」)。
      [{ kind: 'face', axis: 2, sign: 1 }, true],
      [r, false],
      [{ kind: 'vertical', corner: 7 }, false],
    ];
    for (const [h, g] of kinds) expect(isCropGizmo(h), cropHandleId(h)).toBe(g);
  });
});

describe('UT-7405 垂直変形の取っ手は回転の取っ手と同じ向きへ 58 px 離して頂点と同じ奥行きに置き、当たり 12 px で回転の取っ手と同じ順位、識別は vertical:+++、色は紫', () => {
  it('a. 置き方(UT-7400 a と同じカメラ)', () => {
    const cam: CloudCamera = { position: [10, 0, 0], yaw: 180, pitch: 0, fov: 90 };
    const h = placeVerticalHandle(BOX, 7, view(cam))!;
    const r = placeRotateHandle(BOX, 7, view(cam))!;
    expect(VERTICAL_HANDLE_OFFSET_PX).toBe(58);
    expect(h.handle).toEqual({ kind: 'vertical', corner: 7 });
    expect(h.base).toEqual(r.base);
    const u = [25 / Math.hypot(25, 12.5), -12.5 / Math.hypot(25, 12.5)];
    expect(h.point!.px[0]).toBeCloseTo(125 + 58 * u[0]!, 9);
    expect(h.point!.px[1]).toBeCloseTo(87.5 + 58 * u[1]!, 9);
    expect(h.point!.depth).toBeCloseTo(8, 9);
    expect(h.point!.site[1]).toBeCloseTo(2 + 58 * u[0]! * 0.08, 9);
    // 回転の取っ手と重ならない(中心の間 28 px > 丸の直径 20 px)。
    expect(Math.hypot(h.point!.px[0] - r.point!.px[0], h.point!.px[1] - r.point!.px[1])).toBeCloseTo(28, 9);
    expect(placeVerticalHandle(BOX, 0, view({ position: [1, 0, 0], yaw: 0, pitch: 0, fov: 90 }))).toBeNull();
  });
  it('b. 当たり・識別・色', () => {
    const corner: PlacedCropHandle = { handle: { kind: 'corner', corner: 7 }, point: { site: [0, 0, 0], px: [100, 100], depth: 5 } };
    const vertical: PlacedCropHandle = { handle: { kind: 'vertical', corner: 7 }, point: { site: [0, 0, 0], px: [105, 100], depth: 5 }, base: [100, 100] };
    expect(pickCropHandle([corner, vertical], [102, 100])).toEqual({ kind: 'vertical', corner: 7 });
    expect(pickCropHandle([vertical], [105, 112])).toEqual({ kind: 'vertical', corner: 7 });
    expect(pickCropHandle([vertical], [105, 112.01])).toBeNull();
    const v: CropHandle = { kind: 'vertical', corner: 7 };
    expect(cropHandleId(v)).toBe('vertical:+++');
    expect(sameHandle(v, { kind: 'vertical', corner: 7 })).toBe(true);
    expect(sameHandle(v, { kind: 'rotate', corner: 7 })).toBe(false);
    expect([cropHandleColor(v, false), cropHandleColor(v, true), VERTICAL_HANDLE_COLOR]).toEqual(['#bb6bd9', '#bb6bd9', '#bb6bd9']);
    expect([isCornerHoverHandle(v), isCornerHoverHandle({ kind: 'rotate', corner: 0 }), isCornerHoverHandle({ kind: 'corner', corner: 0 })]).toEqual([true, true, false]);
  });
});

describe('UT-7406 垂直変形の取っ手のドラッグは角の四角の右ドラッグ(vertical)と同じ箱を返す', () => {
  it('上の頂点・下の頂点', () => {
    // 横から見る光線を上下にずらす。
    const at = (z: number): Ray => ({ origin: [10, 2, z], dir: [-1, 0, 0] });
    for (const corner of [7, 0]) {
      const got = dragCropBox(BOX, { kind: 'vertical', corner }, at(cropCorners(BOX)[corner]![2]), at(cropCorners(BOX)[corner]![2] + 0.5))!;
      const want = dragCropBox(BOX, { kind: 'corner', corner }, at(cropCorners(BOX)[corner]![2]), at(cropCorners(BOX)[corner]![2] + 0.5), true)!;
      expect(got).toEqual(want);
      // 上の頂点は上の面が 0.5 m 上がり、下の頂点は下の面が 0.5 m 上がる(高さ 2 → 2.5 と 1.5)。
      expect(got.size[2]).toBeCloseTo(corner === 7 ? 2.5 : 1.5, 9);
      expect(got.size.slice(0, 2)).toEqual([4, 4]);
      expect(got.yaw).toBe(0);
    }
  });
});

describe('UT-7402 回転の取っ手のドラッグは、その頂点の高さの水平面の交点の方位の差だけ箱を Z 軸の周りに回し、中心と辺は変えない', () => {
  const down = (x: number, y: number, z = 10): Ray => ({ origin: [x, y, z], dir: [0, 0, -1] });
  it('a. 真上から (2, 0) → (0, 2) で +π/2。下の頂点でも同じ', () => {
    for (const corner of [7, 0]) {
      const b = dragCropBox(BOX, { kind: 'rotate', corner }, down(2, 0), down(0, 2))!;
      expect(b.yaw).toBeCloseTo(Math.PI / 2, 12);
      expect(b.center).toEqual(BOX.center);
      expect(b.size).toEqual(BOX.size);
    }
  });
  it('b. 斜めの光線は頂点の高さ(+++ は z = 1)で交わる。円弧(中心の高さ z = 0)とは角が違う', () => {
    const s = Math.SQRT1_2;
    const ray: Ray = { origin: [2, -2, 5], dir: [0, s, -s] };
    // z = 1 では (2, 2) で π/4、z = 0 では (2, 3)。
    expect(dragCropBox(BOX, { kind: 'rotate', corner: 7 }, down(2, 0), ray)!.yaw).toBeCloseTo(Math.PI / 4, 12);
    expect(dragCropBox(BOX, { kind: 'arc' }, down(2, 0), ray)!.yaw).toBeCloseTo(Math.atan2(3, 2), 12);
  });
  it('c. 水平面を真横から見る光線と、鉛直線から 1 mm 未満の交点は定まらない', () => {
    expect(dragCropBox(BOX, { kind: 'rotate', corner: 7 }, down(2, 0), { origin: [10, 0, 1], dir: [-1, 0, 0] })).toBeNull();
    expect(dragCropBox(BOX, { kind: 'rotate', corner: 7 }, down(2, 0), down(0.0005, 0))).toBeNull();
  });
});

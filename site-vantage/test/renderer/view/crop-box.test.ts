// crop-box.ts(詳細設計 §10.2・§10.5〜§10.7・§10.9)。期待値は本体の関数を通さず、手計算か点へ順に当てた倍精度の値で持つ。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { CROP_MAX_SIZE, CROP_MIN_SIZE, MAX_CROP_ROWS, type CropBox } from '../../../src/shared/crop.ts';
import type { Box3, Vec3 } from '../../../src/shared/node-box.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import {
  ARC_HIT_PX,
  ARC_RADIUS_PX,
  ARC_SEGMENTS,
  AXIS_DECIDE_PX,
  AXIS_HIT_PX,
  AXIS_TIE_COS,
  chooseAxisByDrag,
  pickCropCandidates,
  CORNER_HIT_PX,
  CORNER_SQUARE_PX,
  CROP_INSIDE_TOLERANCE_M,
  EDGE_ON_COS,
  FACE_DOT_PX,
  FACE_HIT_PX,
  PARALLEL_COS,
  boxesIntersect,
  cropAxes,
  cropHandleColor,
  cropHandleId,
  sameHandle,
  cropBoxFromBounds,
  cropContains,
  cropNodeMatrix,
  dragCropBox,
  frustumCorners,
  nodeOriented,
  normalizeYaw,
  pickCropHandle,
  placeCropHandles,
  visibleCropBox,
  type CropHandle,
  type OrientedBox,
  type PlacedCropHandle,
  type Ray,
} from '../../../src/renderer/view/crop-box.ts';

const RAD = Math.PI / 180;
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dotv = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: Vec3): Vec3 => mul(a, 1 / Math.hypot(a[0], a[1], a[2]));
/** origin から target へ向かう光線。 */
const rayTo = (origin: Vec3, target: Vec3): Ray => ({ origin, dir: norm(sub(target, origin)) });
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!), `${i}: ${v} vs ${b[i]}`).toBeLessThanOrEqual(eps));
};
/** 縦の画角 90°・画面 200 × 200 px・近平面 0.1 m の一人称(共通)。 */
const cam = (position: Vec3, yaw: number, pitch: number): CloudCamera => ({ position, yaw, pitch, fov: 90 });
const VIEW = { width: 200, height: 200, near: 0.1 };
/** 箱の座標(手計算): 中心からの差を −yaw 回して辺の半分で割る。 */
const toBox = (b: CropBox, p: Vec3): Vec3 => {
  const d = sub(p, b.center);
  const c = Math.cos(b.yaw);
  const s = Math.sin(b.yaw);
  return [(c * d[0] + s * d[1]) / (b.size[0] / 2), (-s * d[0] + c * d[1]) / (b.size[1] / 2), d[2] / (b.size[2] / 2)];
};
/** 行優先 12 項目を点へ当てる。 */
const apply12 = (m: readonly number[], p: Vec3): Vec3 => [0, 1, 2].map((i) => m[i * 4]! * p[0] + m[i * 4 + 1]! * p[1] + m[i * 4 + 2]! * p[2] + m[i * 4 + 3]!) as unknown as Vec3;

describe('UT-812 箱の局所の軸と内外の判定は境界を含む', () => {
  it('yaw π/2 の箱', () => {
    const b: CropBox = { center: [10, 20, 30], size: [4, 2, 6], yaw: Math.PI / 2 };
    close(cropAxes(b)[0], [0, 1, 0], 1e-15);
    const points: [Vec3, boolean][] = [
      [[10, 22, 30], true],
      [[11, 20, 30], true],
      [[10, 22.001, 30], false],
      [[11.001, 20, 30], false],
      [[10, 20, 33], true],
      [[10, 20, 33.001], false],
    ];
    for (const [p, inside] of points) expect(cropContains(b, p), JSON.stringify(p)).toBe(inside);
  });
});

describe('UT-813 角は −π より大きく π 以下へ正規化する', () => {
  it.each([
    [Math.PI, Math.PI],
    [-Math.PI, Math.PI],
    [(3 * Math.PI) / 2, -Math.PI / 2],
    [(-3 * Math.PI) / 2, Math.PI / 2],
    [2 * Math.PI + 0.1, 0.1],
    [0, 0],
  ])('%s → %s', (a, expected) => {
    expect(Math.abs(normalizeYaw(a) - expected)).toBeLessThanOrEqual(1e-12);
  });
});

describe('UT-814 ノードの行列 K は 箱の逆変換 × site_transform × ノードの角への平行移動', () => {
  it('K × (l, 1) が l に角を足し S を当て箱の逆変換を当てた点に一致する', () => {
    const S: AffineMatrix12 = [0, -1, 0, 300_000, 1, 0, 0, 4_000_000, 0, 0, 1, 50];
    const min: Vec3 = [100, 200, 10];
    const b: CropBox = { center: [299_805, 4_000_103, 62], size: [10, 8, 6], yaw: 0.3 };
    const k = cropNodeMatrix(b, S, min);
    expect(k).toHaveLength(12);
    const site = (p: Vec3): Vec3 => [-p[1] + 300_000, p[0] + 4_000_000, p[2] + 50];
    for (const l of [[0, 0, 0], [1, 2, 3], [5, 0.5, 2], [-3, 4, 1], [10, 10, 10]] as Vec3[]) {
      close(apply12(k, l), toBox(b, site(add(l, min))), 1e-9);
    }
  });
});

describe('UT-815 原点から遠いサイト座標でも 32 ビットへ丸めた K の内外が倍精度の判定と一致する', () => {
  it('境界から 1 mm より離れた点は一致する', () => {
    const c = Math.cos(0.4);
    const s = Math.sin(0.4);
    const S: AffineMatrix12 = [c, -s, 0, 500_000, s, c, 0, 20_000, 0, 0, 1, 30];
    const site = (p: Vec3): Vec3 => [c * p[0] - s * p[1] + 500_000, s * p[0] + c * p[1] + 20_000, p[2] + 30];
    const min: Vec3 = [123.456, 78.9, 1.25];
    const corner = site(min);
    const b: CropBox = { center: add(corner, [0.3, 0.4, 0.25]), size: [0.5, 0.5, 0.5], yaw: 0.7 };
    const k32 = Float32Array.from(cropNodeMatrix(b, S, min));
    const f = Math.fround;
    let checked = 0;
    let insideCount = 0;
    for (let i = 0; i < 10; i++) {
      for (let j = 0; j < 10; j++) {
        for (let n = 0; n < 10; n++) {
          const l: Vec3 = [f(i * 0.08), f(j * 0.08), f(n * 0.06)];
          const q = toBox(b, site(add(l, min)));
          const margin = Math.min(...[0, 1, 2].map((a) => Math.abs((Math.abs(q[a]!) - 1) * (b.size[a]! / 2))));
          if (margin <= 0.001) continue;
          // GPU と同じく 32 ビットで掛けて足す。
          const g = [0, 1, 2].map((r) => f(f(f(f(k32[r * 4]! * l[0]) + f(k32[r * 4 + 1]! * l[1])) + f(k32[r * 4 + 2]! * l[2])) + k32[r * 4 + 3]!));
          const inside32 = g.every((v) => Math.abs(v) <= 1);
          const inside = cropContains(b, site(add(l, min)));
          expect(inside32, JSON.stringify(l)).toBe(inside);
          checked++;
          if (inside) insideCount++;
        }
      }
    }
    // 境界のごく近くを除いた 1,000 点のほとんどを確かめ、内と外の両方を含む。
    expect(checked).toBeGreaterThan(850);
    expect(insideCount).toBeGreaterThan(0);
    expect(insideCount).toBeLessThan(checked);
  });
});

describe('UT-816 ノードの有向の箱は site_transform で中心を移し、列で軸と半分の辺を決める', () => {
  it('z 軸まわり 30° と 2 倍と平行移動', () => {
    const c = Math.cos(30 * RAD);
    const s = Math.sin(30 * RAD);
    const o = nodeOriented({ min: [0, 0, 0], max: [2, 4, 6] }, [2 * c, -2 * s, 0, 5, 2 * s, 2 * c, 0, 6, 0, 0, 2, 7]);
    close(o.center, [2 * c - 4 * s + 5, 2 * s + 4 * c + 6, 13], 1e-12);
    close(o.axes[0], [c, s, 0], 1e-12);
    close(o.axes[1], [-s, c, 0], 1e-12);
    close(o.axes[2], [0, 0, 1], 1e-12);
    close(o.half, [2, 4, 6], 1e-12);
    // 長さ 0 の列は軸も半分の辺も 0 にし、NaN を出さない。
    const flat = nodeOriented({ min: [0, 0, 0], max: [2, 2, 2] }, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect([flat.axes[2], flat.half[2]]).toEqual([[0, 0, 0], 0]);
  });
});

describe('UT-817 有向の箱の交わりは分離軸で判定し、接する箱は交わるとする', () => {
  const I: [Vec3, Vec3, Vec3] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const box = (center: Vec3, half: Vec3 = [1, 1, 1], axes: [Vec3, Vec3, Vec3] = I): OrientedBox => ({ center, axes, half });
  const s = Math.SQRT1_2;
  /** 両方の 3 軸(面の軸)だけの判定。 */
  const faceOverlap = (a: OrientedBox, b: OrientedBox): boolean =>
    [...a.axes, ...b.axes].every((l) => {
      const r = (o: OrientedBox): number => o.axes.reduce((acc, ax, i) => acc + Math.abs(dotv(ax, l)) * o.half[i]!, 0);
      return Math.abs(dotv(sub(b.center, a.center), l)) <= r(a) + r(b);
    });

  it('a〜f', () => {
    expect(boxesIntersect(box([0, 0, 0]), box([5, 0, 0]))).toBe(false);
    expect(boxesIntersect(box([0, 0, 0]), box([2, 0, 0]))).toBe(true);
    expect(boxesIntersect(box([0, 0, 0], [5, 5, 5]), box([1, 1, 1]))).toBe(true);
    // d. z まわり 45° の箱と x まわり 45° の箱: 面の軸では重なり、辺の外積の軸でだけ分かれる。
    const a = box([0, 0, 0], [1, 1, 1], [[s, s, 0], [-s, s, 0], [0, 0, 1]]);
    const b = box([-2.4, -1.4, -2.3], [1, 1, 1], [[1, 0, 0], [0, s, s], [0, -s, s]]);
    expect(faceOverlap(a, b)).toBe(true);
    expect(boxesIntersect(a, b)).toBe(false);
    // e・f. 軸が平行(外積が 0)。
    expect(boxesIntersect(box([0, 0, 0]), box([1.5, 1.5, 0]))).toBe(true);
    expect(boxesIntersect(box([0, 0, 0]), box([0, 0, 2.1]))).toBe(false);
  });
});

describe('UT-818 入れたときの箱は視錐台とサイトの箱の共通部分を軸に沿って囲み、角は 0', () => {
  const SITE: Box3 = { min: [0, 0, 0], max: [100, 100, 10] };
  const visible = (c: CloudCamera, far: number): CropBox => visibleCropBox(SITE, frustumCorners(c, 1, 0.1, far));
  const siteBox: CropBox = { center: [50, 50, 5], size: [100, 100, 10], yaw: 0 };
  it('a. 中から +x を見る', () => {
    const b = visible(cam([50, 50, 5], 0, 0), 20);
    const lo = sub(b.center, mul(b.size, 0.5));
    const hi = add(b.center, mul(b.size, 0.5));
    close([...lo, ...hi], [50.1, 30, 0, 70, 70, 10], 1e-6);
    expect(b.yaw).toBe(0);
  });
  it('b〜e はサイトの箱', () => {
    expect(visible(cam([50, -200, 5], 90, 0), 500)).toEqual(siteBox);
    expect(visible(cam([50, -50, 5], 270, 0), 500)).toEqual(siteBox);
    expect(visible(cam([50, 50, 10.05], 0, 89.99), 20)).toEqual(siteBox);
    expect(visible(cam([-19.95, 50, 5], 0, 0), 20)).toEqual(siteBox);
  });
});

describe('UT-819 リセットの箱はサイトの箱で角 0', () => {
  it('[−10, 30] × [5, 25] × [0, 8]', () => {
    expect(cropBoxFromBounds({ min: [-10, 5, 0], max: [30, 25, 8] })).toEqual({ center: [10, 15, 4], size: [40, 20, 8], yaw: 0 });
  });
});

describe('UT-854 サイトの箱の辺が 0.1 m 未満なら、リセットと入れたときの箱はその辺を中心を保って 0.1 m へ広げる', () => {
  const FLAT: Box3 = { min: [0, 0, 5], max: [10, 20, 5.04] };
  it('リセットの箱', () => {
    const b = cropBoxFromBounds(FLAT);
    close(b.center, [5, 10, 5.02], 1e-12);
    close(b.size, [10, 20, 0.1], 1e-12);
    expect(b.yaw).toBe(0);
  });
  it('入れたときの箱(共通部分の高さが 0.1 m に満たない)', () => {
    const b = visibleCropBox(FLAT, frustumCorners(cam([5, 10, 30], 0, -89.99), 1, 0.1, 100));
    close(b.center, [5, 10, 5.02], 1e-9);
    close(b.size, [10, 20, 0.1], 1e-9);
  });
});

describe('UT-820 取っ手は角 8・面 6・軸 3・円弧 1 を置き、円弧はカメラの高さから遠い面の高さに置く', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
  const look = (p: Vec3): CloudCamera => cam(p, 225, Math.atan2(-p[2], Math.hypot(p[0], p[1])) / RAD);
  const forward = (c: CloudCamera): Vec3 => [Math.cos(c.pitch * RAD) * Math.cos(c.yaw * RAD), Math.cos(c.pitch * RAD) * Math.sin(c.yaw * RAD), Math.sin(c.pitch * RAD)];

  it.each([
    ['a', [10, 10, 5] as Vec3, -1],
    ['b', [10, 10, -5] as Vec3, 1],
  ])('%s', (_n, position, height) => {
    const c = look(position);
    const placed = placeCropHandles(b, { cam: c, ...VIEW });
    const corners = placed.filter((h) => h.handle.kind === 'corner');
    expect(corners).toHaveLength(8);
    for (const h of corners) {
      const k = (h.handle as { corner: number }).corner;
      close(h.point!.site, [k & 4 ? 2 : -2, k & 2 ? 2 : -2, k & 1 ? 1 : -1], 1e-12);
    }
    const faces = placed.filter((h) => h.handle.kind === 'face').map((h) => h.point!.site);
    expect(faces).toHaveLength(6);
    for (const f of [[2, 0, 0], [-2, 0, 0], [0, 2, 0], [0, -2, 0], [0, 0, 1], [0, 0, -1]] as Vec3[]) expect(faces.some((p) => Math.hypot(...sub(p, f)) < 1e-12), JSON.stringify(f)).toBe(true);
    const axes = placed.filter((h) => h.handle.kind === 'axis');
    expect(axes).toHaveLength(3);
    close([...axes[0]!.segments![0]!.a, ...axes[0]!.segments![0]!.b], [-2, 0, 0, 2, 0, 0], 1e-12);
    const arc = placed.filter((h) => h.handle.kind === 'arc');
    expect(arc).toHaveLength(1);
    const segs = arc[0]!.segments!;
    expect(segs).toHaveLength(ARC_SEGMENTS);
    const points = [segs[0]!.a, ...segs.map((s) => s.b)];
    expect(points).toHaveLength(17);
    const center: Vec3 = [0, 0, height];
    const radius = 0.7 * dotv(sub(center, position), forward(c));
    for (const p of points) {
      expect(p[2]).toBeCloseTo(height, 12);
      expect(p[0]).toBeGreaterThanOrEqual(-1e-12);
      expect(p[1]).toBeGreaterThanOrEqual(-1e-12);
      expect(Math.hypot(p[0], p[1])).toBeCloseTo(radius, 9);
    }
    close([...points[0]!], [radius, 0, height], 1e-9);
    close([...points[16]!], [0, radius, height], 1e-9);
  });
});

describe('UT-821 手前と真横の取っ手は出さず、線は近平面で切る', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
  it('a. 箱の中心から +x を見る', () => {
    const placed = placeCropHandles(b, { cam: cam([0, 0, 0], 0, 0), ...VIEW });
    for (const h of placed) if (h.point !== undefined) expect(h.point.depth).toBeGreaterThanOrEqual(0.1);
    expect(placed.filter((h) => h.handle.kind === 'corner')).toHaveLength(4);
    expect(placed.filter((h) => h.handle.kind === 'face').map((h) => h.handle)).toEqual([{ kind: 'face', axis: 0, sign: 1 }]);
    const axes = placed.filter((h) => h.handle.kind === 'axis');
    expect(axes.map((h) => h.handle)).toEqual([{ kind: 'axis', axis: 0 }]);
    close([...axes[0]!.segments![0]!.a, ...axes[0]!.segments![0]!.b], [0.1, 0, 0, 2, 0, 0], 1e-12);
    // −x を見ると、残るのは前半分(−x 側)で、+x の端を近平面へ寄せる。
    const back = placeCropHandles(b, { cam: cam([0, 0, 0], 180, 0), ...VIEW }).find((h) => h.handle.kind === 'axis')!;
    close([...back.segments![0]!.a, ...back.segments![0]!.b], [-2, 0, 0, -0.1, 0, 0], 1e-12);
  });
  it('b. 円弧は真横の境のすぐ上で出し、すぐ下で出さない', () => {
    const arcs = (k: number): number => {
      // 円弧は底面(z = −1)。中心からカメラへの向きと鉛直の余弦が k × EDGE_ON_COS になる高さ。
      const c = k * EDGE_ON_COS;
      const z = -1 + (20 * c) / Math.sqrt(1 - c * c);
      return placeCropHandles(b, { cam: cam([20, 0, z], 180, 0), ...VIEW }).filter((h) => h.handle.kind === 'arc').length;
    };
    expect(arcs(1 + 1e-6)).toBe(1);
    expect(arcs(1 - 1e-6)).toBe(0);
  });
});

describe('UT-822 当たりは種類ごとの px の内で、角 > 面 > 円弧 > 軸の順', () => {
  const point = (handle: CropHandle, x: number, y: number): PlacedCropHandle => ({ handle, point: { site: [0, 0, 0], px: [x, y], depth: 1 } });
  const line = (handle: CropHandle, x0: number, y0: number, x1: number, y1: number): PlacedCropHandle => ({ handle, segments: [{ a: [0, 0, 0], b: [0, 0, 0], pa: [x0, y0], pb: [x1, y1] }] });
  const corner: CropHandle = { kind: 'corner', corner: 7 };
  const faceA: CropHandle = { kind: 'face', axis: 0, sign: 1 };
  const faceB: CropHandle = { kind: 'face', axis: 1, sign: -1 };
  const arc: CropHandle = { kind: 'arc' };
  const axis: CropHandle = { kind: 'axis', axis: 2 };
  it('a〜c. 内側だけ当たる', () => {
    expect(pickCropHandle([point(corner, 100, 100)], [108, 100])).toEqual(corner);
    expect(pickCropHandle([point(corner, 100, 100)], [108.01, 100])).toBeNull();
    expect(pickCropHandle([point(faceA, 100, 100)], [110, 100])).toEqual(faceA);
    expect(pickCropHandle([point(faceA, 100, 100)], [110.01, 100])).toBeNull();
    expect(pickCropHandle([line(arc, 0, 0, 200, 0)], [50, 6])).toEqual(arc);
    expect(pickCropHandle([line(arc, 0, 0, 200, 0)], [50, 6.01])).toBeNull();
    expect(pickCropHandle([line(axis, 0, 0, 200, 0)], [50, 6])).toEqual(axis);
    expect(pickCropHandle([line(axis, 0, 0, 200, 0)], [50, 6.01])).toBeNull();
  });
  it('d〜f. 順と距離', () => {
    expect(pickCropHandle([point(faceA, 101, 100), point(corner, 107, 100), line(arc, 0, 100, 200, 100), line(axis, 0, 100, 200, 100)], [100, 100])).toEqual(corner);
    expect(pickCropHandle([point(faceA, 104, 100), point(faceB, 103, 100)], [100, 100])).toEqual(faceB);
    expect(pickCropHandle([point(faceA, 103, 100), point(faceB, 97, 100)], [100, 100])).toEqual(faceA);
    expect(pickCropHandle([line(axis, 0, 104, 200, 104), line(arc, 0, 110, 200, 110)], [100, 100])).toEqual(axis);
  });
});

describe('UT-823 面の丸のドラッグはその辺を 長さ + Δ にし、向かいの面を動かさない', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 2, 2], yaw: Math.PI / 2 };
  const face: CropHandle = { kind: 'face', axis: 0, sign: 1 };
  /** 法線 (0, 1, 0) に沿う直線 (0, 2 + t, 0) を横切る光線。 */
  const across = (t: number): Ray => ({ origin: [10, 2 + t, 0], dir: [-1, 0, 0] });
  it.each([
    [1, 5],
    [-3.95, 0.1],
    [-10, 0.1],
  ])('Δ %s → x の辺 %s', (delta, size) => {
    const r = dragCropBox(b, face, across(0), across(delta))!;
    expect(r.size[0]).toBeCloseTo(size, 12);
    close(r.center, [0, (size - 4) / 2, 0], 1e-12);
    // −x の面(局所の −x は (0, −1, 0))の位置は変わらない。
    expect(r.center[1] - r.size[0] / 2).toBeCloseTo(-2, 12);
    expect([r.size[1], r.size[2], r.yaw]).toEqual([2, 2, Math.PI / 2]);
  });
});

describe('UT-824 軸の線のドラッグは中心だけを軸に沿って Δ 動かす', () => {
  it('x の軸 +2 と z の軸 −1', () => {
    const b: CropBox = { center: [0, 0, 0], size: [4, 2, 2], yaw: Math.PI / 4 };
    const u: Vec3 = [Math.SQRT1_2, Math.SQRT1_2, 0];
    const perp: Vec3 = [-Math.SQRT1_2, Math.SQRT1_2, 0];
    const at = (t: number): Ray => ({ origin: add(mul(u, t), mul(perp, 10)), dir: mul(perp, -1) });
    const x = dragCropBox(b, { kind: 'axis', axis: 0 }, at(0), at(2))!;
    close(x.center, [Math.SQRT2, Math.SQRT2, 0], 1e-12);
    expect([x.size, x.yaw]).toEqual([b.size, b.yaw]);
    const z = dragCropBox(b, { kind: 'axis', axis: 2 }, { origin: [10, 0, 0], dir: [-1, 0, 0] }, { origin: [10, 0, -1], dir: [-1, 0, 0] })!;
    close(z.center, [0, 0, -1], 1e-12);
    expect([z.size, z.yaw]).toEqual([b.size, b.yaw]);
  });
});

describe('UT-825 角の四角のドラッグは対角の鉛直の辺を固定して水平の 2 辺を変え、裏返りは下限で止める', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 2, 2], yaw: Math.PI / 6 };
  const c = Math.cos(Math.PI / 6);
  const s = Math.sin(Math.PI / 6);
  const ax: Vec3 = [c, s, 0];
  const ay: Vec3 = [-s, c, 0];
  const corner = add(mul(ax, 2), add(mul(ay, 1), [0, 0, 1]));
  const opposite = add(mul(ax, -2), mul(ay, -1));
  const eye: Vec3 = [1, -2, 12];
  it.each([
    ['a', 1, 2, [5, 4, 2]],
    ['b', -5, -3, [0.1, 0.1, 2]],
  ] as const)('%s', (_n, dx, dy, size) => {
    const to = add(corner, add(mul(ax, dx), mul(ay, dy)));
    const r = dragCropBox(b, { kind: 'corner', corner: 7 }, rayTo(eye, corner), rayTo(eye, to))!;
    close(r.size, size, 1e-9);
    expect(r.yaw).toBe(b.yaw);
    expect(r.center[2]).toBe(0);
    // (−, −) の鉛直の辺は動かず、中心はその辺と新しい頂点の真ん中。
    const edge = add(r.center, add(mul(ax, -r.size[0] / 2), mul(ay, -r.size[1] / 2)));
    close([edge[0], edge[1]], [opposite[0], opposite[1]], 1e-9);
    const tip = add(opposite, add(mul(ax, r.size[0]), mul(ay, r.size[1])));
    close([r.center[0], r.center[1]], [(opposite[0] + tip[0]) / 2, (opposite[1] + tip[1]) / 2], 1e-9);
  });
});

describe('UT-826 回転の円弧のドラッグは水平面の交点の方位の差を角に足し、中心を動かさない', () => {
  const b: CropBox = { center: [0, 0, 0], size: [2, 2, 2], yaw: 3 };
  // カメラが上にあるので円弧は底面 z = −1。
  const at = (phi: number): Vec3 => [3 * Math.cos(phi), 3 * Math.sin(phi), -1];
  it.each([
    ['a. 真上に近い', [0.1, 0, 30] as Vec3],
    ['b. 斜め 30°', [20, 5, 20 * Math.tan(30 * RAD)] as Vec3],
  ])('%s', (_n, eye) => {
    const r = dragCropBox(b, { kind: 'arc' }, rayTo(eye, at(1)), rayTo(eye, at(1.5)))!;
    expect(r.yaw).toBeCloseTo(3.5 - 2 * Math.PI, 12);
    expect([r.center, r.size]).toEqual([b.center, b.size]);
  });
});

describe('UT-827 動きが定まらない間はドラッグの結果が null', () => {
  const b: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
  it('a. 面の法線と光線がほぼ平行', () => {
    const face: CropHandle = { kind: 'face', axis: 0, sign: 1 };
    const start: Ray = { origin: [2, 10, 0], dir: [0, -1, 0] };
    const slanted = (k: number): Ray => ({ origin: [2, 10, 0], dir: [k, -Math.sqrt(1 - k * k), 0] });
    expect(dragCropBox(b, face, start, slanted(PARALLEL_COS + 1e-6))).toBeNull();
    expect(dragCropBox(b, face, start, slanted(PARALLEL_COS - 1e-6))).not.toBeNull();
  });
  it('b. 角の水平面を真横から見る c. 交点がカメラの後ろ', () => {
    const corner: CropHandle = { kind: 'corner', corner: 7 };
    const start = rayTo([0, 0, 10], [2, 2, 1]);
    const flat = (k: number): Ray => ({ origin: [0, 0, 10], dir: [Math.sqrt(1 - k * k), 0, -k] });
    expect(dragCropBox(b, corner, start, flat(EDGE_ON_COS - 1e-6))).toBeNull();
    expect(dragCropBox(b, corner, start, flat(EDGE_ON_COS + 1e-6))).not.toBeNull();
    expect(dragCropBox(b, corner, start, { origin: [0, 0, -5], dir: [0, 0, -1] })).toBeNull();
  });
  it('d. 円弧の交点が鉛直線から 0.9 mm と 1.1 mm', () => {
    const eye: Vec3 = [5, 1, 10];
    const start = rayTo(eye, [3, 0, -1]);
    expect(dragCropBox(b, { kind: 'arc' }, start, rayTo(eye, [0.0009, 0, -1]))).toBeNull();
    expect(dragCropBox(b, { kind: 'arc' }, start, rayTo(eye, [0.0011, 0, -1]))).not.toBeNull();
    expect(dragCropBox(b, { kind: 'arc' }, { origin: eye, dir: [1, 0, 0] }, start)).toBeNull();
  });
});

describe('UT-828 クロップの定数の値', () => {
  it('詳細設計 §10.9 の値', () => {
    expect([CROP_MIN_SIZE, CROP_MAX_SIZE, MAX_CROP_ROWS]).toEqual([0.1, 100_000, 500]);
    expect([CORNER_SQUARE_PX, CORNER_HIT_PX, FACE_DOT_PX, FACE_HIT_PX]).toEqual([10, 8, 14, 10]);
    expect([ARC_RADIUS_PX, ARC_SEGMENTS, ARC_HIT_PX, AXIS_HIT_PX]).toEqual([70, 16, 6, 6]);
    expect(PARALLEL_COS).toBe(0.995);
    expect(EDGE_ON_COS).toBe(Math.sqrt(1 - 0.995 * 0.995));
    expect(CROP_INSIDE_TOLERANCE_M).toBe(0.001);
    expect([AXIS_DECIDE_PX, AXIS_TIE_COS]).toEqual([3, 0.001]);
  });
});

describe('UT-W401 入れたときの箱の候補の 3 種のそれぞれで決まる配置', () => {
  const lohi = (b: CropBox): number[] => [...sub(b.center, mul(b.size, 0.5)), ...add(b.center, mul(b.size, 0.5))];
  const eye = cam([0, 0, 0], 0, 0);
  it('a. 視錐台がサイトの箱を含む', () => {
    const site: Box3 = { min: [40, -5, -5], max: [50, 5, 5] };
    expect(visibleCropBox(site, frustumCorners(eye, 1, 0.1, 100))).toEqual({ center: [45, 0, 0], size: [10, 10, 10], yaw: 0 });
  });
  it('b. サイトの箱が視錐台を含む', () => {
    close(lohi(visibleCropBox({ min: [-1000, -1000, -1000], max: [1000, 1000, 1000] }, frustumCorners(eye, 1, 0.1, 20))), [0.1, -20, -20, 20, 20, 20], 1e-6);
  });
  it('c. 辺と面の交点だけで決まる', () => {
    close(lohi(visibleCropBox({ min: [10, -100, -100], max: [11, 100, 100] }, frustumCorners(eye, 1, 0.1, 20))), [10, -11, -11, 11, 11, 11], 1e-6);
  });
  it('d. 交点が面の上にちょうど載る', () => {
    close(lohi(visibleCropBox({ min: [5, -1000, -1000], max: [20, 1000, 1000] }, frustumCorners(eye, 1, 0.1, 20))), [5, -20, -20, 20, 20, 20], 1e-6);
  });
});

describe('UT-W402 当たりの空の場合と円弧が出ないとき', () => {
  it('a〜c はどれも null', () => {
    expect(pickCropHandle([], [100, 100])).toBeNull();
    const b: CropBox = { center: [0, 0, 0], size: [4, 4, 2], yaw: 0 };
    // 真横(箱の中心の高さ)から見ると円弧を出さない。円弧の +y の端が在るはずの所((0, 14, 1) を写した (170, 95))を指しても当たらない。
    const placed = placeCropHandles(b, { cam: cam([20, 0, 0], 180, 0), ...VIEW });
    expect(placed.some((h) => h.handle.kind === 'arc')).toBe(false);
    expect(pickCropHandle(placed, [170, 95])).toBeNull();
    expect(pickCropHandle(placed, [5, 5])).toBeNull();
    // 点も線分も無い取っ手は当たらない。
    expect(pickCropHandle([{ handle: { kind: 'axis', axis: 0 } }], [100, 100])).toBeNull();
  });

  it('d. 載せた取っ手の判定と色', () => {
    const all: CropHandle[] = [{ kind: 'corner', corner: 3 }, { kind: 'face', axis: 1, sign: 1 }, { kind: 'arc' }, { kind: 'axis', axis: 2 }];
    for (const a of all) for (const b of all) expect(sameHandle(a, b), `${JSON.stringify(a)} ${JSON.stringify(b)}`).toBe(a === b);
    expect(sameHandle({ kind: 'corner', corner: 3 }, { kind: 'corner', corner: 4 })).toBe(false);
    expect(sameHandle({ kind: 'face', axis: 1, sign: 1 }, { kind: 'face', axis: 1, sign: -1 })).toBe(false);
    expect(sameHandle({ kind: 'axis', axis: 2 }, { kind: 'axis', axis: 1 })).toBe(false);
    expect(sameHandle(null, all[0]!)).toBe(false);
    expect(all.map((h) => cropHandleColor(h, false))).toEqual(['#ffffff', '#4dd64d', '#4d8bff', '#4d8bff']);
    expect(all.map((h) => cropHandleColor(h, true))).toEqual(['#f2c94c', '#f2c94c', '#f2c94c', '#f2c94c']);
    expect(all.map(cropHandleId)).toEqual(['corner:-++', 'face:y+', 'arc', 'axis:z']);
  });
});

describe('UT-855 軸の線が当たりの内に 2 本以上あれば押した時点では決めず、ドラッグの向きがいちばんそろう軸を選ぶ', () => {
  const point = (handle: CropHandle, x: number, y: number): PlacedCropHandle => ({ handle, point: { site: [0, 0, 0], px: [x, y], depth: 1 } });
  const line = (handle: CropHandle, x0: number, y0: number, x1: number, y1: number): PlacedCropHandle => ({ handle, segments: [{ a: [0, 0, 0], b: [0, 0, 0], pa: [x0, y0], pb: [x1, y1] }] });
  const ax: CropHandle = { kind: 'axis', axis: 0 };
  const ay: CropHandle = { kind: 'axis', axis: 1 };
  const az: CropHandle = { kind: 'axis', axis: 2 };
  // x は横、y は 100 px で 60 px 上がる斜め、z は縦。3 本とも (100, 100) を通る。
  const lines = [line(ax, 0, 100, 200, 100), line(ay, 0, 160, 200, 40), line(az, 100, 0, 100, 200)];
  it('a. 候補: 軸の線だけが内なら内の軸を置いた順で全部、1 本なら 1 本、外なら空', () => {
    expect(pickCropCandidates(lines, [100, 100]).map((h) => h.handle)).toEqual([ax, ay, az]);
    expect(pickCropCandidates(lines, [180, 100]).map((h) => h.handle)).toEqual([ax]);
    expect(pickCropCandidates(lines, [100, 30]).map((h) => h.handle)).toEqual([az]);
    expect(pickCropCandidates(lines, [30, 30])).toEqual([]);
  });
  it('b. 候補: 面の丸・角の四角・円弧が内にあれば軸の線より先にその 1 つ', () => {
    const face: CropHandle = { kind: 'face', axis: 1, sign: 1 };
    const corner: CropHandle = { kind: 'corner', corner: 2 };
    const arc: CropHandle = { kind: 'arc' };
    expect(pickCropCandidates([...lines, point(face, 104, 100)], [100, 100]).map((h) => h.handle)).toEqual([face]);
    expect(pickCropCandidates([...lines, point(corner, 95, 100)], [100, 100]).map((h) => h.handle)).toEqual([corner]);
    expect(pickCropCandidates([...lines, line(arc, 0, 103, 200, 103)], [100, 100]).map((h) => h.handle)).toEqual([arc]);
  });
  it('c. 選び直し: 横・縦・斜めのドラッグはそれぞれ x・z・y、向きの正負は問わない', () => {
    expect(chooseAxisByDrag(lines, [100, 100], [104, 100])).toEqual(ax);
    expect(chooseAxisByDrag(lines, [100, 100], [96, 101])).toEqual(ax);
    expect(chooseAxisByDrag(lines, [100, 100], [100, 96])).toEqual(az);
    expect(chooseAxisByDrag(lines, [100, 100], [101, 104])).toEqual(az);
    expect(chooseAxisByDrag(lines, [100, 100], [110, 94])).toEqual(ay);
    expect(chooseAxisByDrag(lines, [100, 100], [90, 106])).toEqual(ay);
  });
  it('d. 画面で重なる線は上に描く軸(置いた順の最後)、差が AXIS_TIE_COS を超えれば向きで選ぶ', () => {
    // y と z が同じ縦の線に写る(FT-421 の視点)。上へ引くと z。
    const overlap = [line(ay, 100, 40, 100, 200), line(az, 100, 20, 100, 180)];
    expect(chooseAxisByDrag(overlap, [100, 120], [100, 40])).toEqual(az);
    expect(chooseAxisByDrag([...overlap].reverse(), [100, 120], [100, 40])).toEqual(ay);
    // 向きがわずかに違う(余弦の差が 0.001 の内)なら同じとみなし、置いた順の最後。
    const nearly = [line(az, 100, 0, 100, 200), line(ay, 100, 0, 104, 200)];
    expect(chooseAxisByDrag(nearly, [100, 100], [100, 0])).toEqual(ay);
    // 差が 0.001 を超えればそろう方(z の線は縦、y の線は 10° 傾く)。
    const apart = [line(az, 100, 0, 100, 200), line(ay, 100, 100, 100 + 100 * Math.sin(10 * RAD), 100 + 100 * Math.cos(10 * RAD))];
    expect(chooseAxisByDrag(apart, [100, 100], [100, 0])).toEqual(az);
    expect(chooseAxisByDrag([...apart].reverse(), [100, 100], [100, 0])).toEqual(az);
  });
  it('e. 画面で長さ 0 の線・線分の無い線・動きの無いドラッグはそろい方 0、候補が無ければ null', () => {
    const dot = line(az, 100, 100, 100, 100);
    expect(chooseAxisByDrag([line(ax, 0, 100, 200, 100), dot], [100, 100], [110, 90])).toEqual(ax);
    expect(chooseAxisByDrag([line(ax, 0, 100, 200, 100), { handle: ay }], [100, 100], [110, 90])).toEqual(ax);
    expect(chooseAxisByDrag([line(ax, 0, 100, 200, 100), line(ay, 0, 100, 0, 200)], [100, 100], [100, 100])).toEqual(ay);
    expect(chooseAxisByDrag([], [100, 100], [110, 100])).toBeNull();
  });
});

// 柱と 2D マスクの判定(詳細設計 §4.14。単体試験仕様 test-unit/mask-geometry.yml の UT-216〜UT-222・UT-W65〜UT-W67、test-unit/core-vertical-volume.yml の UT-1164〜UT-1166)。
// 期待値は本体の geometry.ts を通さず手で決めた値で持つ(詳細設計 §5.7)。浮動小数の比較は差 1e-9 以内。
import { describe, expect, it } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import {
  boundingSphere,
  boxesIntersect,
  checkMask2dPolygon,
  cubePixelLatLon,
  enclosesPole,
  equirectPixelLatLon,
  inCone,
  isSelfIntersecting,
  latLonOf,
  mask2dContains,
  pointInPrism,
  polygonMaskContains,
  prismBox,
  rayEntry,
  rectMaskContains,
  rectPolygon,
  signedArea,
  sphereCone,
  toCounterClockwise,
  transformBox,
  unwrapLongitudes,
} from '../src/mask/geometry.ts';
import { FACE } from '../src/mask/projection.ts';
import type { Point2, Prism } from '../src/mask/types.ts';
import { normalizeVolume } from '../src/mask/normalize.ts';
import type { Vec3 } from '../src/bundle/transform.ts';
import { H1, V1 } from './synth/vertical.ts';

type V3 = readonly [number, number, number];

const prismOf = (polygon: readonly Point2[], zBottom: number, zTop: number): Prism => ({
  polygon,
  zBottom,
  zTop,
  box: prismBox(polygon, zBottom, zTop),
});

const rect = (x0: number, x1: number, y0: number, y1: number): Point2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];

/** 中の点の番号(1 始まり)の集合。 */
const insideIndices = (prism: Prism, points: readonly V3[]): number[] =>
  points.flatMap((p, i) => (pointInPrism(prism, p) ? [i + 1] : []));

describe('UT-216 点の柱の内外は高さ・外接矩形・多角形の順で決め、辺と頂点と上下の面の上は中', () => {
  it('UT-216 a. 正方形', () => {
    const points: V3[] = [
      [1, 1, 0.5],
      [2, 1, 0.5],
      [2, 2, 0.5],
      [1, 0, 0.5],
      [2.000001, 1, 0.5],
      [1, 1, 0],
      [1, 1, 1],
      [1, 1, 1.000001],
      [1, 1, -0.000001],
    ];
    expect(insideIndices(prismOf(rect(0, 2, 0, 2), 0, 1), points)).toEqual([1, 2, 3, 4, 6, 7]);
  });

  it('UT-216 b. L 字', () => {
    const l: Point2[] = [
      [0, 0],
      [2, 0],
      [2, 1],
      [1, 1],
      [1, 2],
      [0, 2],
    ];
    const points: V3[] = [
      [1.5, 1.5, 0.5],
      [0.5, 1.5, 0.5],
      [1.5, 0.5, 0.5],
      [1, 1.5, 0.5],
      [1.5, 1, 0.5],
    ];
    expect(insideIndices(prismOf(l, 0, 1), points)).toEqual([2, 3, 4, 5]);
  });

  it('UT-216 c. ひし形', () => {
    const diamond: Point2[] = [
      [1, 0],
      [2, 1],
      [1, 2],
      [0, 1],
    ];
    const points: V3[] = [
      [0.5, 1, 0.5],
      [2.5, 1, 0.5],
      [1, 1, 0.5],
      [1.6, 1.6, 0.5],
    ];
    expect(insideIndices(prismOf(diamond, 0, 1), points)).toEqual([1, 3]);
  });
});

/** t_in を比べる(null は当たらない)。 */
const expectEntry = (actual: number | null, expected: number | null): void => {
  if (expected === null) expect(actual).toBeNull();
  else expect(Math.abs((actual as number) - expected)).toBeLessThanOrEqual(1e-9);
};

describe('UT-217 視線が柱に入る最初の距離 t_in を求め、カメラが中なら 0、交わらなければ当たらない', () => {
  it('UT-217 a. 柱 [2,4] × [−1,1]・z −1〜2', () => {
    const p = prismOf(rect(2, 4, -1, 1), -1, 2);
    const cases: [V3, V3, number | null][] = [
      [[0, 0, 0], [1, 0, 0], 2],
      [[0, 0, 0], [0.8, 0, 0.6], 2.5],
      [[0, 0, 0], [0.6, 0, 0.8], null],
      [[0, 0, 0], [-1, 0, 0], null],
      [[3, 0, 0], [1, 0, 0], 0],
      [[3, 0, -5], [0, 0, 1], 4],
      [[0, 0, -5], [0, 0, 1], null],
      [[3, 0, 5], [0, 0, 1], null],
    ];
    for (const [o, d, t] of cases) expectEntry(rayEntry(p, o, d), t);
  });

  it('UT-217 b. U 字', () => {
    const u: Point2[] = [
      [2, -2],
      [6, -2],
      [6, 2],
      [5, 2],
      [5, -1],
      [3, -1],
      [3, 2],
      [2, 2],
    ];
    const p = prismOf(u, -1, 1);
    const cases: [V3, V3, number | null][] = [
      [[0, 0.5, 0], [1, 0, 0], 2],
      [[4, 0.5, 0], [1, 0, 0], 1],
      [[4, 0.5, 0], [-1, 0, 0], 1],
      [[4, 0.5, 0], [0, 1, 0], null],
      [[4, 0.5, 0], [0, -1, 0], 1.5],
    ];
    for (const [o, d, t] of cases) expectEntry(rayEntry(p, o, d), t);
  });

  it('UT-217 補 辺が視線の直線に重なる・頂点に接するだけの視線も境界を含めて当てる', () => {
    const p = prismOf(rect(2, 4, -1, 1), -1, 2);
    // y = 1 の辺の上を進む(辺の上は中)。
    expectEntry(rayEntry(p, [0, 1, 0], [1, 0, 0]), 2);
    // 頂点 (2, 1) だけに接する斜めの視線。
    expectEntry(rayEntry(p, [1, 2, 0], [1, -1, 0]), 1);
  });
});

describe('UT-218 外接球の円錐は半角 asin(r / 距離)で、カメラが球の中なら全周', () => {
  const sphere = { center: [2, 0, 0] as V3, radius: 1 };
  const dirAt = (deg: number): V3 => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180), 0];

  it('UT-218 a. 距離 2・半径 1 の半角は 30° で、29.9° は中、30.1° は外', () => {
    const cone = sphereCone(sphere, [0, 0, 0]);
    expect(cone.all).toBe(false);
    if (!cone.all) expect(Math.abs(Math.acos(cone.cosHalf) - Math.PI / 6)).toBeLessThanOrEqual(1e-9);
    expect(inCone(cone, dirAt(29.9))).toBe(true);
    expect(inCone(cone, dirAt(30.1))).toBe(false);
  });

  it('UT-218 b. カメラ (2.5, 0, 0) は球の中で全周', () => {
    const cone = sphereCone(sphere, [2.5, 0, 0]);
    expect(cone.all).toBe(true);
    expect(inCone(cone, [-1, 0, 0])).toBe(true);
    expect(inCone(cone, [0, 0, 1])).toBe(true);
  });
});

describe('UT-219 自己交差は隣り合わない辺の交差・接触、隣り合う辺の重なり、長さ 0 の辺で、一直線に続く隣の辺は通す', () => {
  it('UT-219 自己交差とする集合が a・b・c・d・e と完全一致し、f・g・h は通す', () => {
    const polygons: Record<string, Point2[]> = {
      a: [
        [0, 0],
        [1, 1],
        [1, 0],
        [0, 1],
      ],
      b: [
        [0, 0],
        [4, 0],
        [4, 4],
        [2, 0],
        [0, 4],
      ],
      c: [
        [0, 0],
        [4, 0],
        [4, 4],
        [2, 0],
      ],
      d: [
        [0, 0],
        [0, 0],
        [1, 0],
        [0, 1],
      ],
      e: [
        [0, 0],
        [1, 0],
        [0, 1],
        [0, 0],
      ],
      f: [
        [0, 0],
        [2, 0],
        [4, 0],
        [4, 4],
        [0, 4],
      ],
      g: [
        [0, 0],
        [2, 0],
        [2, 1],
        [1, 1],
        [1, 2],
        [0, 2],
      ],
      h: [
        [0, 0],
        [0, 2],
        [2, 2],
        [2, 0],
      ],
    };
    const flagged = Object.entries(polygons)
      .filter(([, points]) => isSelfIntersecting(points))
      .map(([name]) => name);
    expect(flagged).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('UT-219 補 隣り合う辺だけが重なる(引き返す)3 頂点は自己交差', () => {
    expect(isSelfIntersecting([[0, 0], [4, 0], [2, 0]])).toBe(true);
    expect(isSelfIntersecting([[0, 0], [4, 0], [2, 1]])).toBe(false);
  });
});

describe('UT-220 2D マスクの rect は緯度・経度の範囲で、境界は中、lonMin > lonMax は ±180° をまたぐ', () => {
  const inside = (r: { latMin: number; latMax: number; lonMin: number; lonMax: number }, points: readonly Point2[]): number[] =>
    points.flatMap(([lat, lon], i) => (rectMaskContains(r, lat, lon) ? [i + 1] : []));

  it('UT-220 a. 緯度 5〜15・経度 10〜20', () => {
    const points: Point2[] = [
      [10, 15],
      [5, 10],
      [15, 20],
      [4.999, 15],
      [10, 20.001],
    ];
    expect(inside({ latMin: 5, latMax: 15, lonMin: 10, lonMax: 20 }, points)).toEqual([1, 2, 3]);
  });

  it('UT-220 b. 緯度 5〜15・経度 170〜−170', () => {
    const points: Point2[] = [
      [10, 180],
      [10, -180],
      [10, 175],
      [10, -175],
      [10, -170],
      [10, 0],
      [10, 169.999],
      [10, -169.999],
    ];
    expect(inside({ latMin: 5, latMax: 15, lonMin: 170, lonMax: -170 }, points)).toEqual([1, 2, 3, 4, 5]);
    expect(mask2dContains({ id: 'M1', type: 'rect', latMin: 5, latMax: 15, lonMin: 170, lonMax: -170 }, 10, 180)).toBe(true);
  });
});

const errorOf = (fn: () => unknown): { code: string; params: unknown } | null => {
  try {
    fn();
  } catch (error) {
    if (error instanceof BundleEditorError) return { code: error.code, params: error.params };
    throw error;
  }
  return null;
};

describe('UT-221 2D マスクの多角形は経度を連続にほどき、±360° の 3 点で内外を数え、極を囲めば MASK2D_ENCLOSES_POLE', () => {
  it('UT-221 a. ±180° をまたぐ多角形は誤りにならず、中の集合が 1〜3 番目', () => {
    const points: Point2[] = [
      [5, 170],
      [5, -170],
      [15, -170],
      [15, 170],
    ];
    const unwrapped = checkMask2dPolygon('M1', points);
    expect(unwrapped).toEqual([
      [5, 170],
      [5, 190],
      [15, 190],
      [15, 170],
    ]);
    const tests: Point2[] = [
      [10, -175],
      [10, 175],
      [10, 180],
      [10, 0],
      [4, 175],
    ];
    expect(tests.flatMap(([lat, lon], i) => (polygonMaskContains(unwrapped, lat, lon) ? [i + 1] : []))).toEqual([1, 2, 3]);
    expect(mask2dContains({ id: 'M1', type: 'polygon', points: unwrapped }, 10, -175)).toBe(true);
  });

  it('UT-221 b. 極を囲む・c. 蝶ネクタイは自己交差・d. 対照はどちらでもない', () => {
    expect(errorOf(() => checkMask2dPolygon('M1', [[60, 0], [60, 120], [60, -120]]))).toEqual({
      code: 'MASK2D_ENCLOSES_POLE',
      params: { id: 'M1' },
    });
    expect(errorOf(() => checkMask2dPolygon('M2', [[0, 0], [10, 10], [10, 0], [0, 10]]))).toEqual({
      code: 'MASK2D_SELF_INTERSECT',
      params: { id: 'M2' },
    });
    expect(errorOf(() => checkMask2dPolygon('M3', [[0, -10], [0, 10], [10, 0]]))).toBeNull();
    expect(enclosesPole(unwrapLongitudes([[0, -10], [0, 10], [10, 0]]))).toBe(false);
    expect(enclosesPole([])).toBe(false);
  });

  it('UT-221 補 経度の差がちょうど ±180° のときは +180° とみなす(実装に任せた扱い)', () => {
    expect(unwrapLongitudes([[0, 0], [0, 180], [0, 0]])).toEqual([
      [0, 0],
      [0, 180],
      [0, 360],
    ]);
    expect(unwrapLongitudes([[0, 0], [0, -180]])).toEqual([
      [0, 0],
      [0, 180],
    ]);
  });
});

describe('UT-222 画素の緯度経度は正距円筒は行と列から、キューブは方向から asin・atan2 で求める', () => {
  const close = (actual: readonly number[], expected: readonly number[]): void =>
    actual.forEach((v, i) => expect(Math.abs(v - (expected[i] as number))).toBeLessThanOrEqual(1e-9));

  it('UT-222 a. 正距円筒 W = 512 の画素', () => {
    close(equirectPixelLatLon(512, 256, 255, 127), [0.3515625, 0.3515625]);
    close(equirectPixelLatLon(512, 256, 0, 0), [89.6484375, 179.6484375]);
    close(equirectPixelLatLon(512, 256, 511, 255), [-89.6484375, -179.6484375]);
  });

  it('UT-222 b. キューブ N = 128 の前の面 (63, 63)・左の面 (64, 64)', () => {
    const deg = 180 / Math.PI;
    const lat = Math.asin(1 / 128 / Math.sqrt(1 + 2 / 128 ** 2)) * deg;
    close(cubePixelLatLon(128, FACE.front, 63, 63), [lat, Math.atan(1 / 128) * deg]);
    close(cubePixelLatLon(128, FACE.left, 64, 64), [-lat, 90 - Math.atan(1 / 128) * deg]);
    close(latLonOf([0, 0, 2]), [90, 0]);
  });
});

describe('UT-W65 t_in の枝: 水平な視線の z の板、鉛直な視線、負の t の切り捨て、xy の区間が空', () => {
  it('UT-W65 順に 2・当たらない・4・0・当たらない・当たらない', () => {
    const p = prismOf(rect(2, 4, -1, 1), -1, 2);
    const cases: [V3, V3, number | null][] = [
      [[0, 0, 1.5], [1, 0, 0], 2],
      [[0, 0, 3], [1, 0, 0], null],
      [[3, 0.5, -5], [0, 0, 1], 4],
      [[3, 0.5, 0], [0, 0, -1], 0],
      [[5, 0, 0], [1, 0, 0], null],
      [[0, 5, 0], [1, 0, 0], null],
    ];
    for (const [o, d, t] of cases) expectEntry(rayEntry(p, o, d), t);
  });
});

describe('UT-W66 点の内外は辺の上の判定を偶奇より先に行い、外接矩形の外は多角形を見ずに外とする', () => {
  const triangle = prismOf(
    [
      [0, 0],
      [4, 0],
      [0, 4],
    ],
    0,
    1,
  );

  it('UT-W66 a. 斜辺の上・下の辺の上・頂点はどれも中', () => {
    expect(insideIndices(triangle, [[2, 2, 0.5], [3, 0, 0.5], [4, 0, 0.5]])).toEqual([1, 2, 3]);
  });

  it('UT-W66 b. 外接矩形の外・外接矩形の中で多角形の外はどちらも外', () => {
    expect(insideIndices(triangle, [[5, 1, 0.5], [3, 3, 0.5]])).toEqual([]);
  });
});

describe('UT-W67 t_in の交点の置き場は辺の数の 2 倍まで広げ、頂点を通る視線の同じ t は 1 つとして見る', () => {
  /** 矩形 [2,4] × [−1,1] の各辺を 5 つに分けた 20 頂点の多角形(左の辺を最後に回す)。 */
  const subdivided: Point2[] = [
    ...[2, 2.4, 2.8, 3.2, 3.6].map((x): Point2 => [x, -1]),
    ...[-1, -0.6, -0.2, 0.2, 0.6].map((y): Point2 => [4, y]),
    ...[4, 3.6, 3.2, 2.8, 2.4].map((x): Point2 => [x, 1]),
    ...[1, 0.6, 0.2, -0.2, -0.6].map((y): Point2 => [2, y]),
  ];

  it('UT-W67 a. 頂点 20 の多角形(交点の置き場 16 を超える)でも、4 頂点の同じ形と同じ t_in', () => {
    expect(subdivided).toHaveLength(20);
    const big = prismOf(subdivided, -1, 2);
    const small = prismOf(rect(2, 4, -1, 1), -1, 2);
    const rays: [V3, V3, number | null][] = [
      [[0, 0, 0], [1, 0, 0], 2],
      [[3, 3, 0], [0, -1, 0], 2],
      [[3, 0, 0], [1, 0, 0], 0],
      [[0, 3, 0], [1, 0, 0], null],
    ];
    for (const [o, d, t] of rays) {
      expectEntry(rayEntry(big, o, d), t);
      expectEntry(rayEntry(small, o, d), t);
    }
  });

  it('UT-W67 b. 交点が 16 を超え、最初に入る交点が 17 番目以降に集まる並びでも t_in は最初の交点', () => {
    // 下の辺 y = 0 を 1 m ずつ 10 本に分けた長方形 [0,10] × [0,1] を (2,0) から始めて並べる: 視線 y = 0 に重なる辺 8 本の 16 個の t が先に並び、
    // 入口の左の辺 (0,1)→(0,0) と最初の 2 本は後に並ぶ。
    const comb: Point2[] = [
      ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((x): Point2 => [x, 0]),
      [10, 1],
      [0, 1],
      [0, 0],
      [1, 0],
    ];
    expectEntry(rayEntry(prismOf(comb, 0, 1), [-1, 0, 0.5], [1, 0, 0]), 1);
  });

  it('UT-W67 c. 背後の頂点を通る視線(同じ t が 2 つずつ並ぶ)は当たらず、前の頂点を通る視線はその t で当たる', () => {
    const square = prismOf(rect(0, 4, 0, 4), 0, 1);
    // (5,5) から (1,1) の向き: 交点は背後の頂点 (4,4)(t = −1)と (0,0)(t = −5)で、どちらも 2 辺から同じ t が出る。
    expectEntry(rayEntry(square, [5, 5, 0.5], [1, 1, 0]), null);
    // 逆向きは前の頂点 (4,4) で t = 1。
    expectEntry(rayEntry(square, [5, 5, 0.5], [-1, -1, 0]), 1);
  });
});

describe('計画の部品の正規化と箱(計画の担当が計画を通して確かめる)', () => {
  it('rect は反時計回りの 4 頂点、時計回りの polygon は反時計回りにそろえ、外接球は外接箱の 8 隅を含む', () => {
    const a = rectPolygon([1, 2], 2, 4, 0);
    expect(a).toEqual([
      [0, 0],
      [2, 0],
      [2, 4],
      [0, 4],
    ]);
    expect(signedArea(a)).toBeGreaterThan(0);
    const b = rectPolygon([1, 2], 2, 4, 90);
    expect(b.map(([x, y]) => [Math.round(x * 1e9) / 1e9, Math.round(y * 1e9) / 1e9])).toEqual([
      [3, 1],
      [3, 3],
      [-1, 3],
      [-1, 1],
    ]);
    const cw: Point2[] = [
      [0, 0],
      [0, 2],
      [2, 2],
      [2, 0],
    ];
    expect(toCounterClockwise(cw)).toEqual([
      [0, 0],
      [2, 0],
      [2, 2],
      [0, 2],
    ]);
    expect(toCounterClockwise([])).toEqual([]);
    const box = prismBox(a, 0, 2);
    expect(box).toEqual({ min: [0, 0, 0], max: [2, 4, 2] });
    const s = boundingSphere(box);
    for (let c = 0; c < 8; c++) {
      const p = [c & 4 ? 2 : 0, c & 2 ? 4 : 0, c & 1 ? 2 : 0];
      expect(Math.hypot(p[0]! - s.center[0], p[1]! - s.center[1], p[2]! - s.center[2])).toBeLessThanOrEqual(s.radius + 1e-12);
    }
  });

  it('箱の比較は境界を含め、回した箱は 8 隅を写した外接箱にする', () => {
    const unitBox = { min: [0, 0, 0] as V3, max: [1, 1, 1] as V3 };
    expect(boxesIntersect(unitBox, { min: [1, 0, 0], max: [2, 1, 1] })).toBe(true);
    expect(boxesIntersect(unitBox, { min: [1.000001, 0, 0], max: [2, 1, 1] })).toBe(false);
    const c = Math.SQRT1_2;
    const rotated = transformBox({ rotation: [c, -c, 0, c, c, 0, 0, 0, 1], translation: [0, 0, 0] }, unitBox);
    expect(rotated.min.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([-0.7071, 0, 0]);
    expect(rotated.max.map((v) => Math.round(v * 1e4) / 1e4)).toEqual([0.7071, 1.4142, 1]);
  });
});

// ---- 垂直のボリューム(詳細設計 §4.55。単体試験仕様 test-unit/core-vertical-volume.yml の UT-1164〜UT-1166) ----

describe('UT-1164 垂直の柱の点の内外は局所座標で 3 段に判定し、境界ちょうどは中、0.001 外は外。frame と bounds を持たない手組みの柱は今のまま水平で判定する', () => {
  const points: readonly Vec3[] = [
    [2.125, 0, 1],
    [1.75, 2, 2],
    [2, 1, 1.5],
    [2.126, 1, 1.5],
    [1.749, 1, 1.5],
    [2, 2.001, 1.5],
    [2, -0.001, 1.5],
    [2, 1, 2.001],
    [2, 1, 0.999],
  ];
  const expected = [true, true, true, false, false, false, false, false, false];

  it('UT-1164 1・2. V1 と、同じ範囲の水平の H1 の結果の列', () => {
    expect(points.map((p) => pointInPrism(normalizeVolume(V1), p))).toEqual(expected);
    expect(points.map((p) => pointInPrism(normalizeVolume(H1), p))).toEqual(expected);
  });

  it('UT-1164 3. frame と bounds を持たない手組みの柱は box で 2 段目を判定する', () => {
    const prism: Prism = {
      polygon: [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      zBottom: 0,
      zTop: 1,
      box: { min: [0, 0, 0], max: [1, 1, 1] },
    };
    expect([pointInPrism(prism, [0.5, 0.5, 0.5]), pointInPrism(prism, [1, 1, 1]), pointInPrism(prism, [1.5, 0.5, 0.5])]).toEqual([true, true, false]);
  });
});

describe('UT-1165 垂直の柱の t_in は局所座標で求め、同じ範囲の水平の柱と同じ値になる', () => {
  const rays: readonly (readonly [Vec3, Vec3])[] = [
    [[4, 1, 1.5], [-1, 0, 0]],
    [[4, 1, 1.5], [-2, 0, 0]],
    [[2, 1, 1.5], [1, 0, 0]],
    [[4, 1, 1.5], [1, 0, 0]],
    [[4, 1, 2.5], [-1, 0, 0]],
    [[4, 3, 1.5], [-1, 0, 0]],
    [[4, 1, 1.5], [-1, 0.5, 0]],
    [[4, -1, 3], [-1, 1, -1]],
  ];

  it('UT-1165 1. V1 の結果の列', () => {
    const v = normalizeVolume(V1);
    expect(rays.map(([o, d]) => rayEntry(v, o, d))).toEqual([1.875, 0.9375, 0, null, null, null, 1.875, 1.875]);
  });

  it('UT-1165 2. V1 と H1 はどちらも null か、差 1e-12 以内', () => {
    const v = normalizeVolume(V1);
    const h = normalizeVolume(H1);
    for (const [o, d] of rays) {
      const a = rayEntry(v, o, d);
      const b = rayEntry(h, o, d);
      if (a === null || b === null) expect([a, b]).toEqual([null, null]);
      else expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-12);
    }
  });
});

describe('UT-1166 垂直の柱で、局所座標の視線の w 成分が 0(面に平行)の枝と、u・v 成分が 0(法線に沿う)の枝を通す', () => {
  const v = normalizeVolume(V1);
  it('UT-1166 1. 面に平行な視線: w が範囲の中なら 1、外なら null', () => {
    expect(rayEntry(v, [2, 3, 1.5], [0, -1, 0])).toBe(1);
    expect(rayEntry(v, [2.5, 3, 1.5], [0, -1, 0])).toBeNull();
  });
  it('UT-1166 2. 法線に沿う視線: u が範囲の中なら 1.875、外なら null', () => {
    expect(rayEntry(v, [4, 1, 1.5], [-1, 0, 0])).toBe(1.875);
    expect(rayEntry(v, [4, 3, 1.5], [-1, 0, 0])).toBeNull();
  });
});

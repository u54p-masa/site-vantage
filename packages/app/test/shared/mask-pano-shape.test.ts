// パノラマの 2D マスクの形の操作(詳細設計 §73.19。単体試験仕様 test-unit/mask-7.yml の UT-9649〜UT-9655、mask-8.yml の UT-9990)。
import { describe, expect, it } from 'vitest';
import { MASK_PANO_MAX_POINTS, maskPanoProblem } from '../../src/shared/mask-pano.ts';
import {
  centerOf,
  dragMaskPano,
  lonDelta,
  maskPanoDisplayName,
  maskPanoHandles,
  nextMaskPanoNumber,
  outlineOf,
  rectFromCorners,
  rectToPolygon,
  removeVertex,
} from '../../src/shared/mask-pano-shape.ts';
import { mask2dContains, normalizeMask2dShape, unwrapLongitudes, type Mask2dShape, type Point2 } from '../../src/shared/be-core.ts';

type Rect = Extract<Mask2dShape, { type: 'rect' }>;
type Poly = Extract<Mask2dShape, { type: 'polygon' }>;
const rect = (latMin: number, latMax: number, lonMin: number, lonMax: number): Rect => ({ type: 'rect', latMin, latMax, lonMin, lonMax });
const poly = (points: Point2[]): Poly => ({ type: 'polygon', points });
const ok = (r: ReturnType<typeof dragMaskPano>): { shape: Mask2dShape; inserted?: number } => {
  if ('rejected' in r) throw new Error(`rejected: ${r.rejected}`);
  return r;
};

describe('UT-9649 rectFromCorners: 短い方の経度で矩形を作る', () => {
  it('a. 通常は小さい方が Min、継ぎ目を跨げば lonMin > lonMax', () => {
    expect(rectFromCorners([0, 10], [20, 30])).toEqual(rect(0, 20, 10, 30));
    expect(rectFromCorners([20, 30], [0, 10])).toEqual(rect(0, 20, 10, 30));
    expect(rectFromCorners([0, 175], [10, -175])).toEqual(rect(0, 10, 175, -175));
    expect(rectFromCorners([0, -175], [10, 175])).toEqual(rect(0, 10, 175, -175));
  });
  it('b. 幅が 0.2° 未満(緯度・経度)は null、0.2° ちょうどは通す', () => {
    expect(rectFromCorners([0, 0], [0.1, 10])).toBeNull();
    expect(rectFromCorners([0, 0], [10, 0.1])).toBeNull();
    expect(rectFromCorners([0, 0], [0.2, 0.2])).not.toBeNull();
  });
});

describe('UT-9650 maskPanoHandles: 並び', () => {
  it('a. 矩形は隅 0..3 と辺 0..3(辺 i は隅 i と i+1 の間)、継ぎ目を跨ぐ矩形の経度は畳む', () => {
    const hs = maskPanoHandles(rect(0, 10, 175, -175));
    expect(hs.map((h) => `${h.handle.kind}${'index' in h.handle ? h.handle.index : ''}`)).toEqual(['corner0', 'corner1', 'corner2', 'corner3', 'edge0', 'edge1', 'edge2', 'edge3']);
    expect(hs[0]!.at).toEqual([0, 175]);
    expect(hs[1]!.at).toEqual([0, -175]);
    expect(hs[2]!.at).toEqual([10, -175]);
    expect(hs[4]!.at).toEqual([0, 180]);
    expect(hs[5]!.at).toEqual([5, -175]);
  });
  it('b. 多角形は頂点と、閉じる辺を含む辺の中点(経度は短い弧)', () => {
    const hs = maskPanoHandles(poly([[0, 170], [10, -170], [0, -160]]));
    expect(hs.length).toBe(6);
    expect(hs[3]).toEqual({ handle: { kind: 'midpoint', index: 0 }, at: [5, 180] });
    expect(hs[5]!.handle).toEqual({ kind: 'midpoint', index: 2 });
    expect(hs[5]!.at[1]).toBeCloseTo(-175, 9);
  });
});

describe('UT-9651 dragMaskPano(矩形): 隅・辺・本体', () => {
  it('a. 隅のドラッグが継ぎ目を越えても幅は連続に変わる(350° にならない)', () => {
    const s = rect(0, 10, 170, -170); // 幅 20°
    const r = ok(dragMaskPano(s, { kind: 'corner', index: 2 }, [10, -170], [10, -160])); // 経度は連続(190→200)
    expect(r.shape).toEqual(rect(0, 10, 170, -160));
    expect(maskPanoProblem(r.shape)).toBeNull();
  });
  it('b. 隅を対角の向こうへ引くと幅 0.2° で止まる(反転しない)', () => {
    const s = rect(0, 10, 10, 30);
    const r = ok(dragMaskPano(s, { kind: 'corner', index: 2 }, [10, 30], [-50, -40]));
    const t = r.shape as Rect;
    expect(t.latMin).toBe(0);
    expect(t.latMax).toBeCloseTo(0.2, 9);
    expect(t.lonMin).toBe(10);
    expect(t.lonMax).toBeCloseTo(10.2, 9);
  });
  it('c. 辺を向こうへ引くと 0.2° で止まる', () => {
    const s = rect(0, 10, 10, 30);
    const e = ok(dragMaskPano(s, { kind: 'edge', index: 3 }, [5, 10], [5, 100])).shape as Rect;
    expect(e.lonMin).toBeCloseTo(29.8, 9);
    expect(e.lonMax).toBe(30);
    const e1 = ok(dragMaskPano(s, { kind: 'edge', index: 0 }, [0, 20], [100, 20])).shape as Rect;
    expect(e1.latMin).toBeCloseTo(9.8, 9);
  });
  it('d. 緯度は ±90° で止まる', () => {
    const s = rect(80, 85, 0, 10);
    expect((ok(dragMaskPano(s, { kind: 'edge', index: 2 }, [85, 5], [200, 5])).shape as Rect).latMax).toBe(90);
  });
  it('e. body は緯度を ±90° に収まる所で止め、経度は連続の差で動かして (−180, 180] に畳む', () => {
    const s = rect(70, 80, 170, 175);
    const t = ok(dragMaskPano(s, { kind: 'body' }, [75, 172], [95, 190])).shape as Rect;
    expect(t.latMax).toBe(90);
    expect(t.latMin).toBe(80);
    expect(t.lonMin).toBe(-172);
    expect(t.lonMax).toBe(-167);
  });
  it('f. 幅が 360° に届く引きは lonSpan で断る', () => {
    const s = rect(0, 10, 0, 350);
    const r = dragMaskPano(s, { kind: 'corner', index: 1 }, [0, 350], [0, 361]);
    expect(r).toEqual({ rejected: 'lonSpan' });
  });
});

describe('UT-9652 dragMaskPano(多角形): 頂点・中点・本体', () => {
  const square = poly([[0, 0], [0, 10], [10, 10], [10, 0]]);
  it('a. 頂点を動かす', () => {
    const r = ok(dragMaskPano(square, { kind: 'vertex', index: 2 }, [10, 10], [20, 15]));
    expect((r.shape as Poly).points[2]).toEqual([20, 15]);
    expect(r.inserted).toBeUndefined();
  });
  it('b. 中点は頂点を足して inserted を返す(足した点が動く)', () => {
    const r = ok(dragMaskPano(square, { kind: 'midpoint', index: 1 }, [5, 10], [15, 12]));
    expect(r.inserted).toBe(2);
    expect((r.shape as Poly).points.length).toBe(5);
    expect((r.shape as Poly).points[2]).toEqual([15, 12]);
  });
  it('c. 64 点の多角形の中点は limit', () => {
    const pts: Point2[] = Array.from({ length: MASK_PANO_MAX_POINTS }, (_, i): Point2 => [10 * Math.sin((i / MASK_PANO_MAX_POINTS) * 2 * Math.PI), 10 * Math.cos((i / MASK_PANO_MAX_POINTS) * 2 * Math.PI)]);
    expect(dragMaskPano(poly(pts), { kind: 'midpoint', index: 0 }, [0, 0], [0, 0.01])).toEqual({ rejected: 'limit' });
  });
  it('d. 蝶の形は selfIntersect', () => {
    expect(dragMaskPano(square, { kind: 'vertex', index: 2 }, [10, 10], [-5, 0.5])).toEqual({ rejected: 'selfIntersect' });
  });
  it('e. 辺の連続の経度の差が 180° に届く移動は lonSpan', () => {
    expect(dragMaskPano(square, { kind: 'vertex', index: 1 }, [0, 10], [0, 185])).toEqual({ rejected: 'lonSpan' });
    // 継ぎ目を跨いでも、隣との差が 180° 未満なら通る(経度は畳まれる)
    const near = poly([[0, 170], [0, 175], [10, 175], [10, 170]]);
    const r = ok(dragMaskPano(near, { kind: 'vertex', index: 1 }, [0, 175], [0, 190]));
    expect((r.shape as Poly).points[1]).toEqual([0, -170]);
  });
  it('f. body は緯度を ±90° で止め、経度を畳む', () => {
    const p = poly([[80, 170], [80, 178], [85, 175]]);
    const t = ok(dragMaskPano(p, { kind: 'body' }, [82, 175], [99, 190])).shape as Poly;
    expect(t.points.map((q) => q[0])).toEqual([85, 85, 90]);
    expect(t.points.map((q) => q[1])).toEqual([-175, -167, -170]);
  });
  it('g. body の結果が maskPanoProblem に外れれば rejected(極を囲む形。緯度の移動は経度の巻きを変えないので、極を囲む形が動いても pole のまま)', () => {
    const p = poly([[80, 0], [80, 120], [80, 240]]); // 北極を囲む(経度が 1 周)
    const r = dragMaskPano(p, { kind: 'body' }, [80, 0], [80, 10]);
    expect(r).toEqual({ rejected: 'pole' });
  });
});

describe('UT-9653 removeVertex・rectToPolygon', () => {
  it('a. 頂点を除く。3 点なら tooFew', () => {
    const sq = poly([[0, 0], [0, 10], [10, 10], [10, 0]]);
    expect(removeVertex(sq, 1)).toEqual(poly([[0, 0], [10, 10], [10, 0]]));
    expect(removeVertex(poly([[0, 0], [0, 10], [10, 10]]), 0)).toEqual({ rejected: 'tooFew' });
  });
  it('b. 矩形を隅 0..3 の多角形にする(継ぎ目を跨げば経度を畳む)', () => {
    expect(rectToPolygon(rect(0, 10, 175, -175))).toEqual(poly([[0, 175], [0, -175], [10, -175], [10, 175]]));
  });
});

describe('UT-9653 rectToPolygon: 幅の広い矩形でも矩形と同じ範囲(R8)', () => {
  const inside = (shape: Mask2dShape, lat: number, lon: number): boolean => mask2dContains(normalizeMask2dShape({ id: 'x', shape }), lat, lon);
  it('c. 幅 10°・179°・200°・350°(継ぎ目を跨ぐものを含む)で、格子の点の内外が矩形と多角形で一致し、多角形は問題なし', () => {
    const cases: Rect[] = [rect(0, 10, 0, 10), rect(0, 10, 0, 179), rect(0, 10, 0, -160), rect(0, 10, 100, -110), rect(-5, 20, 10, 0), rect(0, 10, -170, 170)];
    for (const r of cases) {
      const p = rectToPolygon(r) as Poly;
      expect(maskPanoProblem(p)).toBeNull();
      for (let lat = -2; lat <= 12; lat += 1) for (let lon = -179; lon <= 180; lon += 7) expect([r, lat, lon, inside(p, lat, lon)]).toEqual([r, lat, lon, inside(r, lat, lon)]);
    }
    expect((rectToPolygon(rect(0, 10, 0, -160)) as Poly).points.length).toBe(8);
    expect((rectToPolygon(rect(0, 10, 0, 90)) as Poly).points.length).toBe(4);
  });
});

describe('UT-9654 outlineOf・centerOf', () => {
  it('a. 矩形 10° × 10° は 1° おきの点を持つ閉じた線', () => {
    const o = outlineOf(rect(0, 10, 0, 10));
    expect(o.length).toBe(41);
    expect(o[0]).toEqual([0, 0]);
    expect(o[o.length - 1]).toEqual([0, 0]);
    expect(o[1]).toEqual([0, 1]);
    expect(o[10]).toEqual([0, 10]);
    expect(o[20]).toEqual([10, 10]);
    expect(o[30]).toEqual([10, 0]);
  });
  it('b. 継ぎ目を跨ぐ矩形の経度の辺は lonMin から東へ', () => {
    const o = outlineOf(rect(0, 4, 178, -178));
    expect(o.slice(0, 5).map((p) => p[1])).toEqual([178, 179, 180, -179, -178]);
  });
  it('c. 多角形の辺は短い弧で 1° ごと', () => {
    const o = outlineOf(poly([[0, 179], [0, -179], [5, 180]]));
    expect(o[0]).toEqual([0, 179]);
    expect(o[1]).toEqual([0, 180]);
    expect(o[2]).toEqual([0, -179]);
    expect(o[o.length - 1]).toEqual([0, 179]);
  });
  it('d. centerOf: 矩形は中央(継ぎ目を跨ぐ矩形は継ぎ目の側)、多角形は経度をほどいた平均', () => {
    expect(centerOf(rect(0, 10, 10, 30))).toEqual([5, 20]);
    expect(centerOf(rect(0, 10, 170, -170))).toEqual([5, 180]);
    const c = centerOf(poly([[0, 170], [0, -170], [10, -170], [10, 170]]));
    expect(c[0]).toBe(5);
    expect(Math.abs(c[1])).toBeCloseTo(180, 9);
  });
});

describe('UT-9655 名前: maskPanoDisplayName・nextMaskPanoNumber', () => {
  const t = (key: string, p?: Record<string, string | number>): string => `${key}:${p?.n}`;
  it('a. 名前があればそのまま、無ければ index + 1 の既定名', () => {
    expect(maskPanoDisplayName(0, '玄関', t)).toBe('玄関');
    expect(maskPanoDisplayName(2, undefined, t)).toBe('mask.pano.defaultName:3');
  });
  it('b. nextMaskPanoNumber は前後の空白を除いた prefix+N と同じ名前に使われていない最小の正の整数', () => {
    expect(nextMaskPanoNumber([], 'P ')).toBe(1);
    expect(nextMaskPanoNumber(['P 1', ' P 2 ', 'P 4', 'P 03', 'Q 3'], 'P ')).toBe(3);
    expect(nextMaskPanoNumber(['P 1', 'P 2', 'P 3'], 'P ')).toBe(4);
  });
});

describe('UT-9990 経度の差がちょうど 180° のときは core と同じく東(+180°)に取る。removeVertex は範囲の外の番号で形を変えない', () => {
  it('a. lonDelta は (−180, 180] で、ちょうど反対は +180', () => {
    expect(lonDelta(0, 180)).toBe(180);
    expect(lonDelta(0, -180)).toBe(180);
    expect(lonDelta(180, 0)).toBe(180);
    expect(lonDelta(10, -170)).toBe(180);
    expect(lonDelta(0, 10)).toBe(10);
    expect(lonDelta(0, -10)).toBe(-10);
    expect(lonDelta(170, -170)).toBe(20);
    expect(lonDelta(-170, 170)).toBe(-20);
  });
  it('b. centerOf の多角形の経度は core の unwrapLongitudes でほどいた平均(ちょうど −180° の差を東に取る)', () => {
    const pts: Point2[] = [[0, 90], [0, -90], [10, 0]];
    const u = unwrapLongitudes(pts);
    const mean = u.reduce((a, p) => a + p[1], 0) / u.length;
    const c = centerOf(poly(pts));
    expect(c[0]).toBeCloseTo(10 / 3, 9);
    expect(c[1]).toBeCloseTo(mean - 360 * Math.ceil((mean - 180) / 360), 9);
    expect(c[1]).toBeCloseTo(-120, 9);
  });
  it('c. 多角形の辺がちょうど 180° のとき、輪郭は core と同じく東へ回る', () => {
    const o = outlineOf(poly([[0, 0], [0, 180], [10, 90]]));
    expect(o[1]).toEqual([0, 1]);
  });
  it('d. removeVertex: 範囲の外・整数でない番号は形をそのまま返す', () => {
    const sq = poly([[0, 0], [0, 10], [10, 10], [10, 0]]);
    expect(removeVertex(sq, 4)).toBe(sq);
    expect(removeVertex(sq, -1)).toBe(sq);
    expect(removeVertex(sq, 1.5)).toBe(sq);
  });
});

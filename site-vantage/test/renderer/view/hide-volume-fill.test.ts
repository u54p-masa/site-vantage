// スペースクリアの縞の塗りの純関数 hide-volume-fill.ts(詳細設計 §62.24.2・§62.24.3・§62.24.9。単体試験仕様 test-unit/hide-volume-4.yml の UT-7250〜UT-7259・UT-7276・UT-7279)。
// 期待の座標・UV・面積は手計算の値(本体の式を通さない)。比較は単精度に合わせて 1e-6。
import { ShapeUtils } from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIDE_FILL_OPACITY,
  HIDE_FILL_PAIRS_PER_TILE,
  HIDE_FILL_STRIPE_COLORS,
  HIDE_FILL_STRIPE_WIDTH_M,
  HIDE_FILL_TEXTURE_PX,
  HIDE_FILL_TILE_M,
  drawHideStripes,
  hideFillClipped,
  hideFillFaces,
  hideSideFaces,
  hideStripeAnchor,
  type HideStripeContext,
} from '../../../src/renderer/view/hide-volume-fill.ts';
import type { HideClipPlane } from '../../../src/renderer/view/hide-volume.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';

const T = 0.4 * Math.SQRT2;
/** 姿勢 0(単体試験仕様の各パーツの先頭の注記: 姿勢を書かない形は基準の点 (0, 0, 0)・向き 0)。 */
const P0 = { origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const };
const S = { ...P0, vertices: [[1, 1], [3, 1], [3, 3], [1, 3]] as Vec2[], bottom: 1, top: 3 };
const R: Vec2[] = [[0, 0], [3, 0], [3, 1], [0, 1]];
const L = { ...P0, vertices: [[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]] as Vec2[], bottom: 0, top: 1 };
const EPS = 1e-6;

type Call = readonly [string, ...unknown[]];

/** 呼んだ順と fillStyle の代入を記録する偽の口(実物の CanvasRenderingContext2D の口から型を取る)。 */
function recorder(): { ctx: HideStripeContext; calls: Call[] } {
  const calls: Call[] = [];
  const rec =
    (name: string) =>
    (...args: unknown[]): void => {
      calls.push([name, ...args]);
    };
  const ctx = {
    set fillStyle(v: string) {
      calls.push(['fillStyle', v]);
    },
    get fillStyle(): string {
      return '';
    },
    fillRect: rec('fillRect'),
    beginPath: rec('beginPath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    closePath: rec('closePath'),
    fill: rec('fill'),
  } as unknown as HideStripeContext;
  return { ctx, calls };
}

/** 黄の組(beginPath から fill まで)の頂点の列。 */
function yellowGroups(calls: readonly Call[]): (readonly [number, number])[][] {
  const groups: (readonly [number, number])[][] = [];
  let cur: (readonly [number, number])[] | null = null;
  for (const c of calls) {
    if (c[0] === 'beginPath') cur = [];
    else if ((c[0] === 'moveTo' || c[0] === 'lineTo') && cur !== null) cur.push([c[1] as number, c[2] as number]);
    else if (c[0] === 'fill' && cur !== null) {
      groups.push(cur);
      cur = null;
    }
  }
  return groups;
}

/** 三角形の頂点の列(xyz の 9 個ずつ)の xy の面積の和。 */
function area(positions: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, bx, by, cx, cy] = [positions[i]!, positions[i + 1]!, positions[i + 3]!, positions[i + 4]!, positions[i + 6]!, positions[i + 7]!];
    sum += Math.abs((bx - ax) * (cy - ay) - (cx - ax) * (by - ay)) / 2;
  }
  return sum;
}

const triples = (a: Float32Array | number[]): number[][] => Array.from({ length: a.length / 3 }, (_, i) => [a[i * 3]!, a[i * 3 + 1]!, a[i * 3 + 2]!]);
const pairs = (a: Float32Array | number[]): number[][] => Array.from({ length: a.length / 2 }, (_, i) => [a[i * 2]!, a[i * 2 + 1]!]);
const close = (a: number, b: number): boolean => Math.abs(a - b) <= EPS;

/** 側面の配列から辺ごとの u の [始点, 終点](三角形 2 枚 = 6 頂点ずつ。並びは 始底・終底・終上・始底・終上・始上)。 */
function uSpans(uvs: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < uvs.length; i += 12) out.push([uvs[i]!, uvs[i + 2]!]);
  return out;
}

function regular(n: number): Vec2[] {
  return Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n) * 5, Math.sin((2 * Math.PI * i) / n) * 5] as Vec2);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('UT-7250 縞の定数は黄黒・幅 0.1 m・不透明度 0.3・128 px・1 枚に 2 組で、1 枚の長さは幅 × √2 × 2 × 2', () => {
  it('UT-7250 各定数', () => {
    expect(HIDE_FILL_STRIPE_COLORS).toEqual([0xffd600, 0x000000]);
    expect(HIDE_FILL_STRIPE_WIDTH_M).toBe(0.1);
    expect(HIDE_FILL_OPACITY).toBe(0.3);
    expect(HIDE_FILL_TEXTURE_PX).toBe(128);
    expect(HIDE_FILL_PAIRS_PER_TILE).toBe(2);
    expect(HIDE_FILL_TILE_M).toBeCloseTo(0.565685, 6);
    expect(HIDE_FILL_TILE_M).toBeCloseTo(T, 12);
  });
});

describe('UT-7251 drawHideStripes は黒で全体を塗ってから、x + y が帯の長さの偶数番目の区間を黄の平行四辺形で塗る', () => {
  it('UT-7251 drawHideStripes(ctx, 128)', () => {
    const { ctx, calls } = recorder();
    drawHideStripes(ctx, 128);
    expect(calls[0]).toEqual(['fillStyle', '#000000']);
    expect(calls[1]).toEqual(['fillRect', 0, 0, 128, 128]);
    expect(calls[2]).toEqual(['fillStyle', '#ffd600']);
    const rest = calls.slice(3);
    // beginPath → moveTo → lineTo × 3 → closePath → fill の組が 4 つ
    expect(rest.map((c) => c[0])).toEqual(Array.from({ length: 4 }, () => ['beginPath', 'moveTo', 'lineTo', 'lineTo', 'lineTo', 'closePath', 'fill']).flat());
    const groups = yellowGroups(calls);
    const ranges = [
      [0, 32],
      [64, 96],
      [128, 160],
      [192, 224],
    ];
    groups.forEach((g, i) => {
      for (const [x, y] of g) expect(ranges[i]!.includes(x + y)).toBe(true);
      expect(new Set(g.map(([x, y]) => x + y))).toEqual(new Set(ranges[i]));
    });
    expect(new Set(calls.map((c) => c[0]))).toEqual(new Set(['fillStyle', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'closePath', 'fill']));
  });
});

describe('UT-7252 hideStripeAnchor は原点の X・Y を T の倍数へ切り下げ、Z を見ない', () => {
  it('UT-7252 a〜e', () => {
    const at = (o: readonly [number, number, number]): number[] => [...hideStripeAnchor(o)];
    const expectClose = (got: number[], want: number[]): void => got.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
    expectClose(at([0, 0, 0]), [0, 0]);
    expectClose(at([1, -0.1, 50]), [T, -T]);
    expectClose(at([T, 2 * T, 0]), [T, 2 * T]);
    expectClose(at([T - 1e-9, 0, 0]), [0, 0]);
    expect(at([1, 1, 0])).toEqual(at([1, 1, 999]));
    expectClose(at([1, 1, 0]), [T, T]);
  });
});

describe('UT-7253 縞の描き方と原点の分岐: 区間のループの端・大きさの違い・負の座標と倍数ちょうどの切り下げ', () => {
  it('UT-7253 a. size 64 は帯の長さ 16 px で黄の組 4 つ', () => {
    const { ctx, calls } = recorder();
    drawHideStripes(ctx, 64);
    expect(calls[1]).toEqual(['fillRect', 0, 0, 64, 64]);
    const groups = yellowGroups(calls);
    expect(groups).toHaveLength(4);
    expect(new Set(groups[1]!.map(([x, y]) => x + y))).toEqual(new Set([32, 48]));
  });
  it('UT-7253 b. size 128 の最後の組は [192, 224) で、[224, 256) の組は無い', () => {
    const { ctx, calls } = recorder();
    drawHideStripes(ctx, 128);
    const groups = yellowGroups(calls);
    expect(new Set(groups.at(-1)!.map(([x, y]) => x + y))).toEqual(new Set([192, 224]));
    expect(groups.some((g) => g.some(([x, y]) => x + y === 256))).toBe(false);
  });
  it('UT-7253 c. 負の座標と倍数ちょうど', () => {
    expect(hideStripeAnchor([-T, 0, 0])[0]).toBeCloseTo(-T, 9);
    expect(hideStripeAnchor([-T - 1e-9, 0, 0])[0]).toBeCloseTo(-2 * T, 9);
    expect(hideStripeAnchor([-1e-12, 0, 0])[0]).toBeCloseTo(-T, 9);
    expect(hideStripeAnchor([0, 0, 0])[0]).toBe(0);
  });
});

describe('UT-7254 hideFillFaces は底面のみで、多角形を三角形に分けて底面の高さに置き、UV を局所の x・y と基準の点の位相の m にして群の原点によらず、上面と側面を作らない', () => {
  it('UT-7254 a. 原点 (0, 0, 0)', () => {
    const f = hideFillFaces(S, 'bottom', [0, 0, 0]);
    expect(f.bottom!.positions).toHaveLength(18);
    expect(f.bottom!.uvs).toHaveLength(12);
    const ps = triples(f.bottom!.positions);
    expect(ps.every((p) => p[2] === 1)).toBe(true);
    expect(new Set(ps.map((p) => `${p[0]},${p[1]}`))).toEqual(new Set(['1,1', '3,1', '3,3', '1,3']));
    expect(area(f.bottom!.positions)).toBeCloseTo(4, 6);
    pairs(f.bottom!.uvs).forEach((uv, i) => expect(uv).toEqual([ps[i]![0], ps[i]![1]]));
    expect(f.top).toBeNull();
    expect(f.sides).toBeNull();
    expect(f.sideCount).toBe(0);
  });
  it('UT-7254 b. 原点 (1, 1, 0.5)', () => {
    const f = hideFillFaces(S, 'bottom', [1, 1, 0.5]);
    const ps = triples(f.bottom!.positions);
    expect(new Set(ps.map((p) => `${p[0]},${p[1]},${p[2]}`))).toEqual(new Set(['0,0,0.5', '2,0,0.5', '2,2,0.5', '0,2,0.5']));
    // UV は局所の x・y と姿勢だけで決まり、群の原点によらない(a と同じ (x, y)。§62.24.3)。
    pairs(f.bottom!.uvs).forEach((uv, i) => {
      expect(close(uv[0]!, ps[i]![0]! + 1)).toBe(true);
      expect(close(uv[1]!, ps[i]![1]! + 1)).toBe(true);
    });
  });
});

describe('UT-7255 hideFillFaces は全面で、底面と同じ三角形を上面の高さに置いて UV を底面と同じにし、側面を辺ごとの長方形 1 つの配列にまとめる', () => {
  it('UT-7255 S を全面・原点 (1, 1, 0.5)', () => {
    const f = hideFillFaces(S, 'all', [1, 1, 0.5]);
    const b = hideFillFaces(S, 'bottom', [1, 1, 0.5]);
    expect(f.bottom).toEqual(b.bottom);
    const bp = triples(f.bottom!.positions);
    const tp = triples(f.top!.positions);
    expect(tp.map((p) => [p[0], p[1]])).toEqual(bp.map((p) => [p[0], p[1]]));
    expect(tp.every((p) => p[2] === 2.5)).toBe(true);
    expect(Array.from(f.top!.uvs)).toEqual(Array.from(f.bottom!.uvs));
    expect(f.sides!.positions).toHaveLength(72);
    expect(f.sides!.uvs).toHaveLength(48);
    const sp = triples(f.sides!.positions);
    expect(sp.every((p) => p[2] === 0.5 || p[2] === 2.5)).toBe(true);
    expect(sp.every((p) => p[0]! >= 0 && p[0]! <= 2 && p[1]! >= 0 && p[1]! <= 2)).toBe(true);
    expect(f.sideCount).toBe(4);
  });
});

describe('UT-7256 凹形はへこみを塗らずに三角形に分け、側面はへこみの辺にも立てる', () => {
  it('UT-7256 a・b. L 字', () => {
    const f = hideFillFaces(L, 'all', [0, 0, 0]);
    expect(f.bottom!.positions).toHaveLength(36);
    expect(area(f.bottom!.positions)).toBeCloseTo(3, 6);
    expect(f.top!.positions).toHaveLength(36);
    expect(f.sideCount).toBe(6);
    expect(f.sides!.positions).toHaveLength(108);
    const ps = triples(f.bottom!.positions);
    for (let i = 0; i < ps.length; i += 3) {
      const cx = (ps[i]![0]! + ps[i + 1]![0]! + ps[i + 2]![0]!) / 3;
      const cy = (ps[i]![1]! + ps[i + 1]![1]! + ps[i + 2]![1]!) / 3;
      const inL = cx > 0 && cy > 0 && cx < 2 && cy < 2 && !(cx > 1 && cy > 1);
      expect(inL).toBe(true);
    }
  });
});

describe('UT-7257 hideSideFaces は u を周に沿った長さの累積、v を底面からの高さにし、時計回りなら u の符号を反転する', () => {
  it('UT-7257 a. 反時計回りの R', () => {
    const s = hideSideFaces(R, 1, 3);
    expect(s.count).toBe(4);
    expect(uSpans(s.uvs)).toEqual([
      [0, 3],
      [3, 4],
      [4, 7],
      [7, 8],
    ]);
    const ps = triples(s.positions);
    pairs(s.uvs).forEach((uv, i) => expect(uv[1]).toBe(ps[i]![2] === 1 ? 0 : 2));
    expect(ps.every((p) => p[2] === 1 || p[2] === 3)).toBe(true);
    expect(ps[0]).toEqual([0, 0, 1]);
  });
  it('UT-7257 b. 時計回り', () => {
    const s = hideSideFaces([[0, 1], [3, 1], [3, 0], [0, 0]], 1, 3);
    expect(s.count).toBe(4);
    expect(uSpans(s.uvs)).toEqual([
      [-0, -3],
      [-3, -4],
      [-4, -7],
      [-7, -8],
    ]);
    const ps = triples(s.positions);
    pairs(s.uvs).forEach((uv, i) => expect(uv[1]).toBe(ps[i]![2] === 1 ? 0 : 2));
  });
});

describe('UT-7258 面の境界: 長さ 0 の辺・3 頂点未満・高さ 0・頂点の上限・自己交差', () => {
  it('UT-7258 a. 長さ 0 の辺は面を作らず u も進めない', () => {
    const s = hideSideFaces([[0, 0], [3, 0], [3, 0], [3, 1], [0, 1]], 0, 1);
    expect(s.count).toBe(4);
    expect(uSpans(s.uvs)).toEqual([
      [0, 3],
      [3, 4],
      [4, 7],
      [7, 8],
    ]);
  });
  it('UT-7258 b. 2 頂点は全部 null', () => {
    expect(hideFillFaces({ ...P0, vertices: [[0, 0], [1, 0]], bottom: 0, top: 1 }, 'all', [0, 0, 0])).toEqual({ bottom: null, top: null, sides: null, sideCount: 0 });
  });
  it('UT-7258 c. 高さ 0 は全面でも上面と側面を作らない', () => {
    const f = hideFillFaces({ ...S, top: 1 }, 'all', [0, 0, 0]);
    expect(f.bottom!.positions).toHaveLength(18);
    expect(f.top).toBeNull();
    expect(f.sides).toBeNull();
    expect(f.sideCount).toBe(0);
  });
  it('UT-7258 d. 65 角形は先頭の 64 頂点だけを使う', () => {
    const v = regular(65);
    const f = hideFillFaces({ ...P0, vertices: v, bottom: 0, top: 1 }, 'all', [0, 0, 0]);
    expect(f.bottom!.positions.length / 9).toBe(62);
    expect(f.sideCount).toBe(64);
    const [x65, y65] = v[64]!;
    const used = [...triples(f.bottom!.positions), ...triples(f.sides!.positions)];
    expect(used.some((p) => close(p[0]!, x65) && close(p[1]!, y65))).toBe(false);
  });
  it('UT-7258 e. 自己交差でも例外にしない', () => {
    expect(() => hideFillFaces({ ...P0, vertices: [[0, 0], [2, 2], [2, 0], [0, 2]], bottom: 0, top: 1 }, 'all', [0, 0, 0])).not.toThrow();
  });
});

describe('UT-7259 面の分岐: 範囲 × 高さ・三角形 0 枚・向き・長さ 0 の辺・上限の切り捨て', () => {
  it('UT-7259 a. 上面と側面を作るのは全面かつ上面 > 底面のときだけ', () => {
    const flat = { ...S, top: 1 };
    const made = [hideFillFaces(S, 'bottom', [0, 0, 0]), hideFillFaces(S, 'all', [0, 0, 0]), hideFillFaces(flat, 'bottom', [0, 0, 0]), hideFillFaces(flat, 'all', [0, 0, 0])].map((f) => f.top !== null && f.sides !== null);
    expect(made).toEqual([false, true, false, false]);
  });
  it('UT-7259 b. 三角形分割が 0 枚なら底面と上面は null(側面は辺から立てる)', () => {
    vi.spyOn(ShapeUtils, 'triangulateShape').mockReturnValue([]);
    const f = hideFillFaces(S, 'all', [0, 0, 0]);
    expect(f.bottom).toBeNull();
    expect(f.top).toBeNull();
    expect(f.sideCount).toBe(4);
  });
  it('UT-7259 c. 向きで u の符号が逆', () => {
    const ccw = uSpans(hideSideFaces(R, 1, 3).uvs);
    const cw = uSpans(hideSideFaces([[0, 1], [3, 1], [3, 0], [0, 0]], 1, 3).uvs);
    expect(cw.map(([a, b]) => [-a, -b])).toEqual(ccw.map(([a, b]) => [a + 0, b]));
  });
  it('UT-7259 d. 長さ 0 の辺の有無で count と u が同じ', () => {
    const a = hideSideFaces([[0, 0], [3, 0], [3, 0], [3, 1], [0, 1]], 0, 1);
    const b = hideSideFaces(R, 0, 1);
    expect(a.count).toBe(b.count);
    expect(a.uvs).toEqual(b.uvs);
  });
  it('UT-7259 e. 64 頂点ちょうどと 65 頂点', () => {
    const f64 = hideFillFaces({ ...P0, vertices: regular(64), bottom: 0, top: 1 }, 'all', [0, 0, 0]);
    const v65 = regular(65);
    const f65 = hideFillFaces({ ...P0, vertices: v65, bottom: 0, top: 1 }, 'all', [0, 0, 0]);
    const head = hideFillFaces({ ...P0, vertices: v65.slice(0, 64), bottom: 0, top: 1 }, 'all', [0, 0, 0]);
    expect(f64.sideCount).toBe(64);
    expect(f64.bottom!.positions.length / 9).toBe(62);
    expect(f65.sideCount).toBe(64);
    expect(f65).toEqual(head);
  });
  it('UT-7259 f. hideSideFaces は 3 頂点未満で空、全面でも辺が全部長さ 0 なら側面の配列は null', () => {
    expect(hideSideFaces([[0, 0], [1, 0]], 0, 1)).toEqual({ positions: [], uvs: [], count: 0 });
    const f = hideFillFaces({ ...P0, vertices: [[1, 1], [1, 1], [1, 1]], bottom: 0, top: 1 }, 'all', [0, 0, 0]);
    expect(f.sideCount).toBe(0);
    expect(f.sides).toBeNull();
  });
});

const Q = { ...P0, vertices: [[0, 0], [2, 0], [2, 2], [0, 2]] as Vec2[], bottom: 0, top: 1 };
const clipped = (planes: HideClipPlane[]): boolean => hideFillClipped(Q, planes);

describe('UT-7276 hideFillClipped はどれか 1 枚の平面の残さない側に底面と上面の頂点が全部入るときだけ真', () => {
  it('UT-7276 a〜g', () => {
    expect(clipped([])).toBe(false);
    expect(clipped([[1, 0, 0, -5]])).toBe(true);
    expect(clipped([[1, 0, 0, -2]])).toBe(false);
    expect(clipped([[1, 0, 0, -2.001]])).toBe(true);
    expect(clipped([[0, 0, 1, -0.5]])).toBe(false);
    expect(clipped([[0, 0, 1, -1.5]])).toBe(true);
    // 平面の交わりの外だが、どの 1 枚の外にも収まらない(既知の制約)
    expect(
      clipped([
        [1, 0, 0, -1],
        [-1, 0, 0, 0.5],
      ]),
    ).toBe(false);
    expect(
      clipped([
        [0, 0, 1, 10],
        [1, 0, 0, -5],
      ]),
    ).toBe(true);
  });
});

describe('UT-7279 切り取りの数え方の分岐: 平面のループの 1 枚目・2 枚目・どれも外さない・頂点の途中・底面だけ残す側', () => {
  it('UT-7279 a〜e', () => {
    expect(
      clipped([
        [1, 0, 0, -5],
        [1, 0, 0, 10],
      ]),
    ).toBe(true);
    expect(
      clipped([
        [1, 0, 0, 10],
        [1, 0, 0, -5],
      ]),
    ).toBe(true);
    expect(
      clipped([
        [1, 0, 0, 10],
        [0, 1, 0, 10],
      ]),
    ).toBe(false);
    expect(clipped([[1, 0, 0, -1]])).toBe(false);
    expect(clipped([[0, 0, -1, 0.5]])).toBe(false);
  });
  it('UT-7279 f. 頂点が無い項目は数えないことにしない(偽)', () => {
    expect(hideFillClipped({ ...P0, vertices: [], bottom: 0, top: 1 }, [[1, 0, 0, -5]])).toBe(false);
  });
});

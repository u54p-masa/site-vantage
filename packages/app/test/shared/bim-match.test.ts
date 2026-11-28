// shared/bim-match.ts(詳細設計 §18.4.2、機能設計 §17.10.3)。部材は §18.2.1 の形を直接組み、期待値は手計算か解析解。
// 試験ベクトルは join(process.cwd(), 'inference/tests/vectors/bim-match.json')(pytest の側と同じファイル)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { BimKind, BimShape, ColumnParams, PipeParams, SlabParams, Vec2Tuple, WallParams } from '../../src/shared/bim-api.ts';
import { inRange, memberBox, polygonOverlapArea, sameMember } from '../../src/shared/bim-match.ts';

const FAR: readonly [number, number] = [1e6, -1e6];
const DEG = Math.PI / 180;

const wall = (start: Vec2Tuple, end: Vec2Tuple, thickness = 0.15): BimShape => ({ kind: 'wall', params: { start, end, thickness, bottom: 0, top: 3, openings: [] } satisfies WallParams });
const sq = (x0: number, y0: number, s: number): Vec2Tuple[] => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
const slab = (kind: 'floor' | 'ceiling', outline: Vec2Tuple[], height = 2.8, thickness = 0.2): BimShape => ({ kind, params: { outline, height, thickness } satisfies SlabParams });
const circle = (x: number, y: number, diameter = 0.35): BimShape => ({ kind: 'column', params: { position: [x, y], section: { shape: 'circle', diameter }, bottom: 0, top: 3 } satisfies ColumnParams });
const rect = (x: number, y: number, w = 0.4, angle = 0): BimShape => ({ kind: 'column', params: { position: [x, y], section: { shape: 'rect', width: w, depth: w, angle }, bottom: 0, top: 3 } satisfies ColumnParams });
const pipe = (axis: [number, number, number][], d: number): BimShape => ({ kind: 'pipe', params: { axis, diameters: axis.slice(1).map(() => d) } satisfies PipeParams });

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)));

/** 中点の周りに回した壁。 */
const rotatedWall = (deg: number, len = 4, t = 0.15): BimShape => {
  const c = Math.cos(deg * DEG);
  const s = Math.sin(deg * DEG);
  return wall([2 - (len / 2) * c, -(len / 2) * s], [2 + (len / 2) * c, (len / 2) * s], t);
};

const symmetric = (a: BimShape | { kind: string }, b: BimShape | { kind: string }): boolean => {
  const r = sameMember(a, b);
  expect(sameMember(b, a)).toBe(r);
  return r;
};

describe('UT-2215 memberBox は種類ごとの形の軸にそろえた箱', () => {
  it('a 軸に沿う壁', () => {
    const b = memberBox(wall([0, 0], [4, 0], 0.2));
    close([...b.min, ...b.max], [0, -0.1, 0, 4, 0.1, 3]);
  });
  it('b 45° の壁は基準線を ±0.1 広げた矩形の外接箱', () => {
    const b = memberBox(wall([0, 0], [3, 3], 0.2));
    const d = 0.1 / Math.SQRT2;
    close([...b.min, ...b.max], [-d, -d, 0, 3 + d, 3 + d, 3]);
  });
  it('c 床は z [2.6, 2.8]、天井は z [2.8, 3.0]', () => {
    const f = memberBox(slab('floor', sq(0, 0, 2)));
    const c = memberBox(slab('ceiling', sq(0, 0, 2)));
    close([...f.min, ...f.max], [0, 0, 2.6, 2, 2, 2.8]);
    close([...c.min, ...c.max], [0, 0, 2.8, 2, 2, 3.0]);
  });
  it('d 0.4 角を 45° 回した角柱は半幅 0.2√2、径 0.35 の丸柱は半径 0.175', () => {
    const r = memberBox(rect(0, 0, 0.4, 45 * DEG));
    const h = 0.2 * Math.SQRT2;
    close([...r.min, ...r.max], [-h, -h, 0, h, h, 3]);
    const c = memberBox(circle(0, 0, 0.35));
    close([...c.min, ...c.max], [-0.175, -0.175, 0, 0.175, 0.175, 3]);
  });
  it('e 外径 0.1 の配管', () => {
    const b = memberBox(pipe([[0, 0, 2.5], [4, 0, 2.5], [4, 3, 2.5]], 0.1));
    close([...b.min, ...b.max], [-0.05, -0.05, 2.45, 4.05, 3.05, 2.55]);
  });
});

describe('UT-2216 inRange は箱の中心が回した範囲の箱の中(境を含む)', () => {
  const yaw = 45 * DEG;
  const range = (o: readonly [number, number] = [0, 0]) => ({ center: [o[0], o[1], 1] as const, size: [4, 2, 2] as const, yaw });
  // 柱の箱の中心は (位置, (bottom + top)/2)。局所の (lx, ly, lz) をサイトへ移して置く。
  const columnAt = (lx: number, ly: number, lz: number, o: readonly [number, number]): BimShape => {
    const x = o[0] + lx * Math.cos(yaw) - ly * Math.sin(yaw);
    const y = o[1] + lx * Math.sin(yaw) + ly * Math.cos(yaw);
    return { kind: 'column', params: { position: [x, y], section: { shape: 'circle', diameter: 0.2 }, bottom: 1 + lz - 0.5, top: 1 + lz + 0.5 } };
  };
  for (const o of [[0, 0], FAR] as const) {
    it(`近い・遠い座標 (${o[0]}, ${o[1]})`, () => {
      expect(inRange(columnAt(1.999, 0, 0, o), range(o))).toBe(true);
      expect(inRange(columnAt(2, 0, 0, o), range(o))).toBe(true);
      expect(inRange(columnAt(2.001, 0, 0, o), range(o))).toBe(false);
      expect(inRange(columnAt(0, 1, 1, o), range(o))).toBe(true);
    });
  }
});

describe('UT-8603 inRange は床を上面、天井を下面(点を当てた面)の高さで判定する', () => {
  // 階の範囲: 床の高さ 0 − 0.05 から上端 2.8 + 0.05 まで(機能設計 §17.4.1)。
  const range = { center: [1, 1, 1.4] as const, size: [10, 10, 2.9] as const, yaw: 0 };
  it('a 範囲の下端に近い床は、厚みの箱の中心が下端より下でも中', () => {
    expect(inRange(slab('floor', sq(0, 0, 2), 0, 0.2), range)).toBe(true);
    expect(inRange(slab('floor', sq(0, 0, 2), -0.05, 0.3), range)).toBe(true);
  });
  it('b 範囲の上端に近い天井は、厚みの箱の中心が上端より上でも中', () => {
    expect(inRange(slab('ceiling', sq(0, 0, 2), 2.8, 0.2), range)).toBe(true);
    expect(inRange(slab('ceiling', sq(0, 0, 2), 2.85, 0.3), range)).toBe(true);
  });
  it('c 面が範囲の外の床・天井は外', () => {
    expect(inRange(slab('floor', sq(0, 0, 2), -0.051, 0.2), range)).toBe(false);
    expect(inRange(slab('ceiling', sq(0, 0, 2), 2.851, 0.2), range)).toBe(false);
    // 下の階の天井(下面が下端より下、厚みが範囲へ食い込む)は外。
    expect(inRange(slab('ceiling', sq(0, 0, 2), -0.25, 0.25), range)).toBe(false);
  });
  it('d 遠い座標でも同じ', () => {
    const far = { ...range, center: [FAR[0] + 1, FAR[1] + 1, 1.4] as const };
    const sqFar = sq(FAR[0], FAR[1], 2);
    expect(inRange(slab('floor', sqFar, 0, 0.2), far)).toBe(true);
    expect(inRange(slab('ceiling', sqFar, 2.8, 0.2), far)).toBe(true);
    expect(inRange(slab('floor', sqFar, -0.051, 0.2), far)).toBe(false);
  });
});

describe('UT-2217 壁の同じ部材は 5° 以内で平行・距離 max(厚み/2, 0.1 m) 以内・短いほうの 50% 以上の重なり', () => {
  const base = wall([0, 0], [4, 0], 0.15);
  it('a 4.9° は同じ、5.1° は同じでない', () => {
    expect(symmetric(base, rotatedWall(4.9))).toBe(true);
    expect(symmetric(base, rotatedWall(5.1))).toBe(false);
  });
  it('b y を 0.1 ずらすと同じ、0.101 は同じでない', () => {
    expect(symmetric(base, wall([0, 0.1], [4, 0.1]))).toBe(true);
    expect(symmetric(base, wall([0, 0.101], [4, 0.101]))).toBe(false);
  });
  it('c 厚み 0.4 で 0.2 は同じ、0.201 は同じでない', () => {
    const thick = wall([0, 0], [4, 0], 0.4);
    expect(symmetric(thick, wall([0, 0.2], [4, 0.2], 0.4))).toBe(true);
    expect(symmetric(thick, wall([0, 0.201], [4, 0.201], 0.4))).toBe(false);
  });
  it('d 重なり 2.0 は同じ、1.999 は同じでない', () => {
    expect(symmetric(base, wall([2, 0], [6, 0]))).toBe(true);
    expect(symmetric(base, wall([2.001, 0], [6.001, 0]))).toBe(false);
  });
  it('e 床・f オブジェクトは同じでない', () => {
    expect(symmetric(base, slab('floor', sq(0, -1, 4)))).toBe(false);
    expect(symmetric(base, { kind: 'object' })).toBe(false);
  });
});

describe('UT-2218 床と天井・柱・配管の同じ部材の条件', () => {
  it('a 床の高さの差 0.05 と重なり 50% は同じ、0.051 と 2.1 ずらしは同じでない', () => {
    const f = slab('floor', sq(0, 0, 4), 0);
    expect(symmetric(f, slab('floor', sq(0, 0, 4), 0.05))).toBe(true);
    expect(symmetric(f, slab('floor', sq(0, 0, 4), 0.051))).toBe(false);
    expect(symmetric(f, slab('floor', sq(2, 0, 4), 0))).toBe(true);
    expect(symmetric(f, slab('floor', sq(2.1, 0, 4), 0))).toBe(false);
  });
  it('b 床と同じ輪郭の天井は種類が違う', () => {
    expect(symmetric(slab('floor', sq(0, 0, 4)), slab('ceiling', sq(0, 0, 4)))).toBe(false);
  });
  it('c 丸柱どうしの距離 0.1 は同じ、0.101 と丸柱と角柱は同じでない', () => {
    expect(symmetric(circle(0, 0), circle(0.1, 0))).toBe(true);
    expect(symmetric(circle(0, 0), circle(0.101, 0))).toBe(false);
    expect(symmetric(circle(0, 0), rect(0, 0))).toBe(false);
  });
  it('d 配管は区間のどれかが条件を満たせば同じ', () => {
    const p = pipe([[0, 0, 2.5], [4, 0, 2.5], [4, 4, 2.5]], 0.1);
    expect(symmetric(p, pipe([[0, 0.1, 2.5], [4, 0.1, 2.5], [9, 9, 9]], 0.1))).toBe(true);
    expect(symmetric(p, pipe([[0, 0.101, 2.5], [4, 0.101, 2.5], [9, 9, 9]], 0.1))).toBe(false);
    const thin = pipe([[0, 0, 2.5], [4, 0, 2.5]], 0.01);
    expect(symmetric(thin, pipe([[0, 0.02, 2.5], [4, 0.02, 2.5]], 0.01))).toBe(true);
  });
});

const perimeter = (p: readonly Vec2Tuple[]): number => p.reduce((s, a, i) => s + Math.hypot(p[(i + 1) % p.length]![0] - a[0], p[(i + 1) % p.length]![1] - a[1]), 0);
const L: Vec2Tuple[] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];

describe('UT-2219 polygonOverlapArea は格子で求め、誤差が格子の一辺 × 周の長さ以内', () => {
  const within = (a: Vec2Tuple[], b: Vec2Tuple[], expected: number, cell = 0.02): void => {
    const tol = cell * Math.min(perimeter(a), perimeter(b));
    expect(Math.abs(polygonOverlapArea(a, b) - expected)).toBeLessThanOrEqual(tol);
  };
  it('a [0,4]² と [2,6]² は 4', () => within(sq(0, 0, 4), sq(2, 2, 4), 4));
  it('b L 字と [0,4]² は 7', () => within(L, sq(0, 0, 4), 7));
  it('c 離れた 2 つは 0', () => expect(polygonOverlapArea(sq(0, 0, 1), sq(5, 5, 1))).toBe(0));
  it('d [0,1]² を含む [−1,2]² は 1', () => within(sq(0, 0, 1), sq(-1, -1, 3), 1));
  it('e 100 m 四方どうしの半分の重なりは 5,000(格子の一辺 √(5,000 ÷ 250,000))', () => within(sq(0, 0, 100), sq(50, 0, 100), 5000, Math.sqrt(5000 / 250_000)));
});

describe('UT-W1202 polygonOverlapArea の早期の 0 と格子の一辺の 2 つの分岐', () => {
  it('a 外接矩形が辺で接するだけなら 0', () => expect(polygonOverlapArea(sq(0, 0, 1), sq(1, 0, 1))).toBe(0));
  it('b 100 m² 未満と超の両方の分岐が誤差の内', () => {
    const small = polygonOverlapArea(sq(0, 0, 9), sq(0, 0, 9));
    expect(Math.abs(small - 81)).toBeLessThanOrEqual(0.02 * 36);
    const big = polygonOverlapArea(sq(0, 0, 30), sq(0, 0, 30));
    expect(Math.abs(big - 900)).toBeLessThanOrEqual(Math.sqrt(900 / 250_000) * 120);
  });
  it('c 凹の輪郭の凹みにだけ他方が入る組は 0 に誤差の内', () => {
    const v = polygonOverlapArea(L, sq(2, 2, 1.5));
    expect(v).toBeLessThanOrEqual(0.02 * perimeter(sq(2, 2, 1.5)));
  });
});

interface MatchVector {
  readonly name?: string;
  readonly a: BimShape;
  readonly b: BimShape;
  readonly same: boolean;
}

describe('UT-2220 bim-match.json の全部の対で sameMember が期待と一致する(TS の側)', () => {
  it('全件一致し、5 種類と真偽の両方を含む', () => {
    const raw = JSON.parse(readFileSync(join(process.cwd(), 'inference/tests/vectors/bim-match.json'), 'utf8')) as { readonly pairs: readonly MatchVector[] };
    const kinds = new Set<BimKind>();
    const outcomes = new Set<boolean>();
    for (const p of raw.pairs) {
      expect({ name: p.name, same: sameMember(p.a, p.b) }).toEqual({ name: p.name, same: p.same });
      kinds.add(p.a.kind);
      outcomes.add(p.same);
    }
    expect(kinds).toEqual(new Set(['wall', 'floor', 'ceiling', 'column', 'pipe']));
    expect(outcomes).toEqual(new Set([true, false]));
  });
});

// 体積の worker の状態(詳細設計 §11.3.3・§11.3.4・§11.5)と精度(§11.13・要件 §4.5)。期待値は手計算か解析解。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { BaseCondition, Ceiling } from '../../../src/renderer/volume/base-surface.ts';
import { translate, type Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { quantile } from '../../../src/renderer/volume/quantile.ts';
import { VolumeAccumulator, type VolumeComputed } from '../../../src/renderer/volume/volume-accumulator.ts';
import { computeOrigin, gridSpec } from '../../../src/renderer/volume/volume-grid.ts';
import {
  BOX_HEIGHT,
  BOX_VOLUME,
  CONE_HEIGHT,
  CONE_VOLUME,
  FAR_PLACEMENT,
  HOLE_RADIUS,
  IDENTITY,
  ROOF_CEILING,
  ROOF_HALF,
  ROOF_Z,
  boxScene,
  coneScene,
  holeScene,
  placeScene,
  placement,
  roofScene,
  shapeCloud,
  type Placement,
  type ShapeScene,
} from '../../../e2e/fake-ivion/shapes.ts';
import { runShape } from './shape-pipeline.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const SQUARE: Vec2[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

function acc(base: BaseCondition, ceiling: Ceiling = null, poly: Vec2[] = SQUARE, cs = 0.5, maxBytes = 1e9): VolumeAccumulator {
  return new VolumeAccumulator({ origin: [0, 0, 0], polygon: poly, grid: gridSpec(poly, cs), base, ceiling, matrices: [I12], maxBytes });
}

const add = (a: VolumeAccumulator, pts: readonly (readonly [number, number, number])[]): number | null => a.addNode(0, [0, 0, 0], pts.length, Float32Array.from(pts.flat()));

const ok = (a: VolumeAccumulator): VolumeComputed => {
  const r = a.finish();
  if (!r.ok) throw new Error(`failed ${r.reason}`);
  return r.value;
};

/** (x, y) の格子の番号(SQUARE・格子 0.5)。 */
const cellAt = (x: number, y: number, cols = 20): number => Math.floor(y / 0.5) * cols + Math.floor(x / 0.5);

/** UT-910 の点: 内の 3 点と、頂点の円(ポリゴンの外の側)の候補。 */
function ut910Points(allVertices: boolean): [number, number, number][] {
  const pts: [number, number, number][] = [
    [2.25, 5.25, 3.9],
    [5.25, 5.25, 4.0],
    [7.25, 5.25, 4.5],
  ];
  const corners = allVertices ? SQUARE : [SQUARE[0]!];
  for (const [cx, cy] of corners) {
    const dx = cx === 0 ? -0.1 : 0.1;
    const dy = cy === 0 ? -0.1 : 0.1;
    for (const z of [0, 1, 2, ...Array<number>(22).fill(5), ...Array<number>(30).fill(9)]) pts.push([cx + dx, cy + dy, z]);
  }
  return pts;
}

describe('UT-910 高さの上限は none・site・base の 3 通りで、境界ちょうどの点は使う', () => {
  it('a. 上限なし', () => {
    const a = acc({ kind: 'horizontal', height: 0 });
    add(a, ut910Points(false));
    const r = ok(a);
    expect([r.top[cellAt(2.25, 5.25)], r.top[cellAt(5.25, 5.25)], r.top[cellAt(7.25, 5.25)]]).toEqual([Math.fround(3.9), 4, 4.5]);
    expect(r.plane.c).toBe(0);
  });
  it.each([
    ['b. site z 4', { kind: 'horizontal', height: 0 }, { ref: 'site', z: 4 }],
    ['c. 水平面 1 と base 3', { kind: 'horizontal', height: 1 }, { ref: 'base', height: 3 }],
  ] as [string, BaseCondition, Ceiling][])('%s', (name, base, ceiling) => {
    const a = acc(base, ceiling);
    add(a, ut910Points(false));
    const r = ok(a);
    expect(r.top[cellAt(5.25, 5.25)]).toBe(4);
    expect(r.filled[cellAt(7.25, 5.25)]).toBe(1);
    expect(r.top[cellAt(7.25, 5.25)]).not.toBe(4.5);
    expect(r.excluded).toBe(1);
    if (name.startsWith('b')) expect(r.vertexZ[0]).toBe(0);
  });
});

describe('UT-911 底面が頂点の高さで決まる base の上限は、仮の底面 → 頂点の求め直し 1 回 → 確定の底面で格子を落とす順', () => {
  it.each([
    ['a. 頂点の面', { kind: 'surface' }],
    ['b. 最も低い頂点', { kind: 'horizontal', height: null }],
  ] as [string, BaseCondition][])('%s', (_n, base) => {
    const a = acc(base, { ref: 'base', height: 2 });
    add(a, ut910Points(true));
    const r = ok(a);
    expect(r.vertexZ).toEqual([2, 2, 2, 2]);
    expect(r.plane.a).toBeCloseTo(0, 12);
    expect(r.plane.b).toBeCloseTo(0, 12);
    expect(r.plane.c).toBeCloseTo(2, 12);
    expect(r.top[cellAt(2.25, 5.25)]).toBe(Math.fround(3.9));
    expect(r.top[cellAt(5.25, 5.25)]).toBe(4);
    expect(r.filled[cellAt(7.25, 5.25)]).toBe(1);
    expect(r.excluded).toBe(1);
  });
});

describe('UT-912 上限で候補や点が無くなれば失敗し、数える量は落とした後の点', () => {
  const corners = (z: number, skipBelowFor = -1): [number, number, number][] =>
    SQUARE.flatMap(([cx, cy], v) => {
      const p: [number, number, number] = [cx + (cx === 0 ? -0.1 : 0.1), cy + (cy === 0 ? -0.1 : 0.1), v === skipBelowFor ? 9 : z];
      return [p];
    });
  it('a. 頂点 1 の円の点がすべて上限より上', () => {
    const a = acc({ kind: 'surface' }, { ref: 'site', z: 4 });
    add(a, [...corners(0, 1), [5, 5, 1]]);
    expect(a.finish()).toEqual({ ok: false, reason: 'vertexNoPoints', vertex: 1 });
  });
  it('b. 内の点がすべて上限より上', () => {
    const a = acc({ kind: 'surface' }, { ref: 'site', z: 4 });
    add(a, [...corners(0), [5, 5, 6], [6, 6, 7]]);
    expect(a.finish()).toEqual({ ok: false, reason: 'noPoints' });
  });
  it('c. 内の 10 点のうち 3 点が上限より上で、点のある格子が 1 つ減る', () => {
    const a = acc({ kind: 'surface' }, { ref: 'site', z: 4 });
    const inside: [number, number, number][] = [...Array.from({ length: 7 }, (_, i): [number, number, number] => [5.25, 5.25, 1 + i * 0.1]), [8.25, 8.25, 5], [8.25, 8.25, 6], [8.25, 8.25, 7]];
    add(a, [...corners(0), ...inside]);
    const r = ok(a);
    expect(r.points).toBe(7);
    expect(r.excluded).toBe(3);
    expect(r.maxHeight).toBeCloseTo(Math.fround(1.6), 6);
    // 点のある格子は 1 つ、使う格子は 400。
    expect(r.filledRatio).toBeCloseTo(399 / 400, 12);
  });
});

describe('UT-914 点はポリゴンの内なら格子へ、頂点の円の内なら内外によらず頂点の候補へ、どちらでもなければ捨てる', () => {
  it('a〜e', () => {
    const a = acc({ kind: 'surface' });
    const inside = add(a, [
      [5, 5, 1],
      [0.1, 0.1, 2],
      [-0.1, -0.1, 3],
      [5, 0, 4],
      [-1, 5, 5],
    ]);
    expect(inside).toBe(3);
    expect([...a.candidates(0)].sort()).toEqual([2, 3]);
    for (const v of [1, 2, 3]) expect(a.candidates(v)).toHaveLength(0);
  });
});

describe('UT-915 格子の上面は格子の点の z の上位 5% の値', () => {
  it('A 19・B 3・C 20', () => {
    const a = acc({ kind: 'horizontal', height: 0 });
    const shuffle = <T>(xs: T[]): T[] => xs.map((x, i) => [x, (i * 7919) % 101] as const).sort((p, q) => p[1] - q[1]).map((p) => p[0]);
    const pts: [number, number, number][] = shuffle([
      ...Array.from({ length: 20 }, (_, i): [number, number, number] => [2.25, 2.25, i + 1]),
      [5.25, 5.25, 3],
      ...Array.from({ length: 21 }, (_, i): [number, number, number] => [7.25, 7.25, i + 1]),
    ]);
    add(a, pts);
    const r = ok(a);
    expect([r.top[cellAt(2.25, 2.25)], r.top[cellAt(5.25, 5.25)], r.top[cellAt(7.25, 7.25)]]).toEqual([19, 3, 20]);
  });
});

describe('UT-921 点のサイト座標は nodeMin と 12 項の行列を倍精度で当て、three を通さない', () => {
  it('手で解いたサイト座標と一致し、volume/ に three の import が無い', () => {
    const m: AffineMatrix12 = [0, -1, 0, 1_000_000, 1, 0, 0, 2_000_000, 0, 0, 1, 100];
    const site = [993_210.625, 2_012_345.5, 105.0];
    const poly: Vec2[] = [
      [site[0]! - 1, site[1]! - 1],
      [site[0]! + 1, site[1]! - 1],
      [site[0]! + 1, site[1]! + 1],
      [site[0]! - 1, site[1]! + 1],
    ];
    const origin = computeOrigin(poly, 0.1, [], 100);
    const rel = translate(poly, origin[0], origin[1]);
    const grid = gridSpec(rel, 0.1);
    const a = new VolumeAccumulator({ origin, polygon: rel, grid, base: { kind: 'horizontal', height: 0 }, ceiling: null, matrices: [m], maxBytes: 1e9 });
    expect(a.addNode(0, [12_345.125, 6_789.25, 3.5], 1, Float32Array.of(0.375, 0.125, 1.5))).toBe(1);
    const r = ok(a);
    const col = Math.floor((site[0]! - origin[0] - grid.x0) / 0.1);
    const row = Math.floor((site[1]! - origin[1] - grid.y0) / 0.1);
    expect(r.filled[row * grid.cols + col]).toBe(0);
    expect(r.top[row * grid.cols + col]).toBe(site[2]! - origin[2]);
    const dir = join(process.cwd(), 'src/renderer/volume');
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), 'utf8'), f).not.toMatch(/from 'three'/);
  });
});

/** 精度のケース(shapes.ts を Potree 2 に組み、製品の復号で読んで集計する)。 */
function measure(scene: ShapeScene, place: Placement = IDENTITY, ceiling: Ceiling = null): VolumeComputed {
  const placed = place === IDENTITY ? scene : placeScene(scene, place);
  const sc = shapeCloud(placed, place, { proxies: ['r0', 'r4', 'r12', 'r63'] });
  const r = runShape(sc, placed.polygon, { ceiling });
  if (!r.outcome.ok) throw new Error(`failed ${r.outcome.reason}`);
  return r.outcome.value;
}

const within = (v: number, truth: number): void => {
  expect(v).toBeGreaterThanOrEqual(truth * 0.98);
  expect(v).toBeLessThanOrEqual(truth * 1.02);
};

describe('精度(要件 §4.5)', { timeout: 120_000 }, () => {
  it('UT-922 精度: 格子に揃えた箱の盛りが 800 m³ の ±2%', () => {
    const r = measure(boxScene(0));
    within(r.fill, BOX_VOLUME);
    expect(r.cut).toBeLessThanOrEqual(0.01);
    expect(Math.abs(r.maxHeight - BOX_HEIGHT)).toBeLessThanOrEqual(1e-4);
    expect(r.filledRatio).toBe(0);
    for (const z of r.vertexZ) expect(Math.abs(z!)).toBeLessThanOrEqual(1e-4);
  });

  it('UT-923 精度: 30° 傾けた箱の盛りが 800 m³ の ±2%', () => {
    const r = measure(boxScene(30));
    within(r.fill, BOX_VOLUME);
    expect(r.cut).toBeLessThanOrEqual(0.01);
  });

  it('UT-924 精度: 円錐の盛りが 314.16 m³ の ±2%', () => {
    const r = measure(coneScene(1));
    within(r.fill, CONE_VOLUME);
    expect(r.maxHeight).toBeLessThanOrEqual(CONE_HEIGHT + 1e-4);
    expect(r.maxHeight).toBeGreaterThanOrEqual(2.9);
  });

  it('UT-925 精度: 逆さの円錐の穴の掘りが 314.16 m³ の ±2%', () => {
    const r = measure(coneScene(-1));
    within(r.cut, CONE_VOLUME);
    expect(r.fill).toBeLessThanOrEqual(0.01);
  });

  it('UT-926 精度: 上面の点を抜いた箱は補って求まり、補った割合が出る', () => {
    const scene = holeScene();
    const r = measure(scene);
    within(r.fill, BOX_VOLUME);
    const expected = (Math.PI * HOLE_RADIUS ** 2) / r.area;
    expect(r.filledRatio).toBeGreaterThan(0);
    expect(r.filledRatio).toBeGreaterThanOrEqual(expected * 0.5);
    expect(r.filledRatio).toBeLessThanOrEqual(expected * 1.5);
  });

  it('UT-927 精度: 上限より上の板は、上限を底面からでもサイトの座標の高さでも指定すると数えない', () => {
    const scene = roofScene();
    const free = measure(scene);
    const base = measure(scene, IDENTITY, { ref: 'base', height: ROOF_CEILING });
    // 地面は z = 0 なので、底面からの 4 m とサイトの座標の高さ 4 m は同じ境。
    const site = measure(scene, IDENTITY, { ref: 'site', z: ROOF_CEILING });
    for (const r of [base, site]) {
      within(r.fill, BOX_VOLUME);
      expect(Math.abs(r.maxHeight - BOX_HEIGHT)).toBeLessThanOrEqual(1e-4);
    }
    expect({ ...base, top: null, filled: null }).toEqual({ ...site, top: null, filled: null });
    const roofPoints = (2 * ROOF_HALF / 0.05) ** 2;
    expect(free.points - base.points).toBe(roofPoints);
  });

  it('UT-928 精度: 上限を指定しないと積み物の上の板まで上面として数える', () => {
    const r = measure(roofScene());
    expect(Math.abs(r.maxHeight - ROOF_Z)).toBeLessThanOrEqual(1e-4);
    expect(r.fill).toBeGreaterThan(816);
  });

  it('UT-929 精度: サイト座標が原点から遠くても結果が変わらない', () => {
    const far = placement('rot90far', 90, [1_000_000, -2_000_000, 50]);
    for (const [scene, truth] of [
      [boxScene(0), BOX_VOLUME],
      [coneScene(1), CONE_VOLUME],
    ] as const) {
      const a = measure(scene);
      const b = measure(scene, far);
      expect(b.points).toBe(a.points);
      expect(b.filledRatio).toBe(a.filledRatio);
      for (const k of ['fill', 'cut', 'area'] as const) expect(Math.abs(b[k] - a[k])).toBeLessThanOrEqual(Math.max(Math.abs(a[k]) * 1e-4, 1e-9));
      expect(Math.abs(b.maxHeight - a.maxHeight)).toBeLessThanOrEqual(1e-4);
      within(a.fill, truth);
      within(b.fill, truth);
    }
    // 回転と端数のある大きな平行移動(FAR_PLACEMENT)でも ±2% に収まる。
    within(measure(boxScene(30), FAR_PLACEMENT).fill, BOX_VOLUME);
  });
});

describe('UT-W503 上限 3 通り × 底面 3 通りで、振り分けで捨てるか確定で落とすか', () => {
  const bases: [string, BaseCondition][] = [
    ['頂点の面', { kind: 'surface' }],
    ['最も低い頂点', { kind: 'horizontal', height: null }],
    ['数値の水平面', { kind: 'horizontal', height: 0 }],
  ];
  const ceilings: [string, Ceiling][] = [
    ['null', null],
    ['site', { ref: 'site', z: 4 }],
    ['base', { ref: 'base', height: 4 }],
  ];
  for (const [bn, base] of bases)
    for (const [cn, ceiling] of ceilings) {
      it(`${cn} × ${bn}`, () => {
        const a = acc(base, ceiling);
        const n = add(a, [
          [5.25, 5.25, 1],
          [6.25, 6.25, 5],
        ]);
        const dropped = cn === 'site' || (cn === 'base' && bn === '数値の水平面');
        expect(n).toBe(dropped ? 1 : 2);
      });
    }
});

describe('UT-W504 行ごとの塊と確定の数え上げの分岐', () => {
  it('塊の境・点の無い行・1 点の格子・全格子に点がある行', () => {
    const poly: Vec2[] = [
      [0, 0],
      [8, 0],
      [8, 4],
      [0, 4],
    ];
    const a = acc({ kind: 'horizontal', height: 0 }, null, poly, 1);
    // 行 0: 65,536 点(列 0)。行 1: 65,537 点(列 0 と列 1)。行 2: 点なし。行 3: 全 8 列に点、列 7 は 1 点だけ。
    const rows: [number, number, number][][] = [[], [], [], []];
    for (let i = 0; i < 65_536; i++) rows[0]!.push([0.5, 0.5, (i % 997) / 10]);
    for (let i = 0; i < 65_537; i++) rows[1]!.push([i % 2 === 0 ? 0.5 : 1.5, 1.5, (i % 991) / 10]);
    for (let c = 0; c < 8; c++) for (let k = 0; k < (c === 7 ? 1 : 3); k++) rows[3]!.push([c + 0.5, 3.5, c + k]);
    for (const r of rows) if (r.length > 0) add(a, r);
    const progress: number[] = [];
    const outcome = a.finish((n) => progress.push(n));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const r = outcome.value;
    const direct = (pts: [number, number, number][], col: number): number => quantile(Float32Array.from(pts.filter((p) => Math.floor(p[0]) === col).map((p) => p[2])), 95)!;
    expect(r.top[0]).toBe(direct(rows[0]!, 0));
    expect(r.top[8]).toBe(direct(rows[1]!, 0));
    expect(r.top[9]).toBe(direct(rows[1]!, 1));
    for (let c = 0; c < 8; c++) expect(r.top[24 + c]).toBe(direct(rows[3]!, c));
    expect(r.filled[16]).toBe(1);
    expect(progress).toEqual([1, 2, 3, 4]);
  });
});

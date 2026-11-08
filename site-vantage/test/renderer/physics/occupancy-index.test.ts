// 占有の索引の形と問い合わせ(詳細設計 §65.3。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type BitmapIndex, type IndexGrid, type OccupancyIndex, type PointsIndex, blockWords, cellIndex, columnTop, forEachPointInBox, indexCellSize, indexCount, sortIntoCells, voxelsPerCell } from '../../../src/renderer/physics/occupancy-index.ts';

const GRID: IndexGrid = { min: [0, 0, 0], cell: 0.25, nx: 4, ny: 2, nz: 2 };

function index(points: readonly Vec3[], grid: IndexGrid = GRID): PointsIndex {
  const s = sortIntoCells(grid, new Float32Array(points.flat()));
  return { kind: 'points', origin: [0, 0, 0], box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }, margin: 0, grid, count: points.length, cellStart: s.cellStart, positions: s.positions, unreadable: 0 };
}

const A: Vec3 = [0.1, 0.1, 0.1];
const B: Vec3 = [0.3, 0.1, 0.1];
const C: Vec3 = [0.1, 0.3, 0.1];
const D: Vec3 = [0.1, 0.1, 0.3];
const E: Vec3 = [0.9, 0.4, 0.4];

const visited = (idx: OccupancyIndex, box: { min: Vec3; max: Vec3 }, stopAt = Infinity): { readonly points: Vec3[]; readonly result: boolean } => {
  const points: Vec3[] = [];
  const result = forEachPointInBox(idx, box, (x, y, z) => {
    points.push([x, y, z]);
    return points.length < stopAt;
  });
  return { points, result };
};
const near = (got: readonly Vec3[], want: readonly Vec3[]): void => {
  expect(got).toHaveLength(want.length);
  got.forEach((p, i) => p.forEach((v, a) => expect(v).toBeCloseTo(want[i]![a]!, 6)));
};

describe('UT-7002 セルの番号は x が最も速く回り、箱の中の点の走査は箱(境を含む)の点だけを渡し、偽で止まり、格子の外の箱では呼ばない', () => {
  const idx = index([A, B, C, D, E]);
  it('a. 各点のセルの番号と cellStart', () => {
    expect([A, B, C, D, E].map((p) => cellIndex(GRID, p[0], p[1], p[2]))).toEqual([0, 1, 4, 8, 15]);
    expect(idx.cellStart).toHaveLength(17);
    expect(idx.cellStart[16]).toBe(5);
  });
  it('b. 箱 [0, 0.2]³ は A だけ', () => {
    near(visited(idx, { min: [0, 0, 0], max: [0.2, 0.2, 0.2] }).points, [A]);
  });
  it('c. 2 点目で偽を返す受け手は 2 回で止まり、走査は偽', () => {
    const r = visited(idx, { min: [0, 0, 0], max: [1, 1, 1] }, 2);
    expect(r.points).toHaveLength(2);
    expect(r.result).toBe(false);
  });
  it('d. 格子の外の箱では呼ばず真', () => {
    const r = visited(idx, { min: [5, 5, 5], max: [6, 6, 6] });
    expect(r.points).toEqual([]);
    expect(r.result).toBe(true);
  });
  it('e. x = 0.3 ちょうどで終わる箱は A と B(境を含む)', () => {
    near(visited(idx, { min: [0, 0, 0], max: [0.3, 0.2, 0.2] }).points, [A, B]);
  });
  it('f. 格子をまたいで外へ出る箱は A だけで例外を出さない', () => {
    near(visited(idx, { min: [-1, -1, -1], max: [0.2, 0.2, 0.2] }).points, [A]);
  });
});

describe('UT-7003 柱の最も高い点は z < H で最も高い代表点の z、無ければ null、隣の柱を拾わない', () => {
  const grid: IndexGrid = { min: [0, 0, 0], cell: 0.25, nx: 4, ny: 2, nz: 12 };
  const idx = index([[0.1, 0.1, 0], [0.1, 0.1, 0.75], [0.1, 0.1, 2.5], [0.6, 0.1, 1.0]], grid);
  const top = (h: number): number | null => columnTop(idx, 0, 0, 0.2, 0.2, h);
  it('a. H 3 は 2.5', () => expect(top(3)).toBeCloseTo(2.5, 6));
  it('b. H 2.4 は 0.75', () => expect(top(2.4)).toBeCloseTo(0.75, 6));
  it('c. H 0.75 ちょうどは 0(0.75 は含めない)', () => expect(top(0.75)).toBe(0));
  it('d. H 0 は null', () => expect(top(0)).toBeNull());
  it('e. 上の段のセルが空で下の段にだけ点がある柱は下の段の点の z', () => {
    const lone = index([[0.1, 0.1, 0.3]], grid);
    expect(columnTop(lone, 0, 0, 0.2, 0.2, 2.9)).toBeCloseTo(0.3, 6);
  });
});

describe('UT-7003 の分岐: 格子の外の柱', () => {
  it('xy の矩形が格子の外なら null', () => {
    const idx = index([[0.1, 0.1, 0.1]]);
    expect(columnTop(idx, 5, 5, 6, 6, 1)).toBeNull();
  });
});

// ---- 索引の方式 bitmap(単体試験仕様 test-unit/model-physics-3.yml の索引 B1・B2) ----

/** 手で組む bitmap の索引。voxels は (ブロック, 語, 位) の列。 */
function bitmap(grid: IndexGrid, cellBlock: readonly number[], voxels: readonly (readonly [number, number, number])[], count = voxels.length): BitmapIndex {
  const blocks = cellBlock.filter((b) => b >= 0).length;
  const bits = new Uint32Array(blocks * 4);
  for (const [b, word, bit] of voxels) bits[b * 4 + word]! |= 1 << bit;
  return { kind: 'bitmap', origin: [0, 0, 0], box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }, margin: 0, grid, count, unreadable: 0, voxel: 0.05, cellBlock: new Int32Array(cellBlock), bits };
}
// B1: A (0, 0, 0, 0)・E (0, 4, 0, 0)・B (0, 1, 2, 3)(q 86 = 語 2 の位 22)・C (2, 0, 0, 0)
const B1 = bitmap({ min: [0, 0, 0], cell: 0.25, nx: 3, ny: 1, nz: 1 }, [0, -1, 1], [[0, 0, 0], [0, 0, 4], [0, 2, 22], [1, 0, 0]]);
const CA: Vec3 = [0.025, 0.025, 0.025];
const CE: Vec3 = [0.225, 0.025, 0.025];
const CB: Vec3 = [0.075, 0.125, 0.175];
const CC: Vec3 = [0.525, 0.025, 0.025];
// B2: P1 (0, 0, 0, 0)・P2 (0, 0, 0, 4)(q 100)・P3 (1, 0, 0, 2)(q 50)・P4 (1, 3, 0, 3)(q 78)
const B2_GRID: IndexGrid = { min: [0, 0, 0], cell: 0.25, nx: 1, ny: 1, nz: 2 };
const B2_VOXELS: readonly (readonly [number, number, number])[] = [[0, 0, 0], [0, 3, 4], [1, 1, 18], [1, 2, 14]];
const B2 = bitmap(B2_GRID, [0, 1], B2_VOXELS);
/** 包む球の半径 h√3(h = 0.025)。球の頂 = 中心 + これ。 */
const LIFT = 0.025 * Math.sqrt(3);

const visitedH = (idx: OccupancyIndex, box: { min: Vec3; max: Vec3 }, stopAt = Infinity) => {
  const points: Vec3[] = [];
  const hs: number[] = [];
  const result = forEachPointInBox(idx, box, (x, y, z, h) => {
    points.push([x, y, z]);
    hs.push(h);
    return points.length < stopAt;
  });
  return { points, hs, result };
};
const exact = (got: readonly Vec3[], want: readonly Vec3[]): void => {
  expect(got).toHaveLength(want.length);
  got.forEach((p, i) => p.forEach((v, a) => expect(Math.abs(v - want[i]![a]!)).toBeLessThanOrEqual(1e-12)));
};

describe('UT-7061 bitmap の箱の中の走査は、包む球の外接箱(中心 ± h√3)が問いの箱と重なるボクセルの中心と h = v/2 を渡し、−1 のセルを飛ばし、隣のセルのボクセルも拾い、偽で止まる', () => {
  it('a. 箱 [0, 0.25]³ は A・E・B の中心で、h はどれも 0.025', () => {
    const r = visitedH(B1, { min: [0, 0, 0], max: [0.25, 0.25, 0.25] });
    exact(r.points, [CA, CE, CB]);
    expect(r.hs).toEqual([0.025, 0.025, 0.025]);
  });
  it('b. 最小の面が E の外接箱の最大の面(セル 1 の中)の箱 [0.225 + s, 0.3] × [0, 0.05]² は E だけ、最小の面を 1e-6 外へずらすと呼ばない', () => {
    exact(visitedH(B1, { min: [0.225 + LIFT, 0, 0], max: [0.3, 0.05, 0.05] }).points, [CE]);
    expect(visitedH(B1, { min: [0.225 + LIFT + 1e-6, 0, 0], max: [0.3, 0.05, 0.05] }).points).toEqual([]);
  });
  it('c. E の 0.2683 と C の 0.4817 の間の箱 [0.27, 0.48] × [0, 0.25]² は呼ばず真', () => {
    const r = visitedH(B1, { min: [0.27, 0, 0], max: [0.48, 0.25, 0.25] });
    expect(r.points).toEqual([]);
    expect(r.result).toBe(true);
  });
  it('d. B の中心は外の箱 [0.1, 0.15]³ は B だけ', () => {
    exact(visitedH(B1, { min: [0.1, 0.1, 0.1], max: [0.15, 0.15, 0.15] }).points, [CB]);
  });
  it('e. 最大の面が C の外接箱の最小の面の箱 [0.45, 0.525 − s] × [0, 0.05]² は C だけ', () => {
    exact(visitedH(B1, { min: [0.45, 0, 0], max: [0.525 - LIFT, 0.05, 0.05] }).points, [CC]);
  });
  it('f. 1 回目で偽を返す受け手は 1 回で、走査は偽', () => {
    const r = visitedH(B1, { min: [0, 0, 0], max: [1, 1, 1] }, 1);
    expect(r.points).toHaveLength(1);
    expect(r.result).toBe(false);
  });
  it('g. 格子の外の箱は呼ばず真', () => {
    const r = visitedH(B1, { min: [5, 5, 5], max: [6, 6, 6] });
    expect(r.points).toEqual([]);
    expect(r.result).toBe(true);
  });
  it('補 1. セル 1 だけの箱 [0.26, 0.49] × [0, 0.25]² は球の外接箱が届く隣のセルの E と C を拾う', () => {
    exact(visitedH(B1, { min: [0.26, 0, 0], max: [0.49, 0.25, 0.25] }).points, [CE, CC]);
  });
  it('補 2. 位 31 の立つ語も読み、points の受け手の h は 0', () => {
    const top = bitmap({ min: [0, 0, 0], cell: 0.25, nx: 1, ny: 1, nz: 1 }, [0], [[0, 0, 31]]);
    // q 31 = a 1・b' 1・c' 1
    exact(visitedH(top, { min: [0, 0, 0], max: [1, 1, 1] }).points, [[0.075, 0.075, 0.075]]);
    expect(visitedH(index([A]), { min: [0, 0, 0], max: [1, 1, 1] }).hs).toEqual([0]);
  });
});

describe('UT-7062 bitmap の柱の最も高い点は、xy の箱が矩形と重なり球の頂(中心 + h√3)< H のボクセルの最も高い頂、H ちょうどを含めず、無ければ null。indexCount は両方式で count', () => {
  const tops = { p1: 0.025 + LIFT, p2: 0.225 + LIFT, p3: 0.375 + LIFT, p4: 0.425 + LIFT };
  const col = (idx: BitmapIndex, h: number, r: readonly [number, number, number, number] = [0.01, 0.01, 0.04, 0.04]): number | null => columnTop(idx, r[0], r[1], r[2], r[3], h);
  const close = (got: number | null, want: number): void => expect(Math.abs(got! - want)).toBeLessThanOrEqual(1e-12);
  it('a. H 1 は 0.375 + s', () => {
    close(col(B2, 1), tops.p3);
  });
  it('b. H 0.375 + s(ちょうど)は 0.225 + s', () => {
    close(col(B2, tops.p3), tops.p2);
  });
  it('c. H 0.27(P2 の頂がセル 1 の段に出る)は 0.225 + s', () => {
    close(col(B2, 0.27), tops.p2);
  });
  it('d. H 0.25 は 0.025 + s', () => {
    close(col(B2, 0.25), tops.p1);
  });
  it('e. H 0.06 は null', () => {
    expect(col(B2, 0.06)).toBeNull();
  });
  it('f. 矩形 [0.16, 0.19] × [0.01, 0.04]・H 1 は 0.425 + s', () => {
    close(col(B2, 1, [0.16, 0.01, 0.19, 0.04]), tops.p4);
  });
  it("f′. 矩形 [0.16, 0.19]²・H 1 は null", () => {
    expect(col(B2, 1, [0.16, 0.16, 0.19, 0.19])).toBeNull();
  });
  it('g. B2 の cellBlock を [0, −1] にすると 0.225 + s', () => {
    close(col(bitmap(B2_GRID, [0, -1], B2_VOXELS.slice(0, 2)), 1), tops.p2);
  });
  it('h. indexCount は B2 で 4、代表点 5 個の points で 5', () => {
    expect(indexCount(B2)).toBe(4);
    expect(indexCount(index([A, B, C, D, E]))).toBe(5);
  });
  it('補 1. H が P2・P1 の頂ちょうど・格子の底以下と、格子の外の矩形', () => {
    close(col(B2, tops.p2), tops.p1);
    expect(col(B2, tops.p1)).toBeNull();
    expect(col(B2, 0)).toBeNull();
    expect(col(B2, 1, [5, 5, 6, 6])).toBeNull();
  });
  it('補 2. xy が P4 の箱に接するだけの矩形も P4', () => {
    close(col(B2, 1, [0.2, 0.05, 0.24, 0.09]), tops.p4);
  });
});

describe('UT-7063 の分岐: セルの一辺と m・w の補助', () => {
  it('bitmap は PHYSICS_CELL_M 以上の最小の v の整数倍、points は PHYSICS_CELL_M', () => {
    expect([0.01, 0.03, 0.05, 0.1, 0.2].map((v) => indexCellSize('bitmap', v))).toEqual([0.01 * 25, 0.03 * 9, 0.05 * 5, 0.1 * 3, 0.2 * 2]);
    expect(indexCellSize('points', 0.03)).toBe(0.25);
    expect(voxelsPerCell(0.27, 0.03)).toBe(9);
    expect(voxelsPerCell(0.25, 0.03)).toBeNull();
    expect(voxelsPerCell(0.25, 0.5)).toBeNull();
    expect([25, 9, 5, 4, 3, 2].map(blockWords)).toEqual([489, 23, 4, 2, 1, 1]);
  });
});

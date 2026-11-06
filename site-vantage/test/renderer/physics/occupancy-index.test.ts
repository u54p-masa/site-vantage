// 占有の索引の形と問い合わせ(詳細設計 §65.3。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type IndexGrid, type OccupancyIndex, cellIndex, columnTop, forEachPointInBox, sortIntoCells } from '../../../src/renderer/physics/occupancy-index.ts';

const GRID: IndexGrid = { min: [0, 0, 0], cell: 0.25, nx: 4, ny: 2, nz: 2 };

function index(points: readonly Vec3[], grid: IndexGrid = GRID): OccupancyIndex {
  const s = sortIntoCells(grid, new Float32Array(points.flat()));
  return { origin: [0, 0, 0], box: { center: [0, 0, 0], size: [1, 1, 1], yaw: 0 }, margin: 0, grid, cellStart: s.cellStart, positions: s.positions, unreadable: 0 };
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

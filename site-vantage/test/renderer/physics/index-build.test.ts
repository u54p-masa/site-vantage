// worker の中の索引の構築(詳細設計 §65.3.1・§65.4.2。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { IndexBuilder, type IndexBuildParams } from '../../../src/renderer/physics/index-build.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M, PHYSICS_POINTS_MAX, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from '../../../src/renderer/physics/physics-constants.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const O: Vec3 = [1e6 + 10, 20, 1.5];
const BOX: CropBox = { center: O, size: [4, 4, 3], yaw: 0 };

const params = (over: Partial<IndexBuildParams> = {}): IndexBuildParams => ({
  origin: O,
  box: BOX,
  margin: PHYSICS_INDEX_MARGIN_M,
  cell: PHYSICS_CELL_M,
  voxel: 0.05,
  occupancyMin: 1,
  matrices: { '0': I12 },
  hide: [],
  tableLimitBytes: PHYSICS_VOXEL_TABLE_LIMIT_BYTES,
  ...over,
});
const NODE_MIN: Vec3 = [1e6 + 10, 20, 0];

function build(p: IndexBuildParams, local: readonly Vec3[], nodeMin: Vec3 = NODE_MIN) {
  const b = new IndexBuilder(p);
  expect(b.addNode(0, nodeMin, new Float32Array(local.flat()), local.length)).toBe('ok');
  const r = b.finish();
  if (!r.ok) throw new Error(r.reason);
  return r.index;
}
const pts = (f: Float32Array): Vec3[] => Array.from({ length: f.length / 3 }, (_, i) => [f[i * 3]!, f[i * 3 + 1]!, f[i * 3 + 2]!] as Vec3);

describe('UT-7004 構築は点をサイトへ移し、範囲の外とスペースクリアの立体の中を捨て、I へ移して v で間引き、下限を当ててセルの番号順に並べる', () => {
  const local: Vec3[] = [[0.001, 0, 1.5], [2.15, 0, 1.5], [2.25, 0, 1.5]];
  it('a. 格子は 18 × 18 × 14 で、範囲の中の 2 点が I で残る', () => {
    const idx = build(params(), local);
    expect([idx.grid.nx, idx.grid.ny, idx.grid.nz]).toEqual([18, 18, 14]);
    const got = pts(idx.positions).sort((a, b) => a[0] - b[0]);
    expect(got).toHaveLength(2);
    expect(got[0]![0]).toBeCloseTo(0.001, 4);
    expect(got[0]![2]).toBeCloseTo(0, 4);
    expect(got[1]![0]).toBeCloseTo(2.15, 4);
    expect(got[1]![1]).toBeCloseTo(0, 4);
  });
  it('b. yaw 90° の 3 辺 [4, 2, 3] では I (1.5, 0, 0) を捨て (0, 1.5, 0) を残す', () => {
    const idx = build(params({ box: { center: O, size: [4, 2, 3], yaw: Math.PI / 2 } }), [[1.5, 0, 1.5], [0, 1.5, 1.5]]);
    const got = pts(idx.positions);
    expect(got).toHaveLength(1);
    expect(got[0]![1]).toBeCloseTo(1.5, 4);
  });
  it('c. スペースクリアの立体の中の点を捨てる', () => {
    const hide = [{ vertices: [[O[0] - 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] + 0.5], [O[0] - 0.5, O[1] + 0.5]] as [number, number][], bottom: 1, top: 2 }];
    const got = pts(build(params({ hide }), local).positions);
    expect(got).toHaveLength(1);
    expect(got[0]![0]).toBeCloseTo(2.15, 4);
  });
  it('d. occupancyMin 2 では 3 点のボクセルだけが載る', () => {
    const idx = build(params({ occupancyMin: 2 }), [[0.001, 0, 1.5], [0.002, 0, 1.5], [0.003, 0, 1.5], [1, 1, 1.5]]);
    expect(idx.positions.length / 3).toBe(1);
  });
  it('e. 離れたセルの点はセルの番号の順で、cellStart の差がセルの点の数', () => {
    const idx = build(params(), [[2, 2, 2.5], [0, 0, 1.5], [1, 0, 1.5], [0, 1, 1.5], [0, 0, 0.5]]);
    const { nx, ny, nz } = idx.grid;
    expect(idx.cellStart).toHaveLength(nx * ny * nz + 1);
    expect(idx.cellStart[nx * ny * nz]).toBe(5);
    const g = idx.grid;
    const cellOf = (p: Vec3): number => {
      const c = [0, 1, 2].map((a) => Math.min(Math.floor((p[a]! - g.min[a]!) / g.cell), [nx, ny, nz][a]! - 1));
      return c[0]! + nx * (c[1]! + ny * c[2]!);
    };
    const cells = pts(idx.positions).map(cellOf);
    expect(cells).toEqual([...cells].sort((a, b) => a - b));
    for (const c of new Set(cells)) expect(idx.cellStart[c + 1]! - idx.cellStart[c]!).toBe(cells.filter((x) => x === c).length);
  });
  it('f. 行列の無いデータセットのノードは invalid', () => {
    const b = new IndexBuilder(params());
    expect(b.addNode(9, NODE_MIN, new Float32Array(3), 1)).toBe('invalid');
  });
});

describe('UT-7005 表があふれたら memory、代表点が上限を超えたら tooMany、セルが上限を超えるとセルの一辺を倍にする', () => {
  it('a. 表の上限を超えると memory のまま、finish も memory', () => {
    const b = new IndexBuilder(params({ tableLimitBytes: 16 * 36 + 1 }));
    const many = Array.from({ length: 40 }, (_, i): Vec3 => [i * 0.06, 0, 1.5]);
    expect(b.addNode(0, NODE_MIN, new Float32Array(many.flat()), many.length)).toBe('memory');
    expect(b.addNode(0, NODE_MIN, new Float32Array([0, 0, 1.5]), 1)).toBe('memory');
    expect(b.finish()).toEqual({ ok: false, reason: 'memory' });
  });
  it('b. 代表点 5 個は上限 4 で tooMany、5 で成功', () => {
    const five = Array.from({ length: 5 }, (_, i): Vec3 => [i * 0.1, 0, 1.5]);
    const mk = (): IndexBuilder => {
      const b = new IndexBuilder(params());
      b.addNode(0, NODE_MIN, new Float32Array(five.flat()), 5);
      return b;
    };
    expect(mk().finish(4)).toEqual({ ok: false, reason: 'tooMany' });
    expect(mk().finish(5).ok).toBe(true);
  });
  it('c. 3 辺 [200, 200, 20] ではセルの一辺 0.5・nx 401・nz 41', () => {
    const r = new IndexBuilder(params({ box: { center: O, size: [200, 200, 20], yaw: 0 } })).finish();
    expect(r.ok && r.index.grid).toMatchObject({ cell: 0.5, nx: 401, ny: 401, nz: 41 });
  });
  it('d. 上限と幅の値', () => {
    expect(PHYSICS_POINTS_MAX).toBe(4194304);
    expect(PHYSICS_INDEX_MARGIN_M).toBe(0.2);
  });
});

describe('UT-7005 の分岐: 作れない条件と、始めから表が確保できない上限', () => {
  it('v が正でない・occupancyMin が 1 未満・整数でないと RangeError', () => {
    for (const over of [{ voxel: 0 }, { occupancyMin: 0 }, { occupancyMin: 1.5 }]) expect(() => new IndexBuilder(params(over))).toThrow(RangeError);
  });
  it('上限が最初の表より小さいと始めから memory', () => {
    const b = new IndexBuilder(params({ tableLimitBytes: 16 }));
    expect(b.memory).toBe(true);
    expect(b.addNode(0, NODE_MIN, new Float32Array([0, 0, 1.5]), 1)).toBe('memory');
  });
});

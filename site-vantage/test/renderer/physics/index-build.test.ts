// worker の中の索引の構築(詳細設計 §65.3.1・§65.4.2。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { BitmapAccumulator, IndexBuilder, type IndexBuildParams } from '../../../src/renderer/physics/index-build.ts';
import { type BitmapIndex, forEachPointInBox, indexCellSize } from '../../../src/renderer/physics/occupancy-index.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M, PHYSICS_POINTS_MAX, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from '../../../src/renderer/physics/physics-constants.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const O: Vec3 = [1e6 + 10, 20, 1.5];
const BOX: CropBox = { center: O, size: [4, 4, 3], yaw: 0 };

const params = (over: Partial<IndexBuildParams> = {}): IndexBuildParams => ({
  mode: 'points',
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
  if (r.index.kind !== 'points') throw new Error(r.index.kind);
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

// ---- 索引の方式 bitmap(単体試験仕様 test-unit/model-physics-3.yml) ----

/** bitmap の条件(セルの一辺は v の整数倍)。 */
const bparams = (over: Partial<IndexBuildParams> = {}): IndexBuildParams => {
  const voxel = over.voxel ?? 0.05;
  return params({ mode: 'bitmap', voxel, cell: indexCellSize('bitmap', voxel), ...over });
};
/** I の点の列を足す(局所 = I + o − nodeMin)。 */
const localOf = (pts: readonly Vec3[], o: Vec3 = O, nodeMin: Vec3 = NODE_MIN): Vec3[] => pts.map((p) => [p[0] + o[0] - nodeMin[0], p[1] + o[1] - nodeMin[1], p[2] + o[2] - nodeMin[2]] as Vec3);
function buildBitmap(p: IndexBuildParams, pointsI: readonly Vec3[], o: Vec3 = O, nodeMin: Vec3 = NODE_MIN) {
  const b = new IndexBuilder(p);
  const local = localOf(pointsI, o, nodeMin);
  expect(b.addNode(0, nodeMin, new Float32Array(local.flat()), local.length)).toBe('ok');
  const r = b.finish();
  if (!r.ok) throw new Error(r.reason);
  if (r.index.kind !== 'bitmap') throw new Error(r.index.kind);
  return r.index;
}
/** 立っているビットの (ブロック, q) の列。 */
const setBits = (bits: Uint32Array, w: number): [number, number][] => {
  const out: [number, number][] = [];
  bits.forEach((word, i) => {
    for (let bit = 0; bit < 32; bit++) if ((word >>> bit) & 1) out.push([Math.floor(i / w), (i % w) * 32 + bit]);
  });
  return out;
};
const blocksOf = (cellBlock: Int32Array): [number, number][] => Array.from(cellBlock).flatMap((b, c) => (b >= 0 ? [[c, b] as [number, number]] : []));

describe('UT-7063 bitmap のセルの一辺は v × ceil(PHYSICS_CELL_M / v − 1e-9) で、割り切れる v では 1 つ増えず、倍にしても v の整数倍のまま。points は PHYSICS_CELL_M のまま', () => {
  it.each([
    [0.01, 0.25, 25, 489],
    [0.03, 0.27, 9, 23],
    [0.05, 0.25, 5, 4],
    [0.07, 0.28, 4, 2],
    [0.1, 0.3, 3, 1],
  ])('a. v %f は cell %f・m %i・w %i', (voxel, cell, m, w) => {
    const idx = buildBitmap(bparams({ voxel }), [[0.001, 0.001, 0.001]]);
    expect(Math.abs(idx.grid.cell - cell)).toBeLessThanOrEqual(1e-12);
    expect(Math.round(idx.grid.cell / voxel)).toBe(m);
    expect(idx.bits.length / blocksOf(idx.cellBlock).length).toBe(w);
  });
  it('b. points の v 0.03 は cell 0.25', () => {
    expect(build(params({ voxel: 0.03 }), [[0, 0, 1.5]]).grid.cell).toBe(0.25);
  });
  it('c. 3 辺 [200, 200, 20]・bitmap・v 0.05 は cell 0.5・m 10・nx 401・nz 41', () => {
    const idx = buildBitmap(bparams({ box: { center: O, size: [200, 200, 20], yaw: 0 } }), [[0.001, 0.001, 0.001]]);
    expect(idx.grid).toMatchObject({ cell: 0.5, nx: 401, ny: 401, nz: 41 });
    expect(Math.round(idx.grid.cell / 0.05)).toBe(10);
  });
});

describe('UT-7064 bitmap の構築は occupancyMin 以上のビットだけを立て、ブロックをセルの番号の昇順に振り、立たないセルを −1 にし、count が立ったビットの数になる', () => {
  // 格子は原点 I (−2.2, −2.2, −1.7)・18 × 18 × 14・cell 0.25・m 5。
  // Y: セル 0・q 62(a 2・b' 2・c' 2)、X: セル 2096(i 8・j 8・k 6)・q 124、Z: セル 3468(i 12・j 12・k 10)・q 124。
  const X: Vec3[] = [[0.01, 0.01, 0.01], [0.02, 0.02, 0.02], [0.03, 0.03, 0.03]];
  const Y: Vec3[] = [[-2.09, -2.09, -1.59]];
  const Z: Vec3[] = [[1.01, 1.01, 1.01], [1.02, 1.02, 1.02]];
  const all = [...X, ...Y, ...Z];
  it('a. occupancyMin 2 は count 2、X のセル 0・Z のセル 1・他 −1、bits の長さ 8 で X・Z の q の位だけ', () => {
    const idx = buildBitmap(bparams({ occupancyMin: 2 }), all);
    expect([idx.grid.nx, idx.grid.ny, idx.grid.nz]).toEqual([18, 18, 14]);
    expect(idx.count).toBe(2);
    expect(blocksOf(idx.cellBlock)).toEqual([[2096, 0], [3468, 1]]);
    expect(idx.cellBlock[0]).toBe(-1);
    expect(idx.bits).toHaveLength(8);
    expect(setBits(idx.bits, 4)).toEqual([[0, 124], [1, 124]]);
  });
  it('b. occupancyMin 1 は count 3、Y 0・X 1・Z 2、bits の長さ 12', () => {
    const idx = buildBitmap(bparams(), all);
    expect(idx.count).toBe(3);
    expect(blocksOf(idx.cellBlock)).toEqual([[0, 0], [2096, 1], [3468, 2]]);
    expect(idx.bits).toHaveLength(12);
    expect(setBits(idx.bits, 4)).toEqual([[0, 62], [1, 124], [2, 124]]);
  });
  it('c. UT-7004 の a は count 2、c(スペースクリアの立体)は count 1', () => {
    const local: Vec3[] = [[0.001, 0, 1.5], [2.15, 0, 1.5], [2.25, 0, 1.5]];
    const run = (p: IndexBuildParams): BitmapIndex => {
      const b = new IndexBuilder(p);
      b.addNode(0, NODE_MIN, new Float32Array(local.flat()), local.length);
      const r = b.finish();
      if (!r.ok || r.index.kind !== 'bitmap') throw new Error('bitmap でない');
      return { ...r.index, origin: O, box: BOX, margin: PHYSICS_INDEX_MARGIN_M, voxel: 0.05, unreadable: 0 };
    };
    expect(run(bparams()).count).toBe(2);
    const hide = [{ vertices: [[O[0] - 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] + 0.5], [O[0] - 0.5, O[1] + 0.5]] as [number, number][], bottom: 1, top: 2 }];
    const kept = run(bparams({ hide }));
    expect(kept.count).toBe(1);
    const centers: Vec3[] = [];
    forEachPointInBox(kept, { min: [-3, -3, -3], max: [3, 3, 3] }, (x, y, z) => centers.push([x, y, z]) > 0);
    expect(centers[0]![0]).toBeCloseTo(2.175, 9);
  });
  it('d. 同じ点を points で作ると代表点は X の 3 点の平均と Z の 2 点の平均の 2 個', () => {
    const idx = build(params({ occupancyMin: 2 }), localOf(all));
    const got = pts(idx.positions).sort((a, b) => a[0] - b[0]);
    expect(idx.kind).toBe('points');
    expect(got).toHaveLength(2);
    expect(got[0]![0]).toBeCloseTo(0.02, 5);
    expect(got[1]![0]).toBeCloseTo(1.015, 5);
  });
});

describe('UT-7065 bitmap の数えは 255 で止まり、occupancyMin の下限ちょうどで立ち、格子の外・セルの外に出た番号は端へ寄せる', () => {
  it('a. occupancyMin 100、1 つのボクセルに 300 点は count 1', () => {
    const many = Array.from({ length: 300 }, (): Vec3 => [0.01, 0.01, 0.01]);
    expect(buildBitmap(bparams({ occupancyMin: 100 }), many).count).toBe(1);
  });
  it('b. occupancyMin 100 では 99 点のボクセルは立たず 100 点のボクセルだけ立つ', () => {
    const p99 = Array.from({ length: 99 }, (): Vec3 => [0.01, 0.01, 0.01]);
    const p100 = Array.from({ length: 100 }, (): Vec3 => [1.01, 1.01, 1.01]);
    const idx = buildBitmap(bparams({ occupancyMin: 100 }), [...p99, ...p100]);
    expect(idx.count).toBe(1);
    expect(blocksOf(idx.cellBlock)).toEqual([[3468, 0]]);
  });
  it('c. 3 辺 [1.6]³ の箱で I (1, 1, 1) の点は最後のセル 511 の q 124', () => {
    const box: CropBox = { center: O, size: [1.6, 1.6, 1.6], yaw: 0 };
    const idx = buildBitmap(bparams({ box }), [[1, 1, 1]], O, O);
    expect([idx.grid.nx, idx.grid.ny, idx.grid.nz]).toEqual([8, 8, 8]);
    expect(blocksOf(idx.cellBlock)).toEqual([[511, 0]]);
    expect(setBits(idx.bits, 4)).toEqual([[0, 124]]);
  });
  it('d. v 0.03 でセルの境の手前の点は、例外を出さずにどれか 1 つのボクセルに載り、その中心は点から v/2 の箱の中', () => {
    const voxel = 0.03;
    const box: CropBox = { center: O, size: [1.6, 1.6, 1.6], yaw: 0 };
    const p = bparams({ voxel, box });
    const cell = p.cell;
    const m = Math.round(cell / voxel);
    // セルの境の手前(本体の式を通さず、試験の中で格子の原点から組む)。
    const min = -1;
    const near: Vec3[] = [];
    for (let i = 1; i < 7; i++) {
      const x = min + i * cell - 1e-12;
      // セルの番号で割るとセル i − 1、ボクセルの番号で割ると m 以上になる点(素朴な分け方では a が m になる)を探す。
      if (Math.floor((x - min) / cell) === i - 1 && Math.floor((x - min) / voxel) - (i - 1) * m >= m) near.push([x, x, x]);
    }
    const probe: Vec3 = near[0] ?? [min + cell - 1e-12, min + cell - 1e-12, min + cell - 1e-12];
    const idx = buildBitmap(p, [probe], O, O);
    expect(idx.count).toBe(1);
    const full = { ...idx, origin: O, box, margin: PHYSICS_INDEX_MARGIN_M, voxel, unreadable: 0 } as BitmapIndex;
    const centers: Vec3[] = [];
    forEachPointInBox(full, { min: [-2, -2, -2], max: [2, 2, 2] }, (x, y, z) => centers.push([x, y, z]) > 0);
    expect(centers).toHaveLength(1);
    for (let a = 0; a < 3; a++) expect(Math.abs(centers[0]![a]! - probe[a]!)).toBeLessThanOrEqual(voxel / 2 + 1e-9);
  });
});

describe('UT-7066 bitmap は数えの配列の合計が上限を超える確保で memory、bits + cellBlock が上限を超えれば tooLarge、tooMany を当てない', () => {
  const add = (b: IndexBuilder, pointsI: readonly Vec3[]) => {
    const local = localOf(pointsI);
    return b.addNode(0, NODE_MIN, new Float32Array(local.flat()), local.length);
  };
  it('a. tableLimitBytes 250 では 2 つのセルの間は ok、3 つ目のセルで memory、以後も memory、finish も memory', () => {
    const b = new IndexBuilder(bparams({ tableLimitBytes: 250 }));
    expect(add(b, [[0.01, 0.01, 0.01], [0.02, 0.02, 0.02], [0.3, 0.01, 0.01], [0.31, 0.01, 0.01]])).toBe('ok');
    expect(add(b, [[0.01, 0.01, 0.01]])).toBe('ok');
    expect(add(b, [[0.6, 0.01, 0.01]])).toBe('memory');
    expect(b.memory).toBe(true);
    expect(add(b, [[0.01, 0.01, 0.01]])).toBe('memory');
    expect(b.finish()).toEqual({ ok: false, reason: 'memory' });
  });
  it('b. 上限 4 × セルの数 + 32 で、ビットの立つセル 2 つ(と立たないセル 1 つ)は成功、立つセル 3 つは tooLarge', () => {
    const cells = 18 * 18 * 14;
    const limit = 4 * cells + 32;
    const two = new IndexBuilder(bparams({ occupancyMin: 2, indexBytesLimit: limit }));
    add(two, [[0.01, 0.01, 0.01], [0.01, 0.01, 0.01], [0.3, 0.01, 0.01], [0.3, 0.01, 0.01], [0.6, 0.01, 0.01]]);
    const ok = two.finish();
    expect(ok.ok && ok.index.count).toBe(2);
    const three = new IndexBuilder(bparams({ occupancyMin: 1, indexBytesLimit: limit }));
    add(three, [[0.01, 0.01, 0.01], [0.3, 0.01, 0.01], [0.6, 0.01, 0.01]]);
    expect(three.finish()).toEqual({ ok: false, reason: 'tooLarge' });
  });
  it('c. ボクセル 5 個は finish の点の数の上限 4 でも成功で count 5', () => {
    const b = new IndexBuilder(bparams());
    add(b, Array.from({ length: 5 }, (_, i): Vec3 => [i * 0.1 + 0.01, 0.01, 0.01]));
    const r = b.finish(4);
    expect(r.ok && r.index.count).toBe(5);
  });
});

describe('UT-7066 の分岐: bitmap の作れない条件', () => {
  it('セルの一辺が v の整数倍でない・方式が不正なら RangeError', () => {
    expect(() => new IndexBuilder(bparams({ voxel: 0.03, cell: 0.25 }))).toThrow(RangeError);
    expect(() => new IndexBuilder(params({ mode: 'x' as never }))).toThrow(RangeError);
    expect(() => new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 1, ny: 1, nz: 1 }, 0.03, 1024)).toThrow(RangeError);
  });
  it('確保した数えの配列の合計は bytes で読め、finish で 0 に戻る', () => {
    const acc = new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 2, ny: 1, nz: 1 }, 0.05, 1024);
    expect(acc.add(0.01, 0.01, 0.01)).toBe('ok');
    expect(acc.add(-5, -5, -5)).toBe('ok');
    expect(acc.add(9, 0.01, 0.01)).toBe('ok');
    expect(acc.bytes).toBe(250);
    const r = acc.finish(1, 1024);
    expect(r.ok && r.count).toBe(2);
    expect(acc.bytes).toBe(0);
    const big = new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 2, ny: 1, nz: 1 }, 0.05, 1024);
    big.add(0.01, 0.01, 0.01);
    expect(big.finish(1, 8)).toEqual({ ok: false, reason: 'tooLarge' });
    expect(big.bytes).toBe(0);
  });
});

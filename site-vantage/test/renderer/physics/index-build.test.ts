// worker の中の索引の構築(詳細設計 §65.3.1・§65.4.2。単体試験仕様 test-unit/model-physics.yml・model-physics-3.yml)。
// 断りの無い限り、範囲の外接箱全体を覆う 1 タイル(ALL)を tileBegin・tileEnd で挟んで点を流す(単体試験仕様の共通の流し方)。
import { describe, expect, it, vi } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { BitmapAccumulator, BitmapBlocks, IndexBuilder, type IndexBuildParams, type PhysicsTileSpec } from '../../../src/renderer/physics/index-build.ts';
import { physicsTiles } from '../../../src/renderer/physics/index-run.ts';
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
/** 範囲の外接箱全体を覆う 1 タイル。 */
const ALL: PhysicsTileSpec = { index: 0, lo: [0, 0, 0], size: 1_000_000_000 };

function build(p: IndexBuildParams, local: readonly Vec3[], nodeMin: Vec3 = NODE_MIN) {
  const b = new IndexBuilder(p);
  expect(b.tileBegin(ALL)).toBe('ok');
  expect(b.addNode(0, nodeMin, new Float32Array(local.flat()), local.length)).toBe('ok');
  expect(b.tileEnd()).toBe('ok');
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
    const hide = [{ vertices: [[O[0] - 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] + 0.5], [O[0] - 0.5, O[1] + 0.5]] as [number, number][], bottom: 1, top: 2, origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const }];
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
    b.tileBegin(ALL);
    expect(b.addNode(9, NODE_MIN, new Float32Array(3), 1)).toBe('invalid');
  });
});

describe('UT-7005 表があふれたらそのタイルの終わりが memory、代表点が上限を超えたらタイルの終わりが tooMany、セルが上限を超えるとセルの一辺を倍にする', () => {
  it('a. 表の上限を超えると memory のまま、tileEnd が memory', () => {
    const b = new IndexBuilder(params({ tableLimitBytes: 16 * 36 + 1 }));
    b.tileBegin(ALL);
    const many = Array.from({ length: 40 }, (_, i): Vec3 => [i * 0.06, 0, 1.5]);
    expect(b.addNode(0, NODE_MIN, new Float32Array(many.flat()), many.length)).toBe('memory');
    expect(b.addNode(0, NODE_MIN, new Float32Array([0, 0, 1.5]), 1)).toBe('memory');
    expect(b.tileEnd()).toBe('memory');
  });
  it('b. 代表点 5 個は上限 4 で tileEnd が tooMany、5 で成功', () => {
    const five = Array.from({ length: 5 }, (_, i): Vec3 => [i * 0.1, 0, 1.5]);
    const mk = (pointsMax: number): IndexBuilder => {
      const b = new IndexBuilder(params({ pointsMax }));
      b.tileBegin(ALL);
      b.addNode(0, NODE_MIN, new Float32Array(five.flat()), 5);
      return b;
    };
    expect(mk(4).tileEnd()).toBe('tooMany');
    const ok = mk(5);
    expect(ok.tileEnd()).toBe('ok');
    expect(ok.finish().ok).toBe(true);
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
  it('上限が最初の表より小さいとタイルを開いた時点で memory', () => {
    const b = new IndexBuilder(params({ tableLimitBytes: 16 }));
    expect(b.memory).toBe(false);
    b.tileBegin(ALL);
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
  expect(b.tileBegin(ALL)).toBe('ok');
  expect(b.addNode(0, nodeMin, new Float32Array(local.flat()), local.length)).toBe('ok');
  expect(b.tileEnd()).toBe('ok');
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
      b.tileBegin(ALL);
      b.addNode(0, NODE_MIN, new Float32Array(local.flat()), local.length);
      b.tileEnd();
      const r = b.finish();
      if (!r.ok || r.index.kind !== 'bitmap') throw new Error('bitmap でない');
      return { ...r.index, origin: O, box: BOX, margin: PHYSICS_INDEX_MARGIN_M, voxel: 0.05, unreadable: 0 };
    };
    expect(run(bparams()).count).toBe(2);
    const hide = [{ vertices: [[O[0] - 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] - 0.5], [O[0] + 0.5, O[1] + 0.5], [O[0] - 0.5, O[1] + 0.5]] as [number, number][], bottom: 1, top: 2, origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const }];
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

describe('UT-7066 bitmap は数えの配列の合計が上限を超える確保でタイルの終わりが memory、bits + cellBlock が上限を超えれば tooLarge、tooMany を当てない', () => {
  const add = (b: IndexBuilder, pointsI: readonly Vec3[]) => {
    const local = localOf(pointsI);
    return b.addNode(0, NODE_MIN, new Float32Array(local.flat()), local.length);
  };
  it('a. tableLimitBytes 250 では 2 つのセルの間は ok、3 つ目のセルで memory、以後も memory、tileEnd が memory', () => {
    const b = new IndexBuilder(bparams({ tableLimitBytes: 250 }));
    b.tileBegin(ALL);
    expect(add(b, [[0.01, 0.01, 0.01], [0.02, 0.02, 0.02], [0.3, 0.01, 0.01], [0.31, 0.01, 0.01]])).toBe('ok');
    expect(add(b, [[0.01, 0.01, 0.01]])).toBe('ok');
    expect(add(b, [[0.6, 0.01, 0.01]])).toBe('memory');
    expect(b.memory).toBe(true);
    expect(add(b, [[0.01, 0.01, 0.01]])).toBe('memory');
    expect(b.tileEnd()).toBe('memory');
  });
  it('b. 上限 4 × セルの数 + 32 で、ビットの立つセル 2 つ(と立たないセル 1 つ)は成功、立つセル 3 つは tooLarge', () => {
    const cells = 18 * 18 * 14;
    const limit = 4 * cells + 32;
    const two = new IndexBuilder(bparams({ occupancyMin: 2, indexBytesLimit: limit }));
    two.tileBegin(ALL);
    add(two, [[0.01, 0.01, 0.01], [0.01, 0.01, 0.01], [0.3, 0.01, 0.01], [0.3, 0.01, 0.01], [0.6, 0.01, 0.01]]);
    expect(two.tileEnd()).toBe('ok');
    const ok = two.finish();
    expect(ok.ok && ok.index.count).toBe(2);
    const three = new IndexBuilder(bparams({ occupancyMin: 1, indexBytesLimit: limit }));
    three.tileBegin(ALL);
    add(three, [[0.01, 0.01, 0.01], [0.3, 0.01, 0.01], [0.6, 0.01, 0.01]]);
    expect(three.tileEnd()).toBe('tooLarge');
  });
  it('c. ボクセル 5 個は代表点の上限 4 でも成功で count 5', () => {
    const b = new IndexBuilder(bparams({ pointsMax: 4 }));
    b.tileBegin(ALL);
    add(b, Array.from({ length: 5 }, (_, i): Vec3 => [i * 0.1 + 0.01, 0.01, 0.01]));
    expect(b.tileEnd()).toBe('ok');
    const r = b.finish();
    expect(r.ok && r.index.count).toBe(5);
  });
});

describe('UT-7066 の分岐: bitmap の作れない条件', () => {
  it('セルの一辺が v の整数倍でない・方式が不正なら RangeError', () => {
    expect(() => new IndexBuilder(bparams({ voxel: 0.03, cell: 0.25 }))).toThrow(RangeError);
    expect(() => new IndexBuilder(params({ mode: 'x' as never }))).toThrow(RangeError);
    expect(() => new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 1, ny: 1, nz: 1 }, 0.03, 1024)).toThrow(RangeError);
  });
  it('確保した数えの配列の合計は bytes で読め、flushInto で 0 に戻る', () => {
    const acc = new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 2, ny: 1, nz: 1 }, 0.05, 1024);
    expect(acc.add(0.01, 0.01, 0.01)).toBe('ok');
    expect(acc.add(-5, -5, -5)).toBe('ok');
    expect(acc.add(9, 0.01, 0.01)).toBe('ok');
    expect(acc.bytes).toBe(250);
    const blocks = new BitmapBlocks(2, 4, 1024);
    expect(acc.flushInto(1, blocks)).toBe('ok');
    expect(blocks.finish().count).toBe(2);
    expect(acc.bytes).toBe(0);
    const big = new BitmapAccumulator({ min: [0, 0, 0], cell: 0.25, nx: 2, ny: 1, nz: 1 }, 0.05, 1024);
    big.add(0.01, 0.01, 0.01);
    expect(big.flushInto(1, new BitmapBlocks(2, 4, 8))).toBe('tooLarge');
    expect(big.bytes).toBe(0);
  });
});

// ---- タイル単位の構築(単体試験仕様 test-unit/model-physics-3.yml の UT-7078〜) ----

/** 共通の場面の箱(中心 (0, 0, 1)・3 辺 [10, 10, 4]・yaw 0。範囲の I の外接箱は [−5.2, 5.2]² × [−2.2, 2.2])。 */
const SO: Vec3 = [0, 0, 1];
const SCENE: CropBox = { center: SO, size: [10, 10, 4], yaw: 0 };
const sparams = (over: Partial<IndexBuildParams> = {}): IndexBuildParams => {
  const mode = over.mode ?? 'points';
  const voxel = over.voxel ?? 0.05;
  return params({ origin: SO, box: SCENE, mode, voxel, cell: indexCellSize(mode, voxel), ...over });
};
/** タイル T(tileM 3・k 60・32 個)などの切り方(index-run.ts の physicsTiles)。 */
const tilesOf = (p: IndexBuildParams, tileM: number): PhysicsTileSpec[] => physicsTiles({ mode: p.mode, box: p.box, margin: p.margin, cell: p.cell, voxel: p.voxel, tileM }).map((t) => t.spec);
/** I の点の列を 1 つのノードにする(nodeMin = o・行列は単位なので局所 = I)。 */
const nodeOf = (pointsI: readonly Vec3[]): Float32Array => new Float32Array(pointsI.flat());
/**
 * タイルの列に、タイルの箱を 1 ボクセル広げた箱にかかる点だけを 1 つのノードにして流して finish する(タイルの境をまたぐノードを両方のタイルで読むのと同じ)。
 * 境の点の内外は構築が決める。
 */
function buildNear(p: IndexBuildParams, tileM: number, pointsI: readonly Vec3[]) {
  const tiles = physicsTiles({ mode: p.mode, box: p.box, margin: p.margin, cell: p.cell, voxel: p.voxel, tileM });
  const side = tiles[0]!.box.max[0] - tiles[0]!.box.min[0];
  const min = tiles.reduce((m, t) => [Math.min(m[0], t.box.min[0]), Math.min(m[1], t.box.min[1]), Math.min(m[2], t.box.min[2])] as Vec3, [Infinity, Infinity, Infinity] as Vec3);
  const pad = p.voxel;
  // 点をかかるタイルの番号の組ごとに分ける(各軸で箱 ± pad にかかる 1〜2 個)。
  const buckets = new Map<string, Vec3[]>();
  for (const q of pointsI) {
    const ranges = [0, 1, 2].map((a) => [Math.floor((q[a]! - pad - min[a]!) / side), Math.floor((q[a]! + pad - min[a]!) / side)] as const);
    for (let i = ranges[0]![0]; i <= ranges[0]![1]; i++)
      for (let j = ranges[1]![0]; j <= ranges[1]![1]; j++)
        for (let k = ranges[2]![0]; k <= ranges[2]![1]; k++) {
          const key = `${i},${j},${k}`;
          const list = buckets.get(key) ?? [];
          list.push(q);
          buckets.set(key, list);
        }
  }
  const b = new IndexBuilder(p);
  for (const t of tiles) {
    const key = [0, 1, 2].map((a) => Math.round((t.box.min[a]! - min[a]!) / side)).join(',');
    const list = buckets.get(key) ?? [];
    expect(b.tileBegin(t.spec)).toBe('ok');
    expect(b.addNode(0, p.origin, nodeOf(list), list.length)).toBe('ok');
    expect(b.tileEnd()).toBe('ok');
  }
  const r = b.finish();
  if (!r.ok) throw new Error(r.reason);
  return { tiles: tiles.length, index: r.index };
}

/** タイルの列にそれぞれ同じノードを流して finish する。 */
function buildTiles(p: IndexBuildParams, tiles: readonly PhysicsTileSpec[], pointsI: readonly Vec3[]) {
  const b = new IndexBuilder(p);
  const node = nodeOf(pointsI);
  for (const t of tiles) {
    expect(b.tileBegin(t)).toBe('ok');
    expect(b.addNode(0, p.origin, node.slice(), pointsI.length)).toBe('ok');
    expect(b.tileEnd()).toBe('ok');
  }
  const r = b.finish();
  if (!r.ok) throw new Error(r.reason);
  return r.index;
}
/** 索引の点(points は代表点、bitmap はボクセルの中心)。 */
function indexPoints(idx: ReturnType<typeof buildTiles>, p: IndexBuildParams): Vec3[] {
  if (idx.kind === 'points') return pts(idx.positions);
  const full: BitmapIndex = { ...idx, origin: p.origin, box: p.box, margin: p.margin, voxel: p.voxel, unreadable: 0 };
  const out: Vec3[] = [];
  forEachPointInBox(full, { min: [-10, -10, -10], max: [10, 10, 10] }, (x, y, z) => out.push([x, y, z]) > 0);
  return out;
}

describe('UT-7082 node はタイルの外の点を捨て、タイルの内外をボクセルの番号を外接箱の番号の範囲へ寄せた値で決め、範囲の面ちょうどの点を最後のタイルに入れる(両方式)', () => {
  const P: Vec3 = [-3, 0, 0];
  const Q: Vec3 = [-2, 0, 0];
  const R: Vec3 = [5.2, 0, 0];
  const near = (got: Vec3, want: Vec3, v: number): boolean => got.every((g, a) => Math.abs(g - want[a]!) <= v / 2 + 1e-6);
  it.each([['points'], ['bitmap']] as const)('%s: 番号 4 は P、5 は Q、7 は R、0 は 0 個、全部の順で 3 個', (mode) => {
    const p = sparams({ mode });
    const T = tilesOf(p, 3);
    expect(T).toHaveLength(32);
    const pick = (...n: number[]): PhysicsTileSpec[] => n.map((i) => T[i]!);
    const run = (...n: number[]) => indexPoints(buildTiles(p, pick(...n), [P, Q, R]), p);
    for (const [n, want] of [[4, P], [5, Q], [7, R]] as const) {
      const got = run(n);
      expect(got).toHaveLength(1);
      expect(near(got[0]!, want, p.voxel)).toBe(true);
    }
    expect(buildTiles(p, pick(0), [P, Q, R]).count).toBe(0);
    const all = run(4, 5, 7, 0);
    expect(all).toHaveLength(3);
    for (const want of [P, Q, R]) expect(all.filter((g) => near(g, want, p.voxel))).toHaveLength(1);
  });
});

describe('UT-7083 溜め先はタイルごとに作って tileEnd で手放し、表の上限はタイル 1 つ分、代表点と索引のバイト数の上限はタイルを通した合計に当てる', () => {
  const P: Vec3 = [-3, 0, 0];
  const P2: Vec3 = [-2.5, 0, 0];
  const Q: Vec3 = [-2, 0, 0];
  /** タイルごとに点を流し、tileEnd の答えの列と finish を返す。 */
  function run(p: IndexBuildParams, plan: readonly (readonly [number, readonly Vec3[]])[]) {
    const T = tilesOf(p, 3);
    const b = new IndexBuilder(p);
    const ends: string[] = [];
    for (const [n, pointsI] of plan) {
      b.tileBegin(T[n]!);
      b.addNode(0, SO, nodeOf(pointsI), pointsI.length);
      const r = b.tileEnd();
      ends.push(r);
      if (r !== 'ok') return { ends, finish: null };
    }
    return { ends, finish: b.finish() };
  }
  it('a. bitmap・tableLimitBytes 125 で番号 4 に P、5 に Q は成功で count 2', () => {
    const r = run(sparams({ mode: 'bitmap', tableLimitBytes: 125 }), [[4, [P]], [5, [Q]]]);
    expect(r.ends).toEqual(['ok', 'ok']);
    expect(r.finish?.ok && r.finish.index.count).toBe(2);
  });
  it('b. 同じ上限で番号 4 に P と P′(別のセル)は番号 4 の tileEnd が memory', () => {
    expect(run(sparams({ mode: 'bitmap', tableLimitBytes: 125 }), [[4, [P, P2]]]).ends).toEqual(['memory']);
  });
  it('c・d. points・代表点の上限 2 は番号 5 の tileEnd が tooMany、上限 3 は成功で count 3', () => {
    expect(run(sparams({ pointsMax: 2 }), [[4, [P, P2]], [5, [Q]]]).ends).toEqual(['ok', 'tooMany']);
    const ok = run(sparams({ pointsMax: 3 }), [[4, [P, P2]], [5, [Q]]]);
    expect(ok.finish?.ok && ok.finish.index.count).toBe(3);
  });
  it('e・f. bitmap・indexBytesLimit 4 × セルの数 + 32 は番号 5 で Q のブロックを足すと tooLarge、点の無いノードだけなら成功で count 2', () => {
    const base = sparams({ mode: 'bitmap' });
    const g = new IndexBuilder(base);
    const cells = (() => {
      const r = g.finish();
      return r.ok ? r.index.grid.nx * r.index.grid.ny * r.index.grid.nz : 0;
    })();
    expect(cells).toBe(42 * 42 * 18);
    const p = sparams({ mode: 'bitmap', indexBytesLimit: 4 * cells + 32 });
    expect(run(p, [[4, [P, P2]], [5, [Q]]]).ends).toEqual(['ok', 'tooLarge']);
    const empty = run(p, [[4, [P, P2]], [5, []]]);
    expect(empty.ends).toEqual(['ok', 'ok']);
    expect(empty.finish?.ok && empty.finish.index.count).toBe(2);
  });
});

describe('UT-7083 の分岐: タイルの順の外れと形の崩れたタイル', () => {
  it('開いていない間の node・tileEnd、開いている間の tileBegin・finish は invalid', () => {
    const b = new IndexBuilder(sparams());
    expect(b.addNode(0, SO, new Float32Array(3), 1)).toBe('invalid');
    expect(b.tileEnd()).toBe('invalid');
    expect(b.tileBegin(ALL)).toBe('ok');
    expect(b.tileBegin(ALL)).toBe('invalid');
    expect(b.finish()).toEqual({ ok: false, reason: 'invalid' });
    expect(b.tileEnd()).toBe('ok');
    expect(b.finish().ok).toBe(true);
  });
  it.each([
    ['lo が負', { index: 0, lo: [-1, 0, 0], size: 1 }],
    ['lo が整数でない', { index: 0, lo: [0.5, 0, 0], size: 1 }],
    ['lo が 2 つ', { index: 0, lo: [0, 0], size: 1 }],
    ['lo が配列でない', { index: 0, lo: 0, size: 1 }],
    ['size が 0', { index: 0, lo: [0, 0, 0], size: 0 }],
    ['size が整数でない', { index: 0, lo: [0, 0, 0], size: 1.5 }],
    ['オブジェクトでない', null],
  ])('%s の tileBegin は invalid', (_n, tile) => {
    expect(new IndexBuilder(sparams()).tileBegin(tile as unknown as PhysicsTileSpec)).toBe('invalid');
  });
  it('セルの数 × 4 が索引のバイト数の上限を超える bitmap は、点の無いタイルの tileEnd が tooLarge', () => {
    const b = new IndexBuilder(sparams({ mode: 'bitmap', indexBytesLimit: 16 }));
    b.tileBegin(ALL);
    expect(b.tileEnd()).toBe('tooLarge');
  });
  it('セルの数 × 4 が索引のバイト数の上限を超える bitmap は、タイルが無くても finish が tooLarge', () => {
    expect(new IndexBuilder(sparams({ mode: 'bitmap', indexBytesLimit: 16 })).finish()).toEqual({ ok: false, reason: 'tooLarge' });
  });
  it('伸ばせる ArrayBuffer を作れない実行環境では、倍に広げて写す配列で同じ索引になる', () => {
    const p = sparams({ mode: 'bitmap' });
    const pointsI: Vec3[] = [[-3, 0, 0], [-2.5, 0, 0], [-2, 0, 0], [1, 1, 1], [2, -2, -1]];
    const want = buildTiles(p, tilesOf(p, 3), pointsI);
    const Real = ArrayBuffer;
    // options を受けると例外を出す ArrayBuffer(伸ばせる ArrayBuffer の無い実行環境の代わり)。
    const NoResize = function (this: unknown, n: number, options?: unknown) {
      if (options !== undefined) throw new RangeError('resizable でない');
      return new Real(n);
    } as unknown as ArrayBufferConstructor;
    vi.stubGlobal('ArrayBuffer', NoResize);
    try {
      const got = buildTiles(p, tilesOf(p, 3), pointsI);
      if (got.kind !== 'bitmap' || want.kind !== 'bitmap') throw new Error('bitmap でない');
      expect(Array.from(got.cellBlock)).toEqual(Array.from(want.cellBlock));
      expect(Array.from(got.bits)).toEqual(Array.from(want.bits));
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it('resize を持たない ArrayBuffer が返っても、倍に広げて写す配列にする', () => {
    const p = sparams({ mode: 'bitmap' });
    const pointsI: Vec3[] = [[-3, 0, 0], [-2, 0, 0], [1, 1, 1]];
    const want = buildTiles(p, tilesOf(p, 3), pointsI);
    const Real = ArrayBuffer;
    const Plain = function (this: unknown, n: number) {
      return new Real(n);
    } as unknown as ArrayBufferConstructor;
    vi.stubGlobal('ArrayBuffer', Plain);
    try {
      const got = buildTiles(p, tilesOf(p, 3), pointsI);
      if (got.kind !== 'bitmap' || want.kind !== 'bitmap') throw new Error('bitmap でない');
      expect(Array.from(got.bits)).toEqual(Array.from(want.bits));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** 種を固定した乱数(mulberry32)。 */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('UT-7084 同じ点群を 1 タイルと複数タイルで作った索引は等しい(bitmap は cellBlock・bits・count、points は count・cellStart とセルごとの代表点の集まり)', () => {
  const center: Vec3 = [0, 0, 1];
  const box: CropBox = { center, size: [6, 4, 2], yaw: Math.PI / 6 };
  const hide = [{ vertices: [[0.5, 0.25], [1, 0.25], [1, 0.75], [0.5, 0.75]] as [number, number][], bottom: 1, top: 1.5, origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const }];
  /** 範囲の外接箱より 0.3 m 広く撒いた 50,000 点(うち 2 万点は 2 度ずつ)と、格子の原点から 1・0.3・0.25 m の倍数の面の上の点、範囲の面の上の点(I)。 */
  function cloud(rangeMin: Vec3, rangeMax: Vec3): Vec3[] {
    const r = rng(20261108);
    const lo = rangeMin.map((v) => v - 0.3);
    const hi = rangeMax.map((v) => v + 0.3);
    const at = (a: number): number => lo[a]! + r() * (hi[a]! - lo[a]!);
    const out: Vec3[] = [];
    for (let i = 0; i < 50_000; i++) {
      const p: Vec3 = [at(0), at(1), at(2)];
      out.push(p);
      if (i < 20_000) out.push(p);
    }
    for (const step of [1, 0.3, 0.25]) {
      for (let i = 0; i < 3000; i++) {
        const axis = i % 3;
        const p: [number, number, number] = [at(0), at(1), at(2)];
        p[axis] = rangeMin[axis]! + Math.floor(r() * ((rangeMax[axis]! - rangeMin[axis]!) / step + 1)) * step;
        out.push(p, p);
      }
    }
    const c = Math.cos(box.yaw);
    const s = Math.sin(box.yaw);
    const h = [box.size[0] / 2 + PHYSICS_INDEX_MARGIN_M, box.size[1] / 2 + PHYSICS_INDEX_MARGIN_M, box.size[2] / 2 + PHYSICS_INDEX_MARGIN_M];
    for (let i = 0; i < 2000; i++) {
      const l = [(r() * 2 - 1) * h[0]!, (r() * 2 - 1) * h[1]!, (r() * 2 - 1) * h[2]!];
      l[i % 3] = (i & 4 ? 1 : -1) * h[i % 3]!;
      const p: Vec3 = [c * l[0]! - s * l[1]!, s * l[0]! + c * l[1]!, l[2]!];
      out.push(p, p);
    }
    return out;
  }
  it.each([['bitmap'], ['points']] as const)('%s: tileM 100・1・0.3 の索引が等しい', (mode) => {
    const p = params({ mode, origin: center, box, voxel: 0.05, cell: indexCellSize(mode, 0.05), occupancyMin: 2, hide: hide.map((h) => ({ ...h, vertices: h.vertices.map(([x, y]) => [x + center[0], y + center[1]] as [number, number]) })) });
    const range = (() => {
      const r = new IndexBuilder(p).finish();
      if (!r.ok) throw new Error(r.reason);
      const g = r.index.grid;
      return { min: g.min, max: [g.min[0] + g.nx * g.cell, g.min[1] + g.ny * g.cell, g.min[2] + g.nz * g.cell] as Vec3 };
    })();
    const pointsI = cloud(range.min, range.max);
    const results = [100, 1, 0.3].map((tileM) => {
      const r = buildNear(p, tileM, pointsI);
      if (tileM !== 100) expect(r.tiles).toBeGreaterThanOrEqual(2);
      else expect(r.tiles).toBe(1);
      return r.index;
    });
    const one = results[0]!;
    const many = results.slice(1);
    expect(one.count).toBeGreaterThan(1000);
    for (const idx of many) {
      expect(idx.count).toBe(one.count);
      if (idx.kind === 'bitmap' && one.kind === 'bitmap') {
        expect(Array.from(idx.cellBlock)).toEqual(Array.from(one.cellBlock));
        expect(Array.from(idx.bits)).toEqual(Array.from(one.bits));
      } else if (idx.kind === 'points' && one.kind === 'points') {
        expect(Array.from(idx.cellStart)).toEqual(Array.from(one.cellStart));
        const cells = one.cellStart.length - 1;
        for (let c = 0; c < cells; c++) {
          const s0 = one.cellStart[c]!;
          const s1 = one.cellStart[c + 1]!;
          if (s0 === s1) continue;
          const sortCell = (f: Float32Array): Vec3[] => pts(f.subarray(s0 * 3, s1 * 3)).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
          const a = sortCell(idx.positions);
          const b = sortCell(one.positions);
          a.forEach((q, i) => q.forEach((v, k) => expect(Math.abs(v - b[i]![k]!)).toBeLessThanOrEqual(1e-6)));
        }
      } else throw new Error('方式が違う');
    }
  });
});

describe('UT-7085 bitmap の finish はタイルの順に振ったブロックの番号をセルの番号の順へ振り直し、points の finish はタイルを通した代表点をセルの番号で並べる', () => {
  // セル (cx, cy, cz) の中の q のボクセルの中心(格子の原点 [−5.2, −5.2, −2.2]・cell 0.25・v 0.05・m 5)。
  const at = (cx: number, cy: number, cz: number, q: number): Vec3 => [-5.2 + cx * 0.25 + ((q % 5) + 0.5) * 0.05, -5.2 + cy * 0.25 + (Math.floor(q / 5) % 5 + 0.5) * 0.05, -2.2 + cz * 0.25 + (Math.floor(q / 25) + 0.5) * 0.05];
  const Z = at(1, 0, 0, 0);
  const X = at(3, 0, 0, 1);
  const Y = at(0, 1, 0, 2);
  const W = at(0, 0, 1, 3);
  const pointsI = [X, W, Y, Z];
  it('a・b. bitmap は tileM 0.5 でも 100 でも cellBlock [1] 0・[3] 1・[42] 2・[1764] 3、bits は 1・2・4・8 の 4 ブロック', () => {
    const p = sparams({ mode: 'bitmap' });
    const t = tilesOf(p, 0.5);
    expect(t[0]!.size).toBe(10);
    for (const tiles of [t, tilesOf(p, 100)]) {
      const idx = buildTiles(p, tiles, pointsI);
      if (idx.kind !== 'bitmap') throw new Error('bitmap でない');
      expect([idx.grid.nx, idx.grid.ny, idx.grid.nz]).toEqual([42, 42, 18]);
      expect(blocksOf(idx.cellBlock)).toEqual([[1, 0], [3, 1], [42, 2], [1764, 3]]);
      expect(Array.from(idx.bits)).toEqual([1, 0, 0, 0, 2, 0, 0, 0, 4, 0, 0, 0, 8, 0, 0, 0]);
    }
  });
  it('c. points は positions が Z・X・Y・W の順で、4 つのセルの cellStart の差が 1・末尾 4', () => {
    const p = sparams();
    const idx = buildTiles(p, tilesOf(p, 0.5), pointsI);
    if (idx.kind !== 'points') throw new Error('points でない');
    const got = pts(idx.positions);
    [Z, X, Y, W].forEach((want, i) => want.forEach((v, a) => expect(got[i]![a]).toBeCloseTo(v, 5)));
    for (const c of [1, 3, 42, 1764]) expect(idx.cellStart[c + 1]! - idx.cellStart[c]!).toBe(1);
    expect(idx.cellStart[idx.cellStart.length - 1]).toBe(4);
  });
});

describe('UT-7085 の分岐: 長い巡回の置換', () => {
  it('タイルを x の降順に流すと、ブロックの番号が逆順になり、並べ替えた後は 1 タイルと等しい', () => {
    const p = sparams({ mode: 'bitmap' });
    const pointsI: Vec3[] = Array.from({ length: 12 }, (_, i): Vec3 => [-5 + i * 0.85, -5 + (i % 3) * 0.3, -2 + (i % 4) * 0.25]);
    const tiles = tilesOf(p, 0.5);
    const one = buildTiles(p, tilesOf(p, 100), pointsI);
    const rev = buildTiles(p, [...tiles].reverse(), pointsI);
    if (one.kind !== 'bitmap' || rev.kind !== 'bitmap') throw new Error('bitmap でない');
    expect(Array.from(rev.cellBlock)).toEqual(Array.from(one.cellBlock));
    expect(Array.from(rev.bits)).toEqual(Array.from(one.bits));
  });
});

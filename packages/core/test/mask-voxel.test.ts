// ボクセルの色(詳細設計 §4.17.1。test-unit/mask-fill-voxel.yml の UT-888・UT-889・UT-890・UT-W321・UT-W325)。
// 期待の添字・鍵・色は試験が手で求める(voxel.ts の式を通さない)。
import { describe, expect, it } from 'vitest';
import { boundingSphere, prismBox } from '../src/mask/geometry.ts';
import type { CloudMaskContext, PlannedVolume, VoxelPartial } from '../src/mask/types.ts';
import { buildVoxelColorTable, lookupVoxelColor, voxelGridOf, voxelKey, VoxelSumTable, type VoxelGrid } from '../src/mask/voxel.ts';
import { parsePotreeMetadata } from '../src/potree/potree-cloud.ts';
import { InlinePool } from '../src/workers/pool.ts';
import type { OctreeNodeCollectTaskResult, PlyCollectTaskResult } from '../src/workers/tasks.ts';
import { makeMaskPotree, makePly } from './synth/index.ts';

const S = 0.25;

/** 詰めた色 → [r, g, b]。 */
const unpack = (packed: number): number[] => [(packed >>> 16) & 0xff, (packed >>> 8) & 0xff, packed & 0xff];

/** 表の鍵 → [r, g, b, 数] の和(全部の鍵)。 */
function sumsOf(table: VoxelSumTable): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (const [key, i] of table.entries()) {
    const acc = new Float64Array(4);
    table.accumulate(i, acc);
    out.set(key, [...acc]);
  }
  return out;
}

/** 色の表の鍵の集合(空でない升)。 */
function tableKeys(table: { readonly keys: Float64Array }): number[] {
  return [...table.keys].filter((k) => k >= 0).sort((a, b) => a - b);
}

describe('UT-888 点の添字は各軸 ⌊座標 / s⌋ でサイト座標の原点に揃い、負の座標・境界ちょうども同じ規則で、鍵は範囲からの差で 0〜升の数 − 1', () => {
  it('UT-888 1. x の添字は 0・0・1・2・−1・−1・−2', () => {
    // bx = −10・ny = nz = 1 の格子なら、鍵 = x の添字 + 10。
    const grid: VoxelGrid = { size: S, bx: -10, by: 0, bz: 0, nx: 100, ny: 1, nz: 1 };
    const index = (x: number): number => voxelKey(grid, x, 0, 0) - 10;
    expect([0, 0.2499, 0.25, 0.5, -0.0001, -0.25, -0.2501].map(index)).toEqual([0, 0, 1, 2, -1, -1, -2]);
  });

  it('UT-888 2. UT-887 a の範囲で鍵は 0・59・19', () => {
    const grid = voxelGridOf({ min: [0, -0.5, -0.1], max: [1, 0.25, 0.3] }, 25);
    expect(grid).toEqual({ size: S, bx: 0, by: -2, bz: -1, nx: 5, ny: 4, nz: 3 });
    // (1, 0.25, 0.3) は添字 (4, 1, 1) → 差 (4, 3, 2) → (4 × 4 + 3) × 3 + 2 = 59。(0.3, 0.1, 0.2) は (1, 0, 0) → 差 (1, 2, 1) → (1 × 4 + 2) × 3 + 1 = 19。
    expect([voxelKey(grid, 0, -0.5, -0.1), voxelKey(grid, 1, 0.25, 0.3), voxelKey(grid, 0.3, 0.1, 0.2)]).toEqual([0, 59, 19]);
  });

  it('UT-888 3. 外接箱の位置によらず同じ升の点は同じ鍵、隣の升は違う鍵', () => {
    for (const box of [
      { min: [0, -0.5, -0.1], max: [1, 0.25, 0.3] },
      { min: [0.6, -0.5, -0.1], max: [2, 0.25, 0.3] },
    ] as const) {
      const grid = voxelGridOf(box, 25);
      const a = voxelKey(grid, 0.6, 0, 0);
      expect(voxelKey(grid, 0.74, 0, 0)).toBe(a);
      expect(voxelKey(grid, 0.76, 0, 0)).not.toBe(a);
    }
  });
});

/** 柱 [x0,x1] × [y0,y1] z a〜b(サイト座標)の計画済みのボリューム。 */
function prism(id: string, method: PlannedVolume['pointCloud']['method'], x: readonly [number, number], y: readonly [number, number], z: readonly [number, number]): PlannedVolume {
  const polygon = [
    [x[0], y[0]],
    [x[1], y[0]],
    [x[1], y[1]],
    [x[0], y[1]],
  ] as const;
  const box = prismBox(polygon, z[0], z[1]);
  return {
    id,
    name: id,
    pointCloud: { method, strengthCm: 5, fillColor: '#808080' },
    panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' },
    polygon,
    zBottom: z[0],
    zTop: z[1],
    box,
    sphere: boundingSphere(box),
  };
}

const IDENTITY = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const, translation: [0, 0, 0] as const };

describe('UT-889 ボクセルの和は 16 ビットの単位(八分木は × 256 ÷ 色の倍率、PLY は × 256)で足し、足す順によらず同じ和と数になる', () => {
  it('UT-889 1・2. collect の値は鍵 1 件の配列で、表の和は (5376, 10752, 73983)・数 3、順によらない', async () => {
    const V = prism('V', 'blur', [0, 0.25], [0, 0.25], [0, 0.25]);
    const grid = voxelGridOf(V.box, 25);
    const pool = new InlinePool();
    const node = async (color: readonly [number, number, number], rgbMax: number[], colorScale: 1 | 256): Promise<OctreeNodeCollectTaskResult> => {
      const potree = makeMaskPotree({ nodes: { r: [{ position: [0.125, 0.125, 0.125], color }] }, depth: 0, rgbMax });
      const n = potree.node('r');
      const context: CloudMaskContext = { siteTransform: IDENTITY, volumes: [V], scale: [0.125, 0.125, 0.125], offset: [-5, -5, -5], colorScale };
      return (await pool.run({
        kind: 'octreeNodeCollect',
        entry: 'd0/cloud/octree.bin',
        node: 'r',
        pointCount: n.pointCount,
        attributes: parsePotreeMetadata(potree.metadataText).attributes,
        context,
        compressed: n.compressed,
        targets: [{ grid }],
      })) as OctreeNodeCollectTaskResult;
    };
    const a = await node([10, 20, 30], [255, 255, 255], 1);
    const b = await node([2560, 5120, 65535], [65535, 65535, 65535], 256);
    const ply = (await pool.run({
      kind: 'plyCollect',
      entry: 'd0/pointcloud-pcs.ply',
      bytes: makePly({ vertices: [{ position: [0.125, 0.125, 0.125], color: [1, 2, 3], normal: [0, 0, 1], curvature: 0 }] }).bytes,
      context: { siteTransform: IDENTITY, volumes: [V] },
      targets: [{ grid }],
    })) as PlyCollectTaskResult;

    const partials: VoxelPartial[] = [];
    for (const r of [a, b]) {
      expect(r.voxels).toHaveLength(1);
      expect(r.voxels[0]?.keys).toHaveLength(1);
      expect(r.sums).toEqual([null]);
      partials.push(r.voxels[0] as VoxelPartial);
    }
    expect(Object.keys(ply).sort()).toEqual(['kind', 'voxels']);
    expect(ply.voxels[0]?.keys).toHaveLength(1);
    partials.push(ply.voxels[0] as VoxelPartial);

    const forward = new VoxelSumTable();
    for (const p of partials) forward.addPartial(p);
    const backward = new VoxelSumTable();
    for (const p of [...partials].reverse()) backward.addPartial(p);
    const key = partials[0]!.keys[0]!;
    expect(sumsOf(forward)).toEqual(new Map([[key, [5376, 10752, 73983, 3]]]));
    expect(sumsOf(backward)).toEqual(sumsOf(forward));
  });
});

describe('UT-890 色の表は mosaic が自分のボクセル、blur が自分と周り 26 個(範囲の外は飛ばす)の和で、⌊(2 × 和 + 256 × 数) ÷ (2 × 256 × 数)⌋ を 255 で頭打ちにする', () => {
  const grid: VoxelGrid = { size: S, bx: 0, by: 0, bz: 0, nx: 4, ny: 1, nz: 1 };
  const sums = (): VoxelSumTable => {
    const t = new VoxelSumTable();
    t.add(0, 10 * 256, 10 * 256, 10 * 256, 1);
    t.add(0, 11 * 256, 11 * 256, 11 * 256, 1);
    t.add(1, 100 * 256, 100 * 256, 100 * 256, 1);
    t.add(3, 65535, 65535, 65535, 1);
    return t;
  };
  const colors = (mode: 'blur' | 'mosaic') => {
    const table = buildVoxelColorTable(sums(), grid, mode);
    return { keys: tableKeys(table), color: (k: number) => unpack(lookupVoxelColor(table, k)) };
  };

  it('UT-890 1・3. mosaic は 11・100・255 で、鍵の集合は { 0, 1, 3 }', () => {
    const m = colors('mosaic');
    expect([m.color(0), m.color(1), m.color(3)]).toEqual([[11, 11, 11], [100, 100, 100], [255, 255, 255]]);
    expect(m.keys).toEqual([0, 1, 3]);
  });

  it('UT-890 2・3. blur は 40・40・255 で、鍵の集合は { 0, 1, 3 }', () => {
    const b = colors('blur');
    expect([b.color(0), b.color(1), b.color(3)]).toEqual([[40, 40, 40], [40, 40, 40], [255, 255, 255]]);
    expect(b.keys).toEqual([0, 1, 3]);
  });
});

describe('UT-W321 和の表の開番地法は埋まりを半分以下に保って広げ、広げた後も全部の鍵の和と数を引ける', () => {
  const keys = [...Array.from({ length: 1000 }, (_, k) => k), ...Array.from({ length: 100 }, (_, k) => 2 ** 52 + k)];
  const run = (order: readonly number[]): Map<number, number[]> => {
    const t = new VoxelSumTable();
    let added = 0;
    const add = (k: number): void => {
      t.add(k, k % 7, k % 11, k % 13, 1);
      added++;
      expect(t.capacity).toBeGreaterThanOrEqual(2 * t.size);
    };
    for (const k of order) add(k);
    for (let k = 0; k < 100; k++) add(k);
    expect(added).toBe(1200);
    return sumsOf(t);
  };

  it('UT-W321 1・2. どの時点でも大きさ ≥ 2 × 鍵の数で、足し終えた表が期待と完全一致し、昇順と逆順で同じ', () => {
    const want = new Map<number, number[]>();
    for (const k of keys) {
      const n = k < 100 ? 2 : 1;
      want.set(k, [(k % 7) * n, (k % 11) * n, (k % 13) * n, n]);
    }
    const asc = run(keys);
    expect(asc).toEqual(want);
    expect(run([...keys].reverse())).toEqual(asc);
  });
});

describe('UT-W325 blur の周りは 3 軸の 26 個で、隅のボクセルは範囲の中の 7 個だけを足し、2 つ離れたボクセルは混ぜない', () => {
  const grid: VoxelGrid = { size: S, bx: 0, by: 0, bz: 0, nx: 3, ny: 3, nz: 3 };
  /** 添字 (x, y, z) → 鍵((x × 3 + y) × 3 + z)。 */
  const key = (x: number, y: number, z: number): number => (x * 3 + y) * 3 + z;
  const table = (): VoxelSumTable => {
    const t = new VoxelSumTable();
    t.add(key(0, 0, 0), 0, 0, 0, 1);
    t.add(key(1, 1, 1), 90 * 256, 90 * 256, 90 * 256, 1);
    t.add(key(2, 2, 2), 255 * 256, 255 * 256, 255 * 256, 1);
    return t;
  };
  const read = (mode: 'blur' | 'mosaic'): number[] => {
    const c = buildVoxelColorTable(table(), grid, mode);
    return [key(0, 0, 0), key(1, 1, 1), key(2, 2, 2)].map((k) => unpack(lookupVoxelColor(c, k))[0] as number);
  };

  it('UT-W325 1. blur は 45・115・173', () => {
    expect(read('blur')).toEqual([45, 115, 173]);
  });
  it('UT-W325 2. mosaic は 0・90・255', () => {
    expect(read('mosaic')).toEqual([0, 90, 255]);
  });
});

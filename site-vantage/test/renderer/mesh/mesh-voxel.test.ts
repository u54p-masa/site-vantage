// renderer/mesh/mesh-voxel.ts の間引き(詳細設計 §17.5.3・§17.10、要件 AC-428)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { localToSite } from '../../../src/shared/mesh-box.ts';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type MeshChunk, type MeshDone, handleMeshMessage, newMeshWorkerState } from '../../../src/renderer/mesh/mesh-protocol.ts';
import {
  VOXEL_ENTRY_BYTES,
  VOXEL_INDEX_MAX,
  VOXEL_INDEX_MIN,
  VOXEL_POINTS_MAX,
  VoxelAccumulator,
  packVoxelKey,
  quantize,
  unpackVoxelKey,
  voxelKeyHash,
} from '../../../src/renderer/mesh/mesh-voxel.ts';
import { begin, collector, node } from './mesh-fakes.ts';
import { buildTileGrid, outputOrigin } from '../../../src/shared/tile-grid.ts';
import { VOXEL_TABLE_LIMIT_BYTES as VOXEL_TABLE_LIMIT_BYTES_TEST } from '../../../src/renderer/mesh/mesh-voxel.ts';

/** 倍精度の次の値(上へ)。 */
function nextUp(x: number): number {
  const dv = new DataView(new ArrayBuffer(8));
  dv.setFloat64(0, x);
  const bits = dv.getBigUint64(0);
  dv.setBigUint64(0, x >= 0 ? bits + 1n : bits - 1n);
  return dv.getFloat64(0);
}
function nextDown(x: number): number {
  return -nextUp(-x);
}
/** x × 10,000 が倍精度でちょうど t になる x(t / 10,000 の前後 64 個の値から探す。無ければ null)。 */
function exactTimes(t: number): number | null {
  let up = t / 10_000;
  let down = up;
  for (let i = 0; i < 64; i++) {
    if (up * 10_000 === t) return up;
    if (down * 10_000 === t) return down;
    up = nextUp(up);
    down = nextDown(down);
  }
  return null;
}

/** 乱数(決まった種の xorshift)。 */
function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

const FRAME = { origin: [10, 20, 1.5] as Vec3, yaw: Math.PI / 6 };
const BOX = { center: [0, 0, 0] as Vec3, half: [1, 1, 0.5] as Vec3 };
const RANGE = { center: [0, 0, 0] as Vec3, half: [2, 2, 1.5] as Vec3 };

/** 1/4096 m の倍数のサイト座標(nodeMin からの単精度の差が正確に表せる)。 */
function roomPoints(n: number): { sites: Vec3[]; colors: [number, number, number][] } {
  const r = rng(42);
  const sites: Vec3[] = [];
  const colors: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const l: Vec3 = [(r() * 2 - 1) * 2.2, (r() * 2 - 1) * 2.2, (r() * 2 - 1) * 1.6];
    const s = localToSite(FRAME, l);
    sites.push([Math.round(s[0] * 4096) / 4096, Math.round(s[1] * 4096) / 4096, Math.round(s[2] * 4096) / 4096]);
    colors.push([Math.floor(r() * 256), Math.floor(r() * 256), Math.floor(r() * 256)]);
  }
  return { sites, colors };
}

function runNodes(groups: { min: Vec3; idx: number[] }[], data: { sites: Vec3[]; colors: [number, number, number][] }): { chunks: MeshChunk[]; done: MeshDone } {
  const st = newMeshWorkerState();
  const c = collector();
  handleMeshMessage(st, begin({ frame: FRAME, box: BOX, range: RANGE }), c.post);
  for (const g of groups) handleMeshMessage(st, node(g.min, g.idx.map((i) => data.sites[i]!), g.idx.map((i) => data.colors[i]!)), c.post);
  handleMeshMessage(st, { type: 'finish', generation: 1 }, c.post);
  return { chunks: c.out.filter((m): m is MeshChunk => m.type === 'chunk'), done: c.out.find((m): m is MeshDone => m.type === 'done')! };
}

function shuffle<T>(a: T[], seed: number): T[] {
  const r = rng(seed);
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

function split(idx: number[], parts: number, seed: number): { min: Vec3; idx: number[] }[] {
  const r = rng(seed);
  const out: { min: Vec3; idx: number[] }[] = Array.from({ length: parts }, () => ({ min: [Math.floor(r() * 8) + 6, Math.floor(r() * 8) + 16, Math.floor(r() * 3)] as Vec3, idx: [] as number[] }));
  idx.forEach((i) => out[Math.floor(r() * parts)]!.idx.push(i));
  return out;
}

describe('UT-2090 間引きは点の届く順とノードの分け方に依らず同じ代表の点になる(AC-428)', () => {
  it('1 ノード・順を入れ替えた 7 ノード・別の順と nodeMin の 13 ノードで代表の点の位置と色がバイト単位で一致する', () => {
    const data = roomPoints(200_000);
    const all = data.sites.map((_, i) => i);
    const a = runNodes([{ min: [8, 18, 0], idx: all }], data);
    const b = runNodes(split(shuffle([...all], 1), 7, 2), data);
    const c = runNodes(split(shuffle([...all], 3), 13, 4), data);
    const bytes = (r: { chunks: MeshChunk[] }): Buffer => Buffer.concat(r.chunks.flatMap((ch) => [Buffer.from(ch.positions.buffer), Buffer.from(ch.colors)]));
    expect(a.done.representatives).toBeGreaterThan(1000);
    expect(bytes(b).equals(bytes(a))).toBe(true);
    expect(bytes(c).equals(bytes(a))).toBe(true);
    expect(b.done).toEqual(a.done);
    expect(c.done).toEqual(a.done);
  }, 60_000);
});

describe('UT-2091 ボクセルの番号は 0.1 mm の整数の ⌊(q − 原点の q) ÷ (v × 10,000)⌋ で、q は 0 から遠い側へ四捨五入する', () => {
  const at = (x: number, origin: Vec3 = [0, 0, 0]): number => new VoxelAccumulator(0.02, origin).locate(x, 0, 0).index[0];
  it('a〜f: 0.0199 → 0、0.02 → 1、−0.0001 → −1、−0.02 → −1、0.019951 → 1、原点 0.005 で 0.024 → 0', () => {
    expect(at(0.0199)).toBe(0);
    expect(at(0.02)).toBe(1);
    expect(at(-0.0001)).toBe(-1);
    expect(at(-0.02)).toBe(-1);
    expect(quantize(0.019951)).toBe(200);
    expect(at(0.019951)).toBe(1);
    expect(at(0.024, [0.005, 0, 0])).toBe(0);
    // 角からの差も 0.1 mm の整数(負の座標は角が下)。
    expect(new VoxelAccumulator(0.02, [0, 0, 0]).locate(-0.0001, 0, 0).diff[0]).toBe(199);
  });
  it('h: x × 10,000 がちょうど ±0.5・±2.5 の x は q が ±1・±3(Math.round の −0.5 → 0 にならない)。±1.5 になる倍精度の x は無い', () => {
    const want: [number, number][] = [
      [0.5, 1],
      [-0.5, -1],
      [2.5, 3],
      [-2.5, -3],
    ];
    for (const [t, q] of want) {
      const x = exactTimes(t);
      expect(x).not.toBeNull();
      expect(quantize(x!)).toBe(q);
    }
    expect(Math.round(exactTimes(-0.5)! * 10_000)).toBe(-0);
    // 1.5 ÷ 10,000 の近くに x × 10,000 が 1.5 ちょうどになる倍精度の値は無い(単体試験仕様の値の制約。報告に書く)。
    expect(exactTimes(1.5)).toBeNull();
    expect(exactTimes(-1.5)).toBeNull();
  });
  const vectors = join(process.cwd(), 'inference/tests/vectors/mesh-voxel.json');
  it.skipIf(!existsSync(vectors))('g: mesh-voxel.json の全例で番号と角からの差が期待の値', () => {
    const v = JSON.parse(readFileSync(vectors, 'utf8')) as { cases: { note: string; point: Vec3; voxel: number; origin: Vec3; q: Vec3; index: Vec3; offset: Vec3 }[] };
    expect(v.cases.length).toBeGreaterThan(0);
    for (const c of v.cases) {
      const got = new VoxelAccumulator(c.voxel, c.origin).locate(c.point[0], c.point[1], c.point[2]);
      expect(c.point.map(quantize), c.note).toEqual([...c.q]);
      expect([...got.index], c.note).toEqual([...c.index]);
      expect([...got.diff], c.note).toEqual([...c.offset]);
    }
  });
});

describe('UT-2092 範囲の中の点だけを足し、点はノード基準から倍精度でサイト座標へ移して L にする', () => {
  it('L (2.9998, 0, 0)・(0, −2.4998, 2.4998) は足され (3.0002, 0, 0)・(0, 0, 2.5002) は足されない', () => {
    const frame = { origin: [100000.25, 200000.5, 50] as Vec3, yaw: Math.PI / 2 };
    const range = { center: [0, 0, 0] as Vec3, half: [3, 2.5, 2.5] as Vec3 };
    const box = { center: [0, 0, 0] as Vec3, half: [2, 1.5, 1.5] as Vec3 };
    const ls: Vec3[] = [
      [2.9998, 0, 0],
      [3.0002, 0, 0],
      [0, -2.4998, 2.4998],
      [0, 0, 2.5002],
    ];
    const nodeMin: Vec3 = [100000, 200000, 49];
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box, range }), c.post);
    handleMeshMessage(st, node(nodeMin, ls.map((l) => localToSite(frame, l)), ls.map(() => [1, 2, 3] as [number, number, number])), c.post);
    handleMeshMessage(st, { type: 'finish', generation: 1 }, c.post);
    const done = c.out.find((m): m is MeshDone => m.type === 'done')!;
    expect(done.rangePoints).toBe(2);
    expect(done.representatives).toBe(2);
    const chunk = c.out.find((m): m is MeshChunk => m.type === 'chunk')!;
    // 並びは番号の辞書順: (0, −125, 124) が先、(149, 0, 0) が後。
    const reps = [0, 1].map((i) => [...chunk.positions.subarray(i * 3, i * 3 + 3)]);
    const near = (got: number[], want: Vec3): boolean => got.every((g, i) => Math.abs(g - want[i]!) <= 1e-4);
    expect(near(reps[1]!, [2.9998, 0, 0])).toBe(true);
    expect(near(reps[0]!, [0, -2.4998, 2.4998])).toBe(true);
  });
});

describe('UT-2093 代表の点は角 + 差の和 ÷ 点の数の単精度、色は和 ÷ 点の数の四捨五入', () => {
  it('a: 2 点の平均の位置と (11, 21, 31)(10.5 を切り上げ) b: 黒と白で 128', () => {
    const a = new VoxelAccumulator(0.02, [0, 0, 0]);
    a.add(0.001, 0.002, 0.003, 10, 20, 30);
    a.add(0.003, 0.004, 0.005, 11, 21, 31);
    const [ca] = a.finish();
    expect([...ca!.positions]).toEqual([Math.fround(0.002), Math.fround(0.003), Math.fround(0.004)]);
    expect([...ca!.colors]).toEqual([11, 21, 31]);
    const b = new VoxelAccumulator(0.02, [0, 0, 0]);
    b.add(0.001, 0.001, 0.001, 0, 0, 0);
    b.add(0.002, 0.002, 0.002, 255, 255, 255);
    expect([...b.finish()[0]!.colors]).toEqual([128, 128, 128]);
  });
});

describe('UT-2094 1 ボクセルの点の数が 2²² に達したら、そのボクセルへは足さない', () => {
  it('2²² 点の後の 10 点は足さず、代表の点は角 + 0.01 m', () => {
    const v = new VoxelAccumulator(0.02, [0, 0, 0]);
    for (let i = 0; i < VOXEL_POINTS_MAX; i++) v.add(0.01, 0.01, 0.01, 100, 100, 100);
    for (let i = 0; i < 10; i++) v.add(0.019, 0.019, 0.019, 0, 0, 0);
    expect(v.countAt(0, 0, 0)).toBe(VOXEL_POINTS_MAX);
    const [c] = v.finish();
    expect([...c!.positions]).toEqual([Math.fround(0.01), Math.fround(0.01), Math.fround(0.01)]);
    expect([...c!.colors]).toEqual([100, 100, 100]);
  });
});

describe('UT-2095 ボクセルの表の確保が上限に達したら voxelMemory を返して表を捨てる', () => {
  it('c: 上限 N の begin を handleMeshMessage に渡し、上限の手前まで足してから広げの要る 1 点で failure voxelMemory、以後の node を足さない', () => {
    // 初めの表は 16 項目(576 バイト)。負荷率 0.9 で 15 個めのボクセルが 32 項目への広げを要る。
    const N = 32 * VOXEL_ENTRY_BYTES;
    const st = newMeshWorkerState();
    const c = collector();
    const frame = { origin: [0, 0, 0] as Vec3, yaw: 0 };
    const range = { center: [0, 0, 0] as Vec3, half: [10, 10, 10] as Vec3 };
    handleMeshMessage(st, begin({ frame, box: range, range, tableLimitBytes: N }), c.post);
    const pts = (n: number, from: number): Vec3[] => Array.from({ length: n }, (_, i) => [0.01 + 0.02 * (from + i), 0.01, 0.01] as Vec3);
    handleMeshMessage(st, node([0, 0, 0], pts(14, 0), pts(14, 0).map(() => [0, 0, 0] as [number, number, number])), c.post);
    expect(c.out.at(-1)).toEqual({ type: 'ack', generation: 1, nodes: 1 });
    handleMeshMessage(st, node([0, 0, 0], pts(1, 14), [[0, 0, 0]]), c.post);
    expect(c.out.at(-1)).toEqual({ type: 'failure', generation: 1, reason: 'voxelMemory' });
    expect(st.voxels).toBeNull();
    const before = c.out.length;
    handleMeshMessage(st, node([0, 0, 0], pts(1, 20), [[0, 0, 0]]), c.post);
    expect(c.out.length).toBe(before);
  });
});

describe('UT-2096 代表の点は番号の (x, y, z) の符号付きの辞書順に並べ、1,000,000 点ごとの塊で返す', () => {
  it('a: (−1, −2, 3)・(−1, 5, 0)・(0, −1, 9)・(0, 0, 0) の順', () => {
    const v = new VoxelAccumulator(0.02, [0, 0, 0]);
    const at = (k: Vec3): Vec3 => [k[0] * 0.02 + 0.01, k[1] * 0.02 + 0.01, k[2] * 0.02 + 0.01];
    for (const k of [
      [0, 0, 0],
      [-1, 5, 0],
      [0, -1, 9],
      [-1, -2, 3],
    ] as Vec3[]) {
      const p = at(k);
      v.add(p[0], p[1], p[2], 0, 0, 0);
    }
    const [c] = v.finish();
    const idx = [0, 1, 2, 3].map((i) => [0, 1, 2].map((a) => Math.floor(c!.positions[i * 3 + a]! / 0.02)));
    expect(idx).toEqual([
      [-1, -2, 3],
      [-1, 5, 0],
      [0, -1, 9],
      [0, 0, 0],
    ]);
  });
  it('b: 代表の点 2,500,000 は 1,000,000・1,000,000・500,000 点の塊 0・1・2', () => {
    const v = new VoxelAccumulator(0.02, [0, 0, 0]);
    for (let i = 0; i < 2_500_000; i++) v.add(0.02 * (i % 2000) + 0.01, 0.02 * Math.floor(i / 2000) + 0.01, 0.01, 0, 0, 0);
    const chunks = v.finish();
    expect(chunks.map((c) => [c.seq, c.count])).toEqual([
      [0, 1_000_000],
      [1, 1_000_000],
      [2, 500_000],
    ]);
  }, 60_000);
});

describe('UT-W1130 ボクセルの表の広げと衝突と鍵の詰めの分岐', () => {
  it('a: 負荷率 0.9 をまたぐ数のボクセルを足しても全ボクセルの和が保たれる', () => {
    const v = new VoxelAccumulator(0.02, [0, 0, 0]);
    for (let i = 0; i < 100; i++) for (let k = 0; k <= i % 3; k++) v.add(0.02 * i + 0.01, 0.01, 0.01, 0, 0, 0);
    expect(v.size).toBe(100);
    for (let i = 0; i < 100; i++) expect(v.countAt(i, 0, 0)).toBe((i % 3) + 1);
  });
  it('b: 同じ番地に落ちる番号の組は別のボクセルとして足される', () => {
    const base = packVoxelKey(0, 0, 0)!;
    let other: number | null = null;
    for (let k = 1; k < 10_000 && other === null; k++) {
      const key = packVoxelKey(k, 0, 0)!;
      if ((voxelKeyHash(key[0], key[1]) & 15) === (voxelKeyHash(base[0], base[1]) & 15)) other = k;
    }
    expect(other).not.toBeNull();
    const v = new VoxelAccumulator(0.02, [0, 0, 0]);
    v.add(0.01, 0.01, 0.01, 0, 0, 0);
    v.add(0.02 * other! + 0.01, 0.01, 0.01, 0, 0, 0);
    v.add(0.02 * other! + 0.01, 0.01, 0.01, 0, 0, 0);
    expect(v.countAt(0, 0, 0)).toBe(1);
    expect(v.countAt(other!, 0, 0)).toBe(2);
  });
  it('c: 各軸が −2²⁰・2²⁰ − 1 の番号は鍵から戻り、その外は詰められない', () => {
    for (const k of [
      [VOXEL_INDEX_MIN, VOXEL_INDEX_MAX, 0],
      [VOXEL_INDEX_MAX, VOXEL_INDEX_MIN, VOXEL_INDEX_MAX],
      [-1, -1, -1],
    ] as Vec3[]) {
      const key = packVoxelKey(k[0], k[1], k[2])!;
      expect([...unpackVoxelKey(key[0], key[1])]).toEqual([...k]);
    }
    expect(packVoxelKey(VOXEL_INDEX_MAX + 1, 0, 0)).toBeNull();
    expect(packVoxelKey(0, VOXEL_INDEX_MIN - 1, 0)).toBeNull();
  });
});

describe('UT-2528 R で間引いて o_t を 0.1 mm の整数で引くと、重なりの中の点の代表がどのタイルでも同じ R の値になる', () => {
  // W 12.34567・D 10・H 2.5、s 10: A1 の芯の中心 x = (−6.172835 + 3.827165) ÷ 2 は 0.1 mm の格子に乗らない。重なりは x ∈ [2.827165, 4.827165]。
  const grid = buildTileGrid([12.34567, 10, 2.5], 10, 1);
  const a1 = grid.tiles.find((t) => t.name === 'A1')!;
  const b1 = grid.tiles.find((t) => t.name === 'B1')!;
  const oA = outputOrigin(a1.core);
  const oB = outputOrigin(b1.core);
  // 1,000 点(10 × 10 × 10、間隔 0.05 m)。どの点も別のボクセル(0.02 m)に入る。
  const points: Vec3[] = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) for (let k = 0; k < 10; k++) points.push([3.0013 + 0.05 * i, -1.0027 + 0.05 * j, 0.5031 + 0.05 * k]);
  const run = (o: Vec3): Float32Array => {
    const v = new VoxelAccumulator(0.02, [0, 0, 0], VOXEL_TABLE_LIMIT_BYTES_TEST, o);
    for (const p of points) v.add(p[0], p[1], p[2], 10, 20, 30);
    const chunks = v.finish();
    const out = new Float32Array(chunks.reduce((n, c) => n + c.positions.length, 0));
    let at = 0;
    for (const c of chunks) {
      out.set(c.positions, at);
      at += c.positions.length;
    }
    return out;
  };
  it('両方の代表の点の列が同じボクセルの番号(同じ順と数)を持ち、代表の点 + o_t を 0.1 mm の整数で比べると一致する', () => {
    expect(oA[0]).not.toBe((a1.core.min[0] + a1.core.max[0]) / 2);
    const a = run(oA);
    const b = run(oB);
    expect(a.length).toBe(3000);
    expect(b.length).toBe(3000);
    for (let i = 0; i < 1000; i++) {
      for (let k = 0; k < 3; k++) {
        const qa = Math.round((a[3 * i + k]! + oA[k]!) * 10_000);
        const qb = Math.round((b[3 * i + k]! + oB[k]!) * 10_000);
        expect(qa).toBe(qb);
      }
    }
    // 1 点のボクセルの代表は点を 0.1 mm にしたものそのもの。
    const want = new Set(points.map((p) => p.map(quantize).join(',')));
    const got = new Set<string>();
    for (let i = 0; i < 1000; i++) got.add([0, 1, 2].map((k) => Math.round((a[3 * i + k]! + oA[k]!) * 10_000)).join(','));
    expect(got).toEqual(want);
  });
  it('begin の voxel.outputOrigin は worker の間引きに渡り、無ければ 0(§16 の 1 つの箱の形のまま)', () => {
    const frame = { origin: [0, 0, 0] as Vec3, yaw: 0 };
    const box = { center: [0, 0, 1.25] as Vec3, half: [10, 10, 10] as Vec3 };
    const send = (o: Vec3 | undefined): Float32Array => {
      const state = newMeshWorkerState();
      const { out, post } = collector();
      const b = begin({ frame, box, range: box });
      handleMeshMessage(state, o === undefined ? b : { ...b, voxel: { ...b.voxel, outputOrigin: o } }, post);
      handleMeshMessage(state, node([0, 0, 0], [[1.0001, 2.0001, 0.0001]], [[1, 2, 3]]), post);
      handleMeshMessage(state, { type: 'finish', generation: 1 }, post);
      return (out.find((m) => m.type === 'chunk') as MeshChunk).positions;
    };
    const plain = send(undefined);
    const shifted = send([1, 2, 0]);
    expect(Math.round(plain[0]! * 10_000)).toBe(10_001);
    expect(Math.round(shifted[0]! * 10_000)).toBe(1);
    expect(Math.round(shifted[1]! * 10_000)).toBe(1);
  });
});

describe('UT-7047 VoxelAccumulator.finish の点の数の下限は既定 1 で結果を変えず、下限 2 で 1 点のボクセルを落とす(詳細設計 §65.4.2)', () => {
  const fill = (): VoxelAccumulator => {
    const v = new VoxelAccumulator(0.1, [0, 0, 0]);
    v.add(0.05, 0.05, 0.05, 1, 2, 3);
    v.add(0.55, 0.05, 0.05, 1, 2, 3);
    for (let i = 0; i < 3; i++) v.add(1.05 + i * 0.01, 0.05, 0.05, 1, 2, 3);
    return v;
  };
  it('a・b・c は代表点 3 つで同じ結果、d は 3 点のボクセルだけ', () => {
    const a = fill().finish();
    const b = fill().finish(1_000_000);
    const c = fill().finish(1_000_000, 1);
    expect(a[0]!.count).toBe(3);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
    const d = fill().finish(1_000_000, 2);
    expect(d[0]!.count).toBe(1);
    expect(d[0]!.positions[0]).toBeCloseTo(1.06, 4);
  });
});

// ボクセルの色(詳細設計 §4.17.1)。点群の blur・mosaic の色を決める集計と表を、純粋な関数とデータ構造として置く。
// worker(集計と塗り)と主スレッド(和の合流と色の表の作成)が同じ関数で鍵を作るので、両者の鍵は食い違わない。
// 幾何の入口(geometry.ts)から cloud-preview.ts を通して値で辿る(点群のプレビューの判定が lookupVoxelColor・voxelKey を使う。詳細設計 §4.50)ので、
// Node の API・zod を import しない(入口の不変条件。§1.9)。和の表と色の表を作る集計(VoxelSumTable・buildVoxelColorTable)はレンダラから呼ばない。
import type { Box3, VoxelPartial } from './types.ts';

/** 全ボリュームの和の表の鍵の数の合計の上限(§4.17.1。1 GB の目安から決めた)。 */
export const VOXEL_LIMIT = 2_000_000;

/** 鍵の範囲の上限(鍵を 0 以上 2^53 未満の整数に収める。§4.12)。 */
export const VOXEL_KEY_SPACE = 2 ** 53;

/**
 * ボリューム 1 つの格子。サイト座標の原点に揃えた一辺 size(m)で、点の添字は各軸 ⌊座標 / size⌋。
 * 外接箱の min・max の添字から範囲 (bx, by, bz)・(nx, ny, nz) を持つ。
 */
export interface VoxelGrid {
  readonly size: number;
  readonly bx: number;
  readonly by: number;
  readonly bz: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
}

/** 外接箱を一辺 strengthCm / 100 m で区切った格子。 */
export function voxelGridOf(box: Box3, strengthCm: number): VoxelGrid {
  const size = strengthCm / 100;
  const lo = box.min.map((v) => Math.floor(v / size)) as [number, number, number];
  const hi = box.max.map((v) => Math.floor(v / size)) as [number, number, number];
  return { size, bx: lo[0], by: lo[1], bz: lo[2], nx: hi[0] - lo[0] + 1, ny: hi[1] - lo[1] + 1, nz: hi[2] - lo[2] + 1 };
}

/** 格子の升の数(2^53 を超えれば VOXEL_LIMIT。計画が見る)。 */
export function voxelCellCount(grid: VoxelGrid): number {
  return grid.nx * grid.ny * grid.nz;
}

/** サイト座標の点の鍵 ((ix − bx) × ny + (iy − by)) × nz + (iz − bz)。点は外接箱の中にあるので範囲に収まる。 */
export function voxelKey(grid: VoxelGrid, x: number, y: number, z: number): number {
  const ix = Math.floor(x / grid.size) - grid.bx;
  const iy = Math.floor(y / grid.size) - grid.by;
  const iz = Math.floor(z / grid.size) - grid.bz;
  return (ix * grid.ny + iy) * grid.nz + iz;
}

/** 鍵 → 開番地法の最初の位置(capacity は 2 のべき)。 */
function slotOf(key: number, capacity: number): number {
  const lo = key % 4294967296 >>> 0;
  const hi = Math.floor(key / 4294967296) >>> 0;
  let h = Math.imul(lo ^ Math.imul(hi, 0x85ebca6b), 0x9e3779b1);
  h ^= h >>> 16;
  return h & (capacity - 1);
}

/** 空きの印(鍵は 0 以上)。 */
const EMPTY = -1;

/**
 * 和の表(集計)。鍵 → 色の和(r・g・b。16 ビットの単位)と点の数の開番地法の表。埋まりを半分以下に保ち、超えたら倍に広げる。
 * 整数を Float64Array に足すので、足す順によらず同じ値になる。
 */
export class VoxelSumTable {
  #capacity: number;
  #keys: Float64Array;
  #sums: Float64Array;
  #counts: Uint32Array;
  #size = 0;

  constructor(capacity = 16) {
    this.#capacity = capacity;
    this.#keys = new Float64Array(capacity).fill(EMPTY);
    this.#sums = new Float64Array(capacity * 3);
    this.#counts = new Uint32Array(capacity);
  }

  /** 鍵の数。 */
  get size(): number {
    return this.#size;
  }

  /** 表の大きさ(開番地法の升の数。埋まりを半分以下に保つので、いつも 2 × 鍵の数以上)。 */
  get capacity(): number {
    return this.#capacity;
  }

  /** 鍵 key に色の和と点の数を足す。 */
  add(key: number, r: number, g: number, b: number, count: number): void {
    if ((this.#size + 1) * 2 > this.#capacity) this.#grow();
    const i = this.#find(key);
    if (this.#keys[i] === EMPTY) {
      this.#keys[i] = key;
      this.#size++;
    }
    this.#sums[i * 3] = (this.#sums[i * 3] as number) + r;
    this.#sums[i * 3 + 1] = (this.#sums[i * 3 + 1] as number) + g;
    this.#sums[i * 3 + 2] = (this.#sums[i * 3 + 2] as number) + b;
    this.#counts[i] = (this.#counts[i] as number) + count;
  }

  /** ほかの表(worker がノード 1 つ分でまとめたもの)を足す。 */
  addPartial(partial: VoxelPartial): void {
    for (let j = 0; j < partial.keys.length; j++) {
      this.add(partial.keys[j] as number, partial.sums[j * 3] as number, partial.sums[j * 3 + 1] as number, partial.sums[j * 3 + 2] as number, partial.counts[j] as number);
    }
  }

  /** 鍵の位置(無ければ −1)。 */
  indexOf(key: number): number {
    const i = this.#find(key);
    return this.#keys[i] === EMPTY ? -1 : i;
  }

  /** 位置 i の r・g・b の和と点の数を out に足す。 */
  accumulate(i: number, out: Float64Array): void {
    out[0] = (out[0] as number) + (this.#sums[i * 3] as number);
    out[1] = (out[1] as number) + (this.#sums[i * 3 + 1] as number);
    out[2] = (out[2] as number) + (this.#sums[i * 3 + 2] as number);
    out[3] = (out[3] as number) + (this.#counts[i] as number);
  }

  /** 使っている鍵を 1 つずつ(鍵と位置)。 */
  *entries(): Generator<readonly [number, number]> {
    for (let i = 0; i < this.#capacity; i++) {
      const key = this.#keys[i] as number;
      if (key !== EMPTY) yield [key, i];
    }
  }

  /** 使った鍵・和・数だけを詰めた配列(worker が返す。所有権を移せる)。 */
  toPartial(): VoxelPartial {
    const keys = new Float64Array(this.#size);
    const sums = new Float64Array(this.#size * 3);
    const counts = new Uint32Array(this.#size);
    let j = 0;
    for (const [key, i] of this.entries()) {
      keys[j] = key;
      sums[j * 3] = this.#sums[i * 3] as number;
      sums[j * 3 + 1] = this.#sums[i * 3 + 1] as number;
      sums[j * 3 + 2] = this.#sums[i * 3 + 2] as number;
      counts[j] = this.#counts[i] as number;
      j++;
    }
    return { keys, sums, counts };
  }

  #find(key: number): number {
    const mask = this.#capacity - 1;
    let i = slotOf(key, this.#capacity);
    for (;;) {
      const k = this.#keys[i] as number;
      if (k === EMPTY || k === key) return i;
      i = (i + 1) & mask;
    }
  }

  #grow(): void {
    const old = { keys: this.#keys, sums: this.#sums, counts: this.#counts, capacity: this.#capacity };
    this.#capacity *= 2;
    this.#keys = new Float64Array(this.#capacity).fill(EMPTY);
    this.#sums = new Float64Array(this.#capacity * 3);
    this.#counts = new Uint32Array(this.#capacity);
    for (let i = 0; i < old.capacity; i++) {
      const key = old.keys[i] as number;
      if (key === EMPTY) continue;
      const j = this.#find(key);
      this.#keys[j] = key;
      this.#sums[j * 3] = old.sums[i * 3] as number;
      this.#sums[j * 3 + 1] = old.sums[i * 3 + 1] as number;
      this.#sums[j * 3 + 2] = old.sums[i * 3 + 2] as number;
      this.#counts[j] = old.counts[i] as number;
    }
  }
}

/**
 * 色の表(塗り)。鍵 → 8 ビットの色((r << 16) | (g << 8) | b を 1 つの Uint32 に詰める)の開番地法の表。
 * 置き場は SharedArrayBuffer で、塗りの仕事にそのまま渡すと worker の間で写さずに共有される。作った後は誰も書かない。
 */
export interface VoxelColorTable {
  readonly capacity: number;
  readonly keys: Float64Array;
  readonly colors: Uint32Array;
}

/** 16 ビットの単位の和と点の数から 8 ビットの値: ⌊(2 × 和 + 256 × 数) ÷ (2 × 256 × 数)⌋ を 255 で頭打ちにする。 */
export function voxelChannel(sum: number, count: number): number {
  return Math.min(255, Math.floor((2 * sum + 256 * count) / (512 * count)));
}

/**
 * 和の表から色の表を作る(§4.17.1)。mosaic は自分のボクセルの和、blur は自分と周り 26 個(範囲の外は飛ばす)の和の合計で色を決める。
 */
export function buildVoxelColorTable(sums: VoxelSumTable, grid: VoxelGrid, mode: 'blur' | 'mosaic'): VoxelColorTable {
  let capacity = 2;
  while (capacity < sums.size * 2) capacity *= 2;
  const keys = new Float64Array(new SharedArrayBuffer(capacity * 8)).fill(EMPTY);
  const colors = new Uint32Array(new SharedArrayBuffer(capacity * 4));
  const acc = new Float64Array(4);
  const { nx, ny, nz } = grid;
  for (const [key, i] of sums.entries()) {
    acc.fill(0);
    if (mode === 'mosaic') {
      sums.accumulate(i, acc);
    } else {
      const iz = key % nz;
      const iy = ((key - iz) / nz) % ny;
      const ix = ((key - iz) / nz - iy) / ny;
      for (let dx = -1; dx <= 1; dx++) {
        const x = ix + dx;
        if (x < 0 || x >= nx) continue;
        for (let dy = -1; dy <= 1; dy++) {
          const y = iy + dy;
          if (y < 0 || y >= ny) continue;
          for (let dz = -1; dz <= 1; dz++) {
            const z = iz + dz;
            if (z < 0 || z >= nz) continue;
            const j = sums.indexOf((x * ny + y) * nz + z);
            if (j >= 0) sums.accumulate(j, acc);
          }
        }
      }
    }
    const count = acc[3] as number;
    const packed = (voxelChannel(acc[0] as number, count) << 16) | (voxelChannel(acc[1] as number, count) << 8) | voxelChannel(acc[2] as number, count);
    let slot = slotOf(key, capacity);
    while (keys[slot] !== EMPTY) slot = (slot + 1) & (capacity - 1);
    keys[slot] = key;
    colors[slot] = packed >>> 0;
  }
  return { capacity, keys, colors };
}

/** 色の表を引く。見つかれば詰めた色、無ければ −1。 */
export function lookupVoxelColor(table: VoxelColorTable, key: number): number {
  const mask = table.capacity - 1;
  let i = slotOf(key, table.capacity);
  for (;;) {
    const k = table.keys[i] as number;
    if (k === key) return table.colors[i] as number;
    if (k === EMPTY) return -1;
    i = (i + 1) & mask;
  }
}

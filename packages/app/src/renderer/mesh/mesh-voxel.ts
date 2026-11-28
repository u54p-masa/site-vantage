// ボクセルの間引き VoxelAccumulator(詳細設計 §17.5.3・§17.10、機能設計 §16.5.3)。メッシュの worker の中で使う。Angular と three を知らない。
// L の位置を 0.1 mm の整数 q(0 から遠い側への四捨五入)にし、ボクセルの番号 k = ⌊(q − 原点の q) ÷ (v × 10,000)⌋ と角からの差 q − 角の q を求め、
// ボクセルごとに差の和(u32 × 3)・色の和(u32 × 3)・点の数(u32)を整数で足す。整数の足し算なので点の届く順に関わらず同じ代表になる(要件 AC-428)。
// 表は番号(3 軸それぞれ 21 ビット)を詰めた 64 ビットの鍵の開番地の表で、1 項目 36 バイト(u32 × 9)、負荷率 0.9 で広げる。
// タイル化メッシュ(詳細設計 §19.2.1)では R で間引き(原点 0)、代表の点を出すときだけ出力の原点 o_t を 0.1 mm の整数で引く。

/** 1 m を 0.1 mm の整数にする倍率。 */
export const Q_SCALE = 10_000;
/** 1 ボクセルの点の数の上限(和の桁あふれを避ける)。 */
export const VOXEL_POINTS_MAX = 2 ** 22;
/** 表の 1 項目のバイト数。 */
export const VOXEL_ENTRY_BYTES = 36;
/** 表の負荷率の上限。 */
export const VOXEL_LOAD_FACTOR = 0.9;
/** 表の上限の既定(2 GiB。§17.9)。MeshRun の構築の引数で差し替える。 */
export const VOXEL_TABLE_LIMIT_BYTES = 2 ** 31;
/** 代表の点の塊の点の数(§17.9)。 */
export const REPRESENTATIVE_CHUNK_POINTS = 1_000_000;
/** 番号の 1 軸の範囲(21 ビットの符号付き)。 */
export const VOXEL_INDEX_MIN = -(2 ** 20);
export const VOXEL_INDEX_MAX = 2 ** 20 - 1;

const WORDS = VOXEL_ENTRY_BYTES / 4;
const INITIAL_CAPACITY = 16;
const BIAS = 2 ** 20;

/** 0 から遠い側への四捨五入で 0.1 mm の整数にする(符号 × ⌊|x × 10,000| + 0.5⌋。Math.round の −0.5 → 0 を避ける)。 */
export function quantize(x: number): number {
  const t = x * Q_SCALE;
  const r = Math.floor(Math.abs(t) + 0.5);
  return t < 0 ? -r : r;
}

/** ボクセルの番号(3 軸)を 64 ビットの鍵(上位 hi・下位 lo の u32)に詰める。範囲の外なら null。 */
export function packVoxelKey(kx: number, ky: number, kz: number): readonly [number, number] | null {
  if (kx < VOXEL_INDEX_MIN || kx > VOXEL_INDEX_MAX || ky < VOXEL_INDEX_MIN || ky > VOXEL_INDEX_MAX || kz < VOXEL_INDEX_MIN || kz > VOXEL_INDEX_MAX) return null;
  const xs = kx + BIAS;
  const ys = ky + BIAS;
  const zs = kz + BIAS;
  const lo = (((ys & 0x7ff) << 21) | zs) >>> 0;
  const hi = ((xs << 10) | (ys >>> 11)) >>> 0;
  return [hi, lo];
}

/** 鍵から番号へ戻す。 */
export function unpackVoxelKey(hi: number, lo: number): readonly [number, number, number] {
  const xs = hi >>> 10;
  const ys = ((hi & 0x3ff) << 11) | (lo >>> 21);
  const zs = lo & 0x1fffff;
  return [xs - BIAS, ys - BIAS, zs - BIAS];
}

/** 鍵の番地の素(試験で衝突の組を探すために出す)。 */
export function voxelKeyHash(hi: number, lo: number): number {
  let h = Math.imul(hi ^ (hi >>> 16), 0x85ebca6b) ^ lo;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** 代表の点の塊(L の単精度の位置と 8 ビットの色)。 */
export interface RepresentativeChunk {
  readonly seq: number;
  readonly count: number;
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
}

export type VoxelAddResult = 'ok' | 'voxelMemory';

export class VoxelAccumulator {
  /** 1 ボクセルの一辺の 0.1 mm の整数。 */
  readonly #step: number;
  /** 原点の q(3 軸)。 */
  readonly #origin: readonly [number, number, number];
  /** 代表の点から引く出力の原点の q(3 軸)。 */
  readonly #output: readonly [number, number, number];
  readonly #limit: number;
  #capacity: number;
  #table: Uint32Array | null;
  #size = 0;
  #failed = false;

  /**
   * voxelSize は m、voxelOrigin は L(m)、limitBytes は表の確保の上限。outputOrigin は代表の点から引く出力の原点(m。0.1 mm の格子の上の値で、
   * 0.1 mm の整数にして引く。§16 の 1 つの箱は 0)。
   */
  constructor(voxelSize: number, voxelOrigin: readonly [number, number, number], limitBytes: number = VOXEL_TABLE_LIMIT_BYTES, outputOrigin: readonly [number, number, number] = [0, 0, 0]) {
    this.#step = Math.round(voxelSize * Q_SCALE);
    if (!(this.#step > 0)) throw new RangeError('ボクセルの大きさが正でない');
    this.#origin = [quantize(voxelOrigin[0]), quantize(voxelOrigin[1]), quantize(voxelOrigin[2])];
    this.#output = [quantize(outputOrigin[0]), quantize(outputOrigin[1]), quantize(outputOrigin[2])];
    this.#limit = limitBytes;
    this.#capacity = INITIAL_CAPACITY;
    if (this.#capacity * VOXEL_ENTRY_BYTES >= limitBytes) {
      this.#table = null;
      this.#failed = true;
    } else {
      this.#table = new Uint32Array(this.#capacity * WORDS);
    }
  }

  /** ボクセルの数。 */
  get size(): number {
    return this.#size;
  }

  /** 確保している表のバイト数。 */
  get allocatedBytes(): number {
    return this.#table === null ? 0 : this.#capacity * VOXEL_ENTRY_BYTES;
  }

  /** 上限に達して表を捨てたか。 */
  get failed(): boolean {
    return this.#failed;
  }

  /** L の位置の番号と角からの差(0.1 mm の整数)。 */
  locate(x: number, y: number, z: number): { readonly index: readonly [number, number, number]; readonly diff: readonly [number, number, number] } {
    const q = [quantize(x), quantize(y), quantize(z)] as const;
    const index = [0, 1, 2].map((a) => Math.floor((q[a]! - this.#origin[a]!) / this.#step)) as unknown as [number, number, number];
    const diff = [0, 1, 2].map((a) => q[a]! - (this.#origin[a]! + index[a]! * this.#step)) as unknown as [number, number, number];
    return { index, diff };
  }

  /** 1 点を足す(L の m と 8 ビットの色)。上限に達したら表を捨てて voxelMemory を返し、以後は足さない。 */
  add(x: number, y: number, z: number, r: number, g: number, b: number): VoxelAddResult {
    if (this.#failed) return 'voxelMemory';
    const qx = quantize(x) - this.#origin[0];
    const qy = quantize(y) - this.#origin[1];
    const qz = quantize(z) - this.#origin[2];
    const kx = Math.floor(qx / this.#step);
    const ky = Math.floor(qy / this.#step);
    const kz = Math.floor(qz / this.#step);
    const key = packVoxelKey(kx, ky, kz);
    // 番号が 21 ビットに収まらない範囲はボクセルの表に載らないので、メモリの不足と同じに止める(箱を小さくするかボクセルを大きくする)。
    if (key === null) return this.#fail();
    const slot = this.#find(key[0], key[1], true);
    if (slot < 0) return this.#fail();
    const t = this.#table!;
    const o = slot * WORDS;
    if (t[o + 8]! >= VOXEL_POINTS_MAX) return 'ok';
    t[o + 2] = t[o + 2]! + (qx - kx * this.#step);
    t[o + 3] = t[o + 3]! + (qy - ky * this.#step);
    t[o + 4] = t[o + 4]! + (qz - kz * this.#step);
    t[o + 5] = t[o + 5]! + r;
    t[o + 6] = t[o + 6]! + g;
    t[o + 7] = t[o + 7]! + b;
    t[o + 8] = t[o + 8]! + 1;
    return 'ok';
  }

  /** そのボクセルの点の数(無ければ 0)。 */
  countAt(kx: number, ky: number, kz: number): number {
    const key = packVoxelKey(kx, ky, kz);
    if (key === null || this.#table === null) return 0;
    const slot = this.#find(key[0], key[1], false);
    return slot < 0 ? 0 : this.#table[slot * WORDS + 8]!;
  }

  #fail(): VoxelAddResult {
    this.#failed = true;
    this.#table = null;
    this.#size = 0;
    return 'voxelMemory';
  }

  /** 鍵の項目の番号。insert なら無ければ作る(広げが上限に達したら −1)。無ければ −1。 */
  #find(hi: number, lo: number, insert: boolean): number {
    for (;;) {
      const t = this.#table!;
      const mask = this.#capacity - 1;
      let i = voxelKeyHash(hi, lo) & mask;
      for (;;) {
        const o = i * WORDS;
        if (t[o + 8] === 0) break;
        if (t[o] === hi && t[o + 1] === lo) return i;
        i = (i + 1) & mask;
      }
      if (!insert) return -1;
      if (this.#size + 1 > this.#capacity * VOXEL_LOAD_FACTOR) {
        if (!this.#grow()) return -1;
        continue;
      }
      const o = i * WORDS;
      t[o] = hi;
      t[o + 1] = lo;
      this.#size++;
      // 点の数 0 は空きの印。呼び手(add)がすぐに 1 足すので、その間に他の鍵を引かない。
      return i;
    }
  }

  #grow(): boolean {
    const next = this.#capacity * 2;
    if (next * VOXEL_ENTRY_BYTES >= this.#limit) return false;
    const old = this.#table!;
    const oldCap = this.#capacity;
    const t = new Uint32Array(next * WORDS);
    const mask = next - 1;
    for (let s = 0; s < oldCap; s++) {
      const o = s * WORDS;
      if (old[o + 8] === 0) continue;
      let i = voxelKeyHash(old[o]!, old[o + 1]!) & mask;
      while (t[i * WORDS + 8] !== 0) i = (i + 1) & mask;
      t.set(old.subarray(o, o + WORDS), i * WORDS);
    }
    this.#table = t;
    this.#capacity = next;
    return true;
  }

  /**
   * 代表の点を番号の (x, y, z) の符号付きの辞書順に並べ、chunkPoints ごとの塊で返す。位置は角 − 出力の原点 + 差の和 ÷ 点の数(L の単精度)、
   * 色は和 ÷ 点の数の四捨五入。点の数が minPoints に満たないボクセルは出さない(既定 1 は全部。簡易物理の占有とみなす点の数。詳細設計 §65.4.2)。表を捨てる。
   */
  finish(chunkPoints: number = REPRESENTATIVE_CHUNK_POINTS, minPoints = 1): RepresentativeChunk[] {
    const t = this.#table;
    if (t === null) return [];
    // 鍵の 63 ビットの数の順(上位 hi・下位 lo の順)は、各軸に 2²⁰ を足した値の辞書順で、符号付きの番号の辞書順と同じ。
    const all = new Uint32Array(this.#size);
    let n = 0;
    for (let s = 0; s < this.#capacity; s++) if (t[s * WORDS + 8] !== 0 && t[s * WORDS + 8]! >= minPoints) all[n++] = s;
    // 下限で落としたボクセルの分は並べない(下限 1 では n は表のボクセルの数と同じ)。
    const order = all.subarray(0, n);
    order.sort((a, b) => t[a * WORDS]! - t[b * WORDS]! || t[a * WORDS + 1]! - t[b * WORDS + 1]!);
    const out: RepresentativeChunk[] = [];
    for (let start = 0, seq = 0; start < n; start += chunkPoints, seq++) {
      const count = Math.min(chunkPoints, n - start);
      const positions = new Float32Array(count * 3);
      const colors = new Uint8Array(count * 3);
      for (let i = 0; i < count; i++) {
        const o = order[start + i]! * WORDS;
        const [kx, ky, kz] = unpackVoxelKey(t[o]!, t[o + 1]!);
        const c = t[o + 8]!;
        const ks = [kx, ky, kz];
        for (let a = 0; a < 3; a++) {
          const corner = this.#origin[a]! + ks[a]! * this.#step - this.#output[a]!;
          positions[i * 3 + a] = (corner + t[o + 2 + a]! / c) / Q_SCALE;
          // 四捨五入(.5 は切り上げ)を整数で: ⌊(2 × 和 + 点の数) ÷ (2 × 点の数)⌋。
          colors[i * 3 + a] = Math.floor((2 * t[o + 5 + a]! + c) / (2 * c));
        }
      }
      out.push({ seq, count, positions, colors });
    }
    this.#table = null;
    this.#size = 0;
    return out;
  }
}

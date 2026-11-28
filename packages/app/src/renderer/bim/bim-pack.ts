// 部材の worker の状態 BimPacker(詳細設計 §18.5.3、機能設計 §17.4.3)。範囲の切り取り・ラベルの付与・塊の詰めを持つ。
// 点ごとに nodeMin を足して行列 12 項を倍精度で当ててサイト座標にし、原点を引き、範囲の中心からの差を −yaw で回して 3 軸の半分以内(境を含む)を残す。
// three の行列を通さない(§11.2 と同じ理由)。塊は 200 万点の配列を 1 つ持ち、満ちたら渡して新しい配列を作る。
// 形 1(部材の当てはめ)は位置と種類の番号の 13 バイト、形 2(オブジェクト化。§20.3.4・§20.5.2)は位置・元の色の RGB・ラベルの番号の 16 バイト。
import { BIM_LIMITS, BIM_POINT_BYTES, BIM_POINT_BYTES_OBJECTS, type Vec3Tuple } from '../../shared/bim-api.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';

/** 境の比べの幅(遠い座標の引き算の丸めを吸う)。 */
const EPS = 1e-9;

/** 範囲の箱(原点からの相対)。 */
export interface BimPackRange {
  readonly center: Vec3Tuple;
  readonly size: Vec3Tuple;
  readonly yaw: number;
}

/** 点の形(1 は部材の当てはめ、2 はオブジェクト化)。 */
export type BimPointFormat = 1 | 2;

/** 1 つのラベルの点の指し(形 1 は種類の番号 1〜7、形 2 はラベルの番号 1〜255 と、そのノードの昇順の元の番号の列)。 */
export interface BimNodeLabel {
  readonly kind: number;
  readonly indices: Uint32Array;
}

/**
 * 塊 1 つ。形 1 の bytes は x・y・z の float32(little-endian)を点の数だけ並べた後に種類の uint8 を点の数だけ並べたもの(長さ count × 13)。
 * 形 2 は x・y・z の float32 の後に R・G・B の uint8 を点の数だけ、その後にラベルの番号の uint8 を点の数だけ並べたもの(長さ count × 16)。
 */
export interface BimPackedChunk {
  readonly seq: number;
  readonly count: number;
  readonly bytes: Uint8Array;
}

/** 昇順の列に v があるか(二分探索)。 */
function contains(sorted: Uint32Array, v: number): boolean {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const x = sorted[mid]!;
    if (x === v) return true;
    if (x < v) lo = mid + 1;
    else hi = mid - 1;
  }
  return false;
}

export class BimPacker {
  readonly #origin: Vec3Tuple;
  readonly #range: BimPackRange;
  readonly #matrices: Readonly<Record<string, AffineMatrix12>>;
  readonly #chunkPoints: number;
  readonly #cos: number;
  readonly #sin: number;
  readonly #format: BimPointFormat;
  #buffer: ArrayBuffer;
  #positions: Float32Array;
  #kinds: Uint8Array;
  /** 形 2 の色(R・G・B)。形 1 では長さ 0。 */
  #colors: Uint8Array;
  #used = 0;
  #seq = 0;
  #total = 0;

  /** origin はサイト座標(倍精度)、range は原点からの相対、matrices はデータセットの ID(10 進の文字列)→ 行列 12 項。 */
  constructor(origin: Vec3Tuple, range: BimPackRange, matrices: Readonly<Record<string, AffineMatrix12>>, chunkPoints: number = BIM_LIMITS.chunkPoints, format: BimPointFormat = 1) {
    this.#format = format;
    this.#origin = origin;
    this.#range = range;
    this.#matrices = matrices;
    this.#chunkPoints = chunkPoints;
    this.#cos = Math.cos(-range.yaw);
    this.#sin = Math.sin(-range.yaw);
    [this.#buffer, this.#positions, this.#colors, this.#kinds] = this.#allocate();
  }

  /** 点の形。 */
  get format(): BimPointFormat {
    return this.#format;
  }

  #allocate(): [ArrayBuffer, Float32Array, Uint8Array, Uint8Array] {
    const n = this.#chunkPoints;
    if (this.#format === 2) {
      const buffer = new ArrayBuffer(n * BIM_POINT_BYTES_OBJECTS);
      return [buffer, new Float32Array(buffer, 0, n * 3), new Uint8Array(buffer, n * 12, n * 3), new Uint8Array(buffer, n * 15, n)];
    }
    const buffer = new ArrayBuffer(n * BIM_POINT_BYTES);
    return [buffer, new Float32Array(buffer, 0, n * 3), new Uint8Array(0), new Uint8Array(buffer, n * 12, n)];
  }

  /** 行列を持つデータセットか。 */
  hasDataset(dataset: number): boolean {
    return Object.hasOwn(this.#matrices, String(dataset));
  }

  /**
   * 1 ノードの点を切り取り、ラベルを付けて詰める。満ちた塊を返す。positions はノードの最小の角からの単精度の x・y・z、
   * indices は残した点の元の番号(null なら並びの番号)、labels は優先の高い順。colors は形 2 の元の色の R・G・B(マスクの後の並び。形 1 は null)。
   */
  add(
    dataset: number,
    nodeMin: Vec3Tuple,
    points: number,
    positions: Float32Array,
    indices: Uint32Array | null,
    labels: readonly BimNodeLabel[],
    colors: Uint8Array | null = null,
  ): { readonly kept: number; readonly chunks: BimPackedChunk[] } {
    const withColors = this.#format === 2 && colors !== null;
    const m = this.#matrices[String(dataset)]!;
    const [ox, oy, oz] = this.#origin;
    const [cx, cy, cz] = this.#range.center;
    const hx = this.#range.size[0] / 2 + EPS;
    const hy = this.#range.size[1] / 2 + EPS;
    const hz = this.#range.size[2] / 2 + EPS;
    const [mx, my, mz] = nodeMin;
    const chunks: BimPackedChunk[] = [];
    let kept = 0;
    for (let i = 0; i < points; i++) {
      const x = mx + positions[i * 3]!;
      const y = my + positions[i * 3 + 1]!;
      const z = mz + positions[i * 3 + 2]!;
      const rx = m[0] * x + m[1] * y + m[2] * z + m[3] - ox;
      const ry = m[4] * x + m[5] * y + m[6] * z + m[7] - oy;
      const rz = m[8] * x + m[9] * y + m[10] * z + m[11] - oz;
      const dx = rx - cx;
      const dy = ry - cy;
      const lx = dx * this.#cos - dy * this.#sin;
      const ly = dx * this.#sin + dy * this.#cos;
      if (Math.abs(lx) > hx || Math.abs(ly) > hy || Math.abs(rz - cz) > hz) continue;
      const original = indices === null ? i : indices[i]!;
      let kind = 0;
      for (const label of labels) {
        if (contains(label.indices, original)) {
          kind = label.kind;
          break;
        }
      }
      const at = this.#used;
      this.#positions[at * 3] = rx;
      this.#positions[at * 3 + 1] = ry;
      this.#positions[at * 3 + 2] = rz;
      this.#kinds[at] = kind;
      if (withColors) {
        this.#colors[at * 3] = colors[i * 3]!;
        this.#colors[at * 3 + 1] = colors[i * 3 + 1]!;
        this.#colors[at * 3 + 2] = colors[i * 3 + 2]!;
      }
      this.#used++;
      kept++;
      if (this.#used === this.#chunkPoints) chunks.push(this.#flush());
    }
    this.#total += kept;
    return { kept, chunks };
  }

  #flush(): BimPackedChunk {
    const count = this.#used;
    let bytes: Uint8Array;
    if (count === this.#chunkPoints) {
      bytes = new Uint8Array(this.#buffer);
      [this.#buffer, this.#positions, this.#colors, this.#kinds] = this.#allocate();
    } else if (this.#format === 2) {
      // 短い塊は詰め直す(位置・色・番号の順)。
      bytes = new Uint8Array(count * BIM_POINT_BYTES_OBJECTS);
      bytes.set(new Uint8Array(this.#buffer, 0, count * 12), 0);
      bytes.set(this.#colors.subarray(0, count * 3), count * 12);
      bytes.set(this.#kinds.subarray(0, count), count * 15);
    } else {
      // 短い塊は詰め直す(位置の後にすぐ種類を置く)。
      bytes = new Uint8Array(count * BIM_POINT_BYTES);
      bytes.set(new Uint8Array(this.#buffer, 0, count * 12), 0);
      bytes.set(this.#kinds.subarray(0, count), count * 12);
    }
    this.#used = 0;
    return { seq: this.#seq++, count, bytes };
  }

  /** 残りを短い塊で返す(無ければ null)と、塊の数と点の合計。 */
  finish(): { readonly chunk: BimPackedChunk | null; readonly chunks: number; readonly points: number } {
    const chunk = this.#used > 0 ? this.#flush() : null;
    return { chunk, chunks: this.#seq, points: this.#total };
  }
}

// 重なりの整理の点数と勝者(機能設計 §2.32.3・詳細設計 §4.73)。Worker にも DOM にも依らない。
import { OVERLAP_MAX_AXIS, type OverlapGrid } from '../shared/overlap-grid.ts';
import type { Box3 } from '../shared/node-box.ts';

/** 勝者にできる最少の点数。 */
export const OVERLAP_MIN_POINTS = 3;
/** 段の途中で揃いを見る区画の 1 辺(格子の数)。 */
export const OVERLAP_BLOCK_CELLS = 16;

/** 格子の番号 → 点数の疎な表(開番地)。 */
export class SparseCounts {
  #keys: Uint32Array;
  #values: Uint32Array;
  #size = 0;

  constructor(capacity = 1024) {
    this.#keys = new Uint32Array(capacity);
    this.#values = new Uint32Array(capacity);
  }

  get size(): number {
    return this.#size;
  }

  #slot(keys: Uint32Array, cell: number): number {
    const mask = keys.length - 1;
    let i = Math.imul(cell, 0x9e3779b1) >>> 0 & mask;
    const stored = cell + 1;
    while (keys[i] !== 0 && keys[i] !== stored) i = (i + 1) & mask;
    return i;
  }

  add(cell: number, count: number): void {
    if ((this.#size + 1) * 10 > this.#keys.length * 7) this.#grow();
    const i = this.#slot(this.#keys, cell);
    if (this.#keys[i] === 0) {
      this.#keys[i] = cell + 1;
      this.#size++;
    }
    this.#values[i] = this.#values[i]! + count;
  }

  get(cell: number): number {
    const i = this.#slot(this.#keys, cell);
    return this.#keys[i] === 0 ? 0 : this.#values[i]!;
  }

  forEach(callback: (cell: number, count: number) => void): void {
    const keys = this.#keys;
    const values = this.#values;
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 0) callback(keys[i]! - 1, values[i]!);
  }

  #grow(): void {
    const keys = new Uint32Array(this.#keys.length * 2);
    const values = new Uint32Array(keys.length);
    for (let i = 0; i < this.#keys.length; i++) {
      if (this.#keys[i] === 0) continue;
      const j = this.#slot(keys, this.#keys[i]! - 1);
      keys[j] = this.#keys[i]!;
      values[j] = this.#values[i]!;
    }
    this.#keys = keys;
    this.#values = values;
  }
}

/** 勝者の候補 1 つの点数の読み方。 */
export interface OverlapSource {
  /** データセットの位置。 */
  readonly position: number;
  forEach(callback: (cell: number, count: number) => void): void;
  get(cell: number): number;
}

/** 候補の点数から勝者の格子を作る(0 = 勝者なし、それ以外 = 位置 + 1)。 */
export function decideWinners(grid: OverlapGrid, sources: readonly OverlapSource[]): Uint8Array {
  const [nx, ny, nz] = grid.dims;
  const total = nx * ny * nz;
  const winners = new Uint8Array(total);
  const best = new Uint32Array(total);
  for (const source of sources) {
    const mark = source.position + 1;
    source.forEach((cell, count) => {
      if (count > best[cell]!) {
        best[cell] = count;
        winners[cell] = mark;
      } else if (count === best[cell]) {
        winners[cell] = 0;
      }
    });
  }
  for (let i = 0; i < total; i++) if (best[i]! < OVERLAP_MIN_POINTS) winners[i] = 0;
  return smoothWinners(grid, winners, new Map(sources.map((s) => [s.position + 1, s])));
}

/** 周囲 26 近傍の多数決を 1 回かける(票は替える前の格子で数える。勝者なしの格子は埋めない。替えてよいのはその格子に点があるデータセットだけ)。 */
function smoothWinners(grid: OverlapGrid, winners: Uint8Array, byMark: ReadonlyMap<number, OverlapSource>): Uint8Array {
  const [nx, ny, nz] = grid.dims;
  const out = winners.slice();
  const votes = new Uint16Array(256);
  const seen: number[] = [];
  for (let z = 0; z < nz; z++) {
    for (let y = 0; y < ny; y++) {
      for (let x = 0; x < nx; x++) {
        const cell = x + y * nx + z * nx * ny;
        const self = winners[cell]!;
        if (self === 0) continue;
        seen.length = 0;
        votes[self] = 1;
        seen.push(self);
        for (let dz = Math.max(0, z - 1); dz <= Math.min(nz - 1, z + 1); dz++) {
          for (let dy = Math.max(0, y - 1); dy <= Math.min(ny - 1, y + 1); dy++) {
            for (let dx = Math.max(0, x - 1); dx <= Math.min(nx - 1, x + 1); dx++) {
              const n = dx + dy * nx + dz * nx * ny;
              const w = winners[n]!;
              if (n === cell || w === 0) continue;
              if (votes[w] === 0) seen.push(w);
              votes[w] = votes[w]! + 1;
            }
          }
        }
        let top = 0;
        let topVotes = 0;
        let tied = false;
        for (const w of seen) {
          if (votes[w]! > topVotes) {
            top = w;
            topVotes = votes[w]!;
            tied = false;
          } else if (votes[w] === topVotes) {
            tied = true;
          }
        }
        for (const w of seen) votes[w] = 0;
        if (!tied && top !== self && byMark.get(top)!.get(cell) > 0) out[cell] = top;
      }
    }
  }
  return out;
}

/** 今の段のノードがまだ残っている区画(§4.73)。 */
export class LevelCoverage {
  readonly #grid: OverlapGrid;
  readonly #size: readonly [number, number, number];
  readonly #pending: Uint32Array;

  constructor(grid: OverlapGrid) {
    this.#grid = grid;
    this.#size = [0, 1, 2].map((i) => Math.ceil(grid.dims[i]! / OVERLAP_BLOCK_CELLS)) as unknown as [number, number, number];
    this.#pending = new Uint32Array(this.#size[0] * this.#size[1] * this.#size[2]);
  }

  /** ノードの箱(サイト座標)が触れる区画に足す(delta = 1)・引く(delta = −1)。 */
  stamp(box: Box3, delta: 1 | -1): void {
    const range = [0, 1, 2].map((i) => [this.#block(box.min[i]!, i), this.#block(box.max[i]!, i)]) as [number, number][];
    const [sx, sy] = this.#size;
    for (let z = range[2]![0]; z <= range[2]![1]; z++) {
      for (let y = range[1]![0]; y <= range[1]![1]; y++) {
        for (let x = range[0]![0]; x <= range[0]![1]; x++) {
          const i = x + y * sx + z * sx * sy;
          this.#pending[i] = this.#pending[i]! + delta;
        }
      }
    }
  }

  #block(v: number, axis: number): number {
    const cell = Math.floor((v - this.#grid.origin[axis]!) / this.#grid.interval);
    return Math.min(this.#size[axis]! - 1, Math.max(0, Math.floor(cell / OVERLAP_BLOCK_CELLS)));
  }

  /** 格子の番号の区画に今の段のノードが残っていないか。 */
  eligible(cell: number): boolean {
    const [nx, ny] = this.#grid.dims;
    const z = Math.floor(cell / (nx * ny));
    const rest = cell - z * nx * ny;
    const y = Math.floor(rest / nx);
    const x = rest - y * nx;
    const [sx, sy] = this.#size;
    const b = (x >> 4) + (y >> 4) * sx + (z >> 4) * sx * sy;
    return this.#pending[b] === 0;
  }

  /** サイト座標の点の区画の Morton 順の鍵(同じ場所のノードを続けて数えるため)。 */
  mortonKey(x: number, y: number, z: number): number {
    const bits = [this.#block(x, 0), this.#block(y, 1), this.#block(z, 2)];
    let key = 0;
    for (let bit = OVERLAP_AXIS_BITS - 1; bit >= 0; bit--) for (const v of bits) key = key * 2 + ((v! >> bit) & 1);
    return key;
  }
}

/** 区画の番号の 1 軸のビット数(1024 ÷ 16 = 64 区画)。 */
const OVERLAP_AXIS_BITS = Math.ceil(Math.log2(OVERLAP_MAX_AXIS / OVERLAP_BLOCK_CELLS));

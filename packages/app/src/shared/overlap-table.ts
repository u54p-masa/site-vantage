// 重なりの整理の勝者の表と、番号の開番地の表の探し方(詳細設計 §74.1.2)。読み取り側(作る)とレンダラ(引く)の両方が使う。Worker にも DOM にも依らない。
// bundle-editor の src/reader/overlap-counts.ts の WinnerTable・WinnerTableWire と探索の関数を切り出して移した。
import { OVERLAP_HEIGHTS_ALL } from './overlap-grid.ts';

/** 番号の散らし方(Fibonacci hashing。上位のビットを使うので、下位のビットが揃う番号でも固まらない)。 */
export const slotOf = (cell: number, shift: number): number => Math.imul(cell, 0x9e3779b1) >>> shift;

/** 2 のべき乗の容量 → slotOf の右シフトの数。 */
export const shiftOf = (capacity: number): number => 32 - Math.log2(capacity);

/** スレッド・プロセスの間で渡す勝者の表の中身(枠の数は 2 のべき乗で、件数の 2 倍以上。§74.1.2)。 */
export interface WinnerTableWire {
  readonly keys: Uint32Array;
  readonly values: Uint8Array;
  /** 勝者の点のある高さの区間のビット(キーと同じ位置)。 */
  readonly heights: Uint32Array;
  readonly size: number;
  /** データセットごとの、勝者でなくても残す格子。 */
  readonly survivors: readonly { readonly position: number; readonly keys: Uint32Array; readonly size: number }[];
}

/** 番号の集合のキーの表を引く。 */
export function findSlot(keys: Uint32Array, shift: number, cell: number): number {
  const mask = keys.length - 1;
  const stored = cell + 1;
  let i = slotOf(cell, shift);
  for (;;) {
    const k = keys[i]!;
    if (k === stored) return i;
    if (k === 0) return -1;
    i = (i + 1) & mask;
  }
}

/** 番号の数 → SharedArrayBuffer のキーの表(詰まりは 0.5 まで)。 */
export function newKeys(entries: number): Uint32Array {
  return new Uint32Array(new SharedArrayBuffer(Math.max(16, 2 ** Math.ceil(Math.log2(entries * 2 + 1))) * 4));
}

/** キーの表へ入れて位置を返す(同じ番号は入れない前提)。 */
export function insertKey(keys: Uint32Array, cell: number): number {
  const mask = keys.length - 1;
  let i = slotOf(cell, shiftOf(keys.length));
  while (keys[i] !== 0) i = (i + 1) & mask;
  keys[i] = cell + 1;
  return i;
}

/**
 * 勝者の疎な表(格子の番号 → データセットの位置 + 1)と、データセットごとの残す格子。載せるのは点を消すデータセットがある格子だけで、載っていない格子は 0(勝者なし)。
 * 中身は SharedArrayBuffer に置き、作った後は書き換えない(worker と読み取りの本体が同じものを読む)。
 * build と newKeys は SharedArrayBuffer を作るので読み取り側だけで呼ぶ。レンダラは plainWinnerWire を通した wire から new WinnerTable で作るだけにする(§74.1.2)。
 */
export class WinnerTable {
  readonly #keys: Uint32Array;
  readonly #values: Uint8Array;
  readonly #heights: Uint32Array;
  readonly #shift: number;
  readonly #survivors: ReadonlyMap<number, { readonly keys: Uint32Array; readonly shift: number; readonly size: number }>;
  readonly #wire: WinnerTableWire;
  readonly size: number;

  constructor(wire: WinnerTableWire) {
    this.#wire = wire;
    this.#keys = wire.keys;
    this.#values = wire.values;
    this.#heights = wire.heights;
    this.#shift = shiftOf(wire.keys.length);
    this.#survivors = new Map(wire.survivors.map((s) => [s.position, { keys: s.keys, shift: shiftOf(s.keys.length), size: s.size }]));
    this.size = wire.size;
  }

  /** entries の heights は勝者の点のある高さの区間のビット(既定は全部の区間)。survivors は [データセットの位置, 残す格子の番号の並び]。 */
  static build(entries: readonly (readonly [cell: number, winner: number, heights?: number])[], survivors: readonly (readonly [position: number, cells: readonly number[]])[] = []): WinnerTable {
    const keys = newKeys(entries.length);
    const values = new Uint8Array(new SharedArrayBuffer(keys.length));
    const heights = new Uint32Array(new SharedArrayBuffer(keys.length * 4));
    for (const [cell, winner, bits] of entries) {
      const at = insertKey(keys, cell);
      values[at] = winner;
      heights[at] = bits ?? OVERLAP_HEIGHTS_ALL;
    }
    return new WinnerTable({
      keys,
      values,
      heights,
      size: entries.length,
      survivors: survivors.map(([position, cells]) => {
        const k = newKeys(cells.length);
        for (const cell of cells) insertKey(k, cell);
        return { position, keys: k, size: cells.length };
      }),
    });
  }

  get(cell: number): number {
    const i = findSlot(this.#keys, this.#shift, cell);
    return i < 0 ? 0 : this.#values[i]!;
  }

  /** 勝者の点のある高さの区間のビット(表に無い格子は 0)。 */
  heightsAt(cell: number): number {
    const i = findSlot(this.#keys, this.#shift, cell);
    return i < 0 ? 0 : this.#heights[i]!;
  }

  /** 勝者でないデータセット position の点を、その格子で残すか。 */
  keeps(position: number, cell: number): boolean {
    const s = this.#survivors.get(position);
    return s !== undefined && findSlot(s.keys, s.shift, cell) >= 0;
  }

  forEach(callback: (cell: number, winner: number) => void): void {
    const keys = this.#keys;
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 0) callback(keys[i]! - 1, this.#values[i]!);
  }

  get wire(): WinnerTableWire {
    return this.#wire;
  }

  /** 中身が同じか(勝者が変わらなければ送らない)。 */
  equals(other: WinnerTable): boolean {
    if (this.size !== other.size) return false;
    const keys = this.#keys;
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 0 && (other.get(keys[i]! - 1) !== this.#values[i] || other.heightsAt(keys[i]! - 1) !== this.#heights[i])) return false;
    if (this.#survivors.size !== other.#survivors.size) return false;
    for (const [position, s] of this.#survivors) {
      const o = other.#survivors.get(position);
      if (o === undefined || o.size !== s.size) return false;
      for (let i = 0; i < s.keys.length; i++) if (s.keys[i] !== 0 && !other.keeps(position, s.keys[i]! - 1)) return false;
    }
    return true;
  }
}

/**
 * wire のどの配列も普通の ArrayBuffer の写しにする(§74.1.2)。プロセスの間は SharedArrayBuffer を渡せず、
 * レンダラ(cross-origin isolated でない)は SharedArrayBuffer を作れないので、読み取りプロセスは送る前にこれを通す。
 */
export function plainWinnerWire(wire: WinnerTableWire): WinnerTableWire {
  return {
    keys: new Uint32Array(wire.keys),
    values: new Uint8Array(wire.values),
    heights: new Uint32Array(wire.heights),
    size: wire.size,
    survivors: wire.survivors.map((s) => ({ position: s.position, keys: new Uint32Array(s.keys), size: s.size })),
  };
}

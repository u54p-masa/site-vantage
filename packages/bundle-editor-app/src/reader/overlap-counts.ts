// 重なりの整理の点数と勝者(機能設計 §2.32.3・詳細設計 §4.73)。Worker にも DOM にも依らない。
import { OVERLAP_HEIGHTS_ALL, type OverlapGrid } from '../shared/overlap-grid.ts';
import type { Box3 } from '../shared/node-box.ts';

/** 勝者にできる最少の点数。 */
export const OVERLAP_MIN_POINTS = 3;
/** 勝者でなくても、格子の点数がこの数以上のデータセットは消さない。既定は無限大で、勝者だけを出す。 */
export const OVERLAP_KEEP_POINTS = Number.POSITIVE_INFINITY;
/** 四角柱の勝者を決める密度の区画の 1 辺(m)と、周りを見る区画の数(前後左右それぞれ)。 */
export const OVERLAP_DENSITY_CELL_M = 0.25;
export const OVERLAP_DENSITY_REACH = 2;
/** 四角柱の格子で、周りへ併合する勝者の塊の面積の上限(m²。これ未満を併合する)。 */
export const OVERLAP_MERGE_M2 = 1;
/** 段の途中で揃いを見る区画の 1 辺(格子の数)。 */
export const OVERLAP_BLOCK_CELLS = 16;

/** 番号の散らし方(Fibonacci hashing。上位のビットを使うので、下位のビットが揃う番号でも固まらない)。 */
const slotOf = (cell: number, shift: number): number => Math.imul(cell, 0x9e3779b1) >>> shift;

const shiftOf = (capacity: number): number => 32 - Math.log2(capacity);

/** 番号が entries 個入っても詰まりが 0.7 を超えない 2 のべき乗の容量(下限 1024)。 */
export const countsCapacity = (entries: number): number => Math.max(1024, 2 ** Math.ceil(Math.log2((entries * 10) / 7 + 1)));

/** 格子の番号 → 点数と点のある高さの区間のビットの疎な表(開番地)。 */
export class SparseCounts {
  #keys: Uint32Array;
  #values: Uint32Array;
  #heights: Uint32Array;
  #shift: number;
  #size = 0;
  #probes = 0;

  /** capacity は 2 のべき乗。 */
  constructor(capacity = 1024) {
    this.#keys = new Uint32Array(capacity);
    this.#values = new Uint32Array(capacity);
    this.#heights = new Uint32Array(capacity);
    this.#shift = shiftOf(capacity);
  }

  get size(): number {
    return this.#size;
  }

  /** 表が持つメモリ(バイト)。 */
  get bytes(): number {
    return this.#keys.byteLength + this.#values.byteLength + this.#heights.byteLength;
  }

  /** 番号が先の位置へずれた回数の累計(詰まり具合の確かめ)。 */
  get probes(): number {
    return this.#probes;
  }

  #slot(keys: Uint32Array, shift: number, cell: number): number {
    const mask = keys.length - 1;
    let i = slotOf(cell, shift);
    const stored = cell + 1;
    while (keys[i] !== 0 && keys[i] !== stored) {
      i = (i + 1) & mask;
      this.#probes++;
    }
    return i;
  }

  add(cell: number, count: number, heights: number = OVERLAP_HEIGHTS_ALL): void {
    if ((this.#size + 1) * 10 > this.#keys.length * 7) this.#grow();
    const i = this.#slot(this.#keys, this.#shift, cell);
    if (this.#keys[i] === 0) {
      this.#keys[i] = cell + 1;
      this.#size++;
    }
    this.#values[i] = this.#values[i]! + count;
    this.#heights[i] = this.#heights[i]! | heights;
  }

  get(cell: number): number {
    const i = this.#slot(this.#keys, this.#shift, cell);
    return this.#keys[i] === 0 ? 0 : this.#values[i]!;
  }

  /** 点のある高さの区間のビット(無い格子は 0)。 */
  heightsOf(cell: number): number {
    const i = this.#slot(this.#keys, this.#shift, cell);
    return this.#keys[i] === 0 ? 0 : this.#heights[i]!;
  }

  forEach(callback: (cell: number, count: number, heights: number) => void): void {
    const keys = this.#keys;
    const values = this.#values;
    const heights = this.#heights;
    for (let i = 0; i < keys.length; i++) if (keys[i] !== 0) callback(keys[i]! - 1, values[i]!, heights[i]!);
  }

  /**
   * 別の表の点数を足す。別の表の並びは同じ散らし方の順なので、小さい表へ足しながら育てると番号が先頭に固まって探索が 2 乗になる。先に容量を確保する。
   */
  addAll(other: SparseCounts): void {
    const capacity = countsCapacity(this.#size + other.size);
    if (capacity > this.#keys.length) this.#resize(capacity);
    other.forEach((cell, count, heights) => this.add(cell, count, heights));
  }

  #grow(): void {
    this.#resize(this.#keys.length * 2);
  }

  #resize(capacity: number): void {
    const keys = new Uint32Array(capacity);
    const values = new Uint32Array(capacity);
    const heights = new Uint32Array(capacity);
    const shift = shiftOf(capacity);
    for (let i = 0; i < this.#keys.length; i++) {
      if (this.#keys[i] === 0) continue;
      const j = this.#slot(keys, shift, this.#keys[i]! - 1);
      keys[j] = this.#keys[i]!;
      values[j] = this.#values[i]!;
      heights[j] = this.#heights[i]!;
    }
    this.#keys = keys;
    this.#values = values;
    this.#heights = heights;
    this.#shift = shift;
  }
}

/** 勝者の候補 1 つの点数の読み方。 */
export interface OverlapSource {
  /** データセットの位置。 */
  readonly position: number;
  /** forEach が渡す格子の数の上限(作業の表の容量を先に確保するのに使う)。 */
  readonly size: number;
  forEach(callback: (cell: number, count: number) => void): void;
  get(cell: number): number;
  /** 点のある高さの区間のビット。 */
  heights(cell: number): number;
}

/** スレッドの間で渡す勝者の表の中身。 */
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
function findSlot(keys: Uint32Array, shift: number, cell: number): number {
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
function newKeys(entries: number): Uint32Array {
  return new Uint32Array(new SharedArrayBuffer(Math.max(16, 2 ** Math.ceil(Math.log2(entries * 2 + 1))) * 4));
}

/** キーの表へ入れて位置を返す(同じ番号は入れない前提)。 */
function insertKey(keys: Uint32Array, cell: number): number {
  const mask = keys.length - 1;
  let i = slotOf(cell, shiftOf(keys.length));
  while (keys[i] !== 0) i = (i + 1) & mask;
  keys[i] = cell + 1;
  return i;
}

/**
 * 勝者の疎な表(格子の番号 → データセットの位置 + 1)と、データセットごとの残す格子。載せるのは点を消すデータセットがある格子だけで、載っていない格子は 0(勝者なし)。
 * 中身は SharedArrayBuffer に置き、作った後は書き換えない(worker と読み取りの本体が同じものを読む)。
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

/** decideWinners の作業の表(格子の番号 → 最多の点数・勝者・候補が 2 つ以上か)。 */
class WinnerWork {
  keys: Uint32Array;
  best: Uint32Array;
  marks: Uint8Array;
  /** 候補が 2 つ以上の格子か。 */
  contested: Uint8Array;
  /** 勝者でなくても残す候補の数(印を決めた後に数える)。候補の数は candidates。 */
  survivors: Uint16Array;
  candidates: Uint16Array;
  /** 番号が先の位置へずれた回数の累計。 */
  probes = 0;
  #shift: number;
  #size = 0;

  constructor(capacity: number) {
    this.keys = new Uint32Array(capacity);
    this.best = new Uint32Array(capacity);
    this.marks = new Uint8Array(capacity);
    this.contested = new Uint8Array(capacity);
    this.survivors = new Uint16Array(capacity);
    this.candidates = new Uint16Array(capacity);
    this.#shift = shiftOf(capacity);
  }

  #slot(keys: Uint32Array, shift: number, cell: number): number {
    const mask = keys.length - 1;
    const stored = cell + 1;
    let i = slotOf(cell, shift);
    while (keys[i] !== 0 && keys[i] !== stored) {
      i = (i + 1) & mask;
      this.probes++;
    }
    return i;
  }

  vote(cell: number, count: number, mark: number): void {
    if ((this.#size + 1) * 10 > this.keys.length * 7) this.#grow();
    const i = this.#slot(this.keys, this.#shift, cell);
    if (this.keys[i] === 0) {
      this.keys[i] = cell + 1;
      this.best[i] = count;
      this.marks[i] = mark;
      this.candidates[i] = 1;
      this.#size++;
      return;
    }
    this.contested[i] = 1;
    this.candidates[i] = this.candidates[i]! + 1;
    if (count > this.best[i]!) {
      this.best[i] = count;
      this.marks[i] = mark;
    } else if (count === this.best[i]) {
      this.marks[i] = 0;
    }
  }

  markAt(cell: number): number {
    const i = this.#slot(this.keys, this.#shift, cell);
    return this.keys[i] === 0 ? 0 : this.marks[i]!;
  }

  /** 番号の作業の表の位置。 */
  at(cell: number): number {
    return this.#slot(this.keys, this.#shift, cell);
  }

  #grow(): void {
    const old = { keys: this.keys, best: this.best, marks: this.marks, contested: this.contested, candidates: this.candidates };
    const capacity = old.keys.length * 2;
    this.keys = new Uint32Array(capacity);
    this.best = new Uint32Array(capacity);
    this.marks = new Uint8Array(capacity);
    this.contested = new Uint8Array(capacity);
    this.survivors = new Uint16Array(capacity);
    this.candidates = new Uint16Array(capacity);
    this.#shift--;
    for (let i = 0; i < old.keys.length; i++) {
      if (old.keys[i] === 0) continue;
      const j = this.#slot(this.keys, this.#shift, old.keys[i]! - 1);
      this.keys[j] = old.keys[i]!;
      this.best[j] = old.best[i]!;
      this.marks[j] = old.marks[i]!;
      this.contested[j] = old.contested[i]!;
      this.candidates[j] = old.candidates[i]!;
    }
  }
}

/**
 * 候補の点数から勝者の表を作る。keepPoints は勝者でなくても残す点数の下限。stats を渡すと、票を入れる間に番号が先の位置へずれた回数を書く。
 * 候補は作業の表と同じ散らし方の順で番号を渡すので、作業の表は育てず、候補の格子の数の和の容量を先に確保する(小さい表から育てると番号が先頭に固まって探索が 2 乗になる)。
 */
export function decideWinners(grid: OverlapGrid, sources: readonly OverlapSource[], keepPoints = OVERLAP_KEEP_POINTS, stats?: { voteProbes: number }): WinnerTable {
  const work = new WinnerWork(countsCapacity(sources.reduce((sum, s) => sum + s.size, 0)));
  for (const source of sources) {
    const mark = source.position + 1;
    source.forEach((cell, count) => work.vote(cell, count, mark));
  }
  if (stats !== undefined) stats.voteProbes = work.probes;
  const { keys, best, marks, contested, survivors, candidates } = work;
  for (let i = 0; i < keys.length; i++) if (keys[i] !== 0 && best[i]! < OVERLAP_MIN_POINTS) marks[i] = 0;
  if (grid.floors !== undefined) applyDensityWinners(grid, work, sources);
  const byMark = new Map(sources.map((s) => [s.position + 1, s]));
  const changes = smoothWinners(grid, work, byMark);
  for (let i = 0; i < changes.length; i += 2) marks[changes[i]!] = changes[i + 1]!;
  if (grid.floors !== undefined) mergeSmallPatches(grid, work, byMark);
  // 勝者でなくても残す候補を数える。全部の候補が残る格子は消す点が無いので載せない(候補が 1 つの格子も同じ)。
  const isLoser = (at: number, mark: number): boolean => contested[at] === 1 && marks[at] !== 0 && marks[at] !== mark;
  for (const source of sources) {
    const mark = source.position + 1;
    source.forEach((cell, count) => {
      const at = work.at(cell);
      if (count >= keepPoints && isLoser(at, mark)) survivors[at] = survivors[at]! + 1;
    });
  }
  const listed = (at: number): boolean => contested[at] === 1 && marks[at] !== 0 && survivors[at]! < candidates[at]! - 1;
  let entries = 0;
  for (let i = 0; i < keys.length; i++) if (listed(i)) entries++;
  const tableKeys = newKeys(entries);
  const values = new Uint8Array(new SharedArrayBuffer(tableKeys.length));
  const heights = new Uint32Array(new SharedArrayBuffer(tableKeys.length * 4));
  for (let i = 0; i < keys.length; i++) {
    if (!listed(i)) continue;
    const cell = keys[i]! - 1;
    const at = insertKey(tableKeys, cell);
    values[at] = marks[i]!;
    heights[at] = byMark.get(marks[i]!)!.heights(cell);
  }
  const kept: { position: number; keys: Uint32Array; size: number }[] = [];
  for (const source of sources) {
    const mark = source.position + 1;
    const cells: number[] = [];
    source.forEach((cell, count) => {
      const at = work.at(cell);
      if (count >= keepPoints && isLoser(at, mark) && listed(at)) cells.push(cell);
    });
    if (cells.length === 0) continue;
    const k = newKeys(cells.length);
    for (const cell of cells) insertKey(k, cell);
    kept.push({ position: source.position, keys: k, size: cells.length });
  }
  return new WinnerTable({ keys: tableKeys, values, heights, size: entries, survivors: kept });
}

/**
 * 周囲 26 近傍の多数決を 1 回かける(票は替える前の格子で数える。勝者なしの格子は埋めない。替えてよいのはその格子に点があるデータセットだけ)。
 * 候補が 1 つの格子は替わらないので見ない(近傍としての票には数える)。替える格子の作業の表の位置と勝者を交互に並べて返す。
 */
function smoothWinners(grid: OverlapGrid, work: WinnerWork, byMark: ReadonlyMap<number, OverlapSource>): number[] {
  const [nx, ny, nz] = grid.dims;
  const nxy = nx * ny;
  const { keys, marks, contested } = work;
  const votes = new Uint16Array(256);
  const seen: number[] = [];
  const changes: number[] = [];
  for (let at = 0; at < keys.length; at++) {
    if (keys[at] === 0 || contested[at] === 0) continue;
    const self = marks[at]!;
    if (self === 0) continue;
    const cell = keys[at]! - 1;
    const z = Math.floor(cell / nxy);
    const rest = cell - z * nxy;
    const y = Math.floor(rest / nx);
    const x = rest - y * nx;
    seen.length = 0;
    votes[self] = 1;
    seen.push(self);
    // 四角柱の格子では階をまたがない(同じ階の周囲 8 本で決める)。
    const dzRange = grid.floors === undefined ? 1 : 0;
    for (let dz = Math.max(0, z - dzRange); dz <= Math.min(nz - 1, z + dzRange); dz++) {
      for (let dy = Math.max(0, y - 1); dy <= Math.min(ny - 1, y + 1); dy++) {
        for (let dx = Math.max(0, x - 1); dx <= Math.min(nx - 1, x + 1); dx++) {
          const n = dx + dy * nx + dz * nxy;
          if (n === cell) continue;
          const w = work.markAt(n);
          if (w === 0) continue;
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
    if (!tied && top !== self && byMark.get(top)!.get(cell) > 0) changes.push(at, top);
  }
  return changes;
}

/**
 * 四角柱の格子で、競る四角柱の勝者を周りの密度で決め直す。1 本ごとの点数は差が小さいと粉のように入れ替わり、その粉が大きな塊につながると
 * 併合でも消えないため。データセットごとの点数を OVERLAP_DENSITY_CELL_M の区画へ足し、その四角柱に点がある候補のうち周りの区画の合計が最も多いものを勝者にする。
 * 密度も同点なら今の勝者のまま(今の勝者が無ければ先に見た候補)。
 */
function applyDensityWinners(grid: OverlapGrid, work: WinnerWork, sources: readonly OverlapSource[]): void {
  const [nx, ny] = grid.dims;
  const nxy = nx * ny;
  const size = Math.max(1, Math.round(OVERLAP_DENSITY_CELL_M / grid.interval));
  // 区画の番号: x + y × 幅 + 階 × 幅 × 高さ(階をまたがない)。
  const bx = Math.ceil(nx / size);
  const by = Math.ceil(ny / size);
  const blockOf = (cell: number): number => {
    const z = Math.floor(cell / nxy);
    const rest = cell - z * nxy;
    return Math.floor(rest % nx / size) + Math.floor(Math.floor(rest / nx) / size) * bx + z * bx * by;
  };
  const densities = sources.map((source) => {
    const blocks = new Map<number, number>();
    source.forEach((cell, count) => {
      const b = blockOf(cell);
      blocks.set(b, (blocks.get(b) ?? 0) + count);
    });
    return { source, blocks, summed: new Map<number, number>() };
  });
  const scoreOf = (d: (typeof densities)[number], block: number): number => {
    const cached = d.summed.get(block);
    if (cached !== undefined) return cached;
    const z = Math.floor(block / (bx * by));
    const rest = block - z * bx * by;
    const y = Math.floor(rest / bx);
    const x = rest - y * bx;
    let sum = 0;
    for (let dy = Math.max(0, y - OVERLAP_DENSITY_REACH); dy <= Math.min(by - 1, y + OVERLAP_DENSITY_REACH); dy++) {
      for (let dx = Math.max(0, x - OVERLAP_DENSITY_REACH); dx <= Math.min(bx - 1, x + OVERLAP_DENSITY_REACH); dx++) sum += d.blocks.get(dx + dy * bx + z * bx * by) ?? 0;
    }
    d.summed.set(block, sum);
    return sum;
  };
  const { keys, marks, contested, best } = work;
  for (let at = 0; at < keys.length; at++) {
    // 点数が同点で勝者の無い四角柱も、ここで密度で決める(点が少ない四角柱だけ勝者なしのまま)。
    if (keys[at] === 0 || contested[at] === 0 || best[at]! < OVERLAP_MIN_POINTS) continue;
    const cell = keys[at]! - 1;
    const block = blockOf(cell);
    let top = marks[at]!;
    let topScore = -1;
    for (const d of densities) {
      if (d.source.position + 1 === marks[at]) topScore = Math.max(topScore, scoreOf(d, block));
    }
    for (const d of densities) {
      if (d.source.get(cell) === 0) continue;
      const score = scoreOf(d, block);
      if (score > topScore) {
        top = d.source.position + 1;
        topScore = score;
      }
    }
    marks[at] = top;
  }
}

/**
 * 四角柱の格子で、同じ勝者がつながる塊(同じ階の上下左右)のうち OVERLAP_MERGE_M2 未満のものを、塊の外周に最も多く接する勝者へ替える。
 * 替えるのは候補が 2 つ以上でその勝者の点がある四角柱だけ(点が無いと穴になる)。小さい塊から順に、替えた結果を見ながら 1 回ずつ見る。
 */
function mergeSmallPatches(grid: OverlapGrid, work: WinnerWork, byMark: ReadonlyMap<number, OverlapSource>): void {
  const [nx, ny] = grid.dims;
  const nxy = nx * ny;
  const limit = Math.ceil(OVERLAP_MERGE_M2 / (grid.interval * grid.interval));
  const { keys, marks, contested } = work;
  const seen = new Uint8Array(keys.length);
  const around = (cell: number, visit: (n: number) => void): void => {
    const x = cell % nx;
    const y = Math.floor(cell / nx) % ny;
    if (x > 0) visit(cell - 1);
    if (x < nx - 1) visit(cell + 1);
    if (y > 0) visit(cell - nx);
    if (y < ny - 1) visit(cell + nx);
  };
  const patches: number[][] = [];
  for (let start = 0; start < keys.length; start++) {
    if (keys[start] === 0 || seen[start] === 1 || marks[start] === 0) continue;
    const mark = marks[start]!;
    const patch = [keys[start]! - 1];
    seen[start] = 1;
    let whole = true;
    for (let head = 0; head < patch.length; head++) {
      around(patch[head]!, (n) => {
        if (work.markAt(n) !== mark) return;
        const at = work.at(n);
        if (seen[at] === 1) return;
        seen[at] = 1;
        patch.push(n);
      });
      if (patch.length >= limit) whole = false;
    }
    if (whole) patches.push(patch);
  }
  patches.sort((a, b) => a.length - b.length);
  const votes = new Map<number, number>();
  for (const patch of patches) {
    const mark = work.markAt(patch[0]!);
    votes.clear();
    for (const cell of patch) {
      around(cell, (n) => {
        const w = work.markAt(n);
        if (w !== 0 && w !== mark) votes.set(w, (votes.get(w) ?? 0) + 1);
      });
    }
    let top = 0;
    let topVotes = 0;
    for (const [w, v] of votes) {
      if (v > topVotes || (v === topVotes && w < top)) {
        top = w;
        topVotes = v;
      }
    }
    if (top === 0) continue;
    for (const cell of patch) {
      const at = work.at(cell);
      if (contested[at] === 1 && byMark.get(top)!.get(cell) > 0) marks[at] = top;
    }
  }
}

/** 今の段のノードがまだ残っている区画(§4.73)。 */
export class LevelCoverage {
  readonly #grid: OverlapGrid;
  readonly #size: readonly [number, number, number];
  readonly #pending: Uint32Array;

  constructor(grid: OverlapGrid) {
    this.#grid = grid;
    // 四角柱の格子は z を分けない(階の高さは間隔の倍数でないので、区画は xy だけ)。
    this.#size = [0, 1, 2].map((i) => (i === 2 && grid.floors !== undefined ? 1 : Math.ceil(grid.dims[i]! / OVERLAP_BLOCK_CELLS))) as unknown as [number, number, number];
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
    if (axis === 2 && this.#grid.floors !== undefined) return 0;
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
    const b = (x >> 4) + (y >> 4) * sx + (this.#grid.floors === undefined ? Math.floor(z / OVERLAP_BLOCK_CELLS) : 0) * sx * sy;
    return this.#pending[b] === 0;
  }

  /** サイト座標の点の区画の Morton 順の鍵(同じ場所のノードを続けて数えるため)。 */
  mortonKey(x: number, y: number, z: number): number {
    const bits = [this.#block(x, 0), this.#block(y, 1), this.#block(z, 2)];
    const width = Math.ceil(Math.log2(Math.max(...this.#size) + 1));
    let key = 0;
    for (let bit = width - 1; bit >= 0; bit--) for (const v of bits) key = key * 2 + ((v! >> bit) & 1);
    return key;
  }
}

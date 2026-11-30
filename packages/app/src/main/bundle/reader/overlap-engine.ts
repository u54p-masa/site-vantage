// 重なりの整理を数える本体(詳細設計 §74.1.4)。worker スレッドで動かすが、Worker には依らない(試験は同じスレッドで動かす)。
// bundle-editor の src/reader/overlap-engine.ts から移した。
import type { Box3 } from '../../../shared/node-box.ts';
import { nodeBox } from '../../../shared/node-box.ts';
import { overlapCell, overlapHeightSlot, widenOverlapGrid, widenedCell, type OverlapGrid } from '../../../shared/overlap-grid.ts';
import { WinnerTable } from '../../../shared/overlap-table.ts';
import { LevelCoverage, SparseCounts, decideWinners, type OverlapSource } from './overlap-counts.ts';
import { decodeOverlapCache, encodeOverlapCache, overlapCachePath, type OverlapSourceId } from './overlap-cache.ts';

/** 段の途中で進み具合を送る間隔(ms)。勝者は決めない。 */
export const OVERLAP_SEND_INTERVAL_MS = 5000;
/** 段の途中で勝者を決め直す間隔の下限(ms)。 */
export const OVERLAP_WINNER_INTERVAL_MS = 30000;
/** 段の途中で勝者を決め直すまでに、前に決めるのにかかった時間の何倍を空けるか(決める時間を数えの 1 割ほどに抑える)。 */
export const OVERLAP_WINNER_COST_RATIO = 10;
/** 点数の表のメモリの上限(バイト)。超えたら間隔を 2 倍にする。 */
export const OVERLAP_MAX_COUNT_BYTES = 2 * 1024 ** 3;

/** データセットの読み口。 */
export interface OverlapDataset {
  /** データセットの位置。 */
  readonly position: number;
  /** サイトの回転(行優先の 3 × 3)と平行移動。 */
  readonly rotation: readonly number[];
  readonly translation: readonly number[];
  /** 根の箱(データセット座標)。 */
  readonly box: Box3;
  /** 実ノードの名前と点数。 */
  readonly nodes: readonly { readonly name: string; readonly points: number }[];
  /** ノードの点のデータセット座標(xyz の並び。読めなければ投げる)。 */
  readPositions(name: string): Promise<ArrayLike<number>>;
}

/** 結果の通知(`winners` は前と同じなら null)。 */
export interface OverlapUpdate {
  /** 今の格子(メモリが足りなければ途中で広がる)。 */
  readonly grid: OverlapGrid;
  readonly winners: WinnerTable | null;
  readonly levelsDone: number;
  readonly levelsTotal: number;
  /** 数え終えた点の割合(0〜100 の整数)。 */
  readonly percent: number;
  readonly counting: boolean;
}

export interface OverlapEngineOptions {
  readonly grid: OverlapGrid;
  readonly source: OverlapSourceId;
  readonly datasets: readonly OverlapDataset[];
  /** 読むキャッシュのパス(null は読まない)。 */
  readonly cachePath: string | null;
  send(update: OverlapUpdate): void;
  readFile(path: string): Promise<Uint8Array>;
  /** 書く(一時ファイルを経て置き換える)。 */
  writeFile(path: string, data: Uint8Array): Promise<void>;
  readonly now?: () => number;
  readonly sendIntervalMs?: number;
  readonly winnerIntervalMs?: number;
  readonly maxCountBytes?: number;
}

/** データセットの座標の箱 → サイト座標の外接箱。 */
export function siteBoxOf(box: Box3, rotation: readonly number[], translation: readonly number[]): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let c = 0; c < 8; c++) {
    const x = c & 4 ? box.max[0] : box.min[0];
    const y = c & 2 ? box.max[1] : box.min[1];
    const z = c & 1 ? box.max[2] : box.min[2];
    for (let i = 0; i < 3; i++) {
      const v = rotation[i * 3]! * x + rotation[i * 3 + 1]! * y + rotation[i * 3 + 2]! * z + translation[i]!;
      min[i] = Math.min(min[i]!, v);
      max[i] = Math.max(max[i]!, v);
    }
  }
  return { min, max };
}

interface LevelNode {
  readonly points: number;
  readonly dataset: OverlapDataset;
  readonly name: string;
  readonly box: Box3;
  readonly key: number;
}

/** ノードの名前(r + 子の番号)→ 段(根が 0)。 */
const levelOf = (name: string): number => name.length - 1;

export class OverlapEngine {
  readonly #options: OverlapEngineOptions;
  readonly #now: () => number;
  readonly #interval: number;
  readonly #winnerInterval: number;
  /** 最後に勝者を決め終えた時刻と、決めるのにかかった時間(ms)。 */
  #decidedAt = 0;
  #decideMs = 0;
  readonly #maxBytes: number;
  #grid: OverlapGrid;
  /** 最後に送った勝者の表。 */
  #winners = WinnerTable.build([]);
  /** 数え終えた段までの点数(データセットの位置 → 表)。 */
  readonly #done = new Map<number, SparseCounts>();
  /** 今の段の点数。 */
  #current = new Map<number, SparseCounts>();
  #coverage: LevelCoverage | null = null;
  readonly #failed = new Set<number>();
  #hidden: ReadonlySet<number> = new Set();
  #levelsDone = 0;
  readonly #levelsTotal: number;
  #stopped = false;
  #counting = true;
  readonly #pointsTotal: number;
  #pointsDone = 0;

  constructor(options: OverlapEngineOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#interval = options.sendIntervalMs ?? OVERLAP_SEND_INTERVAL_MS;
    this.#winnerInterval = options.winnerIntervalMs ?? OVERLAP_WINNER_INTERVAL_MS;
    this.#maxBytes = options.maxCountBytes ?? OVERLAP_MAX_COUNT_BYTES;
    this.#grid = options.grid;
    let top = -1;
    let points = 0;
    for (const d of options.datasets) {
      this.#done.set(d.position, new SparseCounts());
      for (const n of d.nodes) {
        top = Math.max(top, levelOf(n.name));
        points += n.points;
      }
    }
    this.#levelsTotal = top + 1;
    this.#pointsTotal = points;
  }

  /** キャッシュを読み、残りの段を数える。止められるか全段終わると返る。 */
  async run(): Promise<void> {
    await this.#loadCache();
    this.#widenIfNeeded();
    this.#send(true);
    for (let level = this.#levelsDone; level < this.#levelsTotal && !this.#stopped; level++) {
      await this.#countLevel(level);
      if (this.#stopped) return;
      this.#commitLevel();
      this.#send(true);
    }
    if (this.#stopped) return;
    this.#counting = false;
    this.#send(false);
  }

  /** 中止する(次のノードへ進まない)。 */
  stop(): void {
    this.#stopped = true;
  }

  /** 候補から外すデータセットを替えて、数え直さずに結果を送る。 */
  setHidden(hidden: readonly number[]): void {
    this.#hidden = new Set(hidden);
    this.#send(true);
  }

  /** 数え終えた段までをキャッシュへ書く。 */
  async save(projectPath: string): Promise<void> {
    const datasets = this.#options.datasets
      .filter((d) => !this.#failed.has(d.position))
      .map((d) => ({ position: d.position, counts: this.#done.get(d.position)! }));
    const data = encodeOverlapCache({ source: this.#options.source, grid: this.#grid, level: this.#levelsDone - 1, totalLevels: this.#levelsTotal, datasets });
    await this.#options.writeFile(overlapCachePath(projectPath), data);
  }

  async #loadCache(): Promise<void> {
    const { cachePath, grid, source, datasets } = this.#options;
    if (cachePath === null) return;
    let bytes: Uint8Array;
    try {
      bytes = await this.#options.readFile(cachePath);
    } catch {
      return;
    }
    const value = decodeOverlapCache(bytes, { source, grid, totalLevels: this.#levelsTotal, positions: datasets.map((d) => d.position) });
    if (value === null) return;
    for (const d of value.datasets) this.#done.set(d.position, d.counts);
    this.#levelsDone = value.level + 1;
    this.#grid = value.grid;
    // キャッシュにある段の点は数え終えた分に入れる。
    for (const d of datasets) for (const n of d.nodes) if (levelOf(n.name) <= value.level) this.#pointsDone += n.points;
  }

  async #countLevel(level: number): Promise<void> {
    const { datasets } = this.#options;
    const coverage = new LevelCoverage(this.#grid);
    const nodes: LevelNode[] = [];
    for (const d of datasets) {
      this.#current.set(d.position, new SparseCounts());
      for (const n of d.nodes) {
        if (levelOf(n.name) !== level || n.points === 0) continue;
        const box = siteBoxOf(nodeBox(d.box, n.name), d.rotation, d.translation);
        coverage.stamp(box, 1);
        nodes.push({ dataset: d, name: n.name, points: n.points, box, key: coverage.mortonKey((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2) });
      }
    }
    nodes.sort((a, b) => a.key - b.key);
    this.#coverage = coverage;
    let last = this.#now();
    for (let i = 0; i < nodes.length; i++) {
      if (this.#stopped) return;
      const node = nodes[i]!;
      await this.#countNode(node);
      this.#pointsDone += node.points;
      this.#coverage.stamp(node.box, -1);
      if (this.#widenIfNeeded()) {
        // 区画は格子に従うので作り直し、残りのノードを入れ直す。
        const wider = new LevelCoverage(this.#grid);
        for (let j = i + 1; j < nodes.length; j++) wider.stamp(nodes[j]!.box, 1);
        this.#coverage = wider;
      }
      const now = this.#now();
      if (now - this.#decidedAt >= Math.max(this.#winnerInterval, this.#decideMs * OVERLAP_WINNER_COST_RATIO)) {
        this.#send(true);
        last = this.#now();
      } else if (now - last >= this.#interval) {
        this.#send(false);
        last = now;
      }
    }
  }

  /** 点数の表が上限を超える間、間隔を 2 倍にして表をまとめ直す。広げたら真。 */
  #widenIfNeeded(): boolean {
    let widened = false;
    while (this.#countBytes() > this.#maxBytes && this.#grid.dims.some((n) => n > 1)) {
      const grid = this.#grid;
      const merge = (tables: Map<number, SparseCounts>): void => {
        for (const [position, table] of tables) {
          const wide = new SparseCounts();
          table.forEach((cell, count, heights) => wide.add(widenedCell(grid, cell), count, heights));
          tables.set(position, wide);
        }
      };
      merge(this.#done);
      merge(this.#current);
      this.#grid = widenOverlapGrid(grid);
      widened = true;
    }
    return widened;
  }

  #countBytes(): number {
    let bytes = 0;
    for (const t of this.#done.values()) bytes += t.bytes;
    for (const t of this.#current.values()) bytes += t.bytes;
    return bytes;
  }

  async #countNode(node: LevelNode): Promise<void> {
    const { position, rotation: r, translation: t } = node.dataset;
    if (this.#failed.has(position)) return;
    let points: ArrayLike<number>;
    try {
      points = await node.dataset.readPositions(node.name);
    } catch {
      this.#failed.add(position);
      this.#current.delete(position);
      this.#done.delete(position);
      return;
    }
    // 読んでいる間に止められたら足さない。読んでいる間に候補から落ちることは無い(落とすのはここだけ)。
    if (this.#stopped) return;
    const grid = this.#grid;
    const counts = this.#current.get(position)!;
    for (let i = 0; i + 2 < points.length; i += 3) {
      const x = points[i]!;
      const y = points[i + 1]!;
      const z = points[i + 2]!;
      const siteZ = r[6]! * x + r[7]! * y + r[8]! * z + t[2]!;
      const cell = overlapCell(grid, r[0]! * x + r[1]! * y + r[2]! * z + t[0]!, r[3]! * x + r[4]! * y + r[5]! * z + t[1]!, siteZ);
      if (cell >= 0) counts.add(cell, 1, 1 << overlapHeightSlot(grid, siteZ));
    }
  }

  #commitLevel(): void {
    for (const [position, current] of this.#current) {
      // 候補から外したデータセットの表は捨ててある。
      this.#done.get(position)?.addAll(current);
    }
    this.#current = new Map();
    this.#coverage = null;
    this.#levelsDone++;
  }

  /** 候補の点数の読み方(同じ段まで数えた値で比べる。§74.1.4)。 */
  #sources(): OverlapSource[] {
    const coverage = this.#coverage;
    const out: OverlapSource[] = [];
    for (const d of this.#options.datasets) {
      if (this.#failed.has(d.position) || this.#hidden.has(d.position)) continue;
      const done = this.#done.get(d.position)!;
      const current = this.#current.get(d.position);
      if (coverage === null || current === undefined) {
        out.push({ position: d.position, size: done.size, forEach: (cb) => done.forEach(cb), get: (cell) => done.get(cell), heights: (cell) => done.heightsOf(cell) });
        continue;
      }
      out.push({
        position: d.position,
        size: done.size + current.size,
        forEach: (cb) => {
          done.forEach((cell, count) => cb(cell, coverage.eligible(cell) ? count + current.get(cell) : count));
          current.forEach((cell, count) => {
            if (done.get(cell) === 0 && coverage.eligible(cell)) cb(cell, count);
          });
        },
        get: (cell) => done.get(cell) + (coverage.eligible(cell) ? current.get(cell) : 0),
        heights: (cell) => done.heightsOf(cell) | (coverage.eligible(cell) ? current.heightsOf(cell) : 0),
      });
    }
    return out;
  }

  #percent(): number {
    return this.#pointsTotal === 0 ? 100 : Math.floor((this.#pointsDone / this.#pointsTotal) * 100);
  }

  #send(withWinners: boolean): void {
    let winners: WinnerTable | null = null;
    if (withWinners) {
      const start = this.#now();
      const table = decideWinners(this.#grid, this.#sources());
      if (!table.equals(this.#winners)) {
        this.#winners = table;
        winners = table;
      }
      this.#decidedAt = this.#now();
      this.#decideMs = this.#decidedAt - start;
    }
    this.#options.send({ grid: this.#grid, winners, levelsDone: this.#levelsDone, levelsTotal: this.#levelsTotal, percent: this.#percent(), counting: this.#counting });
  }
}

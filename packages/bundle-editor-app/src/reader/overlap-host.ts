// 重なりの整理の worker を起こして要求を中継する(機能設計 §2.32・詳細設計 §4.73)。読み取りプロセスの側。
import { defaultProjectPath } from '@bundle-editor/core';
import { Worker } from 'node:worker_threads';
import type { Box3 } from '../shared/node-box.ts';
import { OVERLAP_MAX_DATASETS, planOverlapGrid, type OverlapFloor, type OverlapGrid } from '../shared/overlap-grid.ts';
import { APP_WARNING_CODES, type OverlapMessage } from '../shared/protocol.ts';
import { overlapCachePath, type OverlapSourceId } from './overlap-cache.ts';
import { WinnerTable, type WinnerTableWire } from './overlap-counts.ts';
import { siteBoxOf, type OverlapUpdate } from './overlap-engine.ts';
import { overlapNodeMarks, type OverlapJudge } from './overlap-marks.ts';

/** worker へ渡すデータセットの材料。 */
export interface OverlapDatasetInit {
  readonly position: number;
  readonly rotation: readonly number[];
  readonly translation: readonly number[];
  readonly box: Box3;
  readonly metadataText: string;
  readonly hierarchyBytes: Uint8Array;
  readonly octreePath: string;
}

export interface OverlapWorkerData {
  readonly grid: OverlapGrid;
  readonly source: OverlapSourceId;
  readonly cachePath: string;
  readonly datasets: readonly OverlapDatasetInit[];
}

export type OverlapToWorker =
  | { readonly t: 'hidden'; readonly datasets: readonly number[] }
  | { readonly t: 'save'; readonly id: number; readonly path: string }
  | { readonly t: 'stop' };

/** worker から届く結果(勝者の表の中身は SharedArrayBuffer のまま渡す)。 */
export type OverlapWorkerUpdate = Omit<OverlapUpdate, 'winners'> & { readonly winners: WinnerTableWire | null };

export type OverlapFromWorker = { readonly t: 'update'; readonly update: OverlapWorkerUpdate } | { readonly t: 'saved'; readonly id: number; readonly error: string | null };

/** worker の使う部分(実物の Worker と試験の同じスレッドの代役)。 */
export type OverlapWorkerLike = Pick<Worker, 'postMessage' | 'on' | 'terminate'>;

export interface OverlapHostOptions {
  readonly bundlePath: string;
  /** 四角柱の高さの範囲になる階。 */
  readonly floors: readonly OverlapFloor[];
  readonly source: OverlapSourceId;
  /** bundle のデータセットの総数(点群の無いものも数える)。 */
  readonly datasetCount: number;
  /** 点群を持つデータセットの位置と置き方。 */
  readonly clouds: readonly { readonly position: number; readonly rotation: readonly number[]; readonly translation: readonly number[] }[];
  /** 準備の材料を求める(失敗はそのデータセットを外す)。 */
  prepare(position: number): Promise<{ readonly box: Box3; readonly metadataText: string; readonly hierarchyBytes: Uint8Array; readonly octreePath: string }>;
  send(message: OverlapMessage): void;
  warn(code: string, params: Record<string, unknown>): void;
  spawn(data: OverlapWorkerData): OverlapWorkerLike;
}

/** 実物の worker スレッドを起こす(dist/reader/overlap-worker.mjs は reader.mjs の隣)。 */
export function spawnOverlapWorker(data: OverlapWorkerData): OverlapWorkerLike {
  return new Worker(new URL('./overlap-worker.mjs', import.meta.url), { workerData: data });
}

/** 止まるのを待つ上限(ms)。 */
const OVERLAP_STOP_TIMEOUT_MS = 2000;

export class OverlapHost implements OverlapJudge {
  readonly #options: OverlapHostOptions;
  #worker: OverlapWorkerLike | null = null;
  /** 今の勝者の表と格子(判定はいつもこの組で行う)。 */
  #judged: { readonly grid: OverlapGrid; readonly table: WinnerTable } | null = null;
  #generation = 0;
  #starting: Promise<void> | null = null;
  #stopped = false;
  #nextSave = 1;
  readonly #saves = new Map<number, { resolve: () => void; reject: (error: Error) => void }>();

  constructor(options: OverlapHostOptions) {
    this.#options = options;
  }

  /** 始める(2 度目は何もしない)。 */
  start(): Promise<void> {
    this.#starting ??= this.#start();
    return this.#starting;
  }

  async #start(): Promise<void> {
    const { datasetCount, clouds, prepare, source, bundlePath } = this.#options;
    if (datasetCount > OVERLAP_MAX_DATASETS) {
      this.#options.warn(APP_WARNING_CODES.OVERLAP_TOO_MANY_DATASETS, { datasets: datasetCount, limit: OVERLAP_MAX_DATASETS });
      return;
    }
    const datasets: OverlapDatasetInit[] = [];
    for (const c of clouds) {
      try {
        datasets.push({ ...c, ...(await prepare(c.position)) });
      } catch {
        // 準備に失敗したデータセットは候補から外す(§2.32.2)。警告は点群の準備の側が出す。
      }
    }
    if (this.#stopped) return;
    const grid = planOverlapGrid(datasets.map((d) => siteBoxOf(d.box, d.rotation, d.translation)), undefined, this.#options.floors);
    if (grid === null) return;
    let worker: OverlapWorkerLike;
    try {
      worker = this.#options.spawn({ grid, source, cachePath: overlapCachePath(defaultProjectPath(bundlePath)), datasets });
    } catch {
      // 起こせなければ機能を止める(勝者なしのまま今と同じに出る)。
      return;
    }
    this.#worker = worker;
    worker.on('message', (message: OverlapFromWorker) => this.#receive(message));
    worker.on('error', () => this.#lost());
    worker.on('exit', () => this.#lost());
  }

  #receive(message: OverlapFromWorker): void {
    if (message.t === 'update') {
      const { grid, winners, levelsDone, levelsTotal, percent, counting } = message.update;
      if (winners !== null) {
        this.#judged = { grid, table: new WinnerTable(winners) };
        this.#generation++;
      }
      this.#options.send({ t: 'overlap', generation: this.#generation, levelsDone, levelsTotal, percent, counting });
      return;
    }
    const save = this.#saves.get(message.id);
    if (save === undefined) return;
    this.#saves.delete(message.id);
    if (message.error === null) save.resolve();
    else save.reject(new Error(message.error));
  }

  /** worker が落ちた: 今の結果のまま、数えは終わりとして知らせる。 */
  #lost(): void {
    if (this.#worker === null) return;
    this.#worker = null;
    for (const save of this.#saves.values()) save.reject(new Error('overlap worker exited'));
    this.#saves.clear();
    if (!this.#stopped) this.#options.send({ t: 'overlap', generation: this.#generation, levelsDone: 0, levelsTotal: 0, percent: 0, counting: false });
  }

  /** 今の勝者の表の世代(結果が届くたびに進む)。 */
  get generation(): number {
    return this.#generation;
  }

  /** 消す相手がいる格子が無いか(点を読まずに答えられる)。 */
  get empty(): boolean {
    return this.#judged === null || this.#judged.table.size === 0;
  }

  /** ノードの点(整数の座標)の印。消す点も勝者の点も無ければ null。 */
  marks(position: number, ints: ArrayLike<number>, scale: readonly number[], offset: readonly number[]): Uint8Array | null {
    const judged = this.#judged;
    const cloud = this.#options.clouds.find((c) => c.position === position);
    if (judged === null || cloud === undefined) return null;
    return overlapNodeMarks(judged.table, judged.grid, position, cloud.rotation, cloud.translation, ints, scale, offset);
  }

  async setHidden(datasets: readonly number[]): Promise<void> {
    await this.start();
    this.#worker?.postMessage({ t: 'hidden', datasets } satisfies OverlapToWorker);
  }

  /** プロジェクトファイルの隣へ書く。worker が無ければ何もしない。 */
  async save(projectPath: string): Promise<void> {
    await this.start();
    const worker = this.#worker;
    if (worker === null) return;
    const id = this.#nextSave++;
    await new Promise<void>((resolve, reject) => {
      this.#saves.set(id, { resolve, reject });
      worker.postMessage({ t: 'save', id, path: projectPath } satisfies OverlapToWorker);
    });
  }

  /** 止める(bundle を閉じる)。作業領域を消す前に待つ。 */
  async shutdown(): Promise<void> {
    this.#stopped = true;
    await this.#starting?.catch(() => undefined);
    const worker = this.#worker;
    if (worker === null) return;
    this.#worker = null;
    // 記述子を閉じて止まるのを待つ。返らなければ打ち切る。
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => void worker.terminate(), OVERLAP_STOP_TIMEOUT_MS);
      worker.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      worker.postMessage({ t: 'stop' } satisfies OverlapToWorker);
    });
  }
}

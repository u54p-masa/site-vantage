// 重なりの整理の worker を起こして中継し、知らせを作り、キャッシュを書かせ、止める(詳細設計 §74.2)。読み取りプロセスの側。
// bundle-editor の src/reader/overlap-host.ts から移した。点の印(marks)と警告(warn)は持たない(印はレンダラで付ける。254 を超えるのは tooMany で知らせる)。
import { readFile, rm } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import type { Box3, Vec3 } from '../../../shared/node-box.ts';
import type { OverlapState, ReaderOverlapMessage } from '../../../shared/overlap-api.ts';
import { OVERLAP_MAX_DATASETS, planOverlapGrid, type OverlapFloor, type OverlapGrid } from '../../../shared/overlap-grid.ts';
import { plainWinnerWire, type WinnerTableWire } from '../../../shared/overlap-table.ts';
import { defaultProjectPath } from './be-project.ts';
import { overlapCachePath, overlapTempPath, type OverlapSourceId } from './overlap-cache.ts';
import { siteBoxOf, type OverlapUpdate } from './overlap-engine.ts';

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

/** 閉じるときに待つ上限(ms)。保存の返事・止まるのを待つ全部で、越えたら terminate する(main の 3,000 ms の内に閉じる)。 */
export const OVERLAP_CLOSE_MS = 2000;

export interface OverlapHostOptions {
  readonly bundlePath: string;
  /** 四角柱の高さの範囲になる階(要約の floors)。 */
  readonly floors: readonly OverlapFloor[];
  readonly source: OverlapSourceId;
  /** bundle のデータセットの総数(点群の無いものも数える)。 */
  readonly datasetCount: number;
  /** 点群を持つデータセットの位置と置き方。 */
  readonly clouds: readonly { readonly position: number; readonly rotation: readonly number[]; readonly translation: readonly number[] }[];
  /** 準備の材料を求める(解凍を待つ。失敗はそのデータセットを外す)。 */
  prepare(position: number): Promise<{ readonly box: Box3; readonly metadataText: string; readonly hierarchyBytes: Uint8Array; readonly octreePath: string }>;
  send(message: ReaderOverlapMessage): void;
  spawn(data: OverlapWorkerData): OverlapWorkerLike;
  /** 閉じるときに待つ上限(既定 OVERLAP_CLOSE_MS。試験で縮める)。 */
  readonly closeMs?: number;
}

/** 実物の worker スレッドを起こす(dist/main/overlap-worker.mjs は束ねた bundle-reader.mjs の隣)。 */
export function spawnOverlapWorker(data: OverlapWorkerData): OverlapWorkerLike {
  return new Worker(new URL('./overlap-worker.mjs', import.meta.url), { workerData: data });
}

/** 数える材料(§74.2.2)。箱は要約の metadata.json の boundingBox、hierarchy は作業フォルダのファイルを読み、octree はパスだけを渡す(worker が開く)。 */
export async function readOverlapMaterial(metadata: Uint8Array, hierarchyPath: string, octreePath: string): Promise<{ readonly box: Box3; readonly metadataText: string; readonly hierarchyBytes: Uint8Array; readonly octreePath: string }> {
  const metadataText = new TextDecoder().decode(metadata);
  const bb: unknown = (JSON.parse(metadataText) as { boundingBox?: unknown } | null)?.boundingBox;
  const min = vec3Of((bb as { min?: unknown } | null | undefined)?.min);
  const max = vec3Of((bb as { max?: unknown } | null | undefined)?.max);
  if (min === null || max === null) throw new Error('metadata.json に boundingBox がありません');
  return { box: { min, max }, metadataText, hierarchyBytes: new Uint8Array(await readFile(hierarchyPath)), octreePath };
}

function vec3Of(v: unknown): Vec3 | null {
  return Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n)) ? [v[0] as number, v[1] as number, v[2] as number] : null;
}

export class OverlapHost {
  readonly #options: OverlapHostOptions;
  readonly #projectPath: string;
  #worker: OverlapWorkerLike | null = null;
  #starting: Promise<void> | null = null;
  #stopping: Promise<void> | null = null;
  /** 閉じ始めた(以後は起こさず、知らせない)。 */
  #stopped = false;
  #hidden: readonly number[] = [];
  /** 最後に送った知らせ(落ちたときの stopped に使う)。 */
  #last: Omit<ReaderOverlapMessage, 't' | 'state' | 'table'> = { generation: 0, percent: 0, levelsDone: 0, levelsTotal: 0 };
  /** キャッシュから読んだ段の数(最初の結果の levelsDone。届く前は null)。 */
  #loadedLevels: number | null = null;
  /** 最後に書かせた段の数(書けなくても書き直さない。§74.2.3)。 */
  #savedLevels = 0;
  #nextSave = 1;
  /** 返事を待っている保存の解き方(落ちた・打ち切ったら解く)と、その終わり。 */
  readonly #saves = new Map<number, () => void>();
  readonly #saving = new Set<Promise<void>>();

  constructor(options: OverlapHostOptions) {
    this.#options = options;
    this.#projectPath = defaultProjectPath(options.bundlePath);
  }

  /** 始める(2 度目は何もしない)。 */
  start(): Promise<void> {
    this.#starting ??= this.#start();
    return this.#starting;
  }

  async #start(): Promise<void> {
    const { datasetCount, clouds, prepare, source, floors } = this.#options;
    if (datasetCount > OVERLAP_MAX_DATASETS) return this.#send('tooMany', null);
    // 点群が 1 つ以下なら、準備の後も候補は 2 つに届かない。解凍を待たずに終える。
    if (clouds.length < 2) return this.#finishEmpty();
    this.#send('preparing', null);
    const datasets: OverlapDatasetInit[] = [];
    for (const c of clouds) {
      if (this.#stopped) return;
      try {
        datasets.push({ ...c, ...(await prepare(c.position)) });
      } catch {
        // 解凍・metadata に失敗したデータセットは候補から外す(§74.2.2)。
      }
    }
    if (this.#stopped) return;
    if (datasets.length < 2) return this.#finishEmpty();
    const grid = planOverlapGrid(
      datasets.map((d) => siteBoxOf(d.box, d.rotation, d.translation)),
      undefined,
      floors.map((f) => ({ zMin: f.zMin, zMax: f.zMax, polygon: f.polygon })),
    );
    if (grid === null) return this.#finishEmpty();
    let worker: OverlapWorkerLike;
    try {
      worker = this.#options.spawn({ grid, source, cachePath: overlapCachePath(this.#projectPath), datasets });
    } catch {
      // 起こせなければ最後の表(無し)のまま止まる。
      return this.#send('stopped', null);
    }
    this.#worker = worker;
    worker.on('message', (message: OverlapFromWorker) => this.#receive(message));
    worker.on('error', () => this.#lost(worker));
    worker.on('exit', () => this.#lost(worker));
    if (this.#hidden.length > 0) worker.postMessage({ t: 'hidden', datasets: this.#hidden } satisfies OverlapToWorker);
  }

  /** 候補が 2 つ未満: 勝者の表は空なので数えずに終える。キャッシュも書かない。 */
  #finishEmpty(): void {
    this.#last = { ...this.#last, percent: 100 };
    this.#send('done', null);
  }

  #send(state: OverlapState, table: ReaderOverlapMessage['table']): void {
    if (this.#stopped) return;
    this.#options.send({ t: 'overlap', ...this.#last, state, table });
  }

  #receive(message: OverlapFromWorker): void {
    if (message.t === 'saved') {
      // 書けなくても黙る(数えた結果で描き続ける。§74.2.3)。
      const done = this.#saves.get(message.id);
      this.#saves.delete(message.id);
      done?.();
      return;
    }
    if (this.#stopped) return;
    const { grid, winners, levelsDone, levelsTotal, percent, counting } = message.update;
    this.#loadedLevels ??= levelsDone;
    let generation = this.#last.generation;
    // worker は表が変わったときだけ winners を添える。
    if (winners !== null) generation++;
    this.#last = { generation, percent, levelsDone, levelsTotal };
    this.#send(counting ? 'counting' : 'done', winners === null ? null : { generation, grid, table: plainWinnerWire(winners) });
    if (!counting && this.#worker !== null && this.#needsSave()) void this.#save(this.#worker);
  }

  /** 読んだ段・前に書かせた段より多く数え終えたか(§74.2.3)。 */
  #needsSave(): boolean {
    return this.#worker !== null && this.#loadedLevels !== null && this.#last.levelsDone > Math.max(this.#loadedLevels, this.#savedLevels);
  }

  /** 数え終えた段までをキャッシュへ書かせる。返事か worker の終わりで解ける(書けなくても投げない)。 */
  #save(worker: OverlapWorkerLike): Promise<void> {
    this.#savedLevels = this.#last.levelsDone;
    const id = this.#nextSave++;
    const saving = new Promise<void>((resolve) => {
      this.#saves.set(id, resolve);
      worker.postMessage({ t: 'save', id, path: this.#projectPath } satisfies OverlapToWorker);
    });
    this.#saving.add(saving);
    void saving.then(() => this.#saving.delete(saving));
    return saving;
  }

  /** worker が落ちた・終わった: 待っている保存を解き、閉じる途中でなければ最後の表のまま stopped を知らせる。 */
  #lost(worker: OverlapWorkerLike): void {
    for (const done of this.#saves.values()) done();
    this.#saves.clear();
    if (this.#worker !== worker) return;
    this.#worker = null;
    this.#send('stopped', null);
  }

  /** 候補から外すデータセットの位置。覚えておき、起こした後なら worker へ渡す(これだけでは起こさない)。 */
  setHidden(positions: readonly number[]): void {
    this.#hidden = [...positions];
    this.#worker?.postMessage({ t: 'hidden', datasets: this.#hidden } satisfies OverlapToWorker);
  }

  /** 止める(bundle を閉じる前)。起動の途中なら待たない(後で起こさない)。全部で closeMs を越えたら terminate して書きかけを消す。 */
  shutdown(): Promise<void> {
    this.#stopping ??= this.#shutdown();
    return this.#stopping;
  }

  async #shutdown(): Promise<void> {
    // 要るかは閉じ始める前の値で決める(閉じた後の結果は受けない)。
    const save = this.#needsSave();
    this.#stopped = true;
    const worker = this.#worker;
    if (worker === null) return;
    this.#worker = null;
    const exited = new Promise<void>((resolve) => worker.on('exit', () => resolve()));
    let cut = false;
    const finish = (async (): Promise<'exited'> => {
      // 数え終えたときの保存と閉じるときの保存(要るとき)を待ってから止める(書く途中で worker を終わらせない)。
      await Promise.all([...this.#saving, ...(save ? [this.#save(worker)] : [])]);
      // 打ち切った後に待ちが解けたなら、止めた worker へは送らない。
      if (cut) return 'exited';
      worker.postMessage({ t: 'stop' } satisfies OverlapToWorker);
      await exited;
      return 'exited';
    })();
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), this.#options.closeMs ?? OVERLAP_CLOSE_MS)));
    const result = await Promise.race([finish, limit]);
    clearTimeout(timer);
    if (result === 'exited') return;
    cut = true;
    await worker.terminate().catch(() => undefined);
    for (const done of this.#saves.values()) done();
    this.#saves.clear();
    // 打ち切った worker は自分の一時ファイルを消せない。
    await rm(overlapTempPath(overlapCachePath(this.#projectPath)), { force: true }).catch(() => undefined);
  }
}

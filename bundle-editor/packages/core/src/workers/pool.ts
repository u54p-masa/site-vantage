// worker プール(詳細設計 §4.9)。ThreadPool(worker_threads を jobs 本)と InlinePool(主スレッドで同じ tasks.ts を呼ぶ)。
// 書き出しの流れはどちらでも同じ結果になる。worker の起動は最初の仕事を受けるまで遅らせる。
import { Worker, type TransferListItem } from 'node:worker_threads';
import { BundleEditorError, ERROR_CODES, fromTransferableError, toBundleEditorError, type TransferableError } from '../errors.ts';
import { runTask, type Task, type TaskResult } from './tasks.ts';

export interface WorkerPool {
  /** 仕事を渡して結果の Promise を得る。worker の中の BundleEditorError は code と params で作り直し、異常終了は INTERNAL。 */
  run(task: Task, transfer?: readonly TransferListItem[]): Promise<TaskResult>;
  /** 閉じる(生きた worker を止める)。2 度呼んでもよい。 */
  close(): Promise<void>;
}

/** worker との間のメッセージ。 */
export type WorkerRequest = { readonly id: number; readonly task: Task };
export type WorkerResponse =
  | { readonly id: number; readonly ok: true; readonly result: TaskResult }
  | { readonly id: number; readonly ok: false; readonly error: TransferableError };

/** pool.ts 自身の URL の拡張子に合わせて worker-entry.ts か worker-entry.js の URL を返す。 */
export function resolveWorkerEntry(poolModuleUrl: string): string {
  const extension = new URL(poolModuleUrl).pathname.endsWith('.ts') ? 'ts' : 'js';
  return new URL(`./worker-entry.${extension}`, poolModuleUrl).href;
}

/** worker の V8 の若い世代の上限(MB。詳細設計 §4.19)。 */
export const WORKER_YOUNG_GENERATION_MB = 16;

const internal = (message: string): BundleEditorError => new BundleEditorError(ERROR_CODES.INTERNAL, { message });

/** 結果を待つ仕事。 */
interface Pending {
  readonly id: number;
  readonly task: Task;
  readonly transfer: readonly TransferListItem[] | undefined;
  readonly resolve: (result: TaskResult) => void;
  readonly reject: (error: BundleEditorError) => void;
}

interface Slot {
  readonly worker: Worker;
  current: Pending | null;
  /** 異常終了の前に error で拒否したか(exit で 2 度拒否しない)。 */
  failed: boolean;
}

/**
 * 結果の Promise に拒否の受け手を付けておく(呼び手が先読みした結果を待たずに後片付けへ進んでも、
 * 未処理の拒否にしない)。呼び手の await には拒否がそのまま届く。
 */
function settledQuietly<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

export class ThreadPool implements WorkerPool {
  readonly jobs: number;
  readonly #entryUrl: string;
  readonly #slots: Slot[] = [];
  readonly #queue: Pending[] = [];
  #nextId = 1;
  #closed = false;

  constructor(jobs: number, entryUrl: string = resolveWorkerEntry(import.meta.url)) {
    if (!Number.isInteger(jobs) || jobs < 1) throw new RangeError(`jobs must be a positive integer: ${jobs}`);
    this.jobs = jobs;
    this.#entryUrl = entryUrl;
  }

  run(task: Task, transfer?: readonly TransferListItem[]): Promise<TaskResult> {
    if (this.#closed) return settledQuietly(Promise.reject(internal('pool is closed')));
    const promise = new Promise<TaskResult>((resolve, reject) => {
      this.#queue.push({ id: this.#nextId++, task, transfer, resolve, reject });
    });
    // 最初の仕事を受けた時に jobs 本をまとめて起動する(詳細設計 §4.9 の遅延起動)。
    if (this.#slots.length === 0) this.#fill();
    this.#dispatch();
    return settledQuietly(promise);
  }

  async close(): Promise<void> {
    this.#closed = true;
    const error = internal('pool is closed');
    for (const pending of this.#queue.splice(0)) pending.reject(error);
    const slots = this.#slots.splice(0);
    for (const slot of slots) {
      slot.current?.reject(error);
      slot.current = null;
    }
    await Promise.all(slots.map((slot) => slot.worker.terminate()));
  }

  /**
   * worker を 1 本作る(試験で生成の回数を観察する口)。若い世代の上限を WORKER_YOUNG_GENERATION_MB にする
   * (画素ごとの短命な値で既定の上限まで育ち、worker の本数だけ RSS に残るため。詳細設計 §4.19)。
   */
  createWorker(entryUrl: string): Worker {
    return new Worker(new URL(entryUrl), { resourceLimits: { maxYoungGenerationSizeMb: WORKER_YOUNG_GENERATION_MB } });
  }

  #fill(): void {
    while (this.#slots.length < this.jobs) this.#spawn();
  }

  #spawn(): void {
    const slot: Slot = { worker: this.createWorker(this.#entryUrl), current: null, failed: false };
    slot.worker.on('message', (response: WorkerResponse) => this.#onMessage(slot, response));
    slot.worker.on('error', (error: unknown) => this.#onError(slot, error));
    slot.worker.on('exit', (code: number) => this.#onExit(slot, code));
    this.#slots.push(slot);
  }

  #dispatch(): void {
    for (const slot of this.#slots) {
      if (this.#queue.length === 0) return;
      if (slot.current !== null || slot.failed) continue;
      const pending = this.#queue.shift() as Pending;
      slot.current = pending;
      const request: WorkerRequest = { id: pending.id, task: pending.task };
      try {
        slot.worker.postMessage(request, pending.transfer);
      } catch (error) {
        slot.current = null;
        pending.reject(toBundleEditorError(error));
      }
    }
  }

  #onMessage(slot: Slot, response: WorkerResponse): void {
    const pending = slot.current;
    if (pending === null || pending.id !== response.id) return;
    slot.current = null;
    if (response.ok) pending.resolve(response.result);
    else pending.reject(fromTransferableError(response.error));
    this.#dispatch();
  }

  #onError(slot: Slot, error: unknown): void {
    slot.failed = true;
    const pending = slot.current;
    slot.current = null;
    pending?.reject(toBundleEditorError(error));
  }

  #onExit(slot: Slot, code: number): void {
    const index = this.#slots.indexOf(slot);
    if (index < 0) return; // close で外したもの
    this.#slots.splice(index, 1);
    const pending = slot.current;
    slot.current = null;
    pending?.reject(internal(`worker exited with code ${code}`));
    // 残りの仕事のために代わりを起動する。
    if (!this.#closed && this.#queue.length > 0) {
      this.#fill();
      this.#dispatch();
    }
  }
}

export class InlinePool implements WorkerPool {
  readonly #runner: (task: Task) => Promise<TaskResult>;
  #closed = false;

  /** 仕事を行う関数(既定は tasks.ts の runTask。試験で遅らせる差し替えを渡す)。 */
  constructor(runner?: (task: Task) => Promise<TaskResult>) {
    this.#runner = runner ?? runTask;
  }

  async run(task: Task, transfer?: readonly TransferListItem[]): Promise<TaskResult> {
    void transfer; // 同じスレッドなので所有権を移さない
    if (this.#closed) throw internal('pool is closed');
    try {
      return await this.#runner(task);
    } catch (error) {
      throw toBundleEditorError(error);
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
  }
}

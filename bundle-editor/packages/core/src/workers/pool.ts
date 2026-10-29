// worker プール(詳細設計 §4.9)。ThreadPool(worker_threads を jobs 本)と InlinePool(主スレッドで同じ tasks.ts を呼ぶ)。
// 書き出しの流れはどちらでも同じ結果になる。worker の起動は最初の仕事を受けるまで遅らせる。
import type { TransferListItem } from 'node:worker_threads';
import type { TransferableError } from '../errors.ts';
import type { Task, TaskResult } from './tasks.ts';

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
  throw new Error('未実装: resolveWorkerEntry');
}

export class ThreadPool implements WorkerPool {
  readonly jobs: number;

  constructor(jobs: number, entryUrl: string = resolveWorkerEntry(import.meta.url)) {
    this.jobs = jobs;
    throw new Error('未実装: ThreadPool');
  }

  async run(task: Task, transfer?: readonly TransferListItem[]): Promise<TaskResult> {
    throw new Error('未実装: ThreadPool.run');
  }

  async close(): Promise<void> {
    throw new Error('未実装: ThreadPool.close');
  }
}

export class InlinePool implements WorkerPool {
  /** 仕事を行う関数(既定は tasks.ts の runTask。試験で遅らせる差し替えを渡す)。 */
  constructor(runner?: (task: Task) => Promise<TaskResult>) {
    throw new Error('未実装: InlinePool');
  }

  async run(task: Task, transfer?: readonly TransferListItem[]): Promise<TaskResult> {
    throw new Error('未実装: InlinePool.run');
  }

  async close(): Promise<void> {
    throw new Error('未実装: InlinePool.close');
  }
}

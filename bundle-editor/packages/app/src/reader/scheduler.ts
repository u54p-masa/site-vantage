// 優先度の列(詳細設計 §4.21)。同時に走るのは 2 つまでで、うち cloudNode・map・prefetch は 1 つまで。
// prefetch は列に他の仕事が無いときだけ始める。同じ優先度は来た順。
import { PRIORITIES, type Priority } from '../shared/protocol.ts';
import { aborted } from './errors.ts';

const LOW: ReadonlySet<Priority> = new Set<Priority>(['cloudNode', 'map', 'prefetch']);

interface Job {
  readonly id: number;
  readonly priority: Priority;
  readonly seq: number;
  readonly run: () => Promise<unknown>;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  settled: boolean;
}

export interface SchedulerOptions {
  readonly maxRunning?: number;
  readonly maxLowRunning?: number;
}

export class Scheduler {
  readonly #maxRunning: number;
  readonly #maxLow: number;
  readonly #queue: Job[] = [];
  readonly #running = new Map<number, Job>();
  #seq = 0;

  constructor(options: SchedulerOptions = {}) {
    this.#maxRunning = options.maxRunning ?? 2;
    this.#maxLow = options.maxLowRunning ?? 1;
  }

  /** 仕事を列に入れる。取り消されたら ABORTED で拒否する。 */
  submit<T>(id: number, priority: Priority, run: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.#queue.push({ id, priority, seq: this.#seq++, run, resolve: resolve as (v: unknown) => void, reject, settled: false });
      this.#pump();
    });
  }

  /** 取り消す。列にあれば外し、走っていれば結果を捨てる(走りは止めない)。知らない id なら false。 */
  cancel(id: number): boolean {
    const i = this.#queue.findIndex((j) => j.id === id);
    if (i >= 0) {
      const [job] = this.#queue.splice(i, 1);
      this.#settle(job!, false, aborted());
      return true;
    }
    const running = this.#running.get(id);
    if (running !== undefined && !running.settled) {
      this.#settle(running, false, aborted());
      return true;
    }
    return false;
  }

  /** 列にある priority の仕事を外し、value で応答させる(prefetch の置き換え)。 */
  dropQueued(priority: Priority, value: unknown): void {
    for (const job of this.#queue.filter((j) => j.priority === priority)) {
      this.#queue.splice(this.#queue.indexOf(job), 1);
      this.#settle(job, true, value);
    }
  }

  /** 列と走っている数(試験用)。 */
  get queued(): number {
    return this.#queue.length;
  }

  get running(): number {
    return this.#running.size;
  }

  #settle(job: Job, ok: boolean, value: unknown): void {
    if (job.settled) return;
    job.settled = true;
    if (ok) job.resolve(value);
    else job.reject(value);
  }

  #pump(): void {
    for (;;) {
      if (this.#running.size >= this.#maxRunning) return;
      const job = this.#pick();
      if (job === null) return;
      this.#queue.splice(this.#queue.indexOf(job), 1);
      this.#running.set(job.id, job);
      void job
        .run()
        .then(
          (value) => this.#settle(job, true, value),
          (error: unknown) => this.#settle(job, false, error),
        )
        .finally(() => {
          this.#running.delete(job.id);
          this.#pump();
        });
    }
  }

  #pick(): Job | null {
    const lowRunning = [...this.#running.values()].filter((j) => LOW.has(j.priority)).length;
    const order = [...this.#queue].sort((a, b) => PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || a.seq - b.seq);
    // 「prefetch は列に他の仕事が無いときだけ始める」は並びと低い枠で保たれる: prefetch は並びの最後なので、prefetch まで来るのは
    // 前の仕事がすべて低い枠の上限で飛ばされたときだけで、そのとき prefetch(低い仕事)も同じ上限で飛ばされる。
    for (const job of order) {
      if (LOW.has(job.priority) && lowRunning >= this.#maxLow) continue;
      return job;
    }
    return null;
  }
}

/** 同時に 1 つ、来た順の列(点群の準備。§4.21)。 */
export class SerialQueue {
  #tail: Promise<unknown> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#tail.then(task, task);
    this.#tail = result.catch(() => undefined);
    return result;
  }
}

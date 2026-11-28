// 上面図の worker を 1 つずつ起こして止める(詳細設計 §3.21.3・§4.75.7)。読み取りプロセスの側。
import { Worker } from 'node:worker_threads';
import type { TopViewOutcome } from './top-view.ts';

/** worker へ渡す材料(CloudStore.source がそのまま出す値と床の高さ)。 */
export interface TopViewWorkerData {
  readonly metadataText: string;
  readonly hierarchyBytes: Uint8Array;
  readonly octreePath: string;
  readonly floorZ: number;
}

export type TopViewToWorker = { readonly t: 'stop' };

/** worker から届く結果(2 つの png は所有権を移す)。 */
export type TopViewFromWorker = TopViewOutcome;

/** worker の使う部分(実物の Worker と試験の同じスレッドの代役)。 */
export type TopViewWorkerLike = Pick<Worker, 'postMessage' | 'on' | 'terminate'>;
export type TopViewSpawn = (data: TopViewWorkerData) => TopViewWorkerLike;

/** 実物の worker スレッドを起こす(dist/reader/top-view-worker.mjs は reader.mjs の隣)。 */
export function spawnTopViewWorker(data: TopViewWorkerData): TopViewWorkerLike {
  return new Worker(new URL('./top-view-worker.mjs', import.meta.url), { workerData: data });
}

/** 止まるのを待つ上限(ms)。 */
const TOP_VIEW_STOP_TIMEOUT_MS = 2000;

interface RunningWorker {
  readonly worker: TopViewWorkerLike;
  readonly exited: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
}

export class TopViewHost {
  readonly #spawn: TopViewSpawn;
  /** 走っている worker(exit まで持つ)と、exit を待つ口。 */
  #running: RunningWorker | null = null;
  #stopped = false;
  #stopping: Promise<void> | null = null;

  constructor(spawn: TopViewSpawn) {
    this.#spawn = spawn;
  }

  /** 止めた後か(止めたことによる failed を警告にしないために呼び手が見る)。 */
  get stopped(): boolean {
    return this.#stopped;
  }

  /** worker を 1 つ起こして結果を返す。起こせない・exit か error が先に来たら failed。止めた後は起こさない。 */
  build(data: TopViewWorkerData): Promise<TopViewFromWorker> {
    if (this.#stopped) return Promise.resolve({ t: 'failed' });
    let worker: TopViewWorkerLike;
    try {
      worker = this.#spawn(data);
    } catch {
      return Promise.resolve({ t: 'failed' });
    }
    return new Promise((resolve) => {
      let markExited = (): void => undefined;
      const exited = new Promise<void>((r) => {
        markExited = r;
      });
      const running: RunningWorker = { worker, exited };
      this.#running = running;
      const gone = (): void => {
        if (this.#running === running) this.#running = null;
        markExited();
        resolve({ t: 'failed' });
      };
      worker.on('message', (message: TopViewFromWorker) => resolve(message));
      worker.on('error', gone);
      worker.on('exit', gone);
    });
  }

  /** 走っている worker に stop を送って待ち、返らなければ打ち切る(作業領域を消す前に呼ぶ)。 */
  shutdown(): Promise<void> {
    this.#stopped = true;
    this.#stopping ??= this.#stop();
    return this.#stopping;
  }

  async #stop(): Promise<void> {
    const running = this.#running;
    if (running === null) return;
    const killed = new Promise<void>((resolve) => {
      running.timer = setTimeout(() => void running.worker.terminate().finally(resolve), TOP_VIEW_STOP_TIMEOUT_MS);
    });
    running.worker.postMessage({ t: 'stop' } satisfies TopViewToWorker);
    await Promise.race([running.exited, killed]);
    clearTimeout(running.timer);
  }
}

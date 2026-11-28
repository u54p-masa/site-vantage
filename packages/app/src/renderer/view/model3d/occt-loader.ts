// STEP・IGES・BREP の変換の待ち行列(詳細設計 §14.5.2、機能設計 §13.17.1)。mmview2 `cad/cad-occt-loader.service.ts` の `parseInWorker` を、
// 1 本ずつ動かす待ち行列と取り消しに作り替えた。変換 1 本ごとに worker を作り、応答・失敗・取り消しのたびに terminate する
// (4 GB 版の wasm のメモリを次の変換へ持ち越さない)。取り消しは、待ちなら列から外し、変換中なら terminate して aborted で返す。
// バイト列を transfer するか写すかは呼び手が決める(§14.5.1)。結果の組み立ては `occt-result-json.ts`。
import type { OcctFormat, OcctReadResult, OcctWorkerRequest, OcctWorkerResponse } from './occt.worker.ts';

/** 変換が使う worker の口(実物は module worker)。 */
export type OcctWorker = Pick<Worker, 'postMessage' | 'addEventListener' | 'terminate'>;

/** 取り消された読み込み・変換の例外(`name` が `AbortError`)。 */
export class ModelLoadAbortedError extends Error {
  constructor() {
    super('The model load was aborted.');
    this.name = 'AbortError';
  }
}

/** 取り消しの例外か(`instanceof` でなく `name` で見る。DOMException の AbortError も含める)。 */
export function isModelLoadAborted(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'AbortError';
}

export interface OcctConvertOptions {
  /** 真なら渡したバイト列を worker へ transfer する(呼び出しの後は使えない)。偽なら写しを渡す。 */
  readonly transfer: boolean;
}

export interface OcctLoaderOptions {
  /** worker を作る(既定は `occt.worker.ts` の module worker。試験で差し替える)。 */
  readonly createWorker?: () => OcctWorker;
  /** occt-import-js.wasm の置き場の絶対 URL(既定は `document.baseURI` から `wasm/occt/`。詳細設計 §14.5.2)。 */
  readonly wasmBaseUrl?: () => string;
}

interface Job {
  readonly buffer: ArrayBuffer;
  readonly format: OcctFormat;
  readonly signal: AbortSignal;
  readonly resolve: (result: OcctReadResult) => void;
  readonly reject: (error: unknown) => void;
  readonly onAbort: () => void;
}

interface Running {
  readonly job: Job;
  readonly worker: OcctWorker;
}

function defaultCreateWorker(): OcctWorker {
  return new Worker(new URL('./occt.worker.ts', import.meta.url), { type: 'module' });
}

function defaultWasmBaseUrl(): string {
  return new URL('wasm/occt/', document.baseURI).toString();
}

export class OcctLoader {
  readonly #createWorker: () => OcctWorker;
  readonly #wasmBaseUrl: () => string;
  readonly #queue: Job[] = [];
  #running: Running | null = null;

  constructor(options: OcctLoaderOptions = {}) {
    this.#createWorker = options.createWorker ?? defaultCreateWorker;
    this.#wasmBaseUrl = options.wasmBaseUrl ?? defaultWasmBaseUrl;
  }

  /** 変換を頼む。頼んだ順に 1 本ずつ動かす。切れた signal はすぐ aborted で返し、worker を作らない。 */
  convert(bytes: ArrayBuffer, format: OcctFormat, signal: AbortSignal, options: OcctConvertOptions): Promise<OcctReadResult> {
    if (signal.aborted) return Promise.reject(new ModelLoadAbortedError());
    // 写すときは頼んだ時点で写す(呼び手は返った直後から元のバイト列を他へ渡してよい)。
    const buffer = options.transfer ? bytes : bytes.slice(0);
    return new Promise<OcctReadResult>((resolve, reject) => {
      const job: Job = { buffer, format, signal, resolve, reject, onAbort: () => this.#abort(job) };
      signal.addEventListener('abort', job.onAbort, { once: true });
      this.#queue.push(job);
      this.#pump();
    });
  }

  /** 待ち・変換中をすべて aborted で返し、worker を止める。 */
  dispose(): void {
    for (const job of this.#queue.splice(0)) this.#settle(job, () => job.reject(new ModelLoadAbortedError()));
    const running = this.#running;
    if (running !== null) {
      this.#running = null;
      running.worker.terminate();
      this.#settle(running.job, () => running.job.reject(new ModelLoadAbortedError()));
    }
  }

  #abort(job: Job): void {
    const queued = this.#queue.indexOf(job);
    if (queued >= 0) {
      this.#queue.splice(queued, 1);
      job.reject(new ModelLoadAbortedError());
      return;
    }
    const running = this.#running;
    if (running?.job !== job) return;
    this.#running = null;
    running.worker.terminate();
    job.reject(new ModelLoadAbortedError());
    this.#pump();
  }

  /** 終えた要求の取り消しの見張りを外してから結果を返す(応答の後の取り消しは何もしない)。 */
  #settle(job: Job, settle: () => void): void {
    job.signal.removeEventListener('abort', job.onAbort);
    settle();
  }

  #pump(): void {
    if (this.#running !== null) return;
    const job = this.#queue.shift();
    if (job === undefined) return;
    const worker = this.#createWorker();
    const running: Running = { job, worker };
    this.#running = running;
    const finish = (settle: () => void): void => {
      if (this.#running !== running) return;
      this.#running = null;
      worker.terminate();
      this.#settle(job, settle);
      this.#pump();
    };
    worker.addEventListener('message', (event) => {
      const data = (event as MessageEvent<OcctWorkerResponse>).data;
      finish(() => (data.success ? job.resolve(data.result) : job.reject(new Error(data.error))));
    });
    worker.addEventListener('error', (event) => {
      const message = (event as ErrorEvent).message;
      finish(() => job.reject(new Error(message || `${job.format.toUpperCase()} worker failed.`)));
    });
    const request: OcctWorkerRequest = { format: job.format, buffer: job.buffer, wasmBaseUrl: this.#wasmBaseUrl() };
    worker.postMessage(request, [job.buffer]);
  }
}

// 隠しサブコマンド mask-service(詳細設計 §3.5.2・§4.11.1)。標準入力で要求を受け、標準出力へ応答と通知を 1 行 1 JSON で返す。
// 主スレッド(MaskService)は行の読み書きと振り分けだけを行い計算をしない。worker を 2 本(急ぐ・後回し)持つ。
// 急ぐ worker は同時に 1 つだけ走らせ、着手前は op ごとに最後の 1 つだけを持つ(着手の順は checkOutput → overlay → preview → cloudPreview)。
// 後回しの worker は count を 1 つずつ走らせ、新しい count が来たら前のものを中断する。差し替え・取り消しは ABORTED。
// worker の異常終了・error では起こし直さず fatal を出して 2 で終える(起こし直しの判定は呼び手の 1 か所。SiteVantage 詳細設計 §73.12.3)。
import { StringDecoder } from 'node:string_decoder';
import { Worker } from 'node:worker_threads';
import { ERROR_CODES } from '@bundle-editor/core';
import type { ServiceError } from '@bundle-editor/core/geometry';
import { stdinOf, type CommandContext, type InputSource, type OutputSink } from '../output/json.ts';
import { serviceErrorOf, type FromWorker, type ServiceOp, type ToWorker, type WorkerInit, type WorkerRole } from './worker.ts';

/**
 * worker の V8 の若い世代の上限(MB)。core の WORKER_YOUNG_GENERATION_MB(詳細設計 §4.19)と同じ値。
 * core の公開 API に無い(UT-159 が公開の名前を固定している)ので値で持ち、UT-W180 が core の値と突き合わせる。
 */
export const MASK_SERVICE_YOUNG_GENERATION_MB = 16;

/** 着手の順(急ぐ worker)。 */
const URGENT_ORDER: readonly ServiceOp[] = ['checkOutput', 'overlay', 'preview', 'cloudPreview'];
const OPS: readonly ServiceOp[] = [...URGENT_ORDER, 'count'];

/** 主スレッドが使う worker の口(node:worker_threads の Worker が満たす形。試験は主スレッドでつないだ偽物)。 */
export interface WorkerLike {
  postMessage(message: ToWorker): void;
  on(event: 'message', listener: (message: FromWorker) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  terminate(): Promise<number>;
}

export interface MaskServiceDeps {
  /** worker を作る(既定は worker_threads の Worker)。 */
  readonly createWorker?: (init: WorkerInit) => WorkerLike;
  /** sharp を読み込む(既定は import('sharp'))。worker より先に呼ぶ。 */
  readonly loadSharp?: () => Promise<unknown>;
}

/** 自分のモジュールの拡張子で worker-entry.ts / worker-entry.js の URL を選ぶ(core の resolveWorkerEntry と同じ考え方)。 */
export function maskWorkerEntry(moduleUrl: string = import.meta.url): URL {
  const extension = new URL(moduleUrl).pathname.endsWith('.ts') ? 'ts' : 'js';
  return new URL(`./worker-entry.${extension}`, moduleUrl);
}

/** 既定の worker の作り方: 若い世代の上限を当てて worker-entry から作る。 */
export function createMaskWorker(init: WorkerInit): WorkerLike {
  return new Worker(maskWorkerEntry(), {
    workerData: init,
    resourceLimits: { maxYoungGenerationSizeMb: MASK_SERVICE_YOUNG_GENERATION_MB },
  });
}

interface Request {
  readonly id: number;
  readonly op: ServiceOp;
  readonly args: unknown;
}

/** 読めた行(読めない行は null)。 */
export function parseServiceLine(line: string): Request | { readonly t: 'cancel'; readonly id: number } | { readonly t: 'badOp'; readonly id: number } | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const v = value as { t?: unknown; id?: unknown; op?: unknown; args?: unknown };
  if (typeof v.id !== 'number' || !Number.isInteger(v.id)) return null;
  if (v.t === 'cancel') return { t: 'cancel', id: v.id };
  if (v.t !== 'req') return null;
  if (!(OPS as readonly unknown[]).includes(v.op)) return { t: 'badOp', id: v.id };
  return { id: v.id, op: v.op as ServiceOp, args: v.args };
}

export class MaskService {
  readonly #out: OutputSink;
  readonly #urgent: WorkerLike;
  readonly #deferred: WorkerLike;
  #opened = 0;
  #finished = false;
  #resolveExit!: (code: number) => void;
  /** 終了コード(0 標準入力の終わり・SIGINT、2 fatal)。 */
  readonly exited: Promise<number>;
  // 急ぐ worker
  #urgentRunning: Request | null = null;
  readonly #urgentPending = new Map<ServiceOp, Request>();
  // 後回しの worker
  #countRunning: Request | null = null;
  #countPending: Request | null = null;

  constructor(bundlePath: string, out: OutputSink, createWorker: (init: WorkerInit) => WorkerLike) {
    this.#out = out;
    this.exited = new Promise((resolve) => {
      this.#resolveExit = resolve;
    });
    this.#urgent = this.#start(createWorker({ bundlePath, role: 'urgent' }), 'urgent');
    this.#deferred = this.#start(createWorker({ bundlePath, role: 'deferred' }), 'deferred');
  }

  #start(worker: WorkerLike, role: WorkerRole): WorkerLike {
    worker.on('message', (message) => this.#fromWorker(role, message));
    worker.on('error', (error) => this.#fatal(serviceErrorOf(error)));
    worker.on('exit', (code) => this.#fatal({ code: ERROR_CODES.INTERNAL, params: { message: `mask-service の worker(${role})が終了した: ${code}` } }));
    return worker;
  }

  #write(line: unknown): void {
    this.#out.write(`${JSON.stringify(line)}\n`);
  }

  #aborted(id: number): void {
    this.#write({ t: 'res', id, ok: false, error: { code: ERROR_CODES.ABORTED, params: {} } });
  }

  #fromWorker(role: WorkerRole, message: FromWorker): void {
    if (this.#finished) return;
    switch (message.t) {
      case 'opened':
        if (++this.#opened === 2) this.#write({ t: 'ready' });
        return;
      case 'openFailed':
        this.#fatal(message.error);
        return;
      case 'stopped':
        return;
      case 'counted':
        this.#write(message);
        return;
      case 'res':
        this.#write(message);
        if (role === 'urgent') {
          if (this.#urgentRunning?.id === message.id) this.#urgentRunning = null;
          this.#pumpUrgent();
        } else {
          if (this.#countRunning?.id === message.id) this.#countRunning = null;
          this.#pumpCount();
        }
        return;
    }
  }

  /** 1 行を受ける。 */
  line(text: string): void {
    if (this.#finished) return;
    const parsed = parseServiceLine(text);
    if (parsed === null) return;
    if ('t' in parsed) {
      if (parsed.t === 'cancel') this.#cancel(parsed.id);
      else this.#write({ t: 'res', id: parsed.id, ok: false, error: { code: ERROR_CODES.INTERNAL, params: { message: '知らない op' } } });
      return;
    }
    if (parsed.op === 'count') {
      if (this.#countPending !== null) this.#aborted(this.#countPending.id);
      this.#countPending = parsed;
      if (this.#countRunning !== null) this.#deferred.postMessage({ t: 'cancel', id: this.#countRunning.id });
      this.#pumpCount();
      return;
    }
    const replaced = this.#urgentPending.get(parsed.op);
    if (replaced !== undefined) this.#aborted(replaced.id);
    this.#urgentPending.set(parsed.op, parsed);
    this.#pumpUrgent();
  }

  #cancel(id: number): void {
    for (const [op, pending] of this.#urgentPending) {
      if (pending.id !== id) continue;
      this.#urgentPending.delete(op);
      this.#aborted(id);
      return;
    }
    if (this.#countPending?.id === id) {
      this.#countPending = null;
      this.#aborted(id);
      return;
    }
    // 走っている要求は worker が中断して ABORTED で応える。応答済み・知らない id は無視する。
    if (this.#urgentRunning?.id === id) this.#urgent.postMessage({ t: 'cancel', id });
    else if (this.#countRunning?.id === id) this.#deferred.postMessage({ t: 'cancel', id });
  }

  #pumpUrgent(): void {
    if (this.#urgentRunning !== null) return;
    for (const op of URGENT_ORDER) {
      const next = this.#urgentPending.get(op);
      if (next === undefined) continue;
      this.#urgentPending.delete(op);
      this.#urgentRunning = next;
      this.#urgent.postMessage({ t: 'run', id: next.id, op: next.op, args: next.args });
      return;
    }
  }

  #pumpCount(): void {
    if (this.#countRunning !== null || this.#countPending === null) return;
    const next = this.#countPending;
    this.#countPending = null;
    this.#countRunning = next;
    this.#deferred.postMessage({ t: 'run', id: next.id, op: next.op, args: next.args });
  }

  /** 続けられない失敗: fatal を 1 行出して worker を止め、2 で終える。 */
  #fatal(error: ServiceError): void {
    if (this.#finished) return;
    this.#finished = true;
    this.#write({ t: 'fatal', code: error.code, params: error.params });
    void Promise.allSettled([this.#urgent.terminate(), this.#deferred.terminate()]).then(() => this.#resolveExit(2));
  }

  /** 止める(標準入力の終わり・SIGINT): worker に bundle を閉じさせてから止め、0 で終える。 */
  async stop(): Promise<void> {
    if (this.#finished) return;
    this.#finished = true;
    const stopped = (worker: WorkerLike): Promise<void> =>
      new Promise((resolve) => {
        worker.on('message', (message) => {
          if (message.t === 'stopped') resolve();
        });
        worker.on('exit', () => resolve());
        worker.on('error', () => resolve());
        worker.postMessage({ t: 'stop' });
      });
    await Promise.all([stopped(this.#urgent), stopped(this.#deferred)]);
    await Promise.allSettled([this.#urgent.terminate(), this.#deferred.terminate()]);
    this.#resolveExit(0);
  }
}

/** 標準入力を行に分けて渡す。終わり(end・close・error)で onEnd。見張りを解く関数を返す。 */
export function readLines(input: InputSource, onLine: (line: string) => void, onEnd: () => void): () => void {
  const decoder = new StringDecoder('utf8');
  let buffer = '';
  const data = (chunk: Buffer | string): void => {
    buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk);
    let at = buffer.indexOf('\n');
    while (at >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim() !== '') onLine(line);
      at = buffer.indexOf('\n');
    }
  };
  const end = (): void => onEnd();
  input.on('data', data);
  input.on('end', end);
  input.on('close', end);
  input.on('error', end);
  return () => {
    input.off('data', data);
    input.off('end', end);
    input.off('close', end);
    input.off('error', end);
  };
}

/** mask-service を走らせて終了コードを返す(標準入力の終わり・SIGINT で 0、fatal で 2)。 */
export async function runMaskService(bundlePath: string, input: InputSource, out: OutputSink, signal: AbortSignal, deps: MaskServiceDeps = {}): Promise<number> {
  // 主スレッドは worker より先に sharp を読み込む(ネイティブの共有ライブラリを worker より先に載せる。core の §4.16 と同じ)。
  await (deps.loadSharp ?? (() => import('sharp')))();
  const service = new MaskService(bundlePath, out, deps.createWorker ?? createMaskWorker);
  const stop = (): void => {
    void service.stop();
  };
  const unwatch = readLines(input, (line) => service.line(line), stop);
  signal.addEventListener('abort', stop);
  if (signal.aborted) stop();
  try {
    return await service.exited;
  } finally {
    unwatch();
    signal.removeEventListener('abort', stop);
  }
}

/** commander の action から呼ぶ(bundle のパスはそのまま worker へ渡す。開けなければ fatal)。 */
export function maskServiceCommand(bundle: string, context: CommandContext, deps: MaskServiceDeps = {}): Promise<number> {
  return runMaskService(bundle, stdinOf(context.io), context.io.stdout, context.signal, deps);
}

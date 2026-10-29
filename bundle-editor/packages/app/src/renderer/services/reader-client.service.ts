// 1 つの port の上の要求と応答(詳細設計 §4.22)。signal の中断で cancel を送り ABORTED で拒否する。port が閉じたら残りを INTERNAL で拒否する。
import type { FromReader, Op, OpTypes, Priority, ToReader } from '../../shared/protocol.ts';
import type { ProtocolError } from '../../shared/summary.ts';

/** 読み取りプロセスが返したエラー。 */
export class ReaderRequestError extends Error implements ProtocolError {
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;

  constructor(error: ProtocolError) {
    super(`${error.code} ${JSON.stringify(error.params)}`);
    this.name = 'ReaderRequestError';
    this.code = error.code;
    this.params = error.params;
  }
}

/** 口の port の使う部分(ブラウザの MessagePort と Node の MessagePort の共通)。 */
export interface ClientPort {
  postMessage(message: ToReader): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
  start?(): void;
  close(): void;
}

export interface RequestOptions {
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: { phase: string; done: number; total: number }) => void;
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly onProgress?: RequestOptions['onProgress'];
  readonly cleanup: () => void;
}

export class ReaderClient {
  readonly #port: ClientPort;
  readonly #pending = new Map<number, Pending>();
  readonly #warningListeners = new Set<(warning: ProtocolError) => void>();
  #nextId = 1;
  #closed = false;

  constructor(port: ClientPort) {
    this.#port = port;
    port.addEventListener('message', (event) => this.#receive(event.data as FromReader));
    port.addEventListener('close', () => this.#rejectAll());
    port.start?.();
  }

  request<O extends Op>(op: O, args: OpTypes[O]['args'], priority: Priority = 'current', options: RequestOptions = {}): Promise<OpTypes[O]['value']> {
    if (this.#closed) return Promise.reject(new ReaderRequestError({ code: 'INTERNAL', params: { message: 'port が閉じています' } }));
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      const signal = options.signal;
      const onAbort = (): void => this.cancel(id);
      if (signal !== undefined) {
        if (signal.aborted) {
          reject(new ReaderRequestError({ code: 'ABORTED', params: {} }));
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.#pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        ...(options.onProgress === undefined ? {} : { onProgress: options.onProgress }),
        cleanup: () => signal?.removeEventListener('abort', onAbort),
      });
      this.#port.postMessage({ t: 'req', id, op, args, priority });
    });
  }

  /** 取り消す(cancel を送り、ABORTED で拒否する)。 */
  cancel(id: number): void {
    const p = this.#pending.get(id);
    if (p === undefined) return;
    this.#pending.delete(id);
    p.cleanup();
    // port が閉じた時点で #rejectAll が応答を待つ要求を全部外すので、ここへ来るのは port が開いているときだけ。
    this.#port.postMessage({ t: 'cancel', id });
    p.reject(new ReaderRequestError({ code: 'ABORTED', params: {} }));
  }

  /** 応答を待つ要求を全部取り消す。 */
  cancelAll(): void {
    for (const id of [...this.#pending.keys()]) this.cancel(id);
  }

  get pendingCount(): number {
    return this.#pending.size;
  }

  onWarning(listener: (warning: ProtocolError) => void): () => void {
    this.#warningListeners.add(listener);
    return () => this.#warningListeners.delete(listener);
  }

  close(): void {
    if (this.#closed) return;
    this.#port.close();
    this.#rejectAll();
  }

  #rejectAll(): void {
    this.#closed = true;
    for (const [id, p] of [...this.#pending.entries()]) {
      this.#pending.delete(id);
      p.cleanup();
      p.reject(new ReaderRequestError({ code: 'INTERNAL', params: { message: '読み取りプロセスとの port が閉じました' } }));
    }
  }

  #receive(message: FromReader): void {
    if (message.t === 'warning') {
      for (const l of this.#warningListeners) l({ code: message.code, params: message.params });
      return;
    }
    const p = this.#pending.get(message.id);
    if (p === undefined) return;
    if (message.t === 'progress') {
      p.onProgress?.({ phase: message.phase, done: message.done, total: message.total });
      return;
    }
    this.#pending.delete(message.id);
    p.cleanup();
    if (message.ok) p.resolve(message.value);
    else p.reject(new ReaderRequestError(message.error));
  }
}

/** 中断の誤りか。 */
export function isAborted(error: unknown): boolean {
  return error instanceof ReaderRequestError && error.code === 'ABORTED';
}

/** 誤りを口の形にする。 */
export function asProtocolError(error: unknown): ProtocolError {
  if (error instanceof ReaderRequestError) return { code: error.code, params: error.params };
  return { code: 'INTERNAL', params: { message: error instanceof Error ? error.message : String(error) } };
}

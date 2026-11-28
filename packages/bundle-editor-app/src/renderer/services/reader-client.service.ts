// 1 つの port の上の要求と応答(詳細設計 §4.22)。signal の中断で cancel を送り ABORTED で拒否する。port が閉じたら残りを INTERNAL で拒否する。
import type { CountProgressMessage, FromReader, MaskServiceState, Op, OpTypes, OverlapMessage, Priority, ToReader } from '../../shared/protocol.ts';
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
  /** 数え上げの進み具合(maskCount の要求だけ。詳細設計 §3.13)。 */
  readonly onCountProgress?: (progress: Pick<CountProgressMessage, 'volumes'>) => void;
}

interface Pending {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: unknown) => void;
  readonly onProgress?: RequestOptions['onProgress'];
  readonly onCountProgress?: RequestOptions['onCountProgress'];
  readonly cleanup: () => void;
}

export class ReaderClient {
  readonly #port: ClientPort;
  readonly #pending = new Map<number, Pending>();
  readonly #warningListeners = new Set<(warning: ProtocolError) => void>();
  readonly #serviceListeners = new Set<(state: MaskServiceState) => void>();
  readonly #overlapListeners = new Set<(message: OverlapMessage) => void>();
  /** 最後に知らされたマスクのヘルパーの状態(まだ無ければ null)。 */
  #serviceState: MaskServiceState | null = null;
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
        ...(options.onCountProgress === undefined ? {} : { onCountProgress: options.onCountProgress }),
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

  /** マスクのヘルパーの状態の知らせを受ける(登録の時点で知らされていれば、その値ですぐ呼ぶ)。解除の関数を返す。 */
  onMaskService(listener: (state: MaskServiceState) => void): () => void {
    this.#serviceListeners.add(listener);
    if (this.#serviceState !== null) listener(this.#serviceState);
    return () => this.#serviceListeners.delete(listener);
  }

  /** 重なりの整理の結果を受ける(§4.73)。解除の関数を返す。 */
  onOverlap(listener: (message: OverlapMessage) => void): () => void {
    this.#overlapListeners.add(listener);
    return () => this.#overlapListeners.delete(listener);
  }

  get maskServiceState(): MaskServiceState | null {
    return this.#serviceState;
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
    // 応答・進捗でないものを先に振り分ける(警告・ヘルパーの状態・重なりの整理・数え上げの進み具合)。
    switch (message.t) {
      case 'warning':
        for (const l of this.#warningListeners) l({ code: message.code, params: message.params });
        return;
      case 'maskService':
        this.#serviceState = message.state;
        for (const l of this.#serviceListeners) l(message.state);
        return;
      case 'overlap':
        for (const l of this.#overlapListeners) l(message);
        return;
      case 'countProgress':
        this.#pending.get(message.id)?.onCountProgress?.({ volumes: message.volumes });
        return;
      default:
        break;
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

// 検証済みの範囲の Range 取得・再試行・解凍(詳細設計 §5.5)。可視性の判断と属性の解釈は持たない。
import { promisify } from 'node:util';
import { brotliDecompress } from 'node:zlib';
import { IvionError, classifyFetchError, statusError } from './ivion-client.ts';

/** 読み込み(メイン)の同時数と待ち行列、読み込み途中のデータの合計の上限。 */
export const MAX_CONCURRENT_READS = 32;
export const MAX_QUEUED_READS = 256;
export const MAX_INFLIGHT_BYTES = 1024 * 1024 * 1024;
/** dataset:open(メイン)の同時数。 */
export const MAX_CONCURRENT_DATASET_OPENS = 4;
/** PIN の仕事の門(詳細設計 §8.6.2)。表示の門と別に数える。 */
export const PIN_CONCURRENT_READS = 4;
export const PIN_INFLIGHT_BYTES = 256 * 1024 * 1024;
export const PIN_QUEUED_READS = 256;
/** データの再試行の間隔(機能設計 §2.10)。 */
export const RETRY_DELAYS_MS = [1_000, 3_000, 9_000] as const;

const decompress = promisify(brotliDecompress);

/** 同時数と合計バイト数の門。先着順で、溢れた待ち行列は busy で拒む(詳細設計 §4.1)。 */
export class ReadGate {
  readonly #maxSlots: number;
  readonly #maxBytes: number;
  readonly #maxQueue: number;
  #slots = 0;
  #bytes = 0;
  readonly #queue: { readonly bytes: number; readonly go: () => void }[] = [];

  constructor(maxSlots = MAX_CONCURRENT_READS, maxBytes = MAX_INFLIGHT_BYTES, maxQueue = MAX_QUEUED_READS) {
    this.#maxSlots = maxSlots;
    this.#maxBytes = maxBytes;
    this.#maxQueue = maxQueue;
  }

  get active(): number {
    return this.#slots;
  }

  get inflightBytes(): number {
    return this.#bytes;
  }

  get queued(): number {
    return this.#queue.length;
  }

  /** 待ち行列の見積もりの合計。 */
  get queuedBytes(): number {
    let sum = 0;
    for (const e of this.#queue) sum += e.bytes;
    return sum;
  }

  #fits(bytes: number): boolean {
    return this.#slots < this.#maxSlots && this.#bytes + bytes <= this.#maxBytes;
  }

  #take(bytes: number): void {
    this.#slots++;
    this.#bytes += bytes;
  }

  /** bytes を見積もって fn を走らせる。待っている間に取り消されたら走らせない。 */
  async run<T>(bytes: number, signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
    if (signal.aborted) throw new IvionError('aborted');
    if (this.#queue.length === 0 && this.#fits(bytes)) this.#take(bytes);
    else await this.#wait(bytes, signal);
    try {
      return await fn();
    } finally {
      this.#slots--;
      this.#bytes -= bytes;
      this.#drain();
    }
  }

  #wait(bytes: number, signal: AbortSignal): Promise<void> {
    if (this.#queue.length >= this.#maxQueue) return Promise.reject(new IvionError('busy'));
    return new Promise((resolve, reject) => {
      const entry = {
        bytes,
        go: () => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        },
      };
      const onAbort = (): void => {
        this.#queue.splice(this.#queue.indexOf(entry), 1);
        reject(new IvionError('aborted'));
        this.#drain();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.#queue.push(entry);
    });
  }

  /** 先頭から入るだけ枠を渡す(枠はここで取る)。 */
  #drain(): void {
    for (let head = this.#queue[0]; head !== undefined && this.#fits(head.bytes); head = this.#queue[0]) {
      this.#queue.shift();
      this.#take(head.bytes);
      head.go();
    }
  }
}

/** Content-Range が要求した範囲と合うか。 */
export function contentRangeMatches(header: string | null, offset: number, size: number): boolean {
  const m = header === null ? null : /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(header.trim());
  if (m === null) return false;
  return Number(m[1]) === offset && Number(m[2]) === offset + size - 1;
}

/** 応答の ETag(弱い ETag も値のまま)。無ければ null。 */
export function responseEtag(response: Response): string | null {
  const etag = response.headers.get('etag');
  return etag === null || etag === '' ? null : etag;
}

/** Content-Range の全長(bytes a-b/total の total)。読めない・* なら null。 */
export function contentRangeTotal(header: string | null): number | null {
  const m = header === null ? null : /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header.trim());
  if (m === null) return null;
  const total = Number(m[3]);
  return Number.isSafeInteger(total) ? total : null;
}

/** 本文をちょうど size バイトだけ読む。超えたら受信を切る。 */
export async function readExact(response: Response, size: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (reader === undefined) throw new IvionError('invalid', { reason: 'length' });
  const out = new Uint8Array(size);
  let at = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (at + value.length > size) {
        await reader.cancel().catch(() => undefined);
        throw new IvionError('invalid', { reason: 'length' });
      }
      out.set(value, at);
      at += value.length;
    }
  } catch (error) {
    throw classifyFetchError(error);
  }
  if (at !== size) throw new IvionError('invalid', { reason: 'length' });
  return out;
}

/** 応答の検証(詳細設計 §5.5)。206 と範囲と長さだけを受ける。200 は本文を読まずに要求を切って invalid(再試行しない)。 */
export async function readRangeResponse(response: Response, offset: number, size: number): Promise<Uint8Array> {
  if (response.status !== 206) {
    await response.body?.cancel().catch(() => undefined);
    if (response.ok) throw new IvionError('invalid', { status: response.status, reason: 'range' });
    throw statusError(response.status);
  }
  if (!contentRangeMatches(response.headers.get('content-range'), offset, size)) {
    await response.body?.cancel().catch(() => undefined);
    throw new IvionError('invalid', { reason: 'range' });
  }
  return readExact(response, size);
}

/** 取り消せる待ち。取り消されたら aborted を投げる。 */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new IvionError('aborted'));
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new IvionError('aborted'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** データの通信の失敗と 429・5xx だけを 1 秒・3 秒・9 秒の後にやり直す。 */
export async function withRetry<T>(fn: () => Promise<T>, signal: AbortSignal, sleep: (ms: number, signal: AbortSignal) => Promise<void> = abortableSleep): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const classified = classifyFetchError(error, signal);
      const delay = RETRY_DELAYS_MS[attempt];
      if ((classified.kind !== 'network' && classified.kind !== 'server') || delay === undefined) throw classified;
      await sleep(delay, signal);
    }
  }
}

/** Brotli の解凍。expectedBytes を超える・短い・壊れているものは invalid。 */
export async function decompressNode(compressed: Uint8Array, expectedBytes: number): Promise<Uint8Array> {
  let out: Buffer;
  try {
    out = await decompress(compressed, { maxOutputLength: expectedBytes });
  } catch {
    throw new IvionError('invalid', { reason: 'decompress' });
  }
  if (out.byteLength !== expectedBytes) throw new IvionError('invalid', { reason: 'length' });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

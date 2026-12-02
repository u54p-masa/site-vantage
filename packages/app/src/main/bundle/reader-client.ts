// main の側の、読み取りプロセスとの話し口(詳細設計 §72.5.1・§73.2・§76.2.4)。要求に番号を付けて送り、同じ番号の応答で Promise を終える。
// 読み取りプロセスが応答の前に終わったら、待っている要求を invalid で終える(アプリは落とさない)。
import type { ReaderOverlapMessage } from '../../shared/overlap-api.ts';
import { IvionError } from '../ivion-client.ts';
import { safeLog } from '../safe-log.ts';
import type { BundleFileRef, BundleSummary, FromReader, ReaderError, ReaderOutputCheck, ReaderProjectState, ToReader, TopViewFiles } from './reader-protocol.ts';

/** close を送ってから closed か終わりを待つ時間。過ぎたら kill する(§72.5.1)。 */
export const READER_CLOSE_TIMEOUT_MS = 3000;

/**
 * 起こしてから起動の合図(ready)を待つ時間。過ぎても合図も終わりも来なければ kill して、待っている要求を invalid で終える(§72.5.1)。
 * 入口が読み込みで落ちれば exit が先に来る。落ちずに応答しない(聞き手を置けない)子だけがこれで終わる。open そのものには時間切れを付けない(大きい bundle は遅い)。
 */
export const READER_START_TIMEOUT_MS = 10_000;

/** 読み取りプロセス(utilityProcess を包んだもの。試験は偽物を渡す)。 */
export interface ReaderChild {
  postMessage(message: ToReader): void;
  on(event: 'message', listener: (message: FromReader) => void): void;
  on(event: 'exit', listener: () => void): void;
  kill(): boolean;
}

export type ExtractEvent = Extract<FromReader, { t: 'extract' }>;

/** ReaderError → IvionError(§72.5.1)。internal は invalid、noSpace は needBytes・freeBytes を stats に載せる。denied(書けない。§73.2)は forbidden。 */
export function readerFailure(error: ReaderError): IvionError {
  switch (error.kind) {
    case 'noSpace':
      // 数は画面が「必要 X・空き Y」を出すために stats で運ぶ。
      return new IvionError('noSpace', error.needBytes === undefined || error.freeBytes === undefined ? {} : { stats: { needBytes: error.needBytes, freeBytes: error.freeBytes } });
    case 'notFound':
    case 'invalid':
    case 'aborted':
      return new IvionError(error.kind);
    case 'denied':
      return new IvionError('forbidden');
    default:
      return new IvionError('invalid');
  }
}

interface Pending {
  readonly expect: 'opened' | 'bytes' | 'project' | 'saved' | 'outputChecked' | 'topView';
  /** 真なら failed の応答も resolve へ渡す(呼び手が core の符号を読む。checkOutput だけ。§73.2.4)。 */
  readonly acceptFailed: boolean;
  resolve(message: FromReader): void;
  reject(error: IvionError): void;
}

export class BundleReaderClient {
  readonly #child: ReaderChild;
  readonly #onExtract: (event: ExtractEvent) => void;
  readonly #onExit: () => void;
  readonly #onOverlap: (message: ReaderOverlapMessage) => void;
  readonly #pending = new Map<number, Pending>();
  #nextId = 1;
  /** 子が終わった(exit を受けた)。 */
  #exited = false;
  /** close を呼んだ。 */
  #closing = false;
  #closeTimer: ReturnType<typeof setTimeout> | null = null;
  /** 起動の合図を受けた。 */
  #ready = false;
  #startTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * onExit は子が終わったとき 1 度だけ呼ぶ(close の後でも。BundleSession の noteReaderExit へつなぐ)。
   * onOverlap は重なりの整理の知らせ(§74.3.1。onExtract と同じく close の後は渡さない)。
   */
  constructor(child: ReaderChild, onExtract: (event: ExtractEvent) => void, onExit: () => void = () => undefined, onOverlap: (message: ReaderOverlapMessage) => void = () => undefined) {
    this.#child = child;
    this.#onExtract = onExtract;
    this.#onExit = onExit;
    this.#onOverlap = onOverlap;
    child.on('message', (message) => this.#receive(message));
    child.on('exit', () => this.#exit());
    this.#startTimer = setTimeout(() => {
      this.#startTimer = null;
      if (this.#ready || this.#exited) return;
      this.#child.kill();
      // kill の後の exit を待たずに終える(exit は後で届いても 2 度目は何もしない)。
      this.#exit();
    }, READER_START_TIMEOUT_MS);
  }

  open(path: string, workRoot: string, workLimitBytes: number): Promise<BundleSummary> {
    return this.#request('opened', (id) => ({ t: 'open', id, path, workRoot, workLimitBytes }), null).then((m) => (m as Extract<FromReader, { t: 'opened' }>).summary);
  }

  read(file: BundleFileRef, offset: number, length: number, signal: AbortSignal): Promise<Uint8Array> {
    return this.#request('bytes', (id) => ({ t: 'read', id, file, offset, length }), signal).then((m) => (m as Extract<FromReader, { t: 'bytes' }>).bytes);
  }

  /** データセット(要約の位置)の上面図(§76.2.4)。作り終えるまで待つ。作れなければ null。signal で切ると cancel を送り aborted。 */
  topView(dataset: number, signal: AbortSignal): Promise<TopViewFiles | null> {
    return this.#request('topView', (id) => ({ t: 'topView', id, dataset }), signal).then((m) => (m as Extract<FromReader, { t: 'topView' }>).files);
  }

  /** 開いている bundle の隣のプロジェクトのファイルを読む(§73.2)。path は表示のためのパス。 */
  projectLoad(): Promise<{ readonly path: string; readonly state: ReaderProjectState }> {
    return this.#request('project', (id) => ({ t: 'projectLoad', id }), null).then((m) => {
      const { path, state } = m as Extract<FromReader, { t: 'project' }>;
      return { path, state };
    });
  }

  /** 読んだプロジェクトの volumes(と、渡せば masks2d)だけを替えて書く(§73.2・§73.18.3。中身の検査は読み取りプロセスの core)。 */
  projectSave(volumes: unknown, masks2d?: readonly unknown[]): Promise<void> {
    return this.#request('saved', (id) => ({ t: 'projectSave', id, volumes, ...(masks2d === undefined ? {} : { masks2d }) }), null).then(() => undefined);
  }

  /** 空のプロジェクトで置き換えて書く(§73.2)。 */
  projectReset(): Promise<void> {
    return this.#request('saved', (id) => ({ t: 'projectReset', id }), null).then(() => undefined);
  }

  /**
   * 書き出しの出力先を確かめる(§73.2・§73.2.4)。core が断った出力先(failed の invalid で符号を持つ: 入力と同じ・プロジェクトと同じ・フォルダが無い)は
   * 投げずに { rejected: 符号 } で返す(レンダラが理由を出すため)。ほかの failed はほかの口と同じく readerFailure で投げる。
   */
  checkOutput(output: string): Promise<ReaderOutputCheck | { readonly rejected: string }> {
    return this.#request('outputChecked', (id) => ({ t: 'checkOutput', id, output }), null, true).then((m) => {
      if (m.t !== 'failed') return (m as Extract<FromReader, { t: 'outputChecked' }>).check;
      if (m.error.kind === 'invalid' && typeof m.error.code === 'string' && m.error.code !== '') return { rejected: m.error.code };
      throw readerFailure(m.error);
    });
  }

  /** 重なりの整理を始める(§74.3.1)。返事を待たない。2 度目からは読み取りプロセスが何もしない。close・終わりの後は送らない。 */
  overlapStart(): void {
    if (!this.#closing && !this.#exited) this.#post({ t: 'overlapStart' });
  }

  /** 隠したデータセットの要約の位置の列を渡す(§74.3.1)。返事を待たない。隠すだけでは始めない。close・終わりの後は送らない。 */
  overlapHidden(positions: readonly number[]): void {
    if (!this.#closing && !this.#exited) this.#post({ t: 'overlapHidden', datasets: [...positions] });
  }

  /** close を送り、READER_CLOSE_TIMEOUT_MS の間に closed も exit も来なければ kill する。待っている要求は aborted で終える。2 度目からは何もしない。 */
  close(): void {
    if (this.#closing) return;
    this.#closing = true;
    this.#failAll(() => new IvionError('aborted'));
    if (this.#exited) return;
    // 合図の前でも close を送る(子は聞き手を置くまで溜める)。止まらなければ READER_CLOSE_TIMEOUT_MS で kill する。起動の時間切れはもう要らない。
    this.#clearStartTimer();
    this.#post({ t: 'close' });
    this.#closeTimer = setTimeout(() => {
      this.#closeTimer = null;
      if (!this.#exited) this.#child.kill();
    }, READER_CLOSE_TIMEOUT_MS);
  }

  #request(expect: Pending['expect'], make: (id: number) => ToReader, signal: AbortSignal | null, acceptFailed = false): Promise<FromReader> {
    if (this.#closing) return Promise.reject(new IvionError('aborted'));
    if (this.#exited) return Promise.reject(new IvionError('invalid'));
    if (signal?.aborted === true) return Promise.reject(new IvionError('aborted'));
    const id = this.#nextId++;
    return new Promise<FromReader>((resolve, reject) => {
      const onAbort = (): void => {
        if (!this.#pending.has(id)) return;
        this.#pending.delete(id);
        this.#post({ t: 'cancel', id });
        reject(new IvionError('aborted'));
      };
      const done = (): void => signal?.removeEventListener('abort', onAbort);
      this.#pending.set(id, {
        expect,
        acceptFailed,
        resolve: (m) => {
          done();
          resolve(m);
        },
        reject: (e) => {
          done();
          reject(e);
        },
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      // 応答が同じ呼び出しの中で返っても受けられるよう、控えてから送る。
      if (!this.#post(make(id))) this.#settle(id, null, new IvionError('invalid'));
    });
  }

  /** 送れたら真(子が居なければ偽)。 */
  #post(message: ToReader): boolean {
    try {
      this.#child.postMessage(message);
      return true;
    } catch {
      return false;
    }
  }

  #settle(id: number, message: FromReader | null, error: IvionError | null): void {
    const pending = this.#pending.get(id);
    if (pending === undefined) return;
    this.#pending.delete(id);
    if (error !== null) pending.reject(error);
    else if (message !== null && (message.t === pending.expect || (message.t === 'failed' && pending.acceptFailed))) pending.resolve(message);
    else pending.reject(new IvionError('invalid'));
  }

  #receive(message: FromReader): void {
    switch (message.t) {
      case 'ready':
        this.#ready = true;
        this.#clearStartTimer();
        return;
      case 'opened':
      case 'bytes':
      case 'project':
      case 'saved':
      case 'outputChecked':
      case 'topView':
        this.#settle(message.id, message, null);
        return;
      case 'failed':
        if (this.#pending.get(message.id)?.acceptFailed === true) this.#settle(message.id, message, null);
        else this.#settle(message.id, null, readerFailure(message.error));
        return;
      case 'extract':
        if (!this.#closing) this.#onExtract(message);
        return;
      case 'overlap':
        if (!this.#closing) this.#onOverlap(message);
        return;
      case 'topViewFailed':
        // 記録に残すだけ(画面には出さない。§76.2.4)。データセットは ID(位置 + 1)、理由はコード。
        if (!this.#closing) safeLog('topViewFailed', { datasetId: message.dataset + 1, codes: [message.reason.toUpperCase()] });
        return;
      case 'closed':
        this.#clearCloseTimer();
        return;
    }
  }

  #exit(): void {
    if (this.#exited) return;
    this.#exited = true;
    this.#clearCloseTimer();
    this.#clearStartTimer();
    this.#failAll(() => new IvionError('invalid'));
    this.#onExit();
  }

  #failAll(error: () => IvionError): void {
    for (const id of [...this.#pending.keys()]) this.#settle(id, null, error());
  }

  #clearStartTimer(): void {
    if (this.#startTimer === null) return;
    clearTimeout(this.#startTimer);
    this.#startTimer = null;
  }

  #clearCloseTimer(): void {
    if (this.#closeTimer === null) return;
    clearTimeout(this.#closeTimer);
    this.#closeTimer = null;
  }
}

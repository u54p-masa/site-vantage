// 保存先の窓口(詳細設計 §14.8.1・§14.9.1・§14.4.3)。状態の signal、塊の読み書き、操作の実行、写しと取り消し、知らせの受け口。
// 再試行の規則: outcomeUnknown は op-query で確かめてから結果に従う。network・rateLimited は自分ではやり直さない。
// reauthResumable は準備の手を保ったまま知らせ、認証の後に同じ opId で続きを送る。
import { signal } from '@angular/core';
import { MODEL3D_LIMITS, type AreaDto, type FileRefDto, type FileRole, type Model3dBridge, type Model3dChanged, type Model3dProgress, type OperationStateDto, type StorageStatusDto, type WriteConditionDto } from '../../shared/model3d-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../shared/result.ts';
import type { BusyLease, BusyStage, Model3dBusyService, Model3dOperationKind } from './model3d-busy.service.ts';
import type { NoticeService } from './notice.service.ts';

export type StorageBridge = Pick<
  Model3dBridge,
  | 'model3dStatus'
  | 'model3dAuthStart'
  | 'placementsList'
  | 'placementGet'
  | 'placementPut'
  | 'placementRemove'
  | 'libraryList'
  | 'libraryPut'
  | 'libraryRemove'
  | 'categoryAdd'
  | 'categoryRename'
  | 'categoryRemove'
  | 'fileStat'
  | 'fileRead'
  | 'prepareBegin'
  | 'convertedBegin'
  | 'writeChunk'
  | 'writeFinish'
  | 'writeAbort'
  | 'prepareCopy'
  | 'opQuery'
  | 'opAbort'
  | 'model3dCancel'
  | 'onModel3dChanged'
  | 'onModel3dProgress'
>;

/** 照会の時機(詳細設計 §14.9.1): 公開の応答から 1 秒後と、さらにその 3 秒後。 */
export const QUERY_DELAYS_MS: readonly number[] = [1000, 3000];
/** 照会が prepared のときに公開を送り直す上限(同じ opId)。 */
const MAX_PUBLISH_ATTEMPTS = 3;
/** 再認証を待つ間の知らせの対象。 */
export const NOTICE_REAUTH = 'app:model3d-reauth';

/** 準備の段(詳細設計 §14.9.2)。 */
export type PrepareStep =
  | { readonly type: 'file'; readonly area: AreaDto; readonly role: FileRole; readonly name: string; readonly bytes: Uint8Array }
  | { readonly type: 'copy'; readonly from: FileRefDto; readonly role: FileRole; readonly name: string };

export interface RunSteps<T> {
  readonly prepare: readonly PrepareStep[];
  /** 公開(placement-put・library-put)。同じ opId で送り直すことがある。 */
  publish(opId: string): Promise<Result<T>>;
}

export interface RunOptions {
  /** 一括の操作が取った排他(無ければ run が取って解く)。 */
  readonly lease?: BusyLease;
  /** 失敗を上端の帯へ知らせる対象(app:model3d-*)。無ければ呼び手が知らせる。 */
  readonly notify?: string;
  /** 知らせに添えるやり直しの関数(帯の再試行。詳細設計 §14.9.4)。 */
  readonly retry?: () => void;
}

/** 成立の値。照会の done で成立したときは value が null。 */
export interface RunDone<T> {
  readonly id: string;
  readonly version: string;
  readonly value: T | null;
}

export interface FileContent {
  readonly bytes: Uint8Array;
  readonly version: string;
}

export interface StorageServiceDeps {
  readonly bridge: StorageBridge;
  readonly busy: Pick<Model3dBusyService, 'acquire'>;
  readonly notices: Pick<NoticeService, 'reportStorage' | 'clear'>;
  /** 操作 ID(小文字の UUID)。 */
  readonly newId?: () => string;
}

const STAGE_OF: Readonly<Record<Model3dOperationKind, BusyStage>> = {
  place: 'prepare',
  duplicate: 'duplicate',
  remove: 'remove',
  save: 'save',
  edit: 'edit',
  register: 'register',
  itemEdit: 'register',
  itemRemove: 'remove',
  category: 'category',
  conflictCopy: 'copy',
};

function sleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve(!signal.aborted);
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** IPC の呼び出しの拒否(例外)は結果の分からない失敗として扱う。 */
async function settle<T>(call: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await call();
  } catch {
    return err('outcomeUnknown');
  }
}

export class Model3dStorageService {
  readonly #deps: StorageServiceDeps;
  readonly #newId: () => string;
  readonly #changed = new Set<(event: Model3dChanged) => void>();
  readonly #progress = new Map<string, (event: Model3dProgress) => void>();
  #reauthWaiters: (() => void)[] = [];

  /** 保存先の状態。読めていなければ null。 */
  readonly status = signal<StorageStatusDto | null>(null);
  readonly statusError = signal<ErrorKind | null>(null);
  /** 再認証で再開を待っている。 */
  readonly reauthWaiting = signal(false);

  constructor(deps: StorageServiceDeps) {
    this.#deps = deps;
    this.#newId = deps.newId ?? (() => crypto.randomUUID().toLowerCase());
    deps.bridge.onModel3dChanged((event) => {
      for (const l of [...this.#changed]) l(event);
    });
    deps.bridge.onModel3dProgress((event) => this.#progress.get(event.opId)?.(event));
  }

  get api(): StorageBridge {
    return this.#deps.bridge;
  }

  /** model3d:changed の聞き手。戻りの関数で外す。 */
  onChanged(listener: (event: Model3dChanged) => void): () => void {
    this.#changed.add(listener);
    return () => this.#changed.delete(listener);
  }

  async refreshStatus(): Promise<Result<StorageStatusDto>> {
    const result = await settle(() => this.#deps.bridge.model3dStatus());
    if (result.ok) {
      this.status.set(result.value);
      this.statusError.set(null);
      if (result.value.state === 'ready') this.#resumeReauth();
    } else {
      this.statusError.set(result.error.kind);
    }
    return result;
  }

  /** 保存先の認証を始め、状態を読み直す。使えるになれば再認証の待ちを続ける。 */
  async startAuth(): Promise<Result<void>> {
    const result = await settle(() => this.#deps.bridge.model3dAuthStart());
    await this.refreshStatus();
    return result;
  }

  #resumeReauth(): void {
    const waiters = this.#reauthWaiters;
    this.#reauthWaiters = [];
    if (waiters.length > 0) {
      this.reauthWaiting.set(false);
      this.#deps.notices.clear(NOTICE_REAUTH);
    }
    for (const w of waiters) w();
  }

  /** 再認証を待つ。取りやめなら偽。 */
  #waitReauth(signal: AbortSignal): Promise<boolean> {
    this.reauthWaiting.set(true);
    this.#deps.notices.reportStorage(NOTICE_REAUTH, { kind: 'reauthResumable' });
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      const resume = (): void => {
        signal.removeEventListener('abort', cancel);
        resolve(true);
      };
      const cancel = (): void => {
        this.#reauthWaiters = this.#reauthWaiters.filter((w) => w !== resume);
        if (this.#reauthWaiters.length === 0) {
          this.reauthWaiting.set(false);
          this.#deps.notices.clear(NOTICE_REAUTH);
        }
        resolve(false);
      };
      this.#reauthWaiters.push(resume);
      signal.addEventListener('abort', cancel, { once: true });
    });
  }

  /** 1 回の呼び出し。reauthResumable なら認証を待って同じ引数で送り直す。 */
  async #call<T>(call: () => Promise<Result<T>>, signal: AbortSignal): Promise<Result<T>> {
    for (;;) {
      if (signal.aborted) return err('aborted');
      const result = await settle(call);
      if (result.ok || result.error.kind !== 'reauthResumable') return result;
      if (!(await this.#waitReauth(signal))) return err('aborted');
    }
  }

  // ---- 読み ----

  async stat(ref: FileRefDto): Promise<Result<{ readonly size: number; readonly version: string }>> {
    return settle(() => this.#deps.bridge.fileStat(ref));
  }

  /** ファイルを塊で読む。全部の file-read に file-stat の版を添え、途中で版が変われば conflict で失敗する(継ぎ合わせない)。 */
  async readFile(ref: FileRefDto, options: { readonly signal?: AbortSignal; readonly onProgress?: (done: number, total: number) => void } = {}): Promise<Result<FileContent>> {
    const signal = options.signal ?? new AbortController().signal;
    const stat = await this.stat(ref);
    if (!stat.ok) return stat;
    const { size, version } = stat.value;
    const bytes = new Uint8Array(size);
    for (let offset = 0; offset < size; offset += MODEL3D_LIMITS.chunkBytes) {
      if (signal.aborted) return err('aborted');
      const length = Math.min(MODEL3D_LIMITS.chunkBytes, size - offset);
      const chunk = await this.#call(() => this.#deps.bridge.fileRead(ref, offset, length, version), signal);
      if (!chunk.ok) return chunk;
      if (chunk.value.length !== length) return err('corrupt');
      bytes.set(chunk.value, offset);
      options.onProgress?.(offset + length, size);
    }
    return ok({ bytes, version });
  }

  // ---- 書き ----

  /** 手へ塊を順に送って終える。失敗では手を捨てる(reauthResumable は手を保って待つ)。 */
  async #writeAll(writeId: string, bytes: Uint8Array, signal: AbortSignal, onProgress: (done: number) => void): Promise<Result<string | null>> {
    for (let offset = 0; offset < bytes.length; offset += MODEL3D_LIMITS.chunkBytes) {
      const chunk = bytes.subarray(offset, Math.min(bytes.length, offset + MODEL3D_LIMITS.chunkBytes));
      const sent = await this.#call(() => this.#deps.bridge.writeChunk(writeId, offset, chunk), signal);
      if (!sent.ok) {
        void settle(() => this.#deps.bridge.writeAbort(writeId));
        return sent;
      }
      onProgress(offset + chunk.length);
    }
    const finished = await this.#call(() => this.#deps.bridge.writeFinish(writeId), signal);
    if (!finished.ok) void settle(() => this.#deps.bridge.writeAbort(writeId));
    return finished;
  }

  /** 変換結果を条件付きで直接書く(機能設計 §13.23。準備を通さない)。 */
  async writeConverted(ref: FileRefDto, bytes: Uint8Array, condition: WriteConditionDto): Promise<Result<string | null>> {
    const signal = new AbortController().signal;
    const begun = await settle(() => this.#deps.bridge.convertedBegin(ref, bytes.length, condition));
    if (!begun.ok) return begun;
    return this.#writeAll(begun.value, bytes, signal, () => undefined);
  }

  // ---- 操作の実行(詳細設計 §14.9.1) ----

  /** 操作 ID を作って排他を取り、準備の段を順に送り、公開を 1 回呼ぶ。どの終わり方でも排他を解いて札を消してから知らせる。 */
  async run<T extends { readonly id: string; readonly version: string }>(kind: Model3dOperationKind, steps: RunSteps<T>, options: RunOptions = {}): Promise<Result<RunDone<T>>> {
    const lease = options.lease ?? this.#deps.busy.acquire(kind, STAGE_OF[kind]);
    if (lease === null) return err('busy');
    const opId = this.#newId();
    let result: Result<RunDone<T>>;
    try {
      result = await this.#execute(opId, steps, lease);
    } finally {
      if (options.lease === undefined) lease.release();
    }
    if (options.notify !== undefined) {
      if (result.ok) this.#deps.notices.clear(options.notify);
      else this.#deps.notices.reportStorage(options.notify, result.error, options.retry);
    }
    return result;
  }

  async #execute<T extends { readonly id: string; readonly version: string }>(opId: string, steps: RunSteps<T>, lease: BusyLease): Promise<Result<RunDone<T>>> {
    const signal = lease.signal;
    const fileTotal = steps.prepare.reduce((n, s) => n + (s.type === 'file' ? s.bytes.length : 0), 0);
    let fileDone = 0;
    for (const step of steps.prepare) {
      let prepared: Result<unknown>;
      if (step.type === 'file') {
        lease.stage('prepare');
        const base = fileDone;
        prepared = await this.#prepareFile(opId, step, signal, (done) => lease.progress(base + done, fileTotal));
        fileDone += step.bytes.length;
      } else {
        lease.stage('copy');
        prepared = await this.#prepareCopy(opId, step, signal, (done, total) => lease.progress(done, total));
      }
      if (!prepared.ok) {
        await this.#abortOp(opId);
        return prepared;
      }
    }
    return this.#publish(opId, steps, signal);
  }

  async #prepareFile(opId: string, step: Extract<PrepareStep, { type: 'file' }>, signal: AbortSignal, onProgress: (done: number) => void): Promise<Result<string | null>> {
    const begun = await this.#call(() => this.#deps.bridge.prepareBegin(opId, step.area, step.role, step.name, step.bytes.length), signal);
    if (!begun.ok) return begun;
    return this.#writeAll(begun.value, step.bytes, signal, onProgress);
  }

  async #prepareCopy(opId: string, step: Extract<PrepareStep, { type: 'copy' }>, signal: AbortSignal, onProgress: (done: number, total: number) => void): Promise<Result<void>> {
    const cancel = (): void => void settle(() => this.#deps.bridge.model3dCancel(opId));
    signal.addEventListener('abort', cancel, { once: true });
    this.#progress.set(opId, (e) => onProgress(e.done, e.total));
    try {
      return await this.#call(() => this.#deps.bridge.prepareCopy(opId, step.from, step.role, step.name), signal);
    } finally {
      this.#progress.delete(opId);
      signal.removeEventListener('abort', cancel);
    }
  }

  /** 公開。outcomeUnknown は照会で確かめ、prepared なら同じ opId で送り直す。公開の失敗は op-abort を送る。 */
  async #publish<T extends { readonly id: string; readonly version: string }>(opId: string, steps: RunSteps<T>, signal: AbortSignal): Promise<Result<RunDone<T>>> {
    for (let attempt = 0; attempt < MAX_PUBLISH_ATTEMPTS; attempt++) {
      const published = await this.#call(() => steps.publish(opId), signal);
      if (published.ok) return ok({ id: published.value.id, version: published.value.version, value: published.value });
      if (published.error.kind !== 'outcomeUnknown') {
        await this.#abortOp(opId);
        return published;
      }
      const state = await this.#query(opId, signal);
      if (state === 'aborted') return err('aborted');
      // 照会もできなければ結果が不明で終え、準備は回収に任せる。
      if (state === null) return err('outcomeUnknown');
      if (state.state === 'done') return ok({ id: state.id, version: state.version, value: null });
      if (state.state === 'none') return err('outcomeUnknown');
    }
    return err('outcomeUnknown');
  }

  /** 照会を 2 回まで。どちらも失敗なら null。 */
  async #query(opId: string, signal: AbortSignal): Promise<OperationStateDto | null | 'aborted'> {
    for (const delay of QUERY_DELAYS_MS) {
      if (!(await sleep(delay, signal))) return 'aborted';
      const state = await settle(() => this.#deps.bridge.opQuery(opId));
      if (state.ok) return state.value;
    }
    return null;
  }

  /** 準備を取りやめる。失敗は捨てる(回収が消す)。 */
  async #abortOp(opId: string): Promise<void> {
    await settle(() => this.#deps.bridge.opAbort(opId));
  }
}

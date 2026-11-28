// プレートのデータベースの worker thread への要求の窓口 PlateStore(詳細設計 §16.8.6・§16.8.1)。
// 最初の要求で worker(dist/main/plate-db-worker.mjs)を 1 本作り、要求ごとの ID と待ちを持つ。worker は受けた順に 1 つずつ処理する。
// worker の例外・error・exit は待っている要求を全部 storage の dbWrite にし、次の要求で作り直して開いたサイトの接続を開き直す。
// インスタンスの削除は接続を閉じてからフォルダごと消す(先に削除の印を置き、消せなかったフォルダは次の起動の sweepRemoved で消す)。
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlateDeleteTarget, PlateImageKind, PlateQueried, PlateStorageReason, RecordDetail } from '../../shared/plate-api.ts';
import { err, ok, type ErrorKind, type Result } from '../../shared/result.ts';
import type { CommitInput, CommitValue, DbExportArgs, DbOp, DbQueryArgs, DbReply, DbRequest, DbStats, DbUpdateArgs } from './plate-db-core.ts';
import type { PlateCsvRow } from './plate-csv.ts';
import { dbRoot, instanceDbDir, instanceIdOfMark, removedMarkPath, storageErr } from './plate-paths.ts';

/** アプリの終了で close の応答を待つ上限(§16.8.6)。 */
export const DB_CLOSE_WAIT_MS = 2_000;

/** worker thread の口(node:worker_threads の Worker のうち使うもの)。 */
export interface DbWorkerPort {
  postMessage(message: DbRequest, transfer?: readonly ArrayBuffer[]): void;
  on(event: 'message' | 'error' | 'exit', listener: (value: unknown) => void): unknown;
  terminate(): Promise<number>;
}

/** 削除と起動の片付けに使うファイルの口(試験で失敗を差し込む)。 */
export interface StoreFileSystem {
  readonly mkdir: (path: string) => Promise<unknown>;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly rm: (path: string) => Promise<void>;
  readonly readdir: (path: string) => Promise<string[]>;
}

const nodeFs: StoreFileSystem = {
  mkdir: (path) => mkdir(path, { recursive: true }),
  writeFile: (path, data) => writeFile(path, data),
  rm: (path) => rm(path, { recursive: true, force: true }),
  readdir: (path) => readdir(path),
};

export interface PlateStoreDeps {
  readonly userData: string;
  /** 最初の要求で 1 本作る(dist/main/plate-db-worker.mjs)。 */
  readonly createWorker: () => DbWorkerPort;
  readonly fs?: StoreFileSystem;
  readonly closeWaitMs?: number;
}

/** 開いたサイト(インスタンスの ID・URL とサイト ID)。 */
export interface PlateSiteRef {
  readonly instanceId: string;
  readonly instanceUrl: string;
  readonly siteId: number;
}

interface Wait {
  readonly resolve: (r: Result<unknown>) => void;
  readonly onChunk?: (rows: readonly PlateCsvRow[]) => void;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** worker の応答を Result に写す。 */
function resultOf(reply: Exclude<DbReply, { readonly chunk: unknown }>): Result<unknown> {
  if (reply.ok) return ok(reply.value);
  return reply.kind === 'storage' ? storageErr(reply.reason ?? 'dbWrite') : err(reply.kind as ErrorKind);
}

export class PlateStore {
  readonly #deps: PlateStoreDeps;
  readonly #fs: StoreFileSystem;
  #worker: DbWorkerPort | null = null;
  #nextId = 1;
  readonly #waits = new Map<number, Wait>();
  #site: PlateSiteRef | null = null;

  constructor(deps: PlateStoreDeps) {
    this.#deps = deps;
    this.#fs = deps.fs ?? nodeFs;
  }

  // ---- worker ----

  #ensureWorker(): DbWorkerPort | null {
    if (this.#worker !== null) return this.#worker;
    let w: DbWorkerPort;
    try {
      w = this.#deps.createWorker();
    } catch {
      return null;
    }
    this.#worker = w;
    w.on('message', (m) => {
      if (this.#worker !== w || !isRecord(m) || typeof m['id'] !== 'number') return;
      const reply = m as unknown as DbReply;
      const wait = this.#waits.get(reply.id);
      if (wait === undefined) return;
      if ('chunk' in reply) {
        wait.onChunk?.(reply.chunk);
        return;
      }
      this.#waits.delete(reply.id);
      wait.resolve(resultOf(reply));
    });
    const dead = (): void => {
      if (this.#worker !== w) return;
      this.#worker = null;
      const waits = [...this.#waits.values()];
      this.#waits.clear();
      for (const wait of waits) wait.resolve(storageErr('dbWrite'));
      void w.terminate().catch(() => undefined);
    };
    w.on('error', dead);
    w.on('exit', dead);
    // 作り直した worker は、開いていたサイトの接続を開き直してから次の要求を受ける(受けた順に処理されるので先に送れば足りる)。
    if (this.#site !== null) this.#post(w, 'open', this.#openArgs(this.#site), { resolve: () => undefined });
    return w;
  }

  #openArgs(site: PlateSiteRef): unknown {
    return { userData: this.#deps.userData, instanceId: site.instanceId, instanceUrl: site.instanceUrl, siteId: site.siteId };
  }

  #post(w: DbWorkerPort, op: DbOp, args: unknown, wait: Wait): void {
    const id = this.#nextId++;
    this.#waits.set(id, wait);
    try {
      w.postMessage({ id, op, args });
    } catch {
      this.#waits.delete(id);
      wait.resolve(storageErr('dbWrite'));
    }
  }

  #call<T>(op: DbOp, args?: unknown, onChunk?: (rows: readonly PlateCsvRow[]) => void): Promise<Result<T>> {
    const w = this.#ensureWorker();
    if (w === null) return Promise.resolve(storageErr('dbWrite'));
    return new Promise((resolve) => this.#post(w, op, args, { resolve: resolve as (r: Result<unknown>) => void, ...(onChunk === undefined ? {} : { onChunk }) }));
  }

  // ---- サイトの開閉 ----

  /** サイトを開いた(siteOpen の成功)。ファイルが無ければ作らない。 */
  openSite(site: PlateSiteRef): Promise<Result<{ readonly exists: boolean }>> {
    this.#site = site;
    return this.#call('open', this.#openArgs(site));
  }

  /** site:close・別のサイトの site:open の前。接続を閉じる。 */
  async closeSite(): Promise<Result<void>> {
    this.#site = null;
    if (this.#worker === null) return ok(undefined);
    const r = await this.#call<null>('close');
    return r.ok ? ok(undefined) : r;
  }

  // ---- 操作 ----

  query(args: DbQueryArgs): Promise<Result<PlateQueried>> {
    return this.#call('query', args);
  }

  get(id: string): Promise<Result<RecordDetail>> {
    return this.#call('get', { id });
  }

  image(readingId: string, kind: PlateImageKind): Promise<Result<Uint8Array>> {
    return this.#call('image', { readingId, kind });
  }

  commit(input: CommitInput): Promise<Result<CommitValue>> {
    return this.#call('commit', input);
  }

  update(args: DbUpdateArgs): Promise<Result<RecordDetail>> {
    return this.#call('update', args);
  }

  delete(target: PlateDeleteTarget): Promise<Result<{ readonly deleted: number }>> {
    return this.#call('delete', target);
  }

  /** CSV の行を 1,000 行ずつ onChunk へ渡し、最後に行の数を返す。 */
  exportRows(args: DbExportArgs, onChunk: (rows: readonly PlateCsvRow[]) => void): Promise<Result<{ readonly rows: number }>> {
    return this.#call('exportRows', args, onChunk);
  }

  /** 開いたデータベースの数(開いていない・ファイルが無ければ null)。 */
  stats(): Promise<Result<DbStats | null>> {
    return this.#call('stats');
  }

  /** 試験の口: 次の書き込みのトランザクションを失敗させる(§16.13)。 */
  async failNextDbWrite(reason: Extract<PlateStorageReason, 'dbWrite' | 'dbFull'>): Promise<Result<void>> {
    const r = await this.#call<null>('failNextDbWrite', { reason });
    return r.ok ? ok(undefined) : r;
  }

  // ---- インスタンスの削除と起動の片付け(§16.8.1) ----

  /** そのインスタンスの接続を閉じてからフォルダごと消す。消せなければ印を残して次の起動で消す(戻りは ok)。 */
  async removeInstance(instanceId: string): Promise<Result<void>> {
    const dir = instanceDbDir(this.#deps.userData, instanceId);
    const mark = removedMarkPath(this.#deps.userData, instanceId);
    if (!dir.ok || !mark.ok) return err('invalidArgument');
    if (this.#site?.instanceId === instanceId) this.#site = null;
    if (this.#worker !== null) await this.#call('dropInstance', { instanceId });
    try {
      await this.#fs.mkdir(dbRoot(this.#deps.userData));
      await this.#fs.writeFile(mark.value, '');
    } catch {
      return storageErr('dbWrite');
    }
    try {
      await this.#fs.rm(dir.value);
      await this.#fs.rm(mark.value);
    } catch {
      // 印が残るので次の起動で消す。
    }
    return ok(undefined);
  }

  /** 起動の片付け: 削除の印のあるインスタンスのフォルダと印を消す。 */
  async sweepRemoved(): Promise<void> {
    const root = dbRoot(this.#deps.userData);
    const names = await this.#fs.readdir(root).catch(() => [] as string[]);
    for (const name of names) {
      const id = instanceIdOfMark(name);
      if (id === null) continue;
      try {
        await this.#fs.rm(join(root, id));
        await this.#fs.rm(join(root, name));
      } catch {
        // 次の起動でもう一度。
      }
    }
  }

  /** アプリの終了(before-quit): close を送り、最大 2 秒待って terminate する(WAL は次に開いたときに戻る)。 */
  async shutdown(): Promise<void> {
    const w = this.#worker;
    if (w === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, this.#deps.closeWaitMs ?? DB_CLOSE_WAIT_MS);
    });
    await Promise.race([this.#call('close').then(() => undefined), wait]);
    clearTimeout(timer);
    this.#worker = null;
    this.#site = null;
    for (const wait of this.#waits.values()) wait.resolve(storageErr('dbWrite'));
    this.#waits.clear();
    await w.terminate().catch(() => undefined);
  }
}

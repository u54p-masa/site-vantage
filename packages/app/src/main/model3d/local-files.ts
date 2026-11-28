// ローカルの保存先のファイルの操作(詳細設計 §14.3.1・§14.3.2)。一時ファイルからの置き換え、ファイルの版、置き場ごとの消去、同じパスへの操作の直列化。
import { createHash, randomUUID } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import type { LocalPaths } from './local-paths.ts';
import type { Version } from './storage-provider.ts';

/** 使う fs の関数(試験で差し替える。実物の型から取る)。 */
export type LocalFs = Pick<typeof fsp, 'open' | 'rename' | 'rm' | 'mkdir' | 'readdir' | 'readFile' | 'stat' | 'lstat' | 'realpath' | 'unlink' | 'utimes'>;

export const realFs: LocalFs = fsp;

export const isErrno = (e: unknown, ...codes: readonly string[]): boolean =>
  typeof e === 'object' && e !== null && codes.includes(String((e as { code?: unknown }).code));

/** バイト列の SHA-256(16 進 64 桁)。記録・目録の版。 */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** ファイルの版: stat の大きさと mtimeNs の組。 */
export function fileVersionOf(st: Pick<BigIntStats, 'size' | 'mtimeNs'>): Version {
  return `${st.size}:${st.mtimeNs}` as Version;
}

/** ファイルの大きさと版。無い・ファイルでなければ null。 */
export async function statFileVersion(fs: Pick<LocalFs, 'stat'>, path: string): Promise<{ readonly size: number; readonly version: Version } | null> {
  try {
    const st = await fs.stat(path, { bigint: true });
    if (!st.isFile()) return null;
    return { size: Number(st.size), version: fileVersionOf(st) };
  } catch (e) {
    if (isErrno(e, 'ENOENT', 'ENOTDIR')) return null;
    throw e;
  }
}

/** ファイルを読む。無ければ null。 */
export async function readIfExists(fs: Pick<LocalFs, 'readFile'>, path: string): Promise<Uint8Array | null> {
  try {
    return await fs.readFile(path);
  } catch (e) {
    if (isErrno(e, 'ENOENT', 'ENOTDIR')) return null;
    throw e;
  }
}

export class LocalFiles {
  readonly #paths: LocalPaths;
  readonly #fs: LocalFs;
  /** 直列化の表: 検証済みの相対パス → 並びの末尾。終わった鍵は消す。 */
  readonly #queues = new Map<string, Promise<unknown>>();

  constructor(paths: LocalPaths, fs: LocalFs) {
    this.#paths = paths;
    this.#fs = fs;
  }

  get fs(): LocalFs {
    return this.#fs;
  }

  /** 直列化の表の大きさ(試験が終わった鍵の消去を見る)。 */
  get queueSize(): number {
    return this.#queues.size;
  }

  /** .tmp/ の一意の名前。 */
  tmpPath(prefix = ''): string {
    return join(this.#paths.tmpDir, `${prefix}${randomUUID()}`);
  }

  /**
   * 同じ鍵(根からの相対パス)への操作を 1 本ずつ並べる。違う鍵は並ばない。
   * 前の操作の失敗は次へ伝えない。
   */
  serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.#queues.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    this.#queues.set(key, tail);
    void tail.then(() => {
      if (this.#queues.get(key) === tail) this.#queues.delete(key);
    });
    return run;
  }

  /** .tmp/ の UUID の名前に書いて fsync して閉じ、目的のパスへ rename する(§14.3.1)。 */
  async writeAtomic(target: string, data: Uint8Array, beforeRename?: () => Promise<void>): Promise<void> {
    const tmp = this.tmpPath();
    try {
      await this.writeSynced(tmp, data);
      if (beforeRename) await beforeRename();
      await this.#fs.mkdir(join(target, '..'), { recursive: true });
      await this.#fs.rename(tmp, target);
    } catch (error) {
      await this.#fs.rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** 新しいファイルに全部書いて fsync して閉じる。 */
  async writeSynced(path: string, data: Uint8Array): Promise<void> {
    const handle = await this.#fs.open(path, 'wx', 0o600);
    try {
      let offset = 0;
      while (offset < data.length) {
        const { bytesWritten } = await handle.write(data, offset, data.length - offset, offset);
        offset += bytesWritten;
      }
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  /**
   * 置き場ごとの消去。フォルダを .tmp/trash-<UUID> へ rename してから再帰で消す。rename に失敗したら元の場所で消す。
   * 戻りは「ファイルが残った」か。無いフォルダは残りなし。
   */
  async removeTree(dir: string): Promise<boolean> {
    let target = dir;
    const trash = this.tmpPath('trash-');
    try {
      await this.#fs.rename(dir, trash);
      target = trash;
    } catch (e) {
      if (isErrno(e, 'ENOENT')) return false;
    }
    try {
      await this.#fs.rm(target, { recursive: true, force: true });
      return false;
    } catch {
      return true;
    }
  }

  /** ファイルを 1 つ消す。無ければ何もしない。消せなければ偽。 */
  async removeFile(path: string): Promise<boolean> {
    try {
      await this.#fs.rm(path, { force: true });
      return true;
    } catch {
      return false;
    }
  }
}

// 点群の一時作業領域(詳細設計 §2.10)。最初に要るときに OS の一時フォルダへ bundle-editor-app-<pid>-<乱数> を作り、使い回す。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WORK_DIR_PREFIX } from '@bundle-editor/core';
import { APP_ERROR_CODES } from '../shared/protocol.ts';
import { AppError } from './errors.ts';

export function workDirPrefix(pid: number): string {
  return `${WORK_DIR_PREFIX}app-${pid}-`;
}

export interface WorkDirOptions {
  readonly root?: string;
  readonly pid?: number;
  /** 作ったときに知らせる(メインへ在りかを伝える)。 */
  readonly onCreated?: (path: string) => void;
}

export class WorkDir {
  readonly #root: string;
  readonly #pid: number;
  readonly #onCreated: ((path: string) => void) | undefined;
  #path: Promise<string> | null = null;

  constructor(options: WorkDirOptions = {}) {
    this.#root = options.root ?? tmpdir();
    this.#pid = options.pid ?? process.pid;
    this.#onCreated = options.onCreated;
  }

  /** 作業領域のパス。作れなければ WORK_DIR_UNAVAILABLE(次の呼び出しでやり直す)。 */
  get(): Promise<string> {
    if (this.#path === null) {
      const p = fsp.mkdtemp(join(this.#root, workDirPrefix(this.#pid))).then(
        (path) => {
          this.#onCreated?.(path);
          return path;
        },
        (cause: unknown) => {
          this.#path = null;
          throw new AppError(APP_ERROR_CODES.WORK_DIR_UNAVAILABLE, {}, { cause });
        },
      );
      this.#path = p;
    }
    return this.#path;
  }

  /** 作っていれば消す。 */
  async dispose(): Promise<void> {
    const p = this.#path;
    this.#path = null;
    if (p === null) return;
    const path = await p.catch(() => null);
    if (path !== null) await fsp.rm(path, { recursive: true, force: true });
  }
}

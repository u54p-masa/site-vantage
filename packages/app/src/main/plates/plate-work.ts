// 作業の置き場 userData/plates/work/<実行 ID>/ の切り出しの JPEG の書き・読み・消し・起動の片付け(詳細設計 §16.1.1・§16.5.4、機能設計 §15.8.3)。
// 置き場は実行の ID ごとで、保存・取り消し・捨てるの後に消し、消せなかった分は次の起動で消す。ファイル名は <切り出しの ID>-crop.jpg・-context.jpg。
// 戻りは Result。ID の形が違えば invalidArgument、ファイルの失敗は storage の workFile で、パスを返さない。
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlateImageKind } from '../../shared/plate-api.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { runWorkDir, storageErr, workRoot } from './plate-paths.ts';

/** 切り出しの ID(plate-service.ts が実行の中で振る)。パスの 1 つの名前に使えるものだけ。 */
const CROP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export const isCropId = (v: unknown): v is string => typeof v === 'string' && CROP_ID_RE.test(v);

/** 使うファイルの口(試験で失敗を差し込む)。 */
export interface WorkFileSystem {
  readonly mkdir: (path: string) => Promise<unknown>;
  readonly writeFile: (path: string, data: Uint8Array) => Promise<void>;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly rm: (path: string) => Promise<void>;
  readonly readdir: (path: string) => Promise<string[]>;
  readonly size: (path: string) => Promise<number>;
}

const nodeFs: WorkFileSystem = {
  mkdir: (path) => mkdir(path, { recursive: true }),
  writeFile: (path, data) => writeFile(path, data),
  readFile: async (path) => new Uint8Array(await readFile(path)),
  rm: (path) => rm(path, { recursive: true, force: true }),
  readdir: (path) => readdir(path),
  size: async (path) => (await stat(path)).size,
};

const fileName = (cropId: string, kind: PlateImageKind): string => `${cropId}-${kind}.jpg`;

/** 作業の置き場の数(試験の読み取りの口 plates() の項目)。 */
export interface WorkStats {
  readonly files: number;
  readonly bytes: number;
}

export class PlateWork {
  readonly #userData: string;
  readonly #fs: WorkFileSystem;

  constructor(userData: string, fs: WorkFileSystem = nodeFs) {
    this.#userData = userData;
    this.#fs = fs;
  }

  #path(runId: string, cropId: string, kind: PlateImageKind): Result<{ readonly dir: string; readonly file: string }> {
    const dir = runWorkDir(this.#userData, runId);
    if (!dir.ok) return dir;
    return isCropId(cropId) ? ok({ dir: dir.value, file: join(dir.value, fileName(cropId, kind)) }) : err('invalidArgument');
  }

  /** 切り出しの画像を置く(フォルダが無ければ作る)。 */
  async write(runId: string, cropId: string, kind: PlateImageKind, jpeg: Uint8Array): Promise<Result<void>> {
    const path = this.#path(runId, cropId, kind);
    if (!path.ok) return path;
    try {
      await this.#fs.mkdir(path.value.dir);
      await this.#fs.writeFile(path.value.file, jpeg);
      return ok(undefined);
    } catch {
      return storageErr('workFile');
    }
  }

  /** 切り出しの画像を読む。無ければ notFound。 */
  async read(runId: string, cropId: string, kind: PlateImageKind): Promise<Result<Uint8Array>> {
    const path = this.#path(runId, cropId, kind);
    if (!path.ok) return path;
    try {
      return ok(await this.#fs.readFile(path.value.file));
    } catch (e) {
      return (e as { code?: unknown }).code === 'ENOENT' ? err('notFound') : storageErr('workFile');
    }
  }

  /** 実行の置き場を消す(保存・取り消し・捨てる)。 */
  async remove(runId: string): Promise<Result<void>> {
    const dir = runWorkDir(this.#userData, runId);
    if (!dir.ok) return dir;
    try {
      await this.#fs.rm(dir.value);
      return ok(undefined);
    } catch {
      return storageErr('workFile');
    }
  }

  /** 起動の片付け: work の下を全部消す(前の起動で消せなかった分)。消せなかったものは次の起動に回す。 */
  async sweep(): Promise<void> {
    const root = workRoot(this.#userData);
    let names: string[];
    try {
      names = await this.#fs.readdir(root);
    } catch {
      return;
    }
    for (const name of names) await this.#fs.rm(join(root, name)).catch(() => undefined);
  }

  /** 置き場のファイルの数と合計の大きさ。 */
  async stats(): Promise<WorkStats> {
    const root = workRoot(this.#userData);
    let files = 0;
    let bytes = 0;
    const runs = await this.#fs.readdir(root).catch(() => [] as string[]);
    for (const run of runs) {
      const names = await this.#fs.readdir(join(root, run)).catch(() => [] as string[]);
      for (const name of names) {
        const size = await this.#fs.size(join(root, run, name)).catch(() => null);
        if (size === null) continue;
        files++;
        bytes += size;
      }
    }
    return { files, bytes };
  }
}

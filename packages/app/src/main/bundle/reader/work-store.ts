// bundle の作業フォルダ(詳細設計 §72.4)。<root>/<workKey>/ に bundle ごとの解凍した点群を置き、閉じても消さずに使い回す。
// フォルダの中の名前は workFileName だけで決める(zip のエントリの名前を使わない。§72.8)。
import { createHash } from 'node:crypto';
import { type Dirent, promises as fsp } from 'node:fs';
import { join } from 'node:path';

/** 作業フォルダの全体の上限(§72.4)。開いている bundle のフォルダは越えていても消さない。 */
export const BUNDLE_WORK_LIMIT_BYTES = 20 * 1024 ** 3;
/** 解凍のほかに残しておく空き(§72.4)。 */
export const WORK_FREE_MARGIN_BYTES = 512 * 1024 ** 2;

/** 同じ bundle とみなす鍵(パス・大きさ・更新時刻)。 */
export interface BundleIdentity {
  readonly path: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/** フォルダ名: sha256(`${path}\n${size}\n${mtimeMs}`) の 16 進の先頭 32 字。 */
export function workKey(id: BundleIdentity): string {
  return createHash('sha256').update(`${id.path}\n${id.size}\n${id.mtimeMs}`).digest('hex').slice(0, 32);
}

/** 解凍した点群のファイル名(データセットの位置とファイルの種類だけで決める)。 */
export const workFileName = (dataset: number, file: 'hierarchy' | 'octree'): string => `d${dataset}-${file}.bin`;

/** 書きかけの接尾辞(§72.4)。 */
export const PART_SUFFIX = '.part';

/** 書きかけの名前: `<名前>.<tag>.part`。tag は読み手ごとの値(`<pid>-<乱数>`)で、読み手は自分の tag の .part だけを消す(§72.4)。 */
export const partFileName = (name: string, tag: string): string => `${name}.${tag}${PART_SUFFIX}`;
const META_FILE = 'meta.json';

export class WorkStore {
  readonly #root: string;
  readonly #now: () => number;
  readonly #freeBytes: ((dir: string) => Promise<number>) | undefined;

  constructor(root: string, deps: { readonly now?: () => number; readonly freeBytes?: (dir: string) => Promise<number> } = {}) {
    this.#root = root;
    this.#now = deps.now ?? Date.now;
    this.#freeBytes = deps.freeBytes;
  }

  /** <root>/<workKey>/ を作る(あれば使う)。meta.json の lastUsed を今にして、フォルダのパスを返す。 */
  async prepare(id: BundleIdentity): Promise<string> {
    const dir = join(this.#root, workKey(id));
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(join(dir, META_FILE), JSON.stringify({ lastUsed: this.#now(), path: id.path, size: id.size, mtimeMs: id.mtimeMs }));
    return dir;
  }

  /** その名前のファイルが在り、大きさが一致する。 */
  async has(dir: string, name: string, size: number): Promise<boolean> {
    try {
      const st = await fsp.stat(join(dir, name));
      return st.isFile() && st.size === size;
    } catch {
      return false;
    }
  }

  /** root の下の全部のフォルダの *.part を消す(前の解凍が途中で止まった残り。§72.4)。 */
  async sweepParts(): Promise<void> {
    for (const dir of await this.#dirs()) {
      for (const name of await readdirOrEmpty(dir)) {
        if (name.endsWith(PART_SUFFIX)) await fsp.rm(join(dir, name), { force: true });
      }
    }
  }

  /** 合計が上限を越えていたら、lastUsed の古いフォルダから消す。keepDir は消さない。meta.json が読めないフォルダは一番古いものとして扱う。 */
  async evict(limitBytes: number, keepDir: string): Promise<void> {
    const entries: { dir: string; size: number; lastUsed: number }[] = [];
    for (const dir of await this.#dirs()) entries.push({ dir, size: await dirSize(dir), lastUsed: await lastUsedOf(dir) });
    let total = entries.reduce((sum, e) => sum + e.size, 0);
    entries.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const e of entries) {
      if (total <= limitBytes) break;
      if (e.dir === keepDir) continue;
      await fsp.rm(e.dir, { recursive: true, force: true });
      total -= e.size;
    }
  }

  /**
   * 空きが requiredBytes に足りるまで、keepDir 以外のフォルダを lastUsed の古い順に 1 つずつ消し、そのたびに空きを確かめ直す(§72.4)。
   * 最後に確かめた空きを返す(全部消しても足りなければ、足りないままの値)。meta.json が読めないフォルダは一番古いものとして扱う。
   */
  async reclaim(requiredBytes: number, keepDir: string): Promise<number> {
    let free = await this.freeBytes();
    if (requiredBytes <= free) return free;
    const entries: { dir: string; lastUsed: number }[] = [];
    for (const dir of await this.#dirs()) if (dir !== keepDir) entries.push({ dir, lastUsed: await lastUsedOf(dir) });
    entries.sort((a, b) => a.lastUsed - b.lastUsed);
    for (const e of entries) {
      await fsp.rm(e.dir, { recursive: true, force: true });
      free = await this.freeBytes();
      if (requiredBytes <= free) break;
    }
    return free;
  }

  /** フォルダに meta.json のほか何も無ければ消す(開けなかったときに、prepare が作ったフォルダを残さない。§72.4)。 */
  async removeIfEmpty(dir: string): Promise<void> {
    const names = await readdirOrEmpty(dir);
    if (names.every((n) => n === META_FILE)) await fsp.rm(dir, { recursive: true, force: true });
  }

  /** root のある所の空き。既定は fs.statfs の bavail × bsize。 */
  async freeBytes(): Promise<number> {
    await fsp.mkdir(this.#root, { recursive: true });
    if (this.#freeBytes !== undefined) return this.#freeBytes(this.#root);
    const st = await fsp.statfs(this.#root);
    return st.bavail * st.bsize;
  }

  /** root の直下のフォルダ(root が無ければ空)。 */
  async #dirs(): Promise<string[]> {
    let entries: Dirent[];
    try {
      entries = await fsp.readdir(this.#root, { withFileTypes: true });
    } catch {
      return [];
    }
    return entries.filter((e) => e.isDirectory()).map((e) => join(this.#root, e.name));
  }
}

async function readdirOrEmpty(dir: string): Promise<string[]> {
  try {
    return await fsp.readdir(dir);
  } catch {
    return [];
  }
}

/** フォルダの直下のファイルの大きさの合計(作業フォルダは入れ子を作らない)。 */
async function dirSize(dir: string): Promise<number> {
  let total = 0;
  for (const name of await readdirOrEmpty(dir)) {
    try {
      const st = await fsp.stat(join(dir, name));
      if (st.isFile()) total += st.size;
    } catch {
      // 消えたファイルは数えない。
    }
  }
  return total;
}

async function lastUsedOf(dir: string): Promise<number> {
  try {
    const meta = JSON.parse(await fsp.readFile(join(dir, META_FILE), 'utf8')) as { lastUsed?: unknown };
    return typeof meta.lastUsed === 'number' && Number.isFinite(meta.lastUsed) ? meta.lastUsed : 0;
  } catch {
    return 0;
  }
}

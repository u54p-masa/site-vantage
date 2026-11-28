// 途中の結果の置き場 TiledStore(詳細設計 §19.2.5・§19.2.6、機能設計 §18.9.5)。`<userData>/mesh-tiled/<インスタンスの鍵>/<サイト ID>/` に
// 目録 tiles.json・タイルのファイル files/・削った面の列 deleted/・書きかけ .tmp/ を持つ。置き場はサイトごとに 1 つで、作業 ID をパスに入れない。
// 書き込みは .tmp/ に書いて fsync し rename する。捨てるときは .trash-<UUID> へ rename してから再帰で消す。起動のときに片付ける。
// 書き込みの失敗は TiledStoreError(workWrite・disk)で返す。パスは例外にも戻りにも載せない。
import { randomUUID } from 'node:crypto';
import * as fsp from 'node:fs/promises';
import { join } from 'node:path';
import { parseTiledManifest, parseTileFileName, type TiledManifest, type TiledTile } from '../../shared/mesh-tiled-api.ts';
import { isTileNameValue } from '../../shared/mesh-tiled-api.ts';
import { instanceKey } from '../model3d/local-paths.ts';
import { MESH_WORK_DIR } from '../mesh/mesh-work.ts';

export const MESH_TILED_DIR = 'mesh-tiled';
export const MANIFEST_NAME = 'tiles.json';
/** 書き込みの余裕(§19.9)。 */
export const WRITE_MARGIN_BYTES = 64 * 1024 * 1024;

const KEY_RE = /^[0-9a-f]{32}$/;
const TRASH_PREFIX = '.trash-';

/** 書いたファイルの閉じと同期。 */
export interface TiledFileHandle {
  writeFile(data: Uint8Array | string): Promise<void>;
  sync(): Promise<void>;
  close(): Promise<void>;
}

/** 使うファイルの操作だけ。試験は差し替えて ENOSPC・EACCES・ENOENT を差し込む。 */
export interface TiledStoreFs {
  mkdir(path: string, options: { readonly recursive: true }): Promise<unknown>;
  open(path: string, flags: 'w'): Promise<TiledFileHandle>;
  rename(from: string, to: string): Promise<void>;
  rm(path: string, options: { readonly recursive: true; readonly force: true }): Promise<void>;
  readdir(path: string): Promise<string[]>;
  readFile(path: string): Promise<Uint8Array>;
  stat(path: string): Promise<{ readonly size: number; isDirectory(): boolean }>;
  statfs(path: string): Promise<{ readonly bavail: number | bigint; readonly bsize: number | bigint }>;
}

export const nodeTiledFs: TiledStoreFs = {
  mkdir: (p, o) => fsp.mkdir(p, o),
  open: (p, f) => fsp.open(p, f),
  rename: (a, b) => fsp.rename(a, b),
  rm: (p, o) => fsp.rm(p, o),
  readdir: (p) => fsp.readdir(p),
  readFile: (p) => fsp.readFile(p),
  stat: (p) => fsp.stat(p),
  statfs: (p) => fsp.statfs(p),
};

export type TiledStoreFailure = 'workWrite' | 'disk' | 'invalidArgument' | 'notFound';

export class TiledStoreError extends Error {
  readonly reason: TiledStoreFailure;

  constructor(reason: TiledStoreFailure) {
    super(reason);
    this.reason = reason;
  }
}

const errnoOf = (e: unknown): unknown => (e as { code?: unknown } | null)?.code;
const writeFailure = (e: unknown): TiledStoreError => (e instanceof TiledStoreError ? e : new TiledStoreError(errnoOf(e) === 'ENOSPC' ? 'disk' : 'workWrite'));

/** 置き場の場所(インスタンスの鍵とサイト ID)。 */
export interface TiledSite {
  readonly key: string;
  readonly siteId: number;
}

export type ManifestRead = { readonly state: 'none' } | { readonly state: 'ok'; readonly manifest: TiledManifest } | { readonly state: 'corrupt' | 'newerFormat' };

export interface TiledStoreDeps {
  readonly fs?: TiledStoreFs;
  /** 置き場のドライブの空き(バイト)。既定は statfs。読めなければ null(確かめずに書く)。 */
  readonly freeBytes?: (dir: string) => Promise<number | null>;
  readonly uuid?: () => string;
}

/** インスタンスの URL から置き場の鍵(§14.3.4 の作り方)。 */
export const tiledSiteKey = (instanceUrl: string): string => instanceKey(instanceUrl);

const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const deletedName = (tile: string, gen: number): string => `${tile}-g${gen}.u32`;

export class TiledStore {
  readonly root: string;
  readonly #workRoot: string;
  readonly #fs: TiledStoreFs;
  readonly #free: (dir: string) => Promise<number | null>;
  readonly #uuid: () => string;

  constructor(userData: string, deps: TiledStoreDeps = {}) {
    this.root = join(userData, MESH_TILED_DIR);
    this.#workRoot = join(userData, MESH_WORK_DIR);
    this.#fs = deps.fs ?? nodeTiledFs;
    this.#uuid = deps.uuid ?? randomUUID;
    this.#free =
      deps.freeBytes ??
      (async (dir) => {
        try {
          const s = await this.#fs.statfs(dir);
          return Number(s.bavail) * Number(s.bsize);
        } catch {
          return null;
        }
      });
  }

  /** 置き場のパス。鍵が 32 桁の 16 進、サイト ID が 0 以上の安全な整数でなければ invalidArgument。 */
  siteDir(site: TiledSite): string {
    if (typeof site.key !== 'string' || !KEY_RE.test(site.key) || !isSiteId(site.siteId)) throw new TiledStoreError('invalidArgument');
    return join(this.root, site.key, String(site.siteId));
  }

  /** 目録から読んだファイルの名前のパス。<名前>-g<数>-(l0|l1|l2|marks) の形だけを受け、files/ の外を指せない。 */
  filePath(site: TiledSite, fileName: string): string {
    if (parseTileFileName(fileName) === null) throw new TiledStoreError('invalidArgument');
    return join(this.siteDir(site), 'files', fileName);
  }

  async exists(site: TiledSite): Promise<boolean> {
    const path = join(this.siteDir(site), MANIFEST_NAME);
    try {
      await this.#fs.stat(path);
      return true;
    } catch {
      return false;
    }
  }

  // ---- 目録 ----

  async readManifest(site: TiledSite): Promise<ManifestRead> {
    const path = join(this.siteDir(site), MANIFEST_NAME);
    let text: string;
    try {
      text = new TextDecoder().decode(await this.#fs.readFile(path));
    } catch (e) {
      return errnoOf(e) === 'ENOENT' ? { state: 'none' } : { state: 'corrupt' };
    }
    const r = parseTiledManifest(text);
    return r.ok ? { state: 'ok', manifest: r.manifest } : { state: r.reason };
  }

  /** 目録を .tmp/ に書いて fsync し rename する。途中で失敗しても前の目録が残る。 */
  async writeManifest(site: TiledSite, manifest: TiledManifest): Promise<void> {
    const dir = this.siteDir(site);
    await this.#atomicWrite(dir, join(dir, MANIFEST_NAME), new TextEncoder().encode(`${JSON.stringify(manifest)}\n`));
  }

  // ---- タイルのファイル ----

  /** タイルのファイルを書く。空きが書くファイル + 64 MiB に満たなければ disk。 */
  async writeTileFile(site: TiledSite, fileName: string, bytes: Uint8Array): Promise<void> {
    const path = this.filePath(site, fileName);
    await this.#atomicWrite(this.siteDir(site), path, bytes);
  }

  async readTileFile(site: TiledSite, fileName: string): Promise<Uint8Array> {
    const path = this.filePath(site, fileName);
    try {
      return new Uint8Array(await this.#fs.readFile(path));
    } catch {
      throw new TiledStoreError('notFound');
    }
  }

  /** ファイルを消す。消せなかった・無いものは投げない(残りは捨てるときに消える)。 */
  async removeTileFiles(site: TiledSite, fileNames: readonly string[]): Promise<void> {
    for (const name of fileNames) await this.#fs.rm(this.filePath(site, name), { recursive: true, force: true }).catch(() => undefined);
  }

  /** タイルの項目が指すファイルの名前(段と印)。 */
  static filesOf(tile: Pick<TiledTile, 'levels' | 'marks'>): string[] {
    return [...(tile.levels ?? []).map((l) => l.file), ...(tile.marks === undefined ? [] : [tile.marks.file])];
  }

  /**
   * 世代を進める(§19.2.6): 新しい世代のファイルを書き終えてから目録を書き、その後に前の世代の work のファイルを消す。
   * previous の src が base(保存した結果のもの)なら前の世代のファイルに触れない。前の世代の消去の失敗は投げない。
   */
  async advanceGeneration(site: TiledSite, files: readonly { readonly name: string; readonly bytes: Uint8Array }[], manifest: TiledManifest, previous: Pick<TiledTile, 'levels' | 'marks' | 'src'> | null): Promise<void> {
    for (const f of files) await this.writeTileFile(site, f.name, f.bytes);
    await this.writeManifest(site, manifest);
    if (previous !== null && previous.src !== 'base') {
      const keep = new Set(files.map((f) => f.name));
      await this.removeTileFiles(site, TiledStore.filesOf(previous).filter((n) => !keep.has(n)));
    }
  }

  // ---- 削った面の列 ----

  /** 昇順の u32 little-endian で書く。空なら置かない(あれば消す)。 */
  async writeDeleted(site: TiledSite, tile: string, gen: number, faces: readonly number[]): Promise<void> {
    const path = this.#deletedPath(site, tile, gen);
    if (faces.length === 0) {
      await this.#fs.rm(path, { recursive: true, force: true }).catch((e: unknown) => {
        throw writeFailure(e);
      });
      return;
    }
    const bytes = new Uint8Array(faces.length * 4);
    const view = new DataView(bytes.buffer);
    faces.forEach((f, i) => view.setUint32(i * 4, f, true));
    await this.#atomicWrite(this.siteDir(site), path, bytes);
  }

  /** 削った面の列。無ければ空。 */
  async readDeleted(site: TiledSite, tile: string, gen: number): Promise<number[]> {
    const path = this.#deletedPath(site, tile, gen);
    let bytes: Uint8Array;
    try {
      bytes = await this.#fs.readFile(path);
    } catch {
      return [];
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength - (bytes.byteLength % 4));
    const out: number[] = [];
    for (let i = 0; i + 4 <= view.byteLength; i += 4) out.push(view.getUint32(i, true));
    return out;
  }

  #deletedPath(site: TiledSite, tile: string, gen: number): string {
    if (!isTileNameValue(tile) || !Number.isSafeInteger(gen) || gen < 1) throw new TiledStoreError('invalidArgument');
    return join(this.siteDir(site), 'deleted', deletedName(tile, gen));
  }

  // ---- 消去・片付け・大きさ ----

  /** 置き場を捨てる: .trash-<UUID> へ rename してから再帰で消す。無ければ何もしない。消去の途中の失敗は起動のときの片付けに任せる。 */
  async discard(site: TiledSite): Promise<void> {
    const dir = this.siteDir(site);
    const trash = join(this.root, `${TRASH_PREFIX}${this.#uuid()}`);
    try {
      await this.#fs.mkdir(this.root, { recursive: true });
      await this.#fs.rename(dir, trash);
    } catch (e) {
      if (errnoOf(e) === 'ENOENT') return;
      throw writeFailure(e);
    }
    await this.#fs.rm(trash, { recursive: true, force: true }).catch(() => undefined);
  }

  /**
   * 起動のときの片付け: .trash-* と mesh-work/ を消し、work.state が running の目録を paused に書き換え、base があり dirty が偽の置き場を消し、
   * 各置き場の .tmp/ を空にする。読めない目録の置き場は残す。どの失敗も投げない(起動を止めない)。
   */
  async cleanup(): Promise<void> {
    await this.#fs.rm(this.#workRoot, { recursive: true, force: true }).catch(() => undefined);
    const top = await this.#fs.readdir(this.root).catch(() => [] as string[]);
    for (const name of top) {
      if (name.startsWith(TRASH_PREFIX)) {
        await this.#fs.rm(join(this.root, name), { recursive: true, force: true }).catch(() => undefined);
        continue;
      }
      if (!KEY_RE.test(name)) continue;
      const sites = await this.#fs.readdir(join(this.root, name)).catch(() => [] as string[]);
      for (const s of sites) {
        if (!/^(0|[1-9][0-9]{0,15})$/.test(s) || !isSiteId(Number(s))) continue;
        await this.#cleanupSite({ key: name, siteId: Number(s) }).catch(() => undefined);
      }
    }
  }

  async #cleanupSite(site: TiledSite): Promise<void> {
    const dir = this.siteDir(site);
    await this.#fs.rm(join(dir, '.tmp'), { recursive: true, force: true }).catch(() => undefined);
    const r = await this.readManifest(site);
    if (r.state !== 'ok') return;
    const work = r.manifest.work;
    if (work === undefined) return;
    if (work.base !== undefined && !work.dirty) {
      await this.discard(site);
      return;
    }
    if (work.state === 'running') await this.writeManifest(site, { ...r.manifest, work: { ...work, state: 'paused' } });
  }

  /** 置き場の大きさの合計(目録・タイルのファイル・削った面の列)。無ければ 0。 */
  async totalBytes(site: TiledSite): Promise<number> {
    const dir = this.siteDir(site);
    let total = 0;
    const size = async (p: string): Promise<number> => {
      try {
        return (await this.#fs.stat(p)).size;
      } catch {
        return 0;
      }
    };
    total += await size(join(dir, MANIFEST_NAME));
    for (const sub of ['files', 'deleted']) {
      const names = await this.#fs.readdir(join(dir, sub)).catch(() => [] as string[]);
      for (const n of names) total += await size(join(dir, sub, n));
    }
    return total;
  }

  // ---- 内部 ----

  /** .tmp/ に書いて fsync し rename する。書く前に空きを見る。 */
  async #atomicWrite(siteDir: string, path: string, bytes: Uint8Array): Promise<void> {
    const tmpDir = join(siteDir, '.tmp');
    const tmp = join(tmpDir, this.#uuid());
    try {
      await this.#fs.mkdir(tmpDir, { recursive: true });
      const free = await this.#free(siteDir);
      if (free !== null && free < bytes.byteLength + WRITE_MARGIN_BYTES) throw new TiledStoreError('disk');
      await this.#fs.mkdir(join(path, '..'), { recursive: true });
      const fh = await this.#fs.open(tmp, 'w');
      try {
        await fh.writeFile(bytes);
        await fh.sync();
      } finally {
        await fh.close().catch(() => undefined);
      }
      await this.#fs.rename(tmp, path);
    } catch (e) {
      await this.#fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      throw writeFailure(e);
    }
  }
}

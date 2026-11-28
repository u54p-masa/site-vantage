// タイル化したモデルの保存・開き直し・登録の準備(詳細設計 §19.4.7・§19.3.4)。記録とファイルの写し方を決め、保存先の口(StorageProvider)と
// 途中の結果の置き場の口(TiledWorkFiles)だけに依る。保存先の結果の置き場の記録は format sv-mesh-tiled の目録(work・src・deleted を除く)で、
// files はタイルの段と印のファイルの名前の列。src が work のファイルは準備へ書き、base のファイルは上書きなら参照し続け、別の記録へは準備へ写す。
// ライブラリへは .svtiles の目録(marks・pointed・タイルの stats を除く)と印を除く全 GLB を 1 つのアイテムの準備へ写す。
import { randomUUID } from 'node:crypto';
import { type MeshTiledTileGlb, MESH_TILED_FORMAT, SVTILES_EXTENSION, type TiledManifest, type TiledTile, parseTiledManifest } from '../../shared/mesh-tiled-api.ts';
import { normalizeFileName } from '../../shared/model3d-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { decodeMarks } from '../mesh/mesh-repository.ts';
import { InvalidArgumentError, StorageError, type FileRef, type FileRole, type OperationId, type PlacementScope, type RecordId, type StorageProvider, type Version } from '../model3d/storage-provider.ts';
import { type TiledLodPort, type TiledRebuildFiles, type TileFileReader, rebuildEdited } from './tiled-rebuild.ts';

/** 使う保存先の口。 */
export type TiledStorage = Pick<StorageProvider, 'status' | 'isRecordId' | 'listResults' | 'getResult' | 'putResult' | 'prepare' | 'prepareCopy' | 'statFile' | 'readFile' | 'abortOperation'>;

/** 途中の結果の置き場の口(1 サイトの置き場に結び付けたもの)。 */
export interface TiledWorkFiles extends TiledRebuildFiles {
  readTileFile(name: string): Promise<Uint8Array>;
}

/** 保存先から読む区切り(§19.4.7)。 */
export const TILED_IO_CHUNK = 16 * 1024 * 1024;

export interface TiledRepositoryOptions {
  readonly uuid?: () => string;
  readonly now?: () => Date;
}

export interface TiledSaveRequest {
  readonly scope: PlacementScope;
  readonly manifest: TiledManifest;
  readonly files: TiledWorkFiles;
  readonly name: string;
  readonly overwrite: boolean;
  /** meshLod が使えなければ null。 */
  readonly lod: TiledLodPort | null;
  readonly signal?: AbortSignal;
}

export type TiledSaveOutcome =
  | { readonly state: 'saved'; readonly resultId: string; readonly version: string; readonly manifest: TiledManifest; readonly record: TiledManifest }
  | { readonly state: 'nameTaken' }
  | { readonly state: 'tooLarge'; readonly tile: string | null };

export interface TiledLibraryRequest {
  readonly scope: PlacementScope;
  readonly manifest: TiledManifest;
  readonly files: TiledWorkFiles;
  /** 結果の名前(.svtiles のファイル名と目録の name)。 */
  readonly name: string;
  readonly opId: OperationId;
  readonly lod: TiledLodPort | null;
  /** 写したファイルの数(model3d:progress で送る)。 */
  readonly onProgress: (done: number, total: number) => void;
  readonly signal?: AbortSignal;
}

export type TiledLibraryOutcome =
  | { readonly state: 'prepared'; readonly fileName: string; readonly files: readonly string[]; readonly bytes: number; readonly manifest: TiledManifest }
  | { readonly state: 'tooLarge'; readonly tile: string | null };

/** 失敗を Result の誤りへ写す(保存先の原文を載せない)。 */
function failure(e: unknown): Result<never> {
  if (e instanceof StorageError) return { ok: false, error: e.toResultError() };
  if (e instanceof InvalidArgumentError) return err('invalidArgument');
  return err('storageUnavailable');
}

const encoder = new TextEncoder();
const jsonBytes = (v: unknown): Uint8Array => encoder.encode(JSON.stringify(v));

/** タイルのファイル(段と印)の名前と役割と大きさ。 */
function tileFiles(t: TiledTile, withMarks: boolean): { readonly name: string; readonly role: FileRole; readonly bytes: number }[] {
  const out = (t.levels ?? []).map((l) => ({ name: l.file, role: 'model' as FileRole, bytes: l.bytes }));
  if (withMarks && t.marks !== undefined) out.push({ name: t.marks.file, role: 'marks', bytes: t.marks.bytes });
  return out;
}

/** 保存先の記録の中身(work・タイルの src・deleted を除き、name・savedAt を足す)。 */
export function recordContent(m: TiledManifest, name: string, savedAt: string): TiledManifest {
  const { work: _w, name: _n, savedAt: _s, ...rest } = m;
  return { ...rest, tiles: m.tiles.map(({ src: _src, deleted: _del, ...t }) => t), name, savedAt };
}

/** .svtiles の中身(記録の中身から marks・pointed・タイルの stats を除く)。 */
export function svtilesContent(m: TiledManifest, name: string, savedAt: string): TiledManifest {
  const { pointed: _p, ...rest } = recordContent(m, name, savedAt);
  return { ...rest, tiles: rest.tiles.map(({ marks: _m, stats: _st, ...t }) => t) };
}

// ファイル名に使えない文字(§14.3.4 の規則で拒まれる区切り・制御文字)。
// eslint-disable-next-line no-control-regex
const REJECTED = /[/\\:\u0000-\u001f\u007f-\u009f]/g;

/** 結果の名前から .svtiles のファイル名(拒まれる文字を _ に替え、拒まれる文字しか無ければ tiles)。 */
export function svtilesFileName(name: string): string {
  const nfc = name.normalize('NFC');
  const replaced = nfc.replace(REJECTED, '_').trim();
  const usable = nfc.replace(REJECTED, '').trim() !== '';
  const candidate = `${usable ? replaced : 'tiles'}${SVTILES_EXTENSION}`;
  return normalizeFileName(candidate) ?? `tiles${SVTILES_EXTENSION}`;
}

export class TiledRepository {
  readonly #storage: TiledStorage;
  readonly #uuid: () => string;
  readonly #now: () => Date;

  constructor(storage: TiledStorage, options: TiledRepositoryOptions = {}) {
    this.#storage = storage;
    this.#uuid = options.uuid ?? randomUUID;
    this.#now = options.now ?? (() => new Date());
  }

  /** タイルのファイルを読む口(src が work なら途中の結果、base なら保存先の結果の記録から 16 MiB ずつ)。大きさが目録と違えば corrupt を投げる。 */
  reader(scope: PlacementScope, manifest: TiledManifest, files: TiledWorkFiles): TileFileReader {
    return async (tile, file) => {
      const expected = [...(tile.levels ?? []), ...(tile.marks === undefined ? [] : [tile.marks])].find((f) => f.file === file)?.bytes;
      let bytes: Uint8Array;
      if (tile.src === 'base') {
        const base = manifest.work?.base;
        if (base === undefined || !this.#storage.isRecordId(base.resultId)) throw new StorageError('corrupt');
        bytes = await this.#readAll({ area: 'result', scope, id: base.resultId as RecordId, name: file }, expected);
      } else bytes = await files.readTileFile(file);
      if (expected !== undefined && bytes.byteLength !== expected) throw new StorageError('corrupt');
      return bytes;
    };
  }

  /**
   * 保存: 作り直し → 上限の確かめ → 名前の照合 → 操作 ID で準備 → putResult。成り立ったら途中の結果を「base = 今の結果・dirty 偽・全ファイルが base」に
   * 置き換えて work のファイルを消す。実行中・止めた作業は busy。失敗では準備を操作 ID ごと捨て、途中の結果を変えない。
   */
  async save(req: TiledSaveRequest): Promise<Result<TiledSaveOutcome>> {
    const state = req.manifest.work?.state;
    if (state === 'running' || state === 'paused') return err('busy');
    const rebuilt = await rebuildEdited({ files: req.files, read: this.reader(req.scope, req.manifest, req.files), lod: req.lod, ...(req.signal === undefined ? {} : { signal: req.signal }) }, req.manifest);
    if (!rebuilt.ok) return rebuilt;
    const m = rebuilt.value.manifest;
    const savedAt = this.#now().toISOString();
    const content = recordContent(m, req.name, savedAt);
    let op: OperationId | null = null;
    try {
      const max = (await this.#storage.status()).maxFileBytes;
      const tooLarge = this.#tooLarge(m, jsonBytes(content).byteLength, max, true);
      if (tooLarge !== undefined) return ok({ state: 'tooLarge', tile: tooLarge });
      const listing = await this.#storage.listResults(req.scope);
      const same = listing.records.find((r) => {
        const raw = r.content.content as Record<string, unknown> | null;
        return raw !== null && typeof raw === 'object' && raw['format'] === MESH_TILED_FORMAT && typeof raw['name'] === 'string' && raw['name'].normalize('NFC').trim() === req.name;
      });
      if (same !== undefined && !req.overwrite) return ok({ state: 'nameTaken' });
      const base = m.work?.base;
      const target = same?.id ?? null;
      const expected: Version | null = same === undefined ? null : base !== undefined && base.resultId === same.id ? (base.version as Version) : same.version;
      op = this.#uuid();
      const area = { kind: 'results' as const, scope: req.scope };
      const names: string[] = [];
      for (const t of m.tiles) {
        for (const f of tileFiles(t, true)) {
          names.push(f.name);
          if (t.src === 'base') {
            // 上書き(記録が同じ名前を参照し続ける)は何もしない。別の記録へは保存先の中で準備へ写す。
            if (base !== undefined && target === base.resultId) continue;
            if (base === undefined || !this.#storage.isRecordId(base.resultId)) return err('corrupt');
            await this.#storage.prepareCopy(op, { area: 'result', scope: req.scope, id: base.resultId as RecordId, name: f.name }, f.role, f.name, () => undefined, req.signal ?? new AbortController().signal);
          } else {
            const bytes = await req.files.readTileFile(f.name);
            await this.#write(op, area, f.role, f.name, bytes);
          }
        }
      }
      const put = await this.#storage.putResult(req.scope, target, content, names, expected, op);
      op = null;
      const workFiles = m.tiles.filter((t) => t.src === 'work').flatMap((t) => tileFiles(t, true).map((f) => f.name));
      const next: TiledManifest = {
        ...m,
        work: { state: 'done', base: { resultId: put.id, version: put.version }, dirty: false },
        tiles: m.tiles.map((t) => (t.levels === undefined ? t : { ...t, src: 'base' })),
      };
      await req.files.writeManifest(next);
      if (workFiles.length > 0) await req.files.removeTileFiles(workFiles).catch(() => undefined);
      return ok({ state: 'saved', resultId: put.id, version: put.version, manifest: next, record: content });
    } catch (e) {
      return failure(e);
    } finally {
      if (op !== null) await this.#storage.abortOperation(op).catch(() => undefined);
    }
  }

  /** 開き直し: getResult → parseTiledManifest → base を指す途中の結果を書く(ファイルは写さない)。読めない記録は corrupt。
   *  置き場に書く目録は name・savedAt を持たず、戻りの目録は記録の name・savedAt を持つ(名前の行と保存の名前の初期値に使う)。 */
  async open(scope: PlacementScope, resultId: string, files: Pick<TiledWorkFiles, 'writeManifest'>): Promise<Result<TiledManifest>> {
    if (!this.#storage.isRecordId(resultId)) return err('invalidArgument');
    try {
      const entry = await this.#storage.getResult(scope, resultId);
      const parsed = parseTiledManifest(entry.content.content);
      if (!parsed.ok) return err('corrupt');
      const { name, savedAt, ...rest } = parsed.manifest;
      const work: TiledManifest = {
        ...rest,
        tiles: rest.tiles.map(({ src: _src, deleted: _del, ...t }) => (t.levels === undefined ? t : { ...t, src: 'base' as const })),
        work: { state: 'done', base: { resultId, version: entry.version }, dirty: false },
      };
      await files.writeManifest(work);
      return ok({ ...work, ...(name === undefined ? {} : { name }), ...(savedAt === undefined ? {} : { savedAt }) });
    } catch (e) {
      return failure(e);
    }
  }

  /** 表示・見比べ・指摘・面の選択のためのタイルの GLB。段 0 は印・距離・削った面も返す。済んでいない・読めないタイルは corrupt か invalidArgument。 */
  async readTileGlb(scope: PlacementScope, manifest: TiledManifest, files: TiledWorkFiles, tileName: string, level: 0 | 1 | 2): Promise<Result<MeshTiledTileGlb>> {
    const tile = manifest.tiles.find((t) => t.name === tileName);
    if (tile === undefined || tile.levels === undefined) return err('invalidArgument');
    const read = this.reader(scope, manifest, files);
    try {
      const glb = await read(tile, tile.levels[level].file);
      if (level !== 0) return ok({ glb });
      const faces = tile.levels[0].faces;
      const decoded = tile.marks === undefined ? { marks: new Uint8Array(faces), distances: new Float32Array(faces) } : decodeMarks(await read(tile, tile.marks.file));
      if (decoded === null || decoded.marks.length !== faces) return err('corrupt');
      const deleted = await files.readDeleted(tile.name, tile.gen);
      return ok({ glb, marks: decoded.marks, distances: decoded.distances, deleted });
    } catch (e) {
      return failure(e);
    }
  }

  /**
   * 登録の準備: 作り直し → .svtiles の目録を作り、上限を確かめ、操作 ID で library の区画へ目録と全タイルの GLB(印を除く)を準備へ書くか写す。
   * 失敗では準備を操作 ID ごと捨てる。
   */
  async prepareLibrary(req: TiledLibraryRequest): Promise<Result<TiledLibraryOutcome>> {
    const state = req.manifest.work?.state;
    if (state === 'running' || state === 'paused') return err('busy');
    const rebuilt = await rebuildEdited({ files: req.files, read: this.reader(req.scope, req.manifest, req.files), lod: req.lod, ...(req.signal === undefined ? {} : { signal: req.signal }) }, req.manifest);
    if (!rebuilt.ok) return rebuilt;
    const m = rebuilt.value.manifest;
    const fileName = svtilesFileName(req.name);
    const svtiles = jsonBytes(svtilesContent(m, req.name, this.#now().toISOString()));
    const signal = req.signal ?? new AbortController().signal;
    let keep = false;
    try {
      const max = (await this.#storage.status()).maxFileBytes;
      const tooLarge = this.#tooLarge(m, svtiles.byteLength, max, false);
      if (tooLarge !== undefined) {
        keep = true;
        return ok({ state: 'tooLarge', tile: tooLarge });
      }
      const glbs = m.tiles.flatMap((t) => tileFiles(t, false).map((f) => ({ tile: t, ...f })));
      const total = glbs.length + 1;
      let done = 0;
      const library = { kind: 'library' as const };
      await this.#write(req.opId, library, 'model', fileName, svtiles);
      req.onProgress(++done, total);
      const base = m.work?.base;
      let bytes = svtiles.byteLength;
      for (const g of glbs) {
        if (g.tile.src === 'base') {
          if (base === undefined || !this.#storage.isRecordId(base.resultId)) return err('corrupt');
          await this.#storage.prepareCopy(req.opId, { area: 'result', scope: req.scope, id: base.resultId as RecordId, name: g.name }, 'model', g.name, () => undefined, signal);
        } else await this.#write(req.opId, library, 'model', g.name, await req.files.readTileFile(g.name));
        bytes += g.bytes;
        req.onProgress(++done, total);
      }
      keep = true;
      return ok({ state: 'prepared', fileName, files: glbs.map((g) => g.name), bytes, manifest: m });
    } catch (e) {
      return failure(e);
    } finally {
      if (!keep) await this.#storage.abortOperation(req.opId).catch(() => undefined);
    }
  }

  /** 目録(内容のバイト数)と各ファイルに上限を当て、超えたタイルの名前(目録なら null)。収まれば undefined。 */
  #tooLarge(m: TiledManifest, manifestBytes: number, max: number, withMarks: boolean): string | null | undefined {
    if (manifestBytes > max) return null;
    for (const t of m.tiles) if (tileFiles(t, withMarks).some((f) => f.bytes > max)) return t.name;
    return undefined;
  }

  async #write(op: OperationId, area: Parameters<TiledStorage['prepare']>[1], role: FileRole, name: string, bytes: Uint8Array): Promise<void> {
    const w = await this.#storage.prepare(op, area, role, name, bytes.byteLength);
    try {
      for (let at = 0; at < bytes.byteLength; at += TILED_IO_CHUNK) await w.write(at, bytes.subarray(at, Math.min(bytes.byteLength, at + TILED_IO_CHUNK)));
      await w.finish();
    } catch (e) {
      await w.abort().catch(() => undefined);
      throw e;
    }
  }

  async #readAll(ref: FileRef, expected: number | undefined): Promise<Uint8Array> {
    const st = await this.#storage.statFile(ref);
    if (expected !== undefined && st.size !== expected) throw new StorageError('corrupt');
    const out = new Uint8Array(st.size);
    let done = 0;
    while (done < st.size) {
      const chunk = await this.#storage.readFile(ref, done, Math.min(TILED_IO_CHUNK, st.size - done), st.version);
      if (chunk.length === 0) throw new StorageError('corrupt');
      out.set(chunk, done);
      done += chunk.length;
    }
    return out;
  }
}

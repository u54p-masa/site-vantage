// メッシュ化の結果の記録とファイルの保存・一覧・読み・削除(詳細設計 §17.4.5・§17.2.4)。保存先の口の結果の置き場だけに依り、保存先の種類を知らない。
// 印のファイル marks.bin の符号化もここに置く。結果の置き場は監視しない(renderer は戻りの値で一覧を直す)。
import { randomUUID } from 'node:crypto';
import {
  MESH_FORMAT,
  MESH_FORMAT_VERSION,
  MESH_MARK,
  type MeshListItem,
  type MeshPointedFaces,
  type MeshPointedRecord,
  type MeshRecord,
  parseMeshRecord,
} from '../../shared/mesh-api.ts';
import { MESH_TILED_FORMAT, parseTiledManifest } from '../../shared/mesh-tiled-api.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import {
  InvalidArgumentError,
  StorageError,
  type FileRef,
  type OperationId,
  type PlacementScope,
  type RecordId,
  type StorageProvider,
  type Version,
} from '../model3d/storage-provider.ts';
import { type MeshArrays, compactMesh } from './mesh-arrays.ts';
import { readMeshGlb, writeMeshGlb } from './mesh-glb.ts';

/** 記録が参照するファイルの名前。 */
export const MESH_GLB_NAME = 'mesh.glb';
export const MESH_MARKS_NAME = 'marks.bin';
/** 読み書きの 1 回の大きさ(16 MiB)。 */
export const MESH_IO_CHUNK = 16 * 1024 * 1024;

// ---- 印のファイル(§17.2.4) ----
// 印 SVMK、形式の版(u32)、面の数 m(u32)、指摘の数 k(u32)、面ごとの印のビット(m バイト、4 の倍数へ 0 で詰める)、面ごとの距離(float32 × m)、
// 指摘ごとに面の数(u32)と面の番号(u32 の列)。すべて little-endian。面の順は GLB の面の順と同じ。

const MARKS_MAGIC = [0x53, 0x56, 0x4d, 0x4b] as const; // 'SVMK'
export const MARKS_VERSION = 1;
const pad4 = (n: number): number => (n + 3) & ~3;

export interface DecodedMarks {
  readonly marks: Uint8Array;
  readonly distances: Float32Array;
  readonly pointed: number[][];
}

export function encodeMarks(marks: Uint8Array, distances: Float32Array, pointedFaces: readonly (readonly number[])[]): Uint8Array {
  const m = marks.length;
  if (distances.length !== m) throw new RangeError('印と距離の数が合わない');
  const total = 16 + pad4(m) + 4 * m + pointedFaces.reduce((s, p) => s + 4 + 4 * p.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  out.set(MARKS_MAGIC, 0);
  view.setUint32(4, MARKS_VERSION, true);
  view.setUint32(8, m, true);
  view.setUint32(12, pointedFaces.length, true);
  out.set(marks, 16);
  let at = 16 + pad4(m);
  for (let i = 0; i < m; i++, at += 4) view.setFloat32(at, distances[i]!, true);
  for (const p of pointedFaces) {
    view.setUint32(at, p.length, true);
    at += 4;
    for (const f of p) {
      view.setUint32(at, f, true);
      at += 4;
    }
  }
  return out;
}

/** 印のファイルを読む。印・版・長さが合わない、指摘の面の番号が面の数の外なら null。 */
export function decodeMarks(bytes: Uint8Array): DecodedMarks | null {
  if (bytes.length < 16 || MARKS_MAGIC.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== MARKS_VERSION) return null;
  const m = view.getUint32(8, true);
  const k = view.getUint32(12, true);
  let at = 16 + pad4(m);
  if (at + 4 * m > bytes.length) return null;
  const marks = bytes.slice(16, 16 + m);
  const distances = new Float32Array(m);
  for (let i = 0; i < m; i++, at += 4) distances[i] = view.getFloat32(at, true);
  const pointed: number[][] = [];
  for (let p = 0; p < k; p++) {
    if (at + 4 > bytes.length) return null;
    const count = view.getUint32(at, true);
    at += 4;
    if (at + 4 * count > bytes.length) return null;
    const faces: number[] = [];
    for (let i = 0; i < count; i++, at += 4) {
      const f = view.getUint32(at, true);
      if (f >= m) return null;
      faces.push(f);
    }
    pointed.push(faces);
  }
  return at === bytes.length ? { marks, distances, pointed } : null;
}

// ---- 窓口 ----

/** 使う保存先の口。 */
export type MeshStorage = Pick<StorageProvider, 'status' | 'isRecordId' | 'listResults' | 'getResult' | 'putResult' | 'removeResult' | 'prepare' | 'statFile' | 'readFile'>;

/** 保存の元の記録(format・version・name・savedAt・files を main が足す)。pointed は指摘の全項目(作り直しで消えた指摘は除いて書く)。 */
export type MeshRecordBase = Omit<MeshRecord, 'format' | 'version' | 'name' | 'savedAt' | 'files'>;

export interface MeshSaveInput {
  readonly name: string;
  readonly overwrite: boolean;
  /** 作業の今の正のメッシュ。 */
  readonly mesh: MeshArrays;
  /** 今の面の順の削った面。 */
  readonly deleted: readonly number[];
  /** 指摘 ID → 今の面の番号の列。 */
  readonly pointed: readonly MeshPointedFaces[];
  readonly base: MeshRecordBase;
  /** 保存が成り立った後に、作業の正のメッシュを作り直した結果に置き換える。 */
  readonly writeWork: (mesh: MeshArrays) => Promise<void>;
}

export type MeshSaveOutcome =
  | {
      readonly state: 'saved';
      readonly resultId: string;
      readonly version: string;
      readonly record: MeshRecord;
      readonly mesh: MeshArrays;
      readonly glb: Uint8Array;
      readonly marks: Uint8Array;
      readonly pointed: MeshPointedFaces[];
    }
  | { readonly state: 'nameTaken' };

export interface MeshLoadOutcome {
  readonly record: MeshRecord;
  readonly mesh: MeshArrays;
  readonly pointed: MeshPointedFaces[];
  readonly glb: Uint8Array;
  readonly marks: Uint8Array;
  readonly version: string;
}

export interface MeshRepositoryOptions {
  readonly uuid?: () => string;
  readonly now?: () => Date;
}

/** 失敗を Result の誤りへ写す(保存先の原文を載せない)。 */
function failure(e: unknown): Result<never> {
  if (e instanceof StorageError) return { ok: false, error: e.toResultError() };
  if (e instanceof InvalidArgumentError) return err('invalidArgument');
  return err('storageUnavailable');
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 印のビットごとの面の数。 */
function markCounts(marks: Uint8Array): MeshRecord['stats']['marks'] {
  let far = 0;
  let filled = 0;
  let suspect = 0;
  let pointed = 0;
  for (const b of marks) {
    if (b & MESH_MARK.far) far++;
    if (b & MESH_MARK.filled) filled++;
    if (b & MESH_MARK.suspect) suspect++;
    if (b & MESH_MARK.pointed) pointed++;
  }
  return { far, filled, suspect, pointed };
}

export class MeshRepository {
  readonly #storage: MeshStorage;
  readonly #uuid: () => string;
  readonly #now: () => Date;

  constructor(storage: MeshStorage, options: MeshRepositoryOptions = {}) {
    this.#storage = storage;
    this.#uuid = options.uuid ?? randomUUID;
    this.#now = options.now ?? (() => new Date());
  }

  /**
   * 一覧: format が sv-mesh と sv-mesh-tiled の記録を保存した日時の新しい順に、種類(とタイル化はタイルの数)を添えて。
   * 版の新しい・形の合わない・format の無い・知らない format の記録と、保存先が読めない記録は読めない行。
   */
  async list(scope: PlacementScope): Promise<Result<MeshListItem[]>> {
    try {
      const listing = await this.#storage.listResults(scope);
      const rows: MeshListItem[] = [];
      for (const r of listing.records) {
        const raw = r.content.content;
        const format = isRecord(raw) ? raw['format'] : undefined;
        // タイル化の目録(§19.1.5)は種類とタイルの数を持つ行。知らない形式は読めない行。
        if (format === MESH_TILED_FORMAT) {
          const tiled = parseTiledManifest(raw);
          const m = tiled.ok ? tiled.manifest : null;
          if (m !== null && m.name !== undefined && m.savedAt !== undefined) {
            const faces = m.tiles.reduce((sum, t) => sum + (t.levels?.[0].faces ?? 0), 0);
            rows.push({ id: r.id, name: m.name, faces, savedAt: m.savedAt, readable: true, kind: 'meshTiled', tiles: m.tiles.length });
          } else rows.push({ ...unreadableRow(r.id, raw), kind: 'meshTiled' });
          continue;
        }
        if (typeof format === 'string' && format !== MESH_FORMAT) {
          rows.push(unreadableRow(r.id, raw));
          continue;
        }
        const parsed = parseMeshRecord(raw);
        if (parsed.ok) rows.push({ id: r.id, name: parsed.record.name, faces: parsed.record.files.faces, savedAt: parsed.record.savedAt, readable: true, kind: 'mesh' });
        else rows.push({ ...unreadableRow(r.id, raw), ...(format === MESH_FORMAT ? { kind: 'mesh' as const } : {}) });
      }
      for (const u of listing.unreadable) rows.push({ id: u.id, name: '', faces: 0, savedAt: '', readable: false });
      rows.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0));
      return ok(rows);
    } catch (e) {
      return failure(e);
    }
  }

  /** 開き直す: 記録を確かめ、GLB と印のファイルを 16 MiB ずつ読んで面の数を照合する。合わなければ corrupt。 */
  async load(scope: PlacementScope, resultId: string): Promise<Result<MeshLoadOutcome>> {
    if (!this.#storage.isRecordId(resultId)) return err('invalidArgument');
    try {
      const entry = await this.#storage.getResult(scope, resultId);
      const parsed = parseMeshRecord(entry.content.content);
      if (!parsed.ok) return err('corrupt');
      const record = parsed.record;
      const read = async (name: string): Promise<Uint8Array> => this.#readAll({ area: 'result', scope, id: resultId, name });
      let glb: Uint8Array;
      let marksBytes: Uint8Array;
      try {
        glb = await read(MESH_GLB_NAME);
        marksBytes = await read(MESH_MARKS_NAME);
      } catch (e) {
        if (e instanceof StorageError && e.kind === 'notFound') return err('corrupt');
        throw e;
      }
      const geometry = readMeshGlb(glb, record.box.size);
      const marks = decodeMarks(marksBytes);
      if (geometry === null || marks === null) return err('corrupt');
      const faces = geometry.faces.length / 3;
      if (marks.marks.length !== faces || record.files.faces !== faces || record.files.vertices !== geometry.vertices.length / 3 || marks.pointed.length !== record.pointed.length) {
        return err('corrupt');
      }
      const pointed = record.pointed.map((p, i) => ({ id: p.id, faces: marks.pointed[i]! }));
      return ok({ record, mesh: { ...geometry, marks: marks.marks, distances: marks.distances }, pointed, glb, marks: marksBytes, version: entry.version });
    } catch (e) {
      return failure(e);
    }
  }

  async #readAll(ref: FileRef): Promise<Uint8Array> {
    const st = await this.#storage.statFile(ref);
    const out = new Uint8Array(st.size);
    let done = 0;
    while (done < st.size) {
      const chunk = await this.#storage.readFile(ref, done, Math.min(MESH_IO_CHUNK, st.size - done), st.version);
      if (chunk.length === 0) throw new StorageError('corrupt');
      out.set(chunk, done);
      done += chunk.length;
    }
    return out;
  }

  /**
   * 保存(§17.4.5): compactMesh → GLB と印のファイル → 1 ファイルの上限 → 同じ名前の記録 → 準備 → putResult。
   * 成り立ったら作業の正のメッシュを作り直した結果に替え、統計の人が削った面を足して返す。失敗では作業を変えない。
   */
  async save(scope: PlacementScope, input: MeshSaveInput): Promise<Result<MeshSaveOutcome>> {
    try {
      const compact = compactMesh(input.mesh, input.deleted, input.pointed);
      const mesh = compact.mesh;
      const glb = writeMeshGlb(mesh, input.base.box.size);
      const marks = encodeMarks(
        mesh.marks,
        mesh.distances,
        compact.pointed.map((p) => p.faces),
      );
      const status = await this.#storage.status();
      if (glb.length > status.maxFileBytes || marks.length > status.maxFileBytes) return err('mesh', { reason: 'tooLarge' });
      const listing = await this.#storage.listResults(scope);
      const same = listing.records.find((r) => {
        const raw = r.content.content;
        return isRecord(raw) && raw['format'] === MESH_FORMAT && typeof raw['name'] === 'string' && raw['name'].normalize('NFC').trim() === input.name;
      });
      if (same !== undefined && !input.overwrite) return ok({ state: 'nameTaken' });
      const byId = new Map(input.base.pointed.map((p) => [p.id, p]));
      const pointedRecords: MeshPointedRecord[] = compact.pointed.map((p) => byId.get(p.id)).filter((p): p is MeshPointedRecord => p !== undefined);
      if (pointedRecords.length !== compact.pointed.length) return err('invalidArgument');
      const faces = mesh.faces.length / 3;
      const base = input.base;
      const record: MeshRecord = {
        format: MESH_FORMAT,
        version: MESH_FORMAT_VERSION,
        name: input.name,
        box: base.box,
        conditions: base.conditions,
        datasets: base.datasets,
        panoramas: base.panoramas,
        stats: { ...base.stats, faces: { ...base.stats.faces, manual: base.stats.faces.manual + input.deleted.length, current: faces }, marks: markCounts(mesh.marks) },
        pointed: pointedRecords,
        ranAt: base.ranAt,
        savedAt: this.#now().toISOString(),
        inference: base.inference,
        files: { mesh: MESH_GLB_NAME, marks: MESH_MARKS_NAME, faces, vertices: mesh.vertices.length / 3 },
      };
      const checked = parseMeshRecord(record);
      if (!checked.ok) return err('invalidArgument');
      const op: OperationId = this.#uuid();
      await this.#prepare(op, scope, 'model', MESH_GLB_NAME, glb);
      await this.#prepare(op, scope, 'marks', MESH_MARKS_NAME, marks);
      const put = await this.#storage.putResult(
        scope,
        same === undefined ? null : same.id,
        checked.record,
        [MESH_GLB_NAME, MESH_MARKS_NAME],
        same === undefined ? null : same.version,
        op,
      );
      await input.writeWork(mesh);
      return ok({ state: 'saved', resultId: put.id, version: put.version, record: checked.record, mesh, glb, marks, pointed: compact.pointed });
    } catch (e) {
      return failure(e);
    }
  }

  async #prepare(op: OperationId, scope: PlacementScope, role: 'model' | 'marks', name: string, bytes: Uint8Array): Promise<void> {
    const writer = await this.#storage.prepare(op, { kind: 'results', scope }, role, name, bytes.length);
    try {
      for (let at = 0; at < bytes.length; at += MESH_IO_CHUNK) await writer.write(at, bytes.subarray(at, Math.min(bytes.length, at + MESH_IO_CHUNK)));
      await writer.finish();
    } catch (e) {
      await writer.abort().catch(() => undefined);
      throw e;
    }
  }

  /** 削除: 読んだ版を添えて記録を消す。ファイルが残れば filesLeft。 */
  async remove(scope: PlacementScope, resultId: string): Promise<Result<{ filesLeft: boolean }>> {
    if (!this.#storage.isRecordId(resultId)) return err('invalidArgument');
    try {
      let expected: Version | null;
      try {
        expected = (await this.#storage.getResult(scope, resultId as RecordId)).version;
      } catch (e) {
        // 保存先が読めない記録(JSON として読めない)は版が無いので、読めない記録に限って消す口で消す。
        if (!(e instanceof StorageError && e.kind === 'corrupt')) throw e;
        expected = null;
      }
      const r = await this.#storage.removeResult(scope, resultId as RecordId, expected);
      return ok({ filesLeft: r.filesLeft });
    } catch (e) {
      return failure(e);
    }
  }
}

function unreadableRow(id: string, raw: unknown): MeshListItem {
  const name = isRecord(raw) && typeof raw['name'] === 'string' ? raw['name'].slice(0, 100) : '';
  const savedAt = isRecord(raw) && typeof raw['savedAt'] === 'string' ? raw['savedAt'].slice(0, 64) : '';
  return { id, name, faces: 0, savedAt, readable: false };
}

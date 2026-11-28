// 記録に属するファイル(オブジェクトの GLB と印。詳細設計 §20.4.4・§20.2.3)。ファイル名の決定、GLB の形の確かめ inspectGlb、印の parseMarks の呼び出し、
// 準備への書き込み、読み込みと照合。保存先の口だけに依り、保存先の種類を知らない。three を使わない(GLB は見出しと JSON の塊と添字だけを読む)。
import { createHash } from 'node:crypto';
import { BIM_DOC_NAME, type BimUnreadableReason } from '../../shared/bim-api.ts';
import { type BimObject, parseMarks } from '../../shared/bim-object-api.ts';
import type { FileRef, OperationId, PlacementScope, SiteDocName, StorageProvider } from '../model3d/storage-provider.ts';

/** 面の数の上限(§20.2.3)。 */
export const BIM_GLB_FACES_MAX = 3000;

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const TRIANGLES = 4;

/** バイト列の SHA-256(16 進の小文字)。 */
export const sha256Hex = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export interface GlbInspected {
  readonly faces: number;
  readonly vertices: number;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const list = (v: unknown): unknown[] | null => (v === undefined ? [] : Array.isArray(v) ? v : null);

interface AccessorView {
  readonly count: number;
  readonly componentType: number;
  readonly type: string;
  readonly normalized: boolean;
  /** BIN の塊の中の始まり(バイト)。 */
  readonly offset: number;
  readonly stride: number;
}

const COMPONENT_BYTES: Readonly<Record<number, number>> = { [FLOAT]: 4, [UNSIGNED_BYTE]: 1, [UNSIGNED_SHORT]: 2, [UNSIGNED_INT]: 4 };
const TYPE_SIZE: Readonly<Record<string, number>> = { SCALAR: 1, VEC3: 3, VEC4: 4 };

/**
 * GLB の見出しと JSON の塊を読み、§20.2.3 の構成(シーン 1・ノード 1・メッシュ 1・プリミティブ 1 の三角形、テクスチャなし)・属性の型
 * (POSITION は float32 の 3 成分、COLOR_0 は 8 ビットの正規化の 3 か 4 成分、添字は 16 か 32 ビット)・面と頂点の上限(面 1〜3,000、頂点は面の 3 倍まで)を
 * 確かめて面の数を返す。外れたら null(例外を投げない)。
 */
export function inspectGlb(bytes: Uint8Array): GlbInspected | null {
  try {
    return inspect(bytes);
  } catch {
    return null;
  }
}

function inspect(bytes: Uint8Array): GlbInspected | null {
  if (bytes.byteLength < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength) return null;
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLength > bytes.byteLength) return null;
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, 20 + jsonLength)));
  } catch {
    return null;
  }
  if (!isRecord(json)) return null;
  // BIN の塊(JSON の塊の後。無ければ長さ 0)。
  let binStart = 20 + jsonLength;
  let binLength = 0;
  if (binStart < bytes.byteLength) {
    if (binStart + 8 > bytes.byteLength || view.getUint32(binStart + 4, true) !== CHUNK_BIN) return null;
    binLength = view.getUint32(binStart, true);
    binStart += 8;
    if (binStart + binLength > bytes.byteLength) return null;
  }
  // 構成。
  const scenes = list(json['scenes']);
  const nodes = list(json['nodes']);
  const meshes = list(json['meshes']);
  const textures = list(json['textures']);
  const images = list(json['images']);
  if (scenes?.length !== 1 || nodes?.length !== 1 || meshes?.length !== 1 || textures === null || images === null || textures.length > 0 || images.length > 0) return null;
  const materials = list(json['materials']);
  if (materials === null || materials.length > 1) return null;
  const mesh = meshes[0];
  if (!isRecord(mesh)) return null;
  const prims = list(mesh['primitives']);
  if (prims?.length !== 1) return null;
  const prim = prims[0];
  if (!isRecord(prim) || (prim['mode'] !== undefined && prim['mode'] !== TRIANGLES) || prim['targets'] !== undefined) return null;
  const attrs = prim['attributes'];
  if (!isRecord(attrs) || Object.keys(attrs).length !== 2 || !isCount(attrs['POSITION']) || !isCount(attrs['COLOR_0']) || !isCount(prim['indices'])) return null;
  // 塊の置き場。
  const buffers = list(json['buffers']);
  if (buffers === null || buffers.length > 1) return null;
  if (buffers.length === 1) {
    const b = buffers[0];
    if (!isRecord(b) || b['uri'] !== undefined || !isCount(b['byteLength']) || b['byteLength'] > binLength) return null;
  }
  const views = list(json['bufferViews']);
  const accessors = list(json['accessors']);
  if (views === null || accessors === null) return null;
  const accessor = (index: number): AccessorView | null => {
    const a = accessors[index];
    if (!isRecord(a) || a['sparse'] !== undefined || !isCount(a['bufferView']) || !isCount(a['count']) || typeof a['type'] !== 'string') return null;
    const v = views[a['bufferView']];
    if (!isRecord(v) || !(v['buffer'] === 0) || !isCount(v['byteLength'])) return null;
    const viewOffset = v['byteOffset'] === undefined ? 0 : v['byteOffset'];
    const accOffset = a['byteOffset'] === undefined ? 0 : a['byteOffset'];
    if (!isCount(viewOffset) || !isCount(accOffset) || viewOffset + v['byteLength'] > binLength) return null;
    const componentType = a['componentType'];
    const size = COMPONENT_BYTES[componentType as number];
    const n = TYPE_SIZE[a['type']];
    if (size === undefined || n === undefined) return null;
    const element = size * n;
    const stride = v['byteStride'] === undefined ? element : v['byteStride'];
    if (!isCount(stride) || stride < element) return null;
    const count = a['count'];
    // 要素の数が塊の長さを超えない。
    if (count > 0 && accOffset + (count - 1) * stride + element > v['byteLength']) return null;
    return { count, componentType: componentType as number, type: a['type'], normalized: a['normalized'] === true, offset: binStart + viewOffset + accOffset, stride };
  };
  const pos = accessor(attrs['POSITION']);
  const col = accessor(attrs['COLOR_0']);
  const idx = accessor(prim['indices']);
  if (pos === null || col === null || idx === null) return null;
  if (pos.componentType !== FLOAT || pos.type !== 'VEC3') return null;
  if (col.componentType !== UNSIGNED_BYTE || !col.normalized || (col.type !== 'VEC3' && col.type !== 'VEC4') || col.count !== pos.count) return null;
  if ((idx.componentType !== UNSIGNED_SHORT && idx.componentType !== UNSIGNED_INT) || idx.type !== 'SCALAR' || idx.count % 3 !== 0) return null;
  const faces = idx.count / 3;
  const vertices = pos.count;
  if (faces < 1 || faces > BIM_GLB_FACES_MAX || vertices < 1 || vertices > 3 * faces) return null;
  // 添字が頂点の数の内。
  const wide = idx.componentType === UNSIGNED_INT;
  for (let i = 0; i < idx.count; i++) {
    const at = idx.offset + i * idx.stride;
    const k = wide ? view.getUint32(at, true) : view.getUint16(at, true);
    if (k >= vertices) return null;
  }
  return { faces, vertices };
}

// ---- 準備への書き込みと読み込み(§20.4.4) ----

/** 1 回の書き・読みの大きさ(保存先の口の 1 塊)。 */
export const BIM_FILE_CHUNK = 16 * 1024 * 1024;

/** 記録に属するファイルに使う保存先の口。 */
export type BimFileStorage = Pick<StorageProvider, 'prepare' | 'statFile' | 'readFile' | 'queryOperation' | 'abortOperation'>;

const fileRef = (scope: PlacementScope, file: string): FileRef => ({ area: 'siteDocFile', scope, name: BIM_DOC_NAME as SiteDocName, file });

/** ファイルを操作 op の準備(サイトの文書 bim の置き場、役割 docFile)へ 16 MiB ずつ書く。失敗は保存先の例外のまま投げる。 */
export async function writeObjectFiles(storage: BimFileStorage, scope: PlacementScope, op: OperationId, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  for (const [name, bytes] of files) {
    const writer = await storage.prepare(op, { kind: 'siteDoc', scope, name: BIM_DOC_NAME as SiteDocName }, 'docFile', name, bytes.byteLength);
    try {
      for (let at = 0; at < bytes.byteLength; at += BIM_FILE_CHUNK) await writer.write(at, bytes.subarray(at, Math.min(bytes.byteLength, at + BIM_FILE_CHUNK)));
      await writer.finish();
    } catch (e) {
      await writer.abort().catch(() => undefined);
      throw e;
    }
  }
}

/** 記録に属するファイルを読む(statFile の版で readFile を 16 MiB ずつ)。大きさが size と違えば読まずに 'size'。失敗は保存先の例外のまま投げる。 */
export async function readObjectFile(storage: BimFileStorage, scope: PlacementScope, file: string, size: number): Promise<Uint8Array | 'size'> {
  const ref = fileRef(scope, file);
  const st = await storage.statFile(ref);
  if (st.size !== size) return 'size';
  const out = new Uint8Array(size);
  for (let at = 0; at < size; at += BIM_FILE_CHUNK) out.set(await storage.readFile(ref, at, Math.min(BIM_FILE_CHUNK, size - at), st.version), at);
  return out;
}

export interface ObjectFilesLoaded {
  /** ファイル名 → バイト列(known に無く、照合を通ったものだけ)。 */
  readonly files: Record<string, Uint8Array>;
  /** オブジェクトの ID → 形を読めない理由。 */
  readonly unreadable: Record<string, BimUnreadableReason>;
  /** 照合を通ったオブジェクトの ID → GLB のバイト列(known のものは持たない)。 */
  readonly glbs: Map<string, Uint8Array>;
}

/** 1 つのオブジェクトのファイルを読んで照合する。 */
async function loadOne(storage: BimFileStorage, scope: PlacementScope, o: BimObject): Promise<{ glb: Uint8Array; marks: Uint8Array } | BimUnreadableReason> {
  const read = async (ref: BimObject['mesh']): Promise<Uint8Array | BimUnreadableReason> => {
    let bytes: Uint8Array | 'size';
    try {
      bytes = await readObjectFile(storage, scope, ref.file, ref.size);
    } catch {
      // notFound も他の保存先の種別の失敗も fileMissing(1 つの失敗で bim:load 全体を失敗にしない)。
      return 'fileMissing';
    }
    if (bytes === 'size' || sha256Hex(bytes) !== ref.sha256) return 'fileMismatch';
    return bytes;
  };
  const glb = await read(o.mesh);
  const marks = await read(o.marks);
  // ファイルが無いことを先に、合わないことを次に数える。
  if (glb === 'fileMissing' || marks === 'fileMissing') return 'fileMissing';
  if (typeof glb === 'string' || typeof marks === 'string') return 'fileMismatch';
  const inspected = inspectGlb(glb);
  const parsed = parseMarks(marks);
  if (inspected === null || parsed === null || parsed.faces !== inspected.faces) return 'meshInvalid';
  return { glb, marks };
}

/**
 * オブジェクトのファイルを読んで照合する(§20.4.4)。mesh と marks の両方の名前が known にあるオブジェクトは読まない。
 * オブジェクトごとに独立に判定し、合わないものは unreadable に入れてそのファイルを返さない。
 */
export async function loadObjectFiles(storage: BimFileStorage, scope: PlacementScope, objects: readonly BimObject[], known: ReadonlySet<string> = new Set()): Promise<ObjectFilesLoaded> {
  const files: Record<string, Uint8Array> = {};
  const unreadable: Record<string, BimUnreadableReason> = {};
  const glbs = new Map<string, Uint8Array>();
  for (const o of objects) {
    if (known.has(o.mesh.file) && known.has(o.marks.file)) continue;
    const r = await loadOne(storage, scope, o);
    if (typeof r === 'string') {
      unreadable[o.id] = r;
      continue;
    }
    if (!known.has(o.mesh.file)) files[o.mesh.file] = r.glb;
    if (!known.has(o.marks.file)) files[o.marks.file] = r.marks;
    glbs.set(o.id, r.glb);
  }
  return { files, unreadable, glbs };
}

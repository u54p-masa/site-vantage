// 作業の置き場の正のメッシュ(頂点・色・面・印・距離)のファイル mesh.svf の読み書きと、削った面を除く作り直し compactMesh(詳細設計 §17.4.4)。
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import type { MeshPointedFaces } from '../../shared/mesh-api.ts';

/** 正のメッシュ。頂点は L の単精度、面は頂点の番号の 3 つ組、印と距離は面ごと(§17.2.3)。 */
export interface MeshArrays {
  /** float32 × 3 × 頂点の数。 */
  readonly vertices: Float32Array;
  /** u8 × 3 × 頂点の数。 */
  readonly colors: Uint8Array;
  /** u32 × 3 × 面の数。 */
  readonly faces: Uint32Array;
  /** u8 × 面の数(印のビット)。 */
  readonly marks: Uint8Array;
  /** float32 × 面の数(m)。 */
  readonly distances: Float32Array;
}

export const faceCount = (m: Pick<MeshArrays, 'faces'>): number => m.faces.length / 3;
export const vertexCount = (m: Pick<MeshArrays, 'vertices'>): number => m.vertices.length / 3;

// ---- mesh.svf(作業の置き場の正のメッシュ)----
// 並び: 印 SVMA、形式の版(u32)、頂点の数 n(u32)、面の数 m(u32)、頂点 float32 × 3n、色 u8 × 3n(4 の倍数へ 0 で詰める)、
// 面 u32 × 3m、印 u8 × m(4 の倍数へ詰める)、距離 float32 × m。すべて little-endian。作業の置き場の中だけで使う。

const MAGIC = [0x53, 0x56, 0x4d, 0x41] as const; // 'SVMA'
export const MESH_FILE_VERSION = 1;
const HEADER_BYTES = 16;

const pad4 = (n: number): number => (n + 3) & ~3;

/** mesh.svf のバイト数。 */
export function meshFileBytes(n: number, m: number): number {
  return HEADER_BYTES + 12 * n + pad4(3 * n) + 12 * m + pad4(m) + 4 * m;
}

/** 配列の長さがそろっているか(頂点・色は 3 の倍数で同じ頂点の数、面は 3 の倍数、印・距離は面の数)。 */
export function isMeshShape(mesh: MeshArrays): boolean {
  const n = mesh.vertices.length / 3;
  const m = mesh.faces.length / 3;
  return Number.isInteger(n) && Number.isInteger(m) && mesh.colors.length === 3 * n && mesh.marks.length === m && mesh.distances.length === m;
}

/** 正のメッシュをバイト列にする。 */
export function encodeMeshFile(mesh: MeshArrays): Uint8Array {
  if (!isMeshShape(mesh)) throw new RangeError('メッシュの配列の長さがそろわない');
  const n = mesh.vertices.length / 3;
  const m = mesh.faces.length / 3;
  const out = new Uint8Array(meshFileBytes(n, m));
  const view = new DataView(out.buffer);
  out.set(MAGIC, 0);
  view.setUint32(4, MESH_FILE_VERSION, true);
  view.setUint32(8, n, true);
  view.setUint32(12, m, true);
  let at = HEADER_BYTES;
  for (let i = 0; i < mesh.vertices.length; i++, at += 4) view.setFloat32(at, mesh.vertices[i]!, true);
  out.set(mesh.colors, at);
  at += pad4(3 * n);
  for (let i = 0; i < mesh.faces.length; i++, at += 4) view.setUint32(at, mesh.faces[i]!, true);
  out.set(mesh.marks, at);
  at += pad4(m);
  for (let i = 0; i < m; i++, at += 4) view.setFloat32(at, mesh.distances[i]!, true);
  return out;
}

/** バイト列 → 正のメッシュ。印・版・長さが合わなければ null。 */
export function decodeMeshFile(bytes: Uint8Array): MeshArrays | null {
  if (bytes.length < HEADER_BYTES || MAGIC.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) !== MESH_FILE_VERSION) return null;
  const n = view.getUint32(8, true);
  const m = view.getUint32(12, true);
  if (bytes.length !== meshFileBytes(n, m)) return null;
  let at = HEADER_BYTES;
  const vertices = new Float32Array(3 * n);
  for (let i = 0; i < vertices.length; i++, at += 4) vertices[i] = view.getFloat32(at, true);
  const colors = bytes.slice(at, at + 3 * n);
  at += pad4(3 * n);
  const faces = new Uint32Array(3 * m);
  for (let i = 0; i < faces.length; i++, at += 4) faces[i] = view.getUint32(at, true);
  const marks = bytes.slice(at, at + m);
  at += pad4(m);
  const distances = new Float32Array(m);
  for (let i = 0; i < m; i++, at += 4) distances[i] = view.getFloat32(at, true);
  return { vertices, colors, faces, marks, distances };
}

/** mesh.svf を書く(同じフォルダの一時のファイルへ書いてから置き換える)。 */
export async function writeMeshFile(path: string, mesh: MeshArrays): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tmp, encodeMeshFile(mesh));
    await rename(tmp, path);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw e;
  }
}

/** mesh.svf を読む。形が合わなければ例外(作業の置き場は自分が書いたものだけなので、壊れていれば実行の失敗)。 */
export async function readMeshFile(path: string): Promise<MeshArrays> {
  const mesh = decodeMeshFile(new Uint8Array(await readFile(path)));
  if (mesh === null) throw new Error('mesh.svf の形が合わない');
  return mesh;
}

// ---- 削った面を除く作り直し(§17.4.4) ----

/**
 * 削った面を除き、残った面の順を保ち、使われる頂点だけを元の番号の小さい順に振り直す。印・距離・指摘の面の番号を同じ写しで付け替え、
 * 面が全部消えた指摘は列から除く。deleted は面の番号(範囲の外と重なりは無視する)。
 */
export function compactMesh(mesh: MeshArrays, deleted: readonly number[], pointed: readonly MeshPointedFaces[]): { mesh: MeshArrays; pointed: MeshPointedFaces[] } {
  const m = mesh.faces.length / 3;
  const n = mesh.vertices.length / 3;
  const drop = new Uint8Array(m);
  for (const f of deleted) if (Number.isInteger(f) && f >= 0 && f < m) drop[f] = 1;
  const faceMap = new Int32Array(m).fill(-1);
  let kept = 0;
  for (let f = 0; f < m; f++) if (drop[f] === 0) faceMap[f] = kept++;
  const used = new Uint8Array(n);
  for (let f = 0; f < m; f++) {
    if (drop[f] === 1) continue;
    for (let k = 0; k < 3; k++) used[mesh.faces[3 * f + k]!] = 1;
  }
  const vertexMap = new Int32Array(n).fill(-1);
  let vn = 0;
  for (let v = 0; v < n; v++) if (used[v] === 1) vertexMap[v] = vn++;
  const vertices = new Float32Array(3 * vn);
  const colors = new Uint8Array(3 * vn);
  for (let v = 0; v < n; v++) {
    const to = vertexMap[v]!;
    if (to < 0) continue;
    vertices.set(mesh.vertices.subarray(3 * v, 3 * v + 3), 3 * to);
    colors.set(mesh.colors.subarray(3 * v, 3 * v + 3), 3 * to);
  }
  const faces = new Uint32Array(3 * kept);
  const marks = new Uint8Array(kept);
  const distances = new Float32Array(kept);
  for (let f = 0; f < m; f++) {
    const to = faceMap[f]!;
    if (to < 0) continue;
    for (let k = 0; k < 3; k++) faces[3 * to + k] = vertexMap[mesh.faces[3 * f + k]!]!;
    marks[to] = mesh.marks[f]!;
    distances[to] = mesh.distances[f]!;
  }
  const out: MeshPointedFaces[] = [];
  for (const p of pointed) {
    const faceList = p.faces.filter((f) => f >= 0 && f < m && faceMap[f]! >= 0).map((f) => faceMap[f]!);
    if (faceList.length > 0) out.push({ id: p.id, faces: faceList });
  }
  return { mesh: { vertices, colors, faces, marks, distances }, pointed: out };
}

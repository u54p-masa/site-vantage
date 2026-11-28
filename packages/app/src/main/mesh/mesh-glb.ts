// メッシュ化の結果の GLB の書き出しと、自分が書いた GLB の読み戻し readMeshGlb(詳細設計 §17.4.4)。
// glTF 2.0 の 1 メッシュ 1 プリミティブで、POSITION(float32)・COLOR_0(u8 の正規化 VEC4、α は 255)・添字(u32)だけを持ち、
// 法線と材質の画像を持たない。材質は基本色 白・金属 0・粗さ 1。頂点から原点を引き(§16 は箱の底面の中心で z に半分の高さを足す、
// タイル化メッシュは R の原点 (0, 0, 0)。§19.1.5)、(x, y, z) → (x, z, −y) で Y を上にする。
import type { Vec3 } from '../../shared/node-box.ts';
import type { MeshArrays } from './mesh-arrays.ts';

export type MeshGeometry = Pick<MeshArrays, 'vertices' | 'colors' | 'faces'>;

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const UNSIGNED_INT = 5125;
const GENERATOR = 'SiteVantage mesh';

const pad4 = (n: number): number => (n + 3) & ~3;

/** 箱の底面の中心(L。中心 0 の箱の z の −半分)。 */
const boxOrigin = (boxSize: Vec3): Vec3 => [0, 0, -boxSize[2] / 2];

/** GLB を書く。boxSize は記録の箱の 3 辺(底面の中心を原点にするため z の半分を使う)。 */
export function writeMeshGlb(mesh: MeshGeometry, boxSize: Vec3): Uint8Array {
  return writeMeshGlbAt(mesh, boxOrigin(boxSize));
}

/** GLB を書く。頂点から origin を引いてから軸を写す(タイル化メッシュは R の原点 (0, 0, 0)。§19.1.5)。 */
export function writeMeshGlbAt(mesh: MeshGeometry, origin: Vec3): Uint8Array {
  const n = mesh.vertices.length / 3;
  const m = mesh.faces.length / 3;
  const [ox, oy, oz] = origin;
  const posBytes = 12 * n;
  const colBytes = 4 * n;
  const idxBytes = 12 * m;
  const bin = new Uint8Array(pad4(posBytes + colBytes + idxBytes));
  const view = new DataView(bin.buffer);
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < n; v++) {
    const x = mesh.vertices[3 * v]!;
    const y = mesh.vertices[3 * v + 1]!;
    const z = mesh.vertices[3 * v + 2]!;
    // 単精度に入れてから min・max を取る(accessor の min・max は書いた値と一致させる)。
    const g = [Math.fround(x - ox), Math.fround(z - oz), Math.fround(-(y - oy))];
    for (let k = 0; k < 3; k++) {
      view.setFloat32(12 * v + 4 * k, g[k]!, true);
      min[k] = Math.min(min[k]!, g[k]!);
      max[k] = Math.max(max[k]!, g[k]!);
    }
    bin[posBytes + 4 * v] = mesh.colors[3 * v]!;
    bin[posBytes + 4 * v + 1] = mesh.colors[3 * v + 1]!;
    bin[posBytes + 4 * v + 2] = mesh.colors[3 * v + 2]!;
    bin[posBytes + 4 * v + 3] = 255;
  }
  for (let i = 0; i < 3 * m; i++) view.setUint32(posBytes + colBytes + 4 * i, mesh.faces[i]!, true);
  const json = {
    asset: { version: '2.0', generator: GENERATOR },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, indices: 2, material: 0, mode: 4 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 1 } }],
    buffers: [{ byteLength: bin.length }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes, byteLength: colBytes, target: 34962 },
      { buffer: 0, byteOffset: posBytes + colBytes, byteLength: idxBytes, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: FLOAT, count: n, type: 'VEC3', ...(n > 0 ? { min, max } : {}) },
      { bufferView: 1, componentType: UNSIGNED_BYTE, normalized: true, count: n, type: 'VEC4' },
      { bufferView: 2, componentType: UNSIGNED_INT, count: 3 * m, type: 'SCALAR' },
    ],
  };
  const text = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = pad4(text.length);
  const total = 12 + 8 + jsonLen + 8 + bin.length;
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, GLB_MAGIC, true);
  ov.setUint32(4, 2, true);
  ov.setUint32(8, total, true);
  ov.setUint32(12, jsonLen, true);
  ov.setUint32(16, CHUNK_JSON, true);
  out.set(text, 20);
  // JSON の詰めは空白(glTF の約束)。
  out.fill(0x20, 20 + text.length, 20 + jsonLen);
  ov.setUint32(20 + jsonLen, bin.length, true);
  ov.setUint32(24 + jsonLen, CHUNK_BIN, true);
  out.set(bin, 28 + jsonLen);
  return out;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const keysAre = (o: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(o);
  return own.length === keys.length && keys.every((k) => Object.hasOwn(o, k));
};

interface View {
  readonly offset: number;
  readonly length: number;
}

/**
 * 自分が書いた形の GLB だけを読み、L の頂点・色・面へ戻す。法線・画像・プリミティブの数・型が違うものは null(読めない結果)。
 * 面の頂点の番号は頂点の数の内であることも確かめる。
 */
export function readMeshGlb(glb: Uint8Array, boxSize: Vec3): MeshGeometry | null {
  return readMeshGlbAt(glb, boxOrigin(boxSize));
}

/** readMeshGlb の原点を引数で受ける形(書いたときと同じ origin を足して戻す)。 */
export function readMeshGlbAt(glb: Uint8Array, origin: Vec3): MeshGeometry | null {
  try {
    return parseGlb(glb, origin);
  } catch {
    return null;
  }
}

function parseGlb(glb: Uint8Array, origin: Vec3): MeshGeometry | null {
  if (glb.length < 28) return null;
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2 || dv.getUint32(8, true) !== glb.length) return null;
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLen + 8 > glb.length) return null;
  const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(glb.subarray(20, 20 + jsonLen)));
  const binLen = dv.getUint32(20 + jsonLen, true);
  if (dv.getUint32(24 + jsonLen, true) !== CHUNK_BIN || 28 + jsonLen + binLen !== glb.length) return null;
  const bin = glb.subarray(28 + jsonLen, 28 + jsonLen + binLen);
  if (!isRecord(json)) return null;
  // 画像・テクスチャ・サンプラを持たない。
  if (json['images'] !== undefined || json['textures'] !== undefined || json['samplers'] !== undefined) return null;
  const meshes = json['meshes'];
  if (!Array.isArray(meshes) || meshes.length !== 1 || !isRecord(meshes[0])) return null;
  const prims = meshes[0]['primitives'];
  if (!Array.isArray(prims) || prims.length !== 1 || !isRecord(prims[0])) return null;
  const prim = prims[0];
  if (prim['mode'] !== undefined && prim['mode'] !== 4) return null;
  const attrs = prim['attributes'];
  if (!isRecord(attrs) || !keysAre(attrs, ['POSITION', 'COLOR_0'])) return null;
  const accessors = json['accessors'];
  const views = json['bufferViews'];
  if (!Array.isArray(accessors) || !Array.isArray(views)) return null;
  const accessor = (i: unknown, componentType: number, type: string, normalized: boolean): { count: number; view: View } | null => {
    if (typeof i !== 'number' || !Number.isInteger(i)) return null;
    const a: unknown = accessors[i];
    if (!isRecord(a) || a['componentType'] !== componentType || a['type'] !== type || (a['normalized'] === true) !== normalized) return null;
    if (a['byteOffset'] !== undefined && a['byteOffset'] !== 0) return null;
    const count = a['count'];
    const vi = a['bufferView'];
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || typeof vi !== 'number') return null;
    const bv: unknown = views[vi];
    if (!isRecord(bv) || bv['buffer'] !== 0 || (bv['byteStride'] !== undefined && bv['byteStride'] !== null)) return null;
    const offset = typeof bv['byteOffset'] === 'number' ? bv['byteOffset'] : 0;
    const length = bv['byteLength'];
    if (typeof length !== 'number' || offset < 0 || offset + length > bin.length) return null;
    return { count, view: { offset, length } };
  };
  const pos = accessor(attrs['POSITION'], FLOAT, 'VEC3', false);
  const col = accessor(attrs['COLOR_0'], UNSIGNED_BYTE, 'VEC4', true);
  const idx = accessor(prim['indices'], UNSIGNED_INT, 'SCALAR', false);
  if (pos === null || col === null || idx === null) return null;
  const n = pos.count;
  if (col.count !== n || pos.view.length !== 12 * n || col.view.length !== 4 * n || idx.count % 3 !== 0 || idx.view.length !== 4 * idx.count) return null;
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const vertices = new Float32Array(3 * n);
  const colors = new Uint8Array(3 * n);
  for (let v = 0; v < n; v++) {
    const at = pos.view.offset + 12 * v;
    const gx = bdv.getFloat32(at, true);
    const gy = bdv.getFloat32(at + 4, true);
    const gz = bdv.getFloat32(at + 8, true);
    if (!Number.isFinite(gx) || !Number.isFinite(gy) || !Number.isFinite(gz)) return null;
    vertices[3 * v] = gx + origin[0];
    vertices[3 * v + 1] = -gz + origin[1];
    vertices[3 * v + 2] = gy + origin[2];
    const c = col.view.offset + 4 * v;
    colors[3 * v] = bin[c]!;
    colors[3 * v + 1] = bin[c + 1]!;
    colors[3 * v + 2] = bin[c + 2]!;
  }
  const faces = new Uint32Array(idx.count);
  for (let i = 0; i < idx.count; i++) {
    const f = bdv.getUint32(idx.view.offset + 4 * i, true);
    if (f >= n) return null;
    faces[i] = f;
  }
  return { vertices, colors, faces };
}

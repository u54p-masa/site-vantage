// タイルの GLB の解析(詳細設計 §19.5.4)。自分が書いた形(§17.4.4 の mesh-glb.ts: 1 メッシュ 1 プリミティブ、POSITION は float32 の VEC3、
// COLOR_0 は u8 の正規化 VEC4、添字は u32、画像を持たない)だけを受け、位置・色・添字の配列を取り出して面積の重みの頂点の法線を求める純関数。
// 位置は GLB の座標のまま(Y が上。R の (x, y, z) は (x, z, −y))。他の形・切れたバイト列は null(読めない)。worker(tile-glb.worker.ts)から呼ぶ。

const GLB_MAGIC = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const FLOAT = 5126;
const UNSIGNED_BYTE = 5121;
const UNSIGNED_INT = 5125;

/** 解いた配列。colors は頂点ごとの RGB(u8 × 3)。 */
export interface TileArrays {
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
}

/** 配列の合計のバイト数(GPU へ送る量)。 */
export const tileArraysBytes = (a: TileArrays): number => a.positions.byteLength + a.colors.byteLength + a.normals.byteLength + a.indices.byteLength;

/** transfer に渡すバッファの列。 */
export const tileArraysTransfer = (a: TileArrays): ArrayBuffer[] => [a.positions.buffer, a.colors.buffer, a.normals.buffer, a.indices.buffer] as ArrayBuffer[];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

interface Span {
  readonly count: number;
  readonly offset: number;
  readonly length: number;
}

/** 自分が書いた形の GLB だけを配列に解く。読めなければ null。 */
export function parseTileGlb(glb: Uint8Array): TileArrays | null {
  try {
    return parse(glb);
  } catch {
    return null;
  }
}

function parse(glb: Uint8Array): TileArrays | null {
  if (glb.length < 28) return null;
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2 || dv.getUint32(8, true) !== glb.length) return null;
  const jsonLen = dv.getUint32(12, true);
  if (dv.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLen + 8 > glb.length) return null;
  const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(glb.subarray(20, 20 + jsonLen)));
  const binLen = dv.getUint32(20 + jsonLen, true);
  if (dv.getUint32(24 + jsonLen, true) !== CHUNK_BIN || 28 + jsonLen + binLen !== glb.length) return null;
  const bin = glb.subarray(28 + jsonLen);
  if (!isRecord(json) || json['images'] !== undefined || json['textures'] !== undefined || json['samplers'] !== undefined) return null;
  const meshes = json['meshes'];
  if (!Array.isArray(meshes) || meshes.length !== 1 || !isRecord(meshes[0])) return null;
  const prims = meshes[0]['primitives'];
  if (!Array.isArray(prims) || prims.length !== 1 || !isRecord(prims[0])) return null;
  const prim = prims[0];
  if (prim['mode'] !== undefined && prim['mode'] !== 4) return null;
  const attrs = prim['attributes'];
  if (!isRecord(attrs) || Object.keys(attrs).length !== 2) return null;
  const accessors = json['accessors'];
  const views = json['bufferViews'];
  if (!Array.isArray(accessors) || !Array.isArray(views)) return null;
  const span = (i: unknown, componentType: number, type: string, normalized: boolean, width: number): Span | null => {
    if (typeof i !== 'number' || !Number.isInteger(i)) return null;
    const a: unknown = accessors[i];
    if (!isRecord(a) || a['componentType'] !== componentType || a['type'] !== type || (a['normalized'] === true) !== normalized) return null;
    if (a['byteOffset'] !== undefined && a['byteOffset'] !== 0) return null;
    const count = a['count'];
    const bv: unknown = views[a['bufferView'] as number];
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || !isRecord(bv) || bv['buffer'] !== 0 || bv['byteStride'] !== undefined) return null;
    const offset = bv['byteOffset'] === undefined ? 0 : bv['byteOffset'];
    const length = bv['byteLength'];
    if (typeof offset !== 'number' || typeof length !== 'number' || offset < 0 || offset % 4 !== 0 || length !== count * width || offset + length > bin.length) return null;
    return { count, offset, length };
  };
  const pos = span(attrs['POSITION'], FLOAT, 'VEC3', false, 12);
  const col = span(attrs['COLOR_0'], UNSIGNED_BYTE, 'VEC4', true, 4);
  const idx = span(prim['indices'], UNSIGNED_INT, 'SCALAR', false, 4);
  if (pos === null || col === null || idx === null || col.count !== pos.count || idx.count % 3 !== 0) return null;
  const n = pos.count;
  const bdv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const positions = new Float32Array(3 * n);
  const colors = new Uint8Array(3 * n);
  for (let v = 0; v < n; v++) {
    for (let k = 0; k < 3; k++) {
      const x = bdv.getFloat32(pos.offset + 12 * v + 4 * k, true);
      if (!Number.isFinite(x)) return null;
      positions[3 * v + k] = x;
      colors[3 * v + k] = bin[col.offset + 4 * v + k]!;
    }
  }
  const indices = new Uint32Array(idx.count);
  for (let i = 0; i < idx.count; i++) {
    const f = bdv.getUint32(idx.offset + 4 * i, true);
    if (f >= n) return null;
    indices[i] = f;
  }
  return { positions, colors, normals: vertexNormals(positions, indices), indices };
}

/** 面積の重みの頂点の法線(面の外積をそのまま足して正規化する。面積 0 だけの頂点は (0, 0, 0))。 */
export function vertexNormals(positions: Float32Array, indices: Uint32Array): Float32Array {
  const acc = new Float64Array(positions.length);
  for (let f = 0; f + 2 < indices.length; f += 3) {
    const a = indices[f]! * 3;
    const b = indices[f + 1]! * 3;
    const c = indices[f + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const o of [a, b, c]) {
      acc[o] = acc[o]! + nx;
      acc[o + 1] = acc[o + 1]! + ny;
      acc[o + 2] = acc[o + 2]! + nz;
    }
  }
  const out = new Float32Array(positions.length);
  for (let i = 0; i < out.length; i += 3) {
    const len = Math.hypot(acc[i]!, acc[i + 1]!, acc[i + 2]!);
    if (len > 0) {
      out[i] = acc[i]! / len;
      out[i + 1] = acc[i + 1]! / len;
      out[i + 2] = acc[i + 2]! / len;
    }
  }
  return out;
}

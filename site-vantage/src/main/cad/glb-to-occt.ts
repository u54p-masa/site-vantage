// GLB のバイト列を wasm の変換結果と同じ形 OcctReadResult に組み直す(詳細設計 §67.5.2)。three も Electron も知らない純関数。
// 組み立て(buildOcctGroup)はメッシュだけを読みノードの変換を見ないので、ノードの木のワールド行列を頂点と法線へ焼き込み、
// 同じメッシュを指すノードが複数あれば件数分に展開する(occt-import-js と同じ)。失敗は GlbError(kind) で投げる。
import type { OcctMeshResult, OcctNodeResult, OcctReadResult } from '../../shared/occt-result.ts';

export type GlbErrorKind = 'glbInvalid' | 'empty';

export class GlbError extends Error {
  readonly kind: GlbErrorKind;
  constructor(kind: GlbErrorKind) {
    super(kind);
    this.name = 'GlbError';
    this.kind = kind;
  }
}

const MAGIC_GLTF = 0x46546c67;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const MODE_TRIANGLES = 4;
const FLOAT = 5126;
const INDEX_BYTES: Readonly<Record<number, number>> = { 5121: 1, 5123: 2, 5125: 4 };
/** ノードの木の深さの上限(輪になった木を読まない)。 */
const MAX_DEPTH = 256;

type Json = Record<string, unknown>;
/** 列優先の 4×4 行列(glTF と同じ並び)。 */
type Mat4 = Float64Array;

const invalid = (): never => {
  throw new GlbError('glbInvalid');
};
const isPlain = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isIndex = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isNums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every((x) => typeof x === 'number' && Number.isFinite(x));
const list = (v: unknown): unknown[] => (v === undefined ? [] : Array.isArray(v) ? v : invalid());
const nameOf = (v: Json): string | undefined => (typeof v['name'] === 'string' && v['name'] !== '' ? v['name'] : undefined);

function identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r]! * b[c * 4 + k]!;
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** ノードの自分の行列(matrix か translation・rotation・scale)。 */
function localMatrix(node: Json): Mat4 {
  if (node['matrix'] !== undefined) {
    if (!isNums(node['matrix'], 16)) invalid();
    return Float64Array.from(node['matrix'] as number[]);
  }
  const t = node['translation'] === undefined ? [0, 0, 0] : isNums(node['translation'], 3) ? node['translation'] : invalid();
  const q = node['rotation'] === undefined ? [0, 0, 0, 1] : isNums(node['rotation'], 4) ? node['rotation'] : invalid();
  const s = node['scale'] === undefined ? [1, 1, 1] : isNums(node['scale'], 3) ? node['scale'] : invalid();
  const [x, y, z, w] = q as [number, number, number, number];
  const [sx, sy, sz] = s as [number, number, number];
  const m = new Float64Array(16);
  m[0] = (1 - 2 * (y * y + z * z)) * sx;
  m[1] = 2 * (x * y + z * w) * sx;
  m[2] = 2 * (x * z - y * w) * sx;
  m[4] = 2 * (x * y - z * w) * sy;
  m[5] = (1 - 2 * (x * x + z * z)) * sy;
  m[6] = 2 * (y * z + x * w) * sy;
  m[8] = 2 * (x * z + y * w) * sz;
  m[9] = 2 * (y * z - x * w) * sz;
  m[10] = (1 - 2 * (x * x + y * y)) * sz;
  const [tx, ty, tz] = t as [number, number, number];
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  m[15] = 1;
  return m;
}

/** 法線の行列(左上 3×3 の逆の転置。行優先の 9 要素)。退化していれば null。 */
function normalMatrix(m: Mat4): Float64Array | null {
  const a = m[0]!, b = m[4]!, c = m[8]!;
  const d = m[1]!, e = m[5]!, f = m[9]!;
  const g = m[2]!, h = m[6]!, i = m[10]!;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  // 逆行列の転置 = 余因子の行列 / det(行優先)。
  return Float64Array.from([
    (e * i - f * h) * inv, -(d * i - f * g) * inv, (d * h - e * g) * inv,
    -(b * i - c * h) * inv, (a * i - c * g) * inv, -(a * h - b * g) * inv,
    (b * f - c * e) * inv, -(a * f - c * d) * inv, (a * e - b * d) * inv,
  ]);
}

interface Glb {
  readonly json: Json;
  readonly bin: Uint8Array | null;
}

function parseGlb(bytes: Uint8Array): Glb {
  if (bytes.byteLength < 20) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== MAGIC_GLTF || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.byteLength) invalid();
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLength > bytes.byteLength) invalid();
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  } catch {
    invalid();
  }
  if (!isPlain(json)) invalid();
  let bin: Uint8Array | null = null;
  const next = 20 + jsonLength;
  if (next + 8 <= bytes.byteLength) {
    const binLength = view.getUint32(next, true);
    if (view.getUint32(next + 4, true) !== CHUNK_BIN || next + 8 + binLength > bytes.byteLength) invalid();
    bin = bytes.subarray(next + 8, next + 8 + binLength);
  }
  return { json: json as Json, bin };
}

class Reader {
  readonly #json: Json;
  readonly #bin: Uint8Array | null;
  readonly #accessors: unknown[];
  readonly #views: unknown[];

  constructor(glb: Glb) {
    this.#json = glb.json;
    this.#bin = glb.bin;
    this.#accessors = list(glb.json['accessors']);
    this.#views = list(glb.json['bufferViews']);
    for (const b of list(glb.json['buffers'])) {
      if (!isPlain(b) || b['uri'] !== undefined) invalid();
    }
  }

  /** accessor を数の列で読む(要素ごとに comps 個)。componentType と type を確かめる。 */
  read(index: unknown, types: readonly number[], type: 'VEC3' | 'SCALAR'): { readonly values: Float64Array; readonly componentType: number } {
    if (!isIndex(index)) invalid();
    const acc = this.#accessors[index as number];
    if (!isPlain(acc) || acc['sparse'] !== undefined || acc['type'] !== type || !isIndex(acc['count'])) invalid();
    const a = acc as Json;
    const componentType = a['componentType'] as number;
    if (!types.includes(componentType)) invalid();
    const count = a['count'] as number;
    const comps = type === 'VEC3' ? 3 : 1;
    const size = componentType === FLOAT ? 4 : INDEX_BYTES[componentType]!;
    const values = new Float64Array(count * comps);
    if (count === 0) return { values, componentType };
    const viewIndex = a['bufferView'];
    if (!isIndex(viewIndex) || this.#bin === null) invalid();
    const bv = this.#views[viewIndex as number];
    if (!isPlain(bv) || bv['buffer'] !== 0) invalid();
    const v = bv as Json;
    const viewOffset = v['byteOffset'] === undefined ? 0 : isIndex(v['byteOffset']) ? (v['byteOffset'] as number) : invalid();
    const viewLength = isIndex(v['byteLength']) ? (v['byteLength'] as number) : invalid();
    const accOffset = a['byteOffset'] === undefined ? 0 : isIndex(a['byteOffset']) ? (a['byteOffset'] as number) : invalid();
    const element = size * comps;
    const stride = v['byteStride'] === undefined ? element : isIndex(v['byteStride']) && (v['byteStride'] as number) >= element ? (v['byteStride'] as number) : invalid();
    const bin = this.#bin as Uint8Array;
    if (viewOffset + viewLength > bin.byteLength || accOffset + stride * (count - 1) + element > viewLength) invalid();
    const dv = new DataView(bin.buffer, bin.byteOffset + viewOffset + accOffset, viewLength - accOffset);
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < comps; c++) {
        const at = i * stride + c * size;
        values[i * comps + c] = componentType === FLOAT ? dv.getFloat32(at, true) : size === 1 ? dv.getUint8(at) : size === 2 ? dv.getUint16(at, true) : dv.getUint32(at, true);
      }
    }
    return { values, componentType };
  }

  get json(): Json {
    return this.#json;
  }
}

interface Primitive {
  readonly position: Float64Array;
  readonly normal: Float64Array | null;
  readonly index: Float64Array;
  readonly color: [number, number, number] | undefined;
}

function colorOf(json: Json, material: unknown): [number, number, number] | undefined {
  if (material === undefined) return undefined;
  if (!isIndex(material)) invalid();
  const m = list(json['materials'])[material as number];
  if (!isPlain(m)) invalid();
  const pbr = (m as Json)['pbrMetallicRoughness'];
  const factor = isPlain(pbr) ? pbr['baseColorFactor'] : undefined;
  // glTF の既定の baseColorFactor は白。
  if (factor === undefined) return [1, 1, 1];
  if (!isNums(factor, 4)) invalid();
  const [r, g, b] = factor as number[];
  return [r!, g!, b!];
}

function readPrimitives(reader: Reader, mesh: Json): Primitive[] {
  const out: Primitive[] = [];
  for (const p of list(mesh['primitives'])) {
    if (!isPlain(p)) invalid();
    const prim = p as Json;
    if ((prim['mode'] ?? MODE_TRIANGLES) !== MODE_TRIANGLES) continue;
    const attrs = prim['attributes'];
    if (!isPlain(attrs)) invalid();
    const position = reader.read((attrs as Json)['POSITION'], [FLOAT], 'VEC3').values;
    const vertices = position.length / 3;
    const normalIndex = (attrs as Json)['NORMAL'];
    const normal = normalIndex === undefined ? null : reader.read(normalIndex, [FLOAT], 'VEC3').values;
    if (normal !== null && normal.length !== position.length) invalid();
    let index: Float64Array;
    if (prim['indices'] === undefined) {
      index = new Float64Array(vertices);
      for (let i = 0; i < vertices; i++) index[i] = i;
    } else {
      index = reader.read(prim['indices'], [5121, 5123, 5125], 'SCALAR').values;
    }
    if (index.length % 3 !== 0 || index.some((i) => i >= vertices)) invalid();
    out.push({ position, normal, index, color: colorOf(reader.json, prim['material']) });
  }
  return out;
}

function sameColor(a: [number, number, number] | undefined, b: [number, number, number] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

/** 1 つのメッシュのプリミティブを 1 件にまとめ、ワールド行列を焼き込む。三角形が無ければ null。 */
function bakeMesh(primitives: readonly Primitive[], world: Mat4, name: string | undefined): OcctMeshResult | null {
  const vertexCount = primitives.reduce((n, p) => n + p.position.length / 3, 0);
  const indexCount = primitives.reduce((n, p) => n + p.index.length, 0);
  if (indexCount === 0) return null;
  const nm = normalMatrix(world);
  const withNormals = nm !== null && primitives.every((p) => p.normal !== null);
  const position = new Float32Array(vertexCount * 3);
  const normal = withNormals ? new Float32Array(vertexCount * 3) : null;
  const index = new Uint32Array(indexCount);
  const faces: { first: number; last: number; color?: [number, number, number] }[] = [];
  let v = 0;
  let k = 0;
  for (const p of primitives) {
    const n = p.position.length / 3;
    for (let i = 0; i < n; i++) {
      const x = p.position[i * 3]!, y = p.position[i * 3 + 1]!, z = p.position[i * 3 + 2]!;
      const o = (v + i) * 3;
      position[o] = world[0]! * x + world[4]! * y + world[8]! * z + world[12]!;
      position[o + 1] = world[1]! * x + world[5]! * y + world[9]! * z + world[13]!;
      position[o + 2] = world[2]! * x + world[6]! * y + world[10]! * z + world[14]!;
      if (normal !== null && nm !== null) {
        const a = p.normal![i * 3]!, b = p.normal![i * 3 + 1]!, c = p.normal![i * 3 + 2]!;
        const nx = nm[0]! * a + nm[1]! * b + nm[2]! * c;
        const ny = nm[3]! * a + nm[4]! * b + nm[5]! * c;
        const nz = nm[6]! * a + nm[7]! * b + nm[8]! * c;
        const len = Math.hypot(nx, ny, nz) || 1;
        normal[o] = nx / len;
        normal[o + 1] = ny / len;
        normal[o + 2] = nz / len;
      }
    }
    const firstTriangle = k / 3;
    for (let i = 0; i < p.index.length; i++) index[k++] = p.index[i]! + v;
    if (p.index.length > 0) faces.push({ first: firstTriangle, last: k / 3 - 1, ...(p.color === undefined ? {} : { color: p.color }) });
    v += n;
  }
  const first = primitives[0]!.color;
  const mixed = primitives.length > 1 && primitives.some((p) => !sameColor(p.color, first));
  return {
    ...(name === undefined ? {} : { name }),
    attributes: { position: { array: position }, ...(normal === null ? {} : { normal: { array: normal } }) },
    index: { array: index },
    ...(first === undefined ? {} : { color: [...first] as [number, number, number] }),
    ...(mixed ? { brep_faces: faces } : {}),
  };
}

/** GLB を OcctReadResult に組み直す。壊れた・読まない形は GlbError('glbInvalid')、三角形が 1 つも無ければ GlbError('empty')。 */
export function glbToOcct(bytes: Uint8Array): OcctReadResult {
  const glb = parseGlb(bytes);
  const json = glb.json;
  const required = json['extensionsRequired'];
  if (required !== undefined && (!Array.isArray(required) || required.length > 0)) invalid();
  const reader = new Reader(glb);
  const nodes = list(json['nodes']);
  const meshesJson = list(json['meshes']);
  const primitiveCache = new Map<number, Primitive[]>();
  const meshes: OcctMeshResult[] = [];

  const visit = (index: unknown, parent: Mat4, depth: number): OcctNodeResult => {
    if (!isIndex(index) || depth > MAX_DEPTH) invalid();
    const node = nodes[index as number];
    if (!isPlain(node)) invalid();
    const n = node as Json;
    const world = multiply(parent, localMatrix(n));
    let meshName: string | undefined;
    const own: number[] = [];
    if (n['mesh'] !== undefined) {
      if (!isIndex(n['mesh'])) invalid();
      const mesh = meshesJson[n['mesh'] as number];
      if (!isPlain(mesh)) invalid();
      meshName = nameOf(mesh as Json);
      let prims = primitiveCache.get(n['mesh'] as number);
      if (prims === undefined) {
        prims = readPrimitives(reader, mesh as Json);
        primitiveCache.set(n['mesh'] as number, prims);
      }
      const baked = bakeMesh(prims, world, meshName ?? nameOf(n));
      if (baked !== null) {
        own.push(meshes.length);
        meshes.push(baked);
      }
    }
    const name = nameOf(n) ?? meshName;
    const children = list(n['children']).map((c) => visit(c, world, depth + 1));
    return { ...(name === undefined ? {} : { name }), meshes: own, children };
  };

  const scenes = list(json['scenes']);
  const sceneIndex = json['scene'] === undefined ? 0 : json['scene'];
  if (!isIndex(sceneIndex)) invalid();
  const scene = scenes[sceneIndex as number];
  if (scene !== undefined && !isPlain(scene)) invalid();
  const sceneJson = (scene ?? {}) as Json;
  const children = list(sceneJson['nodes']).map((c) => visit(c, identity(), 0));
  if (meshes.every((m) => m.index.array.length === 0)) throw new GlbError('empty');
  return { success: true, root: { name: nameOf(sceneJson) ?? 'root', meshes: [], children }, meshes };
}

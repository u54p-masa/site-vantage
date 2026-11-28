// オブジェクトのメッシュの取り出しとまとめ(詳細設計 §20.5.3、機能設計 §19.8.5)。GLB(詳細設計 §20.2.3 の形)を GLTFLoader で解き、唯一のメッシュから
// 頂点・色(RGB)・添字を取り出し、glTF の (x, y, z) をサイトの (x, −z, y) に戻して外接箱の中心を足し、層の原点からの float32 にする。添字の順は変えない
// (印の面の順と合わせるため)。確認の状態ごとのまとめと、印の面の選び markFaces を持つ。描く three の Mesh は作らない(bim-object-layer.ts が作る)。
import type { BufferAttribute, Mesh, Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BimState, Vec3Tuple } from '../../shared/bim-api.ts';
import { BIM_MARK_BITS, type BimMarks, type BimObject } from '../../shared/bim-object-api.ts';

/** GLB の中身(glTF の座標のまま。色は RGB の 0〜255)。 */
export interface ObjectGeometry {
  /** glTF の (x, y, z)(外接箱の中心からの相対、Y が上)。 */
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
  readonly indices: Uint32Array;
  readonly faces: number;
}

/** 層に置くメッシュ(層の原点からの float32 のサイトの軸の頂点)。 */
export interface ObjectMesh {
  readonly id: string;
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
  readonly indices: Uint32Array;
  readonly faces: number;
}

/** 解いたシーンから唯一のメッシュの配列を取り出す。メッシュが無い・頂点の位置が無ければ null。色の 4 成分目は捨てる。 */
export function geometryOf(root: Object3D): ObjectGeometry | null {
  let found: Mesh | null = null;
  root.traverse((o) => {
    if (found === null && (o as Mesh).isMesh === true) found = o as Mesh;
  });
  if (found === null) return null;
  const geometry = (found as Mesh).geometry;
  // 属性は塊を共有した(byteStride のある)形でもありうるので、要素ごとに getX・getY・getZ で読む。
  const pos = geometry.getAttribute('position') as BufferAttribute | undefined;
  if (pos === undefined || pos.itemSize !== 3) return null;
  const n = pos.count;
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    positions[i * 3] = pos.getX(i);
    positions[i * 3 + 1] = pos.getY(i);
    positions[i * 3 + 2] = pos.getZ(i);
  }
  const col = geometry.getAttribute('color') as BufferAttribute | undefined;
  const colors = new Uint8Array(n * 3);
  if (col !== undefined) {
    // 正規化した 8 ビット(getX は 0〜1 を返す)と浮動小数(0〜1)は 255 倍する。4 成分目は捨てる。
    const a = col.array as ArrayLike<number>;
    const scale = col.normalized || !(a instanceof Uint8Array || a instanceof Uint8ClampedArray) ? 255 : 1;
    for (let i = 0; i < n; i++) {
      colors[i * 3] = Math.round(col.getX(i) * scale);
      colors[i * 3 + 1] = Math.round(col.getY(i) * scale);
      colors[i * 3 + 2] = Math.round(col.getZ(i) * scale);
    }
  }
  const index = geometry.getIndex();
  const indices = index === null ? Uint32Array.from({ length: n }, (_, i) => i) : Uint32Array.from(index.array as ArrayLike<number>);
  return { positions, colors, indices, faces: Math.floor(indices.length / 3) };
}

/** GLB のバイト列を解く(解けなければ null)。 */
export async function decodeObjectGlb(bytes: Uint8Array): Promise<ObjectGeometry | null> {
  try {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const gltf = await new GLTFLoader().parseAsync(buffer, '');
    return geometryOf(gltf.scene);
  } catch {
    return null;
  }
}

/** glTF の頂点をサイトの軸に戻し、外接箱の中心を足して層の原点からの float32 にする(中心 − 原点を倍精度で先に求める)。 */
export function placeGeometry(id: string, g: ObjectGeometry, center: Vec3Tuple, layerOrigin: Vec3Tuple): ObjectMesh {
  const dx = center[0] - layerOrigin[0];
  const dy = center[1] - layerOrigin[1];
  const dz = center[2] - layerOrigin[2];
  const p = g.positions;
  const out = new Float32Array(p.length);
  for (let i = 0; i + 2 < p.length; i += 3) {
    out[i] = p[i]! + dx;
    out[i + 1] = -p[i + 2]! + dy;
    out[i + 2] = p[i + 1]! + dz;
  }
  return { id, positions: out, colors: g.colors, indices: g.indices, faces: g.faces };
}

/** 層の原点: 外接箱の中心の外接箱の中心を 1 m に丸めた点(§18.5.4 と同じ考え方)。オブジェクトが無ければ (0, 0, 0)。 */
export function layerOriginOf(objects: readonly Pick<BimObject, 'box'>[]): Vec3Tuple {
  if (objects.length === 0) return [0, 0, 0];
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const { box } of objects) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k]!, box.center[k]! - box.size[k]! / 2);
      hi[k] = Math.max(hi[k]!, box.center[k]! + box.size[k]! / 2);
    }
  }
  return [Math.round((lo[0]! + hi[0]!) / 2), Math.round((lo[1]! + hi[1]!) / 2), Math.round((lo[2]! + hi[2]!) / 2)];
}

/** まとめた 1 つの形(頂点・色・添字を連ねたもの)。 */
export interface ObjectGroupMesh {
  readonly ids: readonly string[];
  readonly positions: Float32Array;
  readonly colors: Uint8Array;
  readonly indices: Uint32Array;
  readonly triangles: number;
}

export function mergeMeshes(meshes: readonly ObjectMesh[]): ObjectGroupMesh {
  let nv = 0;
  let ni = 0;
  for (const m of meshes) {
    nv += m.positions.length / 3;
    ni += m.indices.length;
  }
  const positions = new Float32Array(nv * 3);
  const colors = new Uint8Array(nv * 3);
  const indices = new Uint32Array(ni);
  let v = 0;
  let i = 0;
  for (const m of meshes) {
    positions.set(m.positions, v * 3);
    colors.set(m.colors.subarray(0, m.positions.length), v * 3);
    for (let k = 0; k < m.indices.length; k++) indices[i + k] = m.indices[k]! + v;
    v += m.positions.length / 3;
    i += m.indices.length;
  }
  return { ids: meshes.map((m) => m.id), positions, colors, indices, triangles: ni / 3 };
}

export type ObjectGroupKind = 'candidate' | 'confirmed' | 'rejected';
const groupOf = (s: BimState): ObjectGroupKind => (s === 'candidate' ? 'candidate' : s === 'rejected' ? 'rejected' : 'confirmed');

/** 確認の状態ごとのまとめ(候補・確定(承認と人が直した)・却下)。選んだもの・形を読めないもの・メッシュの無いものは入れない。 */
export function objectGroups(
  objects: readonly Pick<BimObject, 'id' | 'state'>[],
  meshes: ReadonlyMap<string, ObjectMesh>,
  selected: string | null,
  unreadable: ReadonlySet<string>,
): Record<ObjectGroupKind, ObjectGroupMesh> {
  const lists: Record<ObjectGroupKind, ObjectMesh[]> = { candidate: [], confirmed: [], rejected: [] };
  for (const o of objects) {
    if (o.id === selected || unreadable.has(o.id)) continue;
    const m = meshes.get(o.id);
    if (m !== undefined) lists[groupOf(o.state)].push(m);
  }
  return { candidate: mergeMeshes(lists.candidate), confirmed: mergeMeshes(lists.confirmed), rejected: mergeMeshes(lists.rejected) };
}

export type ObjectMarkKind = keyof typeof BIM_MARK_BITS;
/** 印の種類の並び(機能設計 §16.8.4 の表の順。後のものほど上に出す)。 */
export const OBJECT_MARK_KINDS: readonly ObjectMarkKind[] = ['far', 'filled', 'suspect'];
export type ObjectMarkSwitch = Readonly<Record<ObjectMarkKind, boolean>>;
export const ALL_MARKS_OFF: ObjectMarkSwitch = { far: false, filled: false, suspect: false };

/** 入にした種類の印の面を色ごとの添字の列にする。1 つの面に複数の印があるときは表の下の行(入のもののうち最後)の色だけを採る。 */
export function markFaces(marks: Pick<BimMarks, 'flags'>, enabled: ObjectMarkSwitch, indices: Uint32Array): Record<ObjectMarkKind, Uint32Array> {
  const lists: Record<ObjectMarkKind, number[]> = { far: [], filled: [], suspect: [] };
  const faces = Math.min(marks.flags.length, Math.floor(indices.length / 3));
  for (let f = 0; f < faces; f++) {
    const bits = marks.flags[f]!;
    let pick: ObjectMarkKind | null = null;
    for (const k of OBJECT_MARK_KINDS) if (enabled[k] && (bits & BIM_MARK_BITS[k]) !== 0) pick = k;
    if (pick !== null) lists[pick].push(indices[f * 3]!, indices[f * 3 + 1]!, indices[f * 3 + 2]!);
  }
  return { far: Uint32Array.from(lists.far), filled: Uint32Array.from(lists.filled), suspect: Uint32Array.from(lists.suspect) };
}

/** 印の種類ごとの面の数(詳細の行)。 */
export function markCounts(marks: Pick<BimMarks, 'flags'>): Record<ObjectMarkKind, number> {
  const out: Record<ObjectMarkKind, number> = { far: 0, filled: 0, suspect: 0 };
  for (const b of marks.flags) for (const k of OBJECT_MARK_KINDS) if ((b & BIM_MARK_BITS[k]) !== 0) out[k]++;
  return out;
}

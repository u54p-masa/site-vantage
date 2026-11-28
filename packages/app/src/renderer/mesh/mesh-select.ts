// 面の隣接と、つながった面の選び(詳細設計 §17.5.5、機能設計 §16.8.6)。メッシュの worker の中で使う純関数。
// 隣接は辺(頂点の番号の組)を共有する面で、3 つ以上の面が共有する辺もそのすべてを互いに隣とする。頂点だけを共有する面は隣でない。
// 選びは当たった面から幅優先でたどり、当たった面との法線の差が 20° 以内で、面の重心が当たった点から 2 m 以内の面を集める。削った面はたどらない。
import type { Vec3 } from '../../shared/node-box.ts';

/** 法線の差の上限(度)と、当たった点からの距離の上限(m)。§17.9。 */
export const SELECT_ANGLE_DEG = 20;
export const SELECT_DISTANCE_M = 2;

/** 面ごとの隣の面(CSR の形。面 f の隣は neighbors[offsets[f] .. offsets[f + 1]))。 */
export interface FaceAdjacency {
  readonly offsets: Uint32Array;
  readonly neighbors: Uint32Array;
}

/** 面の隣接を作る。faces は u32 × 3 × 面の数。 */
export function buildAdjacency(faces: Uint32Array): FaceAdjacency {
  const m = faces.length / 3;
  const edges = new Map<string, number[]>();
  for (let f = 0; f < m; f++) {
    for (let e = 0; e < 3; e++) {
      const a = faces[f * 3 + e]!;
      const b = faces[f * 3 + ((e + 1) % 3)]!;
      if (a === b) continue;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      const list = edges.get(key);
      if (list === undefined) edges.set(key, [f]);
      else if (list[list.length - 1] !== f) list.push(f);
    }
  }
  const sets: Set<number>[] = Array.from({ length: m }, () => new Set<number>());
  for (const list of edges.values()) {
    if (list.length < 2) continue;
    for (const f of list) for (const g of list) if (f !== g) sets[f]!.add(g);
  }
  const offsets = new Uint32Array(m + 1);
  let total = 0;
  for (let f = 0; f < m; f++) {
    offsets[f] = total;
    total += sets[f]!.size;
  }
  offsets[m] = total;
  const neighbors = new Uint32Array(total);
  for (let f = 0; f < m; f++) neighbors.set([...sets[f]!].sort((x, y) => x - y), offsets[f]!);
  return { offsets, neighbors };
}

/** 面の単位法線(面積 0 なら null)。 */
export function faceNormal(vertices: Float32Array, faces: Uint32Array, f: number): Vec3 | null {
  const a = faces[f * 3]! * 3;
  const b = faces[f * 3 + 1]! * 3;
  const c = faces[f * 3 + 2]! * 3;
  const ux = vertices[b]! - vertices[a]!;
  const uy = vertices[b + 1]! - vertices[a + 1]!;
  const uz = vertices[b + 2]! - vertices[a + 2]!;
  const vx = vertices[c]! - vertices[a]!;
  const vy = vertices[c + 1]! - vertices[a + 1]!;
  const vz = vertices[c + 2]! - vertices[a + 2]!;
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  return len > 0 ? [nx / len, ny / len, nz / len] : null;
}

/** 面の重心。 */
export function faceCentroid(vertices: Float32Array, faces: Uint32Array, f: number): Vec3 {
  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const v = faces[f * 3 + k]! * 3;
    for (let a = 0; a < 3; a++) out[a]! += vertices[v + a]! / 3;
  }
  return [out[0]!, out[1]!, out[2]!];
}

export interface SelectInput {
  readonly vertices: Float32Array;
  readonly faces: Uint32Array;
  readonly adjacency: FaceAdjacency;
  /** 面ごとの削った印(0 以外が削った面)。 */
  readonly deleted: Uint8Array;
  /** 当たった面と当たった点(頂点と同じ座標)。 */
  readonly start: number;
  readonly hit: Vec3;
  readonly maxAngleDeg?: number;
  readonly maxDistance?: number;
}

/** つながった面の選び。当たった面が削った面なら空。戻りは面の番号の昇順。 */
export function selectConnected(input: SelectInput): number[] {
  const { vertices, faces, adjacency, deleted, start, hit } = input;
  if (deleted[start] !== 0 && deleted[start] !== undefined) return [];
  const cosMax = Math.cos(((input.maxAngleDeg ?? SELECT_ANGLE_DEG) * Math.PI) / 180);
  const dist = input.maxDistance ?? SELECT_DISTANCE_M;
  const n0 = faceNormal(vertices, faces, start);
  const seen = new Set<number>([start]);
  const out = [start];
  if (n0 === null) return out;
  const queue = [start];
  for (let q = 0; q < queue.length; q++) {
    const f = queue[q]!;
    for (let k = adjacency.offsets[f]!; k < adjacency.offsets[f + 1]!; k++) {
      const g = adjacency.neighbors[k]!;
      if (seen.has(g)) continue;
      seen.add(g);
      if (deleted[g] !== 0) continue;
      const n = faceNormal(vertices, faces, g);
      if (n === null || n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2] < cosMax) continue;
      const c = faceCentroid(vertices, faces, g);
      if (Math.hypot(c[0] - hit[0], c[1] - hit[1], c[2] - hit[2]) > dist) continue;
      out.push(g);
      queue.push(g);
    }
  }
  return out.sort((x, y) => x - y);
}

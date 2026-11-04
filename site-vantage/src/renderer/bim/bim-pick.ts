// 部材を拾う(詳細設計 §18.5.6)。表示中の部材の三角形と光線の最も手前の交点を返す。外接球で絞ってから三角形を総当たりで見る。
// 光線はサイト座標の倍精度のまま部材の origin からの相対へ移し、面の表裏を問わず当てる。奥行きは meshPickable と同じ尺度(viewDepth)。
import type { BimObject } from '../../shared/bim-object-api.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { PickHit, PickQuery, Pickable } from '../view/pick.ts';
import { viewDepth } from '../view/model3d/mesh-pick.ts';
import { type ObjectGeometry, placeGeometry } from './bim-object-mesh.ts';
import type { BimMesh } from './bim-shapes.ts';

/** 拾える部材 1 つ(層が表示中のものだけを渡す)。 */
export interface BimPickTarget {
  readonly id: string;
  /** mesh の頂点の基準(サイト座標)。 */
  readonly origin: Vec3;
  readonly mesh: Pick<BimMesh, 'positions' | 'indices'>;
}

/**
 * 表示中のオブジェクトのメッシュの三角形を拾う対象にする(詳細設計 §20.5.4)。origin は外接箱の中心で、頂点はそこからの相対。
 * 解いたメッシュの無いもの(形を読めない・まだ解いていない)は加えない。一覧で隠したものは呼び手が objects から除く。
 */
export function objectPickTargets(objects: readonly Pick<BimObject, 'id' | 'box'>[], geometries: ReadonlyMap<string, ObjectGeometry>): BimPickTarget[] {
  const out: BimPickTarget[] = [];
  for (const o of objects) {
    const g = geometries.get(o.id);
    if (g === undefined) continue;
    const placed = placeGeometry(o.id, g, o.box.center, o.box.center);
    out.push({ id: o.id, origin: o.box.center, mesh: { positions: placed.positions, indices: placed.indices } });
  }
  return out;
}

/** 拾う口が層から使う口。 */
export interface BimPickSource {
  bimPickTargets(): readonly BimPickTarget[];
}

export interface BimHit extends PickHit {
  readonly id: string;
}

/** 外接球(origin からの相対の中心と半径)。 */
function boundingSphere(positions: Float32Array): { readonly c: Vec3; readonly r: number } {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    x0 = Math.min(x0, positions[i]!);
    x1 = Math.max(x1, positions[i]!);
    y0 = Math.min(y0, positions[i + 1]!);
    y1 = Math.max(y1, positions[i + 1]!);
    z0 = Math.min(z0, positions[i + 2]!);
    z1 = Math.max(z1, positions[i + 2]!);
  }
  return { c: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], r: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
}

/** 光線 o + t·d と三角形の交わりの t(Möller–Trumbore、表裏を問わない)。当たらなければ null。 */
function intersect(o: Vec3, d: Vec3, p: Float32Array, a: number, b: number, c: number): number | null {
  const ax = p[a * 3]!;
  const ay = p[a * 3 + 1]!;
  const az = p[a * 3 + 2]!;
  const e1x = p[b * 3]! - ax;
  const e1y = p[b * 3 + 1]! - ay;
  const e1z = p[b * 3 + 2]! - az;
  const e2x = p[c * 3]! - ax;
  const e2y = p[c * 3 + 1]! - ay;
  const e2z = p[c * 3 + 2]! - az;
  const px = d[1] * e2z - d[2] * e2y;
  const py = d[2] * e2x - d[0] * e2z;
  const pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-15) return null;
  const inv = 1 / det;
  const tx = o[0] - ax;
  const ty = o[1] - ay;
  const tz = o[2] - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = ty * e1z - tz * e1y;
  const qy = tz * e1x - tx * e1z;
  const qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t >= 0 ? t : null;
}

/** 光線と表示中の部材の最も手前の交点。 */
export function pickMember(source: BimPickSource, query: PickQuery): BimHit | null {
  const d0 = query.ray.direction;
  const len = Math.hypot(d0[0], d0[1], d0[2]);
  const d: Vec3 = [d0[0] / len, d0[1] / len, d0[2] / len];
  let best: BimHit | null = null;
  for (const target of source.bimPickTargets()) {
    const o: Vec3 = [query.ray.origin[0] - target.origin[0], query.ray.origin[1] - target.origin[1], query.ray.origin[2] - target.origin[2]];
    const p = target.mesh.positions;
    const s = boundingSphere(p);
    // 球の中心から光線への距離で絞る。
    const v: Vec3 = [s.c[0] - o[0], s.c[1] - o[1], s.c[2] - o[2]];
    const along = v[0] * d[0] + v[1] * d[1] + v[2] * d[2];
    const dist2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2] - along * along;
    if (dist2 > s.r * s.r * (1 + 1e-9) + 1e-12 || (along < -s.r && v[0] * v[0] + v[1] * v[1] + v[2] * v[2] > s.r * s.r)) continue;
    const idx = target.mesh.indices;
    for (let i = 0; i + 2 < idx.length; i += 3) {
      const t = intersect(o, d, p, idx[i]!, idx[i + 1]!, idx[i + 2]!);
      if (t === null) continue;
      const point: Vec3 = [query.ray.origin[0] + d[0] * t, query.ray.origin[1] + d[1] * t, query.ray.origin[2] + d[2] * t];
      const depth = viewDepth(query.viewProjection, point);
      if (depth < query.near || (best !== null && depth >= best.depth)) continue;
      best = { point, depth, source: 'mesh', id: target.id };
    }
  }
  return best;
}

/** 層の表示中の部材から作る拾う口(詳細設計 §18.5.6)。当たりの部材の ID は pickMember で引く。 */
export function bimPickable(source: BimPickSource): Pickable {
  return {
    pick: (query) => {
      const hit = pickMember(source, query);
      return hit === null ? null : { point: hit.point, depth: hit.depth, source: hit.source };
    },
  };
}

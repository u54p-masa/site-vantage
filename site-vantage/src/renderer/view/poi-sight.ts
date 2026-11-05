// POI が見えるパノラマを選ぶ純関数(詳細設計 §39.2、機能設計 §39.3)。候補を近い順に並べ、撮影位置と POI を結ぶ線分のまわりの筒に入る
// 描いている点群の点を数えて遮りを判定する。three と DOM を持たない。
import type { Vec3 } from '../../shared/node-box.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { type DrawnNode, nodeSphere } from './pick.ts';

/** 候補にする撮影位置と POI の距離の上限(m)。 */
export const POI_JUMP_MAX_M = 30;
/** 調べる候補の数の上限。 */
export const POI_JUMP_CANDIDATES = 12;
/** 線分のまわりの筒の半径(m)。 */
export const SIGHT_TUBE_M = 0.2;
/** 撮影位置から数えない長さ(m。撮影者と三脚)。 */
export const SIGHT_SKIP_FROM_M = 0.3;
/** POI の手前で数えない長さ(m。POI が付いている物の面)。 */
export const SIGHT_SKIP_TO_M = 0.5;
/** 遮られているとみなす点の数。 */
export const SIGHT_BLOCK_POINTS = 3;

export type SightVerdict = 'clear' | 'blocked' | 'unknown';
export type SightNode = Pick<DrawnNode, 'transform' | 'box' | 'min' | 'count' | 'positions'>;
type PanoLike = Pick<ViewPano, 'imageId' | 'position'>;

const distance = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** 撮影位置と poi の 3 次元の距離が上限以内のものを、近い順(同じなら画像 ID の小さい順)に上限の数まで。入力は変えない。 */
export function poiPanoCandidates<T extends PanoLike>(panos: readonly T[], poi: Vec3): T[] {
  return panos
    .map((p) => ({ p, d: distance(p.position, poi) }))
    .filter((x) => x.d <= POI_JUMP_MAX_M)
    .sort((a, b) => a.d - b.d || a.p.imageId - b.p.imageId)
    .slice(0, POI_JUMP_CANDIDATES)
    .map((x) => x.p);
}

/** 点 c と線分 from + t·u(0 ≤ t ≤ length)の距離。 */
function segmentDistance(c: Vec3, from: Vec3, u: Vec3, length: number): number {
  const t = Math.max(0, Math.min(length, (c[0] - from[0]) * u[0] + (c[1] - from[1]) * u[1] + (c[2] - from[2]) * u[2]));
  return Math.hypot(c[0] - from[0] - t * u[0], c[1] - from[1] - t * u[1], c[2] - from[2] - t * u[2]);
}

/**
 * 線分 from → to の遮り。筒の中(端の除きの外)の点が SIGHT_BLOCK_POINTS 以上で blocked。線分に届くノードが 1 つも無ければ unknown。
 * 数える区間の無い短い線分は clear。
 */
export function sightLine(nodes: readonly SightNode[], from: Vec3, to: Vec3): SightVerdict {
  const length = distance(from, to);
  const lo = SIGHT_SKIP_FROM_M;
  const hi = length - SIGHT_SKIP_TO_M;
  if (hi <= lo) return 'clear';
  const u: Vec3 = [(to[0] - from[0]) / length, (to[1] - from[1]) / length, (to[2] - from[2]) / length];
  const r2 = SIGHT_TUBE_M * SIGHT_TUBE_M;
  let near = false;
  let count = 0;
  for (const node of nodes) {
    const sphere = nodeSphere(node);
    if (segmentDistance(sphere.center, from, u, length) > sphere.radius + SIGHT_TUBE_M) continue;
    near = true;
    const m = node.transform;
    const pos = node.positions;
    const [mx, my, mz] = node.min;
    for (let i = 0; i < node.count; i++) {
      const x = pos[i * 3]! + mx;
      const y = pos[i * 3 + 1]! + my;
      const z = pos[i * 3 + 2]! + mz;
      const dx = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! - from[0];
      const dy = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! - from[1];
      const dz = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! - from[2];
      const t = dx * u[0] + dy * u[1] + dz * u[2];
      if (t < lo || t > hi) continue;
      const px = dx - t * u[0];
      const py = dy - t * u[1];
      const pz = dz - t * u[2];
      if (px * px + py * py + pz * pz > r2) continue;
      if (++count >= SIGHT_BLOCK_POINTS) return 'blocked';
    }
  }
  return near ? 'clear' : 'unknown';
}

/** 近い順に判定し、blocked でない最初のパノラマ(判定と組)。無ければ null。見つけた後は judge を呼ばない。 */
export function choosePoiPano<T extends PanoLike>(panos: readonly T[], poi: Vec3, judge: (from: Vec3, to: Vec3) => SightVerdict): { readonly pano: T; readonly verdict: 'clear' | 'unknown' } | null {
  for (const pano of poiPanoCandidates(panos, poi)) {
    const verdict = judge(pano.position, poi);
    if (verdict !== 'blocked') return { pano, verdict };
  }
  return null;
}

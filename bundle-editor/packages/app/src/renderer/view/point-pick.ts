// 床の点(詳細設計 §4.27・機能設計 §2.18)。押した位置から画面で 6 px 以内に描いている点のうち、カメラに最も近い点を取る。
// 階を選んでいれば、その範囲の外の点(描いていない点)は拾わない。見るのは今描いているノードのうち、ノードの箱(の外接球)が押した画素の視線の円錐に交わるものだけ(交わらないノードの点は読まない)。
import { Matrix4, Vector3, type PerspectiveCamera } from 'three';
import type { Vec3 } from '../../shared/pano-geometry.ts';

/** 床の点を取る半径(画面の px)。 */
export const PICK_RADIUS_PX = 6;

/** 描いているノード 1 つ。点の位置は positions(float32 の xyz)+ offset(ノードの箱の最小の角)をデータセット座標とし、matrix でサイトへ移す。 */
export interface PickNode {
  /** サイト座標のノードの箱。 */
  readonly box: { readonly min: Vec3; readonly max: Vec3 };
  readonly offset: Vec3;
  /** データセット → サイト(site_transform)。 */
  readonly matrix: Matrix4;
  readonly positions: ArrayLike<number>;
  /** 階の切り取りの範囲(サイト座標の z。下端を含み上端を含まない)。範囲の外の点は描いていないので拾わない(詳細設計 §4.23)。 */
  readonly clip?: { readonly zMin: number; readonly zMax: number } | null;
}

/**
 * cursor(画面の px。左上が原点)の床の点(サイト座標)。無ければ null。
 * camera は updateMatrixWorld 済み、width・height は描く面の大きさ(px)。
 */
export function pickFloorPoint(nodes: readonly PickNode[], camera: PerspectiveCamera, cursor: readonly [number, number], width: number, height: number, radiusPx = PICK_RADIUS_PX): Vec3 | null {
  const focal = height / 2 / Math.tan((camera.fov * Math.PI) / 360);
  const origin = camera.getWorldPosition(new Vector3());
  // 押した画素の視線(NDC から)。
  const ndc = new Vector3((cursor[0] / width) * 2 - 1, -(cursor[1] / height) * 2 + 1, 0.5).unproject(camera);
  const axis = ndc.sub(origin).normalize();
  // 円錐の半角(6 px の角に、画面の端の歪みの分の余裕を足す)。
  const half = Math.atan((radiusPx * 1.5) / focal);
  const p = new Vector3();
  const projected = new Vector3();
  let best: Vec3 | null = null;
  let bestDepth = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (!boxMayEnterCone(node.box, origin, axis, half)) continue;
    const clip = node.clip ?? null;
    const pos = node.positions;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      p.set((pos[i] as number) + node.offset[0], (pos[i + 1] as number) + node.offset[1], (pos[i + 2] as number) + node.offset[2]).applyMatrix4(node.matrix);
      if (clip !== null && (p.z < clip.zMin || p.z >= clip.zMax)) continue;
      projected.copy(p).project(camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const sx = ((projected.x + 1) / 2) * width;
      const sy = ((1 - projected.y) / 2) * height;
      if (Math.hypot(sx - cursor[0], sy - cursor[1]) > radiusPx) continue;
      const depth = p.distanceTo(origin);
      if (depth < bestDepth) {
        bestDepth = depth;
        best = [p.x, p.y, p.z];
      }
    }
  }
  return best;
}

/** 箱の外接球が視線の円錐(頂点 origin・軸 axis・半角 half)に入り得るか。 */
function boxMayEnterCone(box: PickNode['box'], origin: Vector3, axis: Vector3, half: number): boolean {
  const center = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
  const radius = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2;
  const to = center.sub(origin);
  const dist = to.length();
  if (dist <= radius) return true;
  const angle = to.angleTo(axis);
  return angle - Math.asin(Math.min(1, radius / dist)) <= half;
}

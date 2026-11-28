// 床の点・押した点(詳細設計 §4.27・§4.35・機能設計 §2.18・§2.10.9)。押した位置から画面で 6 px 以内に描いている点のうち、奥行き(視線の方向の成分)が最も小さい点を取る。
// クロップの箱の外の点と重なりの整理で消している点(描いていない点)は拾わない。見るのは今描いているノードのうち、ノードの箱(の外接球)が押した画素の視線の円錐
// (オルソは半径 6 px × 画面の 1 px の長さの円柱)に交わるものだけ(交わらないノードの点は読まない)。
import { Matrix4, OrthographicCamera, Vector3, type PerspectiveCamera } from 'three';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { OVERLAP_MARK } from '../../shared/overlap-grid.ts';
import { cropContains, type CropInverse } from './crop-box.ts';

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
  /** クロップの箱の逆の変換(箱の外の点は描いていないので拾わない。§4.34)。 */
  readonly crop?: CropInverse | null;
  /** 重なりの整理の点ごとの印(描いているものと同じ。無ければ全部出す。§4.73)。 */
  readonly marks?: ArrayLike<number> | null;
}

/**
 * cursor(画面の px。左上が原点)の床の点(サイト座標)。無ければ null。
 * camera は updateMatrixWorld 済み、width・height は描く面の大きさ(px)。
 */
export function pickFloorPoint(nodes: readonly PickNode[], camera: PerspectiveCamera | OrthographicCamera, cursor: readonly [number, number], width: number, height: number, radiusPx = PICK_RADIUS_PX): Vec3 | null {
  const ortho = camera instanceof OrthographicCamera;
  const forward = camera.getWorldDirection(new Vector3());
  const nx = (cursor[0] / width) * 2 - 1;
  const ny = -(cursor[1] / height) * 2 + 1;
  // 押した画素の視線(NDC から)。オルソは近い面の点を起点に視線の向きへ平行に進む。
  const origin = ortho ? new Vector3(nx, ny, -1).unproject(camera) : camera.getWorldPosition(new Vector3());
  const axis = ortho ? forward.clone() : new Vector3(nx, ny, 0.5).unproject(camera).sub(origin).normalize();
  const mayEnter = ortho
    ? // 円柱の半径(6 px × 画面の 1 px の長さに、同じ余裕を足す)。
      (box: PickNode['box']) => boxMayEnterCylinder(box, origin, axis, ((radiusPx * 1.5 * (camera.top - camera.bottom)) / camera.zoom / height))
    : // 円錐の半角(6 px の角に、画面の端の歪みの分の余裕を足す)。
      (box: PickNode['box']) => boxMayEnterCone(box, origin, axis, Math.atan((radiusPx * 1.5) / (height / 2 / Math.tan((camera.fov * Math.PI) / 360))));
  const p = new Vector3();
  const projected = new Vector3();
  let best: Vec3 | null = null;
  let bestDepth = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (!mayEnter(node.box)) continue;
    const crop = node.crop ?? null;
    const marks = node.marks ?? null;
    const pos = node.positions;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      if (marks !== null && marks[i / 3] === OVERLAP_MARK.drop) continue;
      p.set((pos[i] as number) + node.offset[0], (pos[i + 1] as number) + node.offset[1], (pos[i + 2] as number) + node.offset[2]).applyMatrix4(node.matrix);
      if (crop !== null && !cropContains(crop, [p.x, p.y, p.z])) continue;
      projected.copy(p).project(camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const sx = ((projected.x + 1) / 2) * width;
      const sy = ((1 - projected.y) / 2) * height;
      if (Math.hypot(sx - cursor[0], sy - cursor[1]) > radiusPx) continue;
      const depth = projected.copy(p).sub(origin).dot(forward);
      if (depth < bestDepth) {
        bestDepth = depth;
        best = [p.x, p.y, p.z];
      }
    }
  }
  return best;
}

/** 箱の外接球が視線の円柱(起点 origin・軸 axis・半径 radius。オルソの視線は平行)に入り得るか。 */
function boxMayEnterCylinder(box: PickNode['box'], origin: Vector3, axis: Vector3, radius: number): boolean {
  const center = new Vector3((box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2);
  const r = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2;
  const to = center.sub(origin);
  const along = to.dot(axis);
  const off = Math.sqrt(Math.max(0, to.lengthSq() - along * along));
  return off <= r + radius;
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

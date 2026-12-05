// 画面の px ↔ パノラマの緯度・経度(詳細設計 §73.19.4)。パノラマの局所の向きは quaternion(局所 → サイト、[w, x, y, z])。
// 緯度・経度は core の 2D マスクと同じ: 局所の方向 d = (cos lat cos lon, cos lat sin lon, sin lat)。純粋。
import { latLonOf, rotateByQuat, type Point2, type Quat } from '../../shared/be-core.ts';
import type { ViewPano } from '../../shared/viewer-api.ts';
import { projectToScreen, screenRayDir, type CloudCamera } from './cloud-camera.ts';

const DEG = Math.PI / 180;

type PanoPose = Pick<ViewPano, 'quaternion'>;

const conjugate = (q: PanoPose['quaternion']): Quat => [q[0], -q[1], -q[2], -q[3]];

/** 画面の px の視線が向くパノラマの緯度・経度(視線をサイトから局所へ回して読む。pano-surface.ts と同じ共役)。 */
export function screenToLatLon(cam: CloudCamera, pano: PanoPose, x: number, y: number, w: number, h: number): Point2 {
  const local = rotateByQuat(conjugate(pano.quaternion), screenRayDir(cam, x, y, w, h));
  const [lat, lon] = latLonOf(local);
  return [lat, lon];
}

/** 写す向きの奥行きの下限(単位の距離の点。カメラの面に近い向きは px が桁外れに大きくなるので写さない)。 */
const LAT_LON_MIN_DEPTH = 1e-3;

/**
 * パノラマの緯度・経度の方向が写る画面の px。方向だけを使う(視点からその向きの単位の距離の点を写す)。
 * カメラの後ろとカメラの面に近い向き(奥行き 1e-3 以下)、平行投影のカメラ(方向だけでは位置が決まらない)は null(§73.19.4)。
 */
export function latLonToScreen(cam: CloudCamera, pano: PanoPose, p: Point2, w: number, h: number): [number, number] | null {
  if (cam.orthoMpp !== undefined) return null;
  const lat = p[0] * DEG;
  const lon = p[1] * DEG;
  const local: [number, number, number] = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
  const d = rotateByQuat(pano.quaternion, local);
  const site: [number, number, number] = [cam.position[0] + d[0], cam.position[1] + d[1], cam.position[2] + d[2]];
  const s = projectToScreen(cam, site, w, h);
  return s.depth > LAT_LON_MIN_DEPTH ? [s.x, s.y] : null;
}

/** 撮影位置から緯度・経度の方向へ 1 m の点(サイトの座標)。PanoViewService.open の target に渡し、その向きを見る(詳細設計 §73.21.5)。 */
export function latLonTarget(pano: Pick<ViewPano, 'position' | 'quaternion'>, p: Point2): [number, number, number] {
  const lat = p[0] * DEG;
  const lon = p[1] * DEG;
  const d = rotateByQuat(pano.quaternion, [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)]);
  return [pano.position[0] + d[0], pano.position[1] + d[1], pano.position[2] + d[2]];
}

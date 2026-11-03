// 計測の試験の共通(カメラは原点から +Y を向く縦の画角 90°・200 × 200 px、焦点距離 100 px、画面の中心が (100, 100))。
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { screenRayDir } from '../../../src/renderer/view/cloud-camera.ts';
import { writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import { type DrawnNode, PICK_RADIUS_PX, type PickQuery, multiply } from '../../../src/renderer/view/pick.ts';
import { createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

/** 視点 position から +Y を向くカメラの問い。 */
export function queryAt(x: number, y: number, position: Vec3 = [0, 0, 0], over: Partial<PickQuery> = {}): PickQuery {
  const cam: CloudCamera = { position, yaw: 90, pitch: 0, fov: 90 };
  const camera = createViewCamera();
  camera.aspect = 1;
  camera.near = 0.1;
  camera.far = 1000;
  writeCloudCamera(cam, camera);
  return {
    x,
    y,
    radius: PICK_RADIUS_PX,
    width: 200,
    height: 200,
    viewProjection: multiply(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements),
    near: 0.1,
    ray: { origin: position, direction: screenRayDir(cam, x, y, 200, 200) },
    focalPx: 100,
    ...over,
  };
}

/** サイト座標の点を持つノード(S と最小の角から l を逆算する。箱は既定で点を囲む)。 */
export function nodeOf(points: readonly Vec3[], o: { transform?: number[]; min?: Vec3; box?: { min: Vec3; max: Vec3 }; toLocal?: (p: Vec3) => Vec3 } = {}): DrawnNode {
  const min = o.min ?? [0, 0, 0];
  const local = o.toLocal ?? ((p: Vec3) => p);
  const positions = new Float32Array(points.length * 3);
  points.forEach((p, i) => {
    const d = local(p);
    positions.set([d[0] - min[0], d[1] - min[1], d[2] - min[2]], i * 3);
  });
  const all = points.map(local);
  const box = o.box ?? { min: [0, 1, 2].map((a) => Math.min(...all.map((p) => p[a]!), min[a]!) - 1) as unknown as Vec3, max: [0, 1, 2].map((a) => Math.max(...all.map((p) => p[a]!)) + 1) as unknown as Vec3 };
  return { transform: o.transform ?? IDENTITY, min, box, count: points.length, positions, colors: new Uint8Array(points.length * 3).fill(200) };
}

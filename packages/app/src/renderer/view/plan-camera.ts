// 平面図の視点(詳細設計 §11.7・機能設計 §10.4.3)。真上から真下を見る平行投影で、画面の上をサイトの +y に向ける。
// 状態は中心の x・y と表示の高さ(m)だけを持つ不変の組で、操作の関数は新しい組を返す。three のカメラはこの組から毎回写す。
import { OrthographicCamera } from 'three';
import type { Box3 } from '../../shared/node-box.ts';
import { viewDirection, type CloudCamera } from './cloud-camera.ts';

export interface PlanView {
  /** 画面の中央のサイト座標。 */
  readonly cx: number;
  readonly cy: number;
  /** 画面の高さに見えるサイトの長さ(m)。 */
  readonly height: number;
}

/** 表示の高さの下限(m)。上限はサイトの箱の大きいほうの辺の 4 倍(機能設計 §10.4.3)。 */
export const PLAN_MIN_HEIGHT_M = 1;
export const PLAN_MAX_FACTOR = 4;
/** 収めるときの余白の倍率。 */
export const PLAN_FIT_MARGIN = 1.1;
/** ホイールの 1 単位あたりの拡大・縮小の指数(deltaY 100 で約 1.1 倍)。 */
export const PLAN_WHEEL_RATE = 0.001;
/** W / A / S / D の 1 秒あたりの移動(表示の高さの割合)と 1 フレームの経過時間の上限(ms)。 */
export const PLAN_KEY_RATE = 0.5;
export const PLAN_KEY_MAX_DT = 100;
/** カメラを置く高さ(サイトの箱の上端 + 1 m)・近い面(m)・遠い面の余裕(m)(§11.7)。 */
export const PLAN_CAMERA_ABOVE_M = 1;
export const PLAN_NEAR_M = 0.1;
export const PLAN_FAR_MARGIN_M = 2;

/** 表示の高さの上限(箱が無ければ下限の 1,000 倍)。 */
export function planMaxHeight(box: Box3 | null): number {
  if (box === null) return PLAN_MIN_HEIGHT_M * 1000;
  return Math.max(PLAN_MIN_HEIGHT_M, PLAN_MAX_FACTOR * Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1]));
}

export function clampPlan(v: PlanView, box: Box3 | null): PlanView {
  return { ...v, height: Math.min(planMaxHeight(box), Math.max(PLAN_MIN_HEIGHT_M, v.height)) };
}

/**
 * 計測を始めたときの平面図: 今の視点の画面の中央の光線がサイトの箱の底の高さの水平面と交わる点を中心にし(交わらなければカメラの位置の真下)、
 * 表示の高さはその点までの距離 d から 2 d tan(fov / 2) とする。
 */
export function initialPlan(cam: CloudCamera, box: Box3 | null): PlanView {
  const floor = box?.min[2] ?? 0;
  const d = viewDirection(cam);
  const p = cam.position;
  let cx = p[0];
  let cy = p[1];
  let dist = Math.abs(p[2] - floor);
  if (d[2] < 0) {
    const t = (floor - p[2]) / d[2];
    if (t > 0) {
      cx = p[0] + t * d[0];
      cy = p[1] + t * d[1];
      dist = t;
    }
  }
  const height = 2 * Math.max(dist, PLAN_MIN_HEIGHT_M / 2) * Math.tan((cam.fov * Math.PI) / 360);
  return clampPlan({ cx, cy, height }, box);
}

/** 矩形(サイト座標の x・y)を収める。aspect は幅 ÷ 高さ。margin は余白の倍率(サイトの箱の全体を表示は 1)。 */
export function fitPlanRect(rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }, aspect: number, box: Box3 | null, margin = PLAN_FIT_MARGIN): PlanView {
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;
  return clampPlan({ cx: (rect.x0 + rect.x1) / 2, cy: (rect.y0 + rect.y1) / 2, height: Math.max(h, w / Math.max(aspect, 1e-3)) * margin }, box);
}

/** 1 px の長さ(m)。 */
export function planMetersPerPx(v: PlanView, heightPx: number): number {
  return v.height / Math.max(1, heightPx);
}

/** 画面の位置(px。左上が原点)のサイト座標の x・y。 */
export function screenToPlan(v: PlanView, x: number, y: number, width: number, height: number): [number, number] {
  const m = planMetersPerPx(v, height);
  return [v.cx + (x - Math.max(1, width) / 2) * m, v.cy - (y - Math.max(1, height) / 2) * m];
}

/** サイト座標の x・y の画面の位置(px)。 */
export function planToScreen(v: PlanView, sx: number, sy: number, width: number, height: number): [number, number] {
  const m = planMetersPerPx(v, height);
  return [Math.max(1, width) / 2 + (sx - v.cx) / m, Math.max(1, height) / 2 - (sy - v.cy) / m];
}

/** 平行移動(押した位置のサイトの点がカーソルに付いてくる向き)。 */
export function panPlan(v: PlanView, dx: number, dy: number, heightPx: number): PlanView {
  const m = planMetersPerPx(v, heightPx);
  return { ...v, cx: v.cx - dx * m, cy: v.cy + dy * m };
}

/** ホイール: カーソルの位置のサイトの点を保って拡大・縮小する(deltaY が正で縮小)。 */
export function zoomPlan(v: PlanView, x: number, y: number, deltaY: number, width: number, height: number, box: Box3 | null): PlanView {
  const next = clampPlan({ ...v, height: v.height * Math.exp(deltaY * PLAN_WHEEL_RATE) }, box);
  const [sx, sy] = screenToPlan(v, x, y, width, height);
  const [nx, ny] = screenToPlan(next, x, y, width, height);
  return { ...next, cx: next.cx + (sx - nx), cy: next.cy + (sy - ny) };
}

/** W / A / S / D の平行移動(W が画面の上 = +y)。 */
export function planKeyMove(v: PlanView, keys: ReadonlySet<string>, dtMs: number): PlanView {
  let dx = 0;
  let dy = 0;
  if (keys.has('KeyW')) dy += 1;
  if (keys.has('KeyS')) dy -= 1;
  if (keys.has('KeyD')) dx += 1;
  if (keys.has('KeyA')) dx -= 1;
  const step = v.height * PLAN_KEY_RATE * (Math.min(PLAN_KEY_MAX_DT, Math.max(0, dtMs)) / 1000);
  return { ...v, cx: v.cx + dx * step, cy: v.cy + dy * step };
}

/** 平行投影のカメラ(+y を画面の上にして真下を見る)。 */
export function createPlanCamera(): OrthographicCamera {
  const camera = new OrthographicCamera(-1, 1, 1, -1, PLAN_NEAR_M, 100);
  camera.up.set(0, 1, 0);
  return camera;
}

/** three のカメラへ写す。z はサイトの箱の上端 + 1 m、far は箱の高さ + 2 m、near は 0.1 m。aspect は幅 ÷ 高さ。 */
export function writePlanCamera(v: PlanView, camera: OrthographicCamera, box: Box3 | null, aspect: number): void {
  const top = box?.max[2] ?? 0;
  const bottom = box?.min[2] ?? 0;
  const z = top + PLAN_CAMERA_ABOVE_M;
  const half = v.height / 2;
  camera.left = -half * aspect;
  camera.right = half * aspect;
  camera.top = half;
  camera.bottom = -half;
  camera.zoom = 1;
  camera.near = PLAN_NEAR_M;
  camera.far = top - bottom + PLAN_FAR_MARGIN_M;
  camera.position.set(v.cx, v.cy, z);
  camera.up.set(0, 1, 0);
  camera.lookAt(v.cx, v.cy, z - 1);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

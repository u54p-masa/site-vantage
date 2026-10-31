// 正距円筒の表示の平面の純関数(詳細設計 §2.18・§4.38・機能設計 §2.28・§4.28)。DOM・WebGL を持たない。
// 平面の座標は度で X = −経度・Y = 緯度(今の地点の cam_head 基準)。状態は中心 (xc, yc) と倍率 zoom で、画面の 1 px あたりの度は 1 / s、
// s = s1 × zoom、s1 = min(ビューの幅 / 360, ビューの高さ / 180)。xc は巡回させずに続けて持ち、描くときだけ畳んだカメラにする。
import { rotateByQuat, type Point2, type Quat, type Vec3 } from '@bundle-editor/core/geometry';
import { REGION_COUNT, regionBounds, rotateByQuatInverse, type PanoFormat } from '../../shared/pano-geometry.ts';

/** 倍率の範囲(上限は実物レビューで決め直す仮の値。詳細設計 §2.18)。 */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 16;
/** ホイール 1 刻み(deltaY 100)で倍率を変える比の指数の係数(1 刻みの比を一定にする)。 */
export const WHEEL_ZOOM_RATE = 0.0015;
/** 描くか(ビューの大きさが 0 の間は描かない。§5.36)。 */
export function drawable(view: PlaneViewSize): boolean {
  return view.width >= 1 && view.height >= 1;
}

/** ビューの大きさが 0 の間の s の下限(px / 度)。 */
export const MIN_SCALE = 1e-3;
/** 目盛の間隔(度)。 */
export const TICK_STEP_DEG = 45;
/** 描く写しのずらし量(度。窓の幅は 360° 以下なので 3 回で窓の中のすべての写しが描かれる)。 */
export const COPY_SHIFTS = [-360, 0, 360] as const;
/** 通常の表示の枠の 1 辺の点の数。 */
export const FRAME_EDGE_POINTS = 32;

export interface PlaneState {
  readonly xc: number;
  readonly yc: number;
  readonly zoom: number;
}

/** ビューの大きさ(CSS px)。 */
export interface PlaneViewSize {
  readonly width: number;
  readonly height: number;
}

/** 平面の窓(平面の座標。度)。 */
export interface PlaneWindow {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

const DEG = Math.PI / 180;

/** 経度を [−180, 180) へ畳む。 */
export function foldLon(lon: number): number {
  if (lon >= -180 && lon < 180) return lon === 0 ? 0 : lon;
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === 0 ? 0 : w;
}

/** 1 倍の s(平面がビューに収まる大きさ)。 */
export function baseScale(view: PlaneViewSize): number {
  return Math.max(MIN_SCALE, Math.min(view.width / 360, view.height / 180));
}

/** 画面の 1 px あたりの平面の長さの逆数(px / 度)。 */
export function scaleOf(state: PlaneState, view: PlaneViewSize): number {
  return baseScale(view) * state.zoom;
}

export function clampZoom(zoom: number): number {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, zoom));
}

/** yc の挟み方: 平面の高さがビュー以下なら 0、超えるなら上端・下端がビューの内側に入らない範囲。 */
export function clampYc(yc: number, s: number, height: number): number {
  if (180 * s <= height) return 0;
  const half = height / (2 * s);
  return Math.max(-90 + half, Math.min(90 - half, yc));
}

/** 倍率と yc を挟み直す(拡大・移動・ビューの大きさの変化のたび)。 */
export function clampState(state: PlaneState, view: PlaneViewSize): PlaneState {
  const zoom = clampZoom(state.zoom);
  const s = baseScale(view) * zoom;
  return { xc: state.xc, yc: clampYc(state.yc, s, view.height), zoom };
}

/** 入るときの状態: 倍率 1・yc 0・xc は通常の表示の水平の向きに合わせた値。 */
export function enterState(xc: number): PlaneState {
  return { xc, yc: 0, zoom: ZOOM_MIN };
}

/** ドラッグ(画像をつかんで動かす向き)。dx・dy は画面の px(下が正)。 */
export function dragPlane(state: PlaneState, dx: number, dy: number, view: PlaneViewSize): PlaneState {
  const s = scaleOf(state, view);
  return clampState({ xc: state.xc - dx / s, yc: state.yc + dy / s, zoom: state.zoom }, view);
}

/** ホイール: カーソルの下の平面の点を動かさずに倍率を変える(deltaY が正で縮小)。 */
export function zoomAt(state: PlaneState, view: PlaneViewSize, px: number, py: number, deltaY: number): PlaneState {
  const zoom = clampZoom(state.zoom * Math.exp(-deltaY * WHEEL_ZOOM_RATE));
  const s0 = scaleOf(state, view);
  const x = state.xc + (px - view.width / 2) / s0;
  const y = state.yc - (py - view.height / 2) / s0;
  const s1 = baseScale(view) * zoom;
  return clampState({ xc: x - (px - view.width / 2) / s1, yc: y + (py - view.height / 2) / s1, zoom }, view);
}

/** 見えている窓: 横は xc ± min(幅 / 2s, 180)、縦は yc ± min(高さ / 2s, 90)。 */
export function planeWindow(state: PlaneState, view: PlaneViewSize): PlaneWindow {
  const s = scaleOf(state, view);
  const hw = Math.min(view.width / (2 * s), 180);
  const hh = Math.min(view.height / (2 * s), 90);
  return { xMin: state.xc - hw, xMax: state.xc + hw, yMin: state.yc - hh, yMax: state.yc + hh };
}

/** 画面の px → 平面の座標(窓の外は null)。 */
export function screenToPlane(state: PlaneState, view: PlaneViewSize, px: number, py: number): readonly [number, number] | null {
  const s = scaleOf(state, view);
  const x = state.xc + (px - view.width / 2) / s;
  const y = state.yc - (py - view.height / 2) / s;
  const w = planeWindow(state, view);
  if (x < w.xMin || x > w.xMax || y < w.yMin || y > w.yMax) return null;
  return [x, y];
}

/** 平面の座標 → [緯度, 続けた経度]。 */
export function planeToLatLon(x: number, y: number): Point2 {
  return [y, x === 0 ? 0 : -x];
}

/** 画面の px → [緯度, 続けた経度](窓の外は null)。 */
export function screenToLatLon(state: PlaneState, view: PlaneViewSize, px: number, py: number): Point2 | null {
  const p = screenToPlane(state, view, px, py);
  return p === null ? null : planeToLatLon(p[0], p[1]);
}

/** [緯度, 経度] → 画面の px。窓の中で xc に最も近い写しを採る(窓の外なら null)。 */
export function latLonToScreen(state: PlaneState, view: PlaneViewSize, lat: number, lon: number): readonly [number, number] | null {
  const s = scaleOf(state, view);
  const x0 = -lon;
  const x = x0 + 360 * Math.round((state.xc - x0) / 360);
  const w = planeWindow(state, view);
  if (x < w.xMin || x > w.xMax || lat < w.yMin || lat > w.yMax) return null;
  return [view.width / 2 + (x - state.xc) * s, view.height / 2 - (lat - state.yc) * s];
}

/** 畳んだカメラの位置とずらし量 R(R = xc − xc を [−180, 180) へ畳んだ値)。 */
export function foldedCamera(state: PlaneState): { readonly x: number; readonly y: number; readonly r: number } {
  const folded = foldLon(state.xc);
  return { x: folded, y: state.yc, r: state.xc - folded };
}

/** 正射影のカメラの左右上下(カメラの位置からの度)。 */
export function cameraFrustum(view: PlaneViewSize, s: number): { readonly left: number; readonly right: number; readonly top: number; readonly bottom: number } {
  const hw = view.width / (2 * s);
  const hh = view.height / (2 * s);
  return { left: -hw, right: hw, top: hh, bottom: -hh };
}

/** scissor の矩形(窓とビューの交わり。左下を原点とする CSS px。three の setScissor の向き)。 */
export function scissorRect(state: PlaneState, view: PlaneViewSize): { readonly x: number; readonly y: number; readonly width: number; readonly height: number } {
  const s = scaleOf(state, view);
  const w = planeWindow(state, view);
  const left = Math.max(0, view.width / 2 + (w.xMin - state.xc) * s);
  const right = Math.min(view.width, view.width / 2 + (w.xMax - state.xc) * s);
  const top = Math.max(0, view.height / 2 - (w.yMax - state.yc) * s);
  const bottom = Math.min(view.height, view.height / 2 - (w.yMin - state.yc) * s);
  return { x: left, y: view.height - bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export interface PlaneTicks {
  /** 経度の目盛(値は [−180, 180) に畳んだ経度、x は画面の px)。 */
  readonly lon: readonly { readonly value: number; readonly x: number }[];
  /** 緯度の目盛(y は画面の px)。 */
  readonly lat: readonly { readonly value: number; readonly y: number }[];
  /** 経度の目盛を並べる縁(平面の上端の画面の y。ビューの外ならビューの縁へ寄せる)。 */
  readonly top: number;
  /** 緯度の目盛を並べる縁(窓の左端の画面の x。ビューの外ならビューの縁へ寄せる)。 */
  readonly left: number;
}

/** 目盛(経度・緯度 45° おき)。 */
export function planeTicks(state: PlaneState, view: PlaneViewSize): PlaneTicks {
  const s = scaleOf(state, view);
  const w = planeWindow(state, view);
  const sx = (x: number): number => view.width / 2 + (x - state.xc) * s;
  const sy = (y: number): number => view.height / 2 - (y - state.yc) * s;
  const lon: { value: number; x: number }[] = [];
  for (let x = Math.ceil(w.xMin / TICK_STEP_DEG) * TICK_STEP_DEG; x <= w.xMax + 1e-9; x += TICK_STEP_DEG) lon.push({ value: foldLon(-x), x: sx(x) });
  const lat: { value: number; y: number }[] = [];
  for (let y = 90; y >= -90; y -= TICK_STEP_DEG) if (y >= w.yMin - 1e-9 && y <= w.yMax + 1e-9) lat.push({ value: y, y: sy(y) });
  return { lon, lat, top: Math.max(0, Math.min(view.height, sy(90))), left: Math.max(0, Math.min(view.width, sx(w.xMin))) };
}

/** 目盛・読み値の度の書き方(正に +、負に −、±180 は符号なしの 180°)。digits は小数の桁。 */
export function formatDeg(value: number, digits = 0): string {
  const v = Number(value.toFixed(digits));
  if (Math.abs(Math.abs(v) - 180) < 1e-9) return `${(180).toFixed(digits)}°`;
  if (v === 0) return `${(0).toFixed(digits)}°`;
  return `${v > 0 ? '+' : '−'}${Math.abs(v).toFixed(digits)}°`;
}

/** 倍率の書き方(小数 1 桁。整数なら小数を付けない)。 */
export function formatZoom(zoom: number): string {
  return String(Number(zoom.toFixed(1)));
}

/** 段 level のタイルの幅(最下段の幅 × 2^level)の、1° あたりの画素(正距円筒 8 × 幅 / 360、キューブは面の中央の値 幅 × π / 180)。 */
export function pixelsPerDegree(format: PanoFormat, tileWidth: number): number {
  return format === 'equirect' ? (8 * tileWidth) / 360 : (tileWidth * Math.PI) / 180;
}

/**
 * 読む段: 画面の 1 物理 px あたりの度(1 / (s × 画素比))に見合う最も浅い段。どの段も足りなければ最上段(詳細設計 §4.38)。
 * bottomWidth は最下段のタイルの幅、levelCount は段の数。
 */
export function readLevel(format: PanoFormat, s: number, pixelRatio: number, bottomWidth: number, levelCount: number): number {
  // 浮動小数の誤差で、ちょうど見合う倍率を 1 つ上の段へ落とさない(相対 1e-12 の余裕)。
  const need = s * pixelRatio * (1 - 1e-12);
  for (let level = 0; level < levelCount; level++) {
    if (pixelsPerDegree(format, bottomWidth * 2 ** level) >= need) return level;
  }
  return levelCount - 1;
}

/** 見えている区画: 外接の長方形(±360 の写しを含む)が窓と交わる区画を、長方形の中心と窓の中心の近い順(同じなら番号の順)に返す。 */
export function visiblePlaneRegions(format: PanoFormat, state: PlaneState, view: PlaneViewSize): number[] {
  const w = planeWindow(state, view);
  const cx = (w.xMin + w.xMax) / 2;
  const cy = (w.yMin + w.yMax) / 2;
  const picked: { m: number; d: number }[] = [];
  for (let m = 0; m < REGION_COUNT[format]; m++) {
    const b = regionBounds(format, m);
    if (b.latMax < w.yMin || b.latMin > w.yMax) continue;
    const x0 = -b.lonMax;
    const x1 = -b.lonMin;
    let best = Number.POSITIVE_INFINITY;
    for (const k of [-720, -360, 0, 360, 720]) {
      if (x1 + k < w.xMin || x0 + k > w.xMax) continue;
      best = Math.min(best, Math.hypot((x0 + x1) / 2 + k - cx, (b.latMin + b.latMax) / 2 - cy));
    }
    if (best < Number.POSITIVE_INFINITY) picked.push({ m, d: best });
  }
  picked.sort((a, b) => a.d - b.d || a.m - b.m);
  return picked.map((p) => p.m);
}

/** 外接の X の中点を [−180, 180) へ寄せる 360° の倍数。 */
export function centerShift(xMin: number, xMax: number): number {
  const mid = (xMin + xMax) / 2;
  return foldLon(mid) - mid;
}

/** 平面の座標の折れ線を、外接の X の中点が [−180, 180) に入るよう 360° の倍数だけ寄せる(詳細設計 §2.18 の不変条件)。 */
export function shiftToCenter(points: readonly (readonly [number, number])[]): [number, number][] {
  if (points.length === 0) return [];
  const xs = points.map((p) => p[0]);
  const k = centerShift(Math.min(...xs), Math.max(...xs));
  return points.map((p): [number, number] => [p[0] + k, p[1]]);
}

/** 緯度経度の折れ線の unwrap(隣り合う点の経度の差を短い方の弧に)。 */
export function unwrapLatLon(points: readonly Point2[]): Point2[] {
  const out: Point2[] = [];
  let prev: number | null = null;
  for (const [lat, lon] of points) {
    const value: number = prev === null ? lon : prev + (((((lon - prev + 540) % 360) + 360) % 360) - 180);
    out.push([lat, value]);
    prev = value;
  }
  return out;
}

/** 緯度経度の折れ線を平面の座標へ(unwrap して X = −経度・Y = 緯度にし、外接の中点を寄せる)。 */
export function latLonPolylineToPlane(points: readonly Point2[]): [number, number][] {
  return shiftToCenter(unwrapLatLon(points).map(([lat, lon]): [number, number] => [-lon, lat]));
}

/** 続けた経度のまま持つ折れ線を平面の座標へ(unwrap しない。外接の中点だけ寄せる)。 */
export function continuousPolylineToPlane(points: readonly Point2[]): [number, number][] {
  return shiftToCenter(points.map(([lat, lon]): [number, number] => [-lon, lat]));
}

/** x を ref に最も近い写しへ(360° の倍数だけずらす)。 */
export function nearestCopy(x: number, ref: number): number {
  return x + 360 * Math.round((ref - x) / 360);
}

export interface NormalViewInput {
  /** 通常の表示の水平の向き(度。サイト座標の +x から反時計回り)と上下の向き(度)。 */
  readonly yaw: number;
  readonly pitch: number;
  /** 縦の画角(度)と縦横比。 */
  readonly fovY: number;
  readonly aspect: number;
  /** 地点の姿勢(局所 → サイト)。 */
  readonly quaternion: Quat;
}

/**
 * 通常の表示の枠(詳細設計 §4.38): 画面の 4 辺を 1 辺 32 点に分けた方向を局所の緯度経度へ写した閉じた折れ線([緯度, 続けた経度])。
 * 局所の極が視野の中にあるとき(unwrap した経度が一周する)は、両端をその極の緯度 ±90° まで延ばして平面の上端(下端)を通って閉じる。
 */
export function normalViewFrame(input: NormalViewInput): Point2[] {
  const y = input.yaw * DEG;
  const p = input.pitch * DEG;
  const f: Vec3 = [Math.cos(p) * Math.cos(y), Math.cos(p) * Math.sin(y), Math.sin(p)];
  // 右 = f × 上(+z)、上 = 右 × f(カメラの up は +z)。pitch が ±90° ちょうどでも cos は 0 にならない(6e-17)ので割れる。
  const rl = Math.hypot(f[1], f[0]);
  const r: Vec3 = [f[1] / rl, -f[0] / rl, 0];
  const u: Vec3 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const ty = Math.tan((input.fovY * DEG) / 2);
  const tx = ty * input.aspect;
  const corners: Point2[] = [
    [-1, 1],
    [1, 1],
    [1, -1],
    [-1, -1],
  ];
  const raw: Point2[] = [];
  for (let e = 0; e < 4; e++) {
    const a = corners[e] as Point2;
    const b = corners[(e + 1) % 4] as Point2;
    for (let i = 0; i < FRAME_EDGE_POINTS; i++) {
      const t = i / FRAME_EDGE_POINTS;
      const sx = (a[0] + (b[0] - a[0]) * t) * tx;
      const sy = (a[1] + (b[1] - a[1]) * t) * ty;
      const site: Vec3 = [f[0] + sx * r[0] + sy * u[0], f[1] + sx * r[1] + sy * u[1], f[2] + sx * r[2] + sy * u[2]];
      const d = rotateByQuatInverse(input.quaternion, site);
      const n = Math.hypot(d[0], d[1], d[2]);
      raw.push([Math.asin(Math.max(-1, Math.min(1, d[2] / n))) / DEG, Math.atan2(d[1], d[0]) / DEG]);
    }
  }
  const un = unwrapLatLon(raw);
  const first = un[0] as Point2;
  const last = un[un.length - 1] as Point2;
  const closing = last[1] + (((((first[1] - last[1] + 540) % 360) + 360) % 360) - 180);
  if (Math.abs(closing - first[1]) > 180) {
    // 局所の極が視野の中にある: 前を向く方向の局所の緯度の符号でどちらの極かを決める。
    const fl = rotateByQuatInverse(input.quaternion, f);
    const pole = fl[2] >= 0 ? 90 : -90;
    // 両端を極の緯度にした開いた折れ線(平面の上端・下端は描かない)。
    return [[pole, first[1]], ...un, [last[0], closing], [pole, closing]];
  }
  return [...un, [first[0], closing]];
}

/** 通常の表示の水平の向き(サイト座標の yaw。度)→ 平面の中心の X(= −局所の経度)。 */
export function centerXOfYaw(yawDeg: number, quaternion: Quat): number {
  const y = yawDeg * DEG;
  const d = rotateByQuatInverse(quaternion, [Math.cos(y), Math.sin(y), 0]);
  const lon = Math.atan2(d[1], d[0]) / DEG;
  return lon === 0 ? 0 : -lon;
}

/** 平面の中心の X → サイト座標の水平の向き(度。地点を移るときに前の地点で求め、移動先で centerXOfYaw で戻す)。 */
export function yawOfCenterX(x: number, quaternion: Quat): number {
  const lon = -x * DEG;
  const d = rotateByQuat(quaternion, [Math.cos(lon), Math.sin(lon), 0]);
  return Math.atan2(d[1], d[0]) / DEG;
}

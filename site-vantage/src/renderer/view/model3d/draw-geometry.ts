// 3D 表示で描く多角形・矩形の立体の幾何(詳細設計 §69.2)。描く面(DrawFrame)・面の座標と光線の交点・自己交差・面積・矩形・丸め・高さの取っ手の式。
// 値と閾値は bundle-editor の点群マスクの置き方(placement.ts・mask-ops.ts)に合わせ、自己交差の規則は mmview2 cad-draw(REQ-10)と同じにする。three を知らない。
import type { Vec3 } from '../../../shared/node-box.ts';

export type Point2 = readonly [number, number];
export type DrawShape = 'polygon' | 'rect';
export type DrawOrientation = 'horizontal' | 'vertical';

/** 描く面: 原点と正規直交の軸(u × v = n)。n は高さを伸ばす向き。 */
export interface DrawFrame {
  readonly origin: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly n: Vec3;
}

/** 視線(origin から単位の向き dir)。 */
export interface DrawRay {
  readonly origin: Vec3;
  readonly dir: Vec3;
}

/** 形の上限と丸め(m)。 */
export const DRAW_LIMITS = { maxPoints: 64, minRectSide: 0.05, minHeight: 0.01, maxHeight: 100, round: 0.001 } as const;
/** 高さの既定(m。水平は床から上へ、垂直は壁から手前へ)。 */
export const DEFAULT_HEIGHT: Readonly<Record<DrawOrientation, number>> = { horizontal: 1, vertical: 0.2 };
/** 画面の px の閾値: 最初の頂点で閉じる距離、矩形のドラッグとクリックの見分け、取っ手の当たり。 */
export const DRAW_PX = { close: 10, rectClick: 5, handle: 12 } as const;
/** 垂直の面の法線の水平の成分の下限(これ未満なら面の向きが決まらないとみなす)。 */
export const VERTICAL_MIN_HORIZONTAL = 0.3;
/** 視線と面が平行とみなす内積。 */
const PARALLEL_EPS = 1e-6;
/** 高さの取っ手で視線と高さの向きがそろいすぎるとみなす角(15°)の余弦。 */
const HEIGHT_PARALLEL_COS = Math.cos((15 * Math.PI) / 180);
const EPS = 1e-12;

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const UP: Vec3 = [0, 0, 1];

/** 水平の向きへ倒して正規化した向き(長さ min 未満なら null)。 */
function flatten(d: Vec3 | null | undefined, min: number): Vec3 | null {
  if (d === null || d === undefined) return null;
  const len = Math.hypot(d[0], d[1]);
  return len < min || !Number.isFinite(len) ? null : [d[0] / len, d[1] / len, 0];
}

/** 水平の面: u = +X、v = +Y、n = +Z。 */
export function horizontalFrame(origin: Vec3): DrawFrame {
  return { origin, u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] };
}

/**
 * 垂直の面(機能設計 §69.4): 当たった面の法線を水平に倒した向きを n にし、水平の成分が小さければ視線の逆を水平に倒す(それも決まらなければ +X)。
 * 原点からカメラへの向きと逆を向くなら反す(高さはカメラの側へ伸ばす)。u = 真上 × n、v = 真上。
 */
export function verticalFrame(origin: Vec3, normal: Vec3 | null, cameraPos: Vec3, viewDir: Vec3): DrawFrame {
  let n = flatten(normal, VERTICAL_MIN_HORIZONTAL) ?? flatten(mul(viewDir, -1), 1e-9) ?? ([1, 0, 0] as Vec3);
  if (dot3(n, sub(cameraPos, origin)) < 0) n = mul(n, -1);
  return { origin, u: cross(UP, n), v: UP, n };
}

/** 向きに応じた面。 */
export function frameFor(orientation: DrawOrientation, origin: Vec3, normal: Vec3 | null, cameraPos: Vec3, viewDir: Vec3): DrawFrame {
  return orientation === 'horizontal' ? horizontalFrame(origin) : verticalFrame(origin, normal, cameraPos, viewDir);
}

/** 列 u・v・n の回転を四元数 [x, y, z, w] にする(three の Quaternion.setFromRotationMatrix と同じ式)。 */
export function frameQuaternion(f: Pick<DrawFrame, 'u' | 'v' | 'n'>): [number, number, number, number] {
  const [m11, m21, m31] = f.u;
  const [m12, m22, m32] = f.v;
  const [m13, m23, m33] = f.n;
  const trace = m11 + m22 + m33;
  let q: [number, number, number, number];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25 / s];
  } else if (m11 > m22 && m11 > m33) {
    const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
    q = [0.25 * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s];
  } else if (m22 > m33) {
    const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
    q = [(m12 + m21) / s, 0.25 * s, (m23 + m32) / s, (m13 - m31) / s];
  } else {
    const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
    q = [(m13 + m31) / s, (m23 + m32) / s, 0.25 * s, (m21 - m12) / s];
  }
  const len = Math.hypot(...q) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

/** 四元数で局所の向きを回す。 */
function rotate(q: { readonly x: number; readonly y: number; readonly z: number; readonly w: number }, v: Vec3): Vec3 {
  const len = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  const x = q.x / len;
  const y = q.y / len;
  const z = q.z / len;
  const w = q.w / len;
  const u: Vec3 = [x, y, z];
  const t = mul(cross(u, v), 2);
  return add(add(v, mul(t, w)), cross(u, t));
}

/** 配置の位置と向きから面を作る(保存した描画の編集。局所の X・Y・Z が u・v・n)。 */
export function frameFromPose(position: { readonly x: number; readonly y: number; readonly z: number }, quaternion: { readonly x: number; readonly y: number; readonly z: number; readonly w: number }): DrawFrame {
  return { origin: [position.x, position.y, position.z], u: rotate(quaternion, [1, 0, 0]), v: rotate(quaternion, [0, 1, 0]), n: rotate(quaternion, [0, 0, 1]) };
}

/** 面の座標(と高さ h)からサイト座標へ。 */
export function toWorld(f: DrawFrame, p: Point2, h = 0): Vec3 {
  return add(add(add(f.origin, mul(f.u, p[0])), mul(f.v, p[1])), mul(f.n, h));
}

/** サイト座標を面の座標へ写す(面から離れた分は捨てる)。 */
export function toPlane(f: DrawFrame, q: Vec3): Point2 {
  const d = sub(q, f.origin);
  return [dot3(d, f.u), dot3(d, f.v)];
}

/** 視線と面の交点の面の座標。平行に近い・交点が視線の後ろなら null。 */
export function rayPlane(f: DrawFrame, ray: DrawRay): Point2 | null {
  const denom = dot3(ray.dir, f.n);
  if (Math.abs(denom) < PARALLEL_EPS) return null;
  const t = dot3(sub(f.origin, ray.origin), f.n) / denom;
  if (!(t >= 0) || !Number.isFinite(t)) return null;
  return toPlane(f, add(ray.origin, mul(ray.dir, t)));
}

const orient = (a: Point2, b: Point2, c: Point2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** 2 本の線分が厳密に交わるか(端点が触れる・同じ直線で重なるは交わらないとする。mmview2 cad-draw REQ-10)。 */
export function segmentsCross(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  const scale = Math.max(1, Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1]), Math.abs(c[0]), Math.abs(c[1]), Math.abs(d[0]), Math.abs(d[1]));
  const eps = EPS * scale * scale;
  return ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps));
}

/** 辺どうしが交わるか。closed なら最後の頂点から最初の頂点への辺も見る。隣り合う辺は見ない。 */
export function selfIntersects(points: readonly Point2[], closed: boolean): boolean {
  const n = points.length;
  const edges = closed ? n : n - 1;
  if (n < 3) return false;
  for (let i = 0; i < edges; i++) {
    for (let j = i + 1; j < edges; j++) {
      if (j === i + 1 || (closed && i === 0 && j === n - 1)) continue;
      if (segmentsCross(points[i]!, points[(i + 1) % n]!, points[j]!, points[(j + 1) % n]!)) return true;
    }
  }
  return false;
}

/** 符号付きの面積(反時計回りで正)。 */
export function signedArea(points: readonly Point2[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export const polygonArea = (points: readonly Point2[]): number => Math.abs(signedArea(points));
export const isCcw = (points: readonly Point2[]): boolean => signedArea(points) > 0;

/** 辺の長さの和(closed なら戻る辺を含む)。 */
export function polygonPerimeter(points: readonly Point2[], closed: boolean): number {
  let s = 0;
  const edges = closed ? points.length : points.length - 1;
  for (let i = 0; i < edges; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    s += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return s;
}

/** 範囲(各軸の最小と最大)の中心。 */
export function boundsCenter(points: readonly Point2[]): Point2 {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return points.length === 0 ? [0, 0] : [(x0 + x1) / 2, (y0 + y1) / 2];
}

/** 面積の重心(面積が 0 なら頂点の平均)。 */
export function centroid(points: readonly Point2[]): Point2 {
  const a = signedArea(points);
  if (points.length === 0) return [0, 0];
  if (Math.abs(a) < EPS) return [points.reduce((s, p) => s + p[0], 0) / points.length, points.reduce((s, p) => s + p[1], 0) / points.length];
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    const k = p[0] * q[1] - q[0] * p[1];
    cx += (p[0] + q[0]) * k;
    cy += (p[1] + q[1]) * k;
  }
  return [cx / (6 * a), cy / (6 * a)];
}

/** 対角 a・b の矩形の 4 隅(反時計回り: 左下 → 右下 → 右上 → 左上)。 */
export function rectCorners(a: Point2, b: Point2): Point2[] {
  const x0 = Math.min(a[0], b[0]);
  const x1 = Math.max(a[0], b[0]);
  const y0 = Math.min(a[1], b[1]);
  const y1 = Math.max(a[1], b[1]);
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
}

/** どちらかの辺が下限(0.05 m)に満たない。 */
export function rectTooSmall(a: Point2, b: Point2): boolean {
  return Math.abs(b[0] - a[0]) < DRAW_LIMITS.minRectSide - 1e-9 || Math.abs(b[1] - a[1]) < DRAW_LIMITS.minRectSide - 1e-9;
}

/** 0.001 m に丸める(-0 は 0)。 */
export function roundM(v: number): number {
  const r = Math.round(v / DRAW_LIMITS.round) * DRAW_LIMITS.round;
  return Math.abs(r) < DRAW_LIMITS.round / 2 ? 0 : Number(r.toFixed(3));
}

/** 高さを範囲(0.01〜100 m)の中で丸める。数でない・範囲の外なら null。 */
export function clampHeight(h: number): number | null {
  if (!Number.isFinite(h)) return null;
  const r = roundM(h);
  return r < DRAW_LIMITS.minHeight || r > DRAW_LIMITS.maxHeight ? null : r;
}

/** 高さを範囲へ押し込んで丸める(ドラッグの途中。止まる位置)。 */
export function pinHeight(h: number): number {
  return roundM(Math.min(DRAW_LIMITS.maxHeight, Math.max(DRAW_LIMITS.minHeight, Number.isFinite(h) ? h : DRAW_LIMITS.minHeight)));
}

/**
 * 直線 base + t·n(n は単位)と視線の最も近い点の t(高さの取っ手。詳細設計 §69.2)。視線と n の成す角が 15° 未満なら null
 * (呼び手が画面の上下の移動量で換算する。bundle-editor の高さの取っ手と同じ)。
 */
export function heightAlong(base: Vec3, n: Vec3, ray: DrawRay): number | null {
  const b = dot3(n, ray.dir);
  if (Math.abs(b) > HEIGHT_PARALLEL_COS) return null;
  const w = sub(base, ray.origin);
  const d = dot3(n, w);
  const e = dot3(ray.dir, w);
  const denom = 1 - b * b;
  return (b * e - d) / denom;
}

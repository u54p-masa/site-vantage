// 点群表示のクロップの箱(詳細設計 §2.16・§4.34、機能設計 §2.10.8)。初期の箱・逆の変換・内外・箱どうしの交わり・地図の外形・
// ハンドルの置き方と当たり・ドラッグの当て方と色。表示だけの箱で、書き出し・プロジェクトファイル・取り消しの履歴には関わらない。
import { rotateByQuat, type Quat, type Vec3 } from '../../shared/pano-geometry.ts';
import { add, cross, dot, length, scale, sub, viewDirection, type CloudCamera } from './cloud-camera.ts';

export interface CropBox {
  /** 中心(サイト座標)。 */
  readonly center: Vec3;
  /** 箱の 3 軸の辺の長さ(どれも 0.1 m 以上)。 */
  readonly size: Vec3;
  /** 回転(四元数 [w, x, y, z])。 */
  readonly rotation: Quat;
}

/** 箱の辺の色(黄)と、カーソルを載せたハンドルの色(辺と同じ黄)。 */
export const CROP_COLOR = '#f2c94c';
export const CROP_HOVER_COLOR = CROP_COLOR;
/** ハンドルの箱の軸ごとの色(X = 赤・Y = 緑・Z = 青。添字は CropHandle の axis)。 */
export const CROP_AXIS_COLORS: readonly [string, string, string] = ['#ff4d4d', '#4dd64d', '#4d8bff'];
/** 初期の箱の視線の先(m)と大きさ。 */
export const CROP_AHEAD_M = 2;
export const CROP_INITIAL_SIZE: Vec3 = [10, 10, 3];
/** 辺の長さの下限(m)。 */
export const CROP_MIN_SIZE = 0.1;
/** 面の丸の直径・当たりの半径、回転の円弧の半径・当たり、軸の線の当たり(px)。 */
export const FACE_DOT_PX = 14;
export const FACE_HIT_PX = 10;
export const ARC_RADIUS_PX = 70;
export const ARC_HIT_PX = 6;
export const AXIS_HIT_PX = 6;
/** 軸と視線のなす角の余弦の絶対値がこれを超える線・面の丸はドラッグで動かさない。 */
export const PARALLEL_COS = 0.995;
/** 真横から見る円弧: 回す軸と箱の中心からカメラへの向きのなす角の余弦の絶対値がこれ未満なら置かない(PARALLEL_COS と同じ 5.7° を垂直の側で取る)。 */
export const EDGE_ON_COS = Math.sqrt(1 - PARALLEL_COS * PARALLEL_COS);
/** 円弧を折れ線にする分割数。 */
const ARC_SEGMENTS = 16;

const IDENTITY: Quat = [1, 0, 0, 0];

/** 初期の箱: 中心を視線の 2 m 先、大きさ 10 × 10 × 3 m、回転なし。 */
export function initialCropBox(cam: CloudCamera): CropBox {
  return { center: add(cam.position, scale(viewDirection(cam), CROP_AHEAD_M)), size: CROP_INITIAL_SIZE, rotation: IDENTITY };
}

/** 箱の局所の軸(回転を当てた x・y・z。サイト座標の単位ベクトル)。 */
export function cropAxes(box: CropBox): [Vec3, Vec3, Vec3] {
  return [rotateByQuat(box.rotation, [1, 0, 0]), rotateByQuat(box.rotation, [0, 1, 0]), rotateByQuat(box.rotation, [0, 0, 1])];
}

/** 逆の変換(サイト座標 → 中心を原点・箱の軸を座標軸・半分の辺の長さを 1 とする座標)。行優先の 3 × 4。 */
export type CropInverse = readonly number[];

export function cropInverse(box: CropBox): CropInverse {
  const axes = cropAxes(box);
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    const a = scale(axes[i]!, 2 / box.size[i]!);
    out.push(a[0], a[1], a[2], -dot(a, box.center));
  }
  return out;
}

export function applyCropInverse(inv: CropInverse, p: Vec3): Vec3 {
  const row = (i: number): number => inv[i * 4]! * p[0] + inv[i * 4 + 1]! * p[1] + inv[i * 4 + 2]! * p[2] + inv[i * 4 + 3]!;
  return [row(0), row(1), row(2)];
}

/** 内側か(3 軸とも絶対値が 1 以下。シェーダと同じ)。 */
export function cropContains(inv: CropInverse, p: Vec3): boolean {
  const q = applyCropInverse(inv, p);
  return Math.abs(q[0]) <= 1 && Math.abs(q[1]) <= 1 && Math.abs(q[2]) <= 1;
}

/** 有向の箱(中心・単位の 3 軸・半分の辺の長さ)。 */
export interface OrientedBox {
  readonly center: Vec3;
  readonly axes: readonly [Vec3, Vec3, Vec3];
  readonly half: Vec3;
}

export function cropOriented(box: CropBox): OrientedBox {
  return { center: box.center, axes: cropAxes(box), half: scale(box.size, 0.5) };
}

/** 箱どうしが交わるか(両方の 3 軸と、その外積の 9 軸の分離軸の判定。辺が平行で外積が 0 の軸は使わない)。 */
export function boxesIntersect(a: OrientedBox, b: OrientedBox): boolean {
  const t = sub(b.center, a.center);
  const axes: Vec3[] = [...a.axes, ...b.axes];
  for (const u of a.axes) {
    for (const v of b.axes) {
      const c = cross(u, v);
      if (length(c) > 1e-9) axes.push(c);
    }
  }
  const radius = (box: OrientedBox, l: Vec3): number => box.axes.reduce((s, ax, i) => s + Math.abs(dot(ax, l)) * box.half[i]!, 0);
  for (const l of axes) {
    if (Math.abs(dot(t, l)) > radius(a, l) + radius(b, l)) return false;
  }
  return true;
}

/** 8 頂点(サイト座標)。 */
export function cropCorners(box: CropBox): Vec3[] {
  const [ax, ay, az] = cropAxes(box);
  const out: Vec3[] = [];
  for (let c = 0; c < 8; c++) {
    const sx = c & 4 ? 1 : -1;
    const sy = c & 2 ? 1 : -1;
    const sz = c & 1 ? 1 : -1;
    out.push(add(box.center, add(scale(ax, (sx * box.size[0]) / 2), add(scale(ay, (sy * box.size[1]) / 2), scale(az, (sz * box.size[2]) / 2)))));
  }
  return out;
}

/** 地図の外形: 8 頂点の xy の凸包(反時計回り。辺の上の頂点は含めない)。 */
export function cropOutline(box: CropBox): [number, number][] {
  const pts = cropCorners(box)
    .map((p): [number, number] => [p[0], p[1]])
    .sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const hull = (list: [number, number][]): [number, number][] => {
    const out: [number, number][] = [];
    for (const p of list) {
      while (out.length >= 2 && turn(out[out.length - 2]!, out[out.length - 1]!, p) <= 1e-12) out.pop();
      out.push(p);
    }
    return out;
  };
  const lower = hull(pts);
  const upper = hull([...pts].reverse());
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export type CropHandle = { readonly kind: 'face'; readonly axis: 0 | 1 | 2; readonly sign: 1 | -1 } | { readonly kind: 'axis'; readonly axis: 0 | 1 | 2 } | { readonly kind: 'arc'; readonly axis: 0 | 1 | 2 };

/**
 * ハンドルの色。面の丸はその面の向きの軸、軸の線はその軸、回転の円弧は回す軸の色で、どれも axis が指す箱の軸の色になる。
 * カーソルを載せたハンドルは CROP_HOVER_COLOR(黄)。
 */
export function cropHandleColor(handle: CropHandle, hover: boolean): string {
  return hover ? CROP_HOVER_COLOR : CROP_AXIS_COLORS[handle.axis];
}

/** ハンドルのサイト座標の形(面の丸は 1 点、軸の線は両端、円弧は折れ線)。 */
export interface PlacedCropHandle {
  readonly handle: CropHandle;
  readonly points: readonly Vec3[];
}

const AXES = [0, 1, 2] as const;

/**
 * ハンドルの置き方。面の丸は 6 面の中心、軸の線は箱の中心を通り各軸に沿って両端の面の中心まで、回転の円弧は箱の中心を中心に軸に垂直な面の上に、
 * 画面で半径 70 px になる長さ(arcRadius m)で、カメラ側(eye は箱の中心からカメラの方への向き)の象限に 90° 置く。
 * 回す軸と eye がほぼ垂直(EDGE_ON_COS)な円弧は真横から見えて線に潰れるので置かない。
 */
export function cropHandles(box: CropBox, eye: Vec3, arcRadius: number): PlacedCropHandle[] {
  const axes = cropAxes(box);
  const out: PlacedCropHandle[] = [];
  for (const axis of AXES) {
    for (const sign of [1, -1] as const) out.push({ handle: { kind: 'face', axis, sign }, points: [add(box.center, scale(axes[axis], (sign * box.size[axis]) / 2))] });
  }
  for (const axis of AXES) {
    const h = box.size[axis] / 2;
    out.push({ handle: { kind: 'axis', axis }, points: [add(box.center, scale(axes[axis], -h)), add(box.center, scale(axes[axis], h))] });
  }
  const eyeLength = Math.hypot(eye[0], eye[1], eye[2]);
  for (const axis of AXES) {
    // 真横から見る円弧は画面で線に潰れ、同じ所の軸の線を当たりの順で奪う(回しても角が定まらない)ので置かない。
    if (eyeLength > 0 && Math.abs(dot(axes[axis], eye)) / eyeLength < EDGE_ON_COS) continue;
    const u0 = axes[(axis + 1) % 3]!;
    const v0 = axes[(axis + 2) % 3]!;
    const u = dot(u0, eye) < 0 ? scale(u0, -1) : u0;
    const v = dot(v0, eye) < 0 ? scale(v0, -1) : v0;
    const points: Vec3[] = [];
    for (let i = 0; i <= ARC_SEGMENTS; i++) {
      const t = (i / ARC_SEGMENTS) * (Math.PI / 2);
      points.push(add(box.center, add(scale(u, arcRadius * Math.cos(t)), scale(v, arcRadius * Math.sin(t)))));
    }
    out.push({ handle: { kind: 'arc', axis }, points });
  }
  return out;
}

/** 画面に写したハンドル(px。写せない点は捨てる)。 */
export interface ScreenCropHandle {
  readonly handle: CropHandle;
  readonly points: readonly (readonly [number, number])[];
}

export function projectCropHandles(handles: readonly PlacedCropHandle[], project: (p: Vec3) => readonly [number, number] | null): ScreenCropHandle[] {
  const out: ScreenCropHandle[] = [];
  for (const h of handles) {
    const points = h.points.map(project).filter((p): p is readonly [number, number] => p !== null);
    if (points.length > 0) out.push({ handle: h.handle, points });
  }
  return out;
}

function segmentDistance(p: readonly [number, number], a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function polylineDistance(p: readonly [number, number], points: readonly (readonly [number, number])[]): number {
  if (points.length === 1) return Math.hypot(p[0] - points[0]![0], p[1] - points[0]![1]);
  let best = Infinity;
  for (let i = 0; i + 1 < points.length; i++) best = Math.min(best, segmentDistance(p, points[i]!, points[i + 1]!));
  return best;
}

const PICK_ORDER = { face: 0, arc: 1, axis: 2 } as const;
const PICK_RADIUS = { face: FACE_HIT_PX, arc: ARC_HIT_PX, axis: AXIS_HIT_PX } as const;

/** 当たり: 面の丸 10 px・円弧 6 px・軸の線 6 px 以内で、面の丸 > 円弧 > 軸の線、同じ種類なら画面で近い方(同じ距離なら先の方)。 */
export function pickCropHandle(handles: readonly ScreenCropHandle[], cursor: readonly [number, number]): CropHandle | null {
  let best: { handle: CropHandle; order: number; distance: number } | null = null;
  for (const h of handles) {
    const distance = polylineDistance(cursor, h.points);
    if (distance > PICK_RADIUS[h.handle.kind]) continue;
    const order = PICK_ORDER[h.handle.kind];
    if (best === null || order < best.order || (order === best.order && distance < best.distance)) best = { handle: h.handle, order, distance };
  }
  return best?.handle ?? null;
}

export interface Ray {
  readonly origin: Vec3;
  readonly dir: Vec3;
}

export interface CropDragInput {
  /** 押した時と今の視線。 */
  readonly startRay: Ray;
  readonly ray: Ray;
  /** 押した時と今のカーソル・画面に写した箱の中心(px)。 */
  readonly startPx: readonly [number, number];
  readonly px: readonly [number, number];
  readonly centerPx: readonly [number, number];
  /** 箱の中心からカメラの方への向き。 */
  readonly eye: Vec3;
}

/** 直線 P + t·n(n は単位)と光線の最も近い点の t。平行に近ければ null。 */
function lineParam(p: Vec3, n: Vec3, ray: Ray): number | null {
  const d = ray.dir;
  const b = dot(n, d);
  if (Math.abs(b) > PARALLEL_COS) return null;
  const w = sub(p, ray.origin);
  // 2 直線の最も近い点(n·n = d·d = 1。|b| ≤ 0.995 なので分母は 0 にならない)。
  return (b * dot(w, d) - dot(w, n)) / (1 - b * b);
}

/** 軸 u の周りに角 a(ラジアン)回す四元数。 */
function axisAngle(u: Vec3, a: number): Quat {
  const s = Math.sin(a / 2);
  return [Math.cos(a / 2), u[0] * s, u[1] * s, u[2] * s];
}

function mulQuat(a: Quat, b: Quat): Quat {
  const [aw, ax, ay, az] = a;
  const [bw, bx, by, bz] = b;
  return [aw * bw - ax * bx - ay * by - az * bz, aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw];
}

/** ドラッグの当て方(いつも押した時の箱から求め直す)。軸と視線がほぼ平行な直線は Δ が定まらないので箱を変えない。 */
export function dragCropBox(start: CropBox, handle: CropHandle, input: CropDragInput): CropBox {
  const axes = cropAxes(start);
  if (handle.kind === 'arc') {
    const angle = (p: readonly [number, number]): number => Math.atan2(-(p[1] - input.centerPx[1]), p[0] - input.centerPx[0]);
    let delta = angle(input.px) - angle(input.startPx);
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    const axis = axes[handle.axis];
    const sign = dot(axis, input.eye) >= 0 ? 1 : -1;
    return { ...start, rotation: mulQuat(axisAngle(axis, sign * delta), start.rotation) };
  }
  const n = handle.kind === 'face' ? scale(axes[handle.axis], handle.sign) : axes[handle.axis];
  const base = handle.kind === 'face' ? add(start.center, scale(n, start.size[handle.axis] / 2)) : start.center;
  const t0 = lineParam(base, n, input.startRay);
  const t1 = lineParam(base, n, input.ray);
  if (t0 === null || t1 === null) return start;
  const delta = t1 - t0;
  if (handle.kind === 'axis') return { ...start, center: add(start.center, scale(n, delta)) };
  const size = [...start.size] as [number, number, number];
  const next = Math.max(CROP_MIN_SIZE, start.size[handle.axis] + delta);
  size[handle.axis] = next;
  return { ...start, size, center: add(start.center, scale(n, (next - start.size[handle.axis]) / 2)) };
}

// ボリュームの局所座標の写像(詳細設計 §4.55・機能設計 §3.10)。どの向きのボリュームも局所座標 (u, v, w) の柱として持ち、
// サイト座標との行き来はここの純関数だけで行う。水平は恒等の写像で、写像を持たない(null)。
// 写像は素のデータにする(点の強調の worker へ構造化複製で渡すため)。schema.ts は型だけで読む(幾何の入口の不変条件。§1.9)。
import type { Vec3 } from '../bundle/transform.ts';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import type { Volume, VolumeOrientation } from '../project/schema.ts';
import { rectPolygon } from './geometry.ts';
import type { Point2 } from './types.ts';

export type { VolumeFreePlane, VolumeOrientation, VolumePlane } from '../project/schema.ts';

/** 垂直のボリュームの写像: 面の点 origin(サイト座標の [x, y])と、面の水平の向き h の余弦・正弦。 */
export interface VerticalFrame {
  readonly origin: Point2;
  readonly cos: number;
  readonly sin: number;
  readonly u?: undefined;
}

/** 自由のボリュームの写像(§4.71): 面の点 origin と、局所座標の軸(サイト座標の単位ベクトル。u × v = w)。 */
export interface FreeFrame {
  readonly origin: Vec3;
  readonly u: Vec3;
  readonly v: Vec3;
  readonly w: Vec3;
}

/** 局所座標の写像。見分けは frame.u !== undefined。 */
export type VolumeFrame = VerticalFrame | FreeFrame;

/** 90° の倍数の向きの (cos, sin)(0°・90°・180°・270°)。 */
const QUARTER: readonly (readonly [number, number])[] = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

/** ボリュームの向き(向きを省いたものは水平)。 */
export function volumeOrientation(volume: Pick<Volume, 'orientation'>): VolumeOrientation {
  return volume.orientation === 'vertical' || volume.orientation === 'free' ? volume.orientation : 'horizontal';
}

/**
 * ボリュームの写像。水平(向きを省いたものを含む)は null。垂直は plane から作り、向きが 90° の倍数なら余弦・正弦を 0・±1 ちょうどにする
 * (サイトの軸に沿った壁で「境界ちょうどは中」を浮動小数の誤差で崩さないため)。自由は plane の軸と v = w × u。向きに合う plane が無ければ INTERNAL(スキーマが通さない)。
 */
export function frameOf(volume: Pick<Volume, 'id' | 'orientation' | 'plane'>): VolumeFrame | null {
  const orientation = volumeOrientation(volume);
  if (orientation === 'horizontal') return null;
  const plane = volume.plane;
  if (orientation === 'free') {
    if (plane === undefined || plane.headingDeg !== undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `自由のボリュームに面がありません: ${volume.id}` });
    const { origin, u, w } = plane;
    return { origin, u, w, v: [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]] };
  }
  if (plane === undefined || plane.headingDeg === undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `垂直のボリュームに面がありません: ${volume.id}` });
  const h = plane.headingDeg;
  const origin: Point2 = [plane.origin[0], plane.origin[1]];
  if (h % 90 === 0) {
    const [cos, sin] = QUARTER[((((h / 90) % 4) + 4) % 4) as 0 | 1 | 2 | 3] as readonly [number, number];
    return { origin, cos, sin };
  }
  const r = (h * Math.PI) / 180;
  return { origin, cos: Math.cos(r), sin: Math.sin(r) };
}

/** サイト座標の点 → 局所座標 (u, v, w)。垂直は u = (p − o)·e_u、v = z、w = (p − o)·e_w(e_w = (sin h, −cos h, 0))、自由は各軸との内積。frame が null なら p をそのまま返す。 */
export function toLocal(frame: VolumeFrame | null, p: Vec3): Vec3 {
  if (frame === null) return p;
  if (frame.u !== undefined) return dirToLocal(frame, [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - (frame.origin[2] as number)]);
  const dx = p[0] - frame.origin[0];
  const dy = p[1] - frame.origin[1];
  return [dx * frame.cos + dy * frame.sin, p[2], dx * frame.sin - dy * frame.cos];
}

/** 局所座標 (u, v, w) → サイト座標の点。frame が null なら q をそのまま返す。 */
export function fromLocal(frame: VolumeFrame | null, q: Vec3): Vec3 {
  if (frame === null) return q;
  const [u, v, w] = q;
  if (frame.u !== undefined) {
    const [ox, oy, oz] = frame.origin;
    const [a, b, c] = [frame.u, frame.v, frame.w];
    return [ox + u * a[0] + v * b[0] + w * c[0], oy + u * a[1] + v * b[1] + w * c[1], oz + u * a[2] + v * b[2] + w * c[2]];
  }
  return [frame.origin[0] + u * frame.cos + w * frame.sin, frame.origin[1] + u * frame.sin - w * frame.cos, v];
}

/** サイト座標の向き → 局所座標の向き(回転だけ。長さを保つ)。frame が null なら d をそのまま返す。 */
export function dirToLocal(frame: VolumeFrame | null, d: Vec3): Vec3 {
  if (frame === null) return d;
  if (frame.u !== undefined) {
    const { u, v, w } = frame;
    return [d[0] * u[0] + d[1] * u[1] + d[2] * u[2], d[0] * v[0] + d[1] * v[1] + d[2] * v[2], d[0] * w[0] + d[1] * w[1] + d[2] * w[2]];
  }
  return [d[0] * frame.cos + d[1] * frame.sin, d[2], d[0] * frame.sin - d[1] * frame.cos];
}

/** ボリュームの形の局所座標の多角形(rect は rectPolygon の 4 頂点、polygon は頂点のまま。向きはそろえない)。 */
export function localPolygon(volume: Pick<Volume, 'shape'>): Point2[] {
  const s = volume.shape;
  return s.type === 'rect' ? rectPolygon([s.center[0], s.center[1]], s.width, s.depth, s.rotationDeg) : s.points.map((p): Point2 => [p[0], p[1]]);
}

/** 柱の頂点(多角形の頂点 × 下端・上端)のサイト座標。外接箱・地図・カメラの寄せ方が共有する。自己交差を見ないので投げない。 */
export function volumeCorners(volume: Pick<Volume, 'id' | 'shape' | 'zBottom' | 'zTop' | 'orientation' | 'plane'>): Vec3[] {
  const frame = frameOf(volume);
  const out: Vec3[] = [];
  for (const [u, v] of localPolygon(volume)) {
    out.push(fromLocal(frame, [u, v, volume.zBottom]));
    out.push(fromLocal(frame, [u, v, volume.zTop]));
  }
  return out;
}

// 垂直のボリュームの置き方と面の回転(詳細設計 §4.56・§4.57・§4.59・機能設計 §2.29)。2 点からの面と矩形、小さすぎる形、置いている途中の遷移と図形、
// 面を鉛直の軸の周りに回す式、手前から正対する向きを持つ純関数。点はサイト座標の点群の点で、局所座標との行き来は core の frame.ts の値を使う。
import { frameOf, fromLocal, type Point2, type Vec3, type Volume, type VolumePlane, type VolumeShape } from '@bundle-editor/core/geometry';
import { finalizeVolume, NEW_VOLUME_ABOVE, NEW_VOLUME_BELOW, roundAngle } from './mask-ops.ts';
import type { RejectReason } from './placement.ts';
import { heightAxis } from './handles.ts';

/** 2 点の水平の距離の下限(m。これ未満は面の向きが決まらない。仮の値で実物レビューで直す)。 */
export const MIN_PLANE_SPAN = 0.1;
/** 2 点の高さの差の下限(m。仮の値で実物レビューで直す)。 */
export const MIN_VERTICAL_RISE = 0.05;
/** 比較の余裕(浮動小数の誤差で下限ちょうどを落とさない。placement.ts の EPS と同じ値)。 */
const EPS = 1e-9;

/** 置いている途中の垂直の矩形(EditStore.placing)。段階は pressed(押している)と armed(1 つ目の角を置き 2 回目を待つ)。 */
export interface VerticalDraft {
  readonly kind: 'vertical';
  readonly phase: 'pressed' | 'armed';
  /** 1 つ目の角(サイト座標の点群の点)。 */
  readonly start: Vec3;
  /** 最後にカーソルの下にあった点(無ければ null)。 */
  readonly current: Vec3 | null;
}

/** 2 点から決めた面と矩形と厚み(丸める前)。 */
export interface VerticalPlacement {
  readonly plane: Pick<VolumePlane, 'origin' | 'headingDeg'>;
  readonly shape: Extract<VolumeShape, { type: 'rect' }>;
  readonly zBottom: number;
  readonly zTop: number;
}

/** 角度を −180〜180 に畳む(180 ちょうどは 180 のまま)。 */
function fold180(deg: number): number {
  let d = deg;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

/**
 * 2 点 p1・p2 を通る鉛直の面と、2 点を対角とする矩形(機能設計 §2.29.1)。向き h は p1 → p2 の水平の向きで、カメラの位置 camera が
 * 奥(w < 0)なら 180° 回す(w = 0 ちょうどは回さない)。面の点は 2 点の水平の中点、矩形は中心 (0, 2 点の高さの中央)・幅 = 水平の距離・
 * 奥行き = 高さの差・回転 0、厚みは手前と奥へ 0.1 m ずつ。水平の距離が下限未満は verticalStacked、高さの差が下限未満は verticalFlat
 * (両方なら verticalStacked)。丸めは finalizeVolume。
 */
export function verticalPlaneOf(p1: Vec3, p2: Vec3, camera: Vec3): VerticalPlacement | 'verticalStacked' | 'verticalFlat' {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const span = Math.hypot(dx, dy);
  const rise = Math.abs(p2[2] - p1[2]);
  if (span < MIN_PLANE_SPAN - EPS) return 'verticalStacked';
  if (rise < MIN_VERTICAL_RISE - EPS) return 'verticalFlat';
  const origin: Point2 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  let h = (Math.atan2(dy, dx) * 180) / Math.PI;
  // カメラの側の w((c − o)·e_w、e_w = (sin h, −cos h, 0))。2 点の向きの単位で見る。
  const w = ((camera[0] - origin[0]) * dy - (camera[1] - origin[1]) * dx) / span;
  if (w < 0) h += 180;
  return {
    plane: { origin, headingDeg: fold180(h) },
    shape: { type: 'rect', center: [0, (p1[2] + p2[2]) / 2], width: span, depth: rise, rotationDeg: 0 },
    zBottom: -NEW_VOLUME_BELOW,
    zTop: NEW_VOLUME_ABOVE,
  };
}

/** 垂直の矩形を始める(押した)。 */
export function startVertical(start: Vec3): VerticalDraft {
  return { kind: 'vertical', phase: 'pressed', start, current: null };
}

/** 垂直の矩形の離した時の結果: 置いた(面と矩形)か、1 つ目の角を置いて待つ(理由つきなら知らせの行に出す)。 */
export type VerticalStep =
  | { readonly kind: 'placed'; readonly placement: VerticalPlacement }
  | { readonly kind: 'armed'; readonly draft: VerticalDraft; readonly reason: Extract<RejectReason, 'noPoint' | 'verticalStacked' | 'verticalFlat'> | null };

/**
 * 垂直の矩形の離した時の遷移(詳細設計 §4.56)。current は離した位置の点(無ければ null)、click は押してから離すまでの動きがクリックだったか。
 * pressed でクリック・点が無い・小さすぎるのどれかなら理由なしで armed(1 つ目の角を置く)。armed で点が無い・小さすぎるなら理由つきで armed のまま。
 * それ以外は置く。
 */
export function releaseVertical(draft: VerticalDraft, current: Vec3 | null, click: boolean, camera: Vec3): VerticalStep {
  const armed: VerticalDraft = { ...draft, phase: 'armed', current: current ?? draft.current };
  if (draft.phase === 'pressed' && (click || current === null)) return { kind: 'armed', draft: armed, reason: null };
  if (current === null) return { kind: 'armed', draft: armed, reason: 'noPoint' };
  const placement = verticalPlaneOf(draft.start, current, camera);
  if (typeof placement === 'string') return { kind: 'armed', draft: armed, reason: draft.phase === 'pressed' ? null : placement };
  return { kind: 'placed', placement };
}

/** 置いている途中の垂直の矩形の図形(サイト座標。ビューの DraftScene にそのまま入る)。 */
export interface VerticalFigure {
  readonly points: readonly Vec3[];
  readonly closable: null;
  readonly solid: readonly (readonly Vec3[])[];
  readonly dashed: readonly (readonly Vec3[])[];
  readonly invalid: boolean;
}

/**
 * 置いている途中の図形(詳細設計 §4.56): 1 つ目の角と、カーソルの下の点 cursor(無ければ角の点だけ)で面を求め、面の上の矩形の 4 隅を
 * 先頭で閉じた破線の折れ線にする。小さすぎる位置は 2 点を対角とする鉛直の矩形を invalid で返す。
 */
export function verticalDraftFigure(draft: VerticalDraft, cursor: Vec3 | null, camera: Vec3): VerticalFigure {
  const a = draft.start;
  if (cursor === null) return { points: [a], closable: null, solid: [], dashed: [], invalid: false };
  const placement = verticalPlaneOf(a, cursor, camera);
  if (typeof placement === 'string') {
    // 面が決まらない・平らな位置: 2 点の鉛直の矩形をそのまま赤で描く。
    const ring: Vec3[] = [a, [cursor[0], cursor[1], a[2]], cursor, [a[0], a[1], cursor[2]], a];
    return { points: [a], closable: null, solid: [], dashed: [ring], invalid: true };
  }
  const frame = frameOf({ id: '', orientation: 'vertical', plane: placement.plane });
  const s = placement.shape;
  const hw = s.width / 2;
  const hd = s.depth / 2;
  const corners: Vec3[] = (
    [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ] as const
  ).map(([u, v]) => fromLocal(frame, [s.center[0] + u, s.center[1] + v, 0]));
  return { points: [a], closable: null, solid: [], dashed: [[...corners, corners[0] as Vec3]], invalid: false };
}

/** 回転の入力: 押した時点のボリュームと、押した点・今の点(回転のハンドルの高さの水平面との交点のサイト座標の xy)。 */
export interface RotateVerticalInput {
  readonly volume: Volume;
  readonly start: Point2;
  readonly current: Point2;
  readonly shift?: boolean;
}

/** 形の中心(局所座標の中心の w = 0 の点)のサイト座標の xy。 */
export function verticalCenterXY(volume: Volume): Point2 {
  const [u, v] = heightAxis(volume);
  const p = fromLocal(frameOf(volume), [u, v, 0]);
  return [p[0], p[1]];
}

/**
 * 垂直の面の回転(詳細設計 §4.57): 形の中心のサイト座標の xy の周りの角の差を 1°(Shift で 15°)に丸めて向きに足し、中心が動かないように
 * 面の点を求め直す。局所座標の形と厚みは変えない。向きの畳みと丸めは finalizeVolume。
 */
export function rotateVerticalVolume(input: RotateVerticalInput): Volume {
  const { volume, start, current } = input;
  const plane = volume.plane;
  if (plane === undefined || plane.headingDeg === undefined) return volume;
  const c = verticalCenterXY(volume);
  const a0 = Math.atan2(start[1] - c[1], start[0] - c[0]);
  const a1 = Math.atan2(current[1] - c[1], current[0] - c[0]);
  const delta = roundAngle(((a1 - a0) * 180) / Math.PI, input.shift === true);
  const headingDeg = fold180(plane.headingDeg + delta);
  const u = heightAxis(volume)[0];
  const f = frameOf({ id: volume.id, orientation: 'vertical', plane: { origin: [0, 0], headingDeg } });
  const cos = f === null || f.u !== undefined ? 1 : f.cos;
  const sin = f === null || f.u !== undefined ? 0 : f.sin;
  const origin: Point2 = [c[0] - u * cos, c[1] - u * sin];
  return finalizeVolume({ ...volume, plane: { ...plane, origin, headingDeg } });
}

/** 一覧から移るときの向き(詳細設計 §4.59・§4.71): 垂直は手前から面を見る水平の向き −e_w、自由は −w、水平は null(今の向きのまま)。 */
export function volumeFacing(volume: Volume): Vec3 | null {
  const f = frameOf(volume);
  if (f === null) return null;
  if (f.u !== undefined) return [0 - f.w[0], 0 - f.w[1], 0 - f.w[2]];
  // −e_w = (−sin h, cos h, 0)。0 − x・x + 0 で −0 を出さない。
  return [0 - f.sin, f.cos + 0, 0];
}

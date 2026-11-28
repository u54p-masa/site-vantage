// スペースクリアの形状編集の取っ手(垂直変形・回転)の純関数(詳細設計 §62.18.2、機能設計 §62.4.3・§62.14.8)。移植元は mmview2 の pc-hide-volume-handles.ts。
// 取っ手の置き場(画面の px)・出し入れの状態の移り変わり(時刻は呼び手が渡す)・回転の角を持つ。DOM・three・タイマーに触らない。
// 形・色・大きさ・当たり・猶予はクロップの箱の頂点のホバーの取っ手(crop-box.ts・crop-handle-hover.ts)と同じにし、並びだけを逆(隅に近い側から垂直変形 → 回転)にする。
import { ROTATE_GRACE_MS } from './crop-handle-hover.ts';
import { ROTATE_HANDLE_HIT_PX, ROTATE_HANDLE_PX } from './crop-box.ts';

/** 取っ手の値(px・ms・度)。 */
export const HIDE_GRIP = {
  /** 丸の半径(px)。 */
  radiusPx: ROTATE_HANDLE_PX,
  /** 当たりの半径(px)。 */
  hitPx: ROTATE_HANDLE_HIT_PX,
  /** 隅から垂直変形の取っ手の中心までの離れ(px。隅に近い側)。 */
  verticalOffsetPx: 30,
  /** 隅から回転の取っ手の中心までの離れ(px)。 */
  rotateOffsetPx: 58,
  /** 外れてから出し続ける猶予(ms)。 */
  graceMs: ROTATE_GRACE_MS,
  /** 回転の取っ手で、局所の視線と面の成す角がこれ(度)未満の移動を無視する。 */
  rotateMinAngleDeg: 10,
} as const;

/** 外側の向きが決まらないとみなす、箱の中心と隅の画面の距離(px)。 */
const MIN_DIRECTION_PX = 1;
/** 回転の角が定まらないとみなす、点と中心の距離(m)。 */
const ROTATION_MIN_RADIUS_M = 0.001;

/** 面(局所の Z の下 / 上)。 */
export type HideFace = 'bottom' | 'top';
/** 取っ手の種類。 */
export type HideGripKind = 'vertical' | 'rotate';

/** 取っ手を出す隅・頂点(面と番号)。 */
export interface HideGripCorner {
  readonly face: HideFace;
  readonly index: number;
}

/** 出し入れの状態。corner は出している隅、leftAt は外れた時刻(数えていなければ null)、hovered は載せている取っ手。 */
export interface HideGripState {
  readonly corner: HideGripCorner | null;
  readonly leftAt: number | null;
  readonly hovered: HideGripKind | null;
}

export const HIDE_GRIP_IDLE: HideGripState = { corner: null, leftAt: null, hovered: null };

/** カーソルが指しているもの: 隅・頂点のハンドル / 出している隅の取っ手 / それ以外(中点・何も無い・canvas の外)。 */
export type HideGripPointee = { readonly kind: 'corner'; readonly corner: HideGripCorner } | { readonly kind: 'grip'; readonly grip: HideGripKind } | { readonly kind: 'none' };

/** 画面の点(px)。 */
export interface HidePx {
  readonly x: number;
  readonly y: number;
}

/** 取っ手の置き場(画面の px)。direction は外側の単位の向き。 */
export interface HideGripLayout {
  readonly direction: HidePx;
  readonly vertical: HidePx;
  readonly rotate: HidePx;
}

const sameCorner = (a: HideGripCorner | null, b: HideGripCorner): boolean => a !== null && a.face === b.face && a.index === b.index;

/** 出している隅: 外れた時刻が無いか、今 − 外れた時刻 < 猶予のときだけ(ちょうど猶予は切れ)。 */
export function hideGripTarget(s: HideGripState, now: number): HideGripCorner | null {
  if (s.corner === null) return null;
  return s.leftAt === null || now - s.leftAt < HIDE_GRIP.graceMs ? s.corner : null;
}

/** 猶予が切れる時刻(出している隅と外れた時刻がそろうときだけ)。 */
export function hideGripDeadline(s: HideGripState): number | null {
  return s.corner !== null && s.leftAt !== null ? s.leftAt + HIDE_GRIP.graceMs : null;
}

/**
 * 次の状態(変わらなければ同じ物を返す)。隅・頂点 X なら X を出す(猶予の残りによらず替える)。出している隅の取っ手 k なら外れた時刻を消して k を載せる。
 * それ以外は、出していなければ出していない、数えていなければ今から数える(数えていればそのまま。始まりを延ばさない)。
 */
export function nextHideGripState(s: HideGripState, pointee: HideGripPointee, now: number): HideGripState {
  if (pointee.kind === 'corner') {
    if (sameCorner(s.corner, pointee.corner) && s.leftAt === null && s.hovered === null) return s;
    return { corner: { face: pointee.corner.face, index: pointee.corner.index }, leftAt: null, hovered: null };
  }
  const target = hideGripTarget(s, now);
  if (target === null) return s === HIDE_GRIP_IDLE ? s : HIDE_GRIP_IDLE;
  if (pointee.kind === 'grip') return s.leftAt === null && s.hovered === pointee.grip ? s : { corner: target, leftAt: null, hovered: pointee.grip };
  return s.leftAt === null ? { corner: target, leftAt: now, hovered: null } : s;
}

/** 取っ手の置き場: 箱の中心の px から隅の px へ向かう単位の向き d を外側とし、垂直変形を 隅 + 30 d、回転を 隅 + 58 d に置く。中心が無い・1 px 未満なら d = (0, −1)。 */
export function hideGripLayout(corner: HidePx, center: HidePx | null): HideGripLayout {
  let direction: HidePx = { x: 0, y: -1 };
  if (center !== null) {
    const dx = corner.x - center.x;
    const dy = corner.y - center.y;
    const len = Math.hypot(dx, dy);
    if (len >= MIN_DIRECTION_PX) direction = { x: dx / len, y: dy / len };
  }
  const at = (offset: number): HidePx => ({ x: corner.x + direction.x * offset, y: corner.y + direction.y * offset });
  return { direction, vertical: at(HIDE_GRIP.verticalOffsetPx), rotate: at(HIDE_GRIP.rotateOffsetPx) };
}

/** 回転の角(度): 中心から見た from → to の角を (−180, 180] で返す(反時計回りが正)。どちらかが中心から 0.001 m 未満なら null。 */
export function hideRotationAngleDeg(center: readonly [number, number], from: readonly [number, number], to: readonly [number, number]): number | null {
  const ax = from[0] - center[0];
  const ay = from[1] - center[1];
  const bx = to[0] - center[0];
  const by = to[1] - center[1];
  if (Math.hypot(ax, ay) < ROTATION_MIN_RADIUS_M || Math.hypot(bx, by) < ROTATION_MIN_RADIUS_M) return null;
  const deg = (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
  return deg <= -180 ? 180 : deg;
}

/** 局所の視線と面(局所の X-Y と平行)の成す角が minDeg 未満か(|d.z| < sin(minDeg)·|d|)。 */
export function hideRayTooShallow(dir: readonly [number, number, number], minDeg: number): boolean {
  return Math.abs(dir[2]) < Math.sin((minDeg * Math.PI) / 180) * Math.hypot(dir[0], dir[1], dir[2]);
}

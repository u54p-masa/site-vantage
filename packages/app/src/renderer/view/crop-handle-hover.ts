// クロップの箱の頂点のホバーで出す取っ手(回転と垂直変形の 2 つ。出し入れは組で同じ)の出し入れ(詳細設計 §10.14.3)。頂点(角の四角)にカーソルを載せると、その頂点の 2 つの取っ手を出し、
// 頂点と取っ手のどれからも外れてから ROTATE_GRACE_MS の間は出し続ける(その間に取っ手へ載せればつかめる。載せている間は消えない)。
// 時刻は呼び手が渡す(時計を差し替えて試せる)純関数だけ。DOM・three・タイマーを持たない。

/** 頂点と取っ手から外れても回転の取っ手を出し続ける時間(ms)。 */
export const ROTATE_GRACE_MS = 1000;

/** 出し入れの状態。corner は取っ手を出す頂点(出していなければ null)、leftAt は頂点と取っ手から外れた時刻(載せている間は null)。 */
export interface RotateHoverState {
  readonly corner: number | null;
  readonly leftAt: number | null;
}

export const ROTATE_HOVER_IDLE: RotateHoverState = { corner: null, leftAt: null };

/** カーソルが指しているもの: 頂点(角の四角)・出している回転か垂直変形の取っ手・それ以外(null。他の取っ手と、canvas の外を含む)。 */
export type RotateHoverTarget = { readonly kind: 'corner'; readonly corner: number } | { readonly kind: 'rotate' | 'vertical'; readonly corner: number } | null;

/** 今 time に取っ手を出す頂点(出さなければ null)。外れてから ROTATE_GRACE_MS 以上経っていれば出さない。 */
export function rotateHoverCorner(s: RotateHoverState, time: number): number | null {
  if (s.corner === null) return null;
  return s.leftAt === null || time - s.leftAt < ROTATE_GRACE_MS ? s.corner : null;
}

/** 消える時刻(出していないか、載せている間は null)。呼び手はこの時刻に描き直す。 */
export function rotateHoverDeadline(s: RotateHoverState): number | null {
  return s.corner === null || s.leftAt === null ? null : s.leftAt + ROTATE_GRACE_MS;
}

/**
 * カーソルの移動で次の状態を求める。頂点に載せればその頂点で出し続ける(別の頂点へ移ればすぐ替える)。出している頂点の回転か垂直変形の取っ手に載せれば出し続ける。
 * それ以外へ外れたら、その時刻から猶予を数え始める(数えている間にまた外れても始まりは変えない)。猶予が過ぎていれば先に消す。
 */
export function nextRotateHover(s: RotateHoverState, target: RotateHoverTarget, time: number): RotateHoverState {
  const shown = rotateHoverCorner(s, time);
  if (target !== null && target.kind === 'corner') return shown === target.corner && s.leftAt === null ? s : { corner: target.corner, leftAt: null };
  if (shown === null) return s === ROTATE_HOVER_IDLE ? s : ROTATE_HOVER_IDLE;
  if (target !== null && target.corner === shown) return s.leftAt === null ? s : { corner: shown, leftAt: null };
  return s.leftAt === null ? { corner: shown, leftAt: time } : s;
}

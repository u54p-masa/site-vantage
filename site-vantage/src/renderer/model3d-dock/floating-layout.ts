// 3D モデルの操作パネルの浮いた窓の大きさと位置の純関数(詳細設計 §64.3、機能設計 §64.5)。位置は中央パネルの左上からの CSS の px。

export const FLOAT_WIDTH_PX = 340;
/** 窓の見出しの高さ(中央パネルの中に残す高さ)。 */
export const FLOAT_HEAD_PX = 30;
/** 窓の高さの上限を中央パネルの高さから引く量。 */
export const FLOAT_MARGIN_PX = 16;

export interface FloatPos {
  readonly x: number;
  readonly y: number;
}

export interface FloatArea {
  readonly width: number;
  readonly height: number;
}

const fin = (v: number): number => (Number.isFinite(v) ? v : 0);
const clamp = (v: number, max: number): number => Math.min(Math.max(fin(v), 0), Math.max(0, fin(max)));

/** 窓の左上を中央パネルの中へ挟む(横は窓の幅、縦は見出しまでを中に残す)。 */
export function clampFloat(pos: FloatPos, area: FloatArea): FloatPos {
  return { x: clamp(pos.x, area.width - FLOAT_WIDTH_PX), y: clamp(pos.y, area.height - FLOAT_HEAD_PX) };
}

/** ドラッグの位置(押した時点の位置に動いた量を足して挟む)。 */
export function dragFloat(start: FloatPos, dx: number, dy: number, area: FloatArea): FloatPos {
  return clampFloat({ x: start.x + dx, y: start.y + dy }, area);
}

/** 窓の高さの上限。 */
export function floatMaxHeight(area: FloatArea): number {
  return Math.max(FLOAT_HEAD_PX, fin(area.height) - FLOAT_MARGIN_PX);
}

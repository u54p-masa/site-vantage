// 3D モデルの操作パネルの浮いた窓の大きさと位置の純関数(詳細設計 §64.3、機能設計 §64.5)。位置は中央パネルの左上からの CSS の px。
// 寸法は mmview2 の `floating-panel/cad-float-parts.ts` の `CAD_MODEL_PANEL_WIDTH`(280)と `floating-panel.scss` の `.drag-handle`(26 px)・`min-height: 64px` の写し。

export const FLOAT_WIDTH_PX = 280;
/** 窓の見出し(移動ハンドル)の高さ(中央パネルの中に残す高さ)。 */
export const FLOAT_HEAD_PX = 26;
/** 窓の高さの上限を中央パネルの高さから引く量。 */
export const FLOAT_MARGIN_PX = 16;
/** ふちで伸縮する窓の最小の高さ(mmview2 の `minSize.height`)。 */
export const FLOAT_MIN_HEIGHT_PX = 64;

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

/** 窓の左上を中央パネルの中へ挟む(横は窓の幅、縦は見出しまでを中に残す)。幅は覚えた幅(伸縮した後の値)で、省けば既定の幅。 */
export function clampFloat(pos: FloatPos, area: FloatArea, width = FLOAT_WIDTH_PX): FloatPos {
  return { x: clamp(pos.x, area.width - Math.max(FLOAT_WIDTH_PX, fin(width))), y: clamp(pos.y, area.height - FLOAT_HEAD_PX) };
}

/** ドラッグの位置(押した時点の位置に動いた量を足して挟む)。 */
export function dragFloat(start: FloatPos, dx: number, dy: number, area: FloatArea, width = FLOAT_WIDTH_PX): FloatPos {
  return clampFloat({ x: start.x + dx, y: start.y + dy }, area, width);
}

/** 窓の高さの上限。 */
export function floatMaxHeight(area: FloatArea): number {
  return Math.max(FLOAT_HEAD_PX, fin(area.height) - FLOAT_MARGIN_PX);
}

/** 伸縮で覚える幅(最小の幅を下回らない整数。非有限は最小の幅)。 */
export function floatWidthToSave(width: number): number {
  return Math.max(FLOAT_WIDTH_PX, Math.round(fin(width)));
}

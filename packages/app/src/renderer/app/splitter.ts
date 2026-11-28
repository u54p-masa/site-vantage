// 列の幅(詳細設計 §1.4・機能設計 §2.7)。Angular に依存しない。保存した幅は変えず、表示の幅だけをウィンドウに収める。
import { SETTINGS_LIMITS } from '../../shared/bridge-api.ts';

export const SPLITTER_PX = 5;
export const MIN_CENTER_PX = 320;

export interface ColumnState {
  readonly left: { readonly open: boolean; readonly width: number };
  readonly right: { readonly open: boolean; readonly width: number };
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** ウィンドウの幅に収めた左右の列の幅(閉じた列は 0)。足りないときは左 → 右の順に下限まで縮める。 */
export function fitColumns(total: number, s: ColumnState): { readonly left: number; readonly right: number } {
  let l = s.left.open ? clamp(s.left.width, SETTINGS_LIMITS.leftPanel.min, SETTINGS_LIMITS.leftPanel.max) : 0;
  let r = s.right.open ? clamp(s.right.width, SETTINGS_LIMITS.rightPanel.min, SETTINGS_LIMITS.rightPanel.max) : 0;
  const splitters = (s.left.open ? SPLITTER_PX : 0) + (s.right.open ? SPLITTER_PX : 0);
  let over = l + r + splitters + MIN_CENTER_PX - total;
  if (over > 0 && s.left.open) {
    const cut = Math.min(over, l - SETTINGS_LIMITS.leftPanel.min);
    l -= cut;
    over -= cut;
  }
  if (over > 0 && s.right.open) r -= Math.min(over, r - SETTINGS_LIMITS.rightPanel.min);
  return { left: l, right: r };
}

/** ドラッグで決める列の幅: 上限と下限に挟み、中央に 320 px を残す。 */
export function dragColumnWidth(side: 'left' | 'right', want: number, total: number, otherWidth: number): number {
  const limits = side === 'left' ? SETTINGS_LIMITS.leftPanel : SETTINGS_LIMITS.rightPanel;
  const splitters = SPLITTER_PX + (otherWidth > 0 ? SPLITTER_PX : 0);
  return Math.max(limits.min, Math.min(want, limits.max, total - otherWidth - splitters - MIN_CENTER_PX));
}

/** 境目のドラッグを追う(押した境目で pointer を捕まえ、move に位置を渡し、離したら done を呼ぶ)。左ボタン以外は無視する。 */
export function trackSplitDrag(e: PointerEvent, move: (ev: PointerEvent) => void, done: () => void): void {
  if (e.button !== 0) return;
  e.preventDefault();
  const target = e.target as HTMLElement;
  target.setPointerCapture(e.pointerId);
  const up = (): void => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', up);
    target.removeEventListener('pointercancel', up);
    done();
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', up);
  target.addEventListener('pointercancel', up);
}

/** 地図の区画の上に残す 3D 表示の高さ(詳細設計 §21.4.11)。 */
export const MIN_VIEW_PX = 160;

/** 中央パネルの高さ total に収めた地図の区画の高さ: [下限, max(下限, total − 3D 表示 − 境目)] に挟む。保存した高さは変えない。 */
export function fitMapHeight(total: number, height: number): number {
  const min = SETTINGS_LIMITS.mapPanel.min;
  const max = Math.max(min, Math.min(SETTINGS_LIMITS.mapPanel.max, total - MIN_VIEW_PX - SPLITTER_PX));
  return Math.max(min, Math.min(max, height));
}

/** ドラッグで決める地図の区画の高さ(fitMapHeight と同じ範囲)。 */
export function dragMapHeight(want: number, total: number): number {
  return fitMapHeight(total, want);
}

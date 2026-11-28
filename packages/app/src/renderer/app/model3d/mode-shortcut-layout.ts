// 操作モードのショートカットの並べ方の定数と算出(詳細設計 §14.14.7)。mmview2 `floating-panel/mode-shortcut-layout.ts` の写し。
// 並べる箱の測り・ResizeObserver・行の状態(signal)は使う側の部品(model3d-ops-panel.ts)が持つ。DOM・Angular・three に触れない。
import { FLOAT_WIDTH_PX } from '../../model3d-dock/floating-layout.ts';

/** 1 行の送り幅(px)。ボタンの高さ 44 + 行の間 4。 */
export const MODE_SHORTCUT_ROW_STEP = 48;
/** 1 行の数の下限(最小幅のパネルでちょうどこの数が並ぶボタンの幅を基準にする)。 */
export const MODE_SHORTCUTS_MIN_PER_ROW = 4;
/** 右の ▲▼ の欄の幅(px)。 */
export const MODE_SHORTCUT_NAV_WIDTH = 24;
/** ボタンの間(px)。 */
export const MODE_SHORTCUT_GAP = 4;
/** ホイールで 1 行送ったあと、次を受けない間隔(ms)。 */
export const MODE_SHORTCUT_WHEEL_INTERVAL_MS = 250;

/**
 * 1 行に並ぶ数。最小幅のパネル(浮いた窓の既定の幅)でちょうど 4 個並ぶボタンの幅を基準にし、今の箱の幅に入るだけ並べる(下限 4 個)。
 * @param viewportWidth 並べる箱の今の幅
 * @param navShown ▲▼ の欄を描いているか
 * @param panelWidth 宿の外形の幅(測れなければ null。そのときは今の幅を最小幅とみなす)
 */
export function modeShortcutsPerRow(viewportWidth: number, navShown: boolean, panelWidth: number | null): number {
  const gap = MODE_SHORTCUT_GAP;
  const minPerRow = MODE_SHORTCUTS_MIN_PER_ROW;
  const withNav = viewportWidth - (navShown ? 0 : MODE_SHORTCUT_NAV_WIDTH);
  const minViewport = panelWidth !== null ? withNav - (panelWidth - FLOAT_WIDTH_PX) : withNav;
  const base = Math.max(1, (minViewport - gap * (minPerRow - 1)) / minPerRow);
  return Math.max(minPerRow, Math.floor((viewportWidth + gap) / (base + gap)));
}

/** 1 行のときに見せる行。選んでいるモードの位置があればその行、無ければ前の行を [0, 行の数 − 1] に丸める。 */
export function modeShortcutRowFor(index: number | null, perRow: number, previousRow: number | null, rowCount: number): number {
  if (index !== null && index >= 0) return Math.floor(index / perRow);
  return Math.max(0, Math.min(previousRow ?? 0, rowCount - 1));
}

/** ホイールの答え: 何もしない / 既定のスクロールだけ止める / 止めて 1 行送る。 */
export type ModeShortcutWheelDecision = { readonly kind: 'ignore' } | { readonly kind: 'block' } | { readonly kind: 'move'; readonly row: number; readonly at: number };

/** 1 行表示のときのマウスホイール。送れる向きのときだけ既定のスクロールを止め、前に送ってから間隔未満なら止めるだけにする。 */
export function modeShortcutWheel(input: { readonly expanded: boolean; readonly deltaY: number; readonly row: number; readonly rowCount: number; readonly timeStamp: number; readonly lastAt: number }): ModeShortcutWheelDecision {
  if (input.expanded || input.deltaY === 0) return { kind: 'ignore' };
  const target = input.row + (input.deltaY > 0 ? 1 : -1);
  if (target < 0 || target >= input.rowCount) return { kind: 'ignore' };
  if (input.timeStamp - input.lastAt < MODE_SHORTCUT_WHEEL_INTERVAL_MS) return { kind: 'block' };
  return { kind: 'move', row: target, at: input.timeStamp };
}

/** その位置のボタンが見えるか(すべて表示か、その位置の行が見せる行)。 */
export function modeShortcutVisible(index: number, perRow: number, row: number, expanded: boolean): boolean {
  return expanded || Math.floor(index / perRow) === row;
}

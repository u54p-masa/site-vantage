// 境目の比率と列の幅(詳細設計 §2.20・§4.47・§4.70)。中央の列(ビューと地図)・左の列(データセット・パノラマ・全周)・右の列(一覧と属性)の境目と、左右の列の幅の境目が使う。
// 比率は localStorage に覚え、読めない・範囲の外なら既定。Angular に依存しない(vitest で試すため)。

/** 覚えた比率(読めない・数でない・0 < r < 1 の外・例外なら既定)。 */
export function readRatio(key: string, fallback: number): number {
  try {
    const text = localStorage.getItem(key);
    const v = text === null ? NaN : Number(text);
    return Number.isFinite(v) && v > 0 && v < 1 ? v : fallback;
  } catch {
    return fallback;
  }
}

export function writeRatio(key: string, ratio: number): void {
  try {
    localStorage.setItem(key, String(ratio));
  } catch {
    // 覚えられなくても動きは変わらない。
  }
}

/**
 * ドラッグの位置 clientY から上の枠の比率を求める。境目の上端は clientY − grabPx(grabPx は押したときの境目の上端から押した位置までの距離)とし、
 * つかんだ所で境目が跳ねず、動かした量だけ動く。上の枠の高さは [minPx, 使える高さ − minPx] に挟む。
 * 使える高さ(箱の高さ − 境目の太さ)が 2 × minPx 以下なら null(比率を変えない)。
 */
export function topPaneRatio(clientY: number, top: number, height: number, splitterPx: number, minPx: number, grabPx: number): number | null {
  const usable = height - splitterPx;
  if (usable <= 2 * minPx) return null;
  const px = Math.min(Math.max(clientY - grabPx - top, minPx), usable - minPx);
  return px / usable;
}

/**
 * 下の枠の比率(箱全体の使える高さに対して)。上の枠は minTopPx、下の枠は minBottomPx を残す(機能設計 §2.6.1)。
 * 使える高さが足りなければ null(比率を変えない)。grabPx は topPaneRatio と同じ。
 */
export function bottomPaneRatio(clientY: number, top: number, height: number, splitterPx: number, minTopPx: number, minBottomPx: number, grabPx: number): number | null {
  const usable = height - splitterPx;
  if (usable <= minTopPx + minBottomPx) return null;
  const topPx = Math.min(Math.max(clientY - grabPx - top, minTopPx), usable - minBottomPx);
  return 1 - topPx / usable;
}

/** 覚えた幅(px。読めない・数でない・0 以下・例外なら既定)。 */
export function readWidth(key: string, fallback: number): number {
  try {
    const text = localStorage.getItem(key);
    const v = text === null ? NaN : Number(text);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  } catch {
    return fallback;
  }
}

/** 幅を覚える(覚えられなくても動きは変わらない)。 */
export function writeWidth(key: string, width: number): void {
  writeRatio(key, width);
}

/** 左右の列の幅の決まり(px)。中央の列には minCenter を残す。 */
export interface ColumnLimits {
  readonly minLeft: number;
  readonly minRight: number;
  readonly minCenter: number;
  /** 左右の境目の太さの合計。 */
  readonly splitters: number;
}

/**
 * ウィンドウの幅に収めた左右の列の幅。覚えた幅は変えずに表示だけ縮める側で使う。足りないときは左 → 右の順に最小まで縮め、
 * 最小どうしでも足りなければ最小のまま(中央の列が縮む)。
 */
export function fitColumns(total: number, left: number, right: number, limits: ColumnLimits): { readonly left: number; readonly right: number } {
  let l = Math.max(left, limits.minLeft);
  let r = Math.max(right, limits.minRight);
  let over = l + r + limits.splitters + limits.minCenter - total;
  if (over > 0) {
    const cut = Math.min(over, l - limits.minLeft);
    l -= cut;
    over -= cut;
    r -= Math.min(over, r - limits.minRight);
  }
  return { left: l, right: r };
}

/** ドラッグで決める列の幅。もう一方の列は otherWidth のまま、中央の列に minCenter を残す範囲に挟む。 */
export function dragColumnWidth(want: number, min: number, total: number, otherWidth: number, limits: Pick<ColumnLimits, 'minCenter' | 'splitters'>): number {
  return Math.max(min, Math.min(want, total - otherWidth - limits.splitters - limits.minCenter));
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

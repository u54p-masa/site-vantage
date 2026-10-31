// 境目の比率(詳細設計 §2.20・§4.47)。中央の列(ビューと地図)と左の列(データセットとパノラマ)の境目が使う。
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

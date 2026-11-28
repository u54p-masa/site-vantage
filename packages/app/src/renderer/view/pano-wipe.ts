// パノラマ → パノラマの切り替わりの演出の式(詳細設計 §31.3.1、機能設計 §31.2)。画面の中央から円が広がって次のパノラマが現れる。
// 円の半径は経過 / 所要をイージング(ease-in-out の 3 次)した割合で 0 → 画面の対角の半分 + ぼかしの幅まで広げる(最後に四隅までぼかしの外側が届く)。
// WebGL を持たない純関数(写真の球のシェーダへ渡す値を作る)。

/** 切り替わりの所要(ms)。0 以下なら演出せずに即座に切り替える。 */
export const PANO_WIPE_MS = 1000;
/** 円の縁のぼかしの幅(CSS px)。 */
export const PANO_WIPE_FEATHER_PX = 24;

/** ease-in-out の 3 次(0 → 0、0.5 → 0.5、1 → 1。範囲の外は 0・1 に丸める)。 */
export function easeInOutCubic(t: number): number {
  if (!(t > 0)) return 0;
  if (t >= 1) return 1;
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** 経過(ms)の割合 0〜1。所要が 0 以下なら 1(終わり)。 */
export function wipeProgress(elapsedMs: number, durationMs: number): number {
  if (!(durationMs > 0)) return 1;
  if (!(elapsedMs > 0)) return 0;
  return Math.min(1, elapsedMs / durationMs);
}

/** シェーダへ渡す円(描画の画素。中心・半径・ぼかしの幅)。 */
export interface WipeCircle {
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly feather: number;
}

/**
 * 割合 progress の円。width・height は CSS px、pixelRatio で描画の画素へ換える。半径は ease(progress) × (対角の半分 + ぼかしの幅)で、
 * 0 で 0、1 で四隅がぼかしの外側(新しいパノラマだけ)になる。
 */
export function wipeCircle(progress: number, width: number, height: number, pixelRatio: number, featherPx = PANO_WIPE_FEATHER_PX): WipeCircle {
  const pr = pixelRatio > 0 ? pixelRatio : 1;
  const w = Math.max(0, width) * pr;
  const h = Math.max(0, height) * pr;
  const feather = Math.max(0, featherPx) * pr;
  return { cx: w / 2, cy: h / 2, radius: easeInOutCubic(progress) * (Math.hypot(w, h) / 2 + feather), feather };
}

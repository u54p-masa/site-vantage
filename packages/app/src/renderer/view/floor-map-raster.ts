// フロアマップの地図の画像の墨と縮めた段(詳細設計 §21.4.6、機能設計 §20.5.3)。canvas を知らない純関数。
// kke の実物のグリッドマップは RGBA で、背景は透明、点の濃さを不透明度(色と不透明度が同じ値の灰)で持ち、壁は黒の不透明、空いた所は白の不透明。
// そのまま縮めて描くと細い壁と点が抜けて薄く見えるので、白の上の暗さを濃くした墨にし、暗いほうを残して半分ずつ縮めた段を前もって作る。

/** 墨の濃さの倍率。 */
export const MAP_INK_GAIN = 2.5;
/** 段を作るのを止める長い辺(px)。 */
export const MAP_INK_MIN_SIDE = 64;

export interface InkLevel {
  readonly ink: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** RGBA の画素 → 墨の不透明度(不透明度 × (255 − 明るさ) ÷ 255 × MAP_INK_GAIN を 0〜255 に丸める。明るさは RGB の平均)。 */
export function gridmapInk(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const lum = ((rgba[o] ?? 0) + (rgba[o + 1] ?? 0) + (rgba[o + 2] ?? 0)) / 3;
    const dark = ((rgba[o + 3] ?? 0) * (255 - lum)) / 255;
    out[i] = Math.min(255, Math.round(dark * MAP_INK_GAIN));
  }
  return out;
}

/** 2 × 2 の最大で半分へ縮める(端の奇数の列・行はあるものだけで)。 */
export function poolMax(ink: Uint8Array, width: number, height: number): InkLevel {
  const w = Math.ceil(width / 2);
  const h = Math.ceil(height / 2);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let dy = 0; dy < 2; dy++) {
        const sy = y * 2 + dy;
        if (sy >= height) continue;
        for (let dx = 0; dx < 2; dx++) {
          const sx = x * 2 + dx;
          if (sx >= width) continue;
          m = Math.max(m, ink[sy * width + sx] ?? 0);
        }
      }
      out[y * w + x] = m;
    }
  }
  return { ink: out, width: w, height: h };
}

/** 段 0(元の大きさ)から、長い辺が MAP_INK_MIN_SIDE 以下になるまで poolMax した段の列。 */
export function inkLevels(ink: Uint8Array, width: number, height: number): readonly InkLevel[] {
  const levels: InkLevel[] = [{ ink, width, height }];
  let last = levels[0]!;
  while (Math.max(last.width, last.height) > MAP_INK_MIN_SIDE) {
    last = poolMax(last.ink, last.width, last.height);
    levels.push(last);
  }
  return levels;
}

/** 画面の 1 px に当たる画像の画素の数 perPx から段: floor(log2(perPx)) を 0〜count − 1 へ丸める(perPx ≤ 1・数でなければ 0)。 */
export function levelForScale(perPx: number, count: number): number {
  if (!(perPx > 1) || count <= 1) return 0;
  return Math.min(count - 1, Math.floor(Math.log2(perPx)));
}

/** 墨の不透明度 → 黒の RGBA(ImageData に渡す)。 */
export function inkRgba(ink: Uint8Array): Uint8ClampedArray {
  const out = new Uint8ClampedArray(ink.length * 4);
  for (let i = 0; i < ink.length; i++) out[i * 4 + 3] = ink[i]!;
  return out;
}

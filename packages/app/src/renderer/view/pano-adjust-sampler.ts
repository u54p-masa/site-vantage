// パノラマの画質調整の写真の統計の取り方(詳細設計 §68.6、機能設計 §68.3)。写真(正距円筒の ImageBitmap)を小さなキャンバスに描いて画素を読む。
// 寸法・閾値・件数は mmview2 の pano-adjust-sampler.ts(移植元 rvc-app2 の PanoAdjustService.sampleHistogram / measureNoise / measureCast)の写し。
// 移植元は IVION のタイル(1 枚 512〜1,024 px)ごとに描くので、ここでは写真を 512 px 角の区画に分けて同じ「タイル」として扱う(panoTiles)。
// 計算の後半(分位点・中央値・倍率)は pano-adjust-math.ts の純関数が受け持つ。キャンバスは引数の ctx2d で作る(単体試験は偽物に替える)。
import { castGain, noiseFromDiffs, statsFromHistogram, type PanoStats, type WbGain } from './pano-adjust-math.ts';

/** 描ける画像と、その中の区画(元の画素)と幅。 */
export interface TileImage {
  readonly image: CanvasImageSource;
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
  readonly width: number;
}

/** 読むのに使う 2D の文脈(CanvasRenderingContext2D のうち使う所だけ)。 */
export interface SamplerContext {
  clearRect(x: number, y: number, w: number, h: number): void;
  drawImage(image: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number, dw: number, dh: number): void;
  getImageData(x: number, y: number, w: number, h: number): { readonly data: ArrayLike<number> };
}

/** 一辺 size の 2D の文脈を作る(作れなければ null)。 */
export type SamplerContextFactory = (size: number) => SamplerContext | null;

/** 解像度の低いタイル(128 px のサムネイル)は見ない。縮小でならされた分布を測ってしまうため(移植元と同じ)。 */
const MIN_TILE_WIDTH = 256;

/** 写真を分ける区画の一辺(px)。移植元の IVION のタイルの幅に近い大きさ。 */
export const PANO_TILE_PX = 512;

/** 既定の文脈(OffscreenCanvas、無ければ DOM のキャンバス。どちらも無ければ null)。 */
export const defaultSamplerContext: SamplerContextFactory = (size) => {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true });
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    return canvas.getContext('2d', { willReadFrequently: true });
  } catch {
    return null;
  }
};

/**
 * 正距円筒の写真を、横 cols = clamp(幅 / 512, 1, 8)・縦 rows = max(1, cols / 2) の区画に分ける。並びは赤道に近い段から、同じ段の組では
 * 市松(列と段の和の偶奇)の順。ヒストグラムが先頭の 8 枚だけを見るので、真上・真下より見回す高さの一帯を、経度の全体から取るため。
 */
export function panoTiles(image: CanvasImageSource & { readonly width: number; readonly height: number }): TileImage[] {
  const w = image.width;
  const h = image.height;
  if (!(w > 0 && h > 0)) return [];
  const cols = Math.min(8, Math.max(1, Math.floor(w / PANO_TILE_PX)));
  const rows = Math.max(1, Math.floor(cols / 2));
  const sw = w / cols;
  const sh = h / rows;
  const cells: { tile: TileImage; band: number; parity: number; col: number; row: number }[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      cells.push({ tile: { image, sx: col * sw, sy: row * sh, sw, sh, width: Math.round(sw) }, band: Math.abs(row + 0.5 - rows / 2), parity: (col + row) % 2, col, row });
    }
  }
  cells.sort((a, b) => a.band - b.band || a.parity - b.parity || a.row - b.row || a.col - b.col);
  return cells.map((c) => c.tile);
}

/** 幅の大きい順に重複なく並べる(256 px 未満は除く)。同じ画像の同じ区画を重複とみなす。 */
export function pickTiles(tiles: readonly TileImage[]): TileImage[] {
  const seen = new Set<string>();
  const ids = new Map<CanvasImageSource, number>();
  const out: TileImage[] = [];
  for (const tile of tiles) {
    if (tile.width < MIN_TILE_WIDTH) continue;
    if (!ids.has(tile.image)) ids.set(tile.image, ids.size);
    const key = `${ids.get(tile.image)}:${tile.sx}:${tile.sy}:${tile.sw}:${tile.sh}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tile);
  }
  return out.sort((a, b) => b.width - a.width);
}

function draw(g: SamplerContext, tile: TileImage, size: number): ArrayLike<number> {
  g.drawImage(tile.image, tile.sx, tile.sy, tile.sw, tile.sh, 0, 0, size, size);
  return g.getImageData(0, 0, size, size).data;
}

/** 明るさのヒストグラム(256 段)。大きい順に 8 枚まで 96 × 96 に縮めて数える。画素が 500 以下なら null。 */
export function sampleHistogram(tiles: readonly TileImage[], ctx2d: SamplerContextFactory = defaultSamplerContext): Float64Array | null {
  const g = ctx2d(96);
  if (!g) return null;
  const hist = new Float64Array(256);
  let pixels = 0;
  for (const tile of pickTiles(tiles).slice(0, 8)) {
    try {
      g.clearRect(0, 0, 96, 96);
      const d = draw(g, tile, 96);
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const l = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
        hist[Math.min(255, Math.max(0, Math.round(l)))]!++;
        pixels++;
      }
    } catch {
      // 読めない画像は飛ばす(閉じた ImageBitmap など)
    }
  }
  return pixels > 500 ? hist : null;
}

/** ノイズ量。暗い平坦な部分(明るさ 0.45 以下)の隣り合う画素の差を 128 × 128 で集め、中央値を返す。集まらなければ null。 */
export function sampleNoise(tiles: readonly TileImage[], ctx2d: SamplerContextFactory = defaultSamplerContext): number | null {
  const g = ctx2d(128);
  if (!g) return null;
  const diffs: number[] = [];
  for (const tile of tiles) {
    if (diffs.length > 6000) break;
    if (tile.width < MIN_TILE_WIDTH) continue;
    try {
      const d = draw(g, tile, 128);
      const lum = (i: number): number => (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) / 255;
      for (let y = 0; y < 127; y++) {
        for (let x = 0; x < 127; x++) {
          const i = (y * 128 + x) * 4;
          const l = lum(i);
          if (l > 0.45) continue; // 明るい所は模様が強く、ノイズが埋もれる
          diffs.push(Math.abs(l - lum(i + 4)));
        }
      }
    } catch {
      // 読めない画像は飛ばす
    }
  }
  return noiseFromDiffs(diffs);
}

/** 色かぶりの倍率。中間調(0.06〜0.9)の画素の各色の平均を 64 × 64 で取る。 */
export function sampleCast(tiles: readonly TileImage[], ctx2d: SamplerContextFactory = defaultSamplerContext): WbGain {
  const g = ctx2d(64);
  let r = 0;
  let gg = 0;
  let b = 0;
  let n = 0;
  if (g) {
    for (const tile of tiles) {
      if (tile.width < MIN_TILE_WIDTH) continue;
      try {
        const d = draw(g, tile, 64);
        for (let i = 0; i < d.length; i += 4) {
          const l = (0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!) / 255;
          if (l < 0.06 || l > 0.9) continue;
          r += d[i]!;
          gg += d[i + 1]!;
          b += d[i + 2]!;
          n++;
        }
      } catch {
        // 読めない画像は飛ばす
      }
    }
  }
  return castGain(r, gg, b, n);
}

/** 写真 1 枚の統計とヒストグラム(自動補正の曲線に使う)。 */
export interface PanoMeasure {
  readonly stats: PanoStats;
  readonly hist: Float64Array;
}

/** ノイズが測れなかったときの値(移植元の初期値)。 */
export const DEFAULT_NOISE = 0.02;

/**
 * 写真 1 枚を測る(移植元の ensureStats の 1 枚分)。ヒストグラムが取れなければ null(プリセットは「解析できませんでした」、つまみは意図をそのまま当てる)。
 * ノイズが測れなければ DEFAULT_NOISE。
 */
export function measurePano(image: CanvasImageSource & { readonly width: number; readonly height: number }, ctx2d: SamplerContextFactory = defaultSamplerContext): PanoMeasure | null {
  const tiles = panoTiles(image);
  const hist = sampleHistogram(tiles, ctx2d);
  if (hist === null) return null;
  const noise = sampleNoise(tiles, ctx2d) ?? DEFAULT_NOISE;
  return { stats: statsFromHistogram(hist, noise, sampleCast(tiles, ctx2d)), hist };
}

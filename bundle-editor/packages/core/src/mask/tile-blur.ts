// タイルのぼかし(詳細設計 §4.16)。sharp に依存するのはこのモジュールだけ(§1.1)。
// sharp は静的に import しない(inspect・roundtrip・init はネイティブのモジュールを読まない。§1.2)。loadSharp で初めて読み込む。
import type sharpModule from 'sharp';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import type { PanoramaMethod } from '../project/schema.ts';
import { SECRET_RED, SECRET_WHITE, secretCellPx, secretCoverage } from './secret-pattern.ts';
import { pixelsPerDegree, wrapCubePixel, wrapEquirectPixel, type LevelGeometry, type LevelSizes } from './projection.ts';

/** sharp の既定の export の型。 */
export type Sharp = typeof sharpModule;

/** 復号したタイルの保持の上限(worker ごと)。超えたら最も前に使ったものから捨てる。 */
export const TILE_CACHE_BYTES = 24 * 1_048_576;

/** fill の色を渡さなかったときの色(既定の塗りつぶしの色 #808080)。 */
export const FILL_RGB = [128, 128, 128] as const;

/** sharp の blur の σ の下限。 */
const MIN_SIGMA = 0.3;

let sharpPromise: Promise<Sharp> | null = null;

/**
 * sharp を読み込む(2 度目からは同じものを返す)。読み込んだ時に sharp.concurrency(1)・sharp.cache(false) にする。
 * worker の中では最初のパノラマの仕事のときに、主スレッドでは export でパノラマを開くときにプールを作る前に呼ぶ(§4.16)。
 */
export async function loadSharp(): Promise<Sharp> {
  sharpPromise ??= import('sharp').then((module) => {
    const sharp = module.default;
    sharp.concurrency(1);
    sharp.cache(false);
    return sharp;
  });
  return sharpPromise;
}

// ---- 強さの換算(§4.16・§4.13) ----

/** gaussian の σ_px(下限 0.3 で切り上げ)と縁の幅 r = ⌈3σ_px⌉。size は正距円筒の W、キューブの面の一辺 N。 */
export function gaussianParams(format: LevelGeometry['format'], size: number, strengthDeg: number): { readonly sigma: number; readonly radius: number } {
  const sigma = Math.max(MIN_SIGMA, strengthDeg * pixelsPerDegree(format, size));
  return { sigma, radius: Math.ceil(3 * sigma) };
}

/** mosaic のマスの一辺 c = max(1, round(強さ × 1 度あたりの画素))。 */
export function mosaicCell(format: LevelGeometry['format'], size: number, strengthDeg: number): number {
  return Math.max(1, Math.round(strengthDeg * pixelsPerDegree(format, size)));
}

// ---- 復号と保持 ----

/** sRGB の RGB 8 ビットの生の画素(幅 × 高さ × 3)。 */
export interface RgbImage {
  readonly width: number;
  readonly height: number;
  readonly data: Buffer;
}

/** 復号したタイル(元のバイト列から)。 */
export interface DecodedTile extends RgbImage {
  readonly index: number;
  readonly geometry: LevelGeometry;
  readonly format: 'jpeg' | 'webp';
  readonly isProgressive: boolean;
  readonly chromaSubsampling: string | null;
}

export interface TileDecoderOptions {
  /** 保持の上限(既定 TILE_CACHE_BYTES。試験で差し替える)。 */
  readonly cacheBytes?: number;
  /** sharp で画素を復号するたびに呼ぶ(試験で復号の回数を数える)。 */
  readonly onDecode?: (index: number) => void;
}

/**
 * 画像タイルを元のバイト列から復号し、段の大きさを LevelSizes で検査して、合計 cacheBytes まで保持する(最も前に使ったものから捨てる)。
 * 元のバイト列は作った時に写しを取らずに持つ(setEntry で差し替えても、縁にはいつも元の画素を使う)。
 */
export class TileDecoder {
  readonly #sharp: Sharp;
  readonly #sources: readonly Uint8Array[];
  readonly #entry: string;
  readonly #sizes: LevelSizes;
  readonly #limit: number;
  readonly #onDecode: ((index: number) => void) | undefined;
  /** Map の挿入の順を使った順にする(取り出すたびに入れ直す)。 */
  readonly #cache = new Map<number, DecodedTile>();
  #cachedBytes = 0;

  constructor(sharp: Sharp, sources: readonly Uint8Array[], entry: string, sizes: LevelSizes, options: TileDecoderOptions = {}) {
    this.#sharp = sharp;
    this.#sources = sources;
    this.#entry = entry;
    this.#sizes = sizes;
    this.#limit = options.cacheBytes ?? TILE_CACHE_BYTES;
    this.#onDecode = options.onDecode;
  }

  /** タイル index の見出しだけを読んで幅・高さを返す(画素は復号しない)。読めなければ null。 */
  async headerSize(index: number): Promise<{ readonly width: number; readonly height: number } | null> {
    const source = this.#sources[index];
    if (source === undefined) return null;
    try {
      const meta = await this.#sharp(source).metadata();
      return { width: meta.width, height: meta.height };
    } catch {
      return null;
    }
  }

  /**
   * タイル index を復号する(保持していればそれを返す)。形式が jpeg・webp でない・復号に失敗すれば TILE_FORMAT、
   * 大きさが段と合わなければ LevelSizes の誤り(TILE_FORMAT・DEPTH_FORMAT)。
   */
  async decode(index: number): Promise<DecodedTile> {
    const cached = this.#cache.get(index);
    if (cached !== undefined) {
      this.#cache.delete(index);
      this.#cache.set(index, cached);
      return cached;
    }
    const tileError = (cause?: unknown): BundleEditorError =>
      new BundleEditorError(ERROR_CODES.TILE_FORMAT, { entry: this.#entry, index }, cause === undefined ? undefined : { cause });
    const source = this.#sources[index];
    if (source === undefined) throw new RangeError(`nvr のエントリの番号が範囲外: ${index}`);
    let meta: Awaited<ReturnType<ReturnType<Sharp>['metadata']>>;
    let decoded: { data: Buffer; info: { width: number; height: number } };
    try {
      meta = await this.#sharp(source).metadata();
      if (meta.format !== 'jpeg' && meta.format !== 'webp') throw tileError();
      this.#onDecode?.(index);
      decoded = await this.#sharp(source).removeAlpha().toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
    } catch (error) {
      if (error instanceof BundleEditorError) throw error;
      throw tileError(error);
    }
    // removeAlpha と sRGB への変換の後は 3 チャンネル。
    const { width, height } = decoded.info;
    const geometry = this.#sizes.accept(index, width, height);
    const tile: DecodedTile = {
      index,
      geometry,
      width,
      height,
      data: decoded.data,
      format: meta.format,
      isProgressive: meta.isProgressive,
      chromaSubsampling: meta.chromaSubsampling ?? null,
    };
    this.#remember(tile);
    return tile;
  }

  #remember(tile: DecodedTile): void {
    this.#cache.set(tile.index, tile);
    this.#cachedBytes += tile.data.length;
    for (const [index, old] of this.#cache) {
      if (this.#cachedBytes <= this.#limit) break;
      this.#cache.delete(index);
      this.#cachedBytes -= old.data.length;
    }
  }
}

// ---- 段の上の画素の引き方とキャンバス ----

/** 段 geometry の面 face のタイル (row, col) の番号 k(詳細設計 §2.3 の割り当て)。 */
export function tileIndexAt(geometry: LevelGeometry, face: number, row: number, col: number): number {
  return geometry.format === 'equirect' ? geometry.level * 32 + row * 8 + col : geometry.level * 48 + face * 8 + row * 2 + col;
}

/** 段(と深度)の外の画素を中へ引く(§4.13。正距円筒は輪と極の向こう、キューブは隣の面)。 */
export function wrapLevelPixel(
  geometry: Pick<LevelGeometry, 'format' | 'width' | 'height'>,
  face: number,
  x: number,
  y: number,
): { readonly face: number; readonly x: number; readonly y: number } {
  if (x >= 0 && x < geometry.width && y >= 0 && y < geometry.height) return { face, x, y };
  if (geometry.format === 'equirect') {
    const [px, py] = wrapEquirectPixel(geometry.width, geometry.height, x, y);
    return { face, x: px, y: py };
  }
  const p = wrapCubePixel(geometry.width, face, x, y);
  return { face: p.face, x: p.a, y: p.b };
}

/**
 * 段 geometry の面 face の (left, top) から width × height の範囲の元の画素を集めたキャンバス。
 * 段の外の画素は §4.13 の引き方で引く。画素は引き先のタイルごとにまとめ、そのタイルを 1 度だけ復号して写す。
 */
export async function buildCanvas(
  decoder: TileDecoder,
  geometry: LevelGeometry,
  face: number,
  left: number,
  top: number,
  width: number,
  height: number,
): Promise<RgbImage> {
  const { tileWidth, tileHeight } = geometry;
  // 画素ごとの引き先のタイルは型付き配列に持ち(画素ごとに JS の配列へ積むと、VLX の最上段で数十 MB のヒープを使い捨てるため)、
  // タイルの中の位置は写す時に引き直す(画素ごとに持つと最上段で 10 MB 増える。詳細設計 §4.19)。
  const count = width * height;
  /** キャンバスの画素 → 引き先のタイルの並び(tiles)の位置。 */
  const slotOfPixel = new Uint16Array(count);
  /** 引き先のタイルの番号(初めて現れた順)。 */
  const tiles: number[] = [];
  const slotOfTile = new Map<number, number>();
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const p = wrapLevelPixel(geometry, face, left + i, top + j);
      const k = tileIndexAt(geometry, p.face, Math.floor(p.y / tileHeight), Math.floor(p.x / tileWidth));
      let slot = slotOfTile.get(k);
      if (slot === undefined) {
        slot = tiles.length;
        tiles.push(k);
        slotOfTile.set(k, slot);
      }
      slotOfPixel[j * width + i] = slot;
    }
  }
  const data = Buffer.alloc(count * 3);
  for (let slot = 0; slot < tiles.length; slot++) {
    const tile = await decoder.decode(tiles[slot] as number);
    for (let n = 0; n < count; n++) {
      if (slotOfPixel[n] !== slot) continue;
      const i = n % width;
      const p = wrapLevelPixel(geometry, face, left + i, top + (n - i) / width);
      const to = n * 3;
      const from = ((p.y % tileHeight) * tileWidth + (p.x % tileWidth)) * 3;
      data[to] = tile.data[from] as number;
      data[to + 1] = tile.data[from + 1] as number;
      data[to + 2] = tile.data[from + 2] as number;
    }
  }
  return { width, height, data };
}

// ---- ぼかし ----

/** 変えるタイル 1 枚の位置と対象。 */
export interface BlurTileInput {
  readonly index: number;
  readonly geometry: LevelGeometry;
  /** キューブの面(正距円筒は 0)。 */
  readonly face: number;
  /** タイルの左上(段・面の上の画素)。 */
  readonly left: number;
  readonly top: number;
  /** 1 px 広げた後の対象(タイルの幅 × 高さ。0 でなければ対象)。 */
  readonly target: Uint8Array;
  readonly method: PanoramaMethod;
  /** 視角の度(fill は null。gaussian・mosaic は計画が既定値で埋める)。 */
  readonly strengthDeg: number | null;
  /** fill の塗る 8 ビットの色(pano-mask.ts の panoFillColor で決めたもの。省けば FILL_RGB)。 */
  readonly fillRgb?: readonly [number, number, number];
  /** fill を色でなく㊙の模様で塗るか。 */
  readonly secret?: boolean;
}

/** タイルをぼかした、再符号化する前の RGB の画素を返す(対象でない画素は元のまま)。 */
export async function blurTilePixels(sharp: Sharp, decoder: TileDecoder, input: BlurTileInput): Promise<DecodedTile & { readonly blurred: Buffer }> {
  const tile = await decoder.decode(input.index);
  const { tileWidth: tw, tileHeight: th } = input.geometry;
  const out = Buffer.from(tile.data);
  const each = (fn: (x: number, y: number, o: number) => void): void => {
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) if (input.target[y * tw + x] !== 0) fn(x, y, (y * tw + x) * 3);
    }
  };
  if (input.method === 'fill' && input.secret === true) {
    const cell = secretCellPx(input.geometry.format, input.geometry.width);
    each((x, y, o) => {
      const a = secretCoverage(input.left + x, input.top + y, cell);
      for (let c = 0; c < 3; c++) out[o + c] = Math.round((SECRET_WHITE[c] as number) * (1 - a) + (SECRET_RED[c] as number) * a);
    });
  } else if (input.method === 'fill') {
    const rgb = input.fillRgb ?? FILL_RGB;
    each((_x, _y, o) => {
      out[o] = rgb[0];
      out[o + 1] = rgb[1];
      out[o + 2] = rgb[2];
    });
  } else if (input.method === 'gaussian') {
    const { sigma, radius } = gaussianParams(input.geometry.format, input.geometry.width, input.strengthDeg as number);
    // キャンバスは対象の画素の外接矩形に幅 r の縁を足した範囲だけにする(sharp の blur の核の半径は約 1.8σ_px で r = ⌈3σ_px⌉ より小さく、
    // 対象の画素の値は外接矩形から r より外の画素に依らない。対象から離れた隣のタイルを復号しない。§4.16)。
    let minX = tw;
    let maxX = -1;
    let minY = th;
    let maxY = -1;
    each((x, y) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    });
    if (maxX < 0) return { ...tile, blurred: out };
    const canvas = await buildCanvas(
      decoder,
      input.geometry,
      input.face,
      input.left + minX - radius,
      input.top + minY - radius,
      maxX - minX + 1 + 2 * radius,
      maxY - minY + 1 + 2 * radius,
    );
    const blurred = await sharp(canvas.data, { raw: { width: canvas.width, height: canvas.height, channels: 3 } })
      .blur(sigma)
      .raw()
      .toBuffer();
    each((x, y, o) => {
      const from = ((y - minY + radius) * canvas.width + (x - minX + radius)) * 3;
      out[o] = blurred[from] as number;
      out[o + 1] = blurred[from + 1] as number;
      out[o + 2] = blurred[from + 2] as number;
    });
  } else {
    const c = mosaicCell(input.geometry.format, input.geometry.width, input.strengthDeg as number);
    // マスは段・面の左上を原点にし、段・面の端で切れたマスはそのまま小さいマスにする(輪・面をまたがない)。
    const { width: fw, height: fh } = input.geometry;
    const left = Math.floor(input.left / c) * c;
    const top = Math.floor(input.top / c) * c;
    const right = Math.min(fw, (Math.floor((input.left + tw - 1) / c) + 1) * c);
    const bottom = Math.min(fh, (Math.floor((input.top + th - 1) / c) + 1) * c);
    const canvas = await buildCanvas(decoder, input.geometry, input.face, left, top, right - left, bottom - top);
    const averages = new Map<number, readonly [number, number, number]>();
    const average = (cx: number, cy: number): readonly [number, number, number] => {
      const key = cy * fw + cx;
      const cached = averages.get(key);
      if (cached !== undefined) return cached;
      const x0 = cx * c - left;
      const y0 = cy * c - top;
      const x1 = Math.min(fw, (cx + 1) * c) - left;
      const y1 = Math.min(fh, (cy + 1) * c) - top;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const o = (y * canvas.width + x) * 3;
          r += canvas.data[o] as number;
          g += canvas.data[o + 1] as number;
          b += canvas.data[o + 2] as number;
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      // 四捨五入(0.5 は切り上げ)を整数で: ⌊(2 × 和 + n) / 2n⌋。
      const round = (s: number): number => Math.floor((2 * s + n) / (2 * n));
      const value = [round(r), round(g), round(b)] as const;
      averages.set(key, value);
      return value;
    };
    each((x, y, o) => {
      const value = average(Math.floor((input.left + x) / c), Math.floor((input.top + y) / c));
      out[o] = value[0];
      out[o + 1] = value[1];
      out[o + 2] = value[2];
    });
  }
  return { ...tile, blurred: out };
}

/**
 * 符号化し直す。jpeg は品質 92・元の isProgressive・元が 4:4:4 なら 4:4:4 それ以外は 4:2:0(libvips は品質 90 以上で既定の間引きを
 * 止めるので必ず明示する)。webp は品質 90 の非可逆。ICC・EXIF は付けない。
 */
export async function encodeTile(
  sharp: Sharp,
  pixels: Buffer,
  tile: Pick<DecodedTile, 'width' | 'height' | 'format' | 'isProgressive' | 'chromaSubsampling'>,
): Promise<Buffer> {
  const image = sharp(pixels, { raw: { width: tile.width, height: tile.height, channels: 3 } });
  if (tile.format === 'webp') return image.webp({ quality: 90, lossless: false }).toBuffer();
  return image
    .jpeg({ quality: 92, progressive: tile.isProgressive, chromaSubsampling: tile.chromaSubsampling === '4:4:4' ? '4:4:4' : '4:2:0' })
    .toBuffer();
}

// 上面図の計算(機能設計 §2.34.8・§2.34.9・詳細設計 §2.34.5・§4.75.6)。段の選択・床の高さ・座標の変換・ノードの順次読み・画素・PNG。外部に触れず(読む口は受け取る)、worker と試験が同じものを使う。
import { crc32, deflateSync } from 'node:zlib';

/** 使う点の数の上限(段ごとの累計がこれを超えない最も深い段まで使う)。 */
export const TOP_VIEW_MAX_POINTS = 5_000_000;
/** 使う高さの範囲: 床の高さからの下側(m)。 */
export const TOP_VIEW_BELOW_M = 0.2;
/** 使う高さの範囲: 床の高さからの上側(m)。 */
export const TOP_VIEW_ABOVE_M = 2.0;
/** footprint の無い地点の、cam_head の高さから床までの目安(m)。 */
export const TOP_VIEW_HEAD_HEIGHT_M = 1.7;
/** 点の間隔に掛ける倍率。 */
export const TOP_VIEW_SPACING_FACTOR = 1.5;
/** 図の解像度の下限(m / px)。 */
export const TOP_VIEW_MIN_RESOLUTION = 0.02;
/** 図の長い辺の上限(px)。 */
export const TOP_VIEW_MAX_SIDE = 4096;

/** 使う最も深い段と、読むノードの名前(点の数 0 を除く)。 */
export interface TopViewNodes {
  readonly level: number;
  readonly names: readonly string[];
}

/** 名前の長さ − 1 を段とし、根から累計が上限を超えない最も深い段までのノードを選ぶ。根の段だけで超えても根の段は使う。 */
export function pickTopViewNodes(nodes: readonly { readonly name: string; readonly pointCount: number }[]): TopViewNodes {
  const perLevel = new Map<number, number>();
  for (const n of nodes) perLevel.set(n.name.length - 1, (perLevel.get(n.name.length - 1) ?? 0) + n.pointCount);
  let level = 0;
  let total = 0;
  for (const [l, points] of [...perLevel.entries()].sort((a, b) => a[0] - b[0])) {
    total += points;
    if (total > TOP_VIEW_MAX_POINTS) break;
    level = l;
  }
  return { level, names: nodes.filter((n) => n.pointCount > 0 && n.name.length - 1 <= level).map((n) => n.name) };
}

/** 地点の床の高さの中央値(footprint の z、無ければ position の z − 1.7。偶数個は中の 2 つの平均)。空なら null。 */
export function topViewFloorZ(panoramas: readonly { readonly footprint: readonly number[] | null; readonly position: readonly number[] }[]): number | null {
  if (panoramas.length === 0) return null;
  const zs = panoramas.map((p) => (p.footprint === null ? p.position[2]! - TOP_VIEW_HEAD_HEIGHT_M : p.footprint[2]!)).sort((a, b) => a - b);
  const mid = zs.length >> 1;
  return zs.length % 2 === 1 ? zs[mid]! : (zs[mid - 1]! + zs[mid]!) / 2;
}

/** 図の画素(8 ビット RGBA)と、占有図と同じ形の置き方。 */
export interface TopViewImage {
  readonly width: number;
  readonly height: number;
  /** 白黒の画素。 */
  readonly rgba: Uint8Array;
  /** 実物の色の画素(色を溜めないなら null)。 */
  readonly colorRgba: Uint8Array | null;
  readonly resolution: number;
  /** [x の最小, y の最小, 0]。 */
  readonly origin: readonly [number, number, number];
}

/** 高さの範囲の点の xy を溜め、外接矩形が決まった後で画素を数える(§4.75.6)。溜める量は選んだノードの点の数の和が上限。 */
export class TopViewCanvas {
  readonly #xy: Float64Array;
  /** 8 ビットの色(r, g, b の並び)。色を溜めないなら null。 */
  readonly #rgb: Uint8Array | null;
  readonly #colorDivisor: number;
  readonly #zMin: number;
  readonly #zMax: number;
  #count = 0;

  /** capacity は選んだノードの点の数の和。floorZ は床の高さ。colorDivisor は色を 8 ビットへ直す割る数(null なら色を溜めない)。 */
  constructor(capacity: number, floorZ: number, colorDivisor: number | null = null) {
    this.#xy = new Float64Array(capacity * 2);
    this.#rgb = colorDivisor === null ? null : new Uint8Array(capacity * 3);
    this.#colorDivisor = colorDivisor ?? 1;
    this.#zMin = floorZ - TOP_VIEW_BELOW_M;
    this.#zMax = floorZ + TOP_VIEW_ABOVE_M;
  }

  /** データセット座標の点(x, y, z の並び)のうち、高さの範囲(両端を含む)のものだけ溜める。色を溜めるなら colors は同じ順の r, g, b の並び。 */
  add(positions: ArrayLike<number>, colors: ArrayLike<number> | null = null): void {
    const rgb = this.#rgb;
    for (let i = 0; i + 2 < positions.length; i += 3) {
      const z = positions[i + 2]!;
      if (z < this.#zMin || z > this.#zMax) continue;
      this.#xy[this.#count * 2] = positions[i]!;
      this.#xy[this.#count * 2 + 1] = positions[i + 1]!;
      if (rgb !== null && colors !== null) {
        for (let c = 0; c < 3; c++) rgb[this.#count * 3 + c] = Math.min(255, Math.floor(colors[i + c]! / this.#colorDivisor));
      }
      this.#count++;
    }
  }

  /** 外接矩形・res・画素の数え・不透明度を求める。点が無ければ null。level は使う最も深い段。 */
  finish(spacing: number, level: number): TopViewImage | null {
    const n = this.#count;
    if (n === 0) return null;
    const xy = this.#xy;
    let [xMin, yMin, xMax, yMax] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let k = 0; k < n; k++) {
      const x = xy[k * 2]!;
      const y = xy[k * 2 + 1]!;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
      if (y < yMin) yMin = y;
      if (y > yMax) yMax = y;
    }
    const extent = Math.max(xMax - xMin, yMax - yMin);
    const resolution = Math.max((spacing / 2 ** level) * TOP_VIEW_SPACING_FACTOR, TOP_VIEW_MIN_RESOLUTION, extent / TOP_VIEW_MAX_SIDE);
    const width = sideOf(xMax - xMin, resolution);
    const height = sideOf(yMax - yMin, resolution);
    const counts = new Uint32Array(width * height);
    // 点の入る画素(色の平均でも使う。点ごとの配列を増やさないよう都度求める)。
    const pixelOf = (k: number): number => {
      // 丸めの分は添字を端へ寄せる(§2.34.5)。
      const i = Math.min(width - 1, Math.floor((xy[k * 2]! - xMin) / resolution));
      const j = Math.max(0, height - 1 - Math.floor((xy[k * 2 + 1]! - yMin) / resolution));
      return j * width + i;
    };
    for (let k = 0; k < n; k++) counts[pixelOf(k)]!++;
    const rgba = opacityImage(counts);
    return { width, height, rgba, colorRgba: this.#rgb === null ? null : colorImage(this.#rgb, n, pixelOf, counts), resolution, origin: [xMin, yMin, 0] };
  }
}

/** 辺の画素数(切り上げ・最小 1・上限 4096)。 */
function sideOf(length: number, resolution: number): number {
  return Math.min(TOP_VIEW_MAX_SIDE, Math.max(1, Math.ceil(length / resolution)));
}

/** 点の数 → RGBA。RGB は白で固定し、不透明度は 95 パーセンタイル(nearest-rank)を 1 とした比の平方根。点の入った画素の α は 1 以上。 */
function opacityImage(counts: Uint32Array): Uint8Array {
  const filled = counts.filter((c) => c > 0).sort();
  const p95 = filled[Math.ceil(filled.length * 0.95) - 1]!;
  const rgba = new Uint8Array(counts.length * 4).fill(255);
  for (let k = 0; k < counts.length; k++) {
    const c = counts[k]!;
    rgba[k * 4 + 3] = c === 0 ? 0 : Math.max(1, Math.round(Math.min(1, Math.sqrt(c / p95)) * 255));
  }
  return rgba;
}

/** 実物の色の RGBA: RGB は画素に入った点の色の平均(四捨五入)、点の入った画素は不透明。和の配列は 1 本を R・G・B で使い回す(§4.75.6)。 */
function colorImage(rgb: Uint8Array, n: number, pixelOf: (k: number) => number, counts: Uint32Array): Uint8Array {
  const out = new Uint8Array(counts.length * 4);
  const sums = new Uint32Array(counts.length);
  for (let c = 0; c < 3; c++) {
    sums.fill(0);
    for (let k = 0; k < n; k++) sums[pixelOf(k)]! += rgb[k * 3 + c]!;
    for (let p = 0; p < counts.length; p++) if (counts[p]! > 0) out[p * 4 + c] = Math.round(sums[p]! / counts[p]!);
  }
  for (let p = 0; p < counts.length; p++) if (counts[p]! > 0) out[p * 4 + 3] = 255;
  return out;
}

/** PNG の 1 つのチャンク。 */
function pngChunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(data, crc32(head.subarray(4))), 0);
  return Buffer.concat([head, data, tail]);
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 8 ビット RGBA・インターレース無しの PNG(sharp を読み取りプロセスへ持ち込まないため自前で書く。§4.75.6)。 */
export function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // ビット深度
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height); // 各行の先頭はフィルタの種類 0
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  // Buffer はプールを共有しうるので、PNG だけの領域へ写す(所有権を移せるように)。
  return new Uint8Array(Buffer.concat([PNG_SIGNATURE, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', new Uint8Array(0))]));
}

/** 整数の座標(x, y, z の並び)に scale・offset を当てたデータセット座標。 */
export function scalePositions(ints: ArrayLike<number>, scale: readonly number[], offset: readonly number[]): Float64Array {
  const out = new Float64Array(ints.length);
  for (let i = 0; i < ints.length; i += 3) {
    out[i] = ints[i]! * scale[0]! + offset[0]!;
    out[i + 1] = ints[i + 1]! * scale[1]! + offset[1]!;
    out[i + 2] = ints[i + 2]! * scale[2]! + offset[2]!;
  }
  return out;
}

/** 図を作った結果(worker の応答の形)。 */
export type TopViewOutcome =
  | { readonly t: 'done'; readonly png: Uint8Array; readonly colorPng: Uint8Array | null; readonly resolution: number; readonly origin: readonly [number, number, number] }
  | { readonly t: 'empty' }
  | { readonly t: 'failed' };

/** 図の材料(点群の開き方は呼び手が持つ)。 */
export interface TopViewSource {
  readonly nodes: readonly { readonly name: string; readonly pointCount: number }[];
  readonly spacing: number;
  readonly scale: readonly number[];
  readonly offset: readonly number[];
  readonly floorZ: number;
  /** 色を 8 ビットへ直す割る数(色の属性が無ければ null)。 */
  readonly colorDivisor: number | null;
  /** ノードの整数の座標と色を読む。 */
  readNode(name: string, pointCount: number): Promise<{ readonly positions: ArrayLike<number>; readonly colors: ArrayLike<number> | null }>;
  /** 止めるか(ノードの間で見る)。 */
  stopping(): boolean;
}

/** 選んだノードを順に読んで図を作る。止めたら null。1 ノードでも読めなければ failed(欠けた図を出さない)。 */
export async function buildTopView(source: TopViewSource): Promise<TopViewOutcome | null> {
  try {
    const { level, names } = pickTopViewNodes(source.nodes);
    const counts = new Map(source.nodes.map((n) => [n.name, n.pointCount]));
    const canvas = new TopViewCanvas(
      names.reduce((sum, name) => sum + counts.get(name)!, 0),
      source.floorZ,
      source.colorDivisor,
    );
    for (const name of names) {
      if (source.stopping()) return null;
      const node = await source.readNode(name, counts.get(name)!);
      canvas.add(scalePositions(node.positions, source.scale, source.offset), node.colors);
    }
    const image = canvas.finish(source.spacing, level);
    if (image === null) return { t: 'empty' };
    return { t: 'done', png: encodeRgbaPng(image.width, image.height, image.rgba), colorPng: image.colorRgba === null ? null : encodeRgbaPng(image.width, image.height, image.colorRgba), resolution: image.resolution, origin: image.origin };
  } catch {
    return { t: 'failed' };
  }
}

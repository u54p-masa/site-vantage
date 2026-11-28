// 方向と画素(詳細設計 §4.13・機能設計 §3.9)。cam_head の局所座標の方向と、段・深度の画素の相互の対応。
// 正距円筒: 経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°、方向 = (cos 緯度 cos 経度, cos 緯度 sin 経度, sin 緯度)。
// キューブ: 面 0 前(+x)・1 後(−x)・2 左(+y)・3 右(−y)・4 上(+z)・5 下(−z)。面の位置 (a, b) から u = 2a / N − 1・v = 2b / N − 1 として
// 前 (1, −u, −v)・後 (−1, u, −v)・左 (u, 1, −v)・右 (−u, −1, −v)・上 (v, −u, 1)・下 (−v, −u, −1)。
// 「位置」は段の画像の上の連続の座標(左上が原点、画素 i の中心は i + 0.5)、「画素」は整数の番号。
import type { Quat, Vec3 } from '../bundle/transform.ts';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { NVR_IMAGE_COUNT, slotOf, type NvrFormat } from '../nvr/layout.ts';

/** キューブの面の番号(nvr/layout.ts の CUBE_FACES と同じ並び)。 */
export const FACE = { front: 0, back: 1, left: 2, right: 3, up: 4, down: 5 } as const;

/** 画像の段の数(正距円筒 128 ÷ 32、キューブ 192 ÷ 48)。 */
export const LEVEL_COUNT = 4;

/** 正距円筒の段・深度のタイルの並び(横 8 × 縦 4)。キューブは面ごとに横 2 × 縦 4。 */
const TILES_ACROSS = { equirect: 8, cubemap: 2 } as const satisfies Record<NvrFormat, number>;

/** 段の上の面の位置(キューブ)。 */
export interface FacePosition {
  readonly face: number;
  readonly a: number;
  readonly b: number;
}

/** 四元数 q([w, x, y, z])の回転 R(q) を v に当てる(局所 → サイト。転置ではない。§4.13)。 */
export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const [w, qx, qy, qz] = q;
  const [vx, vy, vz] = v;
  // t = 2 (q.xyz × v)、v' = v + w t + q.xyz × t
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [vx + w * tx + (qy * tz - qz * ty), vy + w * ty + (qz * tx - qx * tz), vz + w * tz + (qx * ty - qy * tx)];
}

const DEG = Math.PI / 180;

/** 正距円筒の位置 (x, y) → 単位方向。 */
export function equirectDirection(width: number, height: number, x: number, y: number): Vec3 {
  const lon = (180 - (x / width) * 360) * DEG;
  const lat = (90 - (y / height) * 180) * DEG;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
}

/** 方向 → 正距円筒の位置 (x, y)。x は [0, W) にそろえる。方向は正規化しなくてよい。 */
export function equirectPosition(width: number, height: number, d: Vec3): readonly [number, number] {
  const [dx, dy, dz] = d;
  const lon = Math.atan2(dy, dx) / DEG;
  const lat = Math.atan2(dz, Math.hypot(dx, dy)) / DEG;
  // 経度は [−180°, 180°] なので x は [0, W]。W(経度 −180°)だけを 0 へ戻す。
  const x = ((180 - lon) / 360) * width;
  return [x >= width ? x - width : x, ((90 - lat) / 180) * height];
}

/** キューブの面 face の位置 (a, b) → 単位方向。面の外の位置(u・v が ±1 を超える)も面の平面を延ばして方向にする。 */
export function cubeDirection(size: number, face: number, a: number, b: number): Vec3 {
  const u = (2 * a) / size - 1;
  const v = (2 * b) / size - 1;
  let d: Vec3;
  switch (face) {
    case FACE.front:
      d = [1, -u, -v];
      break;
    case FACE.back:
      d = [-1, u, -v];
      break;
    case FACE.left:
      d = [u, 1, -v];
      break;
    case FACE.right:
      d = [-u, -1, -v];
      break;
    case FACE.up:
      d = [v, -u, 1];
      break;
    case FACE.down:
      d = [-v, -u, -1];
      break;
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
  const n = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / n, d[1] / n, d[2] / n];
}

/**
 * 方向 → キューブの面と位置。面は成分の絶対値が最大の軸で選ぶ。
 * 絶対値が並んだとき(面の縁・隅の方向)は x → y → z の順に先の軸を採る(詳細設計 §4.13 で実装に任せた選び方)。
 */
export function cubePosition(size: number, d: Vec3): FacePosition {
  const [x, y, z] = d;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    if (x > 0) {
      face = FACE.front;
      u = -y / ax;
      v = -z / ax;
    } else {
      face = FACE.back;
      u = y / ax;
      v = -z / ax;
    }
  } else if (ay >= az) {
    if (y > 0) {
      face = FACE.left;
      u = x / ay;
      v = -z / ay;
    } else {
      face = FACE.right;
      u = -x / ay;
      v = -z / ay;
    }
  } else if (z > 0) {
    face = FACE.up;
    u = -y / az;
    v = x / az;
  } else {
    face = FACE.down;
    u = -y / az;
    v = -x / az;
  }
  return { face, a: ((u + 1) * size) / 2, b: ((v + 1) * size) / 2 };
}

/**
 * 正距円筒の段の外の画素を段の中へ引く(縁のキャンバス・1 px の広げ・余裕の広げで共通)。
 * 横は輪にし、上下の端を越えたら (x + W/2, 折り返した y) にする。
 */
export function wrapEquirectPixel(width: number, height: number, x: number, y: number): readonly [number, number] {
  let px = x;
  let py = y;
  if (py < 0) {
    py = -1 - py;
    px += width / 2;
  } else if (py >= height) {
    py = 2 * height - 1 - py;
    px += width / 2;
  }
  px %= width;
  if (px < 0) px += width;
  return [px, py];
}

/** キューブの面の外の画素を、面の平面を延ばした u・v から方向を作り、逆で面と画素を最近傍で引く。面の中ならそのまま。 */
export function wrapCubePixel(size: number, face: number, a: number, b: number): FacePosition {
  if (a >= 0 && a < size && b >= 0 && b < size) return { face, a, b };
  const p = cubePosition(size, cubeDirection(size, face, a + 0.5, b + 0.5));
  const clamp = (value: number): number => Math.min(size - 1, Math.max(0, Math.floor(value)));
  return { face: p.face, a: clamp(p.a), b: clamp(p.b) };
}

/** 段の画素の番号 → その中心を含む深度の画素の番号(⌊(x + 0.5) × 深度の幅 / 段の幅⌋)。キューブは面ごとに同じ式。 */
export function depthPixelOf(levelSize: number, depthSize: number, x: number): number {
  return Math.floor(((x + 0.5) * depthSize) / levelSize);
}

/** 視角 1 度あたりの画素。size は正距円筒の W、キューブの面の一辺 N。 */
export function pixelsPerDegree(format: NvrFormat, size: number): number {
  return format === 'equirect' ? size / 360 : (size / 2) * DEG;
}

/** 深度の大きさ(正距円筒は 8 × 4 タイルを並べた W × H の画像、キューブは面ごとに 2 × 4 タイルを並べた一辺 N の面を width・height の両方に入れる)。 */
export interface DepthGeometry {
  readonly format: NvrFormat;
  readonly width: number;
  readonly height: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
}

/** 段の大きさ(並べ方は深度と同じ)。 */
export interface LevelGeometry extends DepthGeometry {
  readonly level: number;
}

/** タイルの大きさから段の大きさを求める(正距円筒 W = 8 × タイルの幅・H = W / 2、キューブ N = 2 × タイルの幅)。 */
export function levelGeometry(format: NvrFormat, level: number, tileWidth: number, tileHeight: number): LevelGeometry {
  const width = TILES_ACROSS[format] * tileWidth;
  return { format, level, width, height: format === 'equirect' ? width / 2 : width, tileWidth, tileHeight };
}

/** 復号したタイルの大きさ。index は nvr の中の番号 k。 */
export interface TileSize {
  readonly index: number;
  readonly width: number;
  readonly height: number;
}

/** タイルの縦横比が型のとおりか(正距円筒は正方形、キューブは幅 = 高さ × 2)。 */
function aspectOk(format: NvrFormat, width: number, height: number): boolean {
  return width > 0 && height > 0 && (format === 'equirect' ? width === height : width === height * 2);
}

/**
 * 深度タイル(全部)の大きさを検査して深度の大きさを返す。どれも同じ大きさで縦横比が型のとおりでなければ
 * DEPTH_FORMAT(最初に食い違ったタイルの番号。§4.13)。tiles は番号の昇順。
 */
export function checkDepthTiles(format: NvrFormat, entry: string, tiles: readonly TileSize[]): DepthGeometry {
  const first = tiles[0];
  if (first === undefined) throw new RangeError('深度タイルが無い');
  for (const tile of tiles) {
    if (!aspectOk(format, tile.width, tile.height) || tile.width !== first.width || tile.height !== first.height) {
      throw new BundleEditorError(ERROR_CODES.DEPTH_FORMAT, { entry, index: tile.index });
    }
  }
  const { level: _level, ...depth } = levelGeometry(format, 0, first.width, first.height);
  return depth;
}

/**
 * 画像タイルの大きさの検査(§4.13)。画像タイルは変えるタイル(と縁に使うタイル)を復号した時にだけ大きさが分かるので、
 * 受けたタイルから全段の大きさを決め、後から受けたタイルを照らし合わせる。
 * 最初の 1 枚で全段の大きさが決まる(段 L + 1 は段 L の 2 倍)。縦横比が型と違う・決めた大きさと違えば TILE_FORMAT(そのタイルの番号)、
 * 決めた最上段の幅が深度の幅の整数倍でなければ DEPTH_FORMAT(番号は深度の最初のタイル)。
 */
export class LevelSizes {
  readonly format: NvrFormat;
  readonly entry: string;
  readonly depth: DepthGeometry;
  #base: { readonly tileWidth: number; readonly tileHeight: number } | null = null;

  constructor(format: NvrFormat, entry: string, depth: DepthGeometry) {
    this.format = format;
    this.entry = entry;
    this.depth = depth;
  }

  /** 画像タイル index の大きさを受けて検査し、その段の大きさを返す。 */
  accept(index: number, width: number, height: number): LevelGeometry {
    const slot = slotOf(this.format, index);
    if (slot.type !== 'image' || slot.level === null) throw new RangeError(`画像のエントリではない: ${index}`);
    const tileError = (): BundleEditorError => new BundleEditorError(ERROR_CODES.TILE_FORMAT, { entry: this.entry, index });
    if (!aspectOk(this.format, width, height)) throw tileError();
    const scale = 2 ** slot.level;
    if (this.#base === null) {
      const base = { tileWidth: width / scale, tileHeight: height / scale };
      const top = levelGeometry(this.format, LEVEL_COUNT - 1, base.tileWidth * 2 ** (LEVEL_COUNT - 1), base.tileHeight * 2 ** (LEVEL_COUNT - 1));
      if (top.width % this.depth.width !== 0) {
        throw new BundleEditorError(ERROR_CODES.DEPTH_FORMAT, { entry: this.entry, index: NVR_IMAGE_COUNT[this.format] });
      }
      this.#base = base;
    } else if (width !== this.#base.tileWidth * scale) {
      // 縦横比は上で見てあるので、幅が合えば高さも合う。
      throw tileError();
    }
    return this.levelOf(slot.level) as LevelGeometry;
  }

  /** 段 level の大きさ(まだタイルを 1 枚も受けていなければ null)。 */
  levelOf(level: number): LevelGeometry | null {
    if (this.#base === null) return null;
    const scale = 2 ** level;
    return levelGeometry(this.format, level, this.#base.tileWidth * scale, this.#base.tileHeight * scale);
  }
}

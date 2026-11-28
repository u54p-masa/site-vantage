// 正距円筒の組み立て(詳細設計 §15.6.3・§16.5.5)。選んだ段の画像を 4,096 × 2,048(細かく探すときは 8,192 × 4,096)の正距円筒へ写す。
// 出力の画素 (x, y) の中心の方向を段の位置へ写して双線形で補い、段の外へはみ出す近傍は wrapEquirectPixel・wrapCubePixel で引く。
// 段の横がちょうど 4,096 の正距円筒は写さずに並べたまま返す。
import { cubePosition, EQUIRECT_HEIGHT, EQUIRECT_WIDTH, wrapCubePixel, wrapEquirectPixel, type Vec3 } from '../../shared/pano-geometry.ts';
import type { LevelImage } from './nvr.ts';

/**
 * 正距円筒の画像 rgb(width × height)の位置 (px, py) を双線形で補い、out の offset から 3 バイトを書く。
 * 近傍が画像の外なら wrapEquirectPixel で引く。
 */
export function sampleEquirect(rgb: Uint8Array, width: number, height: number, px: number, py: number, out: Uint8Array, offset: number): void {
  const fx = px - 0.5;
  const fy = py - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  if (x0 >= 0 && y0 >= 0 && x0 + 1 < width && y0 + 1 < height) {
    const i = (y0 * width + x0) * 3;
    blend(rgb, i, i + 3, i + width * 3, i + width * 3 + 3, tx, ty, out, offset);
    return;
  }
  const at = (x: number, y: number): number => {
    const [wx, wy] = wrapEquirectPixel(width, height, x, y);
    return (wy * width + wx) * 3;
  };
  blend(rgb, at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1), tx, ty, out, offset);
}

/** 4 つの近傍の重み付きの和を丸めて書く。 */
function blend(rgb: Uint8Array, i00: number, i10: number, i01: number, i11: number, tx: number, ty: number, out: Uint8Array, offset: number): void {
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  for (let c = 0; c < 3; c++) {
    const v = (rgb[i00 + c] as number) * w00 + (rgb[i10 + c] as number) * w10 + (rgb[i01 + c] as number) * w01 + (rgb[i11 + c] as number) * w11;
    out[offset + c] = Math.round(v);
  }
}

/** キューブの面の画像(一辺 size)の面 face の位置 (a, b) を双線形で補う。面の外の近傍は wrapCubePixel で隣の面から引く。 */
export function sampleCube(faces: readonly Uint8Array[], size: number, face: number, a: number, b: number, out: Uint8Array, offset: number): void {
  const fa = a - 0.5;
  const fb = b - 0.5;
  const a0 = Math.floor(fa);
  const b0 = Math.floor(fb);
  const ta = fa - a0;
  const tb = fb - b0;
  // 近傍が別の面にまたがりうるので、4 つを並べた一時の配列で補う。
  const tmp = new Uint8Array(12);
  const pick = (k: number, aa: number, bb: number): void => {
    const p = wrapCubePixel(size, face, aa, bb);
    const src = faces[p.face] as Uint8Array;
    const i = (p.b * size + p.a) * 3;
    tmp[k * 3] = src[i] as number;
    tmp[k * 3 + 1] = src[i + 1] as number;
    tmp[k * 3 + 2] = src[i + 2] as number;
  };
  if (a0 >= 0 && b0 >= 0 && a0 + 1 < size && b0 + 1 < size) {
    const src = faces[face] as Uint8Array;
    const i = (b0 * size + a0) * 3;
    blend(src, i, i + 3, i + size * 3, i + size * 3 + 3, ta, tb, out, offset);
    return;
  }
  pick(0, a0, b0);
  pick(1, a0 + 1, b0);
  pick(2, a0, b0 + 1);
  pick(3, a0 + 1, b0 + 1);
  blend(tmp, 0, 3, 6, 9, ta, tb, out, offset);
}

/** 出力の列ごと・行ごとの方向の成分(画素の中心)。 */
export interface EquirectTables {
  readonly cosLon: Float64Array;
  readonly sinLon: Float64Array;
  readonly cosLat: Float64Array;
  readonly sinLat: Float64Array;
}

const tables = new Map<number, EquirectTables>();

/** 横 width(縦は width / 2)の画素の中心の方向の表(equirectDirection と同じ式。大きさごとに 1 回だけ作る)。既定は 4,096 × 2,048。 */
export function equirectTables(width: number = EQUIRECT_WIDTH): EquirectTables {
  const cached = tables.get(width);
  if (cached !== undefined) return cached;
  const height = width / 2;
  const deg = Math.PI / 180;
  const cosLon = new Float64Array(width);
  const sinLon = new Float64Array(width);
  for (let x = 0; x < width; x++) {
    const lon = (180 - ((x + 0.5) / width) * 360) * deg;
    cosLon[x] = Math.cos(lon);
    sinLon[x] = Math.sin(lon);
  }
  const cosLat = new Float64Array(height);
  const sinLat = new Float64Array(height);
  for (let y = 0; y < height; y++) {
    const lat = (90 - ((y + 0.5) / height) * 180) * deg;
    cosLat[y] = Math.cos(lat);
    sinLat[y] = Math.sin(lat);
  }
  const t = { cosLon, sinLon, cosLat, sinLat };
  tables.set(width, t);
  return t;
}

/** 出力の画素 (x, y) の中心の方向。 */
export function pixelDirection(t: EquirectTables, x: number, y: number): Vec3 {
  const c = t.cosLat[y] as number;
  return [c * (t.cosLon[x] as number), c * (t.sinLon[x] as number), t.sinLat[y] as number];
}

/** 段の画像を width × width / 2 × 3(既定 4,096 × 2,048)の正距円筒にする。 */
export function buildEquirect(level: LevelImage, width: number = EQUIRECT_WIDTH): Uint8Array {
  const W = width;
  const H = width === EQUIRECT_WIDTH ? EQUIRECT_HEIGHT : width / 2;
  if (level.format === 'equirect' && level.width === W && level.height === H) return level.rgb;
  const out = new Uint8Array(W * H * 3);
  if (level.format === 'equirect') {
    // 正距円筒どうしは経度・緯度が横・縦に比例するので、方向を経ずに位置を縮める(equirectPosition(equirectDirection(…)) と同じ値)。
    const sx = level.width / W;
    const sy = level.height / H;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) sampleEquirect(level.rgb, level.width, level.height, (x + 0.5) * sx, (y + 0.5) * sy, out, (y * W + x) * 3);
    }
    return out;
  }
  const t = equirectTables(W);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = cubePosition(level.size, pixelDirection(t, x, y));
      sampleCube(level.faces, level.size, p.face, p.a, p.b, out, (y * W + x) * 3);
    }
  }
  return out;
}

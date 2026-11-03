// パノラマの方向と画素の式(詳細設計 §15.6.3・§15.6.4・§15.12、機能設計 §14.8)。main のパノラマの worker とラベルの worker が同じものを使う。
// rotateByQuat・equirectDirection・equirectPosition・cubeDirection・cubePosition・wrapEquirectPixel・wrapCubePixel は
// bundle-editor の core の mask/projection.ts を写したもの(詳細設計 §15.13。式を変えるときは BE の側と一緒に直す)。
// 正距円筒: 経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°、方向 = (cos 緯度 cos 経度, cos 緯度 sin 経度, sin 緯度)。
// キューブ: 面 0 前(+x)・1 後(−x)・2 左(+y)・3 右(−y)・4 上(+z)・5 下(−z)。面の位置 (a, b) から u = 2a / N − 1・v = 2b / N − 1 として
// 前 (1, −u, −v)・後 (−1, u, −v)・左 (u, 1, −v)・右 (−u, −1, −v)・上 (v, −u, 1)・下 (−v, −u, −1)。
// 「位置」は画像の上の連続の座標(左上が原点、画素 i の中心は i + 0.5)、「画素」は整数の番号。

export type Vec3 = readonly [number, number, number];
/** [w, x, y, z]。 */
export type Quat = readonly [number, number, number, number];

/** 面の一辺(画素)。 */
export const FACE_SIZE = 1008;
/** 面の視野(度)。各面の 90° の外へ 10° ずつ重ねる。 */
export const FACE_FOV_DEG = 110;
/** 視野を広げた面の u・v の倍率 s = tan(視野 / 2)。 */
export const WIDE_FACE_SCALE = Math.tan(((FACE_FOV_DEG / 2) * Math.PI) / 180);
/** 組み立てる正距円筒の大きさ。 */
export const EQUIRECT_WIDTH = 4096;
export const EQUIRECT_HEIGHT = 2048;
/** ラベルの worker の奥行きの格子の大きさ(詳細設計 §15.7.2)。 */
export const DEPTH_GRID_WIDTH = 2048;
export const DEPTH_GRID_HEIGHT = 1024;

/** キューブの面の番号(BE の nvr/layout.ts の CUBE_FACES と同じ並び)。 */
export const FACE = { front: 0, back: 1, left: 2, right: 3, up: 4, down: 5 } as const;
export const FACE_COUNT = 6;

/** 面の上の位置。 */
export interface FacePosition {
  readonly face: number;
  readonly a: number;
  readonly b: number;
}

/** 四元数 q([w, x, y, z])の回転 R(q) を v に当てる(局所 → サイト。転置ではない)。 */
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

/** 面の u・v(倍率を掛けた後)を面ごとの式で方向(正規化しない)にする。 */
function faceVector(face: number, u: number, v: number): Vec3 {
  switch (face) {
    case FACE.front:
      return [1, -u, -v];
    case FACE.back:
      return [-1, u, -v];
    case FACE.left:
      return [u, 1, -v];
    case FACE.right:
      return [-u, -1, -v];
    case FACE.up:
      return [v, -u, 1];
    case FACE.down:
      return [-v, -u, -1];
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
}

function normalize(d: Vec3): Vec3 {
  const n = Math.hypot(d[0], d[1], d[2]);
  return [d[0] / n, d[1] / n, d[2] / n];
}

/** キューブの面 face の位置 (a, b) → 単位方向。面の外の位置(u・v が ±1 を超える)も面の平面を延ばして方向にする。 */
export function cubeDirection(size: number, face: number, a: number, b: number): Vec3 {
  return normalize(faceVector(face, (2 * a) / size - 1, (2 * b) / size - 1));
}

/**
 * 方向 → キューブの面と位置。面は成分の絶対値が最大の軸で選ぶ。
 * 絶対値が並んだとき(面の縁・隅の方向)は x → y → z の順に先の軸を採る。
 */
export function cubePosition(size: number, d: Vec3): FacePosition {
  const [x, y, z] = d;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face: number;
  if (ax >= ay && ax >= az) face = x > 0 ? FACE.front : FACE.back;
  else if (ay >= az) face = y > 0 ? FACE.left : FACE.right;
  else face = z > 0 ? FACE.up : FACE.down;
  const [u, v] = faceUv(face, d);
  return { face, a: ((u + 1) * size) / 2, b: ((v + 1) * size) / 2 };
}

/** 方向の面 face の上の u・v(面の軸の成分で割ったもの)。面の軸の成分が正でなければ NaN を含みうる。 */
function faceUv(face: number, d: Vec3): readonly [number, number] {
  const [x, y, z] = d;
  switch (face) {
    case FACE.front:
      return [-y / x, -z / x];
    case FACE.back:
      return [-y / x, z / x];
    case FACE.left:
      return [x / y, -z / y];
    case FACE.right:
      return [x / y, z / y];
    case FACE.up:
      return [-y / z, x / z];
    case FACE.down:
      return [y / z, x / z];
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
}

/** 面 face の軸の成分(前 x・後 −x・左 y・右 −y・上 z・下 −z)。 */
export function faceAxisComponent(face: number, d: Vec3): number {
  switch (face) {
    case FACE.front:
      return d[0];
    case FACE.back:
      return -d[0];
    case FACE.left:
      return d[1];
    case FACE.right:
      return -d[1];
    case FACE.up:
      return d[2];
    case FACE.down:
      return -d[2];
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
}

/**
 * 正距円筒の画像の外の画素を画像の中へ引く。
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

/** 視野を広げた面 face の位置 (a, b) → 単位方向(§15.6.4)。u・v に s = tan 55° を掛けて cubeDirection の面の式に入れる。 */
export function wideFaceDirection(size: number, face: number, a: number, b: number): Vec3 {
  return normalize(faceVector(face, ((2 * a) / size - 1) * WIDE_FACE_SCALE, ((2 * b) / size - 1) * WIDE_FACE_SCALE));
}

/** 境の比較の許し(視野のちょうど縁の方向が丸めで外れないため)。 */
const WIDE_EPS = 1e-12;

const WIDE_LIMIT = WIDE_FACE_SCALE + WIDE_EPS;

/** 方向 (x, y, z) が視野を広げた面 face に入るか(面の軸の成分が正で |u|・|v| ≦ s)。配列を作らない形で、面の足跡の走査に使う。 */
export function wideFaceContains(face: number, x: number, y: number, z: number): boolean {
  let axis: number;
  let p: number;
  let q: number;
  switch (face) {
    case FACE.front:
    case FACE.back:
      axis = face === FACE.front ? x : -x;
      p = y;
      q = z;
      break;
    case FACE.left:
    case FACE.right:
      axis = face === FACE.left ? y : -y;
      p = x;
      q = z;
      break;
    case FACE.up:
    case FACE.down:
      axis = face === FACE.up ? z : -z;
      p = y;
      q = x;
      break;
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
  // |u|・|v| は軸以外の 2 成分の絶対値を軸の成分で割ったもの(符号は面の式で変わるが絶対値は変わらない)。
  return axis > 0 && Math.abs(p / axis) <= WIDE_LIMIT && Math.abs(q / axis) <= WIDE_LIMIT;
}

/** 方向 → 視野を広げた面 face の位置 (a, b)。面の軸の成分が正で |u|・|v| ≦ s のときだけで、他は null。 */
export function wideFacePosition(size: number, face: number, d: Vec3): readonly [number, number] | null {
  if (!wideFaceContains(face, d[0], d[1], d[2])) return null;
  const [u, v] = faceUv(face, d);
  return [((u / WIDE_FACE_SCALE + 1) * size) / 2, ((v / WIDE_FACE_SCALE + 1) * size) / 2];
}

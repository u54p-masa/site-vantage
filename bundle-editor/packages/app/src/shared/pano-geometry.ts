// 方向と画素・区画(詳細設計 §4.23・機能設計 §3.9)。core の mask/projection.ts と同じ式を、レンダラと読み取りプロセスが使えるよう別に持つ(詳細設計 §1.7)。
// 正距円筒: 経度 = 180° − x / W × 360°、緯度 = 90° − y / H × 180°、方向 = (cos 緯度 cos 経度, cos 緯度 sin 経度, sin 緯度)。
// キューブ: 面 0 前(+x)・1 後(−x)・2 左(+y)・3 右(−y)・4 上(+z)・5 下(−z)。u = 2a / N − 1・v = 2b / N − 1 として
// 前 (1, −u, −v)・後 (−1, u, −v)・左 (u, 1, −v)・右 (−u, −1, −v)・上 (v, −u, 1)・下 (−v, −u, −1)。
// shared/ は Node・DOM・three・Electron を import しない。

export type Vec3 = readonly [number, number, number];
/** [w, x, y, z]。 */
export type Quat = readonly [number, number, number, number];
export type PanoFormat = 'equirect' | 'cubemap';

/** 画像の段の数。 */
export const LEVEL_COUNT = 4;
/** 段の区画の数(正距円筒 8 × 4、キューブ 6 面 × 2 × 4)。 */
export const REGION_COUNT = { equirect: 32, cubemap: 48 } as const satisfies Record<PanoFormat, number>;

const DEG = Math.PI / 180;

export function normalize(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

/** 2 つの方向のなす角(ラジアン)。 */
export function angleBetween(a: Vec3, b: Vec3): number {
  const na = normalize(a);
  const nb = normalize(b);
  const dot = na[0] * nb[0] + na[1] * nb[1] + na[2] * nb[2];
  return Math.acos(Math.min(1, Math.max(-1, dot)));
}

/** 四元数 q の回転 R(q) を v に当てる(局所 → サイト)。 */
export function rotateByQuat(q: Quat, v: Vec3): Vec3 {
  const [w, qx, qy, qz] = q;
  const [vx, vy, vz] = v;
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  return [vx + w * tx + (qy * tz - qz * ty), vy + w * ty + (qz * tx - qx * tz), vz + w * tz + (qx * ty - qy * tx)];
}

/** R(q) の逆(サイト → 局所)。 */
export function rotateByQuatInverse(q: Quat, v: Vec3): Vec3 {
  return rotateByQuat([q[0], -q[1], -q[2], -q[3]], v);
}

/** 正距円筒の位置 (x, y) → 単位方向。 */
export function equirectDirection(width: number, height: number, x: number, y: number): Vec3 {
  const lon = (180 - (x / width) * 360) * DEG;
  const lat = (90 - (y / height) * 180) * DEG;
  const c = Math.cos(lat);
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
}

/** 方向 → 正距円筒の位置 (x, y)。x は [0, W) にそろえる。 */
export function equirectPosition(width: number, height: number, d: Vec3): readonly [number, number] {
  const [dx, dy, dz] = d;
  const lon = Math.atan2(dy, dx) / DEG;
  const lat = Math.atan2(dz, Math.hypot(dx, dy)) / DEG;
  const x = ((180 - lon) / 360) * width;
  return [x >= width ? x - width : x, ((90 - lat) / 180) * height];
}

/** キューブの面 face の位置 (a, b) → 単位方向(面の外は面の平面を延ばす)。 */
export function cubeDirection(size: number, face: number, a: number, b: number): Vec3 {
  const u = (2 * a) / size - 1;
  const v = (2 * b) / size - 1;
  switch (face) {
    case 0:
      return normalize([1, -u, -v]);
    case 1:
      return normalize([-1, u, -v]);
    case 2:
      return normalize([u, 1, -v]);
    case 3:
      return normalize([-u, -1, -v]);
    case 4:
      return normalize([v, -u, 1]);
    case 5:
      return normalize([-v, -u, -1]);
    default:
      throw new RangeError(`キューブの面の番号が範囲外: ${face}`);
  }
}

export interface FacePosition {
  readonly face: number;
  readonly a: number;
  readonly b: number;
}

/** 方向 → キューブの面と位置。絶対値が並んだときは x → y → z の順に先の軸を採る(core と同じ)。 */
export function cubePosition(size: number, d: Vec3): FacePosition {
  const [x, y, z] = d;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  const az = Math.abs(z);
  let face: number;
  let u: number;
  let v: number;
  if (ax >= ay && ax >= az) {
    if (x > 0) [face, u, v] = [0, -y / ax, -z / ax];
    else [face, u, v] = [1, y / ax, -z / ax];
  } else if (ay >= az) {
    if (y > 0) [face, u, v] = [2, x / ay, -z / ay];
    else [face, u, v] = [3, -x / ay, -z / ay];
  } else if (z > 0) {
    [face, u, v] = [4, -y / az, x / az];
  } else {
    [face, u, v] = [5, -y / az, -x / az];
  }
  return { face, a: ((u + 1) * size) / 2, b: ((v + 1) * size) / 2 };
}

/** 区画 m の位置。正距円筒は face null・列 m mod 8・行 ⌊m / 8⌋、キューブは面 ⌊m / 8⌋ と面の中の 2 列 × 4 行(§2.3)。 */
export interface RegionCell {
  readonly face: number | null;
  readonly col: number;
  readonly row: number;
}

export function regionCell(format: PanoFormat, m: number): RegionCell {
  if (format === 'equirect') return { face: null, col: m % 8, row: Math.floor(m / 8) };
  const i = m % 8;
  return { face: Math.floor(m / 8), col: i % 2, row: Math.floor(i / 2) };
}

/** 区画 m の左上(正距円筒は段の画像の上、キューブは面の中)。タイルは幅 tileWidth、高さは正距円筒で同じ・キューブで半分。 */
export function regionOrigin(format: PanoFormat, m: number, tileWidth: number): readonly [number, number] {
  const c = regionCell(format, m);
  const tileHeight = format === 'equirect' ? tileWidth : tileWidth / 2;
  return [c.col * tileWidth, c.row * tileHeight];
}

/**
 * 区画の中の位置 (s, t)(0〜1。s は横、t は縦。左上が 0)の方向。正距円筒は段の画像 W = 8・H = 4 の単位、キューブは面の一辺 1 の単位で求める。
 */
export function regionDirection(format: PanoFormat, m: number, s: number, t: number): Vec3 {
  const c = regionCell(format, m);
  if (format === 'equirect') return equirectDirection(8, 4, c.col + s, c.row + t);
  return cubeDirection(1, c.face as number, (c.col + s) / 2, (c.row + t) / 4);
}

export interface RegionCone {
  readonly region: number;
  /** 区画の中点の方向(局所座標の単位ベクトル)。 */
  readonly center: Vec3;
  /** 中心から縁までの最大の角(ラジアン)。 */
  readonly radius: number;
}

/** 縁を辿る点の数(各辺。隅を含む)。 */
const EDGE_SAMPLES = 16;

function computeCone(format: PanoFormat, m: number): RegionCone {
  const center = regionDirection(format, m, 0.5, 0.5);
  let radius = 0;
  for (let i = 0; i <= EDGE_SAMPLES; i++) {
    const f = i / EDGE_SAMPLES;
    for (const [s, t] of [[f, 0], [f, 1], [0, f], [1, f]] as const) {
      radius = Math.max(radius, angleBetween(center, regionDirection(format, m, s, t)));
    }
  }
  return { region: m, center, radius };
}

const CONES: Record<PanoFormat, readonly RegionCone[]> = {
  equirect: Array.from({ length: REGION_COUNT.equirect }, (_, m) => computeCone('equirect', m)),
  cubemap: Array.from({ length: REGION_COUNT.cubemap }, (_, m) => computeCone('cubemap', m)),
};

/** 区画の中心と外接円錐。 */
export function regionCone(format: PanoFormat, m: number): RegionCone {
  const cone = CONES[format][m];
  if (cone === undefined) throw new RangeError(`区画の番号が範囲外: ${format} ${m}`);
  return cone;
}

/** 視野の対角の半分(ラジアン)。fovY は縦の画角(度)。 */
export function halfDiagonal(fovYDeg: number, aspect: number): number {
  return Math.atan(Math.tan((fovYDeg * DEG) / 2) * Math.sqrt(1 + aspect * aspect));
}

/**
 * 視野の区画: 「中心の方向とカメラの向きの角 ≤ 外接円錐の半径 + 視野の対角の半分」の区画を、角の小さい順(同じなら番号の順)に返す。
 * direction はカメラの向き(局所座標)。
 */
export function visibleRegions(format: PanoFormat, direction: Vec3, fovYDeg: number, aspect: number): number[] {
  const half = halfDiagonal(fovYDeg, aspect);
  const picked: { m: number; angle: number }[] = [];
  for (const cone of CONES[format]) {
    const angle = angleBetween(cone.center, direction);
    // 浮動小数の誤差で境目の区画を落とさないよう、わずかに余裕を持たせる。
    if (angle <= cone.radius + half + 1e-12) picked.push({ m: cone.region, angle });
  }
  picked.sort((a, b) => a.angle - b.angle || a.m - b.m);
  return picked.map((p) => p.m);
}

/** 段のタイルの幅から、方向の画素(深度などの段の画像)を引く位置。正距円筒は (x, y)、キューブは面と (a, b)。 */
export interface ImagePixel {
  /** 区画の番号。 */
  readonly region: number;
  /** 区画のタイルの中の画素(端で範囲に丸める)。 */
  readonly px: number;
  readonly py: number;
}

/**
 * 方向 d の画素を、区画のタイル(幅 tileWidth・高さ tileHeight の画素)の中の位置として返す。端は範囲に丸める(§4.21)。
 */
export function pixelOfDirection(format: PanoFormat, d: Vec3, tileWidth: number, tileHeight: number): ImagePixel {
  const clamp = (v: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor(v)));
  if (format === 'equirect') {
    const W = 8 * tileWidth;
    const H = 4 * tileHeight;
    const [x, y] = equirectPosition(W, H, d);
    const gx = Math.min(W - 1, Math.max(0, Math.floor(x)));
    const gy = Math.min(H - 1, Math.max(0, Math.floor(y)));
    const col = Math.floor(gx / tileWidth);
    const row = Math.floor(gy / tileHeight);
    return { region: row * 8 + col, px: gx - col * tileWidth, py: gy - row * tileHeight };
  }
  const N = 2 * tileWidth;
  const { face, a, b } = cubePosition(N, d);
  const ga = clamp(a, N);
  const gb = clamp(b, 4 * tileHeight);
  const col = Math.floor(ga / tileWidth);
  const row = Math.floor(gb / tileHeight);
  return { region: face * 8 + row * 2 + col, px: ga - col * tileWidth, py: gb - row * tileHeight };
}

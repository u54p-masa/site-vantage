// 方向と画素・区画(詳細設計 §4.23・§1.10・機能設計 §3.9)。方向と画素の往復・四元数の回転・段の数は core の幾何の入口
// (@bundle-editor/core/geometry)の再 export にし、アプリの側に式を書かない(要件 §6.1)。ここに残すのは区画の割り当てと視野の区画・
// 深度を引く位置・ベクトルの補助で、これらはアプリの表示の都合だけを持つ。
// shared/ は自分と幾何の入口だけを import する(Node・DOM・three・Electron を import しない)。
import { cubeDirection, equirectDirection, equirectPosition, cubePosition, rotateByQuat, type Quat, type Vec3 } from '@bundle-editor/core/geometry';

export { cubeDirection, cubePosition, equirectDirection, equirectPosition, LEVEL_COUNT, rotateByQuat } from '@bundle-editor/core/geometry';
export type { FacePosition, Quat, Vec3 } from '@bundle-editor/core/geometry';

export type PanoFormat = 'equirect' | 'cubemap';

const DEG = Math.PI / 180;

/** 段の区画の数(正距円筒 8 × 4、キューブ 6 面 × 2 × 4)。 */
export const REGION_COUNT = { equirect: 32, cubemap: 48 } as const satisfies Record<PanoFormat, number>;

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

/** R(q) の逆(サイト → 局所)。core の rotateByQuat に共役を渡す。 */
export function rotateByQuatInverse(q: Quat, v: Vec3): Vec3 {
  return rotateByQuat([q[0], -q[1], -q[2], -q[3]], v);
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

/**
 * 区画が覆う緯度・経度の外接の長方形(度。詳細設計 §4.38)。経度は区画の中点の経度のまわりで続けた値で、lonMin < lonMax(±180° を越えうる)。
 * 正距円筒の表示の平面の Mesh の範囲と見えている区画の判定にだけ使い、描く画素は材質の判定が決めるので広めでよい。
 */
export interface RegionBounds {
  readonly latMin: number;
  readonly latMax: number;
  readonly lonMin: number;
  readonly lonMax: number;
}

/** キューブの区画の外接に足す余白(度)。 */
const BOUNDS_MARGIN_DEG = 1;

function latLonOfDir(d: Vec3): readonly [number, number] {
  const n = Math.hypot(d[0], d[1], d[2]);
  return [Math.asin(Math.max(-1, Math.min(1, d[2] / n))) / DEG, Math.atan2(d[1], d[0]) / DEG];
}

function computeBounds(format: PanoFormat, m: number): RegionBounds {
  const c = regionCell(format, m);
  if (format === 'equirect') return { latMin: 45 - 45 * c.row, latMax: 90 - 45 * c.row, lonMin: 135 - 45 * c.col, lonMax: 180 - 45 * c.col };
  const [, centerLon] = latLonOfDir(regionDirection(format, m, 0.5, 0.5));
  let latMin = 90;
  let latMax = -90;
  let lonMin = Number.POSITIVE_INFINITY;
  let lonMax = Number.NEGATIVE_INFINITY;
  let pole: 1 | -1 | 0 = 0;
  for (let i = 0; i <= EDGE_SAMPLES; i++) {
    const f = i / EDGE_SAMPLES;
    for (const [s, t] of [[f, 0], [f, 1], [0, f], [1, f]] as const) {
      const d = regionDirection(format, m, s, t);
      const [lat, lon] = latLonOfDir(d);
      latMin = Math.min(latMin, lat);
      latMax = Math.max(latMax, lat);
      // 極を縁に持つ区画(上・下の面の中央を角に持つ区画)は経度の全幅にする。
      if (Math.abs(d[2]) > 1 - 1e-9) {
        pole = d[2] > 0 ? 1 : -1;
        continue;
      }
      const u = centerLon + (((((lon - centerLon + 540) % 360) + 360) % 360) - 180);
      lonMin = Math.min(lonMin, u);
      lonMax = Math.max(lonMax, u);
    }
  }
  if (pole !== 0) return { latMin: pole < 0 ? -90 : latMin - BOUNDS_MARGIN_DEG, latMax: pole > 0 ? 90 : latMax + BOUNDS_MARGIN_DEG, lonMin: -180, lonMax: 180 };
  return {
    latMin: Math.max(-90, latMin - BOUNDS_MARGIN_DEG),
    latMax: Math.min(90, latMax + BOUNDS_MARGIN_DEG),
    lonMin: lonMin - BOUNDS_MARGIN_DEG,
    lonMax: lonMax + BOUNDS_MARGIN_DEG,
  };
}

const BOUNDS: Record<PanoFormat, readonly RegionBounds[]> = {
  equirect: Array.from({ length: REGION_COUNT.equirect }, (_, m) => computeBounds('equirect', m)),
  cubemap: Array.from({ length: REGION_COUNT.cubemap }, (_, m) => computeBounds('cubemap', m)),
};

/** 区画の緯度・経度の外接の長方形(型ごとに 1 度だけ求める)。 */
export function regionBounds(format: PanoFormat, m: number): RegionBounds {
  const b = BOUNDS[format][m];
  if (b === undefined) throw new RangeError(`区画の番号が範囲外: ${format} ${m}`);
  return b;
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

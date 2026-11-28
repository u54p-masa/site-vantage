// 柱と 2D マスクの判定(詳細設計 §4.14・機能設計 §3.10)。浮動小数の許容は置かない(境界の扱いを 1 か所に固める)。
// 点の内外は 高さ → 外接矩形 → 多角形 の順で、多角形は先に辺の上なら中とし、そうでなければ偶奇の交差数で決める。
import type { Vec3 } from '../bundle/transform.ts';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { cubeDirection } from './projection.ts';
import type { Box3, PlannedMask2dShape, Point2, Prism, SiteTransformValues, Sphere } from './types.ts';

const DEG = Math.PI / 180;

const cross = (ax: number, ay: number, bx: number, by: number): number => ax * by - ay * bx;

/** 点 (x, y) が線分 p–q の上か(外積が 0 で線分の範囲)。 */
function onSegment(p: Point2, q: Point2, x: number, y: number): boolean {
  if (cross(q[0] - p[0], q[1] - p[1], x - p[0], y - p[1]) !== 0) return false;
  return x >= Math.min(p[0], q[0]) && x <= Math.max(p[0], q[0]) && y >= Math.min(p[1], q[1]) && y <= Math.max(p[1], q[1]);
}

/** 2 次元の点が多角形の中か。辺・頂点の上は中。それ以外は偶奇の交差数。 */
export function pointInPolygon(polygon: readonly Point2[], x: number, y: number): boolean {
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    if (onSegment(polygon[i] as Point2, polygon[(i + 1) % n] as Point2, x, y)) return true;
  }
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = polygon[i] as Point2;
    const [xj, yj] = polygon[j] as Point2;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * 点(サイト座標)が柱の中か。柱の写像(frame)で局所座標へ直してから、高さ → 外接矩形 → 多角形の順で見る(境界は中。詳細設計 §4.55)。
 * 局所座標への直し方は frame.ts の toLocal と同じ式で、点ごとに呼ばれるので配列を作らずに書く。
 */
export function pointInPrism(prism: Prism, p: Vec3): boolean {
  let x = p[0];
  let y = p[1];
  let z = p[2];
  const f = prism.frame;
  if (f !== undefined && f !== null) {
    const dx = x - f.origin[0];
    const dy = y - f.origin[1];
    if (f.u !== undefined) {
      const dz = z - (f.origin[2] as number);
      const { u, v, w } = f;
      x = dx * u[0] + dy * u[1] + dz * u[2];
      y = dx * v[0] + dy * v[1] + dz * v[2];
      z = dx * w[0] + dy * w[1] + dz * w[2];
    } else {
      x = dx * f.cos + dy * f.sin;
      y = z;
      z = dx * f.sin - dy * f.cos;
    }
  }
  if (z < prism.zBottom || z > prism.zTop) return false;
  const { min, max } = prism.bounds ?? prism.box;
  if (x < min[0] || x > max[0] || y < min[1] || y > max[1]) return false;
  return pointInPolygon(prism.polygon, x, y);
}

/** rayEntry の交点の t の置き場(使い回す)。 */
let rayScratch = new Float64Array(16);

/**
 * 視線 origin + t · dir(t ≥ 0)が柱に入る最初の距離 t_in(dir の長さを単位にする)。当たらなければ null。
 * 柱の写像(frame)で起点と向きを局所座標へ直してから(回転と平行移動だけなので t の単位は変わらない。詳細設計 §4.55)、
 * z の板で [t0, t1] を、xy の直線と各辺の交点で多角形の中の区間を求め、両方と t ≥ 0 の共通部分の最小を t_in とする。
 * 視線が鉛直(xy の成分が 0)なら原点の xy の内外だけで決める。カメラが柱の中なら 0。
 */
export function rayEntry(prism: Prism, origin: Vec3, dir: Vec3): number | null {
  let [ox, oy, oz] = origin;
  let [dx, dy, dz] = dir;
  const f = prism.frame;
  if (f !== undefined && f !== null) {
    // frame.ts の toLocal・dirToLocal と同じ式(frame.ts は geometry.ts を読むので、ここからは読まない)。
    const px = ox - f.origin[0];
    const py = oy - f.origin[1];
    if (f.u !== undefined) {
      const pz = oz - (f.origin[2] as number);
      const { u, v, w } = f;
      [ox, oy, oz] = [px * u[0] + py * u[1] + pz * u[2], px * v[0] + py * v[1] + pz * v[2], px * w[0] + py * w[1] + pz * w[2]];
      [dx, dy, dz] = [dx * u[0] + dy * u[1] + dz * u[2], dx * v[0] + dy * v[1] + dz * v[2], dx * w[0] + dy * w[1] + dz * w[2]];
    } else {
      [ox, oy, oz] = [px * f.cos + py * f.sin, oz, px * f.sin - py * f.cos];
      [dx, dy, dz] = [dx * f.cos + dy * f.sin, dz, dx * f.sin - dy * f.cos];
    }
  }
  // z の板。
  let z0 = Number.NEGATIVE_INFINITY;
  let z1 = Number.POSITIVE_INFINITY;
  if (dz === 0) {
    if (oz < prism.zBottom || oz > prism.zTop) return null;
  } else {
    const ta = (prism.zBottom - oz) / dz;
    const tb = (prism.zTop - oz) / dz;
    z0 = Math.min(ta, tb);
    z1 = Math.max(ta, tb);
  }
  const lo = Math.max(z0, 0);
  if (lo > z1) return null;

  // 鉛直な視線: 原点の xy の内外だけで決める。
  if (dx === 0 && dy === 0) return pointInPolygon(prism.polygon, ox, oy) ? lo : null;

  // xy の直線と各辺の交点の t を集め、隣り合う t の間の中点で内外を見て、中の区間を作る。
  const polygon = prism.polygon;
  const n = polygon.length;
  // 交点の t は使い回す型付き配列に集める(画素ごとに呼ばれるので配列を作らない。§4.14)。並べ方・重なりの除き方は昇順・同じ値を 1 つ。
  if (rayScratch.length < 2 * n) rayScratch = new Float64Array(2 * n);
  const ts = rayScratch;
  let m = 0;
  const dd = dx * dx + dy * dy;
  for (let i = 0; i < n; i++) {
    const p = polygon[i] as Point2;
    const q = polygon[(i + 1) % n] as Point2;
    const ex = q[0] - p[0];
    const ey = q[1] - p[1];
    const px = p[0] - ox;
    const py = p[1] - oy;
    const denom = cross(dx, dy, ex, ey);
    if (denom !== 0) {
      const s = cross(px, py, dx, dy) / denom;
      if (s >= 0 && s <= 1) ts[m++] = cross(px, py, ex, ey) / denom;
    } else if (cross(px, py, dx, dy) === 0) {
      // 辺が視線の直線の上に重なる: 両端の t を足す。
      ts[m++] = (px * dx + py * dy) / dd;
      ts[m++] = ((q[0] - ox) * dx + (q[1] - oy) * dy) / dd;
    }
  }
  // 挿入で昇順に並べる(交点は辺の数の 2 倍までで少ない)。
  for (let i = 1; i < m; i++) {
    const v = ts[i] as number;
    let j = i - 1;
    while (j >= 0 && (ts[j] as number) > v) {
      ts[j + 1] = ts[j] as number;
      j--;
    }
    ts[j + 1] = v;
  }

  // 交点は辺の上(境界は中)なので、次の交点までの間が外でも、その点だけは当たりにする(接するだけの視線)。区間 [t, 次の交点]
  // (中なら)か [t, t] と [lo, z1] の共通部分の始まり max(t, lo) は t の昇順に減らないので、最初に空でない共通部分の始まりが t_in。
  // t ≥ lo なら [t, t] だけで始まり t の共通部分ができる(中かどうかで変わらない)ので、内外は t < lo の区間でだけ見る
  // (詳細設計 §4.14。画素ごとに呼ばれ、書き出しの所要時間の大半を占めるため)。
  for (let i = 0; i < m; i++) {
    const t = ts[i] as number;
    if (i > 0 && t === ts[i - 1]) continue;
    if (t > z1) return null;
    if (t >= lo) return Math.max(t, lo);
    let k = i + 1;
    while (k < m && ts[k] === t) k++;
    if (k < m) {
      const next = ts[k] as number;
      if (lo <= Math.min(next, z1) && pointInPolygon(polygon, ox + ((t + next) / 2) * dx, oy + ((t + next) / 2) * dy)) return lo;
    }
  }
  return null;
}

/** 外接球の円錐(中心への向きと半角)。カメラが球の中なら全周。 */
export type Cone = { readonly all: true } | { readonly all: false; readonly axis: Vec3; readonly cosHalf: number };

/** origin から見た球の円錐。半角は asin(r / 距離)。 */
export function sphereCone(sphere: Sphere, origin: Vec3): Cone {
  const cx = sphere.center[0] - origin[0];
  const cy = sphere.center[1] - origin[1];
  const cz = sphere.center[2] - origin[2];
  const distance = Math.hypot(cx, cy, cz);
  if (distance <= sphere.radius) return { all: true };
  return { all: false, axis: [cx / distance, cy / distance, cz / distance], cosHalf: Math.cos(Math.asin(sphere.radius / distance)) };
}

/** 方向 dir(正規化しなくてよい)が円錐の中か(境界は中)。 */
export function inCone(cone: Cone, dir: Vec3): boolean {
  if (cone.all) return true;
  const n = Math.hypot(dir[0], dir[1], dir[2]);
  return (dir[0] * cone.axis[0] + dir[1] * cone.axis[1] + dir[2] * cone.axis[2]) / n >= cone.cosHalf;
}

/** 2 本の線分が交わるか接するか(端点を含む)。 */
function segmentsTouch(p1: Point2, p2: Point2, q1: Point2, q2: Point2): boolean {
  const d1 = cross(q2[0] - q1[0], q2[1] - q1[1], p1[0] - q1[0], p1[1] - q1[1]);
  const d2 = cross(q2[0] - q1[0], q2[1] - q1[1], p2[0] - q1[0], p2[1] - q1[1]);
  const d3 = cross(p2[0] - p1[0], p2[1] - p1[1], q1[0] - p1[0], q1[1] - p1[1]);
  const d4 = cross(p2[0] - p1[0], p2[1] - p1[1], q2[0] - p1[0], q2[1] - p1[1]);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return (
    onSegment(q1, q2, p1[0], p1[1]) || onSegment(q1, q2, p2[0], p2[1]) || onSegment(p1, p2, q1[0], q1[1]) || onSegment(p1, p2, q2[0], q2[1])
  );
}

/**
 * 多角形(閉じる点を繰り返さない)が自己交差するか。隣り合わない辺の交差か接触、隣り合う辺の重なり、長さ 0 の辺を自己交差とする。
 * 一直線に続く隣の辺(共有する頂点で接するだけ)は通す。頂点は数十までの想定で、総当たりにする。
 */
export function isSelfIntersecting(points: readonly Point2[]): boolean {
  const n = points.length;
  const edge = (i: number): readonly [Point2, Point2] => [points[i] as Point2, points[(i + 1) % n] as Point2];
  for (let i = 0; i < n; i++) {
    const [p, q] = edge(i);
    if (p[0] === q[0] && p[1] === q[1]) return true;
  }
  for (let i = 0; i < n; i++) {
    const [p, q] = edge(i);
    for (let j = i + 1; j < n; j++) {
      const [r, s] = edge(j);
      const adjacent = j === i + 1 || (i === 0 && j === n - 1);
      if (!adjacent) {
        if (segmentsTouch(p, q, r, s)) return true;
        continue;
      }
      // 隣り合う辺: 共有する頂点から見て、もう一方の端が反対向きに同じ直線の上にあれば重なる。
      const [shared, a, b] = j === i + 1 ? [q, p, s] : [p, q, r];
      const ax = a[0] - shared[0];
      const ay = a[1] - shared[1];
      const bx = b[0] - shared[0];
      const by = b[1] - shared[1];
      if (cross(ax, ay, bx, by) === 0 && ax * bx + ay * by > 0) return true;
    }
  }
  return false;
}

/** 符号付き面積(反時計回りで正)。 */
export function signedArea(points: readonly Point2[]): number {
  let sum = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = points[i] as Point2;
    const [x2, y2] = points[(i + 1) % n] as Point2;
    sum += x1 * y2 - x2 * y1;
  }
  return sum / 2;
}

/** 反時計回りにそろえる(時計回りなら先頭を保って並びを逆にする)。 */
export function toCounterClockwise(points: readonly Point2[]): Point2[] {
  if (signedArea(points) >= 0) return [...points];
  // 面積が負なら頂点は 3 つ以上ある。
  const [first, ...rest] = points as readonly [Point2, ...Point2[]];
  return [first, ...rest.reverse()];
}

/** rect のボリュームの底面(中心・幅(x)・奥行き(y)・+z 軸まわりの反時計回りの回転)を反時計回りの 4 頂点にする。 */
export function rectPolygon(center: Point2, width: number, depth: number, rotationDeg: number): Point2[] {
  const c = Math.cos(rotationDeg * DEG);
  const s = Math.sin(rotationDeg * DEG);
  const hw = width / 2;
  const hd = depth / 2;
  const corners: Point2[] = [
    [-hw, -hd],
    [hw, -hd],
    [hw, hd],
    [-hw, hd],
  ];
  return corners.map(([x, y]) => [center[0] + c * x - s * y, center[1] + s * x + c * y] as const);
}

/** 柱の外接箱(xy は多角形の外接矩形、z は zBottom〜zTop)。 */
export function prismBox(polygon: readonly Point2[], zBottom: number, zTop: number): Box3 {
  const xs = polygon.map((p) => p[0]);
  const ys = polygon.map((p) => p[1]);
  return { min: [Math.min(...xs), Math.min(...ys), zBottom], max: [Math.max(...xs), Math.max(...ys), zTop] };
}

/** 箱の外接球(中心は箱の中心、半径は中心から隅まで)。 */
export function boundingSphere(box: Box3): Sphere {
  const center: Vec3 = [(box.min[0] + box.max[0]) / 2, (box.min[1] + box.max[1]) / 2, (box.min[2] + box.max[2]) / 2];
  return { center, radius: Math.hypot(box.max[0] - center[0], box.max[1] - center[1], box.max[2] - center[2]) };
}

/** 2 つの箱が交わるか(境界を含む。面・辺・隅で接するものも交わるとする。§4.12)。 */
export function boxesIntersect(a: Box3, b: Box3): boolean {
  for (let i = 0; i < 3; i++) {
    if ((a.max[i] as number) < (b.min[i] as number) || (b.max[i] as number) < (a.min[i] as number)) return false;
  }
  return true;
}

/** データセット座標の点をサイト座標へ写す(p_site = R · p + t)。 */
export function toSite(transform: SiteTransformValues, p: Vec3): Vec3 {
  const [r11, r12, r13, r21, r22, r23, r31, r32, r33] = transform.rotation;
  const [x, y, z] = p;
  const [tx, ty, tz] = transform.translation;
  return [r11 * x + r12 * y + r13 * z + tx, r21 * x + r22 * y + r23 * z + ty, r31 * x + r32 * y + r33 * z + tz];
}

/** データセット座標の箱の 8 隅をサイト座標へ写した外接箱(§4.12)。 */
export function transformBox(transform: SiteTransformValues, box: Box3): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const p = toSite(transform, [
      corner & 4 ? box.max[0] : box.min[0],
      corner & 2 ? box.max[1] : box.min[1],
      corner & 1 ? box.max[2] : box.min[2],
    ]);
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i] as number, p[i] as number);
      max[i] = Math.max(max[i] as number, p[i] as number);
    }
  }
  return { min, max };
}

// ---- 2D マスク(緯度・経度は度) ----

/** rect の 2D マスクの内外(境界は中。lonMin > lonMax は ±180° をまたぐ)。 */
export function rectMaskContains(
  rect: { readonly latMin: number; readonly latMax: number; readonly lonMin: number; readonly lonMax: number },
  lat: number,
  lon: number,
): boolean {
  if (lat < rect.latMin || lat > rect.latMax) return false;
  return rect.lonMin <= rect.lonMax ? lon >= rect.lonMin && lon <= rect.lonMax : lon >= rect.lonMin || lon <= rect.lonMax;
}

/** 経度の差を (−180°, 180°] にそろえる(ちょうど −180° は +180° とみなす。§4.14 で実装に任せた扱い)。 */
function wrapDelta(delta: number): number {
  let d = delta;
  while (d > 180) d -= 360;
  while (d <= -180) d += 360;
  return d;
}

/** 多角形の頂点([lat, lon])の経度を、前の頂点との差が −180°〜180° になるように連続にほどく。 */
export function unwrapLongitudes(points: readonly Point2[]): Point2[] {
  const out: Point2[] = [];
  let prev: number | null = null;
  for (const [lat, lon] of points) {
    const value: number = prev === null ? lon : prev + wrapDelta(lon - prev);
    out.push([lat, value]);
    prev = value;
  }
  return out;
}

/** ほどいた多角形が極を囲むか(閉じたときの経度の差の合計が 0 でない)。 */
export function enclosesPole(unwrapped: readonly Point2[]): boolean {
  const first = unwrapped[0];
  const last = unwrapped[unwrapped.length - 1];
  if (first === undefined || last === undefined) return false;
  const closing = wrapDelta(first[1] - last[1]);
  return Math.abs(last[1] + closing - first[1]) > 180;
}

/** ほどいた多角形の 2D マスクの内外。経度に −360°・0・+360° を足した 3 点で偶奇を数え、どれかが中なら中。 */
export function polygonMaskContains(unwrapped: readonly Point2[], lat: number, lon: number): boolean {
  return [lon - 360, lon, lon + 360].some((l) => pointInPolygon(unwrapped, lat, l));
}

/** 正規化した 2D マスクの内外。 */
export function mask2dContains(mask: PlannedMask2dShape, lat: number, lon: number): boolean {
  return mask.type === 'rect' ? rectMaskContains(mask, lat, lon) : polygonMaskContains(mask.points, lat, lon);
}

/**
 * 2D マスクの多角形を検査してほどいた頂点を返す。極を囲めば MASK2D_ENCLOSES_POLE、自己交差すれば MASK2D_SELF_INTERSECT。
 * 極を先に見る(極を囲む多角形はほどくと閉じず、自己交差の判定が意味を持たないため)。自己交差はほどいた多角形で見る。
 */
export function checkMask2dPolygon(id: string, points: readonly Point2[]): Point2[] {
  const unwrapped = unwrapLongitudes(points);
  if (enclosesPole(unwrapped)) throw new BundleEditorError(ERROR_CODES.MASK2D_ENCLOSES_POLE, { id });
  if (isSelfIntersecting(unwrapped)) throw new BundleEditorError(ERROR_CODES.MASK2D_SELF_INTERSECT, { id });
  return unwrapped;
}

/** 方向(正規化しなくてよい)の緯度・経度(度)。緯度 asin(z / |d|)、経度 atan2(y, x)。 */
export function latLonOf(d: Vec3): readonly [number, number] {
  const n = Math.hypot(d[0], d[1], d[2]);
  return [Math.asin(d[2] / n) / DEG, Math.atan2(d[1], d[0]) / DEG];
}

/** 正距円筒の画素の中心の緯度・経度(行・列から)。 */
export function equirectPixelLatLon(width: number, height: number, x: number, y: number): readonly [number, number] {
  return [90 - ((y + 0.5) / height) * 180, 180 - ((x + 0.5) / width) * 360];
}

/** キューブの面の画素の中心の緯度・経度(方向から)。 */
export function cubePixelLatLon(size: number, face: number, a: number, b: number): readonly [number, number] {
  return latLonOf(cubeDirection(size, face, a + 0.5, b + 0.5));
}

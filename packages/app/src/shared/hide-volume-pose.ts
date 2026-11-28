// スペースクリアの立体の向きの換算と、サイト座標との写像の純関数(詳細設計 §62.25.2)。
// 手本は mmview2 の pc-hide-volume-orientation.ts(pointcloud-hide-volume 詳細設計 §4.21.2)。向きはサイトの X・Y・Z 軸まわりの角(度)の組 [x, y, z] で、
// R = Rz(z)・Ry(y)・Rx(x)(固定の軸で X → Y → Z の順に回す。three の Euler の順 'ZYX')。写像は p = o + R q、q = Rᵀ (p − o)。
// main の版の読み替え・renderer の描画と判定・簡易物理の worker が同じ関数を使う。three・DOM・Node に触らない。
import type { Vec3 } from './node-box.ts';

/** 3×3 の行列(行優先の 9 値)。 */
export type HideMat3 = readonly [number, number, number, number, number, number, number, number, number];

/** 局所座標へ戻す写像の 12 値(行 i ごとに Rᵀ の i 行目の 3 値と基準の点の i 成分。i = 0, 1, 2)。 */
export type HideLocalMap = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

/** 姿勢: 基準の点(サイト座標)と向き(度)。立体・描く形・セッションの形・描く項目の型はどれもこれを構造で含む。 */
export interface HidePose {
  readonly origin: Vec3;
  readonly orientationDeg: Vec3;
}

/** 丸めの単位(基準の点 1e-6 m・角 1e-4°。機能設計 §62.15.2)。 */
export const HIDE_POSE_ROUND = { origin: 1e-6, deg: 1e-4 } as const;

/** 単位行列。 */
export const HIDE_IDENTITY_MAT3: HideMat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

const toRad = (deg: number): number => (deg * Math.PI) / 180;
const toDeg = (rad: number): number => (rad * 180) / Math.PI;

/** 単位で丸める(負のゼロを作らない)。toFixed で単位の桁の外の端数を落とす(mmview2 roundTo)。 */
function roundTo(value: number, unit: number): number {
  const rounded = Number((Math.round(value / unit) * unit).toFixed(6));
  return rounded === 0 ? 0 : rounded;
}

/** (−180, 180] へ寄せる(丸めない。負のゼロを作らない)。 */
function wrap180(deg: number): number {
  let v = deg % 360;
  /* v8 ignore next -- atan2 の値は 180 を超えないので通れない守りの分岐(mmview2 normalizeRotation と同じ形に残す) */
  if (v > 180) v -= 360;
  else if (v <= -180) v += 360;
  return v === 0 ? 0 : v;
}

/** X・Z の角: 1e-4° に丸めてから (−180, 180] へ寄せ、もう一度丸める(−179.99996 → −180 → 180)。 */
const roundWrapped = (deg: number): number => roundTo(wrap180(roundTo(deg, HIDE_POSE_ROUND.deg)), HIDE_POSE_ROUND.deg);

/** X・Z の角の丸めと寄せ(追加で置く向きの Z の角に使う。詳細設計 §62.25.11)。 */
export const roundHideAngle = roundWrapped;

/** 角 → R = Rz(z)・Ry(y)・Rx(x)。 */
export function hideOrientationMatrix(deg: Vec3): HideMat3 {
  const a = toRad(deg[0]);
  const b = toRad(deg[1]);
  const c = toRad(deg[2]);
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  const cb = Math.cos(b);
  const sb = Math.sin(b);
  const cc = Math.cos(c);
  const sc = Math.sin(c);
  return [cc * cb, cc * sb * sa - sc * ca, cc * sb * ca + sc * sa, sc * cb, sc * sb * sa + cc * ca, sc * sb * ca - cc * sa, -sb, cb * sa, cb * ca];
}

/**
 * R → 角(mmview2 canonicalOrientation): Y = atan2(−m₃₁, hypot(m₁₁, m₂₁))。Y を 1e-4° に丸めた値が ±90 なら X = 0・Z = atan2(−m₁₂, m₂₂)、
 * そうでなければ X = atan2(m₃₂, m₃₃)・Z = atan2(m₂₁, m₁₁)。X・Z は (−180, 180] へ寄せて丸める。丸めた角 a はこの関数で a に戻る。
 */
export function canonicalHideOrientation(m: HideMat3): Vec3 {
  const y = roundTo(toDeg(Math.atan2(-m[6], Math.hypot(m[0], m[3]))), HIDE_POSE_ROUND.deg);
  if (Math.abs(y) === 90) return [0, y, roundWrapped(toDeg(Math.atan2(-m[1], m[4])))];
  return [roundWrapped(toDeg(Math.atan2(m[7], m[8]))), y, roundWrapped(toDeg(Math.atan2(m[3], m[0])))];
}

/** 基準の点を 1e-6 m に丸める。 */
export function roundHideOrigin(p: Vec3): Vec3 {
  return [roundTo(p[0], HIDE_POSE_ROUND.origin), roundTo(p[1], HIDE_POSE_ROUND.origin), roundTo(p[2], HIDE_POSE_ROUND.origin)];
}

/** 3×3 の積 a・b。 */
export function multiplyHideMat3(a: HideMat3, b: HideMat3): HideMat3 {
  const out: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) out.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
  }
  return out as unknown as HideMat3;
}

/** 行列をベクトルに掛ける(m v)。 */
export function applyHideMat3(m: HideMat3, v: Vec3): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}

/** 転置(回転の逆)。 */
export function transposeHideMat3(m: HideMat3): HideMat3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** 単位の軸と角(度)→ 回転(右手系。軸の正の側から見て反時計回りが正)。角 0 は単位行列。 */
export function hideAxisAngleMatrix(axis: Vec3, deg: number): HideMat3 {
  if (deg === 0) return HIDE_IDENTITY_MAT3;
  const theta = toRad(deg);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const t = 1 - c;
  const [x, y, z] = axis;
  return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, t * x * y + s * z, t * y * y + c, t * y * z - s * x, t * x * z - s * y, t * y * z + s * x, t * z * z + c];
}

/** 姿勢 → 局所へ戻す写像の 12 値(形の表の写像の列と同じ並び。§62.25.4)。 */
export function hideLocalMap(pose: HidePose): HideLocalMap {
  const r = hideOrientationMatrix(pose.orientationDeg);
  const o = pose.origin;
  return [r[0], r[3], r[6], o[0], r[1], r[4], r[7], o[1], r[2], r[5], r[8], o[2]];
}

/** 12 値で点を局所へ戻す。基準の点を先に引いてから Rᵀ を掛ける(大きな値どうしの差を先に取る)。 */
export function applyHideLocalMap(map: HideLocalMap, p: Vec3): Vec3 {
  const dx = p[0] - map[3];
  const dy = p[1] - map[7];
  const dz = p[2] - map[11];
  return [map[0] * dx + map[1] * dy + map[2] * dz, map[4] * dx + map[5] * dy + map[6] * dz, map[8] * dx + map[9] * dy + map[10] * dz];
}

/** 局所の点 q → サイト座標 p = o + R q。 */
export function hideLocalToSite(pose: HidePose, q: Vec3): Vec3 {
  const r = applyHideMat3(hideOrientationMatrix(pose.orientationDeg), q);
  return [pose.origin[0] + r[0], pose.origin[1] + r[1], pose.origin[2] + r[2]];
}

/** サイト座標の点 p → 局所 q = Rᵀ (p − o)(applyHideLocalMap を通す)。 */
export function hideSiteToLocal(pose: HidePose, p: Vec3): Vec3 {
  return applyHideLocalMap(hideLocalMap(pose), p);
}

/** 視線(起点・向き)を局所へ戻す。起点は写像で、向きは Rᵀ だけを掛ける(基準の点を引かない)。 */
export function hideRayToLocal(pose: HidePose, origin: Vec3, dir: Vec3): { readonly origin: Vec3; readonly dir: Vec3 } {
  return { origin: hideSiteToLocal(pose, origin), dir: applyHideMat3(transposeHideMat3(hideOrientationMatrix(pose.orientationDeg)), dir) };
}

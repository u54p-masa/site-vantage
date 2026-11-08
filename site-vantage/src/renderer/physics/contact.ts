// 1 つの姿勢の当たりの判定(詳細設計 §65.9)と、形の問い合わせの口 ShapePort の型(§65.6)。three も Angular も知らない。
// 判定は 範囲の縁 → 点群 → モデル の順。打ち切り(collect 偽)では点群の当たりの最短を求めたらモデルを問わずに返し(モデルは最初の当たりで返す)、示すとき(collect 真)だけ接触点を近い順に上限まで集める。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { type OccupancyIndex, forEachPointInBox, indexRange, insideOrientedBox, rangeOutwardNormal } from './occupancy-index.ts';
import { PHYSICS_CONTACTS_MAX } from './physics-constants.ts';

/** 単位のクォータニオン(x, y, z, w)。 */
export type Quat = readonly [number, number, number, number];

/** モデルの姿勢(I の座標。尺度は形に入っている)。 */
export interface ShapePose {
  readonly position: Vec3;
  readonly quaternion: Quat;
}

/** モデルの形への姿勢つきの問い合わせ(詳細設計 §65.6)。実物は model-shape.ts、単体試験は解析式の偽の形。 */
export interface ShapePort {
  /** 点 p(I)から表面への最短の点と距離。maxDistance より遠ければ null。 */
  closestPoint(pose: ShapePose, p: Vec3, maxDistance: number): { readonly point: Vec3; readonly distance: number } | null;
  /** 点 from(I)から真下へのレイの最初の当たりの z(I)。無ければ null。 */
  raycastDown(pose: ShapePose, from: Vec3): number | null;
  /** 点 from(I)から真上へのレイの最初の当たりの z(I)。無ければ null。 */
  raycastUp(pose: ShapePose, from: Vec3): number | null;
  /** 相手の形と交わるか。 */
  intersects(pose: ShapePose, other: ShapePort, otherPose: ShapePose): boolean;
  /** I での外接箱。 */
  bounds(pose: ShapePose): Box3;
  /** 形の局所の箱の 8 隅に姿勢の四元数だけを当てた点の、向き dir の成分の最大(位置からの相対)。壁から離すずらしを回したモデルの向きで求める(§65.10)。 */
  support(pose: ShapePose, dir: Vec3): number;
}

/** 当たりの相手の候補のモデル。表示中で読み込み済み(形がある)で、動いていないものだけを相手にする。 */
export interface ContactModel {
  readonly id: string;
  /** 読み込む前・形の無いモデルは null。 */
  readonly shape: ShapePort | null;
  readonly pose: ShapePose;
  readonly visible: boolean;
  /** 動かしているモデル・同時変形でいっしょに動くモデル。 */
  readonly moving?: boolean;
}

/** 相手にするか(表示中・読み込み済み・動いていない)。 */
export const isCounterpart = (o: ContactModel): o is ContactModel & { readonly shape: ShapePort } => o.visible && o.shape !== null && o.moving !== true;

/** 判定が読む設定。 */
export interface ContactSettings {
  readonly clearance: number;
  readonly targets: { readonly cloud: boolean; readonly models: boolean };
  readonly outside: 'stop' | 'free';
}

export type ContactKind = 'cloud' | 'model' | 'edge';

export interface ContactResult {
  readonly hit: boolean;
  /** 最初に当たった種類(当たらなければ null)。 */
  readonly kind: ContactKind | null;
  /** 接触点(I。collect のときだけ。近い順に上限まで)。 */
  readonly contacts: readonly Vec3[];
  /** 当たった相手のモデルの ID。 */
  readonly models: readonly string[];
  /**
   * 当たりの水平の法線(I の単位ベクトル。モデルから相手へ向く。collect のときだけ)。点群は Σ(代表点 − 表面の最近点)、箱の縁は出ている面の外向き。
   * モデル同士だけの当たり・水平の長さが取れない(天井だけ等)・collect 偽では null。壁ずりの接線への投影に使う(§65.11)。
   */
  readonly normal: Vec3 | null;
  /** 当たった代表点・相手のうち最も近い距離(m。モデル同士の交差は 0)。collect 偽でも打ち切る前の当たりの最短は求める。当たらなければ・範囲の縁では null。当たったまま始まる移動が使う(§65.11)。 */
  readonly nearest: number | null;
}

export const NO_CONTACT: ContactResult = Object.freeze({ hit: false, kind: null, contacts: Object.freeze([]) as readonly Vec3[], models: Object.freeze([]) as readonly string[], normal: null, nearest: null });

/** 距離の比べの丸めの幅(m)。 */
const CONTACT_EPS_M = 1e-9;

const corners = (b: Box3): Vec3[] => Array.from({ length: 8 }, (_, c) => [c & 4 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 1 ? b.max[2] : b.min[2]] as Vec3);

/** 2 つの箱が重なるか(境を含む)。 */
export const boxesOverlap = (a: Box3, b: Box3): boolean => [0, 1, 2].every((i) => a.min[i]! <= b.max[i]! && b.min[i]! <= a.max[i]!);

/** I の外接箱の 8 隅がどれも索引の範囲の中か。 */
export function insideRange(index: OccupancyIndex, b: Box3): boolean {
  return corners(b).every((c) => insideOrientedBox(index.box, index.margin, c[0], c[1], c[2]));
}

/** 点群の当たりの水平の法線: Σ(代表点 − 表面の最近点) の水平の成分を正規化する。点が無い・水平の長さが取れなければ null。 */
function cloudNormal(found: readonly { readonly point: Vec3; readonly surface: Vec3 }[]): Vec3 | null {
  let x = 0;
  let y = 0;
  for (const f of found) {
    x += f.point[0] - f.surface[0];
    y += f.point[1] - f.surface[1];
  }
  const len = Math.hypot(x, y);
  return len > CONTACT_EPS_M ? [x / len, y / len, 0] : null;
}

/**
 * 走査で渡された位置の当たりの距離(詳細設計 §65.9)。h = 0(points)は位置から表面への最短の距離。
 * h > 0(bitmap)はボクセルを包む球(半径 h√3)と表面の距離: 中心から表面への最短の距離を上限 clr + h√3 で問い、h√3 を引く(負は 0)。
 * 最近点はそのまま返す(法線は中心 − 最近点で取る)。上限より遠ければ null。
 */
export function hitDistance(shape: ShapePort, pose: ShapePose, p: Vec3, clr: number, h: number): { readonly point: Vec3; readonly distance: number } | null {
  if (h === 0) return shape.closestPoint(pose, p, clr);
  const r = h * Math.sqrt(3);
  const c = shape.closestPoint(pose, p, clr + r);
  return c === null ? null : { point: c.point, distance: Math.max(0, c.distance - r) };
}

/** 1 つの姿勢の当たり(詳細設計 §65.9)。 */
export function judgeContact(index: OccupancyIndex, shape: ShapePort, pose: ShapePose, others: readonly ContactModel[], settings: ContactSettings, collect: boolean, contactsMax: number = PHYSICS_CONTACTS_MAX): ContactResult {
  const bounds = shape.bounds(pose);
  if (settings.outside === 'stop' && !insideRange(index, bounds)) return { hit: true, kind: 'edge', contacts: [], models: [], normal: collect ? rangeOutwardNormal(index, bounds) : null, nearest: null };
  let kind: ContactKind | null = null;
  const found: { readonly point: Vec3; readonly surface: Vec3; readonly distance: number }[] = [];
  const clr = settings.clearance;
  let nearest: number | null = null;
  if (settings.targets.cloud && clr > 0) {
    const wide: Box3 = { min: [bounds.min[0] - clr, bounds.min[1] - clr, bounds.min[2] - clr], max: [bounds.max[0] + clr, bounds.max[1] + clr, bounds.max[2] + clr] };
    forEachPointInBox(index, wide, (x, y, z, h) => {
      const c = hitDistance(shape, pose, [x, y, z], clr, h);
      // 接地の高さ(支持 + クリアランス)で単精度の丸めが当たりにしないよう、未満を 1 nm の幅で見る。
      if (c === null || !(c.distance < clr - CONTACT_EPS_M)) return true;
      kind = 'cloud';
      if (nearest === null || c.distance < nearest) nearest = c.distance;
      if (collect) found.push({ point: [x, y, z], surface: c.point, distance: c.distance });
      // 打ち切りでも最短は要るので、点の走査は最後まで回す(モデルの交差は問わずに返す)。
      return true;
    });
    if (kind !== null && !collect) return { hit: true, kind, contacts: [], models: [], normal: null, nearest };
  }
  const models: string[] = [];
  const modelContacts: Vec3[] = [];
  if (settings.targets.models) {
    const range = indexRange(index.box, index.margin);
    for (const o of others) {
      if (!isCounterpart(o)) continue;
      const ob = o.shape.bounds(o.pose);
      if (!boxesOverlap(ob, range) || !boxesOverlap(ob, bounds)) continue;
      if (!shape.intersects(pose, o.shape, o.pose)) continue;
      kind ??= 'model';
      nearest = 0;
      if (!collect) return { hit: true, kind, contacts: [], models: [o.id], normal: null, nearest };
      models.push(o.id);
      modelContacts.push([0, 1, 2].map((a) => (Math.max(ob.min[a]!, bounds.min[a]!) + Math.min(ob.max[a]!, bounds.max[a]!)) / 2) as unknown as Vec3);
    }
  }
  if (kind === null) return NO_CONTACT;
  found.sort((a, b) => a.distance - b.distance);
  const contacts = [...found.map((f) => f.point), ...modelContacts].slice(0, contactsMax);
  return { hit: true, kind, contacts, models, normal: cloudNormal(found), nearest };
}

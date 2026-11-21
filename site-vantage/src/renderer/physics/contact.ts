// 1 つの姿勢の当たりの判定(詳細設計 §65.9)と、形の問い合わせの口 ShapePort の型(§65.6)。three も Angular も知らない。
// 判定は 範囲の縁 → 点群 → モデル の順。collect 偽では点群の当たりの最短を求めたらモデルを問わずに返し(モデルは最初の当たりで返す)、'hit' では最初の当たりで打ち切り、示すとき(collect 真)だけ接触点を近い順に上限まで集める。
// 点群の代表点は、モデルの外接箱までの距離(表面までの距離の下界)がクリアランス以上なら形(BVH)に問わない(当たりの結果は変わらない)。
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
  /** 当たった代表点・相手のうち最も近い距離(m。モデル同士の交差は 0)。collect 偽でも打ち切る前の当たりの最短は求める。collect 'hit' では最初に見つけた当たりの距離(最短とは限らない)。当たらなければ・範囲の縁では null。当たったまま始まる移動が使う(§65.11)。 */
  readonly nearest: number | null;
}

export const NO_CONTACT: ContactResult = Object.freeze({ hit: false, kind: null, contacts: Object.freeze([]) as readonly Vec3[], models: Object.freeze([]) as readonly string[], normal: null, nearest: null });

/** 距離の比べの丸めの幅(m)。 */
const CONTACT_EPS_M = 1e-9;

const corners = (b: Box3): Vec3[] => Array.from({ length: 8 }, (_, c) => [c & 4 ? b.max[0] : b.min[0], c & 2 ? b.max[1] : b.min[1], c & 1 ? b.max[2] : b.min[2]] as Vec3);

/** 2 つの箱が重なるか(境を含む)。 */
export const boxesOverlap = (a: Box3, b: Box3): boolean => [0, 1, 2].every((i) => a.min[i]! <= b.max[i]! && b.min[i]! <= a.max[i]!);

/**
 * 範囲と交わる相手(相手にするモデルのうち、I の外接箱が索引の範囲と交わるもの)と、その外接箱。
 * 積み重ねの支持(drop.ts の supportKeys)が当たり判定のモデルの相手と同じ絞り方を使う(§65.9・§65.10)。
 */
export function counterpartsInRange(index: OccupancyIndex, others: readonly ContactModel[]): (ContactModel & { readonly shape: ShapePort; readonly bounds: Box3 })[] {
  const range = indexRange(index.box, index.margin);
  const out: (ContactModel & { readonly shape: ShapePort; readonly bounds: Box3 })[] = [];
  for (const o of others) {
    if (!isCounterpart(o)) continue;
    const bounds = o.shape.bounds(o.pose);
    if (boxesOverlap(bounds, range)) out.push({ ...o, bounds });
  }
  return out;
}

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

/**
 * 判定の詳しさ。true は接触点・法線まで集める(示すとき)、false は当たりの有無と最短の距離(当たったまま始まる移動の規則 B。§65.11)、
 * 'hit' は当たりの有無だけで、点群も最初の当たりで打ち切る(ドラッグの刻み・二分・落とし直しの持ち上げ)。
 * { below } は当たったまま始まる移動の試す位置(§65.11 の規則 B。below = d0 − 幅)。最短を厳密に求めず、below より近い点群の点を見つけた時点で止めてその距離を nearest に返す。
 * 無ければ点群の当たりの有無を確かめ(モデルを問うときだけ。最初の当たりで止める)、当たりがあれば nearest を below 以上(0 未満にしない)にしてモデルを問わずに返す。
 * 「nearest < below か」は collect 偽の結果と同じになる(その他の欄は当たり候補の判定にしか使わない)。
 */
export type ContactCollect = boolean | 'hit' | { readonly below: number };

/** 点 (x, y, z) から箱 b までの距離の 2 乗(中なら 0)。箱がモデルの外接箱なら、表面までの距離の下界。 */
function boxDistanceSq(b: Box3, x: number, y: number, z: number): number {
  const dx = x < b.min[0] ? b.min[0] - x : x > b.max[0] ? x - b.max[0] : 0;
  const dy = y < b.min[1] ? b.min[1] - y : y > b.max[1] ? y - b.max[1] : 0;
  const dz = z < b.min[2] ? b.min[2] - z : z > b.max[2] ? z - b.max[2] : 0;
  return dx * dx + dy * dy + dz * dz;
}

/** 走査で z が z より上の代表点だけ半径を clearance に広げる注文(壁ずりの法線の点を、止めた当たりと同じ走査で集める。§65.11)。 */
export interface CloudAbove {
  readonly z: number;
  readonly clearance: number;
}

/**
 * 点群の当たりの走査(§65.9)。外接箱 + 半径の箱(z の下限は zMin)の代表点のうち、当たり(距離 < 半径 − 1 nm)になるものを visit に渡す(visit が偽を返せば止める)。
 * visit の h はボクセルの半幅(points は 0、bitmap は v/2。足元の除く領域を支持の高さで見るのに使う)。
 * 半径はふだん clr、above があれば z が above.z より上の代表点だけ max(clr, above.clearance)。
 * 外接箱までの距離が半径より遠い代表点は形に問わない(表面までの距離 ≥ 箱までの距離なので当たりにならない)。
 */
export function forEachCloudHit(index: OccupancyIndex, shape: ShapePort, pose: ShapePose, bounds: Box3, clr: number, zMin: number, visit: (x: number, y: number, z: number, c: { readonly point: Vec3; readonly distance: number }, h: number) => boolean, above?: CloudAbove): void {
  const big = above === undefined ? clr : Math.max(clr, above.clearance);
  const wide: Box3 = { min: [bounds.min[0] - big, bounds.min[1] - big, zMin], max: [bounds.max[0] + big, bounds.max[1] + big, bounds.max[2] + big] };
  forEachPointInBox(index, wide, (x, y, z, h) => {
    const r = above !== undefined && z > above.z ? big : clr;
    // 外接箱までの距離がこれ以上の代表点は当たらない(h > 0 は球の半径 h√3 を足す)。丸めの幅の半分だけ手前で切る。
    const s = r - CONTACT_EPS_M / 2 + (h === 0 ? 0 : h * Math.sqrt(3));
    if (s > 0 && boxDistanceSq(bounds, x, y, z) >= s * s) return true;
    const c = hitDistance(shape, pose, [x, y, z], r, h);
    // 接地の高さ(支持 + クリアランス)で単精度の丸めが当たりにしないよう、未満を 1 nm の幅で見る。
    if (c === null || !(c.distance < r - CONTACT_EPS_M)) return true;
    return visit(x, y, z, c, h);
  });
}

/** 止めた当たりの判定(collect 真)と同じ走査で、底 z より上の距離 < clearance の代表点を集める注文(§65.11 の壁ずりの法線)。found に走査の順で足す。 */
export interface WideCollect extends CloudAbove {
  readonly found: { readonly point: Vec3; readonly distance: number }[];
}

/**
 * 当たりが残る水平の移動の相手の層の帯(§65.21.1)。箱の中にあり、かつ深さ (点の xy − origin)·dir が (min, max] の点だけを数えない。
 * 深さは倍精度で比べ、bitmap はボクセルの中心の xy で測る。
 */
export interface CloudSkipBand {
  readonly origin: readonly [number, number];
  readonly dir: readonly [number, number];
  readonly min: number;
  readonly max: number;
}

/**
 * 点群の当たりに数えない領域(I の軸に沿った箱。§65.9 の skip)。xy は代表点(bitmap は中心)、z は支持の高さ(points は z、bitmap は球の頂。§65.10 の鍵と同じ)で見て、
 * z は下の境を含めず上を含む。xy の境は含み、±Infinity でもよい。支持に置かれた位置の判定で接地の除外範囲(作り方は groundSkip。§65.20)を当たりにしないために使う。
 * band があれば、箱の中のうち深さがその帯にある点だけを数えない(§65.21)。
 */
export interface CloudSkip {
  readonly min: Vec3;
  readonly max: Vec3;
  readonly band?: CloudSkipBand;
}

const inBand = (b: CloudSkipBand | undefined, x: number, y: number): boolean => {
  if (b === undefined) return true;
  const depth = (x - b.origin[0]) * b.dir[0] + (y - b.origin[1]) * b.dir[1];
  return depth > b.min && depth <= b.max;
};

const skipped = (skip: CloudSkip | undefined, x: number, y: number, z: number, h: number): boolean => {
  if (skip === undefined) return false;
  // points(h 0)は単精度の代表点と比べるので境を単精度へ丸め(forEachPointInBox と同じ)、bitmap は球の頂(中心 + h√3)を倍精度で比べる。
  const r = h === 0 ? Math.fround : (v: number): number => v;
  const top = h === 0 ? z : z + h * Math.sqrt(3);
  return x >= r(skip.min[0]) && x <= r(skip.max[0]) && y >= r(skip.min[1]) && y <= r(skip.max[1]) && top > r(skip.min[2]) && top <= r(skip.max[2]) && inBand(skip.band, x, y);
};

/** 今の位置を決めた支持(§65.20.1)。支持に置かれていない位置は null で表す。 */
export interface GroundRef {
  /** 支持の高さ(I の z。supportKeys の鍵と同じ物差し)。 */
  readonly support: number;
}

/**
 * 接地の除外範囲(§65.20.1)。判定する姿勢の外接箱 bounds の xy を各辺クリアランスだけ広げた範囲で、z は支持の高さより上(ちょうどを含まない)から
 * 支持の高さ + 段差の高さまで(ちょうどを含む)。底を読まないので、範囲の高さは判定する姿勢に依らない。境は倍精度のまま作り、単精度への丸めは judgeContact の比べに任せる。
 */
export function groundSkip(ground: GroundRef, bounds: Box3, settings: { readonly clearance: number; readonly stepHeight: number }): CloudSkip {
  const c = settings.clearance;
  return {
    min: [bounds.min[0] - c, bounds.min[1] - c, ground.support],
    max: [bounds.max[0] + c, bounds.max[1] + c, ground.support + settings.stepHeight],
  };
}

/** 1 つの姿勢の当たり(詳細設計 §65.9)。skip があれば、その領域の点群の代表点を当たりに数えない(縁とモデルには効かない)。 */
export function judgeContact(index: OccupancyIndex, shape: ShapePort, pose: ShapePose, others: readonly ContactModel[], settings: ContactSettings, collectMode: ContactCollect, contactsMax: number = PHYSICS_CONTACTS_MAX, wide?: WideCollect, skip?: CloudSkip): ContactResult {
  const collect = collectMode === true;
  const firstOnly = collectMode === 'hit';
  const below = typeof collectMode === 'object' ? collectMode.below : null;
  const bounds = shape.bounds(pose);
  if (settings.outside === 'stop' && !insideRange(index, bounds)) return { hit: true, kind: 'edge', contacts: [], models: [], normal: collect ? rangeOutwardNormal(index, bounds) : null, nearest: null };
  let kind: ContactKind | null = null;
  const found: { readonly point: Vec3; readonly surface: Vec3; readonly distance: number }[] = [];
  const clr = settings.clearance;
  let nearest: number | null = null;
  if (settings.targets.cloud && clr > 0 && below !== null) {
    // below より近い点だけを形に問う(判定の半径を below + 1 nm にすると、forEachCloudHit の「距離 < 半径 − 1 nm」が「距離 < below」になる)。below < d0 < clr なので半径は clr より小さい。
    let near: number | null = null;
    if (below > 0) {
      forEachCloudHit(index, shape, pose, bounds, below + CONTACT_EPS_M, bounds.min[2] - below - CONTACT_EPS_M, (x, y, z, c, h) => {
        if (skipped(skip, x, y, z, h)) return true;
        near = c.distance;
        return false;
      });
    }
    if (near !== null) return { hit: true, kind: 'cloud', contacts: [], models: [], normal: null, nearest: near };
    // below より近い点は無い。collect 偽は点群の当たりがあればモデルを問わずに返すので、モデルを問うときだけ点群の当たりの有無を確かめる。
    if (!settings.targets.models || !others.some(isCounterpart)) return NO_CONTACT;
    let any = false;
    forEachCloudHit(index, shape, pose, bounds, clr, bounds.min[2] - clr, (x, y, z, _c, h) => {
      if (skipped(skip, x, y, z, h)) return true;
      any = true;
      return false;
    });
    if (any) return { hit: true, kind: 'cloud', contacts: [], models: [], normal: null, nearest: Math.max(below, 0) };
  } else if (settings.targets.cloud && clr > 0) {
    const above = collect && wide !== undefined ? wide : undefined;
    forEachCloudHit(index, shape, pose, bounds, clr, bounds.min[2] - clr, (x, y, z, c, h) => {
      if (above !== undefined && z > above.z && c.distance < above.clearance - CONTACT_EPS_M) above.found.push({ point: [x, y, z], distance: c.distance });
      // 広げた半径でだけ当たる点と、数えない領域の点は、この判定の当たりにしない。
      if (!(c.distance < clr - CONTACT_EPS_M) || skipped(skip, x, y, z, h)) return true;
      kind = 'cloud';
      if (nearest === null || c.distance < nearest) nearest = c.distance;
      if (collect) found.push({ point: [x, y, z], surface: c.point, distance: c.distance });
      // collect 偽でも最短は要るので、点の走査は最後まで回す(モデルの交差は問わずに返す)。'hit' だけ最初の当たりで止める。
      return !firstOnly;
    }, above);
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

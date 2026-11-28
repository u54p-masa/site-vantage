// ドラッグの 1 回の移動の拘束(詳細設計 §65.11・§65.20・§65.21)。three も Angular も知らない。座標はすべて I。
// 水平の移動は、試す位置 q ごとに、p0 の底の高さで当たらなければふだんの落とし直し、当たれば段差の乗り越え(底を段差だけ上げて割合なしで落とし直す)を試し、
// p0 → p1 を刻み、止まったら二分で詰め、壁ずりで残りの移動を壁の接線へ投影して試す(法線が取れない・進めなければ向きを回して探す)。
// 自由移動・Z の軸・回転は to の姿勢を 1 回だけ判定し、当たれば from の姿勢に留める。from で当たっていれば、それより悪くなる姿勢だけを当たりとみなす(startContactRule)。
// 支持に置かれた位置の判定は、その位置を決めた支持(接地)の除外範囲を点群の当たりに数えない。from の接地を受け、採った姿勢の接地を返す(§65.20)。
// 規則を決める姿勢が除外しても当たる(当たりが残る p0)なら、その移動の判定はどれも除外範囲を当てない(規則の excludes)。
// 水平の移動は、落とす前の位置と d0 を測る姿勢の底を、p0 の接地の支持に今の設定で置く高さまで上げて読む(horizontalBase)。落とす前の位置を上げるのは規則の excludes が真のときだけ。
// 除外しても当たったまま始まる水平の移動(規則の embedded)は、相手の側へ進む移動を当たりとし、相手の層の点を距離の規則に数えず、支持を上げず、壁ずりしない(§65.21)。
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { type CloudSkip, type ContactCollect, type ContactModel, type ContactResult, type GroundRef, type Quat, type ShapePort, type ShapePose, type WideCollect, forEachCloudHit, groundSkip, insideRange, judgeContact } from './contact.ts';
import { type DropSettings, type Settled, settleZ, supportedZ } from './drop.ts';
import type { HeightMap } from './height-map.ts';
import type { OccupancyIndex } from './occupancy-index.ts';
import { PHYSICS_BISECT_STEPS, PHYSICS_CONTACTS_MAX, PHYSICS_SLIDE_LINE_RATIO_MAX, PHYSICS_SLIDE_MIN_ADVANCE_M, PHYSICS_SLIDE_PUSH_DIVS, PHYSICS_SLIDE_PROBE_MAX_DEG, PHYSICS_SLIDE_PROBE_STEP_DEG, PHYSICS_SUBSTEP_M, PHYSICS_SUBSTEPS_MAX, PHYSICS_TOWARDS_CENTROID_MIN_M } from './physics-constants.ts';

/** 拘束が読む設定(落とすの設定と壁ずり)。 */
export interface SweepSettings extends DropSettings {
  readonly slide: boolean;
}

export interface SweepInput {
  readonly index: OccupancyIndex;
  readonly shape: ShapePort;
  /** to の四元数で作った高さマップ(水平の移動では from と to の四元数は同じ)。 */
  readonly map: HeightMap;
  readonly others: readonly ContactModel[];
  readonly settings: SweepSettings;
  readonly floorBelow?: (x: number, y: number, h: number) => number | null;
}

/** 当たったまま始まる移動の規則が読む分(高さマップは要らない)。 */
export type StartContactInput = Pick<SweepInput, 'index' | 'shape' | 'others' | 'settings'>;

/** 当たったまま始まる移動の規則(startContactRule の戻り。§65.21.1)。ドラッグの間はサービスが始めの姿勢で 1 回作って使い回す(§65.12.2)。 */
export interface StartContactRule {
  /**
   * 試す姿勢が当たりとみなされるか。ground はその姿勢を判定する接地(任意。無ければ除外しない)で、excludes が真なら判定ごとにその姿勢の外接箱で
   * 接地の除外範囲を作る。excludes が偽なら ground を読まない。問い合わせは d0 が無ければ最初の当たり、あれば d0 − 1 μm より近い点で打ち切る。
   */
  readonly hits: (pose: ShapePose, ground?: GroundRef | null) => boolean;
  /** 接触点つきの判定の結果が、規則を決めた姿勢の当たりより悪い(当たりとみなす)か。 */
  readonly worse: (r: ContactResult) => boolean;
  /** その移動の判定に接地の除外範囲を当てるか(規則を決めた姿勢が範囲を当てて当たらなければ真)。 */
  readonly excludes: boolean;
  /** 当たりが残る水平の移動の規則を当てるか(horizontal 真かつ excludes 偽。§65.21)。 */
  readonly embedded: boolean;
  /** 相手の側の向き n_c(I。z が 0 の単位ベクトル)。embedded が偽、または向き無しなら null。 */
  readonly towards: Vec3 | null;
  /** 落とし直しの支持の上限(鍵の物差しの I の z)。embedded が偽なら null。 */
  readonly maxSupport: number | null;
}

export type SweepKind = 'free' | 'stopped' | 'slid' | 'outside';

export interface SweepResult {
  /** 通れる位置(I)。 */
  readonly position: Vec3;
  /** 通れる四元数(stopped の回転では from の四元数)。 */
  readonly quaternion: Quat;
  readonly kind: SweepKind;
  /** 採った位置の当たり(止まったときは止めた相手を接触点つきで)。outside では null。 */
  readonly contact: ContactResult | null;
  /** 採った姿勢の接地(§65.20.1)。水平は採った位置の接地(1 刻みも進めなければ from の接地)、水平でない移動は from の接地、outside は null。 */
  readonly ground: GroundRef | null;
}

/** 1 つの試す位置の結果。ground は、通れた試しは採る位置の接地、通れなかった試しはその判定に当てた接地。 */
type Trial =
  | { readonly kind: 'clear'; readonly position: Vec3; readonly ground: GroundRef | null }
  | { readonly kind: 'blocked'; readonly position: Vec3; readonly ground: GroundRef | null }
  | { readonly kind: 'outside'; readonly position: Vec3; readonly ground: null };

/** 1 回の線分の試し(刻み → 二分)。 */
interface Leg {
  /** 最後に通れた位置。 */
  readonly position: Vec3;
  /** 最後に通れた位置の接地(1 刻みも進めなければ始点の接地)。 */
  readonly ground: GroundRef | null;
  /** 通れなかった位置(最後まで通れたら null)。 */
  readonly blocked: Vec3 | null;
  /** 通れなかった試しの判定に当てた接地。 */
  readonly blockedGround: GroundRef | null;
  /** 判定なしで通した(outside が free で範囲の外)。 */
  readonly outside: boolean;
}

/** 当たったまま始まる移動で、from の最短距離 d0 より近づいたとみなす幅(m)。相手の側の向きの成分のしきい値と支持の上限の丸めの幅も同じ(§65.21.1)。 */
const START_HIT_EPS_M = 1e-6;

/** その姿勢を判定する接地の除外範囲。接地が無ければ除外しない(§65.20.2)。 */
function skipAt(input: StartContactInput, pose: ShapePose, ground: GroundRef | null | undefined): CloudSkip | undefined {
  return ground === undefined || ground === null ? undefined : groundSkip(ground, input.shape.bounds(pose), input.settings);
}

/**
 * 当たったまま始まる移動の規則(規則 B。§65.11・§65.21)。from は d0 を測る姿勢(水平の移動では horizontalBase で底を上げた位置)、ground(任意)はその接地。
 * from を接地の除外範囲を当てて判定し、当たらなければ d0 無し・excludes 真。当たれば範囲なし・collect 偽で判定し直した最短の距離を d0 とし、excludes 偽
 * (接地が無くて当たっていても偽)。d0 が無ければ当たりの有無、あれば d0 − 1 μm より近づくときだけ当たり。
 * horizontal(水平の移動の規則として求めるか)が真で excludes が偽なら、当たりが残る水平の移動の規則(embedded・towards・maxSupport と hits の読み方)を組む。
 */
export function startContactRule(input: StartContactInput, from: ShapePose, ground?: GroundRef | null, horizontal = false): StartContactRule {
  const { index, shape, others, settings } = input;
  const skip = skipAt(input, from, ground);
  // 水平の移動は、当たりが残れば相手の側の向きを求めるので、接触点を数の上限なしで集める(点群は最短を求めるのに点を全部たどるので、判定の回数は増えない)。
  const start = judgeContact(index, shape, from, others, settings, horizontal, horizontal ? Infinity : undefined, undefined, skip);
  // 範囲を当てて当たれば、d0 と試す姿勢を同じ集合(範囲なし)で比べる。範囲を当てていなければ判定し直さない。
  // 接触点つきの判定は、点群とモデルの両方に当たると最短を 0(モデルの交差)にするので、そのときも点群の最短を求め直す(collect 偽の判定と同じ d0 にする)。
  const sameD0 = skip === undefined && !(horizontal && start.kind === 'cloud' && start.models.length > 0);
  const d0 = !start.hit ? null : sameD0 ? start.nearest : judgeContact(index, shape, from, others, settings, false).nearest;
  const excludes = !start.hit;
  const worse = (r: ContactResult): boolean => r.hit && (d0 === null || r.nearest === null || r.nearest < d0 - START_HIT_EPS_M);
  const below: ContactCollect = d0 === null ? 'hit' : { below: d0 - START_HIT_EPS_M };
  const embedded = horizontal && !excludes;
  if (!embedded) {
    // ふだんは最初の当たりで打ち切る。from で当たっているときは d0 − 幅より近い点を見つけた時点で打ち切る(最短を厳密に求めない)。
    const hits = (pose: ShapePose, g?: GroundRef | null): boolean => worse(judgeContact(index, shape, pose, others, settings, below, undefined, undefined, excludes ? skipAt(input, pose, g) : undefined));
    return { hits, worse, excludes, embedded, towards: null, maxSupport: null };
  }
  // 当たりが残る水平の移動(§65.21.2): 相手の側の向き・相手の層の帯・支持の上限を規則を決める姿勢で 1 回求め、移動の間は変えない。
  const bounds = shape.bounds(from);
  const { towards, band } = embeddedSide(start, bounds, settings);
  const maxSupport = (ground !== undefined && ground !== null ? ground.support : bounds.min[2] - settings.clearance) + START_HIT_EPS_M;
  const [ox, oy] = from.position;
  // 規則を決める姿勢からの xy の変位の n_c の成分が 1 μm を超えれば相手の側へ進んだので当たり。超えなければ、相手の層の帯を数えずに距離の規則で読む。
  const hits = (pose: ShapePose): boolean => (towards !== null && (pose.position[0] - ox) * towards[0] + (pose.position[1] - oy) * towards[1] > START_HIT_EPS_M) || worse(judgeContact(index, shape, pose, others, settings, below, undefined, undefined, band));
  return { hits, worse, excludes, embedded, towards, maxSupport };
}

/**
 * 当たりが残る水平の移動の相手の側の向き n_c と相手の層の帯(§65.21.2)。start は規則を決める姿勢の、接地の除外範囲を当てた接触点つき・数の上限なしの判定、
 * bounds はその姿勢の外接箱。点の重心が外接箱の中心から PHYSICS_TOWARDS_CENTROID_MIN_M 以内(点が無いときも)なら向き無し。直線に並べばその法線を重心の側へ、
 * 並ばなければ中心から重心への向き。帯は xy を限らず、z は外接箱を上下へクリアランス広げ、深さは点群の代表点だけから (max(最小 − v, 中心の深さ), 最大 + v]。
 * 向き無し・代表点が無ければ帯を作らない。
 */
function embeddedSide(start: ContactResult, bounds: Box3, settings: SweepSettings): { readonly towards: Vec3 | null; readonly band: CloudSkip | undefined } {
  const pts = start.contacts;
  if (pts.length === 0) return { towards: null, band: undefined };
  // 接触点は点群の代表点(近い順)の後に相手のモデルの重なりの中心が並ぶ(数の上限なしなので切られない)。
  const cloudCount = pts.length - start.models.length;
  let gx = 0;
  let gy = 0;
  for (const p of pts) {
    gx += p[0];
    gy += p[1];
  }
  gx /= pts.length;
  gy /= pts.length;
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cy = (bounds.min[1] + bounds.max[1]) / 2;
  const ex = gx - cx;
  const ey = gy - cy;
  const el = Math.hypot(ex, ey);
  if (!(el > PHYSICS_TOWARDS_CENTROID_MIN_M)) return { towards: null, band: undefined };
  const line = lineNormal(pts);
  const towards: Vec3 = line === null ? [ex / el, ey / el, 0] : line[0] * ex + line[1] * ey < 0 ? [-line[0], -line[1], 0] : [line[0], line[1], 0];
  if (cloudCount === 0) return { towards, band: undefined };
  // 深さは n_c を求めた点の重心から測る(倍精度のまま。単精度へ丸めない)。
  const depth = (x: number, y: number): number => (x - gx) * towards[0] + (y - gy) * towards[1];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < cloudCount; i++) {
    const d = depth(pts[i]![0], pts[i]![1]);
    lo = Math.min(lo, d);
    hi = Math.max(hi, d);
  }
  const v = settings.voxel;
  const c = settings.clearance;
  const band: CloudSkip = {
    min: [-Infinity, -Infinity, bounds.min[2] - c],
    max: [Infinity, Infinity, bounds.max[2] + c],
    band: { origin: [gx, gy], dir: [towards[0], towards[1]], min: Math.max(lo - v, depth(cx, cy)), max: hi + v },
  };
  return { towards, band };
}

/**
 * 水平の移動で p0 として読む姿勢(§65.20.1)。from の接地があれば、from の z とその支持に今の設定で置く z(supportedZ)の大きいほうにする。接地が無ければ from のまま。四元数は from のまま。
 * 使うのは水平の 1 の落とす前の位置(規則の excludes が真のときだけ)と d0 を測る姿勢だけ(段差の上限・2 の底を上げた位置と下限・留まる位置は from のまま。回転・Z には当てない)。
 */
export function horizontalBase(input: Pick<SweepInput, 'map' | 'settings'>, from: ShapePose, ground?: GroundRef | null): ShapePose {
  if (ground === undefined || ground === null) return from;
  const z = supportedZ(input.map, input.settings, ground.support);
  const [x, y, z0] = from.position;
  return z > z0 ? { position: [x, y, z], quaternion: from.quaternion } : from;
}

/**
 * 1 回の移動を拘束する(§65.11)。from は最後に通れた姿勢、to はギズモが求めた姿勢。
 * horizontal が真(X・Y の軸と XY の面)なら刻み・二分・壁ずり・落とし直しで通れる位置を求める(四元数は from のまま)。
 * 偽(自由移動・Z の軸・回転)なら to の姿勢を 1 回だけ判定し、当たれば from の姿勢で stopped(二分で詰めない)、当たらなければ to で free。
 * startRule(任意。startContactRule の戻り)を渡せば、当たったまま始まる移動の規則を求め直さずそれを使う(ドラッグの間は始めの姿勢の規則。§65.12.2)。
 * 渡さなければ、水平は horizontalBase で底を上げた from、1 回だけの移動は from で求める。
 * ground(任意)は from を決めた支持(無ければ支持に置かれていない)。判定ごとの接地の当て方と戻りの接地は §65.20.2(規則の excludes が偽ならどの判定にも範囲を当てない)。
 */
export function sweepMove(input: SweepInput, from: ShapePose, to: ShapePose, horizontal = true, startRule?: StartContactRule, ground?: GroundRef | null): SweepResult {
  const { index, shape, others, settings, map } = input;
  const g0: GroundRef | null = ground ?? null;
  /** 判定に当てる接地の除外範囲(規則の excludes が偽なら当てない)。 */
  const skipFor = (rule: StartContactRule, p: ShapePose, g: GroundRef | null): CloudSkip | undefined => (rule.excludes ? skipAt(input, p, g) : undefined);
  if (!horizontal) {
    if (settings.outside === 'free' && !insideRange(index, shape.bounds(to))) return { position: to.position, quaternion: to.quaternion, kind: 'outside', contact: null, ground: null };
    const rule = startRule ?? startContactRule(input, from, g0);
    // 試す姿勢は from の接地で判定し、採っても留まっても from の接地を返す。悪化は規則を渡されても渡されなくても規則の worse で読む。
    const r = judgeContact(index, shape, to, others, settings, true, undefined, undefined, skipFor(rule, to, g0));
    return rule.worse(r) ? { position: from.position, quaternion: from.quaternion, kind: 'stopped', contact: r, ground: g0 } : { position: to.position, quaternion: to.quaternion, kind: 'free', contact: r, ground: g0 };
  }
  const p0 = from.position;
  const p1 = to.position;
  const quaternion = from.quaternion;
  // 1 の落とす前の位置と d0 を測る姿勢は、底を上げた位置で読む。H・2・留まる位置は from のまま(§65.20.2)。
  // 規則の excludes が偽(範囲を当てても当たる p0)なら、落とす前の位置は from の z のまま読む(上げると、底の近くで当たっている点を読み外して登る)。
  const base = horizontalBase(input, from, g0);
  const rule = startRule ?? startContactRule(input, base, g0, true);
  // 当たりが残る水平の移動は、落とし直しの支持を規則の支持の上限より上げない(§65.21.2)。
  const cap: { readonly maxSupport?: number } = rule.maxSupport === null ? {} : { maxSupport: rule.maxSupport };
  const baseZ = rule.excludes ? base.position[2] : p0[2];
  const h = p0[2] + map.lowest + settings.stepHeight;
  const pose = (p: Vec3): ShapePose => ({ position: p, quaternion });
  const hits = (q: Vec3, g: GroundRef | null): boolean => rule.hits(pose(q), g);
  /** 落とし直しで決まった支持(support のときだけ。from の接地の有無に依らない)。 */
  const groundOf = (s: Settled): GroundRef | null => (s.support !== null ? { support: s.support } : null);
  const trial = (x: number, y: number): Trial => {
    if (settings.outside === 'free' && !insideRange(index, shape.bounds(pose([x, y, p0[2]])))) return { kind: 'outside', position: [x, y, p0[2]], ground: null };
    const level: Vec3 = [x, y, baseZ];
    // 1. 底を上げた p0 の底の高さ(from の接地で判定)で当たらなければ、ふだんの落とし直し(上限 = from の底 + 段差、割合あり)で採る。落ちた位置はその落とし直しの支持で判定する。
    if (!hits(level, g0)) {
      const s = settleZ(input, x, y, h, cap);
      const q: Vec3 = [x, y, s.z];
      const g = groundOf(s);
      if (!hits(q, g)) return { kind: 'clear', position: q, ground: g };
    }
    // 2. 段差の乗り越え: 底を p0 の底 + 段差にして(接地を当てずに)当たらなければ、そこから割合を使わずに落とし直す(下限は p0 の底)。
    const lifted: Vec3 = [x, y, p0[2] + settings.stepHeight];
    if (settings.stepHeight > 0 && !hits(lifted, null)) {
      const s = settleZ(input, x, y, h, { requireRatio: false, minZ: p0[2], ...cap });
      const q: Vec3 = [x, y, Math.min(lifted[2], s.z)];
      const g = groundOf(s);
      if (!hits(q, g)) return { kind: 'clear', position: q, ground: g };
    }
    // 通れなかった試しの位置は底を上げた p0 の底の高さなので、その位置の判定に当てた from の接地を持つ。
    return { kind: 'blocked', position: level, ground: g0 };
  };
  // 刻みの間の通り抜け: 点群の面は厚みを持たないので、1 刻みでクリアランスより長く進むと面の向こう側へ抜けても距離では当たらない。
  // 刻みの中点で「クリアランス + 刻みの半分」より近い点があれば刻みを半分に割って確かめ直す(並進で面が通った点は中点の姿勢からその距離の中にある)。
  // 前さばき(半径を広げた点群だけの問い)には接地を当てず、中点の判定はその刻みで採る位置の接地 g で行う。
  const clr = settings.clearance;
  const nearAt = (m: Vec3, radius: number): boolean => judgeContact(index, shape, pose(m), [], { clearance: radius, targets: { cloud: true, models: false }, outside: 'free' }, 'hit').hit;
  const crossed = (p: Vec3, q: Vec3, g: GroundRef | null): boolean => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!settings.targets.cloud || !(clr > 0) || len <= clr / 2) return false;
    // 段を上る・下りる刻みで縦の面を拾わないよう、中点は高いほうの底で見る。
    const m: Vec3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.max(p[2], q[2])];
    if (!nearAt(m, clr + len / 2)) return false;
    return hits(m, g) || crossed(p, m, g) || crossed(m, q, g);
  };
  /** 最後に通れた位置 last から (x, y) を試す(位置の当たりと刻みの間の通り抜け)。 */
  const stepTo = (last: Vec3, x: number, y: number): Trial => {
    const r = trial(x, y);
    return r.kind === 'clear' && crossed(last, r.position, r.ground) ? { kind: 'blocked', position: r.position, ground: r.ground } : r;
  };
  const leg = (start: Vec3, startGround: GroundRef | null, toX: number, toY: number): Leg => {
    const dx = toX - start[0];
    const dy = toY - start[1];
    const len = Math.hypot(dx, dy);
    const n = Math.min(PHYSICS_SUBSTEPS_MAX, Math.max(1, Math.ceil(len / PHYSICS_SUBSTEP_M)));
    let last = start;
    let lastGround = startGround;
    let lastT = 0;
    let outside = false;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const r = stepTo(last, start[0] + dx * t, start[1] + dy * t);
      // 判定なし(outside が free で範囲の外)は判定せずに通す。
      if (r.kind !== 'blocked') {
        last = r.position;
        lastGround = r.ground;
        lastT = t;
        outside = r.kind === 'outside';
        continue;
      }
      // 最後に通れた刻みと通れない刻みの間を二分で詰める。
      let lo = lastT;
      let hi = t;
      let blocked = r.position;
      let blockedGround = r.ground;
      for (let i = 0; i < PHYSICS_BISECT_STEPS; i++) {
        const mid = (lo + hi) / 2;
        const m = stepTo(last, start[0] + dx * mid, start[1] + dy * mid);
        if (m.kind === 'blocked') {
          hi = mid;
          blocked = m.position;
          blockedGround = m.ground;
        } else {
          lo = mid;
          last = m.position;
          lastGround = m.ground;
          outside = m.kind === 'outside';
        }
      }
      return { position: last, ground: lastGround, blocked, blockedGround, outside };
    }
    return { position: last, ground: lastGround, blocked: null, blockedGround: null, outside };
  };
  /** 結果の当たり: その位置を判定した接地で、接触点つきで判定する。 */
  const judgeAt = (p: Vec3, g: GroundRef | null): ContactResult => judgeContact(index, shape, pose(p), others, settings, true, undefined, undefined, skipFor(rule, pose(p), g));
  const first = leg(p0, g0, p1[0], p1[1]);
  if (first.outside && first.blocked === null) return { position: first.position, quaternion, kind: 'outside', contact: null, ground: null };
  if (first.blocked === null) return { position: first.position, quaternion, kind: 'free', contact: judgeAt(first.position, first.ground), ground: first.ground };
  const stop = first.position;
  // 当たりが残る水平の移動は、設定に依らず壁ずりしない(法線の点も集めない。§65.21.2)。
  if (!settings.slide || rule.embedded) return { position: stop, quaternion, kind: 'stopped', contact: judgeAt(first.blocked, first.blockedGround), ground: first.ground };
  // 壁ずりの法線の点(半径 クリアランス + v・底より上)は、止めた当たりと同じ走査で集める(同じ姿勢の点群を 2 度問わない)。法線の点は接地の除外範囲の前に集める。
  const wide: WideCollect = { z: shape.bounds(pose(first.blocked)).min[2], clearance: clr + settings.voxel, found: [] };
  const stopContact = judgeContact(index, shape, pose(first.blocked), others, settings, true, PHYSICS_CONTACTS_MAX, wide, skipFor(rule, pose(first.blocked), first.blockedGround));
  const best = slideLeg(stop, first.ground, p1, wallNormal(index, shape, pose(first.blocked), stopContact, settings, wide.found), clr, leg);
  if (best === null) return { position: stop, quaternion, kind: 'stopped', contact: stopContact, ground: first.ground };
  if (best.outside && best.blocked === null) return { position: best.position, quaternion, kind: 'outside', contact: null, ground: null };
  // 滑ったときは、滑った先で止めた相手か、無ければ初めに止めた相手を返す。
  return { position: best.position, quaternion, kind: 'slid', contact: best.blocked === null ? stopContact : judgeAt(best.blocked, best.blockedGround), ground: best.ground };
}

/**
 * 壁ずりの法線(§65.11)。止めた当たりが点群なら、通れない位置で半径をクリアランス + v に広げて点群の当たりを集め、モデルの底より上の代表点の xy に直線を当てはめ(主成分)、
 * その垂線を止めた当たりの法線の側へ向ける。止めた当たりの法線(§65.9)は代表点ごとのモデル表面の最近点からの向きなので、軸に平行な箱の角が斜めの壁に当たると箱の面の法線になり、壁の向きから外れる。
 * 点群でない・法線が無いときは止めた当たりの法線、点が直線に並ばない(小さい固有値 / 大きい固有値 > `PHYSICS_SLIDE_LINE_RATIO_MAX`。1 点だけ・角)ときも止めた当たりの法線。
 */
export function wallNormal(index: OccupancyIndex, shape: ShapePort, at: ShapePose, stopContact: ContactResult, settings: SweepSettings, collected?: readonly { readonly point: Vec3; readonly distance: number }[]): Vec3 | null {
  const ref = stopContact.normal;
  if (stopContact.kind !== 'cloud' || ref === null) return ref;
  // 床などの支持の点(底より下)は壁の線に入れないので、底より上だけを走査する(走査の箱の z の下限を底にする)。
  // collected があれば、止めた当たりの判定が同じ姿勢・同じ半径・同じ底で集めた点を使う(走査し直さない)。近い順に並べる(和の順を変えない)。
  let found = collected === undefined ? undefined : [...collected];
  if (found === undefined) {
    const bounds = shape.bounds(at);
    const bottom = bounds.min[2];
    const own: { readonly point: Vec3; readonly distance: number }[] = [];
    forEachCloudHit(index, shape, at, bounds, settings.clearance + settings.voxel, bottom, (x, y, z, c) => {
      if (z > bottom) own.push({ point: [x, y, z], distance: c.distance });
      return true;
    });
    found = own;
  }
  const n = lineNormal(found.sort((a, b) => a.distance - b.distance).map((f) => f.point));
  if (n === null) return ref;
  const sign = n[0] * ref[0] + n[1] * ref[1] < 0 ? -1 : 1;
  return [sign * n[0], sign * n[1], 0];
}

/**
 * 点の xy に当てはめた直線(主成分)の法線(単位ベクトル。向きはそろえない)。点が直線に並ばない(小さい固有値 / 大きい固有値 > PHYSICS_SLIDE_LINE_RATIO_MAX。
 * 点が無い・1 点だけ・角)なら null。壁ずりの法線(wallNormal)と、当たりが残る水平の移動の相手の側の向き(§65.21.2)が共有する。
 */
function lineNormal(pts: readonly Vec3[]): readonly [number, number] | null {
  let mx = 0;
  let my = 0;
  for (const q of pts) {
    mx += q[0];
    my += q[1];
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const q of pts) {
    const ax = q[0] - mx;
    const ay = q[1] - my;
    sxx += ax * ax;
    sxy += ax * ay;
    syy += ay * ay;
  }
  // 固有値は half ± disc。小さい / 大きい ≤ r ⇔ disc ≥ half (1 − r) / (1 + r)。点が無ければ half は NaN、1 点なら 0 で、どちらも直線とみなさない。
  const half = (sxx + syy) / 2;
  const disc = Math.hypot((sxx - syy) / 2, sxy);
  const r = PHYSICS_SLIDE_LINE_RATIO_MAX;
  if (!(half > 0) || disc < (half * (1 - r)) / (1 + r)) return null;
  // 大きい固有値の向き(線の向き)θ の垂線。
  const theta = Math.atan2(2 * sxy, sxx - syy) / 2;
  return [-Math.sin(theta), Math.cos(theta)];
}

/** 壁ずりで進んだとみなす長さの丸めの幅(m)。投影した接線が丸めの残りだけの長さのときに滑ったとしない。 */
const SLIDE_EPS_M = 1e-9;

/**
 * 壁ずり(§65.11)。残りの移動 d = p1 − stop(水平)を、壁の法線 n があって d·n > 0 なら接線 d′ = d − (d·n) n へ投影して試す。
 * 始点を壁から −n へクリアランス × k / `PHYSICS_SLIDE_PUSH_DIVS`(k = 0, 1, …。|d′| が `PHYSICS_SLIDE_MIN_ADVANCE_M` 未満なら k = 0 だけ)離してから d′ の線分を順に試し、
 * 最後まで通れた最初を採る。無ければ接線の向きへ `PHYSICS_SLIDE_MIN_ADVANCE_M` 以上進んだうち最も進んだものを採る。法線が無い・壁から離れる向き・進めなければ、d の向きを近い角から順(+15°, −15°, +30°, …)に回した向き(長さ |d| cos θ)を試し、
 * d の向きへ最も進んだ候補を採る(1 本でも d の向きへ `PHYSICS_SUBSTEP_M` 以上進めたら、それより外側の角は試さない)。どれも進めなければ null。
 * 「進めた」は、`PHYSICS_SLIDE_MIN_ADVANCE_M` 以上進んだか、短い線分を最後まで通れた(丸めの幅 1 nm より長く進んだ)こと。止めた相手へ向く成分を持つ向きでも二分探索の幅(刻みの 1/256)だけは進めるので、それを滑ったとしない。
 */
function slideLeg(stop: Vec3, stopGround: GroundRef | null, p1: Vec3, normal: Vec3 | null, clearance: number, leg: (from: Vec3, fromGround: GroundRef | null, toX: number, toY: number) => Leg): Leg | null {
  const dx = p1[0] - stop[0];
  const dy = p1[1] - stop[1];
  const len = Math.hypot(dx, dy);
  if (!(len > 0)) return null;
  const advanced = (l: Leg): boolean => {
    const m = Math.hypot(l.position[0] - stop[0], l.position[1] - stop[1]);
    return m >= PHYSICS_SLIDE_MIN_ADVANCE_M || (l.blocked === null && m > SLIDE_EPS_M);
  };
  if (normal !== null) {
    const dn = dx * normal[0] + dy * normal[1];
    // 接線 d′ = d − (d·n) n。
    const tx = dx - dn * normal[0];
    const ty = dy - dn * normal[1];
    const tl = Math.hypot(tx, ty);
    if (dn > 0 && tl > SLIDE_EPS_M) {
      // 押し出し: 止めた位置は当たる直前なので、離散の代表点の間に角が入ると壁の線までの垂線がクリアランスより短いまま止まり、接線へ動くと隣の点へ近づいて当たる。
      // 始点を −n へ e = クリアランス × k / PHYSICS_SLIDE_PUSH_DIVS(k = 0, 1, …)だけ壁から離して接線の線分を順に試し、最後まで通れた最初を採る。無ければ接線へ最も進んだもの。
      let far: Leg | null = null;
      let farT = 0;
      // 接線がほとんど無い(壁へ真っすぐ押す)ときは押し出さない(離れるだけで滑らないため)。
      const kMax = tl >= PHYSICS_SLIDE_MIN_ADVANCE_M ? PHYSICS_SLIDE_PUSH_DIVS : 0;
      for (let k = 0; k <= kMax; k++) {
        const e = (clearance * k) / PHYSICS_SLIDE_PUSH_DIVS;
        // 壁から −n へ e だけ離してから(離す途中で当たれば、そこまで)、接線 d′ の 1 本を試す。線分の始点の接地は、離した位置の接地。
        const o = e > 0 ? leg(stop, stopGround, stop[0] - e * normal[0], stop[1] - e * normal[1]) : { position: stop, ground: stopGround };
        const l = leg(o.position, o.ground, o.position[0] + tx, o.position[1] + ty);
        if (l.blocked === null) return l;
        // 接線の向きへの進み。
        const t = ((l.position[0] - stop[0]) * tx + (l.position[1] - stop[1]) * ty) / tl;
        if (t >= PHYSICS_SLIDE_MIN_ADVANCE_M && t > farT) {
          far = l;
          farT = t;
        }
      }
      if (far !== null) return far;
    }
  }
  // d の向きへの進み(射影)。
  const along = (l: Leg): number => ((l.position[0] - stop[0]) * dx + (l.position[1] - stop[1]) * dy) / len;
  let best: Leg | null = null;
  let bestAlong = 0;
  for (let deg = PHYSICS_SLIDE_PROBE_STEP_DEG; deg <= PHYSICS_SLIDE_PROBE_MAX_DEG; deg += PHYSICS_SLIDE_PROBE_STEP_DEG) {
    const rad = (deg * Math.PI) / 180;
    const c = Math.cos(rad);
    // ±90° は長さ |d| cos θ が 0(cos の丸めの残りだけ)で進めないので回さない。
    if (c < 1e-12) continue;
    for (const sign of [1, -1]) {
      const sn = sign * Math.sin(rad);
      // d を θ だけ回して長さを cos θ 倍にした向き。
      const l = leg(stop, stopGround, stop[0] + (dx * c - dy * sn) * c, stop[1] + (dx * sn + dy * c) * c);
      const a = along(l);
      if (a > bestAlong && advanced(l)) {
        best = l;
        bestAlong = a;
      }
    }
    if (bestAlong >= PHYSICS_SUBSTEP_M) break;
  }
  return best;
}


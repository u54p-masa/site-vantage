// ドラッグの 1 回の移動の拘束(詳細設計 §65.11)。three も Angular も知らない。座標はすべて I。
// 水平の移動は、試す位置 q ごとに、p0 の底の高さで当たらなければふだんの落とし直し、当たれば段差の乗り越え(底を段差だけ上げて割合なしで落とし直す)を試し、
// p0 → p1 を刻み、止まったら二分で詰め、壁ずりで残りの移動を壁の接線へ投影して試す(法線が取れない・進めなければ向きを回して探す)。
// 自由移動・Z の軸・回転は to の姿勢を 1 回だけ判定し、当たれば from の姿勢に留める。from で当たっていれば、それより悪くなる姿勢だけを当たりとみなす(startContactRule)。
import type { Vec3 } from '../../shared/node-box.ts';
import { type ContactModel, type ContactResult, type Quat, type ShapePort, type ShapePose, type WideCollect, forEachCloudHit, insideRange, judgeContact } from './contact.ts';
import { type DropSettings, settleZ } from './drop.ts';
import type { HeightMap } from './height-map.ts';
import type { OccupancyIndex } from './occupancy-index.ts';
import { PHYSICS_BISECT_STEPS, PHYSICS_CONTACTS_MAX, PHYSICS_SLIDE_LINE_RATIO_MAX, PHYSICS_SLIDE_MIN_ADVANCE_M, PHYSICS_SLIDE_PUSH_DIVS, PHYSICS_SLIDE_PROBE_MAX_DEG, PHYSICS_SLIDE_PROBE_STEP_DEG, PHYSICS_SUBSTEP_M, PHYSICS_SUBSTEPS_MAX } from './physics-constants.ts';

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

export type SweepKind = 'free' | 'stopped' | 'slid' | 'outside';

export interface SweepResult {
  /** 通れる位置(I)。 */
  readonly position: Vec3;
  /** 通れる四元数(stopped の回転では from の四元数)。 */
  readonly quaternion: Quat;
  readonly kind: SweepKind;
  /** 採った位置の当たり(止まったときは止めた相手を接触点つきで)。outside では null。 */
  readonly contact: ContactResult | null;
}

/** 1 つの試す位置の結果。 */
type Trial = { readonly kind: 'clear'; readonly position: Vec3 } | { readonly kind: 'blocked'; readonly position: Vec3 } | { readonly kind: 'outside'; readonly position: Vec3 };

/** 1 回の線分の試し(刻み → 二分)。 */
interface Leg {
  /** 最後に通れた位置。 */
  readonly position: Vec3;
  /** 通れなかった位置(最後まで通れたら null)。 */
  readonly blocked: Vec3 | null;
  /** 判定なしで通した(outside が free で範囲の外)。 */
  readonly outside: boolean;
}

/** 当たったまま始まる移動で、from の最短距離 d0 より近づいたとみなす幅(m)。 */
const START_HIT_EPS_M = 1e-6;

/** 当たったまま始まる移動の規則の中身(sweepMove は collect 真の結果にも同じ読みを当てる)。 */
interface StartRule {
  /** 試す姿勢が当たりとみなされるか(問い合わせは最初の当たり・below より近い点で打ち切る)。 */
  readonly hits: (pose: ShapePose) => boolean;
  /** 判定の結果を、from の当たりより悪くなるときだけ当たりとみなす。 */
  readonly worse: (r: ContactResult) => boolean;
}

function startRule(input: StartContactInput, from: ShapePose): StartRule {
  const { index, shape, others, settings } = input;
  const start = judgeContact(index, shape, from, others, settings, false);
  const d0 = start.hit ? start.nearest : null;
  const worse = (r: ContactResult): boolean => r.hit && (d0 === null || r.nearest === null || r.nearest < d0 - START_HIT_EPS_M);
  // ふだんは最初の当たりで打ち切る。from で当たっているとき(規則 B)は d0 − 幅より近い点を見つけた時点で打ち切る(最短を厳密に求めない)。
  const hits = (pose: ShapePose): boolean => worse(judgeContact(index, shape, pose, others, settings, d0 === null ? 'hit' : { below: d0 - START_HIT_EPS_M }));
  return { hits, worse };
}

/**
 * 当たったまま始まる移動の規則(規則 B。§65.11)。from の当たり(collect 偽)の最短の距離 d0 を求め、「試す姿勢が当たりとみなされるか」を答える関数を返す。
 * d0 が無ければ(from で当たっていなければ)当たりの有無、あれば d0 − 1 μm より近づくときだけ当たり。ドラッグの間はサービスが始めの姿勢で 1 回作って使い回す(§65.12.2)。
 */
export function startContactRule(input: StartContactInput, from: ShapePose): (pose: ShapePose) => boolean {
  return startRule(input, from).hits;
}

/**
 * 1 回の移動を拘束する(§65.11)。from は最後に通れた姿勢、to はギズモが求めた姿勢。
 * horizontal が真(X・Y の軸と XY の面)なら刻み・二分・壁ずり・落とし直しで通れる位置を求める(四元数は from のまま)。
 * 偽(自由移動・Z の軸・回転)なら to の姿勢を 1 回だけ判定し、当たれば from の姿勢で stopped(二分で詰めない)、当たらなければ to で free。
 * from の姿勢で当たっていれば、その最短距離 d0 より近づく姿勢だけを当たりとみなす(当たったまま置かれたモデルが悪くならない向きへ動ける)。
 * startHits(任意。startContactRule の戻り)を渡せば、この規則を from で求め直さずそれを使う(ドラッグの間は始めの姿勢の規則。§65.12.2)。渡さなければ from で求める。
 */
export function sweepMove(input: SweepInput, from: ShapePose, to: ShapePose, horizontal = true, startHits?: (pose: ShapePose) => boolean): SweepResult {
  const { index, shape, others, settings, map } = input;
  const own = startHits === undefined ? startRule(input, from) : null;
  const hitsAt = startHits ?? own!.hits;
  if (!horizontal) {
    if (settings.outside === 'free' && !insideRange(index, shape.bounds(to))) return { position: to.position, quaternion: to.quaternion, kind: 'outside', contact: null };
    const r = judgeContact(index, shape, to, others, settings, true);
    // 渡された規則は、to に当たりがあるときだけ問う(当たりが無ければ規則によらず通れる)。
    const worse = own !== null ? own.worse(r) : r.hit && hitsAt(to);
    return worse ? { position: from.position, quaternion: from.quaternion, kind: 'stopped', contact: r } : { position: to.position, quaternion: to.quaternion, kind: 'free', contact: r };
  }
  const p0 = from.position;
  const p1 = to.position;
  const quaternion = from.quaternion;
  const h = p0[2] + map.lowest + settings.stepHeight;
  const pose = (p: Vec3): ShapePose => ({ position: p, quaternion });
  const hits = (q: Vec3): boolean => hitsAt(pose(q));
  const trial = (x: number, y: number): Trial => {
    const level: Vec3 = [x, y, p0[2]];
    if (settings.outside === 'free' && !insideRange(index, shape.bounds(pose(level)))) return { kind: 'outside', position: [x, y, p0[2]] };
    // 1. p0 の底の高さで当たらなければ、ふだんの落とし直し(上限 = p0 の底 + 段差、割合あり)で採る。
    if (!hits(level)) {
      const q: Vec3 = [x, y, settleZ(input, x, y, h).z];
      if (!hits(q)) return { kind: 'clear', position: q };
    }
    // 2. 段差の乗り越え: 底を p0 の底 + 段差にして当たらなければ、そこから割合を使わずに落とし直す(下限は p0 の底)。
    const lifted: Vec3 = [x, y, p0[2] + settings.stepHeight];
    if (settings.stepHeight > 0 && !hits(lifted)) {
      const s = settleZ(input, x, y, h, { requireRatio: false, minZ: p0[2] });
      const q: Vec3 = [x, y, Math.min(lifted[2], s.z)];
      if (!hits(q)) return { kind: 'clear', position: q };
    }
    return { kind: 'blocked', position: level };
  };
  // 刻みの間の通り抜け: 点群の面は厚みを持たないので、1 刻みでクリアランスより長く進むと面の向こう側へ抜けても距離では当たらない。
  // 刻みの中点で「クリアランス + 刻みの半分」より近い点があれば刻みを半分に割って確かめ直す(並進で面が通った点は中点の姿勢からその距離の中にある)。
  const clr = settings.clearance;
  const nearAt = (m: Vec3, radius: number): boolean => judgeContact(index, shape, pose(m), [], { clearance: radius, targets: { cloud: true, models: false }, outside: 'free' }, 'hit').hit;
  const crossed = (p: Vec3, q: Vec3): boolean => {
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (!settings.targets.cloud || !(clr > 0) || len <= clr / 2) return false;
    // 段を上る・下りる刻みで縦の面を拾わないよう、中点は高いほうの底で見る。
    const m: Vec3 = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, Math.max(p[2], q[2])];
    if (!nearAt(m, clr + len / 2)) return false;
    return hits(m) || crossed(p, m) || crossed(m, q);
  };
  /** 最後に通れた位置 from から (x, y) を試す(位置の当たりと刻みの間の通り抜け)。 */
  const stepTo = (from: Vec3, x: number, y: number): Trial => {
    const r = trial(x, y);
    return r.kind === 'clear' && crossed(from, r.position) ? { kind: 'blocked', position: r.position } : r;
  };
  const leg = (from: Vec3, toX: number, toY: number): Leg => {
    const dx = toX - from[0];
    const dy = toY - from[1];
    const len = Math.hypot(dx, dy);
    const n = Math.min(PHYSICS_SUBSTEPS_MAX, Math.max(1, Math.ceil(len / PHYSICS_SUBSTEP_M)));
    let last = from;
    let lastT = 0;
    let outside = false;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const r = stepTo(last, from[0] + dx * t, from[1] + dy * t);
      // 判定なし(outside が free で範囲の外)は判定せずに通す。
      if (r.kind !== 'blocked') {
        last = r.position;
        lastT = t;
        outside = r.kind === 'outside';
        continue;
      }
      // 最後に通れた刻みと通れない刻みの間を二分で詰める。
      let lo = lastT;
      let hi = t;
      let blocked = r.position;
      for (let i = 0; i < PHYSICS_BISECT_STEPS; i++) {
        const mid = (lo + hi) / 2;
        const m = stepTo(last, from[0] + dx * mid, from[1] + dy * mid);
        if (m.kind === 'blocked') {
          hi = mid;
          blocked = m.position;
        } else {
          lo = mid;
          last = m.position;
          outside = m.kind === 'outside';
        }
      }
      return { position: last, blocked, outside };
    }
    return { position: last, blocked: null, outside };
  };
  const judgeAt = (p: Vec3): ContactResult => judgeContact(index, shape, pose(p), others, settings, true);
  const first = leg(p0, p1[0], p1[1]);
  if (first.outside && first.blocked === null) return { position: first.position, quaternion, kind: 'outside', contact: null };
  if (first.blocked === null) return { position: first.position, quaternion, kind: 'free', contact: judgeAt(first.position) };
  const stop = first.position;
  if (!settings.slide) return { position: stop, quaternion, kind: 'stopped', contact: judgeAt(first.blocked) };
  // 壁ずりの法線の点(半径 クリアランス + v・底より上)は、止めた当たりと同じ走査で集める(同じ姿勢の点群を 2 度問わない)。
  const wide: WideCollect = { z: shape.bounds(pose(first.blocked)).min[2], clearance: clr + settings.voxel, found: [] };
  const stopContact = judgeContact(index, shape, pose(first.blocked), others, settings, true, PHYSICS_CONTACTS_MAX, wide);
  const best = slideLeg(stop, p1, wallNormal(index, shape, pose(first.blocked), stopContact, settings, wide.found), clr, leg);
  if (best === null) return { position: stop, quaternion, kind: 'stopped', contact: stopContact };
  if (best.outside && best.blocked === null) return { position: best.position, quaternion, kind: 'outside', contact: null };
  // 滑ったときは、滑った先で止めた相手か、無ければ初めに止めた相手を返す。
  return { position: best.position, quaternion, kind: 'slid', contact: best.blocked === null ? stopContact : judgeAt(best.blocked) };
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
  const pts = found.sort((a, b) => a.distance - b.distance).map((f) => f.point);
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
  if (!(half > 0) || disc < (half * (1 - r)) / (1 + r)) return ref;
  // 大きい固有値の向き(線の向き)θ の垂線。
  const theta = Math.atan2(2 * sxy, sxx - syy) / 2;
  const nx = -Math.sin(theta);
  const ny = Math.cos(theta);
  const sign = nx * ref[0] + ny * ref[1] < 0 ? -1 : 1;
  return [sign * nx, sign * ny, 0];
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
function slideLeg(stop: Vec3, p1: Vec3, normal: Vec3 | null, clearance: number, leg: (from: Vec3, toX: number, toY: number) => Leg): Leg | null {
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
        // 壁から −n へ e だけ離してから(離す途中で当たれば、そこまで)、接線 d′ の 1 本を試す。
        const o = e > 0 ? leg(stop, stop[0] - e * normal[0], stop[1] - e * normal[1]).position : stop;
        const l = leg(o, o[0] + tx, o[1] + ty);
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
      const l = leg(stop, stop[0] + (dx * c - dy * sn) * c, stop[1] + (dx * sn + dy * c) * c);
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


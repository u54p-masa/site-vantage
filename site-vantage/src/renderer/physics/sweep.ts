// ドラッグの 1 回の移動の拘束(詳細設計 §65.11)。three も Angular も知らない。座標はすべて I。
// 水平の移動だけを拘束する: 試す位置 q ごとに、p0 の底の高さで当たらなければふだんの落とし直し、当たれば段差の乗り越え(底を段差だけ上げて割合なしで落とし直す)を試し、
// p0 → p1 を刻み、止まったら二分で詰め、壁ずりで x だけ・y だけを試す。
import type { Vec3 } from '../../shared/node-box.ts';
import { type ContactModel, type ContactResult, type Quat, type ShapePort, insideRange, judgeContact } from './contact.ts';
import { type DropSettings, settleZ } from './drop.ts';
import type { HeightMap } from './height-map.ts';
import type { OccupancyIndex } from './occupancy-index.ts';
import { PHYSICS_BISECT_STEPS, PHYSICS_SUBSTEP_M, PHYSICS_SUBSTEPS_MAX } from './physics-constants.ts';

/** 拘束が読む設定(落とすの設定と壁ずり)。 */
export interface SweepSettings extends DropSettings {
  readonly slide: boolean;
}

export interface SweepInput {
  readonly index: OccupancyIndex;
  readonly shape: ShapePort;
  readonly quaternion: Quat;
  readonly map: HeightMap;
  readonly others: readonly ContactModel[];
  readonly settings: SweepSettings;
  readonly floorBelow?: (x: number, y: number, h: number) => number | null;
}

export type SweepKind = 'free' | 'stopped' | 'slid' | 'outside';

export interface SweepResult {
  /** 通れる位置(I)。 */
  readonly position: Vec3;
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

/**
 * 1 回の移動を拘束する(§65.11)。p0 は最後に通れた位置、p1 はギズモが求めた位置。horizontal が偽(自由移動・Z の軸・回転・尺度)なら止めずに p1 の当たりだけを返す。
 */
export function sweepMove(input: SweepInput, p0: Vec3, p1: Vec3, horizontal = true): SweepResult {
  const { index, shape, quaternion, others, settings, map } = input;
  if (!horizontal) {
    const outside = settings.outside === 'free' && !insideRange(index, shape.bounds({ position: p1, quaternion }));
    return outside ? { position: p1, kind: 'outside', contact: null } : { position: p1, kind: 'free', contact: judgeContact(index, shape, { position: p1, quaternion }, others, settings, true) };
  }
  const h = p0[2] + map.lowest + settings.stepHeight;
  const pose = (p: Vec3): { position: Vec3; quaternion: Quat } => ({ position: p, quaternion });
  const hits = (q: Vec3): boolean => judgeContact(index, shape, pose(q), others, settings, false).hit;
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
  const nearAt = (m: Vec3, radius: number): boolean => judgeContact(index, shape, pose(m), [], { clearance: radius, targets: { cloud: true, models: false }, outside: 'free' }, false).hit;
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
  if (first.outside && first.blocked === null) return { position: first.position, kind: 'outside', contact: null };
  if (first.blocked === null) return { position: first.position, kind: 'free', contact: judgeAt(first.position) };
  const stop = first.position;
  const stopContact = judgeAt(first.blocked);
  if (!settings.slide) return { position: stop, kind: 'stopped', contact: stopContact };
  const moved = (l: Leg): number => Math.hypot(l.position[0] - stop[0], l.position[1] - stop[1]);
  const xs = leg(stop, p1[0], stop[1]);
  const ys = leg(stop, stop[0], p1[1]);
  const best = moved(xs) >= moved(ys) ? xs : ys;
  if (best.outside && best.blocked === null) return { position: best.position, kind: 'outside', contact: null };
  if (!(moved(best) > 0)) return { position: stop, kind: 'stopped', contact: stopContact };
  // 滑ったときは、滑った先で止めた相手か、無ければ初めに止めた相手を返す。
  return { position: best.position, kind: 'slid', contact: best.blocked === null ? stopContact : judgeAt(best.blocked) };
}

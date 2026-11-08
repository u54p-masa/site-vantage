// 落とす(詳細設計 §65.10)。three も Angular も知らない。座標はすべて I(索引の原点 o からの相対・サイトの軸)。
// 1. 始点(xy と走査の始まりの高さ H) 2. 足元の格子ごとの支持 3. 落差と接している格子の割合 4. 割合が足りなければ H を下げて探し直す 5. 落下先 6. 置いて確かめる(持ち上げ)。
import type { Vec3 } from '../../shared/node-box.ts';
import { type ContactCollect, type ContactModel, type ContactResult, type ContactSettings, type Quat, type ShapePort, isCounterpart, judgeContact } from './contact.ts';
import { type FootCell, type HeightMap, baseCells, footCells } from './height-map.ts';
import { type OccupancyIndex, columnTop, insideOrientedBox } from './occupancy-index.ts';
import { PHYSICS_BISECT_STEPS, PHYSICS_DROP_ITER_MAX } from './physics-constants.ts';
import type { FaceKind } from './surface-normal.ts';

/** 落とすが読む設定(§65.2.1 の値。v は開いているサイトの値)。 */
export interface DropSettings extends ContactSettings {
  readonly voxel: number;
  readonly stepHeight: number;
  readonly supportRatio: number;
  readonly fallback: 'boxBottom' | 'floorZ';
  readonly stack: boolean;
  readonly direction: 'down' | 'up' | 'face';
}

/** 落とす手がかり(I)。 */
export interface DropStart {
  readonly point: Vec3;
  readonly face: FaceKind;
}

export interface DropInput {
  readonly index: OccupancyIndex;
  readonly shape: ShapePort;
  readonly quaternion: Quat;
  /** 今の位置(I)。 */
  readonly position: Vec3;
  /** 手がかり(無ければ今の位置から落とし直す)。 */
  readonly hint: DropStart | null;
  readonly map: HeightMap;
  readonly others: readonly ContactModel[];
  readonly settings: DropSettings;
  /** floorZ の落下先: xy(I)と H(I)を受け、床が H 以下で最も高い階の床(I)。階が無ければ null。 */
  readonly floorBelow?: (x: number, y: number, h: number) => number | null;
  /** 真なら今の xy を保つ(再配置。§13.19 の基準点の扱いを崩さない)。横向きの面では、壁に最も近い面が手がかりの点からクリアランスだけ離れるまでだけ法線の向きへ動かす。 */
  readonly keepXY?: boolean;
}

/** 落とし直し(§65.10 の 2〜5)が読む分。 */
export type SettleInput = Pick<DropInput, 'index' | 'map' | 'others' | 'settings' | 'floorBelow'>;

export type DropKind = 'support' | 'fallback' | 'outside' | 'unsupported';

export interface DropResult {
  readonly position: Vec3;
  readonly kind: DropKind;
  /** 支持の割合(接している格子 ÷ 足元の下面の格子。support のときだけ。他は null)。 */
  readonly ratio: number | null;
  /** 置いた位置の当たり(接触点つき)。outside・unsupported では null。 */
  readonly contact: ContactResult | null;
}

/** 落とし直しの選び方。requireRatio が偽なら支持に要る割合を見ず(段差の乗り越え。§65.11)、minZ より下へは落とさない。 */
export interface SettleOptions {
  readonly requireRatio?: boolean;
  readonly minZ?: number;
}

export interface Settled {
  readonly z: number;
  readonly kind: 'support' | 'fallback';
  readonly ratio: number | null;
}

/** 始点(§65.10 の 1)。xy は位置の xy、h は H。 */
export function dropStart(input: DropInput): { readonly x: number; readonly y: number; readonly h: number } {
  const { hint, map, position, settings } = input;
  if (hint === null) return { x: position[0], y: position[1], h: position[2] + map.lowest + settings.stepHeight };
  if (input.keepXY === true) {
    const h = dropStart({ ...input, keepXY: false }).h;
    if (hint.face.kind !== 'side') return { x: position[0], y: position[1], h };
    // 計画が決めた xy を保ち、姿勢を当てた形の箱のうち法線の向きで壁に最も近い所が当たった点からクリアランスだけ離れるまでだけ法線の向きへ動かす(すでに離れていれば動かさない)。
    const [dx, dy] = hint.face.dir;
    const e = -input.shape.support({ position, quaternion: input.quaternion }, [-dx, -dy, 0]);
    const gap = position[0] * dx + position[1] * dy + e - (hint.point[0] * dx + hint.point[1] * dy);
    const shift = Math.max(0, settings.clearance - gap);
    return { x: position[0] + dx * shift, y: position[1] + dy * shift, h };
  }
  const [px, py, pz] = hint.point;
  switch (hint.face.kind) {
    case 'up':
      return { x: px, y: py, h: pz + settings.stepHeight };
    case 'down':
      return { x: px, y: py, h: pz - map.height - settings.clearance };
    case 'side': {
      const [dx, dy] = hint.face.dir;
      // 姿勢を当てた形の箱の壁に最も近い所が、当たった点から法線の向きへクリアランスだけ離れる位置(軸に平行な外接箱で測ると、回したモデルは余計に離れる)。
      const d = input.shape.support({ position, quaternion: input.quaternion }, [-dx, -dy, 0]) + settings.clearance;
      return { x: px + dx * d, y: py + dy * d, h: pz };
    }
  }
}

/**
 * 足元の格子の柱の支持(§65.10 の 2)。H より下の最も高い代表点と、積み重ねなら相手のモデルへの真下のレイの、高いほう。
 * 代表点は離散なので、柱は格子の中心を囲む格子 1 つ分の矩形とする。
 */
function supportAt(input: SettleInput, x: number, y: number, h: number): number | null {
  const { index, settings, others, map } = input;
  const half = map.spacing / 2;
  let best: number | null = null;
  if (settings.targets.cloud) best = columnTop(index, x - half, y - half, x + half, y + half, h);
  if (settings.stack && settings.targets.models) {
    for (const o of others) {
      if (!isCounterpart(o)) continue;
      const z = o.shape.raycastDown(o.pose, [x, y, h]);
      if (z !== null && z < h && (best === null || z > best)) best = z;
    }
  }
  return best;
}

/**
 * 落とし直し(§65.10 の 2〜5)。xy と H から位置の z を決める。支持が無い・回数で決まらなければ落下先。
 * 足元の格子の柱は、底の最も低い格子を H に置いたときのその格子の底より下を探す。requireRatio が偽なら支持に要る割合を見ない。
 */
export function settleZ(input: SettleInput, x: number, y: number, hStart: number, options: SettleOptions = {}): Settled {
  const { map, settings, index } = input;
  const requireRatio = options.requireRatio ?? true;
  const floor = (z: number): number => (options.minZ === undefined ? z : Math.max(z, options.minZ));
  const foot = footCells(map);
  const base = baseCells(map, settings.stepHeight);
  let h = hStart;
  if (foot.length > 0 && base.length > 0) {
    for (let iter = 0; iter < PHYSICS_DROP_ITER_MAX; iter++) {
      const gaps: { readonly cell: FootCell; readonly gap: number; readonly support: number }[] = [];
      for (const c of foot) {
        const bottom = h + (c.h - map.lowest);
        const s = supportAt(input, x + c.x, y + c.y, bottom);
        if (s === null) continue;
        gaps.push({ cell: c, gap: bottom - s, support: s });
      }
      if (gaps.length === 0) break;
      const d = Math.min(...gaps.map((g) => g.gap));
      const touching = gaps.filter((g) => g.gap - d <= settings.voxel / 2 && g.cell.h <= map.lowest + settings.stepHeight).length;
      // requireRatio が偽(段差の乗り越え。§65.11)なら、足元の格子のどれか 1 つでも接する最も高い支持を採る。
      const ratio = touching / base.length;
      if (!requireRatio || ratio >= settings.supportRatio) {
        // 底 = 支持 + クリアランス(落差の最も小さい格子で釣り合う)。標本の間に落ちる最も低い角の分(edgeDrop)だけ上げる。
        return { z: floor(h - map.lowest - d + settings.clearance + map.edgeDrop), kind: 'support', ratio };
      }
      // 壁の一列・ノイズ・細いダクトを飛ばす: H を落差だけ下げ、最も高かった支持をちょうど底の高さにする(支持は底の未満を探すので次は外れる)。
      h -= d;
    }
  }
  const boxBottom = -index.box.size[2] / 2;
  let target = boxBottom;
  if (settings.fallback === 'floorZ' && input.floorBelow !== undefined) target = input.floorBelow(x, y, hStart) ?? boxBottom;
  return { z: floor(target - (Number.isNaN(map.lowest) ? 0 : map.lowest)), kind: 'fallback', ratio: null };
}

/** 落とす(§65.10)。 */
export function drop(input: DropInput): DropResult {
  const { settings, index, hint, shape, quaternion, others } = input;
  if (settings.direction !== 'down') return { position: input.position, kind: 'unsupported', ratio: null, contact: null };
  if (hint !== null && !insideOrientedBox(index.box, index.margin, hint.point[0], hint.point[1], hint.point[2])) return { position: input.position, kind: 'outside', ratio: null, contact: null };
  const start = dropStart(input);
  const settled = settleZ(input, start.x, start.y, start.h);
  const at = (z: number): Vec3 => [start.x, start.y, z];
  const judge = (z: number, collect: ContactCollect): ContactResult => judgeContact(index, shape, { position: at(z), quaternion }, others, settings, collect);
  const first = judge(settled.z, true);
  const { kind, ratio } = settled;
  if (!first.hit) return { position: at(settled.z), kind, ratio, contact: first };
  // 6. 当たれば stepHeight までを v の刻みで上へ探し、当たらない最も低い刻みとその 1 つ下の間を二分で詰める。
  // 一度に stepHeight を試すと、上や横に物があるときに少し上げれば解ける当たりを残してしまう。どの刻みでも当たればその位置に置いたまま当たりを返す。
  const top = settled.z + settings.stepHeight;
  let lo = settled.z;
  let clear: number | null = null;
  const step = settings.voxel > 0 ? settings.voxel : settings.stepHeight;
  while (clear === null && lo < top) {
    const next = Math.min(top, lo + step);
    if (judge(next, 'hit').hit) lo = next;
    else clear = next;
  }
  if (clear === null) return { position: at(settled.z), kind, ratio, contact: first };
  let hi = clear;
  for (let i = 0; i < PHYSICS_BISECT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (judge(mid, 'hit').hit) lo = mid;
    else hi = mid;
  }
  return { position: at(hi), kind, ratio, contact: judge(hi, true) };
}

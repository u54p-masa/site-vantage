// 部材の一覧の絞り込み・並び・主な寸法・件数(詳細設計 §18.5.7、機能設計 §17.9.3)。純関数。
// 種類と確認の状態の小札は 3D の重ねの入切にも同じ値を渡し(isShown)、確度の下限は一覧だけに当てる。
// オブジェクト(詳細設計 §20.5.6)は種類 object として同じ一覧に並べ、主な寸法は外接箱の水平の長い辺・短い辺・高さ。
import { BIM_KINDS, BIM_STATES, type BimKind, type BimRecordMember, type BimState, signedArea } from '../../shared/bim-api.ts';
import type { BimObject } from '../../shared/bim-object-api.ts';

/** 一覧の種類(部材の 5 種類とオブジェクト)。 */
export type BimListKind = BimKind | 'object';
export const BIM_LIST_KINDS: readonly BimListKind[] = [...BIM_KINDS, 'object'];
/** オブジェクトの種類の色(機能設計 §19.8.3)。 */
export const BIM_OBJECT_COLOR = '#8d6e63';

/** 確度の段(機能設計 §17.5.9。0.8 以上が高、0.5 以上が中)。 */
export const CONFIDENCE_LEVELS = { high: 0.8, medium: 0.5 } as const;
export type ConfidenceLevel = 'high' | 'medium' | 'low';
export const confidenceLevel = (c: number): ConfidenceLevel => (c >= CONFIDENCE_LEVELS.high ? 'high' : c >= CONFIDENCE_LEVELS.medium ? 'medium' : 'low');

/** 確度の下限(すべて・中以上・高のみ)。 */
export type ConfidenceFloor = 'all' | 'medium' | 'high';

export interface BimFilter {
  readonly kinds: ReadonlySet<BimListKind>;
  readonly states: ReadonlySet<BimState>;
  readonly confidence: ConfidenceFloor;
}

/** 既定は却下を除くすべて。 */
export const DEFAULT_BIM_FILTER: BimFilter = { kinds: new Set(BIM_LIST_KINDS), states: new Set(BIM_STATES.filter((s) => s !== 'rejected')), confidence: 'all' };

export type BimSort = 'confidenceAsc' | 'confidenceDesc' | 'kind';

/** 3D の重ねに出すか(種類と確認の状態の小札だけで決める)。 */
export const isShown = (m: { readonly kind: BimListKind; readonly state: BimState }, filter: Pick<BimFilter, 'kinds' | 'states'>): boolean => filter.kinds.has(m.kind) && filter.states.has(m.state);

const floorOf = (f: ConfidenceFloor): number => (f === 'high' ? CONFIDENCE_LEVELS.high : f === 'medium' ? CONFIDENCE_LEVELS.medium : -Infinity);
const kindOrder = (k: BimListKind): number => BIM_LIST_KINDS.indexOf(k);

/** 絞り込みと並び。total は全件の数(N 件中 M 件の N)、shown は絞った数(M)。部材だけを渡せば部材だけを返す。 */
export function visibleMembers<T extends BimRecordMember>(members: readonly T[], filter: BimFilter, sort: BimSort): { readonly members: T[]; readonly total: number; readonly shown: number } {
  const min = floorOf(filter.confidence);
  const list = members.filter((m) => isShown(m, filter) && m.evidence.confidence >= min);
  const byKind = (a: T, b: T): number => kindOrder(a.kind) - kindOrder(b.kind) || a.seq - b.seq;
  list.sort((a, b) => {
    if (sort === 'kind') return byKind(a, b);
    const d = a.evidence.confidence - b.evidence.confidence;
    return (sort === 'confidenceAsc' ? d : -d) || byKind(a, b);
  });
  return { members: list, total: members.length, shown: list.length };
}

export type SummaryUnit = 'm' | 'mm' | 'm2';

/** 主な寸法の値(表示の単位の値と単位)。壁は長さ × 厚み、床・天井は面積、柱は断面、配管は外径 × 長さ。 */
export interface BimSummary {
  readonly values: readonly { readonly value: number; readonly unit: SummaryUnit }[];
}

export function summaryOf(member: BimRecordMember): BimSummary {
  switch (member.kind) {
    case 'object': {
      // 外接箱の水平の長い辺・短い辺・高さ。
      const [a, b, h] = (member as BimObject).box.size;
      return { values: [{ value: Math.max(a, b), unit: 'm' }, { value: Math.min(a, b), unit: 'm' }, { value: h, unit: 'm' }] };
    }
    case 'wall': {
      const p = member.params;
      return { values: [{ value: Math.hypot(p.end[0] - p.start[0], p.end[1] - p.start[1]), unit: 'm' }, { value: p.thickness * 1000, unit: 'mm' }] };
    }
    case 'floor':
    case 'ceiling':
      return { values: [{ value: Math.abs(signedArea(member.params.outline)), unit: 'm2' }] };
    case 'column': {
      const s = member.params.section;
      return s.shape === 'circle' ? { values: [{ value: s.diameter * 1000, unit: 'mm' }] } : { values: [{ value: s.width * 1000, unit: 'mm' }, { value: s.depth * 1000, unit: 'mm' }] };
    }
    case 'pipe': {
      const a = member.params.axis;
      let length = 0;
      for (let i = 0; i + 1 < a.length; i++) length += Math.hypot(a[i + 1]![0] - a[i]![0], a[i + 1]![1] - a[i]![1], a[i + 1]![2] - a[i]![2]);
      return { values: [{ value: Math.max(...member.params.diameters) * 1000, unit: 'mm' }, { value: length, unit: 'm' }] };
    }
  }
}

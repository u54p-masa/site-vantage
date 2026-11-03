// 部材の当てはめの renderer の試験の部材の組み立て(§18.2.1 の形を直接組む)。
import type { BimMember, BimParamsOf, BimKind, BimState, WallOpening } from '../../../src/shared/bim-api.ts';

let n = 0;
/** 小文字の UUID(試験の中で重ならない)。 */
export const uuid = (): string => `00000000-0000-4000-8000-${(n++).toString(16).padStart(12, '0')}`;

export function member<K extends BimKind>(kind: K, params: BimParamsOf[K], extra: { state?: BimState; confidence?: number; seq?: number; defaultThickness?: boolean; fitted?: BimParamsOf[K] } = {}): BimMember {
  return {
    id: uuid(),
    kind,
    seq: extra.seq ?? 1,
    params,
    state: extra.state ?? 'candidate',
    fitted: extra.fitted ?? params,
    defaultThickness: extra.defaultThickness ?? false,
    evidence: { confidence: extra.confidence ?? 0.9, points: 100, rmsMm: 2, p95Mm: 4, coverage: 0.8, labelRatio: null, hullOutline: false, panoramas: [] },
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: uuid(),
    changedAt: '2026-11-04T00:00:00Z',
    changedBy: 'fit',
  } as BimMember;
}

export const opening = (kind: WallOpening['kind'], u: number, v: number, width: number, height: number): WallOpening => ({ id: uuid(), kind, u, v, width, height });

export const wall = (openings: WallOpening[] = [], extra: { state?: BimState; confidence?: number; seq?: number; defaultThickness?: boolean } = {}): BimMember =>
  member('wall', { start: [0, 0], end: [8, 0], thickness: 0.15, bottom: 0, top: 2.8, openings }, extra);

/** L 字(面積 7)。 */
export const L_SHAPE: [number, number][] = [[0, 0], [4, 0], [4, 1], [1, 1], [1, 4], [0, 4]];

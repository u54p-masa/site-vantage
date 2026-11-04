// 部材の記録の試験の見本(§18.2.1・§18.2.3 の形を直接組む)。bim-merge・bim-repository の試験が使う。
import { randomUUID } from 'node:crypto';
import type {
  BimEvidence,
  BimFittedMember,
  BimKind,
  BimMember,
  BimParamsOf,
  BimFitRunRecord,
  BimRecord,
  BimRecordMember,
  BimState,
  ColumnParams,
  PipeParams,
  SlabParams,
  WallParams,
} from '../../../src/shared/bim-api.ts';
import type { BimObject } from '../../../src/shared/bim-object-api.ts';
import type { CropBox } from '../../../src/shared/crop.ts';

export const NOW = '2026-11-04T01:02:03.000Z';
export const BEFORE = '2026-11-01T00:00:00.000Z';
export const RUN_ID = '0b0f4a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';

export const evidence = (): BimEvidence => ({ confidence: 0.9, points: 1000, rmsMm: 2, p95Mm: 4, coverage: 0.8, labelRatio: null, hullOutline: false, panoramas: [] });

export const wallAt = (x: number, y: number, len = 4): WallParams => ({ start: [x, y], end: [x + len, y], thickness: 0.15, bottom: 0, top: 2.8, openings: [] });
export const slabAt = (x: number, y: number, height = 0, size = 4): SlabParams => ({
  outline: [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ],
  height,
  thickness: 0.2,
});
export const columnAt = (x: number, y: number): ColumnParams => ({ position: [x, y], section: { shape: 'circle', diameter: 0.4 }, bottom: 0, top: 2.8 });
export const pipeAt = (x: number, y: number, z = 2.5): PipeParams => ({
  axis: [
    [x, y, z],
    [x + 4, y, z],
  ],
  diameters: [0.1],
});

export function member<K extends BimKind>(kind: K, params: BimParamsOf[K], over: Partial<{ id: string; seq: number; state: BimState; changedAt: string; external: BimMember['external'] }> = {}): BimMember {
  return {
    id: over.id ?? randomUUID(),
    kind,
    seq: over.seq ?? 1,
    params,
    state: over.state ?? 'candidate',
    fitted: JSON.parse(JSON.stringify(params)) as BimParamsOf[K],
    defaultThickness: false,
    evidence: evidence(),
    external: over.external ?? { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: RUN_ID,
    changedAt: over.changedAt ?? BEFORE,
    changedBy: 'fit',
  } as BimMember;
}

export const fittedOf = <K extends BimKind>(kind: K, params: BimParamsOf[K]): BimFittedMember => ({ kind, params, defaultThickness: false, evidence: evidence() }) as BimFittedMember;

/** オブジェクト(§20.2.1 の形。parseBimRecord を通る値)。ファイルの参照は名前の規則に合う仮の値。 */
export function objectMember(over: Partial<BimObject> = {}): BimObject {
  const id = over.id ?? randomUUID();
  const ref = (ext: 'glb' | 'svm') => ({ file: `${id}-${'a'.repeat(16)}.${ext}`, size: 100, sha256: 'a'.repeat(64) });
  return {
    id,
    kind: 'object',
    seq: 1,
    state: 'candidate',
    name: null,
    nameCandidate: null,
    box: { center: [1, 1, 1], size: [1, 1, 1], yaw: 0 },
    mesh: ref('glb'),
    marks: ref('svm'),
    touching: [],
    points: 1000,
    meshing: { depth: 8, voxel: 0.02, simplified: false },
    evidence: { confidence: 0.5, repPoints: 500, labelRatio: null, filledRatio: 0, filled: [], membrane: null },
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: RUN_ID,
    changedAt: BEFORE,
    changedBy: 'objectify',
    ...over,
  };
}

export function record(members: readonly BimRecordMember[] = [], over: Partial<BimRecord> = {}): BimRecord {
  return { format: 'sv-bim', version: 1, members, nextSeq: { wall: 1, floor: 1, ceiling: 1, column: 1, pipe: 1, object: 1 }, runs: [], ...over };
}

/** 範囲の箱 [0,10]×[0,10]×[−1,4](中心 (5,5,1.5))。 */
export const RANGE: CropBox = { center: [5, 5, 1.5], size: [10, 10, 5], yaw: 0 };

export function run(over: Partial<BimFitRunRecord> = {}): Omit<BimFitRunRecord, 'counts'> {
  const { counts: _counts, ...rest } = {
    kind: 'fit' as const,
    runId: randomUUID(),
    at: NOW,
    range: { kind: 'crop' as const, box: RANGE },
    labels: [],
    datasets: [],
    conditions: { seed: 0 },
    inference: { version: '1.0.0', libs: [] },
    stats: { members: 0 },
    counts: { added: 0, replaced: 0, skipped: 0 },
    ...over,
  };
  return rest;
}

export const runRecord = (over: Partial<BimFitRunRecord> = {}): BimFitRunRecord => ({ ...run(over), counts: { added: 0, replaced: 0, skipped: 0 } });

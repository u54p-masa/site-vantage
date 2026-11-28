// renderer の試験で使うオブジェクト(詳細設計 §20.2.1 の形を試験の中で直接組む)。ファイルの参照の sha256 は形だけ合わせた値。
import type { BimState, Vec3Tuple } from '../../../src/shared/bim-api.ts';
import type { BimObject } from '../../../src/shared/bim-object-api.ts';

export const RUN = '20000000-0000-4000-8000-000000000001';
export const T0 = '2026-11-01T00:00:00.000Z';
export const objId = (n: number): string => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hex16 = (n: number, salt: number): string => (n * 31 + salt).toString(16).padStart(16, '0');

export function objectOf(n: number, over: Partial<{ state: BimState; center: Vec3Tuple; size: Vec3Tuple; yaw: number; name: string | null; changedAt: string }> = {}): BimObject {
  const id = objId(n);
  return {
    id,
    kind: 'object',
    seq: n,
    state: over.state ?? 'candidate',
    name: over.name ?? null,
    nameCandidate: null,
    box: { center: over.center ?? [0, 0, 0.5], size: over.size ?? [1, 1, 1], yaw: over.yaw ?? 0 },
    mesh: { file: `${id}-${hex16(n, 1)}.glb`, size: 100, sha256: '0'.repeat(64) },
    marks: { file: `${id}-${hex16(n, 2)}.svm`, size: 20, sha256: '0'.repeat(64) },
    touching: [],
    points: 1000,
    meshing: { depth: 8, voxel: 0.02, simplified: false },
    evidence: { confidence: 0.7, repPoints: 500, labelRatio: null, filledRatio: 0.1, filled: [], membrane: null },
    external: { plateRecordId: null, equipmentKey: null, poiId: null },
    runId: RUN,
    changedAt: over.changedAt ?? T0,
    changedBy: 'objectify',
  };
}

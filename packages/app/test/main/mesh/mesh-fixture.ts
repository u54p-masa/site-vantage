// メッシュ化の保存の試験の共通(面 12・頂点 8 の閉じた箱 M と、記録の元)。
import type { MeshPointedRecord, MeshRecord } from '../../../src/shared/mesh-api.ts';
import type { MeshArrays } from '../../../src/main/mesh/mesh-arrays.ts';
import type { MeshRecordBase } from '../../../src/main/mesh/mesh-repository.ts';

/** 辺 (4, 3, 3) の箱の L の 8 頂点(±2, ±1.5, ±1.5)。頂点 0 は (1, 2, −1.5) にずらしてある(GLB の軸の試験)。 */
export function cubeMesh(marks?: readonly number[]): MeshArrays {
  const v: number[] = [];
  for (const z of [-1.5, 1.5]) for (const y of [-1.5, 1.5]) for (const x of [-2, 2]) v.push(x, y, z);
  v[0] = 1;
  v[1] = 2;
  v[2] = -1.5;
  // 6 面 × 2 の三角形。
  const quads = [
    [0, 1, 3, 2],
    [4, 6, 7, 5],
    [0, 4, 5, 1],
    [2, 3, 7, 6],
    [0, 2, 6, 4],
    [1, 5, 7, 3],
  ];
  const f: number[] = [];
  for (const [a, b, c, d] of quads) f.push(a!, b!, c!, a!, c!, d!);
  const colors = new Uint8Array(24);
  for (let i = 0; i < 8; i++) colors.set([i * 10, i * 20, 255 - i * 30], 3 * i);
  return {
    vertices: new Float32Array(v),
    colors,
    faces: new Uint32Array(f),
    marks: new Uint8Array(marks ?? [1, 0, 2, 4, 8, 0, 0, 0, 0, 0, 0, 15]),
    distances: new Float32Array(Array.from({ length: 12 }, (_, i) => 0.01 * (i + 1))),
  };
}

export const BOX = { center: [1000.25, 2000.5, 50] as const, size: [4, 3, 3] as const, yaw: 0.3 };

export const pointedRecord = (id: string, face = 0): MeshPointedRecord => ({ id, imageId: 3, face, box: [10, 20, 300, 400], text: '扉が無い' });

const ZERO = { membrane: {}, holes: {}, pointing: {} };

/** 記録の元(保存で name・savedAt・files を足す)。 */
export function recordBase(pointed: readonly MeshPointedRecord[] = []): MeshRecordBase {
  return {
    box: { center: [...BOX.center], size: [...BOX.size], yaw: BOX.yaw },
    conditions: { voxelSize: 0.02, depth: 'auto', densityPercent: 1, distanceThreshold: 0.05, holeFill: true, opacity: 0.5, depthUsed: 10, depthAuto: true },
    datasets: [{ id: 5, name: 'DS', version: null }],
    panoramas: [{ imageId: 3, datasetId: 5, position: [1000, 2000, 51.5], uses: { membrane: { state: 'used' }, holes: { state: 'skipped', reason: 'noGpu' }, pointing: { state: 'notPlanned' }, depthSource: 'cloud' } }],
    stats: {
      points: { range: 5000, box: 4000, representatives: 3000, filled: 0 },
      faces: { initial: 20, density: 2, membrane: 6, manual: 0, filled: 0, current: 12 },
      marks: { far: 2, filled: 2, suspect: 2, pointed: 2 },
      membrane: { rounds: 2, visibleRatio: 0.8, undecidedRatio: 0.1 },
      skippedStages: [{ stage: 'holes', reason: 'noGpu' }],
      mask: { applied: false, reason: 'noSam' },
      skippedPanoramas: ZERO,
      depth: { value: 10, auto: true },
      durationMs: 1234,
    },
    pointed: [...pointed],
    ranAt: '2026-11-03T10:00:00.000Z',
    inference: { variant: 'cpu', form: 'native', version: '1.0.0', models: [], libs: [{ name: 'open3d', version: '0.19.0' }] },
  };
}

/** 保存した記録の形(試験で直接置く)。 */
export function savedRecord(name: string, savedAt: string, over: Partial<MeshRecord> = {}): MeshRecord {
  return {
    format: 'sv-mesh',
    version: 1,
    name,
    ...recordBase(),
    savedAt,
    files: { mesh: 'mesh.glb', marks: 'marks.bin', faces: 12, vertices: 8 },
    ...over,
  };
}

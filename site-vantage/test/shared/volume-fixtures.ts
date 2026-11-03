// 体積の記録の例(詳細設計 §11.9 の全項目を埋めたもの)。保存の検証・記録の置き場・IPC の試験が使う。
import type { VolumeCeiling, VolumeRecordInput, VolumeSaveRequest } from '../../src/shared/bridge-api.ts';

export function volumeRecordInput(over: Partial<VolumeRecordInput> = {}, ceiling: VolumeCeiling = null): VolumeRecordInput {
  return {
    name: '北側の山 10月末',
    computedAt: '2026-11-03T05:20:00.000Z',
    vertices: [
      { x: 1000.5, y: 2000.25, z: 10.1 },
      { x: 1010.5, y: 2000.25, z: 10.2 },
      { x: 1010.5, y: 2010.25, z: 10.3 },
    ],
    conditions: { base: 'surface', height: null, cellSize: 0.1, ceiling },
    datasets: [{ id: 3, name: 'ヤード 2026-10' }],
    result: { fill: 1284.5, cut: 3.12, area: 50, maxHeight: 4.82, points: 18402331, excluded: 41207, filledRatio: 0.024, plane: { a: 0.01, b: 0.02, c: -0.5 } },
    grid: { origin: [1005.5, 2005.2, 10], x0: -5.1, y0: -5, cellSize: 0.1, cols: 3, rows: 2 },
    ...over,
  };
}

export function validVolumeSave(over: Partial<VolumeSaveRequest> = {}): VolumeSaveRequest {
  const record = over.record ?? volumeRecordInput();
  const cells = record.grid.cols * record.grid.rows;
  return { record, top: new Float32Array(cells), filled: new Uint8Array(cells), overwrite: false, ...over };
}

// 体積の定数(詳細設計 §11.11)。
import { describe, expect, it } from 'vitest';
import { MAX_OVERLAY_CELLS, ORIGIN_Z_STEP_M, ROW_CHUNK_POINTS } from '../../../src/renderer/volume/volume-constants.ts';

describe('UT-944 体積の定数の値', () => {
  it('行ごとの塊・重ね表示の格子の上限・原点の z の丸め', () => {
    expect(ROW_CHUNK_POINTS).toBe(65_536);
    expect(MAX_OVERLAY_CELLS).toBe(1_000_000);
    expect(ORIGIN_Z_STEP_M).toBe(1);
  });
});

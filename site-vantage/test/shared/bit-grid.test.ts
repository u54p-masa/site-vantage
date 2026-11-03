// 1 ビットの格子(詳細設計 §15.1.2・§15.6.5。単体試験仕様 test-unit/ai-label-pano.yml の UT-1736)。
import { describe, expect, it } from 'vitest';
import { addRun, bitBounds, bitGridBytes, countBits, createBitGrid, getBit, packBits, rowRuns, setBit, wrapBitGrid } from '../../src/shared/bit-grid.ts';

describe('UT-1736 1 ビットの格子と行の区間の行き来', () => {
  it('UT-1736 4,096 × 2,048 の格子の画素と区間', () => {
    const g = createBitGrid(4096, 2048);
    expect(g.bits.byteLength).toBe(1_048_576);
    setBit(g, 0, 0);
    setBit(g, 7, 0);
    setBit(g, 8, 0);
    setBit(g, 4095, 2047);
    addRun(g, 5, 10, 20);
    addRun(g, 5, 4090, 4096);
    expect(g.bits[0]).toBe(0x81);
    expect(g.bits[1]).toBe(0x80);
    expect(g.bits[g.bits.byteLength - 1]).toBe(0x01);
    expect(rowRuns(g, 5)).toEqual([10, 20, 4090, 4096]);
    expect(countBits(g)).toBe(4 + 16);
    expect(getBit(g, 7, 0)).toBe(true);
    expect(getBit(g, 6, 0)).toBe(false);
  });

  it('UT-1736 補 長い区間・負と幅を超える端・空の行・外接矩形・詰め直し', () => {
    const g = createBitGrid(40, 3);
    addRun(g, 1, -5, 100);
    expect(rowRuns(g, 1)).toEqual([0, 40]);
    expect(rowRuns(g, 0)).toEqual([]);
    addRun(g, 2, 3, 29);
    expect(rowRuns(g, 2)).toEqual([3, 29]);
    expect(bitBounds(g)).toEqual([0, 1, 39, 2]);
    expect(bitBounds(createBitGrid(8, 8))).toBeNull();
    const px = new Uint8Array(40 * 3);
    px[41] = 1;
    px[119] = 1;
    const packed = packBits(40, 3, px);
    expect([getBit(packed, 1, 1), getBit(packed, 39, 2), countBits(packed)]).toEqual([true, true, 2]);
    expect(bitGridBytes(1008, 1008)).toBe(127_008);
    expect(wrapBitGrid(1008, 1008, new Uint8Array(127_008))).not.toBeNull();
    expect(wrapBitGrid(1008, 1008, new Uint8Array(127_007))).toBeNull();
  });
});

// label-colors.ts(詳細設計 §15.10.3)。
import { describe, expect, it } from 'vitest';
import { LABEL_COLORS, LABEL_COLOR_COUNT, labelColorHex, labelColorRgb, pickLabelColor } from '../../../src/renderer/ai/label-colors.ts';

describe('UT-1790 色は 12 色の並びの使っていない先頭から、全部使っていれば作った数の剰余', () => {
  it('12 色で重ならない', () => {
    expect(LABEL_COLOR_COUNT).toBe(12);
    expect(new Set(LABEL_COLORS).size).toBe(12);
    for (const c of LABEL_COLORS) expect(c).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('a 使っている色が無ければ 0', () => {
    expect(pickLabelColor([], 0)).toBe(0);
  });

  it('b 0・1・3 を使っていれば 2', () => {
    expect(pickLabelColor([0, 1, 3], 3)).toBe(2);
  });

  it('c 0〜11 を全部使っていて作った数 13 なら 13 mod 12 = 1', () => {
    expect(pickLabelColor(Array.from({ length: 12 }, (_, i) => i), 13)).toBe(1);
  });
});

describe('UT-W967 label-colors の分岐', () => {
  it('色の番号の範囲の外は剰余で丸め、RGB は 0〜255', () => {
    expect(labelColorHex(12)).toBe(LABEL_COLORS[0]);
    expect(labelColorHex(-1)).toBe(LABEL_COLORS[11]);
    expect(labelColorRgb(0)).toEqual([0xe5, 0x39, 0x35]);
  });

  it('全部使っていて作った数が負でも 0〜11', () => {
    expect(pickLabelColor(Array.from({ length: 12 }, (_, i) => i), -1)).toBe(11);
  });
});

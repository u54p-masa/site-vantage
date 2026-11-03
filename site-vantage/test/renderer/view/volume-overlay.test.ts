// 重ね表示の配列と色の純関数(詳細設計 §11.8)。
import { describe, expect, it } from 'vitest';
import { FILLED_ALPHA, OVERLAY_ALPHA, OVERLAY_COLORS, aggregateGrid, heightColor, legend, overlayFactor, overlayQuads, polygonPositions, type OverlayGrid } from '../../../src/renderer/view/volume-overlay.ts';

const between = (c: readonly number[], a: readonly number[], b: readonly number[]): boolean => c.every((v, i) => v >= Math.min(a[i]!, b[i]!) - 1e-12 && v <= Math.max(a[i]!, b[i]!) + 1e-12) && c.some((v, i) => v !== a[i] && v !== b[i]);

describe('UT-989 重ね表示の色は盛りが黄→赤、掘りが水色→青、0 が白で、補った格子は薄く、凡例の両端も同じ関数', () => {
  it('色の端・間・白・薄さ・凡例', () => {
    const { white, yellow, red, lightBlue, blue } = OVERLAY_COLORS;
    expect(heightColor(2, 2, 1.5)).toEqual(red);
    expect(heightColor(-1.5, 2, 1.5)).toEqual(blue);
    expect(heightColor(0, 2, 1.5)).toEqual(white);
    // 0 付近(大きいほうの最大の 1% 以内)は白。
    expect(heightColor(0.02, 2, 1.5)).toEqual(white);
    expect(heightColor(0.021, 2, 1.5)).not.toEqual(white);
    expect(between(heightColor(1, 2, 1.5), yellow, red)).toBe(true);
    expect(between(heightColor(-0.5, 2, 1.5), lightBlue, blue)).toBe(true);
    const grid: OverlayGrid = { x0: 0, y0: 0, cellSize: 1, cols: 2, rows: 1, top: Float32Array.of(2, 2), filled: Uint8Array.of(0, 1) };
    const q = overlayQuads(grid, { a: 0, b: 0, c: 0 }, 2, 1.5);
    expect([...q.colors.subarray(0, 3)]).toEqual([...red].map(Math.fround));
    expect([...q.colors.subarray(16, 19)]).toEqual([...red].map(Math.fround));
    expect(q.colors[3]).toBeCloseTo(OVERLAY_ALPHA, 6);
    expect(q.colors[19]).toBeCloseTo(FILLED_ALPHA, 6);
    expect(FILLED_ALPHA).toBeLessThan(OVERLAY_ALPHA);
    const l = legend(2, 1.5);
    expect([l.top, l.bottom]).toEqual([2, -1.5]);
    expect([l.topColor, l.zeroColor, l.bottomColor]).toEqual([red, white, blue]);
  });
});

describe('UT-990 重ね表示の格子が 100 万を超えると k × k をまとめ、上面は重みの加重平均', () => {
  it('k とまとめ方', () => {
    expect(overlayFactor(1_000_000)).toBe(1);
    expect(overlayFactor(1_000_001)).toBe(2);
    expect(overlayFactor(4_000_001)).toBe(3);
    const top = Float32Array.of(1, 2, 4, Number.NaN);
    const filled = Uint8Array.of(0, 0, 1, 0);
    const g: OverlayGrid = { x0: 0, y0: 0, cellSize: 0.1, cols: 2, rows: 2, top, filled };
    const weights = [1, 1, 0.5, 0];
    const a = aggregateGrid(g, 2, (i) => weights[i]!);
    expect(a.cols).toBe(1);
    expect(a.cellSize).toBeCloseTo(0.2, 12);
    expect(a.top[0]).toBeCloseTo(2, 6);
    expect(a.filled[0]).toBe(1);
    expect([...top].map((v) => (Number.isNaN(v) ? 'NaN' : v))).toEqual([1, 2, 4, 'NaN']);
    expect([...filled]).toEqual([0, 0, 1, 0]);
    expect(aggregateGrid(g, 1, () => 1)).toBe(g);
  });
});

describe('UT-991 ポリゴンの重ねは平面図で z に依らず、3D で確定か仮の高さに置き、O からの相対で持つ', () => {
  it('平面図と 3D', () => {
    const O = [1_000_000, 2_000_000, 50] as const;
    const v = [[1_000_001.5, 2_000_002.25], [1_000_010.125, 2_000_000.5], [999_995.75, 1_999_990]] as const;
    const confirmed = [51.25, null, null];
    const provisional = [51.0, 52.5, null];
    const plan = polygonPositions(v, O, true, confirmed, provisional, 7);
    expect([plan.positions[2], plan.positions[5], plan.positions[8]]).toEqual([7, 7, 7]);
    const d3 = polygonPositions(v, O, false, confirmed, provisional, 7);
    expect([d3.positions[2], d3.positions[5]]).toEqual([1.25, 2.5]);
    expect([...d3.undetermined]).toEqual([0, 0, 1]);
    expect([...d3.positions.filter((_, i) => i % 3 !== 2)]).toEqual([1.5, 2.25, 10.125, 0.5, -4.25, -10].map(Math.fround));
  });
});

describe('UT-W525 重ね表示の色の端の分岐', () => {
  it('a〜d', () => {
    for (const [f, c] of [[0, 0], [2, 0], [0, 1.5]] as const) {
      for (const h of [-1, 0, 1]) expect(heightColor(h, f, c).some(Number.isNaN)).toBe(false);
      const l = legend(f, c);
      if (f === 0) expect(l.top).toBe(0);
      if (c === 0) expect(l.bottom).toBe(-0);
    }
    const g: OverlayGrid = { x0: 0, y0: 0, cellSize: 1, cols: 2, rows: 1, top: Float32Array.of(1, Number.NaN), filled: new Uint8Array(2) };
    const q = overlayQuads(g, { a: 0, b: 0, c: 0 }, 1, 0);
    expect(q.quads).toBe(1);
    expect(q.positions).toHaveLength(12);
  });
});

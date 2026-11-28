// ceiling.ts(詳細設計 §12.5)。階の純関数(階の高さ・選択欄・見せる範囲)。天井の高さの関数は 2026-11-07 に廃止した(詳細設計 §10.15)。
import { describe, expect, it } from 'vitest';
import type { FloorView } from '../../../src/shared/bridge-api.ts';
import { floorCeiling, floorOptions, showBox } from '../../../src/renderer/view/ceiling.ts';

const F = (name: string, floor: number, top: number | null = null, building: string | null = null): FloorView => ({ name, building, floor, top, id: null, region: null });
const closeBox = (b: { min: readonly number[]; max: readonly number[] }, min: number[], max: number[]): void => {
  b.min.forEach((v, i) => expect(v).toBeCloseTo(min[i]!, 3));
  b.max.forEach((v, i) => expect(v).toBeCloseTo(max[i]!, 3));
};

describe('UT-1016 階の高さは床 + 2.5 m で、上端がそれより低ければ上端', () => {
  it.each([
    [null, 12.5],
    [11.5, 11.5],
    [12.5, 12.5],
    [13, 12.5],
  ])('top %s', (top, expected) => {
    expect(floorCeiling(F('x', 10, top))).toBe(expected);
  });
});

describe('UT-1019 階の選択欄は建物の順・床の高い順で、建物が 1 つなら建物名を付けない', () => {
  it('a. 2 つの建物 b. 1 つの建物', () => {
    const a = floorOptions([F('1F', 0, null, 'A'), F('2F', 3, null, 'A'), F('3F', 6, null, 'A'), F('GF', 0, null, 'B'), F('1F', 4, null, 'B')]);
    expect(a.map((o) => o.label)).toEqual(['A / 3F', 'A / 2F', 'A / 1F', 'B / 1F', 'B / GF']);
    for (const o of a) expect(o.ceiling).toBe(floorCeiling(o.floor));
    const b = floorOptions([F('1F', 0, null, 'A'), F('2F', 3, null, 'A')]);
    expect(b.map((o) => o.label)).toEqual(['2F', '1F']);
  });
});

describe('UT-1021 見せる範囲はサイトの箱とクロップの箱を囲む箱の共通部分', () => {
  const site = { min: [0, 0, 0], max: [20, 10, 10] } as const;
  it('d〜g', () => {
    expect(showBox(site, null)).toEqual(site);
    closeBox(showBox(site, { center: [5, 5, 9], size: [4, 4, 4], yaw: 0 }), [3, 3, 7], [7, 7, 10]);
    closeBox(showBox(site, { center: [10, 5, 5], size: [2, 2, 2], yaw: Math.PI / 4 }), [8.586, 3.586, 4], [11.414, 6.414, 6]);
    expect(showBox(site, { center: [50, 50, 50], size: [4, 4, 4], yaw: 0 })).toBe(site);
  });
});

describe('UT-W601 ceiling.ts の全分岐', () => {
  it('どの戻りも有限の数か null', () => {
    const results: (number | null)[] = [];
    results.push(floorCeiling(F('a', 0)), floorCeiling(F('a', 0, 1)), floorCeiling(F('a', 0, 9)), floorCeiling(F('a', 0, -1)));
    const site = { min: [0, 0, 0], max: [10, 10, 10] } as const;
    for (const crop of [null, { center: [5, 5, 5] as const, size: [2, 2, 2] as const, yaw: 0 }, { center: [50, 5, 5] as const, size: [2, 2, 2] as const, yaw: 0 }]) results.push(...showBox(site, crop).max);
    expect(floorOptions(null)).toEqual([]);
    expect(floorOptions([F('a', 0, null, 'A')]).map((o) => o.label)).toEqual(['a']);
    expect(floorOptions([F('a', 0, null, 'A'), F('b', 0, null, 'B'), F('c', 1)]).map((o) => o.label)).toEqual(['A / a', 'B / b', 'c']);
    for (const r of results) expect(r === null || Number.isFinite(r)).toBe(true);
  });
});

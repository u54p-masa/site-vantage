// ceiling.ts(詳細設計 §12.5〜§12.7)。天井の高さの純関数。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12, FloorView } from '../../../src/shared/bridge-api.ts';
import { ceilingToSlider, defaultCeiling, floorCeiling, floorOptions, matchFloor, nodeCeilingPlane, nodeLowestZ, showBox, sliderSteps, sliderToCeiling } from '../../../src/renderer/view/ceiling.ts';

const F = (name: string, floor: number, top: number | null = null, building: string | null = null): FloorView => ({ name, building, floor, top, id: null, region: null });
const closeBox = (b: { min: readonly number[]; max: readonly number[] }, min: number[], max: number[]): void => {
  b.min.forEach((v, i) => expect(v).toBeCloseTo(min[i]!, 3));
  b.max.forEach((v, i) => expect(v).toBeCloseTo(max[i]!, 3));
};
const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const row3 = (r31: number, r32: number, r33: number, tz: number): AffineMatrix12 => [1, 0, 0, 0, 0, 1, 0, 0, r31, r32, r33, tz];
const apply = (p: readonly number[], l: readonly number[]): number => p[0]! * l[0]! + p[1]! * l[1]! + p[2]! * l[2]! + p[3]!;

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

describe('UT-1017 既定の高さは床の最も高い階の高さで、階が無ければ切らない', () => {
  it('a〜d', () => {
    expect(defaultCeiling([F('1F', 0, null, 'A'), F('2F', 3.5, 6, 'A'), F('3F', 7, null, 'B'), F('2F', 5, null, 'B')])).toBe(9.5);
    expect(defaultCeiling([F('1F', 0), F('top', 7, 8.5)])).toBe(8.5);
    expect(defaultCeiling([])).toBeNull();
    expect(defaultCeiling(null)).toBeNull();
  });
});

describe('UT-1018 今の高さに合う階は 1 cm 未満の差で選び、無ければ任意の高さ', () => {
  const f1 = F('1F', 0);
  const f2 = F('2F', 3, 5);
  it.each([
    [2.5, '1F'],
    [2.509, '1F'],
    [2.511, null],
    [4.991, '2F'],
    [5, '2F'],
    [7, null],
  ])('高さ %s', (h, name) => {
    expect(matchFloor(h, [f1, f2])?.name ?? null).toBe(name);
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

describe('UT-1020 スライダーはサイトの箱の z を 0.1 m 刻みで覆い、右の端が切らない', () => {
  const box = { min: [0, 0, 0], max: [10, 10, 20] } as const;
  it('a. 段 → 高さ b. 高さ → 段', () => {
    const n = sliderSteps(box);
    expect(n).toBe(200);
    expect(sliderToCeiling(0, box)).toBe(0);
    expect(sliderToCeiling(123, box)).toBe(12.3);
    expect(sliderToCeiling(n, box)).toBeNull();
    expect(ceilingToSlider(null, box)).toBe(n);
    expect(ceilingToSlider(-5, box)).toBe(0);
    expect(ceilingToSlider(25, box)).toBe(n);
    expect(ceilingToSlider(12.3, box)).toBe(123);
    expect(sliderToCeiling(ceilingToSlider(12.3, box), box)).toBe(12.3);
  });
});

describe('UT-1021 見せる範囲はサイトの箱の上面を天井まで下げ、クロップの箱を囲む箱と重ねる', () => {
  const site = { min: [0, 0, 0], max: [20, 10, 10] } as const;
  it('a〜g', () => {
    closeBox(showBox(site, 6, null), [0, 0, 0], [20, 10, 6]);
    closeBox(showBox(site, -3, null), [0, 0, 0], [20, 10, 0]);
    expect(showBox(site, 15, null)).toEqual(site);
    expect(showBox(site, null, null)).toEqual(site);
    closeBox(showBox(site, 6, { center: [5, 5, 5], size: [4, 4, 4], yaw: 0 }), [3, 3, 3], [7, 7, 6]);
    closeBox(showBox(site, null, { center: [10, 5, 5], size: [2, 2, 2], yaw: Math.PI / 4 }), [8.586, 3.586, 4], [11.414, 6.414, 6]);
    expect(showBox(site, 6, { center: [50, 50, 50], size: [4, 4, 4], yaw: 0 })).toBe(site);
  });
});

describe('UT-1022 ノードの天井の係数はノード基準の座標から サイトの高さ − 天井 を求める', () => {
  it('a. S 恒等 b. 3 行目 (0, 1, 0, 100)', () => {
    const a = nodeCeilingPlane(IDENTITY, [0, 0, 0], 5);
    expect(a).toEqual([0, 0, 1, -5]);
    expect(apply(a, [0, 0, 4])).toBe(-1);
    expect(apply(a, [0, 0, 6])).toBe(1);
    const b = nodeCeilingPlane(row3(0, 1, 0, 100), [1, 2, 3], 105);
    expect(b).toEqual([0, 1, 0, -3]);
    expect(apply(b, [0, 2.9, 0])).toBeLessThan(0);
    expect(apply(b, [0, 3.1, 0])).toBeGreaterThan(0);
  });
});

describe('UT-1023 原点から遠い座標でも、32 ビットへ丸めた係数の判定が倍精度と一致する', () => {
  it('21³ の格子', () => {
    const t = (0.05 * Math.PI) / 180;
    const m = row3(0, Math.sin(t), Math.cos(t), 120);
    const nodeMin = [512_000.25, 3_987_000.75, 1_203.5] as const;
    const minZ = m[8] * nodeMin[0] + m[9] * nodeMin[1] + m[10] * nodeMin[2] + m[11];
    // 格子の点の幾つかが天井から 1 mm 以内に来る高さ(対照の丸めが符号を取り違える所)。
    const height = minZ + 20.0017;
    const p = nodeCeilingPlane(m, nodeMin, height);
    const p32 = p.map(Math.fround);
    let mismatched = 0;
    let checked = 0;
    let controlMismatch = 0;
    for (let i = 0; i <= 20; i++)
      for (let j = 0; j <= 20; j++)
        for (let k = 0; k <= 20; k++) {
          const l = [i * 2, j * 2, k * 2];
          const exact = m[8] * (nodeMin[0] + l[0]!) + m[9] * (nodeMin[1] + l[1]!) + m[10] * (nodeMin[2] + l[2]!) + m[11] - height;
          const l32 = l.map(Math.fround);
          const f32 = Math.fround(Math.fround(Math.fround(p32[0]! * l32[0]!) + Math.fround(p32[1]! * l32[1]!)) + Math.fround(Math.fround(p32[2]! * l32[2]!) + p32[3]!));
          // 対照: 32 ビットで l + 最小の角を足してサイト座標の高さを求めてから天井と比べる(境界の近くの点も数える)。
          const g = [0, 1, 2].map((c) => Math.fround(Math.fround(nodeMin[c]!) + l32[c]!));
          const site32 = Math.fround(Math.fround(Math.fround(Math.fround(Math.fround(m[8]) * g[0]!) + Math.fround(Math.fround(m[9]) * g[1]!)) + Math.fround(Math.fround(m[10]) * g[2]!)) + Math.fround(m[11]));
          if (exact !== 0 && Math.sign(Math.fround(site32 - Math.fround(height))) !== Math.sign(exact)) controlMismatch++;
          if (Math.abs(exact) <= 0.001) continue;
          checked++;
          if (Math.sign(f32) !== Math.sign(exact)) mismatched++;
        }
    expect(checked).toBeGreaterThan(9000);
    expect(mismatched).toBe(0);
    expect(Math.abs(p[3])).toBeLessThan(Math.hypot(40, 40, 40) + 21);
    expect(controlMismatch).toBeGreaterThan(0);
  });
});

describe('UT-1024 ノードの最も低い点は箱の 8 頂点を S の 3 行目で移した高さの最小', () => {
  const box = { min: [0, 0, 0], max: [10, 10, 10] } as const;
  it('a〜c', () => {
    expect(nodeLowestZ(box, row3(0, 0, 1, 100))).toBe(100);
    expect(nodeLowestZ(box, row3(0.6, 0, 0.8, 0))).toBe(0);
    expect(nodeLowestZ(box, row3(-0.6, 0, 0.8, 5))).toBeCloseTo(-1, 9);
  });
});

describe('UT-W601 ceiling.ts の全分岐', () => {
  it('どの戻りも有限の数か null', () => {
    const results: (number | null)[] = [];
    results.push(floorCeiling(F('a', 0)), floorCeiling(F('a', 0, 1)), floorCeiling(F('a', 0, 9)), floorCeiling(F('a', 0, -1)));
    results.push(defaultCeiling(null), defaultCeiling([]), defaultCeiling([F('a', 1)]));
    expect(matchFloor(null, [F('a', 0)])).toBeNull();
    expect(matchFloor(2.5, null)).toBeNull();
    expect(matchFloor(2.5, [F('a', 0)])?.name).toBe('a');
    expect(matchFloor(9, [F('a', 0)])).toBeNull();
    const site = { min: [0, 0, 0], max: [10, 10, 10] } as const;
    for (const h of [null, -1, 5, 20]) for (const crop of [null, { center: [5, 5, 5] as const, size: [2, 2, 2] as const, yaw: 0 }, { center: [50, 5, 5] as const, size: [2, 2, 2] as const, yaw: 0 }]) results.push(...showBox(site, h, crop).max);
    expect(floorOptions(null)).toEqual([]);
    expect(floorOptions([F('a', 0, null, 'A')]).map((o) => o.label)).toEqual(['a']);
    expect(floorOptions([F('a', 0, null, 'A'), F('b', 0, null, 'B'), F('c', 1)]).map((o) => o.label)).toEqual(['A / a', 'B / b', 'c']);
    const flat = { min: [0, 0, 3], max: [1, 1, 3] } as const;
    expect(sliderSteps(flat)).toBe(1);
    results.push(sliderToCeiling(0, flat), sliderToCeiling(1, flat), sliderToCeiling(-3, site), sliderToCeiling(500, site), ceilingToSlider(3, flat));
    for (const r of results) expect(r === null || Number.isFinite(r)).toBe(true);
  });
});

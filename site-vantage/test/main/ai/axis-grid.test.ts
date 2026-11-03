// パノラマの向きの正距円筒からサイトの軸の格子への写しとマスクの膨らませ(詳細設計 §17.1.2・§17.4.2。単体試験仕様 test-unit/mesh-pano.yml の UT-2048・UT-2049)。
// 期待値は格子の式とパノラマの正距円筒の式を手で突き合わせた値(パノラマの経度は x とともに減り、格子の方位は列とともに増えるので、
// 向きが単位の四元数のとき格子の列 j はパノラマの列 2,047 − j と同じ方向になる)。
import { describe, expect, it, vi } from 'vitest';
import { dilateGridMask, remapMaskToSiteAxes, remapRgbToSiteAxes } from '../../../src/main/ai/axis-grid.ts';
import type { Quat } from '../../../src/shared/pano-geometry.ts';

vi.setConfig({ testTimeout: 120_000 });

const W = 2048;
const H = 1024;
const IDENTITY: Quat = [1, 0, 0, 0];
/** 鉛直の軸の周りに +90°(局所の +x がサイトの +y)。 */
const YAW90: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** 列ごとに色を変えた正距円筒(R = 列の下位 8 ビット、G = 上位、B = 行の下位 8 ビット)。 */
function columnColored(): Uint8Array {
  const rgb = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      rgb[(y * W + x) * 3] = x & 255;
      rgb[(y * W + x) * 3 + 1] = x >> 8;
      rgb[(y * W + x) * 3 + 2] = y & 255;
    }
  return rgb;
}

const px = (rgb: Uint8Array, i: number, j: number): number[] => [...rgb.subarray((i * W + j) * 3, (i * W + j) * 3 + 3)];
const bit = (bits: Uint8Array, i: number, j: number): boolean => ((bits[(i * W + j) >> 3] as number) & (0x80 >> ((i * W + j) & 7))) !== 0;
const setBit = (bits: Uint8Array, i: number, j: number): void => {
  bits[(i * W + j) >> 3] = (bits[(i * W + j) >> 3] as number) | (0x80 >> ((i * W + j) & 7));
};
const ones = (bits: Uint8Array): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) if (bit(bits, i, j)) out.push([i, j]);
  return out;
};

describe('UT-2048 axis-grid は向きの既知の正距円筒をサイトの軸の格子へ写し、色は双線形・マスクは最近傍', () => {
  const src = columnColored();

  it('UT-2048 a. 単位の四元数では格子の各画素がその方向の画素の値(列 j ↔ パノラマの列 2,047 − j、行は同じ)', () => {
    const out = remapRgbToSiteAxes(src, W, H, IDENTITY, W, H);
    for (const [i, j] of [
      [0, 0],
      [512, 1024],
      [300, 77],
      [1023, 2047],
      [700, 1500],
    ] as const) {
      const sj = 2047 - j;
      expect(px(out, i, j)).toEqual([sj & 255, sj >> 8, i & 255]);
    }
  });

  it('UT-2048 b. 鉛直の軸の周りに +90° の向きでは列が 512 ずれる', () => {
    const a = remapRgbToSiteAxes(src, W, H, IDENTITY, W, H);
    const b = remapRgbToSiteAxes(src, W, H, YAW90, W, H);
    for (const [i, j] of [
      [512, 1024],
      [100, 10],
      [900, 1900],
    ] as const) expect(px(b, i, j)).toEqual(px(a, i, (j - 512 + W) % W));
  });

  it('UT-2048 c. 1 画素だけのマスクは最近傍で 1 画素のまま、色は双線形で隣と混ざる', () => {
    // b の向きを半画素(360° ÷ 2,048 ÷ 2)だけ足して回し、格子の画素の中心が元の 2 画素の境に落ちるようにする。
    const half = (90 + 360 / W / 4) * (Math.PI / 180);
    const q: Quat = [Math.cos(half), 0, 0, Math.sin(half)];
    const mask = new Uint8Array((W * H) / 8);
    setBit(mask, 512, 512);
    const m = remapMaskToSiteAxes(mask, W, H, q);
    expect(ones(m)).toHaveLength(1);
    const single = new Uint8Array(W * H * 3);
    single.set([200, 200, 200], (512 * W + 512) * 3);
    const c = remapRgbToSiteAxes(single, W, H, q, W, H);
    // 色の付いた格子の画素は 2 つで、どちらも 200 の半分(双線形で隣の 0 と混ざる)。
    const lit: number[] = [];
    for (let i = 0; i < H; i++) for (let j = 0; j < W; j++) if (c[(i * W + j) * 3]! > 0) lit.push(c[(i * W + j) * 3]!);
    expect(lit).toEqual([100, 100]);
  });
});

describe('UT-2049 マスクは格子へ写した後に 2 画素広げ、列の輪と上下の端の外をまたぐ', () => {
  const dilated = (i: number, j: number): [number, number][] => {
    const bits = new Uint8Array((W * H) / 8);
    setBit(bits, i, j);
    return ones(dilateGridMask(bits, 2));
  };

  it('UT-2049 a. (500, 500) は (498〜502, 498〜502) の 25 画素', () => {
    const got = dilated(500, 500);
    expect(got).toHaveLength(25);
    expect(got.every(([i, j]) => i >= 498 && i <= 502 && j >= 498 && j <= 502)).toBe(true);
  });

  it('UT-2049 b. (500, 0) は列 2046・2047 も 1', () => {
    const got = dilated(500, 0);
    expect(got).toHaveLength(25);
    const cols = new Set(got.map(([, j]) => j));
    expect([...cols].sort((a, b) => a - b)).toEqual([0, 1, 2, 2046, 2047]);
  });

  it('UT-2049 c. (0, 100) は (0〜2, 98〜102) と、上の端の外が経度を半周ずらした列 1122〜1126', () => {
    const got = dilated(0, 100);
    const key = (i: number, j: number): string => `${i},${j}`;
    const set = new Set(got.map(([i, j]) => key(i, j)));
    for (let i = 0; i <= 2; i++) for (let j = 98; j <= 102; j++) expect(set.has(key(i, j))).toBe(true);
    // 行 −1 → 行 0、行 −2 → 行 1(列は +1,024)。
    for (const i of [0, 1]) for (let j = 1122; j <= 1126; j++) expect(set.has(key(i, j))).toBe(true);
    expect(got).toHaveLength(25);
  });
});

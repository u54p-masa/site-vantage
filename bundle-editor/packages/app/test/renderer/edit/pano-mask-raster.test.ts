// renderer/edit/pano-mask-raster.ts(詳細設計 §4.26・§4.27。test-unit/app-edit.yml の UT-616、app-edit-branches.yml の UT-W175)。
// 期待の画素の集合は、画素の中心の方向を試験の中で手で求めて core の mask2dContains に通して作る。
import { describe, expect, it } from 'vitest';
import { mask2dContains, normalizeMask2d, type Mask2d } from '@bundle-editor/core/geometry';
import { outlineMask2d, rasterMask2d, splitEdge } from '../../../src/renderer/edit/pano-mask-raster.ts';
import { M } from './fixtures.ts';

const DEG = Math.PI / 180;

/** 正距円筒の画素の中心の緯度経度(手で求める)。 */
function equirectCenter(W: number, H: number, x: number, y: number): [number, number] {
  return [90 - ((y + 0.5) / H) * 180, 180 - ((x + 0.5) / W) * 360];
}

/** キューブの面の画素の中心の緯度経度(手で求める。面 0 前 (1, −u, −v)・1 後・2 左・3 右・4 上・5 下)。 */
function cubeCenter(N: number, face: number, a: number, b: number): [number, number] {
  const u = (2 * (a + 0.5)) / N - 1;
  const v = (2 * (b + 0.5)) / N - 1;
  const d = [
    [1, -u, -v],
    [-1, u, -v],
    [u, 1, -v],
    [-u, -1, -v],
    [v, -u, 1],
    [-v, -u, -1],
  ][face] as [number, number, number];
  const n = Math.hypot(...d);
  return [Math.asin(d[2] / n) / DEG, Math.atan2(d[1], d[0]) / DEG];
}

function expected(mask: Mask2d, format: 'equirect' | 'cubemap', W: number, H: number): Uint8Array[] {
  const planned = normalizeMask2d(mask);
  if (format === 'equirect') {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (mask2dContains(planned, ...equirectCenter(W, H, x, y))) out[y * W + x] = 1;
    return [out];
  }
  return Array.from({ length: 6 }, (_, f) => {
    const out = new Uint8Array(W * W);
    for (let b = 0; b < W; b++) for (let a = 0; a < W; a++) if (mask2dContains(planned, ...cubeCenter(W, f, a, b))) out[b * W + a] = 1;
    return out;
  });
}

const across: Mask2d = { ...M, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } };
const poly: Mask2d = { ...M, shape: { type: 'polygon', points: [[0, 0], [10, 40], [-10, 40]] } };

describe('UT-616 2D マスクの塗りの画素は core の mask2dContains の画素の中心の判定と同じで、輪郭は緯度経度の直線を分けた方向の列', () => {
  it('UT-616 1. 塗りの画素が手で求めた集合と一致する', () => {
    for (const mask of [M, across, poly]) {
      const eq = rasterMask2d(mask, 'equirect', 64, 32);
      expect(eq).toEqual(expected(mask, 'equirect', 64, 32));
      expect(eq[0]!.some((v) => v === 1)).toBe(true);
      expect(rasterMask2d(mask, 'cubemap', 16)).toEqual(expected(mask, 'cubemap', 16, 16));
    }
    const b = rasterMask2d(across, 'equirect', 64, 32)[0]!;
    const cols = new Set<number>();
    b.forEach((v, i) => v === 1 && cols.add(i % 64));
    expect(cols.has(0) && cols.has(63)).toBe(true);
  });

  it('UT-616 2. 輪郭の辺', () => {
    const first = splitEdge([0, 0], [10, 40]);
    expect(first.length).toBeGreaterThanOrEqual(3);
    expect(first[0]).toEqual([0, 0]);
    expect(first[first.length - 1]).toEqual([10, 40]);
    for (const [lat, lon] of first) expect(Math.abs(lat - lon / 4)).toBeLessThanOrEqual(1e-9);
    const seam = splitEdge([0, 170], [0, -170]);
    expect(seam.length).toBeGreaterThanOrEqual(3);
    for (const [, lon] of seam) expect(lon >= 170 || lon <= -170).toBe(true);
    // 多角形の輪郭は頂点の数の辺。
    expect(outlineMask2d(poly)).toHaveLength(3);
  });
});

describe('UT-W175 正規化できない形(極を囲む)の塗りは空の画素で、矩形の輪郭は経度の辺を東向きに分け、継ぎ目をまたぐ矩形は 20° の幅で分ける', () => {
  const pole: Mask2d = { ...M, shape: { type: 'polygon', points: [[80, 0], [80, 120], [80, -120]] } };

  it('UT-W175 1. 極を囲む多角形は正距円筒もキューブも全部 0(大きさは同じ)', () => {
    expect(() => normalizeMask2d(pole)).toThrow();
    const eq = rasterMask2d(pole, 'equirect', 16, 8);
    expect(eq.map((a) => [a.length, a.reduce((s, x) => s + x, 0)])).toEqual([[128, 0]]);
    const cube = rasterMask2d(pole, 'cubemap', 4);
    expect(cube.map((a) => [a.length, a.reduce((s, x) => s + x, 0)])).toEqual(Array.from({ length: 6 }, () => [16, 0]));
  });

  it('UT-W175 2. 矩形の輪郭は 4 辺で、緯度の辺は東向き・西向きに lonMin〜lonMax を分け、角を共有する', () => {
    const [south, east, north, west] = outlineMask2d(M);
    expect(south!.map((p) => p[1])).toEqual([30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40]);
    expect(south!.every((p) => p[0] === 10)).toBe(true);
    expect(north!.map((p) => p[1])).toEqual([40, 39, 38, 37, 36, 35, 34, 33, 32, 31, 30]);
    expect([east![0], east![east!.length - 1], west![0], west![west!.length - 1]]).toEqual([[10, 40], [20, 40], [20, 30], [10, 30]]);
    const seam = outlineMask2d(across)[0]!;
    expect(seam).toHaveLength(21);
    expect([seam[0], seam[10], seam[20]]).toEqual([[10, 170], [10, -180], [10, -170]]);
  });
});

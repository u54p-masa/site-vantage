// 正距円筒の組み立て(詳細設計 §15.6.3・§15.6.4。単体試験仕様 test-unit/ai-label-pano.yml の UT-1706・UT-1707)。
// 段の画像は試験の中で模様を作って直接渡す。期待値は模様の式と双線形の式から本体を通さず求める。
import { describe, expect, it, vi } from 'vitest';
import { buildEquirect } from '../../../src/main/ai/equirect.ts';
import type { LevelImage } from '../../../src/main/ai/nvr.ts';

// 画素ごとの走査(4,096 × 2,048)はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const W = 4096;
const H = 2048;
const pattern = (x: number, y: number, c: number): number => (x * 3 + y * 5 + c * 11) & 255;

function patterned(width: number, height: number): Uint8Array {
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = pattern(x, y, c);
  return rgb;
}

/** 決まった種の擬似乱数の整数(0〜n − 1)。 */
function seededInt(seed: number): (n: number) => number {
  let s = seed >>> 0;
  return (n) => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

const FACE_COLORS = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 0],
  [0, 255, 255],
  [255, 0, 255],
] as const;

describe('UT-1706 正距円筒の組み立ては 4,096 × 2,048 で、横がちょうど 4,096 の段は写さずに並べる', () => {
  it('UT-1706 a. 横 4,096 の正距円筒の段はタイルを並べたものとバイト単位で同じ', () => {
    const rgb = patterned(W, H);
    const out = buildEquirect({ format: 'equirect', width: W, height: H, rgb });
    expect(out.byteLength).toBe(W * H * 3);
    expect(Buffer.from(out).equals(Buffer.from(rgb))).toBe(true);
  });

  it('UT-1706 b. 横 8,192 の正距円筒の段は双線形の期待と一致する', () => {
    const big = patterned(8192, 4096);
    const out = buildEquirect({ format: 'equirect', width: 8192, height: 4096, rgb: big });
    expect(out.byteLength).toBe(W * H * 3);
    // 出力の画素 (x, y) の中心は段の (2x + 1, 2y + 1) で、近傍は (2x, 2y)〜(2x + 1, 2y + 1) の 4 画素の重み 1/4 ずつ。
    const rand = seededInt(1706);
    for (let k = 0; k < 2000; k++) {
      const x = rand(W);
      const y = rand(H);
      for (let c = 0; c < 3; c++) {
        const expected = Math.round((pattern(2 * x, 2 * y, c) + pattern(2 * x + 1, 2 * y, c) + pattern(2 * x, 2 * y + 1, c) + pattern(2 * x + 1, 2 * y + 1, c)) / 4);
        expect(out[(y * W + x) * 3 + c]).toBe(expected);
      }
    }
  });

  it('UT-1706 c. キューブの型の段は各面の中心の方向の画素がその面の色', () => {
    const size = 32;
    const level: LevelImage = {
      format: 'cubemap',
      size,
      faces: FACE_COLORS.map((color) => {
        const f = new Uint8Array(size * size * 3);
        for (let i = 0; i < size * size; i++) f.set(color, i * 3);
        return f;
      }),
    };
    const out = buildEquirect(level);
    expect(out.byteLength).toBe(W * H * 3);
    // 面の軸の方向の画素(経度 0°・180°・90°・−90° の赤道と、極の行)。
    const centers: [number, number][] = [
      [2048, 1024],
      [0, 1024],
      [1024, 1024],
      [3072, 1024],
      [100, 0],
      [100, H - 1],
    ];
    centers.forEach(([x, y], face) => expect([...out.subarray((y * W + x) * 3, (y * W + x) * 3 + 3)]).toEqual([...(FACE_COLORS[face] as readonly number[])]));
  });
});

describe('UT-1707 双線形の補いは経度の継ぎ目と極で反対側の画素を引く', () => {
  it('UT-1707 x = 0 の列だけ白の段から組むと、出力の x = 4,095 に白が混ざる', () => {
    const w = 2048;
    const h = 1024;
    const rgb = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++) rgb.fill(255, y * w * 3, y * w * 3 + 3);
    const out = buildEquirect({ format: 'equirect', width: w, height: h, rgb });
    // 出力の x = 4,095 の中心は段の 2,047.75 で、近傍は 2,047 と輪の 0(重み 1/4)。
    const v = out[(500 * W + 4095) * 3] as number;
    expect(v).toBe(Math.round(255 / 4));
    expect(out[(500 * W + 4000) * 3]).toBe(0);
  });

  it('UT-1707 y = 0 の行の経度の反対側だけ白の段から組むと、上端の画素が反対側の白を引く', () => {
    const w = 2048;
    const h = 1024;
    const rgb = new Uint8Array(w * h * 3);
    // 行 0 の x = 1,024〜2,047 だけ白。出力の (10, 0) の中心は段の (5.25, 0.25) で、上の近傍は行 −1 → (x + 1,024, 0) の白。
    rgb.fill(255, 1024 * 3, 2048 * 3);
    const out = buildEquirect({ format: 'equirect', width: w, height: h, rgb });
    expect(out[10 * 3]).toBe(Math.round(255 * 0.25));
    expect(out[(5 * W + 10) * 3]).toBe(0);
  });

  it('UT-1707 キューブの段は面の外の近傍を隣の面から引く', () => {
    const size = 16;
    const faces = Array.from({ length: 6 }, (_, f) => new Uint8Array(size * size * 3).fill(f === 0 ? 255 : 0));
    const out = buildEquirect({ format: 'cubemap', size, faces });
    // 前の面と左の面の境(経度 45°、x = 1,536)をまたぐ赤道の画素は、左の面の黒から白と黒の間の値を経て前の面の白になる。
    const row = 1023;
    const values = Array.from({ length: 281 }, (_, k) => out[(row * W + 1400 + k) * 3] as number);
    expect(values.some((v) => v > 0 && v < 255)).toBe(true);
    expect(values[0]).toBe(0);
    expect(values[280]).toBe(255);
  });
});

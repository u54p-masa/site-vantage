// 方向と画素の式(詳細設計 §15.6.4・§15.13・§16.5.6。単体試験仕様 test-unit/ai-label-pano.yml の UT-1708・UT-1709、test-unit/plate-geometry.yml の UT-1836・UT-W1012 の fineFaceDirection の部分)。
// 期待値は BE の core の test/mask-projection.test.ts(UT-210・UT-211・UT-214・UT-215)の値を写したもので、本体の式を通さない。浮動小数の比較は差 1e-9 以内。
import { describe, expect, it } from 'vitest';
import {
  cubeDirection,
  cubePosition,
  equirectDirection,
  equirectPosition,
  FACE,
  faceAxisComponent,
  FINE_FACE_AXES,
  FINE_FACE_COUNT,
  fineFaceContains,
  fineFaceDirection,
  fineFacePosition,
  rotateByQuat,
  wideFaceDirection,
  wideFacePosition,
  WIDE_FACE_SCALE,
  wrapCubePixel,
  wrapEquirectPixel,
  type Vec3,
} from '../../src/shared/pano-geometry.ts';

const R = Math.SQRT1_2;
const close = (actual: readonly number[], expected: readonly number[], eps = 1e-9): void => {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((v, i) => expect(Math.abs(v - (expected[i] as number))).toBeLessThanOrEqual(eps));
};
const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};
/** 決まった種の擬似乱数(0〜1)。 */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const angleDeg = (a: Vec3, b: Vec3): number => (Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]))) * 180) / Math.PI;

describe('UT-1708 方向と画素の式が BE の core の試験の値と一致する', () => {
  it('UT-1708 正距円筒の位置 → 方向・方向 → 位置(BE UT-210)', () => {
    const cases: [number, number, Vec3][] = [
      [256, 128, [1, 0, 0]],
      [128, 128, [0, 1, 0]],
      [384, 128, [0, -1, 0]],
      [0, 128, [-1, 0, 0]],
      [512, 128, [-1, 0, 0]],
      [100, 0, [0, 0, 1]],
      [100, 256, [0, 0, -1]],
      [256, 64, [R, 0, R]],
    ];
    for (const [x, y, d] of cases) close(equirectDirection(512, 256, x, y), d);
    close(equirectPosition(512, 256, [1, 0, 0]), [256, 128]);
    close(equirectPosition(512, 256, [0, 1, 0]), [128, 128]);
    close(equirectPosition(512, 256, [-1, 0, 0]), [0, 128]);
    close(equirectPosition(512, 256, [R, R, 0]), [192, 128]);
    close(equirectPosition(512, 256, [0, -1, 0]), [384, 128]);
    close(equirectPosition(512, 256, [-1, -0, 0]), [0, 128]);
  });

  it('UT-1708 キューブの位置 → 方向・方向 → 面と位置(BE UT-211)', () => {
    const N = 128;
    close(cubeDirection(N, FACE.front, 64, 64), [1, 0, 0]);
    close(cubeDirection(N, FACE.back, 64, 64), [-1, 0, 0]);
    close(cubeDirection(N, FACE.left, 64, 64), [0, 1, 0]);
    close(cubeDirection(N, FACE.right, 64, 64), [0, -1, 0]);
    close(cubeDirection(N, FACE.up, 64, 64), [0, 0, 1]);
    close(cubeDirection(N, FACE.down, 64, 64), [0, 0, -1]);
    close(cubeDirection(N, FACE.front, 0, 64), [R, R, 0]);
    close(cubeDirection(N, FACE.front, 64, 0), [R, 0, R]);
    close(cubeDirection(N, FACE.up, 64, 0), [-R, 0, R]);
    close(cubeDirection(N, FACE.up, 128, 64), [0, -R, R]);
    close(cubeDirection(N, FACE.down, 64, 0), [R, 0, -R]);
    expect(() => cubeDirection(N, 6, 0, 0)).toThrow(RangeError);
    const cases: [Vec3, number, number, number][] = [
      [[1, 0.5, 0], FACE.front, 32, 64],
      [[0.2, 1, -0.5], FACE.left, 76.8, 96],
      [[0.5, 0.25, 1], FACE.up, 48, 96],
      [[-0.5, 0.25, -1], FACE.down, 48, 96],
      [[-1, 0.3, 0.2], FACE.back, 83.2, 51.2],
      [[0.4, -1, 0.6], FACE.right, 38.4, 25.6],
    ];
    for (const [d, face, a, b] of cases) {
      const p = cubePosition(N, d);
      expect(p.face).toBe(face);
      close([p.a, p.b], [a, b]);
    }
    expect(cubePosition(N, [1, 1, 1]).face).toBe(FACE.front);
    expect(cubePosition(N, [0, -1, 1]).face).toBe(FACE.right);
    expect(cubePosition(N, [-1, 0, -1]).face).toBe(FACE.back);
  });

  it('UT-1708 段の外の画素の引き(BE UT-214)', () => {
    const cases: [number, number, number, number][] = [
      [-1, 100, 511, 100],
      [512, 100, 0, 100],
      [10, -1, 266, 0],
      [300, -1, 44, 0],
      [10, -2, 266, 1],
      [10, 256, 266, 255],
    ];
    for (const [x, y, ex, ey] of cases) expect(wrapEquirectPixel(512, 256, x, y)).toEqual([ex, ey]);
    expect(wrapCubePixel(128, FACE.front, 128, 64)).toEqual({ face: FACE.right, a: 0, b: 64 });
    expect(wrapCubePixel(128, FACE.front, -1, 64)).toEqual({ face: FACE.left, a: 127, b: 64 });
    expect(wrapCubePixel(128, FACE.front, 64, -1)).toEqual({ face: FACE.up, a: 64, b: 127 });
    expect(wrapCubePixel(128, FACE.front, 64, 128)).toEqual({ face: FACE.down, a: 64, b: 0 });
    expect(wrapCubePixel(128, FACE.back, 3, 4)).toEqual({ face: FACE.back, a: 3, b: 4 });
  });

  it('UT-1708 回転は R(q) で転置でない(BE UT-215)', () => {
    const q = [Math.cos(Math.PI / 4), 0, 0, Math.sin(Math.PI / 4)] as const;
    close(rotateByQuat(q, [1, 0, 0]), [0, 1, 0]);
    close(rotateByQuat(q, equirectDirection(512, 256, 256, 128)), [0, 1, 0]);
    close(rotateByQuat([1, 0, 0, 0], unit([1, 2, 3])), unit([1, 2, 3]));
  });

  it('UT-1708 方向 → 画素 → 方向の往復(1,000 点)', () => {
    const rand = seeded(1708);
    for (let i = 0; i < 1000; i++) {
      const z = rand() * 2 - 1;
      const t = rand() * 2 * Math.PI;
      const r = Math.sqrt(1 - z * z);
      const d: Vec3 = [r * Math.cos(t), r * Math.sin(t), z];
      const [x, y] = equirectPosition(4096, 2048, d);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(4096);
      close(equirectDirection(4096, 2048, x, y), d);
      const p = cubePosition(1008, d);
      close(cubeDirection(1008, p.face, p.a, p.b), d);
    }
  });
});

describe('UT-1709 視野 110° の面の方向と逆', () => {
  const S = 1008;

  it('UT-1709 a. 前の面の (504, 504) は (1, 0, 0)', () => {
    close(wideFaceDirection(S, FACE.front, 504, 504), [1, 0, 0]);
    expect(WIDE_FACE_SCALE).toBeCloseTo(Math.tan((55 * Math.PI) / 180), 15);
  });

  it('UT-1709 b. 前の面の (0, 504) と (1,008, 504) は前の軸との角が 55°', () => {
    expect(Math.abs(angleDeg(wideFaceDirection(S, FACE.front, 0, 504), [1, 0, 0]) - 55)).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(angleDeg(wideFaceDirection(S, FACE.front, 1008, 504), [1, 0, 0]) - 55)).toBeLessThanOrEqual(1e-9);
    // 縁のちょうどの方向は逆でも面の中に入る。
    close(wideFacePosition(S, FACE.front, wideFaceDirection(S, FACE.front, 0, 504)) as readonly number[], [0, 504]);
  });

  it('UT-1709 c. 6 面の 100 点の往復', () => {
    const rand = seeded(1709);
    for (let face = 0; face < 6; face++) {
      for (let i = 0; i < 100; i++) {
        const a = rand() * S;
        const b = rand() * S;
        const d = wideFaceDirection(S, face, a, b);
        expect(faceAxisComponent(face, d)).toBeGreaterThan(0);
        close(wideFacePosition(S, face, d) as readonly number[], [a, b]);
      }
    }
  });

  it('UT-1709 d・e. 前の面の軸から 55.1° と真後ろの方向の逆は null', () => {
    const t = (55.1 * Math.PI) / 180;
    expect(wideFacePosition(S, FACE.front, [Math.cos(t), Math.sin(t), 0])).toBeNull();
    expect(wideFacePosition(S, FACE.front, [Math.cos(t), 0, -Math.sin(t)])).toBeNull();
    expect(wideFacePosition(S, FACE.front, [-1, 0, 0])).toBeNull();
    // 対照: 54.9° は入る。
    const u = (54.9 * Math.PI) / 180;
    expect(wideFacePosition(S, FACE.front, [Math.cos(u), Math.sin(u), 0])).not.toBeNull();
  });

  it('UT-1709 補 面の番号が範囲外なら RangeError', () => {
    expect(() => wideFaceDirection(S, 6, 0, 0)).toThrow(RangeError);
    expect(() => wideFacePosition(S, -1, [1, 0, 0])).toThrow(RangeError);
  });
});

// ---- 細かく探す 24 面(§16.5.6) ----

/** キューブの面の前・横(u)・縦(v)の軸(詳細設計 §15.6.4 の面の式 前 (1, −u, −v) などを手で書いたもの)。 */
const CUBE_AXES: readonly (readonly [Vec3, Vec3, Vec3])[] = [
  [
    [1, 0, 0],
    [0, -1, 0],
    [0, 0, -1],
  ],
  [
    [-1, 0, 0],
    [0, 1, 0],
    [0, 0, -1],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, -1, 0],
    [-1, 0, 0],
    [0, 0, -1],
  ],
  [
    [0, 0, 1],
    [0, -1, 0],
    [1, 0, 0],
  ],
  [
    [0, 0, -1],
    [0, -1, 0],
    [-1, 0, 0],
  ],
];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

describe('UT-1836 細かく探す 24 面は全周を覆い、方向と位置が往復する', () => {
  it('UT-1836 a. 24 面の中心は各キューブの面の中心から 2 軸に 22.5° ずれる(σ は i・j が 0 なら −、1 なら +)', () => {
    expect(FINE_FACE_COUNT).toBe(24);
    for (let k = 0; k < 24; k++) {
      const [F, U, V] = CUBE_AXES[k >> 2]!;
      const c = fineFaceDirection(1008, k, 504, 504);
      close(c, FINE_FACE_AXES[k]!.center);
      const si = (k & 1) === 1 ? 1 : -1;
      const sj = (k & 2) === 2 ? 1 : -1;
      expect(Math.abs((Math.atan2(dot3(c, U), dot3(c, F)) * 180) / Math.PI - si * 22.5)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs((Math.atan2(dot3(c, V), dot3(c, F)) * 180) / Math.PI - sj * 22.5)).toBeLessThanOrEqual(1e-9);
      // 右は U の写し(c に垂直)、下は V の側で右と c の両方に垂直。
      const { right, down } = FINE_FACE_AXES[k]!;
      expect(Math.abs(dot3(right, c))).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(dot3(down, c))).toBeLessThanOrEqual(1e-12);
      expect(Math.abs(dot3(down, right))).toBeLessThanOrEqual(1e-12);
      expect(dot3(right, U)).toBeGreaterThan(0);
      expect(dot3(down, V)).toBeGreaterThan(0);
      // 縁の中点は中心から 30°(視野 60°)。
      expect(Math.abs(angleDeg(fineFaceDirection(1008, k, 1008, 504), c) - 30)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(angleDeg(fineFaceDirection(1008, k, 504, 0), c) - 30)).toBeLessThanOrEqual(1e-9);
    }
  });

  it('UT-1836 b. 決まった種の一様な方向 10 万本の全部が 1 つ以上の面に入る', () => {
    const rand = seeded(1836);
    let missed = 0;
    for (let n = 0; n < 100_000; n++) {
      const z = 2 * rand() - 1;
      const t = 2 * Math.PI * rand();
      const r = Math.sqrt(1 - z * z);
      const d: Vec3 = [r * Math.cos(t), r * Math.sin(t), z];
      let inside = false;
      for (let k = 0; k < 24 && !inside; k++) inside = fineFacePosition(1008, k, d) !== null;
      if (!inside) missed++;
    }
    expect(missed).toBe(0);
  });

  it('UT-1836 c. 各面の 9 つの画素の方向を fineFacePosition へ戻すと 1e-6 px で戻る', () => {
    for (let k = 0; k < 24; k++) {
      for (const a of [0.5, 504, 1007.5]) {
        for (const b of [0.5, 504, 1007.5]) {
          const p = fineFacePosition(1008, k, fineFaceDirection(1008, k, a, b));
          expect(p).not.toBeNull();
          close(p!, [a, b], 1e-6);
        }
      }
      // 縁ちょうども入る。
      expect(fineFacePosition(1008, k, fineFaceDirection(1008, k, 0, 1008))).not.toBeNull();
    }
  });

  it('UT-1836 d. 面の後ろ向きと視野の外の方向は null', () => {
    for (let k = 0; k < 24; k++) {
      const c = FINE_FACE_AXES[k]!.center;
      expect(fineFacePosition(1008, k, [-c[0], -c[1], -c[2]])).toBeNull();
      // 縁の外へ 0.5°(右へ 30.5°)。
      const { right } = FINE_FACE_AXES[k]!;
      const out = Math.tan((30.5 * Math.PI) / 180);
      expect(fineFacePosition(1008, k, [c[0] + out * right[0], c[1] + out * right[1], c[2] + out * right[2]])).toBeNull();
      expect(fineFacePosition(1008, k, [c[0] + 0.5 * right[0], c[1] + 0.5 * right[1], c[2] + 0.5 * right[2]])).not.toBeNull();
    }
  });
});

describe('UT-W1012 fineFaceDirection・fineFacePosition の分岐', () => {
  it('UT-W1012 面の軸の成分が 0(面の横ちょうど)・負は外、番号の範囲外は RangeError', () => {
    const { center: c, right } = FINE_FACE_AXES[5]!;
    // 軸の成分 0(右の向きそのもの)。
    expect(fineFaceContains(5, right[0], right[1], right[2])).toBe(false);
    expect(fineFacePosition(1008, 5, right)).toBeNull();
    // 軸の成分が正でも縦の成分が大きすぎれば外。
    const { down } = FINE_FACE_AXES[5]!;
    expect(fineFaceContains(5, c[0] + down[0], c[1] + down[1], c[2] + down[2])).toBe(false);
    expect(fineFaceContains(5, c[0], c[1], c[2])).toBe(true);
    for (const bad of [-1, 24, 1.5, Number.NaN]) {
      expect(() => fineFaceDirection(1008, bad, 0, 0)).toThrow(RangeError);
      expect(() => fineFacePosition(1008, bad, [1, 0, 0])).toThrow(RangeError);
    }
  });
});

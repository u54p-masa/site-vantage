// renderer/view/pano-plane.ts(面の基底と区画の判定の写し。詳細設計 §4.39・§5.36。test-unit/app-pano-equirect.yml の UT-866〜UT-868)。
// シェーダの区画の判定は同じ式の純関数 regionTexel で試す。
import { describe, expect, it } from 'vitest';
import { cubeDirection, cubePosition, latLonOf, type Vec3 } from '@bundle-editor/core/geometry';
import { CUBE_MARGIN, faceBasis, regionTexel } from '../../../src/renderer/view/pano-plane.ts';

const near = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, 9));
const norm = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v);
  return [v[0] / n, v[1] / n, v[2] / n];
};
/** 方向 → 平面の座標 (X, Y) = (−経度, 緯度)。 */
const planeOf = (d: Vec3): [number, number] => {
  const [lat, lon] = latLonOf(d);
  return [-lon, lat];
};
/** 方向 d を受ける区画(48 区画のうち判定が null でない区画)。 */
const receivers = (d: Vec3): number[] => {
  const [x, y] = planeOf(d);
  return Array.from({ length: 48 }, (_, m) => m).filter((m) => regionTexel('cubemap', m, x, y) !== null);
};

describe('UT-866 面の基底(軸 n・面の上の向き U・V)は core の cubeDirection から求め、6 面とも面の式と完全一致する', () => {
  it('UT-866 1・2', () => {
    const want: [Vec3, Vec3, Vec3][] = [
      [[1, 0, 0], [0, -1, 0], [0, 0, -1]],
      [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
      [[0, -1, 0], [-1, 0, 0], [0, 0, -1]],
      [[0, 0, 1], [0, -1, 0], [1, 0, 0]],
      [[0, 0, -1], [0, -1, 0], [-1, 0, 0]],
    ];
    want.forEach(([n, u, v], f) => {
      const b = faceBasis(f);
      near(b.n, n);
      near(b.u, u);
      near(b.v, v);
      for (const a of [-1, -0.5, 0, 0.5, 1]) {
        for (const c of [-1, -0.5, 0, 0.5, 1]) {
          const d = norm([n[0] + a * u[0] + c * v[0], n[1] + a * u[1] + c * v[1], n[2] + a * u[2] + c * v[2]]);
          near(cubeDirection(2, f, 1 + a, 1 + c), d);
        }
      }
    });
  });
});

describe('UT-867 区画の判定の写し: キューブは自分の面へ写して捨てる画素を決め、正距円筒は 1 次の式で捨てない', () => {
  it('UT-867 1〜3', () => {
    const [ax, ay] = planeOf([1, 0.5, 0.75]);
    near(regionTexel('cubemap', 0, ax, ay)!, [0.5, 0.5]);
    for (const d of [[-1, 0.5, 0.75], [1, -0.5, 0.75]] as Vec3[]) {
      const [x, y] = planeOf(d);
      expect(regionTexel('cubemap', 0, x, y)).toBeNull();
    }
    // 面 0 の位置 (a, b)(面の一辺 1)の方向。
    const at = (a: number, b: number): [number, number] => planeOf(cubeDirection(1, 0, a, b));
    const inside = at(0.5 + CUBE_MARGIN * 0.25, 0.125);
    const t = regionTexel('cubemap', 0, inside[0], inside[1]);
    expect(t).not.toBeNull();
    expect(t![0]).toBeGreaterThan(1);
    const outside = at(0.5 + CUBE_MARGIN * 2, 0.125);
    expect(regionTexel('cubemap', 0, outside[0], outside[1])).toBeNull();
    expect(CUBE_MARGIN).toBeGreaterThan(0);
    expect(CUBE_MARGIN).toBeLessThanOrEqual(1 / 1024);
    near(regionTexel('equirect', 13, 67.5, 22.5)!, [0.5, 0.5]);
  });
});

describe('UT-868 キューブの区画の判定は球のどの方向も 1 つ以上の区画が受け、cubePosition が選ぶ区画では同じ位置を返し、面の境目の方向は両側の区画が受ける', () => {
  it('UT-868 1. 64,800 方向', () => {
    let count = 0;
    for (let lat = -89.5; lat <= 89.5; lat += 1) {
      for (let lon = -179.5; lon <= 179.5; lon += 1) {
        const x = -lon;
        const y = lat;
        const r = (lat * Math.PI) / 180;
        const o = (lon * Math.PI) / 180;
        const d: Vec3 = [Math.cos(r) * Math.cos(o), Math.cos(r) * Math.sin(o), Math.sin(r)];
        const { face, a, b } = cubePosition(1, d);
        const col = Math.min(1, Math.floor(a * 2));
        const row = Math.min(3, Math.floor(b * 4));
        const m = face * 8 + row * 2 + col;
        const st = regionTexel('cubemap', m, x, y);
        expect(st, `${lat} ${lon}`).not.toBeNull();
        near(st!, [a * 2 - col, b * 4 - row]);
        count++;
      }
    }
    expect(count).toBe(64800);
  });
  it('UT-868 2. 面の境目', () => {
    expect(new Set(receivers([1, 1, 0]))).toEqual(new Set([2, 4, 19, 21]));
    expect(new Set(receivers([1, 0, 1]))).toEqual(new Set([0, 1, 38, 39]));
    expect(new Set(receivers([1, 1, 1]))).toEqual(new Set([0, 17, 38]));
  });
});

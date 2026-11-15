// スペースクリアの立体の向きの換算と写像(詳細設計 §62.25.2。単体試験仕様 test-unit/hide-volume-7.yml の UT-8630〜UT-8633)。期待の値は手計算。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../src/shared/node-box.ts';
import {
  HIDE_POSE_ROUND,
  applyHideLocalMap,
  canonicalHideOrientation,
  hideAxisAngleMatrix,
  hideLocalMap,
  hideLocalToSite,
  hideOrientationMatrix,
  hideRayToLocal,
  hideSiteToLocal,
  multiplyHideMat3,
  roundHideOrigin,
  type HideMat3,
} from '../../src/shared/hide-volume-pose.ts';

const round = (a: Vec3): Vec3 => canonicalHideOrientation(hideOrientationMatrix(a));
const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));
};
const apply = (m: HideMat3, v: Vec3): Vec3 => [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];

describe('UT-8630 canonicalHideOrientation(hideOrientationMatrix(角)) の往復・±90°・(−180, 180] の寄せ・負のゼロ', () => {
  it('a. 丸めた角は同じ角に戻る', () => {
    for (const a of [
      [0, 0, 0],
      [10, 20, 30],
      [-170, 45, 179.9999],
      [180, -89.9999, -0.0001],
    ] as const) {
      expect(round(a)).toEqual(a);
    }
  });
  it('b. Y が ±90° なら X を 0 にして Z へまとめ、その角の行列が元の行列と一致する', () => {
    expect(round([30, 90, 40])).toEqual([0, 90, 10]);
    expect(round([30, -90, 40])).toEqual([0, -90, 70]);
    close(hideOrientationMatrix([0, 90, 10]), hideOrientationMatrix([30, 90, 40]), 1e-9);
    close(hideOrientationMatrix([0, -90, 70]), hideOrientationMatrix([30, -90, 40]), 1e-9);
  });
  it('c. −179.99996 は 180 に、−180 は 180 に寄せる', () => {
    expect(round([-179.99996, 0, 0])).toEqual([180, 0, 0]);
    expect(round([0, 0, -180])).toEqual([0, 0, 180]);
  });
  it('d. 負のゼロを返さない', () => {
    const r = round([-0.00004, 0, 0.00004]);
    expect(r).toEqual([0, 0, 0]);
    for (const v of r) expect(Object.is(v, 0)).toBe(true);
  });
  it('e. hideOrientationMatrix([0, 0, 90]) は行優先', () => {
    close(hideOrientationMatrix([0, 0, 90]), [0, -1, 0, 1, 0, 0, 0, 0, 1], 1e-12);
  });
});

describe('UT-8631 hideLocalMap・applyHideLocalMap・hideLocalToSite・hideSiteToLocal・hideRayToLocal', () => {
  const P = { origin: [1000.5, 2000.25, 50] as Vec3, orientationDeg: [0, 0, 90] as Vec3 };
  it('a. 12 値は Rᵀ の行と基準の点', () => {
    close(hideLocalMap(P), [0, 1, 0, 1000.5, -1, 0, 0, 2000.25, 0, 0, 1, 50], 1e-12);
  });
  it('b. 写して戻す(2 つの戻し)', () => {
    const p = hideLocalToSite(P, [1, 0, 2]);
    close(p, [1000.5, 2001.25, 52]);
    close(hideSiteToLocal(P, p), [1, 0, 2]);
    close(applyHideLocalMap(hideLocalMap(P), p), [1, 0, 2]);
  });
  it('c. 遠い基準の点で回した姿勢も往復する', () => {
    const Q = { origin: [123456.7, 765432.1, 80] as Vec3, orientationDeg: [10, 20, 30] as Vec3 };
    close(hideSiteToLocal(Q, hideLocalToSite(Q, [0.1, 0.2, 0.3])), [0.1, 0.2, 0.3]);
  });
  it('d. 視線の向きは平行移動しない', () => {
    const r = hideRayToLocal(P, [1000.5, 2005.25, 60], [0, -1, 0]);
    close(r.origin, [5, 0, 10]);
    close(r.dir, [-1, 0, 0]);
  });
});

describe('UT-8632 hideAxisAngleMatrix・積・roundHideOrigin・HIDE_POSE_ROUND', () => {
  it('a. 右手系の回転', () => {
    close(apply(hideAxisAngleMatrix([0, 0, 1], 90), [1, 0, 0]), [0, 1, 0], 1e-12);
    close(apply(hideAxisAngleMatrix([1, 0, 0], 90), [0, 1, 0]), [0, 0, 1], 1e-12);
    close(apply(hideAxisAngleMatrix([0, 1, 0], -90), [1, 0, 0]), [0, 0, 1], 1e-12);
  });
  it('b. 0° は単位行列(厳密)', () => {
    expect(hideAxisAngleMatrix([1, 0, 0], 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    expect(hideAxisAngleMatrix([0.6, 0.8, 0], 0)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });
  it('c. 前から掛けた回転を角へ戻すと角が足される', () => {
    expect(canonicalHideOrientation(multiplyHideMat3(hideAxisAngleMatrix([0, 0, 1], 30), hideOrientationMatrix([0, 0, 60])))).toEqual([0, 0, 90]);
  });
  it('d・e. 基準の点の丸めと単位', () => {
    expect(roundHideOrigin([1.0000004, -2.0000006, 3.0000014])).toEqual([1, -2.000001, 3.000001]);
    expect(HIDE_POSE_ROUND).toEqual({ origin: 1e-6, deg: 1e-4 });
  });
});

describe('UT-8633 向きの換算の分岐(±90 の境・寄せの両端・回していない写像・再変換の不変)', () => {
  it('a〜d', () => {
    const a = [round([20, 89.99994, 0]), round([20, 89.99996, 0]), round([20, -89.99996, 0])];
    expect(a).toEqual([
      [20, 89.9999, 0],
      [0, 90, -20],
      [0, -90, 20],
    ]);
    const b = [round([-180, 0, 0]), round([180, 0, 0]), round([0, 0, -179.99994])];
    expect(b).toEqual([
      [180, 0, 0],
      [180, 0, 0],
      [0, 0, -179.9999],
    ]);
    // c: 回していない姿勢は基準の点の足し引きと厳密に一致する。
    const P = { origin: [100000.3, 200000.7, 49.9] as Vec3, orientationDeg: [0, 0, 0] as Vec3 };
    const p = hideLocalToSite(P, [-1.3, 2.2, 0.1]);
    expect(p).toEqual([100000.3 + -1.3, 200000.7 + 2.2, 49.9 + 0.1]);
    close(hideSiteToLocal(P, p), [-1.3, 2.2, 0.1], 1e-9);
    // d
    for (const r of [...a, ...b]) expect(round(r)).toEqual(r);
  });
});

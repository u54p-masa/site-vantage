// renderer/plates/plate-fit.ts の面と円筒の当てはめ(詳細設計 §16.5.2、機能設計 §15.3.3・§15.5)。
// 点は試験の中で作る合成の形に σ 2 mm の雑音と外れ点を足したもの。期待は作った形の値(法線・軸・半径)と比べる。パノラマは原点。
import { describe, expect, it } from 'vitest';
import type { Vec3Tuple } from '../../../src/shared/plate-api.ts';
import {
  DEFAULT_RADIUS_RANGE,
  FALLBACK_DEPTH_M,
  buildCylinderShape,
  buildPlaneShape,
  circleFrom3,
  cylinderSurfaceDistance,
  fitCylinder,
  fitPlane,
  isOnCylinder,
  kasaCircle,
  medianDepth,
  planeTolerance,
  plateSeed,
  pointNormals,
  rayCylinder,
  rayPlane,
  symmetricEigen3,
  withinRadius,
  xorshift,
  type CylinderFit,
} from '../../../src/renderer/plates/plate-fit.ts';
import { angleDeg, axisAngleDeg, cylinderFront, cylinderPoints, f64, mulberry32, outliers, planePoints } from './plate-scene.ts';

const PANO: Vec3Tuple = [0, 0, 0];
const S30 = Math.sin(Math.PI / 6);
const C30 = Math.cos(Math.PI / 6);

describe('plate-fit', () => {
  describe('UT-1822 面の RANSAC は雑音と外れ点のある平面の法線をパノラマ側へ向けて求め、同じ入力で同じ結果になる', () => {
    const planes: readonly { readonly name: string; readonly c: Vec3Tuple; readonly n: Vec3Tuple }[] = [
      { name: '法線 (−1, 0, 0)', c: [5, 0, 0], n: [-1, 0, 0] },
      { name: '法線 (0, 0, 1)', c: [0, 0, -5], n: [0, 0, 1] },
      { name: '30° 傾いた面', c: [5, 0, 0], n: [-C30, 0, S30] },
    ];
    for (const { name, c, n } of planes) {
      it(name, () => {
        const rng = mulberry32(7);
        // 500 点のうち 30% が外れ点。
        const pts = f64(planePoints(c, n, 0.2, 0.1, 350, rng), outliers(c, n, 0.3, 150, rng));
        const tau = planeTolerance(5);
        const a = fitPlane(pts, PANO, tau, xorshift(plateSeed(101, 3)));
        const b = fitPlane(pts, PANO, tau, xorshift(plateSeed(101, 3)));
        const other = fitPlane(pts, PANO, tau, xorshift(plateSeed(101, 4)));
        for (const f of [a, other]) {
          expect(f.fitted).toBe(true);
          if (!f.fitted) return;
          expect(angleDeg(f.normal, n)).toBeLessThan(1);
          // パノラマ側を向く。
          expect(f.normal[0] * (PANO[0] - c[0]) + f.normal[1] * (PANO[1] - c[1]) + f.normal[2] * (PANO[2] - c[2])).toBeGreaterThan(0);
        }
        expect(b).toEqual(a);
      });
    }
    it('種は画像 ID と写りの番号で決まり、0 にならない', () => {
      expect(plateSeed(1, 2)).toBe(plateSeed(1, 2));
      expect(plateSeed(1, 2)).not.toBe(plateSeed(2, 1));
      expect(plateSeed(0, 0)).not.toBe(0);
      const r = xorshift(0);
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    });
  });

  describe('UT-1823 点が 20 未満か当てはまる点が 50% 未満なら、面を求められないとして奥行きの中央値と視線で代える', () => {
    const c: Vec3Tuple = [4, 0, 0];
    const n: Vec3Tuple = [-1, 0, 0];
    const ray: Vec3Tuple = [1, 0, 0];
    it('a. 19 点は求められず、20 点は求められる', () => {
      const rng = mulberry32(11);
      const p19 = f64(planePoints(c, n, 0.2, 0.1, 19, rng));
      const p20 = f64(planePoints(c, n, 0.2, 0.1, 20, rng));
      const f19 = fitPlane(p19, PANO, planeTolerance(4), xorshift(1));
      expect(f19).toEqual({ fitted: false, reason: 'tooFew' });
      expect(fitPlane(p20, PANO, planeTolerance(4), xorshift(1)).fitted).toBe(true);
      // 代え: 中心は範囲の点の奥行きの中央値の位置、法線は中心からパノラマへの向き。
      const { shape } = buildPlaneShape(p19, p19, PANO, ray, f19);
      expect(shape.fitted).toBe(false);
      const depth = medianDepth(p19, PANO)!;
      shape.center.forEach((v, i) => expect(v).toBeCloseTo([depth, 0, 0][i]!, 12));
      shape.n.forEach((v, i) => expect(v).toBeCloseTo(n[i]!, 12));
    });
    it('b. 当てはまる点が 49% は求められず、51% は求められる', () => {
      const rng = mulberry32(12);
      const p49 = f64(planePoints(c, n, 0.2, 0.1, 49, rng), outliers(c, n, 0.3, 51, rng));
      const p51 = f64(planePoints(c, n, 0.2, 0.1, 51, rng), outliers(c, n, 0.3, 49, rng));
      expect(fitPlane(p49, PANO, planeTolerance(4), xorshift(2))).toEqual({ fitted: false, reason: 'tooFewInliers' });
      const f51 = fitPlane(p51, PANO, planeTolerance(4), xorshift(2));
      expect(f51.fitted).toBe(true);
      if (f51.fitted) expect(f51.inlierCount).toBe(51);
    });
    it('奥行きの中央値は点の数が偶数なら中の 2 つの平均で、点が無ければ null', () => {
      expect(medianDepth(f64([1, 0, 0], [3, 0, 0]), PANO)).toBe(2);
      expect(medianDepth(new Float64Array(), PANO)).toBeNull();
    });
    it('範囲の中に点が無ければプレートの点、それも無ければ決めた奥行きを使う', () => {
      const pts = f64([2, 0, 0], [2, 0.01, 0]);
      const f = fitPlane(pts, PANO, 0.01, xorshift(1));
      expect(buildPlaneShape(pts, new Float64Array(), PANO, ray, f).shape.center[0]).toBeCloseTo(2, 3);
      const none = buildPlaneShape(new Float64Array(), new Float64Array(), PANO, ray, f);
      expect(none.shape.center).toEqual([FALLBACK_DEPTH_M, 0, 0]);
      expect(none.shape.w).toBe(0);
    });
  });

  describe('UT-1824 当てはめの許す距離は 1 cm と距離の 0.2% の大きいほう', () => {
    const offsets = [0.009, 0.011, 0.019, 0.021];
    const run = (d: number): boolean[] => {
      const c: Vec3Tuple = [d, 0, 0];
      const rng = mulberry32(13);
      const base = planePoints(c, [-1, 0, 0], 0.2, 0.1, 400, rng, 0);
      // 印の点は面から手前(パノラマの側)へ浮かせ、中心の近くに置く。
      const marks = offsets.flatMap((o, i) => [d - o, 0.002 * i, 0]);
      const f = fitPlane(f64(base, marks), PANO, planeTolerance(d), xorshift(3));
      if (!f.fitted) throw new Error('fit');
      return offsets.map((_, i) => f.inliers[400 + i] === 1);
    };
    it('4 m は 0.9 cm だけが当てはまる', () => {
      expect(planeTolerance(4)).toBe(0.01);
      expect(run(4)).toEqual([true, false, false, false]);
    });
    it('10 m は 1.9 cm までが当てはまり 2.1 cm は当てはまらない', () => {
      expect(planeTolerance(10)).toBe(0.02);
      expect(run(10)).toEqual([true, true, true, false]);
    });
  });

  describe('UT-1825 円筒の当てはめは配管の軸と半径を求め、円筒の上を 60% と 3 cm で決める', () => {
    const P: Vec3Tuple = [0, 3, 0];
    const axes: readonly { readonly name: string; readonly a: Vec3Tuple }[] = [
      { name: '横', a: [1, 0, 0] },
      { name: '縦', a: [0, 0, 1] },
      { name: '45°', a: [Math.SQRT1_2, 0, Math.SQRT1_2] },
    ];
    const tau = planeTolerance(3);
    const fitAt = (pts: Float64Array, center: Vec3Tuple, range = DEFAULT_RADIUS_RANGE) =>
      fitCylinder(withinRadius(pts, center, 0.3), tau, xorshift(plateSeed(5, 1)), range);
    for (const rho of [0.05, 0.2]) {
      for (const { name, a } of axes) {
        it(`a. 半径 ${rho * 100} cm・${name}の軸は円筒の上で、軸と半径が合う`, () => {
          const rng = mulberry32(17);
          const count = rho === 0.05 ? 2000 : 6000;
          const pts = f64(cylinderPoints(P, a, rho, PANO, 0.4, count, rng));
          const center = cylinderFront(P, a, rho, PANO);
          const out = fitAt(pts, center);
          expect(out.kind).toBe('fit');
          if (out.kind !== 'fit') return;
          expect(axisAngleDeg(out.fit.axis, a)).toBeLessThan(2);
          expect(Math.abs(out.fit.radius - rho)).toBeLessThan(0.005);
          expect(isOnCylinder(out.fit, center, DEFAULT_RADIUS_RANGE)).toBe(true);
        });
      }
    }
    it('b. 中心が面から 3.1 cm 浮くと円筒の上でない(3 cm 以内は上)', () => {
      const a: Vec3Tuple = [1, 0, 0];
      const pts = f64(cylinderPoints(P, a, 0.05, PANO, 0.4, 2000, mulberry32(19)));
      const on = cylinderFront(P, a, 0.05, PANO);
      const out = fitAt(pts, on);
      if (out.kind !== 'fit') throw new Error('fit');
      // 当てはめた円筒の面から 3.1 cm・2.9 cm(軸から離れる向き)。
      const off = (gap: number): Vec3Tuple => {
        const foot: Vec3Tuple = [on[0], out.fit.axisPoint[1], out.fit.axisPoint[2]];
        const r = Math.hypot(on[1] - foot[1], on[2] - foot[2]);
        const k = (out.fit.radius + gap) / r;
        return [on[0], foot[1] + (on[1] - foot[1]) * k, foot[2] + (on[2] - foot[2]) * k];
      };
      expect(cylinderSurfaceDistance(out.fit, off(0.031))).toBeCloseTo(0.031, 3);
      expect(isOnCylinder(out.fit, off(0.031), DEFAULT_RADIUS_RANGE)).toBe(false);
      expect(isOnCylinder(out.fit, off(0.029), DEFAULT_RADIUS_RANGE)).toBe(true);
    });
    it('c. 当てはまる点が 59% は円筒の上でない(61% は上)', () => {
      const a: Vec3Tuple = [1, 0, 0];
      const center = cylinderFront(P, a, 0.05, PANO);
      /** 軸から 10 cm 以上離れた、中心から 0.3 m 以内のまばらな外れ点。 */
      const far = (count: number, seed: number): number[] => {
        const rng = mulberry32(seed);
        const out: number[] = [];
        while (out.length < count * 3) {
          const p: Vec3Tuple = [center[0] + (rng() * 2 - 1) * 0.3, center[1] + (rng() * 2 - 1) * 0.3, center[2] + (rng() * 2 - 1) * 0.3];
          if (Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]) > 0.3) continue;
          if (Math.hypot(p[1] - P[1], p[2] - P[2]) < 0.1) continue;
          out.push(...p);
        }
        return out;
      };
      const ratio = (inl: number, outl: number, seed: number) => {
        const surface = withinRadius(f64(cylinderPoints(P, a, 0.05, PANO, 0.29, inl * 2, mulberry32(seed))), center, 0.3).slice(0, inl * 3);
        const out = fitCylinder(f64(Array.from(surface), far(outl, seed + 1)), tau, xorshift(9), DEFAULT_RADIUS_RANGE);
        if (out.kind !== 'fit') throw new Error('fit');
        return out.fit;
      };
      const f59 = ratio(590, 410, 23);
      expect(f59.inlierRatio).toBeCloseTo(0.59, 2);
      expect(isOnCylinder(f59, center, DEFAULT_RADIUS_RANGE)).toBe(false);
      const f61 = ratio(610, 390, 29);
      expect(isOnCylinder(f61, center, DEFAULT_RADIUS_RANGE)).toBe(true);
    });
    it('d. 規則の半径の範囲が 30〜40 cm なら半径 5 cm の配管は円筒の上でない', () => {
      const a: Vec3Tuple = [1, 0, 0];
      const pts = f64(cylinderPoints(P, a, 0.05, PANO, 0.4, 2000, mulberry32(31)));
      const center = cylinderFront(P, a, 0.05, PANO);
      const out = fitAt(pts, center, [0.3, 0.4]);
      expect(out.kind === 'fit' && isOnCylinder(out.fit, center, [0.3, 0.4])).toBe(false);
      // 範囲の外の半径は、当てはめた後でも円筒の上でない。
      const fit5 = fitAt(pts, center);
      if (fit5.kind !== 'fit') throw new Error('fit');
      expect(isOnCylinder(fit5.fit, center, [0.3, 0.4])).toBe(false);
      expect(isOnCylinder(fit5.fit, center, [0.01, 0.04])).toBe(false);
    });
    it('円筒の形は視線と手前の面の交点を中心とし、外向きの n とプレートの範囲を持つ', () => {
      const a: Vec3Tuple = [1, 0, 0];
      const fit: CylinderFit = { axis: a, axisPoint: [0, 3, 0], radius: 0.1, inlierRatio: 1 };
      const plate = f64(cylinderPoints([0, 3, 0], a, 0.1, PANO, 0.1, 200, mulberry32(37), 0));
      const shape = buildCylinderShape(plate, PANO, [0, 1, 0], fit, [0, 2.9, 0]);
      shape.center.forEach((v, i) => expect(v).toBeCloseTo([0, 2.9, 0][i]!, 12));
      shape.n.forEach((v, i) => expect(v).toBeCloseTo([0, -1, 0][i]!, 12));
      shape.axisPoint.forEach((v, i) => expect(v).toBeCloseTo([0, 3, 0][i]!, 12));
      expect(shape.tRange[0]).toBeGreaterThanOrEqual(-0.1);
      expect(shape.tRange[1]).toBeLessThanOrEqual(0.1);
      expect(shape.phiRange[1] - shape.phiRange[0]).toBeGreaterThan(2.5);
      // 視線が当たらなければ near に最も近い面の上の点。
      const miss = buildCylinderShape(plate, PANO, [1, 0, 0], fit, [0.5, 2.95, 0.02]);
      expect(cylinderSurfaceDistance(fit, miss.center)).toBeCloseTo(0, 12);
      expect(miss.center[0]).toBeCloseTo(0.5, 12);
      // near が軸の上なら、パノラマの向きへ寄せる。
      const onAxis = buildCylinderShape(plate, PANO, [1, 0, 0], fit, [0.5, 3, 0]);
      onAxis.center.forEach((v, i) => expect(v).toBeCloseTo([0.5, 2.9, 0][i]!, 12));
    });
  });

  describe('UT-W1010 plate-fit.ts の分岐', () => {
    it('一直線に並ぶ点・同じ点の重なりは面を作らず、求められない扱いを返す', () => {
      const line = f64(...Array.from({ length: 30 }, (_, i) => [4, i * 0.01, 0]));
      expect(fitPlane(line, PANO, 0.01, xorshift(1))).toEqual({ fitted: false, reason: 'tooFewInliers' });
      const same = f64(...Array.from({ length: 30 }, () => [4, 0, 0]));
      expect(fitPlane(same, PANO, 0.01, xorshift(1))).toEqual({ fitted: false, reason: 'tooFewInliers' });
    });
    it('法線を求める近い点が 5 なら null、6 なら求まる', () => {
      // 1 cm 間隔で並ぶ平らな点(どれも隣り合う格子の中)。
      const flat = (count: number): Float64Array => f64(...Array.from({ length: count }, (_, i) => [0.001 + (i % 3) * 0.005, 0.001 + Math.floor(i / 3) * 0.005, 0.001]));
      expect(pointNormals(flat(6))[0]).toBeNull();
      const n7 = pointNormals(flat(7))[0]!;
      expect(Math.abs(n7[2])).toBeCloseTo(1, 9);
    });
    it('円の 3 点が一直線なら null、Kåsa は一直線の点で null', () => {
      expect(circleFrom3([0, 0], [1, 0], [2, 0])).toBeNull();
      const c = circleFrom3([1, 0], [0, 1], [-1, 0])!;
      expect(c.cx).toBeCloseTo(0, 12);
      expect(c.cy).toBeCloseTo(0, 12);
      expect(c.r).toBeCloseTo(1, 12);
      expect(kasaCircle([0, 1, 2], [0, 0, 0])).toBeNull();
      const k = kasaCircle([2, 0, -2, 0], [0, 2, 0, -2])!;
      expect(k.r).toBeCloseTo(2, 12);
      // 解けても半径の 2 乗が正でなければ null(3 点で x² + y² + Dx + Ey + F の F が大きい形は作れないので、1 点の重なりで確かめる)。
      expect(kasaCircle([1], [1])).toBeNull();
    });
    it('平らな面の点・点が足りない・範囲に合う円が無いときの円筒', () => {
      const rng = mulberry32(41);
      const flat = f64(planePoints([0, 3, 0], [0, -1, 0], 0.5, 0.5, 2000, rng, 0));
      // 法線がそろう(固有値が 0 に近く重なる)と軸が決まらない。
      expect(fitCylinder(flat, 0.01, xorshift(1), DEFAULT_RADIUS_RANGE)).toEqual({ kind: 'none' });
      // 雑音のある平らな面は軸が決まっても円筒の上にならない。
      const noisy = f64(planePoints([0, 3, 0], [0, -1, 0], 0.5, 0.5, 2000, rng));
      const out = fitCylinder(noisy, 0.01, xorshift(1), DEFAULT_RADIUS_RANGE);
      expect(out.kind === 'fit' && isOnCylinder(out.fit, [0, 3, 0], DEFAULT_RADIUS_RANGE)).toBe(false);
      expect(fitCylinder(f64([0, 0, 0], [1, 1, 1]), 0.01, xorshift(1), DEFAULT_RADIUS_RANGE)).toEqual({ kind: 'insufficient' });
      const pipe = f64(cylinderPoints([0, 3, 0], [1, 0, 0], 0.05, PANO, 0.3, 2000, mulberry32(43), 0));
      expect(fitCylinder(pipe, 0.01, xorshift(1), [5, 6])).toEqual({ kind: 'none' });
    });
    it('固有値の分解は対角と回した行列で昇順の値と直交する向きを返す', () => {
      const d = symmetricEigen3([3, 0, 0, 0, 1, 0, 0, 0, 2]);
      expect(d.values).toEqual([1, 2, 3]);
      expect(d.vectors[0]).toEqual([0, 1, 0]);
      // 2 × 2 の回した行列 [[2, 1], [1, 2]] と 5。
      const r = symmetricEigen3([2, 1, 0, 1, 2, 0, 0, 0, 5]);
      r.values.forEach((v, i) => expect(v).toBeCloseTo([1, 3, 5][i]!, 12));
      expect(Math.abs(r.vectors[0][0])).toBeCloseTo(Math.SQRT1_2, 12);
      expect(r.vectors[0][0] * r.vectors[0][1]).toBeLessThan(0);
      const z = symmetricEigen3([0, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(z.values).toEqual([0, 0, 0]);
    });
    it('視線と面・円筒の交わり', () => {
      expect(rayPlane(PANO, [0, 1, 0], [4, 0, 0], [-1, 0, 0])).toBeNull();
      expect(rayPlane(PANO, [-1, 0, 0], [4, 0, 0], [-1, 0, 0])).toBeNull();
      expect(rayPlane(PANO, [1, 0, 0], [4, 0, 0], [-1, 0, 0])).toEqual([4, 0, 0]);
      const fit = { axis: [1, 0, 0] as Vec3Tuple, axisPoint: [0, 3, 0] as Vec3Tuple, radius: 0.1 };
      expect(rayCylinder(PANO, [1, 0, 0], fit)).toBeNull();
      expect(rayCylinder(PANO, [0, 0, 1], fit)).toBeNull();
      expect(rayCylinder(PANO, [0, -1, 0], fit)).toBeNull();
      // 円筒の中から見ると奥の面に当たる。
      const inside = rayCylinder([0, 3, 0], [0, 1, 0], fit)!;
      inside.forEach((v, i) => expect(v).toBeCloseTo([0, 3.1, 0][i]!, 12));
      const front = rayCylinder(PANO, [0, 1, 0], fit)!;
      front.forEach((v, i) => expect(v).toBeCloseTo([0, 2.9, 0][i]!, 12));
    });
    it('視線が面と平行なら当てはまる点の重心を中心にする', () => {
      const rng = mulberry32(47);
      const pts = f64(planePoints([4, 0, 0], [-1, 0, 0], 0.2, 0.1, 100, rng, 0));
      const f = fitPlane(pts, PANO, 0.01, xorshift(1));
      if (!f.fitted) throw new Error('fit');
      const { shape } = buildPlaneShape(pts, pts, PANO, [0, 1, 0], f);
      expect(shape.center).toEqual(f.point);
      expect(shape.fitted).toBe(true);
    });
  });
});

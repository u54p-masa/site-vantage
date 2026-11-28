// shared/plate-frame.ts の面の軸・円筒の軸の向き・開いた格子・矢印と流れの 3D の向き(詳細設計 §16.5.3、機能設計 §15.5・§15.6.5)。
// 期待は本体の式を通さず、手で決めた軸の値と比べる。長さは m、角は度。
import { describe, expect, it } from 'vitest';
import type { CylinderShape, PlaneShape, Vec3Tuple } from '../../src/shared/plate-api.ts';
import {
  VERTICAL_NZ,
  angleGapDeg,
  arrowDirection,
  cross,
  cylinderCoords,
  cylinderExtent,
  cylinderGridPoint,
  cylinderUp,
  dot,
  flowDirection,
  length,
  normalize,
  orientAxis,
  planeAxes,
  planeCoords,
  planeExtent,
  planeGridPoint,
  shapeAxes,
} from '../../src/shared/plate-frame.ts';

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, -Math.log10(eps)));
};

/** UT-1832 の a の壁: n = (0, −1, 0)、中心 (0, 0, 1.5)、パノラマは −y 側。 */
const WALL: PlaneShape = { kind: 'plane', center: [0, 0, 1.5], n: [0, -1, 0], e1: [1, 0, 0], e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true };
/** UT-1833 の円筒: 軸 +x・半径 10 cm、軸は原点を通り、パノラマ (0, −3, 0) から見た手前の面の中心 (0, −0.1, 0)。 */
const PIPE: CylinderShape = {
  kind: 'cylinder',
  center: [0, -0.1, 0],
  n: [0, -1, 0],
  axis: [1, 0, 0],
  axisPoint: [0, 0, 0],
  radius: 0.1,
  tRange: [-0.1, 0.1],
  phiRange: [-Math.PI / 6, Math.PI / 6],
  fitted: true,
};

describe('plate-frame', () => {
  describe('UT-1826 円筒の軸の向きは z・x・y の順の規則で 1 つに決まる', () => {
    const cases: readonly (readonly [Vec3Tuple, Vec3Tuple])[] = [
      [[0, 0, -1], [0, 0, 1]],
      [[0.6, 0, -0.8], [-0.6, 0, 0.8]],
      // |a_z| = 0.7 ちょうどは z の規則(a_z > 0 なのでそのまま)。仕様の期待 (0.71, 0, −0.7) は規則と食い違うので規則に従う(報告済み)。
      [[-0.71, 0, 0.7], [-0.71, 0, 0.7]],
      // 0.7 未満は x の規則。
      [[-0.72, 0, 0.69], [0.72, 0, -0.69]],
      [[-1, 0, 0], [1, 0, 0]],
      [[0, -1, 0], [0, 1, 0]],
      [[1e-10, -1, 0], [-1e-10, 1, 0]],
    ];
    for (const [input, expected] of cases) {
      it(`${input.join(', ')} → ${expected.join(', ')}`, () => {
        close(orientAxis(input), expected, 1e-15);
      });
    }
  });

  describe('UT-1832 平らな面の軸は縦なら上、他はパノラマへの向きの写しで、e1 = e2 × n は鏡にならない', () => {
    it('a. −y 側から見る壁は e2 = +z・e1 = +x で、パノラマから見た右の印が +e1 に写る', () => {
      const pano: Vec3Tuple = [0, -3, 1.5];
      const { e1, e2 } = planeAxes([0, -1, 0], WALL.center, pano);
      close(e2, [0, 0, 1]);
      close(e1, [1, 0, 0]);
      // パノラマから +y を向いて見たときの右は 前 × 上 = (0, 1, 0) × (0, 0, 1) = +x。右へ 10 cm の印。
      const viewRight = cross([0, 1, 0], [0, 0, 1]);
      const mark: Vec3Tuple = [WALL.center[0] + viewRight[0] * 0.1, WALL.center[1], WALL.center[2]];
      const [u, v] = planeCoords({ ...WALL, e1, e2 }, mark);
      expect(u).toBeCloseTo(0.1, 12);
      expect(v).toBeCloseTo(0, 12);
      // w・h は印を含む外接矩形(左下 (−0.1, −0.05)・右上の印 (0.1, 0)・上 (0, 0.05))。
      const pts = [WALL.center[0] - 0.1, 0, 1.45, mark[0], mark[1], mark[2], 0, 0, 1.55];
      const ext = planeExtent(WALL.center, e1, e2, pts);
      expect(ext.w).toBeCloseTo(0.2, 12);
      expect(ext.h).toBeCloseTo(0.1, 12);
      close(ext.u, [-0.1, 0.1]);
      close(ext.v, [-0.05, 0.05]);
    });
    it('b. |n_z| が 0.7071 は縦、0.7072 は縦でない', () => {
      expect(0.7071).toBeLessThan(VERTICAL_NZ);
      expect(0.7072).toBeGreaterThan(VERTICAL_NZ);
      const pano: Vec3Tuple = [0, -3, 0];
      const tilted = (nz: number): Vec3Tuple => [0, -Math.sqrt(1 - nz * nz), nz];
      const v = planeAxes(tilted(0.7071), [0, 0, 0], pano);
      // 縦: e2 は +z の写しで、上を向く。
      close(v.e2, normalize([0, 0.7071 * Math.sqrt(1 - 0.7071 ** 2), 1 - 0.7071 ** 2])!);
      expect(v.e2[2]).toBeGreaterThan(0);
      // 縦でない(上向き): e2 はパノラマから遠ざかる向きの写し(パノラマ (0, −3, 0) → +y の成分を持つ)。
      const n = tilted(0.7072);
      const h = planeAxes(n, [0, 0, 0], pano);
      expect(dot(h.e2, n)).toBeCloseTo(0, 12);
      expect(h.e2[1]).toBeGreaterThan(0);
      expect(dot(h.e2, pano)).toBeLessThan(0);
      close(h.e1, cross(h.e2, n));
    });
    it('c. 床の面(n = +z、パノラマは +x 側)は e2 がパノラマから遠ざかる向き(−x)', () => {
      const n: Vec3Tuple = [0, 0, 1];
      const { e1, e2 } = planeAxes(n, [0, 0, 0], [3, 0, 1.5]);
      close(e2, [-1, 0, 0]);
      close(e1, [0, 1, 0]);
      close(cross(e2, n), e1);
    });
    it('天井の面(n = −z、パノラマは +x 側)は e2 がパノラマへの向き(+x)', () => {
      const { e1, e2 } = planeAxes([0, 0, -1], [0, 0, 2.8], [3, 0, 1.5]);
      close(e2, [1, 0, 0]);
      close(e1, [0, 1, 0]);
    });
  });

  describe('UT-W1012 plate-frame.ts の分岐', () => {
    it('n が +z ちょうどでパノラマが真上(パノラマへの向きが n と平行)なら +x の写しを使い、床なので反す', () => {
      const { e1, e2 } = planeAxes([0, 0, 1], [1, 2, 0], [1, 2, 1.5]);
      close(e2, [-1, 0, 0]);
      close(e1, [0, 1, 0]);
    });
    it('天井でパノラマが真下なら +x の写しをそのまま使う', () => {
      const { e2 } = planeAxes([0, 0, -1], [0, 0, 3], [0, 0, 1.5]);
      close(e2, [1, 0, 0]);
    });
    it('中心とパノラマが重なる(向きが無い)ときも +x の写しを使う', () => {
      const { e2 } = planeAxes([0, 0, 1], [1, 1, 1], [1, 1, 1]);
      close(e2, [-1, 0, 0]);
    });
    it('normalize は長さ 0 で null、他は単位', () => {
      expect(normalize([0, 0, 0])).toBeNull();
      expect(length(normalize([3, 4, 0])!)).toBeCloseTo(1, 15);
    });
    it('angleGapDeg は 0〜180 に収め、負の差と 360 の回りを扱う', () => {
      expect(angleGapDeg(10, 350)).toBe(20);
      expect(angleGapDeg(-30, 0)).toBe(30);
      expect(angleGapDeg(180, 0)).toBe(180);
      expect(angleGapDeg(720, 0)).toBe(0);
    });
    it('平らな面の格子の点と座標が往復する', () => {
      const x = planeGridPoint(WALL, 0.03, -0.02);
      close(x, [0.03, 0, 1.48]);
      close(planeCoords(WALL, x), [0.03, -0.02]);
    });
    it('円筒の中心が軸の上にある(中心の向きが無い)ときは n を中心の向きに使う', () => {
      const degenerate: CylinderShape = { ...PIPE, center: [0.5, 0, 0] };
      const x = cylinderGridPoint(degenerate, 0, 0);
      close(x, [0, -0.1, 0]);
    });
    it('点が無ければ外接矩形と範囲は 0', () => {
      expect(planeExtent([0, 0, 0], [1, 0, 0], [0, 0, 1], [])).toEqual({ w: 0, h: 0, u: [0, 0], v: [0, 0] });
      expect(cylinderExtent(PIPE, new Float64Array())).toEqual({ tRange: [0, 0], phiRange: [0, 0] });
    });
  });

  describe('UT-1833 円筒の開いた格子の右は +a、上は n × a で、範囲は軸の上の位置と角で持つ', () => {
    it('横の配管を −y 側から見る', () => {
      const { right, up } = shapeAxes(PIPE);
      close(right, [1, 0, 0]);
      close(up, [0, 0, 1]);
      close(cylinderUp(PIPE.n, PIPE.axis), [0, 0, 1]);
      // 中心は手前の面の上で、格子の (0, 0) と一致する。
      close(cylinderGridPoint(PIPE, 0, 0), PIPE.center);
      expect(length(PIPE.center) - PIPE.radius).toBeCloseTo(0, 15);
      // 周の正の向き(v > 0)は上(+z)へ進む。
      expect(cylinderGridPoint(PIPE, 0, 0.01)[2]).toBeGreaterThan(0);
      // 軸の向きに 20 cm・周に 60° の範囲の点(格子 11 × 11)。
      const pts: number[] = [];
      for (let i = 0; i <= 10; i++) {
        for (let j = 0; j <= 10; j++) {
          const t = -0.1 + 0.02 * i;
          const phi = -Math.PI / 6 + (Math.PI / 30) * j;
          pts.push(0 + t, -0.1 * Math.cos(phi), 0.1 * Math.sin(phi));
        }
      }
      const ext = cylinderExtent(PIPE, pts);
      expect(ext.tRange[1] - ext.tRange[0]).toBeCloseTo(0.2, 12);
      expect(((ext.phiRange[1] - ext.phiRange[0]) * 180) / Math.PI).toBeCloseTo(60, 9);
      close(ext.phiRange, [-Math.PI / 6, Math.PI / 6]);
      // 格子の点と座標が往復する(v = ρφ)。
      const x = cylinderGridPoint(PIPE, 0.05, 0.1 * 0.3);
      close(cylinderCoords(PIPE, x), [0.05, 0.3]);
    });
  });

  describe('UT-1834 矢印の角度から面の上の 3D の向きを作る', () => {
    const s = Math.SQRT1_2;
    it('平らな面は e1・e2・−e1・−e2・(e1 + e2)/√2', () => {
      const want: readonly Vec3Tuple[] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [s, 0, s]];
      [0, 90, 180, 270, 45].forEach((deg, i) => {
        const d = arrowDirection(WALL, 'one', deg)!;
        close(d, want[i]!);
        expect(length(d)).toBeCloseTo(1, 12);
      });
    });
    it('円筒は a・n × a・−a・−(n × a)・その 45°', () => {
      const want: readonly Vec3Tuple[] = [[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1], [s, 0, s]];
      [0, 90, 180, 270, 45].forEach((deg, i) => {
        const d = arrowDirection(PIPE, 'one', deg)!;
        close(d, want[i]!);
        expect(length(d)).toBeCloseTo(1, 12);
      });
    });
    it('one でない・角度が無い・有限でないときは null', () => {
      expect(arrowDirection(WALL, 'both', 0)).toBeNull();
      expect(arrowDirection(WALL, 'none', 0)).toBeNull();
      expect(arrowDirection(WALL, 'one', undefined)).toBeNull();
      expect(arrowDirection(WALL, 'one', Number.NaN)).toBeNull();
    });
  });

  describe('UT-1835 流れの向きは 0° と 180° の ±30° 以内だけが符号を持つ', () => {
    const a: Vec3Tuple = [0, 0, 1];
    it('kind one の角度', () => {
      for (const deg of [0, 30, 330]) expect(flowDirection(a, 'one', deg)).toEqual({ class: 'one', vector: [0, 0, 1] });
      for (const deg of [150, 180, 210]) expect(flowDirection(a, 'one', deg)).toEqual({ class: 'one', vector: [-0, -0, -1] });
      for (const deg of [31, 329, 149, 211]) expect(flowDirection(a, 'one', deg)).toEqual({ class: 'unknown', vector: null });
    });
    it('both は both、none は absent、unknown は unknown、角度が無い one は unknown', () => {
      expect(flowDirection(a, 'both', 0)).toEqual({ class: 'both', vector: null });
      expect(flowDirection(a, 'none', 0)).toEqual({ class: 'absent', vector: null });
      expect(flowDirection(a, 'unknown', 0)).toEqual({ class: 'unknown', vector: null });
      expect(flowDirection(a, 'one', undefined)).toEqual({ class: 'unknown', vector: null });
      expect(flowDirection(a, 'one', Number.POSITIVE_INFINITY)).toEqual({ class: 'unknown', vector: null });
    });
  });
});

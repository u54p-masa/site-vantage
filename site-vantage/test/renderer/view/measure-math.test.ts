// measure-math.ts(詳細設計 §13.6、式の正は機能設計 §12.5)。
import { describe, expect, it } from 'vitest';
import type { MeasureKind, MeasurePoint, Measurement } from '../../../src/shared/measure.ts';
import { type MeasureValues, computeValues, measureValues } from '../../../src/renderer/view/measure-math.ts';

type P = MeasurePoint;
const v = (kind: MeasureKind, points: P[], width?: number): MeasureValues => computeValues(kind, points, width);
const deg = (r: number) => (r * 180) / Math.PI;
const area = (points: P[]) => v('areaFree', points) as Extract<MeasureValues, { kind: 'area' }>;

describe('measureValues', () => {
  it('UT-1100 点と距離の値(区間ごとと合計、水平距離、高さの差)', () => {
    expect(v('point', [[1.5, -2.25, 3]])).toEqual({ kind: 'point', x: 1.5, y: -2.25, z: 3 });
    expect(v('polyline', [[0, 0, 0], [3, 4, 0], [3, 4, 12]])).toEqual({
      kind: 'distance',
      total: 17,
      horizontal: 5,
      dz: 12,
      segments: [{ length: 5, horizontal: 5, dz: 0 }, { length: 12, horizontal: 0, dz: 12 }],
    });
    expect(v('polyline', [[1, 1, 5], [1, 1, 2]])).toMatchObject({ total: 3, horizontal: 0, dz: -3 });
  });

  it('UT-1101 高さは符号付きの差と絶対値、水平距離、斜めの距離', () => {
    expect(v('orthogonal', [[1, 2, 3], [4, 6, -9]])).toEqual({ kind: 'orthogonal', dz: -12, horizontal: 5, slope: 13 });
    expect(v('orthogonal', [[4, 6, -9], [1, 2, 3]])).toEqual({ kind: 'orthogonal', dz: 12, horizontal: 5, slope: 13 });
  });

  it('UT-1102 角度は 2 点目の角を 0〜180° で返す', () => {
    const at = (p3: P) => (v('angle', [[1, 0, 0], [0, 0, 0], p3]) as { angle: number }).angle;
    expect(at([0, 1, 0])).toBeCloseTo(90, 12);
    expect(at([1, 1, 0])).toBeCloseTo(45, 12);
    expect(at([-2, 0, 0])).toBeCloseTo(180, 12);
    expect(at([3, 0, 0])).toBeCloseTo(0, 12);
    expect(at([0, 0, 2])).toBeCloseTo(90, 12);
  });

  it('UT-1103 面積は Newell の面積、水平に投影した面積、閉じる辺を含む周長', () => {
    const check = (points: P[], a: number, h: number, p: number) => {
      const r = area(points);
      expect(r.reason).toBeUndefined();
      expect(r.area).toBeCloseTo(a, 9);
      expect(r.horizontalArea).toBeCloseTo(h, 9);
      expect(r.perimeter).toBeCloseTo(p, 9);
    };
    const sq: P[] = [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]];
    check(sq, 6, 6, 10);
    check([...sq].reverse(), 6, 6, 10);
    check([[0, 0, 0], [2, 0, 0], [2, 3, 4], [0, 3, 4]], 10, 6, 14);
    check([[0, 0, 0], [2, 0, 0], [2, 0, 3], [0, 0, 3]], 6, 0, 10);
    check([[0, 0, 0], [4, 0, 0], [0, 3, 0]], 6, 6, 12);
    check([[0, 0, 0], [1, 0, 0], [1, 1, 1], [0, 1, 0]], Math.sqrt(6) / 2, 1, 2 + 2 * Math.SQRT2);
  });

  it('UT-1104 円は 3 点を通る円の半径・直径・中心', () => {
    const c = (points: P[]) => v('circle', points) as { radius: number; center: P };
    const check = (points: P[], r: number, center: P) => {
      const got = c(points);
      expect(got.radius).toBeCloseTo(r, 9);
      expect(got.radius * 2).toBeCloseTo(r * 2, 9);
      got.center.forEach((x, i) => expect(x).toBeCloseTo(center[i]!, 9));
    };
    check([[1, 0, 0], [0, 1, 0], [-1, 0, 0]], 1, [0, 0, 0]);
    check([[0, 0, 0], [6, 0, 0], [0, 8, 0]], 5, [3, 4, 0]);
    check([[0, 0, 0], [6, 0, 0], [0, 0, 8]], 5, [3, 0, 4]);
  });

  it('UT-1105 方位角は北(+Y)から東回りで 0 以上 360 未満', () => {
    const az = (p2: P) => v('azimuth', [[0, 0, 0], p2]) as { azimuth: number; horizontal: number };
    expect(az([0, 1, 0]).azimuth).toBe(0);
    expect(az([1, 0, 0]).azimuth).toBeCloseTo(90, 12);
    expect(az([0, -1, 0]).azimuth).toBeCloseTo(180, 12);
    expect(az([-1, 0, 0]).azimuth).toBeCloseTo(270, 12);
    expect(az([-1, 1, 0]).azimuth).toBeCloseTo(315, 12);
    expect(az([3, 4, 10]).azimuth).toBeCloseTo(deg(Math.atan2(3, 4)), 12);
    expect(az([3, 4, 10]).horizontal).toBe(5);
    const g = az([-0, 1, 0]).azimuth;
    expect(Object.is(g, 0)).toBe(true);
    const h = az([-1e-9, 1, 0]).azimuth;
    expect(h).toBeLessThan(360);
    expect(h).toBeGreaterThan(359.99999);
  });

  it('UT-1106 断面の値は線の水平の長さと帯の幅', () => {
    expect(v('section', [[0, 0, 0], [3, 4, 7]], 0.5)).toEqual({ kind: 'section', horizontal: 5, width: 0.5 });
  });

  it('UT-1107 原点から遠い座標でも原点の近くと同じ値になる', () => {
    const cases: [MeasureKind, P[]][] = [
      ['polyline', [[0, 0, 0], [3, 4, 0], [3, 4, 12]]],
      ['angle', [[1, 0, 0], [0, 0, 0], [1, 1, 0]]],
      ['areaFree', [[0, 0, 0], [2, 0, 0], [2, 3, 0], [0, 3, 0]]],
      ['areaFree', [[0, 0, 0], [1, 0, 0], [1, 1, 1], [0, 1, 0]]],
      ['circle', [[0, 0, 0], [6, 0, 0], [0, 8, 0]]],
      ['azimuth', [[0, 0, 0], [3, 4, 10]]],
    ];
    const flat = (x: MeasureValues): number[] =>
      Object.entries(x)
        .filter(([k]) => k !== 'center')
        .flatMap(([, val]) => (typeof val === 'number' ? [val] : Array.isArray(val) ? val.flatMap((s) => Object.values(s as object) as number[]) : []));
    for (const offset of [[99_999_000.123, -99_999_000.456, 1000.5], [400_000.25, 300_000.75, 50]] as const) {
      for (const [kind, points] of cases) {
        const near = flat(v(kind, points));
        const far = flat(v(kind, points.map((p) => [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]] as P)));
        far.forEach((x, i) => expect(Math.abs(x - near[i]!), `${kind} ${i}`).toBeLessThan(1e-6));
      }
      const c = v('circle', [[0, 0, 0], [6, 0, 0], [0, 8, 0]].map((p) => [p[0]! + offset[0], p[1]! + offset[1], p[2]! + offset[2]] as P)) as { center: P };
      expect(Math.abs(c.center[0] - (3 + offset[0]))).toBeLessThan(1e-6);
      expect(Math.abs(c.center[1] - (4 + offset[1]))).toBeLessThan(1e-6);
    }
  });

  it('UT-1108 求められない形は値の代わりに理由を返し、境界の内側は値を返す', () => {
    const angle = (p1: P, p3: P) => v('angle', [p1, [0, 0, 0], p3]) as { angle: number | null; reason?: string };
    expect(angle([0.0009, 0, 0], [0, 1, 0])).toEqual({ kind: 'angle', angle: null, reason: 'overlap' });
    expect(angle([0.001, 0, 0], [0, 1, 0]).angle).toBeCloseTo(90, 9);
    expect(angle([1, 0, 0], [0, 0.0009, 0]).reason).toBe('overlap');
    const az = (p2: P) => v('azimuth', [[0, 0, 0], p2]) as { azimuth: number | null; reason?: string };
    expect(az([0.0009, 0, 5]).reason).toBe('notHorizontal');
    expect(az([0, 0, 5]).reason).toBe('notHorizontal');
    expect(az([0.001, 0, 0]).azimuth).toBeCloseTo(90, 9);
    const sec = (p2: P) => v('section', [[0, 0, 0], p2], 0.5) as { reason?: string };
    expect(sec([0.0099, 0, 0]).reason).toBe('notHorizontal');
    expect(sec([0.01, 0, 0]).reason).toBeUndefined();
    const circle = (points: P[]) => v('circle', points) as { radius: number | null; reason?: string };
    const t = (d: number) => Math.tan((d * Math.PI) / 180);
    expect(circle([[1, 0, 0], [1, t(0.09), 0], [0, 0, 0]]).reason).toBe('collinear');
    expect(circle([[1, 0, 0], [1, t(0.11), 0], [0, 0, 0]]).radius).not.toBeNull();
    expect(circle([[1, 0, 0], [2, 0, 0], [3, 0, 0]])).toEqual({ kind: 'circle', radius: null, center: null, area: null, circumference: null, reason: 'collinear' });
    expect(circle([[1, 0, 0], [1, 0, 0], [0, 0, 0]]).reason).toBe('collinear');
  });

  it('UT-1109 辺が交わる面積は理由を返し、周長は出す', () => {
    const bad = (points: P[], perimeter: number) => {
      const r = area(points);
      expect(r.reason).toBe('selfIntersecting');
      expect(r.area).toBeNull();
      expect(r.horizontalArea).toBeNull();
      expect(r.perimeter).toBeCloseTo(perimeter, 9);
    };
    bad([[0, 0, 0], [2, 0, 0], [0, 2, 0], [2, 2, 0]], 4 + 4 * Math.SQRT2);
    bad([[0, 0, 0], [2, 0, 0], [0, 0, 2], [2, 0, 2]], 4 + 4 * Math.SQRT2);
    bad([[0, 0, 0], [2, 0, 0], [1, 0, 0]], 4);
    const eight: P[] = [[0, 0, 0], [2, 0, 0], [1, 1, 0], [2, 2, 0], [0, 2, 0], [1, 1, 0]];
    expect(area(eight).reason).toBe('selfIntersecting');
    const e = area([[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]);
    expect(e.reason).toBeUndefined();
    expect(e.area).toBeCloseTo(4, 12);
    expect(e.perimeter).toBeCloseTo(8, 12);
  });

  it('UT-W700 measureValues は同じ参照の計測で覚えた結果を返す', () => {
    const m: Measurement = { id: 'a', kind: 'polyline', name: 'a', visible: true, points: [[0, 0, 0], [3, 4, 0]], createdAt: 0 };
    const first = measureValues(m);
    expect(measureValues(m)).toBe(first);
    const other = measureValues({ ...m });
    expect(other).not.toBe(first);
    expect(other).toEqual(first);
  });

  it('UT-W701 辺の交差の判定の分岐(Newell の N が 0・符号の 0 の許し・隣り合う辺)', () => {
    const a = area([[0, 0, 0], [1, 0, 0], [2, 0, 0]]);
    expect(a.reason).toBe('selfIntersecting');
    expect(a.perimeter).toBeCloseTo(4, 12);
    // b. 頂点が隣り合わない辺の上に 1e−13 m だけ離れて載る。
    expect(area([[0, 0, 0], [4, 0, 0], [4, 2, 0], [2, 1e-13, 0], [0, 2, 0]]).reason).toBe('selfIntersecting');
    // c. 凸の四角形。
    expect(area([[0, 0, 0], [3, 0, 0], [4, 2, 0], [0, 3, 0]]).reason).toBeUndefined();
    // d. 隣り合わない辺が一直線上で重なる。
    expect(area([[0, 0, 0], [4, 0, 0], [4, 1, 0], [3, 0, 0], [1, 0, 0]]).reason).toBe('selfIntersecting');
    // e. b の頂点を 1e−9 m 離す。
    expect(area([[0, 0, 0], [4, 0, 0], [4, 2, 0], [2, 1e-9, 0], [0, 2, 0]]).reason).toBeUndefined();
  });
});

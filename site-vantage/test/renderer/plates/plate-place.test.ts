// renderer/plates/plate-place.ts の置かれた場所の判定(詳細設計 §16.5.2、機能設計 §15.3.3)と、shared/plate-group.ts の matchPlace への当て。
// 点は試験の中で作る床・天井・机の層と壁。期待は作った形の高さ・長さと比べる。
import { describe, expect, it } from 'vitest';
import type { CylinderShape, PlaceResult, PlaneShape, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import { matchPlace, type PlaceRule } from '../../../src/shared/plate-group.ts';
import { facingDeg, floorCeiling, isVertical, judgePlace, onWall, placeKind, shapeSize, type PlaceFacts } from '../../../src/renderer/plates/plate-place.ts';
import { f64, mulberry32, SIGMA, gauss, type TestRng } from './plate-scene.ts';

const CENTER: Vec3Tuple = [0, 0, 1.5];

/** 中心の真下・真上の水平の円盤(半径 rMax、rMin より外)に、高さ z の層を count 点。 */
function layer(z: number, count: number, rng: TestRng, sigma = SIGMA, rMin = 0, rMax = 0.45): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const r = rMin + (rMax - rMin) * Math.sqrt(rng());
    const t = rng() * 2 * Math.PI;
    out.push(CENTER[0] + r * Math.cos(t), CENTER[1] + r * Math.sin(t), z + gauss(rng) * sigma);
  }
  return out;
}

/** 壁の面 y = depth の、u(= x)が [u0, u1) の帯に count 点(z は中心の ±0.3 m)。 */
function wall(u0: number, u1: number, count: number, rng: TestRng, depth = 0, sigma = SIGMA): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(u0 + (u1 - u0) * rng(), depth + gauss(rng) * sigma, CENTER[2] + (rng() * 2 - 1) * 0.3);
  return out;
}

const WALL_N: Vec3Tuple = [0, -1, 0];
const WALL_E1: Vec3Tuple = [1, 0, 0];
const PLATE: readonly [number, number] = [-0.1, 0.1];
const RULE: PlaceRule = { facing: 'any', toleranceDeg: 0, floorHeight: null, ceilingMax: null, cylinder: 'any', radius: null, wall: 'any', size: null };
const RESULT: PlaceResult = { facing: 90, floorHeight: null, ceilingDistance: null, onCylinder: false, cylinderRadius: null, onWall: null, size: null, place: 'equipment', unknown: [] };

describe('plate-place', () => {
  describe('UT-1827 床と天井は柱の点の 5% 以上の層の最も低い・高いもので、足りなければ null', () => {
    it('a. 床 0.0・天井 2.8・机 0.9 なら床からの高さ 1.5・天井からの距離 1.3', () => {
      const rng = mulberry32(1);
      const pts = f64(layer(0, 300, rng), layer(2.8, 300, rng), layer(0.9, 200, rng));
      const r = floorCeiling(pts, CENTER);
      expect(Math.abs(r.floorHeight! - 1.5)).toBeLessThan(0.01);
      expect(Math.abs(r.ceilingDistance! - 1.3)).toBeLessThan(0.01);
    });
    it('b. 床の層が柱の 4.9% なら床は机の面(高さ 0.6)、5.0% なら床', () => {
      const rng = mulberry32(2);
      const b = f64(layer(0, 49, rng, 0), layer(0.9, 451, rng), layer(2.8, 500, rng));
      expect(floorCeiling(b, CENTER).floorHeight!).toBeCloseTo(0.6, 2);
      const ok = f64(layer(0, 50, rng, 0), layer(0.9, 450, rng), layer(2.8, 500, rng));
      expect(floorCeiling(ok, CENTER).floorHeight!).toBeCloseTo(1.5, 9);
    });
    it('c. 柱の点が 49 なら null で、unknown に名前が残る(50 なら求まる)', () => {
      const rng = mulberry32(3);
      const c = f64(layer(0, 25, rng), layer(2.8, 24, rng));
      expect(floorCeiling(c, CENTER)).toEqual({ floorHeight: null, ceilingDistance: null });
      const r = judgePlace({ shape: wallShape(), fitted: true, onCylinder: false, cylinderRadius: null, points: c, uRange: PLATE });
      expect(r.unknown).toEqual(expect.arrayContaining(['floorHeight', 'ceilingDistance']));
      expect(floorCeiling(f64(layer(0, 25, rng), layer(2.8, 25, rng)), CENTER).floorHeight).not.toBeNull();
    });
    it('d. 柱の外(水平 0.51 m)にだけ床があれば床は null(天井は求まる)', () => {
      const rng = mulberry32(4);
      const d = f64(layer(0, 300, rng, SIGMA, 0.51, 0.7), layer(2.8, 300, rng));
      const r = floorCeiling(d, CENTER);
      expect(r.floorHeight).toBeNull();
      expect(Math.abs(r.ceilingDistance! - 1.3)).toBeLessThan(0.01);
    });
  });

  describe('UT-1828 壁の上は縦の面の左右それぞれに 0.3 m 以上の点の広がりがあるときだけ', () => {
    const plate = (rng: TestRng): number[] => wall(-0.1, 0.1, 100, rng);
    it('a. 左右に 0.5 m の壁は壁の上', () => {
      const rng = mulberry32(5);
      const pts = f64(plate(rng), wall(-0.6, -0.1, 600, rng), wall(0.1, 0.6, 600, rng));
      expect(onWall(pts, CENTER, WALL_N, WALL_E1, PLATE)).toBe(true);
    });
    it('b. 右だけの壁は壁でない', () => {
      const rng = mulberry32(6);
      expect(onWall(f64(plate(rng), wall(0.1, 0.6, 600, rng)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(false);
    });
    it('c. 左右に 0.3 m(区間ちょうど 6)は壁の上、d. 0.25 m は壁でない', () => {
      const rng = mulberry32(7);
      expect(onWall(f64(wall(-0.4, -0.1, 360, rng), wall(0.1, 0.4, 360, rng)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(true);
      expect(onWall(f64(wall(-0.35, -0.1, 300, rng), wall(0.1, 0.35, 300, rng)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(false);
    });
    it('e. 左右の壁が面から 2.5 cm 奥なら壁でない(1.5 cm なら壁の上)', () => {
      const rng = mulberry32(8);
      expect(onWall(f64(wall(-0.6, -0.1, 600, rng, 0.025, 0), wall(0.1, 0.6, 600, rng, 0.025, 0)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(false);
      expect(onWall(f64(wall(-0.6, -0.1, 600, rng, 0.015, 0), wall(0.1, 0.6, 600, rng, 0.015, 0)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(true);
    });
    it('f. 床の面で周りに床があっても、縦でないので壁でない', () => {
      const rng = mulberry32(9);
      const floor: PlaneShape = { kind: 'plane', center: [0, 0, 0], n: [0, 0, 1], e1: [0, 1, 0], e2: [-1, 0, 0], w: 0.2, h: 0.2, fitted: true };
      const pts: number[] = [];
      for (let i = 0; i < 2000; i++) pts.push((rng() * 2 - 1) * 0.7, (rng() * 2 - 1) * 0.7, gauss(rng) * SIGMA);
      const r = judgePlace({ shape: floor, fitted: true, onCylinder: false, cylinderRadius: null, points: f64(pts), uRange: PLATE });
      expect(r.onWall).toBe(false);
      expect(r.facing).toBeCloseTo(0, 9);
    });
    it('g. 5 cm の区間に 2 点ずつの疎な壁は壁でない(3 点ずつなら壁の上)', () => {
      const sparse = (k: number): number[] => {
        const out: number[] = [];
        for (let b = 0; b < 10; b++) {
          for (let j = 0; j < k; j++) {
            const u = 0.1 + b * 0.05 + 0.01 + j * 0.01;
            out.push(u, 0, 1.5, -u, 0, 1.5);
          }
        }
        return out;
      };
      expect(onWall(f64(sparse(2)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(false);
      expect(onWall(f64(sparse(3)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(true);
    });
    it('中心から 0.75 m より遠い点は数えない', () => {
      const rng = mulberry32(10);
      expect(onWall(f64(wall(-1.4, -0.8, 600, rng), wall(0.8, 1.4, 600, rng)), CENTER, WALL_N, WALL_E1, PLATE)).toBe(false);
    });
  });

  describe('UT-1829 面の向きの判定は許す角の両端を含み、円筒の上なら問わない', () => {
    /** +z からの角 deg の法線(x-z 面)。 */
    const normalAt = (deg: number): Vec3Tuple => [Math.sin((deg * Math.PI) / 180), 0, Math.cos((deg * Math.PI) / 180)];
    const match = (facing: PlaceRule['facing'], tol: number, deg: number, onCylinder = false): boolean =>
      matchPlace([{ ...RULE, facing, toleranceDeg: tol }], { ...RESULT, facing: facingDeg(normalAt(deg)), onCylinder }).match;
    it('許す角 15° の上向き・下向き', () => {
      expect(facingDeg(normalAt(15))).toBeCloseTo(15, 12);
      expect(match('up', 15, 15)).toBe(true);
      expect(match('up', 15, 15.1)).toBe(false);
      expect(match('down', 15, 165)).toBe(true);
      expect(match('down', 15, 164.9)).toBe(false);
    });
    it('許す角 20° の縦', () => {
      expect(match('vertical', 20, 70)).toBe(true);
      expect(match('vertical', 20, 110)).toBe(true);
      expect(match('vertical', 20, 69.9)).toBe(false);
      expect(match('vertical', 20, 110.1)).toBe(false);
    });
    it('円筒の上で法線が水平なら上向きの規則の向きの条件を通る', () => {
      expect(match('up', 15, 90)).toBe(false);
      expect(match('up', 15, 90, true)).toBe(true);
    });
    it('facingDeg は丸めで ±1 を超えても角にする', () => {
      expect(facingDeg([0, 0, 1 + 1e-12])).toBe(0);
      expect(facingDeg([0, 0, -1 - 1e-12])).toBe(180);
    });
  });

  describe('UT-1830 置かれた場所の区分は配管・床・天井・壁・機器の順に決まる', () => {
    const base: PlaceFacts = { onCylinder: false, normal: [0, -1, 0], floorHeight: 1.5, ceilingDistance: 1.3, onWall: false };
    it('a〜h', () => {
      expect(placeKind({ ...base, onCylinder: true })).toBe('pipe');
      expect(placeKind({ ...base, normal: [0, 0, 1], floorHeight: 0.05 })).toBe('floor');
      expect(placeKind({ ...base, normal: [0, 0, 1], floorHeight: 0.06 })).toBe('equipment');
      expect(placeKind({ ...base, normal: [0, 0, -1] })).toBe('ceiling');
      expect(placeKind({ ...base, ceilingDistance: 1.0 })).toBe('ceiling');
      expect(placeKind({ ...base, onWall: true })).toBe('wall');
      expect(placeKind(base)).toBe('equipment');
      expect(placeKind({ ...base, normal: null })).toBe('unknown');
    });
    it('上向きで床が求まらなければ機器、縦の面は床からの高さが小さくても床でない', () => {
      expect(placeKind({ ...base, normal: [0, 0, 1], floorHeight: null, ceilingDistance: null })).toBe('equipment');
      expect(placeKind({ ...base, floorHeight: 0.01 })).toBe('equipment');
    });
  });

  describe('UT-W1011 plate-place.ts の分岐', () => {
    it('柱の点が中心より上だけなら床が null、下だけなら天井が null、密な層が 1 つ', () => {
      const rng = mulberry32(11);
      expect(floorCeiling(f64(layer(2.8, 100, rng, 0)), CENTER)).toEqual({ floorHeight: null, ceilingDistance: expect.closeTo(1.3, 9) });
      expect(floorCeiling(f64(layer(0, 100, rng, 0)), CENTER)).toEqual({ floorHeight: expect.closeTo(1.5, 9), ceilingDistance: null });
    });
    it('中心の高さちょうどの層は床にも天井にもしない', () => {
      const rng = mulberry32(12);
      expect(floorCeiling(f64(layer(1.5, 100, rng, 0)), CENTER)).toEqual({ floorHeight: null, ceilingDistance: null });
    });
    it('面を求められず円筒でもない写りは、向き・壁・大きさを null にして unknown に残す', () => {
      const rng = mulberry32(13);
      const r = judgePlace({ shape: { ...wallShape(), fitted: false }, fitted: false, onCylinder: false, cylinderRadius: null, points: f64(layer(0, 100, rng)), uRange: PLATE });
      expect(r).toMatchObject({ facing: null, onWall: null, size: null, place: 'unknown', onCylinder: false, cylinderRadius: null });
      expect(r.unknown).toEqual(['plane', 'facing', 'ceilingDistance', 'wall', 'size']);
    });
    it('円筒の上は面を求められなくても向きと大きさを持ち、半径を返す', () => {
      const pipe: CylinderShape = {
        kind: 'cylinder', center: [0, -0.1, 1.5], n: [0, -1, 0], axis: [1, 0, 0], axisPoint: [0, 0, 1.5], radius: 0.1, tRange: [-0.1, 0.1], phiRange: [-0.5, 0.5], fitted: true,
      };
      const r = judgePlace({ shape: pipe, fitted: false, onCylinder: true, cylinderRadius: 0.1, points: new Float64Array(), uRange: PLATE });
      expect(r).toMatchObject({ facing: 90, onCylinder: true, cylinderRadius: 0.1, onWall: false, place: 'pipe' });
      expect(r.size).toBeCloseTo(0.2, 12);
      expect(shapeSize({ ...pipe, tRange: [0, 0.05] })).toBeCloseTo(0.1, 12);
      expect(r.unknown).toEqual(['floorHeight', 'ceilingDistance']);
    });
    it('円筒の当てはめを判定できなければ cylinder を unknown に残す', () => {
      const r = judgePlace({ shape: wallShape(), fitted: true, onCylinder: null, cylinderRadius: null, points: new Float64Array(), uRange: PLATE });
      expect(r.onCylinder).toBeNull();
      expect(r.unknown).toContain('cylinder');
      expect(r.size).toBe(0.2);
      expect(isVertical(WALL_N)).toBe(true);
    });
  });
});

function wallShape(): PlaneShape {
  return { kind: 'plane', center: CENTER, n: WALL_N, e1: WALL_E1, e2: [0, 0, 1], w: 0.2, h: 0.1, fitted: true };
}

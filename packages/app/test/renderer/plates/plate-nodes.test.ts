// renderer/plates/plate-nodes.ts の視線の円錐とノードの判定(詳細設計 §16.5.1、機能設計 §15.5.1)。
// 角の範囲は経度・緯度から画素へ試験の中で直し、期待は球面の余弦定理で手で求める。
import { describe, expect, it } from 'vitest';
import { EQUIRECT_HEIGHT as H, EQUIRECT_WIDTH as W } from '../../../src/shared/pano-geometry.ts';
import type { AngularBox, QuatTuple, Vec3Tuple } from '../../../src/shared/plate-api.ts';
import { CONE_MARGIN_DEG, angleBetween, coneFilter, sphereMeetsCone, viewCone, type ViewCone } from '../../../src/renderer/plates/plate-nodes.ts';

const DEG = Math.PI / 180;
const IDENTITY: QuatTuple = [1, 0, 0, 0];
const ORIGIN: Vec3Tuple = [0, 0, 0];
/** 経度(度)→ 画素の x(equirectDirection の逆)。 */
const xOf = (lon: number): number => ((180 - lon) / 360) * W;
const yOf = (lat: number): number => ((90 - lat) / 180) * H;
const dirOf = (lon: number, lat: number): Vec3Tuple => [Math.cos(lat * DEG) * Math.cos(lon * DEG), Math.cos(lat * DEG) * Math.sin(lon * DEG), Math.sin(lat * DEG)];
/** 球面の余弦定理による 2 方向の角(度)。 */
const sphAngle = (lon1: number, lat1: number, lon2: number, lat2: number): number =>
  Math.acos(Math.sin(lat1 * DEG) * Math.sin(lat2 * DEG) + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.cos((lon1 - lon2) * DEG)) / DEG;
/** 経度 lonA〜lonB(lonA の画素の x が小さい側)・緯度 latLo〜latHi の範囲。 */
const box = (lonHi: number, lonLo: number, latLo: number, latHi: number): AngularBox => ({ x0: xOf(lonHi), x1: xOf(lonLo), y0: yOf(latHi), y1: yOf(latLo) });

describe('plate-nodes', () => {
  describe('UT-1820 視線の円錐は写りの角の範囲の中心を軸に、隅と辺の中点の最大の角に 2° を足す', () => {
    /** 中心 (lonC, latC) から 4 隅と辺の中点までの最大の角(度)。 */
    const expectedHalf = (lons: readonly [number, number], lats: readonly [number, number], lonC: number, latC: number): number => {
      const lm = (lons[0] + lons[1]) / 2;
      const am = (lats[0] + lats[1]) / 2;
      const probes = [
        [lons[0], lats[0]], [lons[1], lats[0]], [lons[0], lats[1]], [lons[1], lats[1]],
        [lm, lats[0]], [lm, lats[1]], [lons[0], am], [lons[1], am],
      ];
      return Math.max(...probes.map(([lo, la]) => sphAngle(lonC, latC, lo!, la!))) + CONE_MARGIN_DEG;
    };
    it('a. 経度 10〜20°・緯度 0〜10°', () => {
      const c = viewCone(box(20, 10, 0, 10), ORIGIN, IDENTITY, 8);
      const want = dirOf(15, 5);
      c.axis.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
      expect(c.halfAngleRad / DEG).toBeCloseTo(expectedHalf([10, 20], [0, 10], 15, 5), 9);
      expect(c.radius).toBe(8);
      expect(c.apex).toEqual(ORIGIN);
    });
    it('b. 経度 350〜10°(0° をまたぐ)と、画素の継ぎ目(経度 180°)をまたぐ 170〜190°', () => {
      const c = viewCone(box(10, -10, 0, 10), ORIGIN, IDENTITY, 8);
      const want = dirOf(0, 5);
      c.axis.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 9));
      expect(c.halfAngleRad / DEG).toBeCloseTo(expectedHalf([-10, 10], [0, 10], 0, 5), 9);
      // 継ぎ目: x0 = 経度 190°(= −170°)の画素より小さい x として、x1 が 4,096 を超える形。
      const fixed: AngularBox = { x0: xOf(190) + W, x1: xOf(170) + W, y0: yOf(10), y1: yOf(0) };
      expect(fixed.x0).toBeLessThan(W);
      expect(fixed.x1).toBeGreaterThan(W);
      const s = viewCone(fixed, ORIGIN, IDENTITY, 8);
      const ws = dirOf(180, 5);
      s.axis.forEach((v, i) => expect(v).toBeCloseTo(ws[i]!, 9));
      expect(s.halfAngleRad / DEG).toBeCloseTo(expectedHalf([170, 190], [0, 10], 180, 5), 9);
    });
    it('c. 緯度 80〜90°(北の極にかかる)は軸が真上、南の極にかかれば真下', () => {
      const c = viewCone(box(20, 10, 80, 90), ORIGIN, IDENTITY, 8);
      expect(c.axis).toEqual([0, 0, 1]);
      expect(c.halfAngleRad / DEG).toBeCloseTo(10 + CONE_MARGIN_DEG, 9);
      const s = viewCone(box(20, 10, -90, -85), ORIGIN, IDENTITY, 8);
      s.axis.forEach((v, i) => expect(v).toBeCloseTo([0, 0, -1][i]!, 12));
      expect(s.halfAngleRad / DEG).toBeCloseTo(5 + CONE_MARGIN_DEG, 9);
    });
    it('パノラマの向き q で軸をサイトへ回す(z 軸まわり 90°)', () => {
      const q: QuatTuple = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
      const c = viewCone(box(10, -10, -5, 5), [1, 2, 3], q, 8);
      // 局所の +x は回して +y。
      c.axis.forEach((v, i) => expect(v).toBeCloseTo([0, 1, 0][i]!, 12));
      expect(c.apex).toEqual([1, 2, 3]);
    });
    it('半角は 180° で頭打ち', () => {
      const c = viewCone({ x0: 0, x1: W, y0: 0, y1: H }, ORIGIN, IDENTITY, 8);
      expect(c.halfAngleRad).toBe(Math.PI);
    });
  });

  describe('UT-1821 ノードの判定は球と円錐の両方に交わる外接球だけを通し、境では読む側に倒す', () => {
    const cone: ViewCone = { apex: ORIGIN, axis: [1, 0, 0], halfAngleRad: 10 * DEG, radius: 8 };
    const R = 0.5;
    /** 軸から角 a(rad)・距離 d の外接球の中心。 */
    const at = (a: number, d: number): Vec3Tuple => [d * Math.cos(a), d * Math.sin(a), 0];
    it('a. 軸の上の 5 m は通る', () => {
      expect(sphereMeetsCone(cone, [5, 0, 0], R)).toBe(true);
    });
    it('b. 10° + asin(R/d) ちょうどは通り、c. その外へ 0.1° は通らない', () => {
      const d = 5;
      const edge = 10 * DEG + Math.asin(R / d);
      expect(sphereMeetsCone(cone, at(edge, d), R)).toBe(true);
      expect(sphereMeetsCone(cone, at(edge + 0.1 * DEG, d), R)).toBe(false);
    });
    it('d. 距離 r + R ちょうどは通り、e. その外へ 1 cm は通らない', () => {
      expect(sphereMeetsCone(cone, [8 + R, 0, 0], R)).toBe(true);
      expect(sphereMeetsCone(cone, [8 + R + 0.01, 0, 0], R)).toBe(false);
    });
    it('f. パノラマの位置を含む外接球は向きを問わず通る(UT-W1014 の半径が距離より大きい)', () => {
      expect(sphereMeetsCone(cone, [-0.3, 0, 0], R)).toBe(true);
      expect(sphereMeetsCone(cone, [-0.3, 0, 0], 0.2)).toBe(false);
    });
    it('coneFilter は箱の外接球がどれかの円錐と交われば 1、どれとも交わらなければ null', () => {
      const back: ViewCone = { ...cone, axis: [-1, 0, 0] };
      const ahead = { min: [4.5, -0.5, -0.5] as const, max: [5.5, 0.5, 0.5] as const };
      const behind = { min: [-5.5, -0.5, -0.5] as const, max: [-4.5, 0.5, 0.5] as const };
      expect(coneFilter([cone])(ahead, 0)).toBe(1);
      expect(coneFilter([cone])(behind, 0)).toBeNull();
      expect(coneFilter([cone, back])(behind, 0)).toBe(1);
      expect(coneFilter([])(ahead, 0)).toBeNull();
    });
    it('angleBetween は小さい角も精度を保つ', () => {
      expect(angleBetween([1, 0, 0], [Math.cos(1e-8), Math.sin(1e-8), 0])).toBeCloseTo(1e-8, 20);
    });
  });
});

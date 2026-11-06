// 「全体を表示」で箱を今の向きのまま画面にちょうど収める視点(詳細設計 §5.6.1)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type CloudCamera, projectToScreen } from '../../../src/renderer/view/cloud-camera.ts';
import { cropCorners } from '../../../src/renderer/view/crop-box.ts';
import { FIT_BOX_MIN_HEIGHT_M, FIT_MARGIN, boxCorners, cornersCenter, fitBoxDistance, fitBoxOrthoHeight, fitBoxView, fitOrbitState } from '../../../src/renderer/view/fit-box.ts';
import { ORBIT_FREE_PITCH_MAX, type OrbitState } from '../../../src/renderer/view/orbit-camera.ts';
import { FIT_NEAR_M } from '../../../src/renderer/view/site-fit.ts';

const W = 1600;
const H = 900;
const CUBE = boxCorners({ min: [-1, -1, -1], max: [1, 1, 1] });
/** 正面・斜め・真上(トップの固定と同じ −89.9°)。 */
const VIEWS: readonly { readonly name: string; readonly yaw: number; readonly pitch: number }[] = [
  { name: '正面', yaw: 0, pitch: 0 },
  { name: '斜め', yaw: 30, pitch: -35 },
  { name: '真上', yaw: 90, pitch: -89.9 },
];

/** 写した頂点の画面の正規化座標(−1〜1)の |x| と |y| の最大と、最小の奥行き。 */
function spread(corners: readonly Vec3[], cam: CloudCamera, width: number, height: number): { readonly x: number; readonly y: number; readonly depth: number } {
  let x = 0;
  let y = 0;
  let depth = Infinity;
  for (const p of corners) {
    const s = projectToScreen(cam, p, width, height);
    x = Math.max(x, Math.abs((s.x / width) * 2 - 1));
    y = Math.max(y, Math.abs((s.y / height) * 2 - 1));
    depth = Math.min(depth, s.depth);
  }
  return { x, y, depth };
}

describe('UT-271 fitBoxDistance は 8 頂点の立方体を正面・斜め・真上から、写した頂点の最大が画面の端から 2 % の所に来る距離で収める', () => {
  for (const v of VIEWS) {
    for (const aspect of [W / H, 0.5]) {
      it(`${v.name}・縦横比 ${aspect.toFixed(2)}`, () => {
        const cam: CloudCamera = { position: [0, 0, 0], yaw: v.yaw, pitch: v.pitch, fov: 60 };
        const f = fitBoxView(CUBE, cam, aspect, false);
        expect(f.distance).toBeCloseTo(fitBoxDistance(CUBE, cam, aspect, 60), 12);
        const s = spread(CUBE, f.camera, 1000 * aspect, 1000);
        // どれも画面の中で、縦か横のどちらかがちょうど 1 − 2 %。
        expect(s.x).toBeLessThanOrEqual(1 - FIT_MARGIN + 1e-9);
        expect(s.y).toBeLessThanOrEqual(1 - FIT_MARGIN + 1e-9);
        expect(Math.max(s.x, s.y)).toBeCloseTo(1 - FIT_MARGIN, 9);
        expect(s.depth).toBeGreaterThan(0);
        // 向きは変えない。
        expect([f.camera.yaw, f.camera.pitch, f.camera.fov]).toEqual([v.yaw, v.pitch, 60]);
      });
    }
  }
  it('外接球で収める距離(√3 ÷ sin(半画角))より近い', () => {
    const cam: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };
    expect(fitBoxDistance(CUBE, cam, W / H, 60)).toBeLessThan(Math.sqrt(3) / Math.sin(Math.PI / 6));
  });
});

describe('UT-272 fitBoxOrthoHeight は注視点を箱の中心にして、写した頂点の縦の広がりと横の広がり ÷ 縦横比の大きいほうを画面の 98 % に収める', () => {
  for (const v of VIEWS) {
    for (const aspect of [W / H, 0.5]) {
      it(`${v.name}・縦横比 ${aspect.toFixed(2)}`, () => {
        const cam: CloudCamera = { position: [5, 5, 5], yaw: v.yaw, pitch: v.pitch, fov: 60 };
        const f = fitBoxView(CUBE, cam, aspect, true);
        expect(f.orthoHeight).toBeCloseTo(fitBoxOrthoHeight(CUBE, cam, aspect), 12);
        // 見える高さはオービットの式 2 × 距離 × tan(画角 ÷ 2) と同じになる距離。
        expect(2 * f.distance * Math.tan(Math.PI / 6)).toBeCloseTo(f.orthoHeight!, 9);
        const s = spread(CUBE, { ...f.camera, orthoHeight: f.orthoHeight! }, 1000 * aspect, 1000);
        expect(Math.max(s.x, s.y)).toBeCloseTo(1 - FIT_MARGIN, 9);
        expect(s.x).toBeLessThanOrEqual(1 - FIT_MARGIN + 1e-9);
        expect(s.y).toBeLessThanOrEqual(1 - FIT_MARGIN + 1e-9);
      });
    }
  }
});

describe('UT-273 箱が潰れていても近平面より手前にせず、見える高さを 0 にしない。回ったクロップの箱の頂点も収める', () => {
  it('a. 1 点の箱 b. 頂点が無い c. 平行投影の 1 点 d. 回ったクロップの箱', () => {
    const cam: CloudCamera = { position: [0, 0, 0], yaw: 10, pitch: -20, fov: 60 };
    const point = boxCorners({ min: [3, 4, 5], max: [3, 4, 5] });
    expect(fitBoxDistance(point, cam, 2, 60)).toBeCloseTo(FIT_NEAR_M, 12);
    expect(fitBoxDistance([], cam, 2, 60)).toBe(FIT_NEAR_M);
    expect(fitBoxOrthoHeight(point, cam, 2)).toBe(FIT_BOX_MIN_HEIGHT_M);
    const crop = cropCorners({ center: [10, 20, 1.5], size: [8, 2, 3], yaw: 0.7 });
    const f = fitBoxView(crop, cam, 2, false);
    expect(f.center.map((v) => +v.toFixed(9))).toEqual([10, 20, 1.5]);
    const s = spread(crop, f.camera, 800, 400);
    expect(Math.max(s.x, s.y)).toBeCloseTo(1 - FIT_MARGIN, 9);
    expect(s.depth).toBeGreaterThanOrEqual(FIT_NEAR_M - 1e-9);
  });
  it('e. 視点が箱に食い込む近さ(視線の向きに長い箱)は、最も手前の頂点を近平面に置く', () => {
    const cam: CloudCamera = { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60 };
    const long = boxCorners({ min: [-100, -0.01, -0.01], max: [100, 0.01, 0.01] });
    const d = fitBoxDistance(long, cam, 2, 60);
    expect(d).toBeCloseTo(100 + FIT_NEAR_M, 9);
  });
});

describe('UT-274 fitOrbitState は注視点と距離だけを替え、普段のオービットへ戻すのは見下ろす下からも見られるオービットだけ', () => {
  const base: OrbitState = { target: [0, 0, 0], distance: 3, yaw: 120, pitch: -35, fov: 60 };
  const f = fitBoxView(CUBE, { position: [0, 0, 0], yaw: 120, pitch: -35, fov: 60 }, 2, false);
  it('a. 普段のオービット b. 見下ろす下からも見られるオービット c. 見上げる d. クロップのオービット', () => {
    expect(fitOrbitState(base, f, false)).toEqual({ ...base, target: f.center, distance: f.distance });
    expect(fitOrbitState({ ...base, pitchMax: ORBIT_FREE_PITCH_MAX }, f, false)).toEqual({ ...base, target: f.center, distance: f.distance });
    expect(fitOrbitState({ ...base, pitch: 30, pitchMax: ORBIT_FREE_PITCH_MAX }, f, false).pitchMax).toBe(ORBIT_FREE_PITCH_MAX);
    expect(fitOrbitState({ ...base, pitchMax: ORBIT_FREE_PITCH_MAX }, f, true).pitchMax).toBe(ORBIT_FREE_PITCH_MAX);
  });
});

describe('UT-275 boxCorners は軸に沿う箱の 8 頂点、cornersCenter は重心、fitBoxView の視点は 注視点 − 視線 × 距離', () => {
  it('頂点・重心・視点', () => {
    const c = boxCorners({ min: [0, 1, 2], max: [4, 5, 6] });
    expect(c).toHaveLength(8);
    expect(new Set(c.map((p) => p.join(','))).size).toBe(8);
    expect(cornersCenter(c)).toEqual([2, 3, 4]);
    const f = fitBoxView(c, { position: [0, 0, 0], yaw: 0, pitch: 0, fov: 60, orthoHeight: 5 }, 1, false);
    expect(f.camera.position.map((v) => +v.toFixed(9))).toEqual([2 - f.distance, 3, 4].map((v) => +v.toFixed(9)));
    expect(f.camera.orthoHeight).toBeUndefined();
    expect(f.orthoHeight).toBeNull();
  });
});

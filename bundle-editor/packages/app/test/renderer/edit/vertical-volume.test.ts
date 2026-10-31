// 垂直のボリュームの置き方と面の回転(詳細設計 §4.56・§4.57・§4.59。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1180〜UT-1183・UT-1190・UT-1197)。
// 期待は frame.ts を通さず、機能設計 §2.29・§3.10 の式を試験の中で書いた値で持つ。
import { describe, expect, it } from 'vitest';
import type { Vec3, Volume } from '@bundle-editor/core/geometry';
import { volumeCamera } from '../../../src/renderer/edit/mask-list.ts';
import {
  MIN_PLANE_SPAN,
  MIN_VERTICAL_RISE,
  releaseVertical,
  rotateVerticalVolume,
  startVertical,
  verticalDraftFigure,
  verticalPlaneOf,
  volumeFacing,
  type VerticalDraft,
  type VerticalPlacement,
} from '../../../src/renderer/edit/vertical-volume.ts';
import { C, horizontal, near, P1, P2, V1, withPlane } from './vertical-fixtures.ts';

const placed = (r: ReturnType<typeof verticalPlaneOf>): VerticalPlacement => {
  if (typeof r === 'string') throw new Error(r);
  return r;
};
/** UT-1180 の a。 */
const A = { plane: { origin: [1, 0], headingDeg: 0 }, shape: { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1 };

describe('UT-1180 2 点からの面は 2 点の水平の向きで、カメラが手前(w > 0)になるよう向きを 180° 回し、w = 0 ちょうどは回さない', () => {
  it('UT-1180 1〜3. a〜d', () => {
    expect(placed(verticalPlaneOf(P1, P2, C))).toEqual(A);
    expect(placed(verticalPlaneOf(P1, P2, [1, 3, 1.5]))).toEqual({ ...A, plane: { origin: [1, 0], headingDeg: 180 } });
    expect(placed(verticalPlaneOf(P1, P2, [5, 0, 1.5]))).toEqual(A);
    const d = placed(verticalPlaneOf([0, 0, 1], [0, 2, 2], [3, 1, 1.5]));
    expect([d.plane, d.shape]).toEqual([
      { origin: [0, 1], headingDeg: 90 },
      { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 },
    ]);
  });

  it('UT-1180 4・5. e(向きの逆な 2 点)と f(45°)', () => {
    const e = placed(verticalPlaneOf(P2, P1, C));
    expect(Math.abs(e.plane.headingDeg)).toBeLessThanOrEqual(1e-9);
    expect([e.plane.origin, e.shape, e.zBottom, e.zTop]).toEqual([A.plane.origin, A.shape, A.zBottom, A.zTop]);
    const f = placed(verticalPlaneOf([0, 0, 0], [1, 1, 1], [1, 0, 0.5]));
    expect(Math.abs(f.plane.headingDeg - 45)).toBeLessThanOrEqual(1e-9);
    expect(f.plane.origin).toEqual([0.5, 0.5]);
    expect(Math.abs(f.shape.width - Math.SQRT2)).toBeLessThanOrEqual(1e-9);
    expect([f.shape.depth, f.shape.center]).toEqual([1, [0, 0.5]]);
  });
});

describe('UT-1181 小さすぎる形は水平の距離 0.1 m 未満が verticalStacked、高さの差 0.05 m 未満が verticalFlat で、下限ちょうどは受け付け、両方なら verticalStacked', () => {
  it('UT-1181 1〜3', () => {
    const p1: Vec3 = [0, 0, 0];
    expect(placed(verticalPlaneOf(p1, [0.1, 0, 1], C)).shape.width).toBe(0.1);
    expect(placed(verticalPlaneOf(p1, [1, 0, 0.05], C)).shape.depth).toBe(0.05);
    expect([verticalPlaneOf(p1, [0.099, 0, 1], C), verticalPlaneOf(p1, [0.05, 0, 0.01], C), verticalPlaneOf(p1, [0, 0, 1], C)]).toEqual(['verticalStacked', 'verticalStacked', 'verticalStacked']);
    expect(verticalPlaneOf(p1, [1, 0, 0.049], C)).toBe('verticalFlat');
    expect([MIN_PLANE_SPAN, MIN_VERTICAL_RISE]).toEqual([0.1, 0.05]);
  });
});

describe('UT-1182 垂直の下書きの離した時の遷移: 押しているときはクリック・点なし・小さすぎるで理由なしの armed、armed では理由つきで待ち、それ以外は置く', () => {
  const pressed = startVertical(P1);
  const armed: VerticalDraft = { ...pressed, phase: 'armed' };
  it('UT-1182 1〜3', () => {
    for (const [current, click] of [
      [P2, true],
      [null, false],
      [[0.05, 0, 2], false],
    ] as const) {
      const r = releaseVertical(pressed, current, click, C);
      expect(r.kind === 'armed' ? [r.kind, r.reason, r.draft.start, r.draft.phase] : r).toEqual(['armed', null, P1, 'armed']);
    }
    const reasons = ([[null], [[0.05, 0, 2]], [[2, 0, 1.01]]] as const).map(([current]) => {
      const r = releaseVertical(armed, current, false, C);
      return r.kind === 'armed' ? [r.reason, r.draft.start] : r;
    });
    expect(reasons).toEqual([
      ['noPoint', P1],
      ['verticalStacked', P1],
      ['verticalFlat', P1],
    ]);
    for (const [draft, click] of [
      [pressed, false],
      [armed, true],
    ] as const) {
      const r = releaseVertical(draft, P2, click, C);
      expect(r.kind === 'placed' ? r.placement : r).toEqual(A);
    }
  });
});

describe('UT-1183 置いている途中の図形は 1 つ目の角とカーソルの下の点の面の上の矩形の 4 隅で、点が無ければ角の点だけ、小さすぎれば invalid', () => {
  const armed: VerticalDraft = { kind: 'vertical', phase: 'armed', start: P1, current: null };
  it('UT-1183 1〜3', () => {
    const a = verticalDraftFigure(armed, P2, C);
    expect(a.points).toEqual([P1]);
    expect(a.dashed).toHaveLength(1);
    const ring = a.dashed[0]!;
    const want: Vec3[] = [
      [0, 0, 1],
      [2, 0, 1],
      [2, 0, 2],
      [0, 0, 2],
      [0, 0, 1],
    ];
    expect(ring).toHaveLength(5);
    ring.forEach((p, i) => expect(near(p, want[i]!), `${i}: ${p.join(',')}`).toBe(true));
    expect(a.invalid).toBe(false);
    const b = verticalDraftFigure(armed, null, C);
    expect([b.points, b.dashed, b.invalid]).toEqual([[P1], [], false]);
    const c = verticalDraftFigure(armed, [0.05, 0, 2], C);
    expect([c.dashed.length, c.invalid]).toEqual([1, true]);
  });
});

describe('UT-1190 垂直の回転は形の中心の周りの角の差を 1°(Shift で 15°)に丸めて向きに足し、中心を動かさないよう origin を求め直し、−180〜180 に畳む', () => {
  const deg = (d: number): number => (d * Math.PI) / 180;
  const at = (a: number): [number, number] => [2 + 2 * Math.cos(deg(a)), 1 + 2 * Math.sin(deg(a))];
  it('UT-1190 1〜4', () => {
    const a = rotateVerticalVolume({ volume: V1, start: [2, 3], current: [1, 1] });
    expect([a.plane?.headingDeg, a.plane?.origin]).toEqual([180, [2, 1]]);
    const b = rotateVerticalVolume({ volume: V1, start: [2, 3], current: at(100.4) });
    const c = rotateVerticalVolume({ volume: V1, start: [2, 3], current: at(100.4), shift: true });
    const d = rotateVerticalVolume({ volume: withPlane(V1, { headingDeg: 170 }), start: [2, 3], current: at(110) });
    expect([b.plane?.headingDeg, c.plane?.headingDeg, d.plane?.headingDeg]).toEqual([100, 105, -170]);
    const e0: Volume = { ...V1, shape: { type: 'rect', center: [0.5, 1.5], width: 2, depth: 1, rotationDeg: 0 } };
    const e = rotateVerticalVolume({ volume: e0, start: [2, 3.5], current: [1, 1.5] });
    expect([e.plane?.headingDeg, e.plane?.origin]).toEqual([180, [2.5, 1.5]]);
    for (const [before, after] of [
      [V1, a],
      [V1, b],
      [V1, c],
      [V1, d],
      [e0, e],
    ] as const) {
      expect([after.shape, after.zBottom, after.zTop]).toEqual([before.shape, before.zBottom, before.zTop]);
    }
  });
});

describe('UT-1197 正対する向きは垂直で −e_w(水平)、水平で null。volumeCamera の箱は柱の頂点のサイト座標から求める', () => {
  it('UT-1197 1. volumeFacing', () => {
    const h = horizontal('H', { type: 'rect', center: [0, 0], width: 1, depth: 1, rotationDeg: 0 }, 0, 1);
    expect([volumeFacing(V1), volumeFacing(withPlane(V1, { headingDeg: 0 })), volumeFacing(h)]).toEqual([[-1, 0, 0], [0, 1, 0], null]);
  });

  it('UT-1197 2. volumeCamera(V1, [−1, 0, 0], 60, 1)', () => {
    const fit = volumeCamera(V1, [-1, 0, 0], 60, 1);
    const r = Math.hypot(0.375, 2, 1) / 2;
    const D = r / Math.sin(Math.atan(0.6 * Math.tan(Math.PI / 6)));
    expect(near(fit.target, [1.9375, 1, 1.5])).toBe(true);
    expect(near(fit.position, [1.9375 + D, 1, 1.5], 1e-9)).toBe(true);
  });
});

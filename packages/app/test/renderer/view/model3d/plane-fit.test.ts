// plane-fit.ts(詳細設計 §14.6.3、機能設計 §13.19.3)。点は CloudView.drawnNodes の偽(描いているノード)から渡し、期待値は既知の平面で作る。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import type { CloudCamera } from '../../../../src/renderer/view/cloud-camera.ts';
import { viewDirection } from '../../../../src/renderer/view/cloud-camera.ts';
import {
  PLANE_FIT_MAX_POINTS,
  PLANE_FIT_MAX_RATIO,
  PLANE_FIT_MIN_POINTS,
  PLANE_FIT_RADIUS_M,
  PLANE_FIT_RADIUS_PX,
  collectNearPoints,
  fitPlane,
  fitPlaneAt,
  symmetricEigen,
} from '../../../../src/renderer/view/model3d/plane-fit.ts';
import { nodeOf, queryFor } from './input-fakes.ts';

/** 原点を画面の中心に見る、斜め上(仰角 −45°)からのカメラ(距離 10 m)。 */
function lookingDownAtOrigin(distance = 10): CloudCamera {
  const base: CloudCamera = { position: [0, 0, 0], yaw: 90, pitch: -45, fov: 90 };
  const d = viewDirection(base);
  return { ...base, position: [-d[0] * distance, -d[1] * distance, -d[2] * distance] };
}

/** z = 0 の上の、原点から半径 r 以内の n 点(決まった並び)。 */
function disc(n: number, r: number): Vec3[] {
  return Array.from({ length: n }, (_, i) => {
    const t = (i + 0.5) / n;
    const rho = r * Math.sqrt(t);
    const a = i * 2.399963229728653;
    return [rho * Math.cos(a), rho * Math.sin(a), 0] as Vec3;
  });
}

const near = (a: readonly number[], b: readonly number[], digits = 9): void => a.forEach((c, i) => expect(c).toBeCloseTo(b[i]!, digits));

describe('plane-fit', () => {
  it('UT-1486 面の当てはめは 0.2 m 以内の点を最大 512 点集め、8 点未満を平面に乗らないとする', () => {
    expect([PLANE_FIT_RADIUS_PX, PLANE_FIT_RADIUS_M, PLANE_FIT_MAX_POINTS, PLANE_FIT_MIN_POINTS, PLANE_FIT_MAX_RATIO]).toEqual([12, 0.2, 512, 8, 0.2]);
    const cam = lookingDownAtOrigin();
    const q = queryFor(cam, 100, 100);
    const at = (points: Vec3[]) => fitPlaneAt([nodeOf(points, [-1, -1, -1])], q, [0, 0, 0]);
    // a. 7 点は乗らない。
    const a = at(disc(7, 0.15));
    expect(a.used).toBe(7);
    expect(a.normal).toBeNull();
    // b. 8 点は法線 (0, 0, 1)(カメラは上にいる)。
    const b = at(disc(8, 0.15));
    expect(b.used).toBe(8);
    near(b.normal!, [0, 0, 1]);
    // c. 600 点は 512 点に絞り、拾った点に近い順に選ぶ。
    const many = disc(600, 0.19);
    const c = at(many);
    expect(c.used).toBe(512);
    const chosen = collectNearPoints([nodeOf(many, [-1, -1, -1])], q, [0, 0, 0]);
    const radius = Math.max(...chosen.map((p) => Math.hypot(p[0], p[1], p[2])));
    const dropped = many.map((p) => Math.hypot(p[0], p[1], p[2])).sort((x, y) => x - y).slice(512);
    expect(radius).toBeLessThanOrEqual(dropped[0]! + 1e-6);
    // d. 0.2 m ちょうどの 4 点を数え、0.2001 m の 10 点を数えない。
    const inner = disc(6, 0.1);
    const exact: Vec3[] = [
      [0.2, 0, 0],
      [-0.2, 0, 0],
      [0, 0.2, 0],
      [0, -0.2, 0],
    ];
    const outside = Array.from({ length: 10 }, (_, i) => [0.2001 * Math.cos(i * 0.6), 0.2001 * Math.sin(i * 0.6), 0] as Vec3);
    const d = at([...inner, ...exact, ...outside]);
    expect(d.used).toBe(10);
  });

  it('UT-1487 面の当てはめは画面の 12 px の中に写る点だけを使い、厚みの比 0.2 を超えたら平面に乗らない', () => {
    // a. 1 m 先の y = 0 の面(カメラに正対)で、0.135 m 離した点は画面で 13.5 px 先に写る(0.2 m 以内でも使わない)。
    const close: CloudCamera = { position: [0, -1, 0], yaw: 90, pitch: 0, fov: 90 };
    const ring = Array.from({ length: 20 }, (_, i) => [0.135 * Math.cos((i * Math.PI) / 10), 0, 0.135 * Math.sin((i * Math.PI) / 10)] as Vec3);
    const a = fitPlaneAt([nodeOf(ring, [-1, -1, -1])], queryFor(close, 100, 100), [0, 0, 0]);
    expect(a.used).toBe(0);
    expect(a.normal).toBeNull();
    // 同じ点を 0.115 m(11.5 px)に寄せれば使う。
    const inside = ring.map(([x, , z]) => [(x * 0.115) / 0.135, 0, (z * 0.115) / 0.135] as Vec3);
    expect(fitPlaneAt([nodeOf(inside, [-1, -1, -1])], queryFor(close, 100, 100), [0, 0, 0]).used).toBe(20);

    // b・c. 共分散が対角の点の組: 標準偏差の比 = c / b。
    const far: CloudCamera = { position: [0, -10, 0], yaw: 90, pitch: 0, fov: 90 };
    const set = (c: number): Vec3[] => {
      const base: Vec3[] = [
        [0.15, 0, 0],
        [-0.15, 0, 0],
        [0, 0, 0.1],
        [0, 0, -0.1],
        [0, c, 0],
        [0, -c, 0],
      ];
      return [...base, ...base];
    };
    const b = fitPlaneAt([nodeOf(set(0.02), [-1, -1, -1])], queryFor(far, 100, 100), [0, 0, 0]);
    expect(b.ratio).toBeCloseTo(0.2, 6);
    near(b.normal!, [0, -1, 0]);
    const c = fitPlaneAt([nodeOf(set(0.021), [-1, -1, -1])], queryFor(far, 100, 100), [0, 0, 0]);
    expect(c.ratio).toBeCloseTo(0.21, 6);
    expect(c.normal).toBeNull();
  });

  it('UT-W871 plane-fit の分岐', () => {
    const cam = lookingDownAtOrigin();
    const q = queryFor(cam, 100, 100);
    // 描いたノードが空。
    expect(fitPlaneAt([], q, [0, 0, 0])).toEqual({ normal: null, used: 0, ratio: null });
    // 全部がカメラの後ろ(視点の後ろ側の z = 0 の面の点)。
    const behind = disc(30, 0.15).map(([x, y]) => [x, y - 20, 14.14] as Vec3);
    expect(fitPlaneAt([nodeOf(behind, [-1, -21, 13])], q, [0, -20, 14.14]).used).toBe(0);
    // 一直線に並んだ点。
    const line = Array.from({ length: 12 }, (_, i) => [(i - 6) * 0.01, 0, 0] as Vec3);
    const l = fitPlaneAt([nodeOf(line, [-1, -1, -1])], q, [0, 0, 0]);
    expect(l.used).toBe(12);
    expect(l.normal).toBeNull();
    // 法線がカメラと逆向きに求まる組は反転してカメラの側にする(どちらの側に置いても向く)。
    const pts = disc(20, 0.15);
    near(fitPlane(pts, [0, 0, 0], [0, 0, 5]).normal!, [0, 0, 1]);
    near(fitPlane(pts, [0, 0, 0], [0, 0, -5]).normal!, [0, 0, -1]);
    // 固有値の分解は対称行列の固有の組を返す(値の小さい順、単位の固有ベクトル)。
    const e = symmetricEigen([2, 1, 0, 2, 0, 3]);
    near(e.values, [1, 3, 3]);
    const v0 = e.vectors[0];
    expect(Math.abs(v0[0] + v0[1])).toBeLessThan(1e-9);
    expect(Math.hypot(...v0)).toBeCloseTo(1, 12);
  });
});

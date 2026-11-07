// draw-geometry.ts(詳細設計 §69.2、機能設計 §69.4)。描く面・交点・自己交差・面積・矩形・丸め・高さの取っ手の式を純関数で試す。
import { Matrix4, Quaternion } from 'three';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_HEIGHT,
  DRAW_LIMITS,
  DRAW_PX,
  boundsCenter,
  centroid,
  clampHeight,
  dot3,
  frameFromPose,
  frameQuaternion,
  heightAlong,
  horizontalFrame,
  isCcw,
  pinHeight,
  polygonArea,
  polygonPerimeter,
  rayPlane,
  rectCorners,
  rectTooSmall,
  roundM,
  segmentsCross,
  selfIntersects,
  toPlane,
  toWorld,
  verticalFrame,
  type DrawFrame,
  type Point2,
} from '../../../../src/renderer/view/model3d/draw-geometry.ts';

const close3 = (a: readonly number[], b: readonly number[]): void => {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(v, `[${i}]`).toBeCloseTo(b[i]!, 6));
};
const cross = (a: readonly number[], b: readonly number[]): number[] => [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!];

describe('UT-7600 描く面は水平が X・Y・+Z、垂直は当たりの法線を水平に倒してカメラの側へ向け、u × v = n の正規直交にする', () => {
  it('水平', () => {
    const f = horizontalFrame([1, 2, 3]);
    expect(f).toEqual({ origin: [1, 2, 3], u: [1, 0, 0], v: [0, 1, 0], n: [0, 0, 1] });
  });
  it('垂直: 斜めの法線を水平に倒す・カメラの反対なら反す・u × v = n', () => {
    const f = verticalFrame([0, 0, 1], [0.6, 0, 0.8], [5, 0, 1], [-1, 0, 0]);
    close3(f.n, [1, 0, 0]);
    close3(f.v, [0, 0, 1]);
    close3(cross(f.u, f.v), f.n);
    const back = verticalFrame([0, 0, 1], [1, 0, 0], [-5, 0, 1], [1, 0, 0]);
    close3(back.n, [-1, 0, 0]);
    close3(cross(back.u, back.v), back.n);
  });
  it('垂直: 法線の水平の成分が 0.3 未満・無いときは視線の逆を水平に倒し、それも決まらなければ +X', () => {
    const up = verticalFrame([0, 0, 0], [0.1, 0, 0.99], [0, -5, 0], [0, 1, -0.2]);
    close3(up.n, [0, -1, 0]);
    const none = verticalFrame([0, 0, 0], null, [0, -5, 0], [0, 1, 0]);
    close3(none.n, [0, -1, 0]);
    const straightDown = verticalFrame([0, 0, 0], null, [1, 0, 10], [0, 0, -1]);
    close3(straightDown.n, [1, 0, 0]);
  });
});

describe('UT-7601 面の向きの四元数は three の setFromRotationMatrix と同じ値で、frameFromPose で面に戻る(水平は回転なし)', () => {
  it('水平は単位の四元数', () => {
    close3(frameQuaternion(horizontalFrame([0, 0, 0])), [0, 0, 0, 1]);
  });
  it('垂直の面・任意の向きで three と一致し、往復で u・v・n に戻る', () => {
    const frames: DrawFrame[] = [verticalFrame([1, 2, 3], [0.3, -0.9, 0.1], [10, -10, 3], [-1, 1, 0]), verticalFrame([0, 0, 0], [-1, -0.2, 0], [-9, 0, 0], [1, 0, 0])];
    for (const f of frames) {
      const q = frameQuaternion(f);
      const m = new Matrix4().makeBasis({ x: f.u[0], y: f.u[1], z: f.u[2] } as never, { x: f.v[0], y: f.v[1], z: f.v[2] } as never, { x: f.n[0], y: f.n[1], z: f.n[2] } as never);
      const t = new Quaternion().setFromRotationMatrix(m);
      const sign = Math.sign(t.w) === Math.sign(q[3]) ? 1 : -1;
      close3(q, [t.x * sign, t.y * sign, t.z * sign, t.w * sign]);
      const back = frameFromPose({ x: 1, y: 2, z: 3 }, { x: q[0], y: q[1], z: q[2], w: q[3] });
      close3(back.u, f.u);
      close3(back.v, f.v);
      close3(back.n, f.n);
      expect(back.origin).toEqual([1, 2, 3]);
    }
  });
});

describe('UT-7602 面の座標とサイト座標の行き来、視線と面の交点(平行・後ろは null)', () => {
  const f = verticalFrame([1, 1, 1], [1, 0, 0], [5, 1, 1], [-1, 0, 0]);
  it('toWorld と toPlane は往復し、高さは n の向き', () => {
    const p: Point2 = [0.4, -0.3];
    close3(toPlane(f, toWorld(f, p)), p);
    close3(toWorld(f, [0, 0], 0.5), [1.5, 1, 1]);
  });
  it('rayPlane', () => {
    close3(rayPlane(f, { origin: [5, 1.2, 1.5], dir: [-1, 0, 0] })!, toPlane(f, [1, 1.2, 1.5]));
    expect(rayPlane(f, { origin: [5, 1, 1], dir: [0, 1, 0] })).toBeNull();
    expect(rayPlane(f, { origin: [5, 1, 1], dir: [1, 0, 0] })).toBeNull();
  });
});

describe('UT-7603 自己交差は厳密な交差だけを数え、端点が触れる・同じ直線で重なるは数えない(mmview2 cad-draw REQ-10)', () => {
  it('segmentsCross', () => {
    expect(segmentsCross([0, 0], [2, 2], [0, 2], [2, 0])).toBe(true);
    expect(segmentsCross([0, 0], [1, 1], [1, 1], [2, 0])).toBe(false);
    expect(segmentsCross([0, 0], [2, 0], [1, 0], [3, 0])).toBe(false);
    expect(segmentsCross([0, 0], [1, 0], [0, 1], [1, 1])).toBe(false);
  });
  it('selfIntersects: 蝶の形は閉じると交わり、四角は交わらない。開いた列は戻る辺を見ない', () => {
    const bow: Point2[] = [[0, 0], [2, 2], [2, 0], [0, 2]];
    expect(selfIntersects(bow, true)).toBe(true);
    expect(selfIntersects(bow, false)).toBe(true);
    expect(selfIntersects([[0, 0], [1, 0], [1, 1], [0, 1]], true)).toBe(false);
    expect(selfIntersects([[0, 0], [2, 0], [2, 2], [1, -1]], false)).toBe(true);
    expect(selfIntersects([[0, 0], [1, 0]], true)).toBe(false);
  });
});

describe('UT-7604 面積・全周・範囲の中心・重心・回りの向き', () => {
  const sq: Point2[] = [[0, 0], [2, 0], [2, 1], [0, 1]];
  it('値', () => {
    expect(polygonArea(sq)).toBeCloseTo(2);
    expect(polygonArea([...sq].reverse())).toBeCloseTo(2);
    expect(polygonPerimeter(sq, true)).toBeCloseTo(6);
    expect(polygonPerimeter(sq, false)).toBeCloseTo(5);
    expect(boundsCenter([[0, 0], [4, 1], [1, 3]])).toEqual([2, 1.5]);
    expect(boundsCenter([])).toEqual([0, 0]);
    close3(centroid(sq), [1, 0.5]);
    close3(centroid([[0, 0], [1, 0], [2, 0]]), [1, 0]);
    expect(isCcw(sq)).toBe(true);
    expect(isCcw([...sq].reverse())).toBe(false);
  });
});

describe('UT-7605 矩形は対角の 2 点から反時計回りの 4 隅を作り、辺 0.05 m 未満を小さすぎるとする', () => {
  it('並びと下限', () => {
    expect(rectCorners([2, 3], [0, 1])).toEqual([[0, 1], [2, 1], [2, 3], [0, 3]]);
    expect(isCcw(rectCorners([2, 3], [0, 1]))).toBe(true);
    expect(DRAW_LIMITS.minRectSide).toBe(0.05);
    expect(rectTooSmall([0, 0], [0.05, 0.05])).toBe(false);
    expect(rectTooSmall([0, 0], [0.049, 1])).toBe(true);
    expect(rectTooSmall([0, 0], [1, -0.04])).toBe(true);
  });
});

describe('UT-7606 0.001 m の丸め・高さの範囲(0.01〜100 m)・ドラッグの途中の押し込み・既定の高さ', () => {
  it('値', () => {
    expect(roundM(1.23449)).toBe(1.234);
    expect(roundM(-0.0004)).toBe(0);
    expect(clampHeight(0.01)).toBe(0.01);
    expect(clampHeight(0.0049)).toBeNull();
    expect(clampHeight(100)).toBe(100);
    expect(clampHeight(100.1)).toBeNull();
    expect(clampHeight(Number.NaN)).toBeNull();
    expect(pinHeight(-3)).toBe(0.01);
    expect(pinHeight(1000)).toBe(100);
    expect(pinHeight(1.23456)).toBe(1.235);
    expect(DEFAULT_HEIGHT).toEqual({ horizontal: 1, vertical: 0.2 });
    expect(DRAW_PX).toEqual({ close: 10, rectClick: 5, handle: 12 });
    expect(DRAW_LIMITS.maxPoints).toBe(64);
  });
});

describe('UT-7607 高さの取っ手は直線と視線の最も近い点の t で、視線と n が 15° 未満でそろうと null', () => {
  it('値', () => {
    const t = heightAlong([0, 0, 0], [0, 0, 1], { origin: [5, 0, 2], dir: [-1, 0, 0] });
    expect(t).toBeCloseTo(2);
    const tilted = heightAlong([0, 0, 0], [0, 0, 1], { origin: [5, 0, 3], dir: [-Math.SQRT1_2, 0, -Math.SQRT1_2] });
    expect(tilted).toBeCloseTo(-2, 6);
    const along = [Math.sin(0.2), 0, -Math.cos(0.2)] as const;
    expect(dot3(along, [0, 0, 1])).toBeLessThan(-Math.cos((15 * Math.PI) / 180));
    expect(heightAlong([0, 0, 0], [0, 0, 1], { origin: [0, 0, 10], dir: along })).toBeNull();
  });
});

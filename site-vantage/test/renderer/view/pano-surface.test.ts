// pano-surface.ts(詳細設計 §21.4.18、機能設計 §20.3.8。単体試験仕様 test-unit/pano-marks.yml)。
import { describe, expect, it } from 'vitest';
import { PANO_NORMAL_MAX_RATIO, PANO_NORMAL_MIN_DIFF_M, PANO_NORMAL_STEP_PX, panoSurfaceAlong } from '../../../src/renderer/view/pano-surface.ts';
import { equirectDirection, rotateByQuat } from '../../../src/shared/pano-geometry.ts';

const W = 64;
const H = 32;
const I = [1, 0, 0, 0] as const;
type V = readonly [number, number, number];

/** 撮影位置 origin から見た平面(法線 n・origin からの符号付き距離 h)の奥行きの画像(mm。面の裏側・平行は 0)。 */
function planeDepth(origin: V, n: V, h: number, quaternion: readonly [number, number, number, number] = I) {
  const mm = new Uint16Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = rotateByQuat(quaternion, equirectDirection(W, H, x + 0.5, y + 0.5));
      const cos = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
      // 面 n·p = n·origin + h。p = origin + d·t → t = h / (n·d)。
      const t = cos > 1e-6 ? h / cos : 0;
      mm[y * W + x] = t > 0 && t < 65 ? Math.round(t * 1000) : 0;
    }
  }
  return { width: W, height: H, mm };
}

function near(a: V, b: V, eps = 1e-2): void {
  expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeLessThan(eps);
}

describe('UT-4346 panoSurfaceAlong は視線の方向の画素の距離で面の位置を、隣の画素の差の外積でカメラの側を向く法線を返す', () => {
  it('a 床(真下 2 m)・b 壁(+x に 3 m)・c z まわりに回したパノラマの壁・d 斜めの視線', () => {
    const origin: V = [10, 20, 1.5];
    // a. 床: 法線 +z、撮影位置の 2 m 下。真下を見ると (10, 20, −0.5) で法線は上(カメラの側)。
    const floor = panoSurfaceAlong(planeDepth(origin, [0, 0, -1], 2), I, origin, [0, 0, -1]);
    expect(floor).not.toBeNull();
    near(floor!.point, [10, 20, -0.5]);
    near(floor!.normal, [0, 0, 1]);
    expect(floor!.distance).toBeCloseTo(2, 2);
    expect(floor!.fitted).toBe(true);
    // b. 壁: +x に 3 m。法線はカメラの側(−x)。
    const wall = panoSurfaceAlong(planeDepth(origin, [1, 0, 0], 3), I, origin, [1, 0, 0]);
    near(wall!.point, [13, 20, 1.5]);
    near(wall!.normal, [-1, 0, 0]);
    // c. z まわり 90° 回したパノラマ(局所 +x → サイト +y)の、サイト +y の壁。
    const q = [Math.SQRT1_2, 0, 0, Math.SQRT1_2] as const;
    const turned = panoSurfaceAlong(planeDepth(origin, [0, 1, 0], 3, q), q, origin, [0, 1, 0]);
    near(turned!.point, [10, 23, 1.5]);
    near(turned!.normal, [0, -1, 0]);
    // d. 斜めの視線(壁 +x 3 m を 30° 上向きに見る): 位置は視線の上、法線は壁のまま −x。
    const dir: V = [Math.cos(Math.PI / 6), 0, Math.sin(Math.PI / 6)];
    const oblique = panoSurfaceAlong(planeDepth(origin, [1, 0, 0], 3), I, origin, dir);
    expect(oblique!.point[0]).toBeCloseTo(13, 1);
    expect(oblique!.point[2]).toBeCloseTo(1.5 + 3 * Math.tan(Math.PI / 6), 1);
    near(oblique!.normal, [-1, 0, 0], 0.05);
  });
});

describe('UT-4347 panoSurfaceAlong は値なしなら null、隣が値なし・縁のときは視線の逆向きの法線にし、片側だけ使えれば中心で代える', () => {
  it('a 値なし b 隣が全部値なし c 縁(隣の距離が 20% 超違う) d 片側だけ・e 定数', () => {
    const origin: V = [0, 0, 0];
    // a. 全部 0。
    expect(panoSurfaceAlong({ width: W, height: H, mm: new Uint16Array(W * H) }, I, origin, [1, 0, 0])).toBeNull();
    // b. 中心の画素だけ 2 m、隣は値なし → 法線は視線の逆(−x)で fitted 偽。
    const only = new Uint16Array(W * H);
    only[(H / 2) * W + W / 2] = 2000;
    const b = panoSurfaceAlong({ width: W, height: H, mm: only }, I, origin, [1, 0, 0]);
    near(b!.point, [2, 0, 0]);
    near(b!.normal, [-1, 0, 0]);
    expect(b!.fitted).toBe(false);
    // c. 壁の中心の画素だけ手前(2 m → 1 m)。隣は 2 m で 20% を超えて違うので縁とみて使わず、視線の逆向き。
    const edge = planeDepth(origin, [1, 0, 0], 2);
    edge.mm[(H / 2) * W + W / 2] = 1000;
    const c = panoSurfaceAlong(edge, I, origin, [1, 0, 0]);
    expect(c!.distance).toBeCloseTo(1, 3);
    near(c!.normal, [-1, 0, 0]);
    expect(c!.fitted).toBe(false);
    // d. 壁の右側(x + step)と上側(y − step)だけ値なしにしても、左と下で面を作れる(中心で代える)。
    const half = planeDepth(origin, [1, 0, 0], 2);
    half.mm[(H / 2) * W + W / 2 + PANO_NORMAL_STEP_PX] = 0;
    half.mm[(H / 2 - PANO_NORMAL_STEP_PX) * W + W / 2] = 0;
    const d = panoSurfaceAlong(half, I, origin, [1, 0, 0]);
    near(d!.normal, [-1, 0, 0], 0.05);
    expect(d!.fitted).toBe(true);
    // e. 定数。
    expect([PANO_NORMAL_STEP_PX, PANO_NORMAL_MAX_RATIO, PANO_NORMAL_MIN_DIFF_M]).toEqual([2, 0.2, 0.05]);
  });
});

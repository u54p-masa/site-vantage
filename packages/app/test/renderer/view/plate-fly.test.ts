// plate-fly.ts(詳細設計 §16.11.4、機能設計 §15.11.5)。飛ぶ先の視点と、一人称のカメラへの写し。
import { describe, expect, it } from 'vitest';
import { FLY_MIN_DISTANCE_M, flyCamera, flyTarget } from '../../../src/renderer/view/plate-fly.ts';
import type { Vec3Tuple } from '../../../src/shared/plate-api.ts';

const close = (a: readonly number[], b: readonly number[]): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 9));

describe('UT-1949 flyTarget は法線の向きへ max(1.5 m, 長辺 × 3) の位置からプレートを見る', () => {
  const center: Vec3Tuple = [10, 20, 1.5];

  it('a 壁の 20 cm のプレートは中心 + n × 1.5', () => {
    const t = flyTarget(center, [0, -1, 0], 0.2);
    close(t.position, [10, 18.5, 1.5]);
    close(t.target, center);
    close(t.up, [0, 0, 1]);
  });

  it('b 長辺 0.6 m は × 1.8', () => {
    const t = flyTarget(center, [1, 0, 0], 0.6);
    close(t.position, [11.8, 20, 1.5]);
    close(t.target, center);
  });

  it('c 円筒のプレートは中心の外向き(n)× 1.5', () => {
    const n: Vec3Tuple = [Math.SQRT1_2, Math.SQRT1_2, 0];
    const t = flyTarget(center, n, 0.1, null);
    close(t.position, [10 + 1.5 * Math.SQRT1_2, 20 + 1.5 * Math.SQRT1_2, 1.5]);
    close(t.target, center);
  });

  it('d 床のプレート(n = +z)は真上から見て上の向きが e2', () => {
    const t = flyTarget([0, 0, 0], [0, 0, 1], 0.3, [0, 1, 0]);
    close(t.position, [0, 0, FLY_MIN_DISTANCE_M]);
    close(t.target, [0, 0, 0]);
    close(t.up, [0, 1, 0]);
    // 一人称のカメラでは真下を見て、yaw が e2 の向き(画面の上が e2)。
    const cam = flyCamera(t, 60);
    expect(cam.pitch).toBeLessThan(-89);
    expect(cam.yaw).toBeCloseTo(90, 6);
    expect(cam.fov).toBe(60);
  });
});

describe('UT-W1064 plate-fly.ts の分岐', () => {
  it('|n_z| が 0.95 ちょうどは ẑ、0.951 は e2', () => {
    const at = (nz: number): Vec3Tuple => [Math.sqrt(1 - nz * nz), 0, nz];
    close(flyTarget([0, 0, 0], at(0.95), 0.1, [0, 1, 0]).up, [0, 0, 1]);
    close(flyTarget([0, 0, 0], at(0.951), 0.1, [0, 1, 0]).up, [0, 1, 0]);
  });

  it('e2 が無ければ +x を面へ写し、+x と平行なら +y を写す。長さ 0 の n は ẑ とみなす', () => {
    close(flyTarget([0, 0, 0], [0, 0, -1], 0.1, null).up, [1, 0, 0]);
    close(flyTarget([0, 0, 0], [0, 0, 1], 0.1).up, [1, 0, 0]);
    const t = flyTarget([0, 0, 0], [0, 0, 0], 0.1);
    close(t.position, [0, 0, 1.5]);
  });

  it('天井(下を向く n)は真上を見て yaw が上の向きの逆、横からは視線の向き', () => {
    const up = flyCamera(flyTarget([0, 0, 3], [0, 0, -1], 0.1, [1, 0, 0]), 60);
    expect(up.pitch).toBeGreaterThan(89);
    expect(up.yaw).toBeCloseTo(180, 6);
    const side = flyCamera(flyTarget([0, 0, 0], [0, -1, 0], 0.1), 50);
    expect(side.pitch).toBeCloseTo(0, 9);
    expect(side.yaw).toBeCloseTo(90, 6);
  });
});

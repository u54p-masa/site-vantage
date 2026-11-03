// 面の切り出し(詳細設計 §15.6.4。単体試験仕様 test-unit/ai-label-pano.yml の UT-1710)。
// 期待値は wideFaceDirection の方向の経度を試験の中の式で求め、帯の色を決める(本体の equirectPosition・補いを通さない)。
import { describe, expect, it, vi } from 'vitest';
import { cutFaces } from '../../../src/main/ai/cube-faces.ts';
import { wideFaceDirection } from '../../../src/shared/pano-geometry.ts';

// 画素ごとの走査(4,096 × 2,048)はカバレッジの計装の下で 10 倍ほど遅くなるので、このファイルの試験の時間の上限を延ばす。
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const W = 4096;
const H = 2048;
const S = 1008;
const BANDS = [
  [250, 10, 10],
  [10, 250, 10],
  [10, 10, 250],
  [250, 250, 10],
  [10, 250, 250],
  [250, 10, 250],
] as const;
const bandWidth = W / BANDS.length;

describe('UT-1710 面の画像は 6 枚の 1,008 × 1,008 × 3 で、画素の中心の方向の色になる', () => {
  it('UT-1710 経度ごとに 6 色の帯を持つ正距円筒から面を作る', () => {
    const equirect = new Uint8Array(W * H * 3);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) equirect.set(BANDS[Math.floor(x / bandWidth)] as readonly number[], (y * W + x) * 3);
    const faces = cutFaces(equirect);
    expect(faces).toHaveLength(6);
    expect(faces.map((f) => f.byteLength)).toEqual(Array(6).fill(3_048_192));
    const points: [number, number][] = [
      [504, 504],
      [3, 3],
      [1004, 3],
      [3, 1004],
      [1004, 1004],
      [200, 800],
      [800, 200],
    ];
    let checked = 0;
    faces.forEach((rgb, face) => {
      for (const [a, b] of points) {
        const [dx, dy, dz] = wideFaceDirection(S, face, a + 0.5, b + 0.5);
        const lat = (Math.atan2(dz, Math.hypot(dx, dy)) * 180) / Math.PI;
        let x = ((180 - (Math.atan2(dy, dx) * 180) / Math.PI) / 360) * W;
        if (x >= W) x -= W;
        const fromEdge = Math.min(x % bandWidth, bandWidth - (x % bandWidth));
        // 帯の境の近く・極の近く(帯が 1 画素の中で混ざる)は期待が決まらないので見ない。
        if (fromEdge < 3 || Math.abs(lat) > 85) continue;
        expect([...rgb.subarray((b * S + a) * 3, (b * S + a) * 3 + 3)]).toEqual([...(BANDS[Math.floor(x / bandWidth)] as readonly number[])]);
        checked++;
      }
    });
    expect(checked).toBeGreaterThanOrEqual(30);
  });
});

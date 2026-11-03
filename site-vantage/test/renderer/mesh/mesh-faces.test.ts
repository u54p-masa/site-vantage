// renderer/mesh/mesh-faces.ts の 6 面のカメラと画素の変換(詳細設計 §17.5.6)。
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { wideFaceDirection } from '../../../src/shared/pano-geometry.ts';
import { decodeFaceIds, encodeFaceId, faceRayDirection, makeFaceCamera, rgbaToRgbFlipped } from '../../../src/renderer/mesh/mesh-faces.ts';

const angle = (a: Vec3, b: Vec3): number => Math.acos(Math.min(1, Math.max(-1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
const S = 1008;
const PIXELS: [number, number][] = [
  [0, 0],
  [503, 503],
  [1007, 0],
  [250, 800],
];

describe('UT-2112 6 面のカメラは面の画素 (a, b) の方向が wideFaceDirection(1008, f, a, b) と一致する', () => {
  it('投影の逆の純関数が 6 面とも 1e-6 rad 以内', () => {
    for (let f = 0; f < 6; f++) for (const [a, b] of PIXELS) expect(angle(faceRayDirection(f, a, b), wideFaceDirection(S, f, a, b))).toBeLessThan(1e-6);
  });
  it('three のカメラの逆投影も同じ方向', () => {
    const pos: Vec3 = [1, 2, 3];
    for (let f = 0; f < 6; f++) {
      const camera = makeFaceCamera(f, pos);
      for (const [a, b] of PIXELS) {
        const p = new Vector3((2 * a) / S - 1, -((2 * b) / S - 1), 0.5).unproject(camera).sub(new Vector3(...pos)).normalize();
        expect(angle([p.x, p.y, p.z], wideFaceDirection(S, f, a, b))).toBeLessThan(1e-6);
      }
    }
  });
});

describe('UT-2113 読み戻した画素の上下を反転し、RGBA を RGB に、面の番号の画像を番号に直す', () => {
  it('a: 2 × 2 の色の RGBA は上の行から並ぶ RGB の 12 バイト', () => {
    // 読み戻しは下の行から: 下の行 (1,2,3)(4,5,6)、上の行 (7,8,9)(10,11,12)。
    const rgba = Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]);
    expect([...rgbaToRgbFlipped(rgba, 2, 2)]).toEqual([7, 8, 9, 10, 11, 12, 1, 2, 3, 4, 5, 6]);
  });
  it('b: 値 0・1・256・2³² − 1 は背景・面 0・面 255・面 2³² − 2 で、行が反転する', () => {
    const word = (v: number): number[] => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    // 下の行 [0, 1]、上の行 [256, 2³² − 1]。
    const rgba = Uint8Array.from([...word(0), ...word(1), ...word(256), ...word(0xffffffff)]);
    const ids = decodeFaceIds(rgba, 2, 2);
    expect([...ids]).toEqual([256, 0xffffffff, 0, 1]);
    // 値は面の番号 + 1(0 は背景)。
    expect([...ids].map((v) => (v === 0 ? null : v - 1))).toEqual([255, 2 ** 32 - 2, null, 0]);
    expect([...encodeFaceId(255)]).toEqual(word(256));
    expect([...encodeFaceId(2 ** 32 - 2)]).toEqual(word(0xffffffff));
  });
});

// 面の切り出し(詳細設計 §15.6.4・§16.5.6、機能設計 §14.8・§15.4)。キューブの 6 面の向きを中心に視野 110° の透視投影の画像を 1,008 × 1,008 で作る。
// 細かく探すときは 8,192 × 4,096 の正距円筒から、キューブの各面を 2 × 2 に分けた 24 面(視野 60°、1,008 × 1,008)を作る。
// 面の画素の中心の方向(wideFaceDirection・fineFaceDirection)を equirectPosition で正距円筒の位置へ写し、双線形で補う。
import {
  EQUIRECT_HEIGHT,
  EQUIRECT_WIDTH,
  equirectPosition,
  FACE_COUNT,
  FACE_SIZE,
  FINE_EQUIRECT_HEIGHT,
  FINE_EQUIRECT_WIDTH,
  FINE_FACE_COUNT,
  fineFaceDirection,
  wideFaceDirection,
} from '../../shared/pano-geometry.ts';
import { sampleEquirect } from './equirect.ts';

/** 面 face の画像(FACE_SIZE × FACE_SIZE × 3)。 */
export function cutFace(equirect: Uint8Array, face: number): Uint8Array {
  const S = FACE_SIZE;
  const out = new Uint8Array(S * S * 3);
  for (let b = 0; b < S; b++) {
    for (let a = 0; a < S; a++) {
      const [px, py] = equirectPosition(EQUIRECT_WIDTH, EQUIRECT_HEIGHT, wideFaceDirection(S, face, a + 0.5, b + 0.5));
      sampleEquirect(equirect, EQUIRECT_WIDTH, EQUIRECT_HEIGHT, px, py, out, (b * S + a) * 3);
    }
  }
  return out;
}

/** 6 面の画像(面の番号の順)。 */
export function cutFaces(equirect: Uint8Array): Uint8Array[] {
  return Array.from({ length: FACE_COUNT }, (_, face) => cutFace(equirect, face));
}

/** 細かく探す面 k の画像(FACE_SIZE × FACE_SIZE × 3)。equirect は 8,192 × 4,096 × 3。 */
export function cutFineFace(equirect: Uint8Array, k: number): Uint8Array {
  const S = FACE_SIZE;
  const out = new Uint8Array(S * S * 3);
  for (let b = 0; b < S; b++) {
    for (let a = 0; a < S; a++) {
      const [px, py] = equirectPosition(FINE_EQUIRECT_WIDTH, FINE_EQUIRECT_HEIGHT, fineFaceDirection(S, k, a + 0.5, b + 0.5));
      sampleEquirect(equirect, FINE_EQUIRECT_WIDTH, FINE_EQUIRECT_HEIGHT, px, py, out, (b * S + a) * 3);
    }
  }
  return out;
}

/** 細かく探す 24 面の画像(面の番号 k = 4f + 2j + i の順)。 */
export function cutFineFaces(equirect: Uint8Array): Uint8Array[] {
  return Array.from({ length: FINE_FACE_COUNT }, (_, k) => cutFineFace(equirect, k));
}

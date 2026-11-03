// 面の切り出し(詳細設計 §15.6.4、機能設計 §14.8)。キューブの 6 面の向きを中心に視野 110° の透視投影の画像を 1,008 × 1,008 で作る。
// 面の画素の中心の方向(wideFaceDirection)を equirectPosition で正距円筒の位置へ写し、双線形で補う。
import { EQUIRECT_HEIGHT, EQUIRECT_WIDTH, equirectPosition, FACE_COUNT, FACE_SIZE, wideFaceDirection } from '../../shared/pano-geometry.ts';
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

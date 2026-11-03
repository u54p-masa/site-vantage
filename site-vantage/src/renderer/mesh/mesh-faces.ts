// 見比べの 6 面のカメラと、読み戻した画素の変換(詳細設計 §17.5.6)。
// カメラはパノラマの位置に置く視野 110° の正方形の透視投影で、面 f の前の向きと上の向きを wideFaceDirection の面の中心と上端の方向から決める。
// 描いた面の位置 (a, b) の方向が wideFaceDirection(1008, f, a, b) と一致する(main の写真の面と同じ画素の並び)。
// 読み戻し(readRenderTargetPixels)は下の行から並ぶので、上下を反転して上の行からにする。
import { PerspectiveCamera, Vector3 } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { FACE_FOV_DEG, WIDE_FACE_SCALE, wideFaceDirection } from '../../shared/pano-geometry.ts';
import { MESH_FACE_PIXELS } from '../../shared/mesh-grid.ts';

export interface FaceBasis {
  readonly forward: Vec3;
  readonly up: Vec3;
  readonly right: Vec3;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => scale(a, 1 / Math.hypot(a[0], a[1], a[2]));

/** 面 f のカメラの前・上・右の単位の向き(サイトの軸)。右は前 × 上。 */
export function faceBasis(face: number): FaceBasis {
  const S = MESH_FACE_PIXELS;
  const forward = wideFaceDirection(S, face, S / 2, S / 2);
  const top = wideFaceDirection(S, face, S / 2, 0);
  const up = unit(sub(top, scale(forward, dot(top, forward))));
  return { forward, up, right: cross(forward, up) };
}

/** カメラの投影の逆: 面 f の位置 (a, b)(a が横、b が縦の連続の座標)の単位方向。 */
export function faceRayDirection(face: number, a: number, b: number): Vec3 {
  const S = MESH_FACE_PIXELS;
  const { forward, up, right } = faceBasis(face);
  const x = ((2 * a) / S - 1) * WIDE_FACE_SCALE;
  const y = -((2 * b) / S - 1) * WIDE_FACE_SCALE;
  return unit([forward[0] + x * right[0] + y * up[0], forward[1] + x * right[1] + y * up[1], forward[2] + x * right[2] + y * up[2]]);
}

/** three のカメラ(位置はパノラマの位置から引いた原点の近くの値で渡す)。 */
export function makeFaceCamera(face: number, position: Vec3, near = 0.05, far = 1000): PerspectiveCamera {
  const { forward, up } = faceBasis(face);
  const camera = new PerspectiveCamera(FACE_FOV_DEG, 1, near, far);
  camera.position.set(position[0], position[1], position[2]);
  camera.up.set(up[0], up[1], up[2]);
  camera.lookAt(new Vector3(position[0] + forward[0], position[1] + forward[1], position[2] + forward[2]));
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return camera;
}

/** 読み戻した RGBA(下の行から)→ 上の行からの RGB。 */
export function rgbaToRgbFlipped(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4;
    const dst = y * width * 3;
    for (let x = 0; x < width; x++) {
      out[dst + x * 3] = rgba[src + x * 4]!;
      out[dst + x * 3 + 1] = rgba[src + x * 4 + 1]!;
      out[dst + x * 3 + 2] = rgba[src + x * 4 + 2]!;
    }
  }
  return out;
}

/** 面の番号 → 描く RGBA の 4 バイト(値は面の番号 + 1、R が下位)。 */
export function encodeFaceId(face: number): readonly [number, number, number, number] {
  const v = (face + 1) >>> 0;
  return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];
}

/** 読み戻した面の番号の画像(RGBA、下の行から)→ 上の行からの u32(面の番号 + 1、0 は背景)。 */
export function decodeFaceIds(rgba: Uint8Array, width: number, height: number): Uint32Array {
  const out = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++) {
      const o = src + x * 4;
      out[y * width + x] = (rgba[o]! | (rgba[o + 1]! << 8) | (rgba[o + 2]! << 16) | (rgba[o + 3]! << 24)) >>> 0;
    }
  }
  return out;
}

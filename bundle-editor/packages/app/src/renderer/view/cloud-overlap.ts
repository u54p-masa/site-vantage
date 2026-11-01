// 重なりの整理の描画側(機能設計 §2.32.4・§2.32.7・詳細設計 §4.73)。勝者の格子の引き方(CPU)とテクスチャ、同じ式の GLSL。
import { Data3DTexture, NearestFilter, RedFormat, UnsignedByteType } from 'three';
import { overlapCell, type OverlapGrid } from '../../shared/overlap-grid.ts';

/** 勝者の格子(0 = 勝者なし、それ以外 = データセットの位置 + 1)。 */
export interface OverlapData {
  readonly grid: OverlapGrid;
  readonly winners: Uint8Array;
}

/** 点を出すか: 範囲の外・勝者なし・自分が勝者なら真。 */
export function overlapKeeps(data: OverlapData, dataset: number, x: number, y: number, z: number): boolean {
  const cell = overlapCell(data.grid, x, y, z);
  if (cell < 0) return true;
  const winner = data.winners[cell]!;
  return winner === 0 || winner === dataset + 1;
}

/** 頂点シェーダの判定(overlapKeeps と同じ式)。world はサイト座標。 */
export const OVERLAP_GLSL = `
uniform bool uOverlapOn;
uniform highp sampler3D uOverlapGrid;
uniform vec3 uOverlapOrigin;
uniform float uOverlapInterval;
uniform ivec3 uOverlapDims;
uniform int uOverlapSelf;
bool overlapDrops(vec3 world) {
  if (!uOverlapOn) return false;
  ivec3 c = ivec3(floor((world - uOverlapOrigin) / uOverlapInterval));
  if (any(lessThan(c, ivec3(0))) || any(greaterThanEqual(c, uOverlapDims))) return false;
  int winner = int(texelFetch(uOverlapGrid, c, 0).r * 255.0 + 0.5);
  return winner != 0 && winner != uOverlapSelf;
}
`;

/** 勝者の格子の 3D テクスチャ(R8・NEAREST・mipmap なし)。 */
export function createOverlapTexture(data: OverlapData): Data3DTexture {
  const [nx, ny, nz] = data.grid.dims;
  const texture = new Data3DTexture(data.winners, nx, ny, nz);
  texture.format = RedFormat;
  texture.type = UnsignedByteType;
  texture.minFilter = NearestFilter;
  texture.magFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

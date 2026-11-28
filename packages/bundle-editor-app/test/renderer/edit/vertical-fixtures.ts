// 垂直のボリュームの試験の共通の値(単体試験仕様 test-unit/app-vertical-volume.yml の冒頭の V1・P1・P2・C)。
import type { Vec3, Volume } from '@bundle-editor/core/geometry';

const PROCESSES = {
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
} as const;

/** 局所座標 u ∈ [−1, 1]・v ∈ [1, 2]・w ∈ [−0.25, 0.125]。サイト座標の箱 x ∈ [1.75, 2.125]・y ∈ [0, 2]・z ∈ [1, 2]。 */
export const V1: Volume = {
  id: 'V1',
  name: 'V1',
  orientation: 'vertical',
  plane: { origin: [2, 1], headingDeg: 90 },
  shape: { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 },
  zBottom: -0.25,
  zTop: 0.125,
  ...PROCESSES,
};

/** 水平のボリューム(向きを省く)。 */
export function horizontal(id: string, shape: Volume['shape'], zBottom: number, zTop: number): Volume {
  return { id, name: id, shape, zBottom, zTop, ...PROCESSES };
}

/** V1 の面を変えたもの。 */
export function withPlane(volume: Volume, plane: Partial<NonNullable<Volume['plane']>>): Volume {
  return { ...volume, plane: { ...(volume.plane as NonNullable<Volume['plane']>), ...plane } as NonNullable<Volume['plane']> };
}

/** 向きと面を除いた値(水平として読まれる)。 */
export function withoutOrientation(volume: Volume): Volume {
  const { orientation: _orientation, plane: _plane, ...rest } = volume;
  return rest as Volume;
}

export const P1: Vec3 = [0, 0, 1];
export const P2: Vec3 = [2, 0, 2];
export const C: Vec3 = [1, -3, 1.5];

/** 差 eps 以内で等しいか(成分ごと)。 */
export const near = (a: readonly number[], b: readonly number[], eps = 1e-12): boolean => a.length === b.length && a.every((x, i) => Math.abs(x - (b[i] as number)) <= eps);

// 垂直のボリュームの試験の共通の値(単体試験仕様 test-unit/core-vertical-volume.yml の冒頭の V1・H1)。
// V1 は局所座標 u ∈ [−1, 1]・v ∈ [1, 2]・w ∈ [−0.25, 0.125] で、サイト座標の箱 x ∈ [1.75, 2.125]・y ∈ [0, 2]・z ∈ [1, 2] と同じ範囲。
// H1 は同じ範囲の水平のボリューム(向きを省く)。値は 2 進で割り切れるものにする(境界ちょうどを === で比べるため)。
import type { Volume } from '../../src/project/schema.ts';

const PROCESSES = {
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
} as const;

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

export const H1: Volume = {
  id: 'H1',
  name: 'H1',
  shape: {
    type: 'polygon',
    points: [
      [1.75, 0],
      [2.125, 0],
      [2.125, 2],
      [1.75, 2],
    ],
  },
  zBottom: 1,
  zTop: 2,
  ...PROCESSES,
};

/** V1 の形を自己交差する多角形にしたもの。 */
export const V1_CROSSED: Volume = {
  ...V1,
  shape: {
    type: 'polygon',
    points: [
      [-1, 1],
      [1, 2],
      [1, 1],
      [-1, 2],
    ],
  },
};

/** 向きと面を除いた値(水平として読まれる)。 */
export function withoutOrientation(volume: Volume): Volume {
  const { orientation: _orientation, plane: _plane, ...rest } = volume;
  return rest as Volume;
}

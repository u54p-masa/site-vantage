// renderer/map/map-volumes.ts の 2D 地図のボリュームの図形(詳細設計 §4.58。test-unit/app-vertical-volume.yml の UT-1198・UT-1199)。
import { describe, expect, it } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { bandStroke, mapVolumeFigures, type MapVolumeFigure } from '../../../src/renderer/map/map-volumes.ts';
import { horizontal, near, V1 } from '../edit/vertical-fixtures.ts';

const H2 = horizontal('H2', { type: 'rect', center: [0, 0], width: 2, depth: 2, rotationDeg: 0 }, 0, 1);
const V2: Volume = { ...V1, id: 'V2', name: 'V2', plane: { origin: [5, 5], headingDeg: 0 }, shape: { type: 'rect', center: [0, 3.5], width: 2, depth: 1, rotationDeg: 0 }, zBottom: -0.1, zTop: 0.1 };
const ALL = [H2, V1, V2];
const ids = (figs: readonly MapVolumeFigure[]): string[] => figs.map((f) => f.id);
const key = (p: readonly number[]): string => p.map((x) => (x === 0 ? 0 : x)).join(',');

describe('UT-1198 2D 地図のボリュームは階の高さの半開区間と重なるものだけで、水平は輪郭、垂直は u × w の 4 隅の帯と中線・厚み、選択中を最後に並べる', () => {
  it('UT-1198 1. 階と選択による並び', () => {
    expect(ids(mapVolumeFigures(ALL, { zMin: 0, zMax: 1 }, null))).toEqual(['H2']);
    expect(ids(mapVolumeFigures(ALL, { zMin: 1, zMax: 3 }, null))).toEqual(['H2', 'V1']);
    expect(ids(mapVolumeFigures(ALL, null, null))).toEqual(['H2', 'V1', 'V2']);
    expect(ids(mapVolumeFigures(ALL, null, 'V1'))).toEqual(['H2', 'V2', 'V1']);
  });

  it('UT-1198 2・3. 水平の輪郭と垂直の帯', () => {
    const figs = mapVolumeFigures(ALL, null, 'V1');
    const h = figs.find((f) => f.id === 'H2')!;
    expect(h.kind === 'outline' ? h.points : h).toEqual([
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]);
    const v = figs.find((f) => f.id === 'V1')!;
    if (v.kind !== 'band') throw new Error('帯でない');
    expect(new Set(v.corners.map(key))).toEqual(new Set(['1.75,0', '1.75,2', '2.125,2', '2.125,0']));
    const ends = [...v.midline].map(key).sort();
    expect(ends).toEqual(['1.9375,0', '1.9375,2']);
    expect(near([v.thickness], [0.375])).toBe(true);
    expect(figs.filter((f) => f.selected).map((f) => f.id)).toEqual(['V1']);
    expect(mapVolumeFigures(ALL, null, null).some((f) => f.selected)).toBe(false);
  });
});

describe('UT-1199 細い帯は画面の太さ 2 px 未満で線、2 px ちょうど以上で塗る', () => {
  it('UT-1199 1', () => {
    expect([bandStroke(0.5, 4), bandStroke(0.5, 3.99), bandStroke(0, 100), bandStroke(1, 10)]).toEqual(['band', 'line', 'line', 'band']);
  });
});

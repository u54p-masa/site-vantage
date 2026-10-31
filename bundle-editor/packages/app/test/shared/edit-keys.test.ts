// 編集の鍵(詳細設計 §2.11・§2.12・§5.24。単体試験仕様 test-unit/app-edit-process.yml の UT-571・UT-572・UT-W157、test-unit/app-vertical-volume.yml の UT-1194)。
import { describe, expect, it } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import { panoKeyOfTarget, targetOfPanoKey, volumeShapeKey } from '../../src/shared/edit-keys.ts';
import type { BundleSummary } from '../../src/shared/summary.ts';
import { V1, withoutOrientation, withPlane } from '../renderer/edit/vertical-fixtures.ts';

const B: Volume = {
  id: 'b',
  name: 'ボリューム 1',
  shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
};

describe('UT-571 volumeShapeKey は形・高さ・解決した隠れの設定だけで決まり、名前・処理・キーの順では変わらない', () => {
  const base = volumeShapeKey(B, undefined);

  it('UT-571 1. 名前・処理・キーの順・既定値と同じ隠れの設定では鍵が変わらない', () => {
    const reversed: Volume = { ...B, shape: { rotationDeg: 0, depth: 4, width: 2, center: [1, 2], type: 'rect' } };
    for (const v of [{ ...B, name: '別' }, { ...B, pointCloud: { method: 'blur', strengthCm: 5, fillColor: '#808080' } }, { ...B, pointCloud: { method: 'mosaic', strengthCm: 5, fillColor: '#808080' } }, { ...B, pointCloud: { method: 'fill', strengthCm: 5, fillColor: '#808080' } }, { ...B, panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' } }, reversed]) {
      expect(volumeShapeKey(v, undefined)).toBe(base);
    }
    expect(volumeShapeKey(B, { marginPx: 2, toleranceM: 0.1 })).toBe(base);
  });

  it('UT-571 2. 形・高さ・隠れの設定のどれを変えても鍵が変わり、10 個の鍵は互いに違う', () => {
    const rect = B.shape as Extract<Volume['shape'], { type: 'rect' }>;
    const keys = [
      base,
      volumeShapeKey({ ...B, shape: { ...rect, center: [1.001, 2] } }, undefined),
      volumeShapeKey({ ...B, shape: { ...rect, center: [1, 2.001] } }, undefined),
      volumeShapeKey({ ...B, shape: { ...rect, width: 2.001 } }, undefined),
      volumeShapeKey({ ...B, shape: { ...rect, depth: 4.001 } }, undefined),
      volumeShapeKey({ ...B, shape: { ...rect, rotationDeg: 0.001 } }, undefined),
      volumeShapeKey({ ...B, zBottom: 0.001 }, undefined),
      volumeShapeKey({ ...B, zTop: 2.001 }, undefined),
      volumeShapeKey(B, { marginPx: 3, toleranceM: 0.2 }),
      volumeShapeKey(
        {
          ...B,
          shape: {
            type: 'polygon',
            points: [
              [0, 0],
              [2, 0],
              [2, 4],
              [0, 4],
            ],
          },
        },
        undefined,
      ),
    ];
    expect(new Set(keys).size).toBe(10);
  });
});

describe('UT-572 2D マスクの対象と地点の鍵を要約で相互に引き、無いデータセット・番号は null', () => {
  const pano = (dataset: number, index: number, name: string) => ({ key: `${dataset}/${name}`, dataset, index, name });
  const summary = {
    datasets: [
      { position: 0, folder: 'ds-a' },
      { position: 1, folder: 'ds-b' },
    ],
    panoramas: [pano(0, 0, '00000'), pano(0, 12, '00012'), pano(1, 3, '00003')],
  } as unknown as Pick<BundleSummary, 'datasets' | 'panoramas'>;

  it('UT-572 1. 対象 → 鍵と、鍵 → 対象', () => {
    expect(panoKeyOfTarget(summary, { dataset: 'ds-a', index: 12 })).toBe('0/00012');
    expect(panoKeyOfTarget(summary, { dataset: 'ds-b', index: 3 })).toBe('1/00003');
    expect(targetOfPanoKey(summary, '0/00012')).toEqual({ dataset: 'ds-a', index: 12 });
    expect(targetOfPanoKey(summary, '1/00003')).toEqual({ dataset: 'ds-b', index: 3 });
  });

  it('UT-572 2. 無いデータセット・番号・鍵は null', () => {
    expect(panoKeyOfTarget(summary, { dataset: 'ds-c', index: 0 })).toBeNull();
    expect(panoKeyOfTarget(summary, { dataset: 'ds-a', index: 5 })).toBeNull();
    expect(targetOfPanoKey(summary, '2/00000')).toBeNull();
  });
});

describe('UT-W157 地点の鍵から対象を引くとき、地点のデータセットの位置が要約のデータセットに無ければ null', () => {
  it('UT-W157 地点はあるがデータセットが無い鍵は null、同じ要約にデータセットを足すと対象を返す', () => {
    const panoramas = [{ key: '7/00004', dataset: 7, index: 4, name: '00004' }];
    const without = { datasets: [{ position: 0, folder: 'ds-a' }], panoramas } as unknown as Pick<BundleSummary, 'datasets' | 'panoramas'>;
    const withIt = { datasets: [{ position: 0, folder: 'ds-a' }, { position: 7, folder: 'ds-h' }], panoramas } as unknown as Pick<BundleSummary, 'datasets' | 'panoramas'>;
    expect(targetOfPanoKey(without, '7/00004')).toBeNull();
    expect(targetOfPanoKey(withIt, '7/00004')).toEqual({ dataset: 'ds-h', index: 4 });
  });
});

// ---- 垂直のボリューム(詳細設計 §2.22。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1194) ----

describe('UT-1194 形の鍵は水平(向きを省いたものを含む)で今の文字列のまま、垂直は末尾に面を足し、向き・origin が変われば鍵が変わる', () => {
  it('UT-1194 1〜3', () => {
    const a = withoutOrientation({ ...V1, shape: { type: 'rect', center: [1, 1], width: 2, depth: 2, rotationDeg: 0 }, zBottom: 0, zTop: 1 });
    expect(volumeShapeKey(a, undefined)).toBe('[["rect",1,1,2,2,0],0,1,2,0.1]');
    expect(volumeShapeKey({ ...a, orientation: 'horizontal' }, undefined)).toBe('[["rect",1,1,2,2,0],0,1,2,0.1]');
    const c = volumeShapeKey(V1, undefined);
    expect(c).toBe('[["rect",0,1.5,2,1,0],-0.25,0.125,2,0.1,["vertical",2,1,90]]');
    expect(new Set([c, volumeShapeKey(withPlane(V1, { headingDeg: 91 }), undefined), volumeShapeKey(withPlane(V1, { origin: [2, 1.5] }), undefined)]).size).toBe(3);
  });
});

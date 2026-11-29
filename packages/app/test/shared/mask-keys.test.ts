// shared/mask-keys.ts の区画の鍵(詳細設計 §73.12.1。単体試験仕様 test-unit/mask-4.yml の UT-9500〜UT-9502)。bundle-editor の edit-keys.test.ts(UT-571・UT-1194)と
// cloud-preview.service.test.ts(UT-1195)の鍵の分を移したもの。
import { describe, expect, it } from 'vitest';
import type { Volume } from '../../src/shared/be-core.ts';
import { maskPaintKey, maskShapeKey } from '../../src/shared/mask-keys.ts';

const B: Volume = {
  id: 'b',
  name: 'ボリューム 1',
  shape: { type: 'rect', center: [1, 2], width: 2, depth: 4, rotationDeg: 0 },
  zBottom: 0,
  zTop: 2,
  pointCloud: { method: 'cut', strengthCm: 5, fillColor: '#808080' },
  panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' },
};

/** 局所座標 u ∈ [−1, 1]・v ∈ [1, 2]・w ∈ [−0.25, 0.125] の垂直の区画(bundle-editor の vertical-fixtures.ts の V1)。 */
const V1: Volume = {
  id: 'V1',
  name: 'V1',
  orientation: 'vertical',
  plane: { origin: [2, 1], headingDeg: 90 },
  shape: { type: 'rect', center: [0, 1.5], width: 2, depth: 1, rotationDeg: 0 },
  zBottom: -0.25,
  zTop: 0.125,
  pointCloud: B.pointCloud,
  panorama: B.panorama,
};
const withPlane = (volume: Volume, plane: Partial<NonNullable<Volume['plane']>>): Volume =>
  ({ ...volume, plane: { ...(volume.plane as NonNullable<Volume['plane']>), ...plane } as NonNullable<Volume['plane']> });
const withoutOrientation = (volume: Volume): Volume => {
  const { orientation: _orientation, plane: _plane, ...rest } = volume;
  return rest as Volume;
};

describe('UT-9500 maskShapeKey は形・高さ・解決した隠れの設定だけで決まり、名前・id・処理・キーの順では変わらない', () => {
  const base = maskShapeKey(B, undefined);

  it('UT-9500 a. 名前・id・処理・キーの順・既定値と同じ隠れの設定では鍵が変わらない', () => {
    const reversed: Volume = { ...B, shape: { rotationDeg: 0, depth: 4, width: 2, center: [1, 2], type: 'rect' } };
    for (const v of [
      { ...B, name: '別' },
      { ...B, id: 'other' },
      { ...B, pointCloud: { method: 'blur', strengthCm: 5, fillColor: '#808080' } },
      { ...B, pointCloud: { method: 'mosaic', strengthCm: 5, fillColor: '#808080' } },
      { ...B, pointCloud: { method: 'fill', strengthCm: 5, fillColor: '#808080' } },
      { ...B, panorama: { method: 'none', strengthDeg: 1, fillColor: '#808080' } },
      reversed,
    ] satisfies Volume[]) {
      expect(maskShapeKey(v, undefined)).toBe(base);
    }
    expect(maskShapeKey(B, { marginPx: 2, toleranceM: 0.1 })).toBe(base);
  });

  it('UT-9500 b. 形・高さ・隠れの設定のどれを変えても鍵が変わり、10 個の鍵は互いに違う', () => {
    const rect = B.shape as Extract<Volume['shape'], { type: 'rect' }>;
    const keys = [
      base,
      maskShapeKey({ ...B, shape: { ...rect, center: [1.001, 2] } }, undefined),
      maskShapeKey({ ...B, shape: { ...rect, center: [1, 2.001] } }, undefined),
      maskShapeKey({ ...B, shape: { ...rect, width: 2.001 } }, undefined),
      maskShapeKey({ ...B, shape: { ...rect, depth: 4.001 } }, undefined),
      maskShapeKey({ ...B, shape: { ...rect, rotationDeg: 0.001 } }, undefined),
      maskShapeKey({ ...B, zBottom: 0.001 }, undefined),
      maskShapeKey({ ...B, zTop: 2.001 }, undefined),
      maskShapeKey(B, { marginPx: 3, toleranceM: 0.2 }),
      maskShapeKey({ ...B, shape: { type: 'polygon', points: [[0, 0], [2, 0], [2, 4], [0, 4]] } }, undefined),
    ];
    expect(new Set(keys).size).toBe(10);
  });
});

describe('UT-9501 maskShapeKey は水平(向きを省いたものを含む)で bundle-editor と同じ文字列、垂直・自由は末尾に面を足し、向き・origin が変われば鍵が変わる', () => {
  it('UT-9501 a〜c', () => {
    const a = withoutOrientation({ ...V1, shape: { type: 'rect', center: [1, 1], width: 2, depth: 2, rotationDeg: 0 }, zBottom: 0, zTop: 1 });
    expect(maskShapeKey(a, undefined)).toBe('[["rect",1,1,2,2,0],0,1,2,0.1]');
    expect(maskShapeKey({ ...a, orientation: 'horizontal' }, undefined)).toBe('[["rect",1,1,2,2,0],0,1,2,0.1]');
    const c = maskShapeKey(V1, undefined);
    expect(c).toBe('[["rect",0,1.5,2,1,0],-0.25,0.125,2,0.1,["vertical",2,1,90]]');
    expect(new Set([c, maskShapeKey(withPlane(V1, { headingDeg: 91 }), undefined), maskShapeKey(withPlane(V1, { origin: [2, 1.5] }), undefined)]).size).toBe(3);
    const free: Volume = { ...V1, orientation: 'free', plane: { origin: [2, 1, 0], u: [1, 0, 0], w: [0, 1, 0] } };
    expect(maskShapeKey(free, undefined)).toBe('[["rect",0,1.5,2,1,0],-0.25,0.125,2,0.1,["free",2,1,0,1,0,0,0,1,0]]');
  });
});

describe('UT-9502 maskPaintKey は形と点群の方式・塗りに効く値(ぼかす・モザイクは強さ、べた塗りは色)で決まり、パノラマの設定・名前・使わない値では変わらない', () => {
  const blur: Volume = { ...B, pointCloud: { method: 'blur', strengthCm: 10, fillColor: '#808080' } };
  const key = maskPaintKey;

  it('UT-9502 a. 方式・強さ・色で違う', () => {
    const keys = [
      key(B),
      key(blur),
      key({ ...blur, pointCloud: { method: 'blur', strengthCm: 20 } }),
      key({ ...blur, pointCloud: { method: 'mosaic', strengthCm: 10 } }),
      key({ ...blur, pointCloud: { method: 'fill', fillColor: '#ff0000' } }),
      key({ ...blur, pointCloud: { method: 'fill', fillColor: 'average' } }),
      key({ ...blur, zTop: 3 }),
    ];
    expect(new Set(keys).size).toBe(7);
  });

  it('UT-9502 b. パノラマの設定・名前・id・使わない強さと色・色の大小文字・省いた既定値では同じ', () => {
    expect(key({ ...blur, panorama: { method: 'none' }, name: '別', id: 'z' })).toBe(key(blur));
    expect(key({ ...blur, pointCloud: { method: 'blur', strengthCm: 10, fillColor: '#123456' } })).toBe(key(blur));
    expect(key({ ...B, pointCloud: { method: 'cut', strengthCm: 30, fillColor: '#123456' } })).toBe(key(B));
    expect(key({ ...B, pointCloud: { method: 'fill', fillColor: '#FF0000', strengthCm: 9 } })).toBe(key({ ...B, pointCloud: { method: 'fill', fillColor: '#ff0000' } }));
    expect(key({ ...B, pointCloud: { method: 'blur' } })).toBe(key({ ...B, pointCloud: { method: 'blur', strengthCm: 5 } }));
  });

  it('UT-9502 c. 向きを省いたものと horizontal は同じ鍵、垂直は面で違う', () => {
    const a = withoutOrientation({ ...V1, pointCloud: blur.pointCloud });
    expect(key(a)).toBe(key({ ...a, orientation: 'horizontal' }));
    const vertical = { ...V1, pointCloud: blur.pointCloud };
    expect(new Set([key(a), key(vertical), key(withPlane(vertical, { headingDeg: 91 }))]).size).toBe(3);
  });
});

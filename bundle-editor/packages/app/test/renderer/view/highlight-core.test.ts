// renderer/view/highlight-core.ts(詳細設計 §4.27。test-unit/app-edit.yml の UT-622)。
import { describe, expect, it } from 'vitest';
import { normalizeVolume, pointInPrism, type SiteTransformValues, type Vec3 } from '@bundle-editor/core/geometry';
import { insideFlags } from '../../../src/renderer/view/highlight-core.ts';
import { A } from '../edit/fixtures.ts';

describe('UT-622 点の強調はノードの位置を箱の最小の角と site_transform でサイトへ移して core の pointInPrism で判定する', () => {
  const rot: SiteTransformValues = { rotation: [0, -1, 0, 1, 0, 0, 0, 0, 1], translation: [10, 0, 0] };
  const min: Vec3 = [1, 1, 0];
  const positions = Float32Array.from([-1, 9, 1, -1, 13, 1, -1, 9, 3, -1, 10, 0.5]);
  const prism = normalizeVolume(A);

  it('UT-622 1・2', () => {
    const flags = insideFlags(positions, min, rot, prism);
    expect([...flags]).toEqual([1, 0, 0, 1]);
    // 手で移したサイトの座標: データセット (x, y, z) → (−y + 10, x, z)。
    for (let i = 0; i < 4; i++) {
      const d = [positions[i * 3]! + 1, positions[i * 3 + 1]! + 1, positions[i * 3 + 2]!];
      const site: Vec3 = [-d[1]! + 10, d[0]!, d[2]!];
      expect(flags[i]).toBe(pointInPrism(prism, site) ? 1 : 0);
    }
    const identity: SiteTransformValues = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] };
    expect([...insideFlags(positions, min, identity, prism)]).not.toEqual([1, 0, 0, 1]);
  });
});

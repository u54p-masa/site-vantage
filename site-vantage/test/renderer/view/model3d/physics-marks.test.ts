// 簡易物理の接触点と上掛けの色(詳細設計 §65.13。単体試験仕様 test-unit/model-physics-7.yml)。色の管理の入切によらず、16 進の値を linear のまま持つことを見る。
import { BoxGeometry, ColorManagement, Mesh, MeshBasicMaterial, type PointsMaterial } from 'three';
import { afterEach, describe, expect, it } from 'vitest';
import { PHYSICS_CONTACT_COLOR, PHYSICS_HIT_COLOR, PHYSICS_OUTSIDE_COLOR } from '../../../../src/renderer/physics/physics-constants.ts';
import { createPhysicsContacts, createTintMesh, displayColor, physicsTintMaterial } from '../../../../src/renderer/view/model3d/physics-marks.ts';

const rgb = (hex: number): number[] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255);
const near = (got: readonly number[], want: readonly number[]): void => got.forEach((v, i) => expect(v, String(i)).toBeCloseTo(want[i]!, 6));

describe('UT-8791 簡易物理の色は 16 進の値を linear のまま持ち(色の管理の入切によらない)、灰の上掛けは #e0e0e0', () => {
  const enabled = ColorManagement.enabled;
  afterEach(() => {
    ColorManagement.enabled = enabled;
  });
  it('a. displayColor(#ff8c00) の r・g・b が 1・0x8c/255・0 で、色の管理が入でも切でも同じ', () => {
    for (const on of [true, false]) {
      ColorManagement.enabled = on;
      const c = displayColor(0xff8c00);
      near([c.r, c.g, c.b], rgb(0xff8c00));
    }
  });
  it('b. 上掛けの材質の色が hit #ff0000・outside #e0e0e0 の値のまま', () => {
    expect(PHYSICS_OUTSIDE_COLOR).toBe(0xe0e0e0);
    const hit = physicsTintMaterial('hit').color;
    const outside = physicsTintMaterial('outside').color;
    near([hit.r, hit.g, hit.b], rgb(PHYSICS_HIT_COLOR));
    near([outside.r, outside.g, outside.b], rgb(0xe0e0e0));
    const mesh = createTintMesh(new Mesh(new BoxGeometry(), new MeshBasicMaterial()), 'outside');
    expect(mesh.material).toBe(physicsTintMaterial('outside'));
  });
  it('c. 接触点の材質の色が #ff8c00 の値のまま(色の管理が入の間に作っても linear へ直さない)', () => {
    ColorManagement.enabled = true;
    const c = (createPhysicsContacts([0, 0, 0], new Float32Array(3)).material as PointsMaterial).color;
    near([c.r, c.g, c.b], rgb(PHYSICS_CONTACT_COLOR));
  });
});

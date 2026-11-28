// collision-points.ts の点の大きさ(詳細設計 §61.7)。平行投影では three が点の大きさを距離で割らずに px とするので、直径を見える高さあたりの px へ換える。
import { Group, OrthographicCamera, PerspectiveCamera, type PointsMaterial, Scene, Vector2, type WebGLRenderer } from 'three';
import { describe, expect, it } from 'vitest';
import { COLLISION_DIAMETER_KEY, collisionPointSize, createCollisionHighlight, createCollisionPoints } from '../../../../src/renderer/view/model3d/collision-points.ts';

const renderer = (cssHeight: number) => ({ getSize: (v: Vector2) => v.set(800, cssHeight) }) as unknown as WebGLRenderer;

describe('UT-6830 干渉点の大きさは平行投影で直径を見える高さあたりの px に換え、透視は直径のまま', () => {
  it('a. 透視は直径のまま', () => {
    expect(collisionPointSize(0.04, new PerspectiveCamera(60, 1, 0.1, 100), 500)).toBe(0.04);
  });

  it('b. 平行投影は 直径 × CSS の高さ ÷ ((top − bottom) ÷ zoom)', () => {
    const cam = new OrthographicCamera(-5, 5, 5, -5, 1, 100);
    expect(collisionPointSize(0.04, cam, 500)).toBeCloseTo(2, 9);
    cam.zoom = 2;
    expect(collisionPointSize(0.04, cam, 500)).toBeCloseTo(4, 9);
  });

  it('c. 描く直前(onBeforeRender)に材質の大きさを当て直し、直径は userData の値を使う(強調の組も同じ)', () => {
    for (const points of [createCollisionPoints([0, 0, 0], new Float32Array([0, 0, 0]), 0.02), createCollisionHighlight([0, 0, 0], new Float32Array([0, 0, 0]), 0.05)]) {
      const material = points.material as PointsMaterial;
      const diameter = points.userData[COLLISION_DIAMETER_KEY] as number;
      const ortho = new OrthographicCamera(-5, 5, 5, -5, 1, 100);
      points.onBeforeRender(renderer(500), new Scene(), ortho, points.geometry, material, new Group());
      expect(material.size).toBeCloseTo((diameter * 500) / 10, 9);
      points.onBeforeRender(renderer(500), new Scene(), new PerspectiveCamera(), points.geometry, material, new Group());
      expect(material.size).toBe(diameter);
      points.userData[COLLISION_DIAMETER_KEY] = 0.1;
      points.onBeforeRender(renderer(500), new Scene(), ortho, points.geometry, material, new Group());
      expect(material.size).toBeCloseTo(5, 9);
    }
  });
});

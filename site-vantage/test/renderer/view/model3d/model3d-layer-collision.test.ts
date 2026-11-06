// 3D モデルの層の干渉チェックの追加分(詳細設計 §61.7。単体試験仕様 test-unit/model-collision.yml)。WebGL の無い Node で three のオブジェクトだけを作る。
import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, type Points, type PointsMaterial, Scene } from 'three';
import { COLLISION_POINTS_NAME, COLLISION_RENDER_ORDER } from '../../../../src/renderer/view/model3d/collision-points.ts';
import type { ResolvedLoadCorrections } from '../../../../src/renderer/view/model3d/load-corrections.ts';
import { Model3dLayer, type Model3dLayerEngine } from '../../../../src/renderer/view/model3d/model3d-layer.ts';

const NO_CORRECTION: ResolvedLoadCorrections = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' };
const POSE = { position: [0, 0, 0] as const, quaternion: [0, 0, 0, 1] as const, scale: [1, 1, 1] as const };

function layer(): { layer: Model3dLayer; scene: Scene } {
  const scene = new Scene();
  const port: Model3dLayerEngine = { scene, beforeEachRender: () => () => undefined, requestRender: vi.fn() };
  return { layer: new Model3dLayer(port), scene };
}
const box = (): Group => {
  const g = new Group();
  g.add(new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial()));
  return g;
};

describe('UT-6812 干渉した点の組', () => {
  it('置く・差し替える・外す', () => {
    const { layer: l } = layer();
    l.setCollisionPoints([5, 6, 7], new Float32Array(9));
    const pts = l.root.children.find((c) => c.name === COLLISION_POINTS_NAME) as Points;
    expect(pts).toBeDefined();
    expect(pts.position.toArray()).toEqual([5, 6, 7]);
    expect(pts.renderOrder).toBe(COLLISION_RENDER_ORDER);
    const m = pts.material as PointsMaterial;
    expect(m.color.getHex()).toBe(0xff0000);
    expect(m.size).toBe(4);
    expect(m.sizeAttenuation).toBe(false);
    expect(m.depthTest).toBe(false);
    expect(l.collisionPointCount()).toBe(3);
    expect(l.collisionPointsShown()).toBe(true);
    expect(l.bounds()).toBeNull();
    const dispose = vi.spyOn(pts.geometry, 'dispose');
    l.setCollisionPointsVisible(false);
    l.setCollisionPoints([0, 0, 0], new Float32Array(6));
    expect(dispose).toHaveBeenCalled();
    const next = l.root.children.find((c) => c.name === COLLISION_POINTS_NAME)!;
    expect(next.visible).toBe(false);
    expect(l.collisionPointCount()).toBe(2);
    expect(l.collisionPointsShown()).toBe(false);
    l.setCollisionPoints(null, null);
    expect(l.root.children.some((c) => c.name === COLLISION_POINTS_NAME)).toBe(false);
    expect(l.collisionPointCount()).toBe(0);
  });
});

describe('UT-6813 setCheckHidden', () => {
  it('隠す・要求を覚える・解く・消すと解ける', () => {
    const { layer: l } = layer();
    l.add('m', box(), NO_CORRECTION, POSE);
    const outer = l.get('m')!.outer;
    l.setCheckHidden('m');
    expect(outer.visible).toBe(false);
    expect(l.get('m')!.helpers.visible).toBe(false);
    expect(l.pickTargets().some((t) => t.id === 'm')).toBe(false);
    expect(l.bounds()).toBeNull();
    l.setVisible('m', false);
    l.setVisible('m', true);
    expect(outer.visible).toBe(false);
    l.setCheckHidden(null);
    expect(outer.visible).toBe(true);
    l.setCheckHidden('m');
    l.remove('m');
    l.add('m', box(), NO_CORRECTION, POSE);
    expect(l.get('m')!.outer.visible).toBe(true);
  });
});

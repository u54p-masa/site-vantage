// 3D モデルの層の干渉チェックの追加分(詳細設計 §61.7。単体試験仕様 test-unit/model-collision.yml)。WebGL の無い Node で three のオブジェクトだけを作る。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, type LineDashedMaterial, type LineSegments, Mesh, MeshStandardMaterial, type Points, type PointsMaterial, Scene } from 'three';
import { COLLISION_HIGHLIGHT_NAME, COLLISION_POINTS_NAME, COLLISION_RENDER_ORDER } from '../../../../src/renderer/view/model3d/collision-points.ts';
import { COLLISION_PREVIEW_NAME, boxEdgeVertices, groundGuideVertices } from '../../../../src/renderer/view/model3d/collision-preview.ts';
import type { ResolvedLoadCorrections } from '../../../../src/renderer/view/model3d/load-corrections.ts';
import { COLLISION_FLASH_INTERVAL_MS, Model3dLayer, type Model3dLayerEngine } from '../../../../src/renderer/view/model3d/model3d-layer.ts';

const NO_CORRECTION: ResolvedLoadCorrections = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' };
const POSE = { position: [0, 0, 0] as const, quaternion: [0, 0, 0, 1] as const, scale: [1, 1, 1] as const };

function layer(): { layer: Model3dLayer; scene: Scene; render: ReturnType<typeof vi.fn> } {
  const scene = new Scene();
  const render = vi.fn();
  const port: Model3dLayerEngine = { scene, beforeEachRender: () => () => undefined, requestRender: render };
  return { layer: new Model3dLayer(port), scene, render };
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
    // 大きさは球半径(既定 0.02 m)の直径で、距離で変わる。
    expect(m.size).toBeCloseTo(0.04);
    expect(m.sizeAttenuation).toBe(true);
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

describe('UT-6816 球半径・点滅・マージンプレビュー', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('a 球半径は置いている組の大きさを替え、次に置く組にも効く', () => {
    const { layer: l } = layer();
    l.setCollisionPoints([0, 0, 0], new Float32Array(3));
    l.setCollisionPointRadius(0.05);
    const pts = (): PointsMaterial => (l.root.children.find((c) => c.name === COLLISION_POINTS_NAME) as Points).material as PointsMaterial;
    expect(pts().size).toBeCloseTo(0.1);
    l.setCollisionPointRadius(0);
    expect(pts().size).toBeCloseTo(0.1);
    l.setCollisionPoints([0, 0, 0], new Float32Array(6));
    expect(pts().size).toBeCloseTo(0.1);
  });
  it('b 点滅は組があるときだけ 500 ms ごとに表示を反転し、止めると表示へ戻す', () => {
    const { layer: l, render } = layer();
    l.setCollisionFlashing(true);
    expect(l.collisionFlashing()).toBe(false);
    l.setCollisionPoints([0, 0, 0], new Float32Array(3));
    expect(l.collisionFlashing()).toBe(true);
    const pts = l.root.children.find((c) => c.name === COLLISION_POINTS_NAME)!;
    render.mockClear();
    vi.advanceTimersByTime(COLLISION_FLASH_INTERVAL_MS);
    expect(pts.visible).toBe(false);
    expect(render).toHaveBeenCalled();
    vi.advanceTimersByTime(COLLISION_FLASH_INTERVAL_MS);
    expect(pts.visible).toBe(true);
    vi.advanceTimersByTime(COLLISION_FLASH_INTERVAL_MS);
    l.setCollisionFlashing(false);
    expect(pts.visible).toBe(true);
    expect(l.collisionFlashing()).toBe(false);
    l.setCollisionFlashing(true);
    l.setCollisionPoints(null, null);
    expect(l.collisionFlashing()).toBe(false);
  });
  it('c マージンプレビューは前後の箱と接地面のガイドを破線で置き、位置と向きを判定の箱に合わせ、null で外す', () => {
    const { layer: l } = layer();
    const before = { min: [-1, -1, -1] as [number, number, number], max: [1, 1, 1] as [number, number, number] };
    const after = { min: [-1.1, -1.1, -1.1] as [number, number, number], max: [1.1, 1.1, 1.1] as [number, number, number] };
    l.setCollisionPreview({ origin: [5, 6, 7], quaternion: [0, 0, 0, 1], before, after, ground: { box: before, z: -0.95 } });
    const g = l.root.children.find((c) => c.name === COLLISION_PREVIEW_NAME) as Group;
    expect(g).toBeDefined();
    expect(l.collisionPreviewShown()).toBe(true);
    expect(g.position.toArray()).toEqual([5, 6, 7]);
    expect(g.children.map((c) => c.name)).toEqual(['Original-BBox-Preview', 'Adjusted-BBox-Preview', 'Ground-Margin-Preview']);
    const first = g.children[0] as LineSegments;
    const m = first.material as LineDashedMaterial;
    expect(m.color.getHex()).toBe(0x9ca3af);
    expect(m.depthTest).toBe(false);
    expect(m.dashSize).toBeCloseTo(0.06);
    expect(first.geometry.getAttribute('position').count).toBe(24);
    expect(((g.children[1] as LineSegments).material as LineDashedMaterial).color.getHex()).toBe(0x6b7280);
    expect((g.children[2] as LineSegments).geometry.getAttribute('position').count).toBe(8);
    l.setCollisionPreview({ origin: [0, 0, 0], quaternion: [0, 0, 0, 1], before: null, after: null, ground: null });
    expect(l.collisionPreviewShown()).toBe(false);
    l.setCollisionPreview({ origin: [0, 0, 0], quaternion: [0, 0, 0, 1], before: null, after: null, ground: { box: before, z: -0.95 } });
    expect(l.collisionPreviewShown()).toBe(true);
    l.setCollisionPreview(null);
    expect(l.root.children.some((c) => c.name === COLLISION_PREVIEW_NAME)).toBe(false);
    expect(boxEdgeVertices(before)).toHaveLength(72);
    expect(groundGuideVertices(before, 2).filter((_, i) => i % 3 === 2).every((z) => z === 2)).toBe(true);
  });
});

describe('UT-6828 重ねたクラスターの強調の組', () => {
  it('黄・手前・球半径の直径で置き、差し替え・外し・捨てで消す', () => {
    const { layer: l, render } = layer();
    l.setCollisionHighlight([1, 2, 3], new Float32Array(6), 0.03);
    const pts = l.root.children.find((c) => c.name === COLLISION_HIGHLIGHT_NAME) as Points;
    expect(pts.position.toArray()).toEqual([1, 2, 3]);
    expect(pts.renderOrder).toBe(COLLISION_RENDER_ORDER + 1);
    const m = pts.material as PointsMaterial;
    expect(m.color.getHex()).toBe(0xfacc15);
    expect(m.opacity).toBeCloseTo(0.95);
    expect(m.size).toBeCloseTo(0.06);
    expect(m.depthTest).toBe(false);
    expect(l.collisionHighlightCount()).toBe(2);
    expect(render).toHaveBeenCalled();
    l.setCollisionHighlight([0, 0, 0], new Float32Array(3), 0.03);
    expect(l.root.children.filter((c) => c.name === COLLISION_HIGHLIGHT_NAME)).toHaveLength(1);
    expect(l.collisionHighlightCount()).toBe(1);
    l.setCollisionHighlight(null, null, 0.03);
    expect(l.collisionHighlightCount()).toBe(0);
    l.setCollisionHighlight([0, 0, 0], new Float32Array(3), 0);
    expect(l.collisionHighlightCount()).toBe(0);
    l.setCollisionHighlight([0, 0, 0], new Float32Array(3), 0.02);
    l.dispose();
    expect(l.collisionHighlightCount()).toBe(0);
  });
});

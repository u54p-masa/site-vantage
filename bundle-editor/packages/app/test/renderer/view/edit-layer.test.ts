// renderer/view/edit-layer.ts(詳細設計 §4.27。test-unit/app-edit-draft.yml の UT-715)。
// edit-icons.ts の canvas は空のテクスチャに差し替える(node に canvas が無いため)。
import { describe, expect, it, vi } from 'vitest';
import { Points, PointsMaterial, Scene, Texture, type Material, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { Vec3 } from '@bundle-editor/core/geometry';
import type { PlacedHandle } from '../../../src/renderer/edit/handles.ts';
import { EditLayer, type EditSceneState } from '../../../src/renderer/view/edit-layer.ts';

vi.mock('../../../src/renderer/view/edit-icons.ts', () => ({ iconTexture: () => new Texture() }));

const base = (mode: 'pano' | 'cloud'): EditSceneState => ({
  mode,
  volumes: [],
  selectedId: null,
  invalidId: null,
  hoverId: null,
  masks2d: [],
  pano: mode === 'pano' ? { position: [0, 0, 0], quaternion: [0, 0, 0, 1] } : null,
  handles: [],
  draft: null,
  guide: null,
  outlinesOnly: false,
  worldPerPx: () => 0.01,
});

const P = (x: number, y: number): Vec3 => [x, y, 1];
const ALL_HANDLES: PlacedHandle[] = [
  { handle: { kind: 'corner', index: 0 }, position: P(0, 0) },
  { handle: { kind: 'edge', index: 0 }, position: P(1, 0) },
  { handle: { kind: 'vertex', index: 0 }, position: P(2, 0) },
  { handle: { kind: 'midpoint', index: 0 }, position: P(3, 0) },
  { handle: { kind: 'rotate' }, position: P(4, 0) },
  { handle: { kind: 'height', which: 'top' }, position: P(5, 0) },
  { handle: { kind: 'height', which: 'bottom' }, position: P(6, 0) },
];

const ROWS: Record<string, Partial<EditSceneState>> = {
  polygon: {
    draft: { points: [P(0, 0), P(4, 0), P(4, 4)], closable: P(0, 0), solid: [[P(0, 0), P(4, 0)], [P(4, 0), P(4, 4)]], dashed: [[P(4, 4), P(0, 4)], [P(0, 4), P(0, 0)]], invalid: true },
  },
  rect: { draft: { points: [P(0, 0)], closable: null, solid: [], dashed: [[P(0, 0), P(2, 0)], [P(2, 0), P(2, 3)], [P(2, 3), P(0, 3)], [P(0, 3), P(0, 0)]], invalid: false } },
  handles: { handles: ALL_HANDLES },
  guide: { guide: { center: P(0, 0), radius: 2 } },
};

function drawn(layer: EditLayer): Object3D[] {
  return layer.group.children;
}

describe('UT-715 置いている途中の図形・ハンドル・回転の案内の円は、パノラマ表示・点群表示とも transparent: true・depthTest: false の材質で、線は LineSegments2、点は Points で描く', () => {
  it('UT-715 1. 描くものの材質はすべて transparent・depthTest なし', () => {
    for (const mode of ['pano', 'cloud'] as const) {
      for (const [name, row] of Object.entries(ROWS)) {
        const layer = new EditLayer(new Scene());
        layer.update({ ...base(mode), ...row });
        const objects = drawn(layer);
        expect(objects.length, `${mode} ${name}`).toBeGreaterThan(0);
        for (const o of objects) {
          const m = (o as unknown as { material: Material }).material;
          expect([m.transparent, m.depthTest], `${mode} ${name}`).toEqual([true, false]);
        }
        layer.dispose();
      }
    }
  });

  it('UT-715 2. 線は LineSegments2 + LineMaterial(実線 3 px・破線と案内の円 2 px)、点は Points + PointsMaterial(sizeAttenuation なし)', () => {
    const layer = new EditLayer(new Scene());
    const lines = (row: Partial<EditSceneState>) => {
      layer.update({ ...base('cloud'), ...row });
      return drawn(layer)
        .filter((o) => o instanceof LineSegments2)
        .map((o) => {
          const m = (o as LineSegments2).material;
          expect(m).toBeInstanceOf(LineMaterial);
          return [m.linewidth, m.dashed];
        });
    };
    expect(lines(ROWS['polygon']!)).toEqual([
      [3, false],
      [2, true],
    ]);
    expect(lines(ROWS['rect']!)).toEqual([[2, true]]);
    expect(lines(ROWS['guide']!)).toEqual([[2, true]]);
    for (const row of [ROWS['polygon']!, ROWS['rect']!, ROWS['handles']!]) {
      layer.update({ ...base('pano'), ...row });
      const points = drawn(layer).filter((o) => o instanceof Points);
      expect(points.length).toBeGreaterThan(0);
      for (const p of points) {
        const m = (p as Points).material as PointsMaterial;
        expect(m).toBeInstanceOf(PointsMaterial);
        expect(m.sizeAttenuation).toBe(false);
      }
    }
    layer.dispose();
  });
});

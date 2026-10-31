// renderer/view/edit-layer.ts(詳細設計 §4.27・§4.39。test-unit/app-edit-draft.yml の UT-715、app-pano-equirect.yml の UT-W305)。
// edit-icons.ts の canvas は空のテクスチャに差し替える(node に canvas が無いため)。
import { describe, expect, it, vi } from 'vitest';
import { LineSegments, Mesh, Points, PointsMaterial, Scene, Texture, type Material, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { Mask2d, Vec3 } from '@bundle-editor/core/geometry';
import { EDIT_COLORS } from '../../../src/renderer/edit/edit-look.ts';
import { latLonPolylineToPlane } from '../../../src/renderer/view/equirect-plane.ts';
import { A } from '../edit/fixtures.ts';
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

describe('UT-W305 平面の EditLayer は輪郭・下書き・ハンドル・枠を z 0 の写しで描き、ボリュームと回転の案内を描かず、描く順は輪郭 → 枠 → 下書き・ハンドル(test-unit/app-pano-equirect.yml)', () => {
  const mask: Mask2d = { id: 'R', target: { dataset: 'd', index: 0 }, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 } };
  const plane = (s: number, extra: Partial<EditSceneState> = {}): EditSceneState => ({
    ...base('pano'),
    plane: true,
    volumes: [A],
    masks2d: [mask],
    selectedId: 'R',
    handles: [{ handle: { kind: 'corner', index: 0 }, position: [-170, 10, 0] }],
    guide: { center: [0, 0, 0], radius: 2 },
    frame: [[[-30, 26, 0], [30, 26, 0], [30, -26, 0], [-30, -26, 0], [-30, 26, 0]]],
    worldPerPx: () => 1 / s,
    liftOutline: (edges) => [latLonPolylineToPlane(edges.flat()).map(([x, y]): Vec3 => [x, y, 0])],
    ...extra,
  });
  const positions = (o: Object3D): number[] => {
    const g = (o as unknown as { geometry: { getAttribute(n: string): { array: ArrayLike<number> } | undefined } }).geometry;
    const a = g.getAttribute('position') ?? g.getAttribute('instanceStart');
    return Array.from(a?.array ?? []);
  };
  it('UT-W305 1・2', () => {
    const layer = new EditLayer(new Scene());
    layer.update(plane(2));
    const objects = drawn(layer);
    for (const o of objects) {
      const p = positions(o);
      for (let i = 2; i < p.length; i += 3) expect(p[i]).toBe(0);
      for (let i = 0; i < p.length; i += 3) expect(Math.abs(p[i]!)).toBeLessThanOrEqual(360);
      const m = (o as unknown as { material: Material }).material;
      expect([m.transparent, m.depthTest]).toEqual([true, false]);
    }
    // 輪郭(細い線)の外接の X の中点は [−180, 180)。
    const outline = objects.filter((o) => o instanceof LineSegments && !(o instanceof LineSegments2));
    expect(outline).toHaveLength(1);
    const xs = positions(outline[0]!).filter((_, i) => i % 3 === 0);
    const mid = (Math.min(...xs) + Math.max(...xs)) / 2;
    expect(mid >= -180 && mid < 180).toBe(true);
    // ボリュームの辺・面(Mesh)と回転の案内(紫の破線)は無い。
    expect(objects.filter((o) => o instanceof Mesh && !(o instanceof LineSegments2))).toHaveLength(0);
    expect(objects.filter((o) => o instanceof LineSegments2 && (o.material as LineMaterial).color.getHex() === EDIT_COLORS.rotate)).toHaveLength(0);
    // 描く順: 輪郭 < 枠 < ハンドル。
    const frames = objects.filter((o) => o instanceof LineSegments2);
    const handles = objects.filter((o) => o instanceof Points);
    expect(frames.length).toBe(2);
    expect(Math.max(outline[0]!.renderOrder)).toBeLessThan(Math.min(...frames.map((o) => o.renderOrder)));
    expect(Math.max(...frames.map((o) => o.renderOrder))).toBeLessThan(Math.min(...handles.map((o) => o.renderOrder)));
    layer.dispose();
  });
  it('UT-W305 3. 破線の長さは 1 / s', () => {
    const layer = new EditLayer(new Scene());
    const draft = { points: [[-170, 10, 0] as Vec3], closable: null, solid: [], dashed: [[[-170, 10, 0], [-190, 10, 0]] as Vec3[]], invalid: false };
    const dash = (s: number): number => {
      layer.update(plane(s, { draft, frame: null }));
      const m = drawn(layer).filter((o) => o instanceof LineSegments2 && (o.material as LineMaterial).dashed).map((o) => (o as LineSegments2).material.dashSize);
      expect(m).toHaveLength(1);
      return m[0]!;
    };
    expect(dash(8) / dash(2)).toBeCloseTo(1 / 4, 12);
    layer.dispose();
  });
});

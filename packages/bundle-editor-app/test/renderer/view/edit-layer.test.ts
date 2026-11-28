// renderer/view/edit-layer.ts(詳細設計 §4.27・§4.39・§4.43。test-unit/app-edit-draft.yml の UT-715、app-pano-equirect.yml の UT-W305、app-volume-occlusion.yml の UT-941・UT-942・UT-950、app-vertical-volume.yml の UT-1200・UT-1201、app-edit-draft.yml の UT-1262)。
// edit-icons.ts の canvas は空のテクスチャに差し替える(node に canvas が無いため)。
import { describe, expect, it, vi } from 'vitest';
import { Color, DoubleSide, LineSegments, Mesh, Points, PointsMaterial, Scene, ShaderMaterial, Texture, type Material, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import type { Mask2d, Vec3 } from '@bundle-editor/core/geometry';
import { DRAFT_LOOK, EDIT_COLORS, HANDLE_LOOKS, iconSidePx, type PointLook } from '../../../src/renderer/edit/edit-look.ts';
import { latLonPolylineToPlane } from '../../../src/renderer/view/equirect-plane.ts';
import { A } from '../edit/fixtures.ts';
import type { PlacedHandle } from '../../../src/renderer/edit/handles.ts';
import { axisScreenAngle, EditLayer, ORDER, volumeEdgeSegments, volumeFaceTriangles, type EditSceneState } from '../../../src/renderer/view/edit-layer.ts';
import { horizontal, V1 } from '../edit/vertical-fixtures.ts';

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
  const mask: Mask2d = { id: 'R', target: { dataset: 'd', index: 0 }, shape: { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 }, panorama: { method: 'gaussian', strengthDeg: 1, fillColor: '#808080' } };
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

// ---- 点群表示のボリュームの見え方(詳細設計 §4.43。test-unit/app-volume-occlusion.yml の UT-941・UT-942・UT-950) ----

/** ボリュームの辺(LineSegments2)を [太さ, 点線か, 不透明度, 色, 見える所か裏の所か] で。 */
function volumeEdges(layer: EditLayer): [number, boolean, number, number, string][] {
  return drawn(layer)
    .filter((o): o is LineSegments2 => o instanceof LineSegments2)
    .map((o) => {
      const m = o.material;
      const part = m.fragmentShader.includes('if (!behindVolume()) discard;') ? 'hidden' : m.fragmentShader.includes('if (behindVolume()) discard;') ? 'visible' : 'none';
      return [m.linewidth, m.dashed, m.opacity, m.color.getHex(), part];
    });
}
const faces = (layer: EditLayer): Mesh[] => drawn(layer).filter((o): o is Mesh => o instanceof Mesh && !(o instanceof LineSegments2));

describe('UT-941 ボリュームの辺は見える所の実線と裏の所の点線の 2 つを同じ色・同じ太さで描き、選択中は 3 px と面(不透明度 0.3)、ほかは 2 px で面なし', () => {
  const other = { ...A, id: 'B' };
  it('UT-941 1. 選択中・ほか・カーソルを載せたほか・形の誤り', () => {
    const layer = new EditLayer(new Scene());
    for (const mode of ['cloud', 'pano'] as const) {
      layer.update({ ...base(mode), volumes: [A], selectedId: 'A' });
      expect(volumeEdges(layer)).toEqual([
        [3, true, 1, EDIT_COLORS.accent, 'hidden'],
        [3, false, 1, EDIT_COLORS.accent, 'visible'],
      ]);
      expect(faces(layer)).toHaveLength(1);
    }
    layer.update({ ...base('cloud'), volumes: [other] });
    expect(volumeEdges(layer)).toEqual([
      [2, true, 0.7, EDIT_COLORS.other, 'hidden'],
      [2, false, 0.7, EDIT_COLORS.other, 'visible'],
    ]);
    expect(faces(layer)).toHaveLength(0);
    layer.update({ ...base('cloud'), volumes: [other], hoverId: 'B' });
    expect(volumeEdges(layer).map((e) => [e[0], e[2]])).toEqual([
      [2, 1],
      [2, 1],
    ]);
    layer.update({ ...base('cloud'), volumes: [A], selectedId: 'A', invalidId: 'A' });
    expect(volumeEdges(layer).map((e) => e[3])).toEqual([EDIT_COLORS.invalid, EDIT_COLORS.invalid]);
    layer.dispose();
  });
  it('UT-941 2. 面は ShaderMaterial(色・不透明度 0.3・両面・transparent・depthTest なし・depthWrite なし)で裏を捨て、辺の材質も transparent・depthTest なし', () => {
    const layer = new EditLayer(new Scene());
    layer.update({ ...base('cloud'), volumes: [A], selectedId: 'A' });
    const m = faces(layer)[0]!.material as ShaderMaterial;
    expect(m).toBeInstanceOf(ShaderMaterial);
    expect([(m.uniforms['uColor']!.value as Color).getHex(), m.uniforms['uOpacity']!.value, m.side, m.transparent, m.depthTest, m.depthWrite]).toEqual([
      EDIT_COLORS.accent,
      0.3,
      DoubleSide,
      true,
      false,
      false,
    ]);
    expect(m.fragmentShader).toContain('if (behindVolume()) discard;');
    for (const o of drawn(layer).filter((x) => x instanceof LineSegments2)) {
      const lm = (o as LineSegments2).material;
      expect([lm.transparent, lm.depthTest, lm.depthWrite]).toEqual([true, false, false]);
    }
    layer.dispose();
  });
});

describe('UT-942 描く順は ボリュームの面 → 裏の点線 → 見える実線 → 2D マスクの輪郭 → 枠 → 置いている途中の図形・案内の円・ハンドル', () => {
  it('UT-942 1・2', () => {
    expect(ORDER.faces).toBeLessThan(ORDER.hiddenEdges);
    expect(ORDER.hiddenEdges).toBeLessThan(ORDER.edges);
    expect(ORDER.edges).toBeLessThan(ORDER.maskOutline);
    expect(ORDER.maskOutline).toBeLessThan(ORDER.frameOutline);
    expect(Math.max(ORDER.frameOutline, ORDER.frame)).toBeLessThan(Math.min(ORDER.draftLines, ORDER.guide, ORDER.draftPoints, ORDER.handles));
    const layer = new EditLayer(new Scene());
    layer.update({ ...base('cloud'), volumes: [A], selectedId: 'A', handles: ALL_HANDLES, guide: { center: P(0, 0), radius: 2 } });
    const objects = drawn(layer);
    const orderOf = (o: Object3D): number => o.renderOrder;
    const face = orderOf(faces(layer)[0]!);
    const edges = objects.filter((o) => o instanceof LineSegments2 && (o.material as LineMaterial).color.getHex() === EDIT_COLORS.accent);
    const hidden = edges.filter((o) => (o as LineSegments2).material.dashed).map(orderOf);
    const visible = edges.filter((o) => !(o as LineSegments2).material.dashed).map(orderOf);
    const rest = objects.filter((o) => o instanceof Points || (o instanceof LineSegments2 && (o.material as LineMaterial).color.getHex() === EDIT_COLORS.rotate)).map(orderOf);
    expect(face).toBeLessThan(Math.min(...hidden));
    expect(Math.max(...hidden)).toBeLessThan(Math.min(...visible));
    expect(Math.max(...visible)).toBeLessThan(Math.min(...rest));
    layer.dispose();
  });
});

describe('UT-950 点群の深度は辺と面の材質で同じ uniform を共有して書き、点線の長さはそのたびに 1 px の長さで換算し直す', () => {
  it('UT-950 1・2', () => {
    let perPx = 0.01;
    const layer = new EditLayer(new Scene());
    layer.update({ ...base('cloud'), volumes: [A, { ...A, id: 'B' }], selectedId: 'A', worldPerPx: () => perPx });
    const materials = [...drawn(layer).filter((o) => o instanceof LineSegments2).map((o) => (o as LineSegments2).material), faces(layer)[0]!.material as ShaderMaterial];
    expect(materials).toHaveLength(5);
    const on = materials[0]!.uniforms['uHideOn'];
    for (const m of materials) expect(m.uniforms['uHideOn']).toBe(on);
    const dashed = materials.filter((m) => m instanceof LineMaterial && m.dashed) as LineMaterial[];
    expect(dashed.map((m) => [m.dashSize, m.gapSize])).toEqual([
      [0.06, 0.04],
      [0.06, 0.04],
    ]);
    const texture = new Texture();
    perPx = 0.05;
    layer.setCloudDepth({ texture, width: 800, height: 600, near: 0.1, far: 10000, ortho: false, pixelRatio: 1 });
    expect([on!.value, materials[4]!.uniforms['uHideDepth']!.value]).toEqual([true, texture]);
    for (const m of dashed) {
      expect(m.dashSize).toBeCloseTo(0.3, 12);
      expect(m.gapSize).toBeCloseTo(0.2, 12);
    }
    layer.setCloudDepth(null);
    expect(on!.value).toBe(false);
    // 1 px の長さが 0 以下なら 1 px = 1 とみなす。
    perPx = 0;
    layer.setCloudDepth(null);
    expect(dashed.map((m) => [m.dashSize, m.gapSize])).toEqual([
      [6, 4],
      [6, 4],
    ]);
    layer.dispose();
  });
});

// ---- 垂直のボリューム(詳細設計 §4.58。単体試験仕様 test-unit/app-vertical-volume.yml の UT-1200・UT-1201) ----

describe('UT-1200 柱の辺と面は局所座標で組んでサイト座標にし、垂直では手前・奥の面と厚みの辺になる', () => {
  const H1 = horizontal(
    'H1',
    {
      type: 'polygon',
      points: [
        [1.75, 0],
        [2.125, 0],
        [2.125, 2],
        [1.75, 2],
      ],
    },
    1,
    2,
  );
  const r = (p: readonly number[]): string => p.map((x) => Math.round(x * 1e9) / 1e9 + 0).join(',');
  const segKey = ([a, b]: readonly [Vec3, Vec3]): string => [r(a), r(b)].sort().join('|');
  const area = (tris: readonly Vec3[]): number => {
    let sum = 0;
    for (let i = 0; i + 2 < tris.length; i += 3) {
      const [a, b, c] = [tris[i]!, tris[i + 1]!, tris[i + 2]!];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      sum += Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2;
    }
    return sum;
  };

  it('UT-1200 1〜3', () => {
    const want = new Set<string>();
    const yz = [
      [0, 1],
      [2, 1],
      [2, 2],
      [0, 2],
    ] as const;
    for (const x of [1.75, 2.125]) yz.forEach(([y, z], i) => want.add(segKey([[x, y, z], [x, yz[(i + 1) % 4]![0], yz[(i + 1) % 4]![1]]])));
    for (const [y, z] of yz) want.add(segKey([[1.75, y, z], [2.125, y, z]]));
    const edges = volumeEdgeSegments(V1);
    expect(new Set(edges.map(segKey))).toEqual(want);
    expect(want.size).toBe(12);
    const corners = new Set(['1.75', '2.125'].flatMap((x) => yz.map(([y, z]) => `${x},${y},${z}`)));
    const tris = volumeFaceTriangles(V1);
    expect(tris.every((p) => corners.has(r(p)))).toBe(true);
    expect(Math.abs(area(tris) - 6.25)).toBeLessThanOrEqual(1e-12);
    expect(new Set(volumeEdgeSegments(H1).map(segKey))).toEqual(want);
    expect(Math.abs(area(volumeFaceTriangles(H1)) - area(tris))).toBeLessThanOrEqual(1e-12);
  });
});

describe('UT-1201 厚みの矢印の角は画面の 2 点の向きで、2 点の距離が 1 px 未満なら null', () => {
  it('UT-1201 1', () => {
    expect([axisScreenAngle([100, 100], [110, 100]), axisScreenAngle([100, 100], [100, 90]), axisScreenAngle([100, 100], [100.5, 100.5]), axisScreenAngle([100, 100], [101, 100])]).toEqual([0, -Math.PI / 2, null, 0]);
  });
});

describe('UT-1262 ハンドルと置いている途中の点の Points の大きさは iconSidePx(見た目の表の幅・高さの大きい方に余白を足した四角。texture の一辺と同じ)', () => {
  it('UT-1262 1', () => {
    const side = (look: PointLook | null): number => iconSidePx(look as PointLook);
    const sizes = (row: Partial<EditSceneState>): Set<number> => {
      const layer = new EditLayer(new Scene());
      layer.update({ ...base('pano'), ...row });
      const out = new Set(drawn(layer).filter((o) => o instanceof Points).map((o) => ((o as Points).material as PointsMaterial).size));
      layer.dispose();
      return out;
    };
    expect(sizes(ROWS['handles']!)).toEqual(new Set([side(HANDLE_LOOKS.corner), side(HANDLE_LOOKS.height), side(HANDLE_LOOKS.rotate)]));
    expect(sizes(ROWS['polygon']!)).toEqual(new Set([side(DRAFT_LOOK.point), side(DRAFT_LOOK.closable)]));
    expect([side(HANDLE_LOOKS.corner), side(HANDLE_LOOKS.height), side(HANDLE_LOOKS.rotate), side(DRAFT_LOOK.closable)]).toEqual([10 + 8, 32 + 8, 32 + 8, 14 + 8]);
  });
});

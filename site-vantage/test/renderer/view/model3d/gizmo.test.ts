// gizmo.ts(詳細設計 §14.1.3・§14.6.2、機能設計 §13.19.2)。WebGL の無い three のカメラで、ハンドルの当たり・見かけの大きさ・ドラッグを試す。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, type Mesh, type MeshStandardMaterial, OrthographicCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { writeCloudCamera } from '../../../../src/renderer/view/cloud-navigator.ts';
import { GIZMO_ORTHO_SIZE_FACTOR, GIZMO_RENDER_ORDER, type GizmoAxis, TransformGizmo, createSelfOccludingOverlayMaterial, gizmoProbeHandles } from '../../../../src/renderer/view/model3d/gizmo.ts';
import { createOrthoViewCamera, createViewCamera, writeOrthoCamera } from '../../../../src/renderer/view/view-engine.ts';
import { SIZE, cameraAt } from './input-fakes.ts';

function camera() {
  const c = createViewCamera();
  c.aspect = 1;
  c.near = 0.1;
  c.far = 1e4;
  writeCloudCamera(cameraAt(), c);
  return c;
}

/** サイト座標の点の画面の px。 */
function screen(p: Vector3, cam: ReturnType<typeof camera>): { x: number; y: number } {
  const v = p.clone().project(cam);
  return { x: ((v.x + 1) / 2) * SIZE, y: ((1 - v.y) / 2) * SIZE };
}

describe('gizmo', () => {
  it('UT-1492 ギズモはハンドルの当たりを自前の光線で判定し、画面の大きさを距離によらず一定にする', () => {
    const cam = camera();
    const lengths: number[] = [];
    for (const distance of [2, 50]) {
      const target = new Group();
      target.position.set(0, distance, 0);
      const gizmo = new TransformGizmo();
      gizmo.attach(target, 'translate');
      gizmo.update(cam);
      const s = gizmo.root.scale.x;
      // Z の矢印の先(局所 (0, 0, 0.5))の画面の長さ。
      const center = screen(gizmo.root.position, cam);
      const tip = screen(gizmo.root.position.clone().add(new Vector3(0, 0, 0.5 * s)), cam);
      lengths.push(Math.hypot(tip.x - center.x, tip.y - center.y));
      // 2. ハンドルの中心は当たり、外れは当たらない。
      const handle = screen(gizmo.root.position.clone().add(new Vector3(0, 0, 0.3 * s)), cam);
      expect(gizmo.hitTest({ ...handle, width: SIZE, height: SIZE }, cam)).toBe('z');
      expect(gizmo.hitTest({ x: handle.x + 40, y: handle.y - 40, width: SIZE, height: SIZE }, cam)).toBeNull();
      // 出していない間は当たらない。
      gizmo.detach();
      expect(gizmo.hitTest({ ...handle, width: SIZE, height: SIZE }, cam)).toBeNull();
      gizmo.dispose();
    }
    // 1. 両方の距離でハンドルの画面の大きさが同じ(1 px 以内)。
    expect(Math.abs(lengths[0]! - lengths[1]!)).toBeLessThanOrEqual(1);
    expect(lengths[0]).toBeGreaterThan(10);

    // 描く順は透過の列の最後(詳細設計 §14.6.2)。回転の輪と向きの矢印だけは自己遮蔽の素材で深度を比べて書き、ほかは深度を比べない(§62.17.1)。
    const g = new TransformGizmo();
    g.attach(new Group(), 'rotate');
    g.root.traverse((o) => {
      const m = o as Mesh;
      if (m.material === undefined) return;
      expect(m.renderOrder).toBe(GIZMO_RENDER_ORDER);
      const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
      expect(mat.transparent).toBe(true);
      const selfOccluding = mat.depthTest && mat.depthWrite;
      expect(selfOccluding || !mat.depthTest).toBe(true);
    });
    g.dispose();

    // ドラッグ: Z のハンドルを上へ動かすと Z が増え、取り消しで戻る。離すと確定(動かしたら真)。
    const target = new Group();
    target.position.set(0, 10, 0);
    const gizmo = new TransformGizmo();
    gizmo.attach(target, 'translate');
    gizmo.update(cam);
    const s = gizmo.root.scale.x;
    const handle = screen(target.position.clone().add(new Vector3(0, 0, 0.3 * s)), cam);
    expect(gizmo.begin('z', { ...handle, width: SIZE, height: SIZE }, cam)).toBe(true);
    expect(gizmo.drag(handle.x, handle.y - 10)).toBe(true);
    expect(target.position.z).toBeCloseTo(1, 6);
    expect(target.position.x).toBe(0);
    gizmo.cancel();
    expect(target.position.toArray()).toEqual([0, 10, 0]);
    expect(gizmo.begin('z', { ...handle, width: SIZE, height: SIZE }, cam)).toBe(true);
    expect(gizmo.end()).toBe(false);
    expect(gizmo.begin('z', { ...handle, width: SIZE, height: SIZE }, cam)).toBe(true);
    gizmo.drag(handle.x, handle.y - 20);
    expect(gizmo.end()).toBe(true);
    expect(target.position.z).toBeCloseTo(2, 6);
    gizmo.dispose();

    // 3. 原文に IVION のビュー・カメラの抑止・touch-action が無い。
    const source = readFileSync(join(process.cwd(), 'src/renderer/view/model3d/gizmo.ts'), 'utf8');
    for (const word of [/ivion/i, /navvis/i, /touch-?action/i, /getCamera/, /unprojectScreenCoordinates/, /stopImmediatePropagation/, /setGizmoDragging|setGizmoHovered/, /document\./, /MouseEventCoordinatesInterface/]) {
      expect(source, String(word)).not.toMatch(word);
    }
  });
});

// ---- 出す軸の絞り込みと試験の口のギズモの点(詳細設計 §62.17.1・§62.23。単体試験仕様 test-unit/hide-volume-2.yml の UT-7224)----

/** ギズモの子の群(見た目・当たり・補助線)の子の名前の集合。 */
function names(g: TransformGizmo): string[][] {
  return g.root.children.map((group) => [...new Set(group.children.map((c) => c.name))].sort());
}

const px =
  (cam: ReturnType<typeof camera>) =>
  (p: readonly [number, number, number]): { x: number; y: number } | null => {
    const v = new Vector3(p[0], p[1], p[2]).project(cam);
    return v.z > 1 ? null : { x: ((v.x + 1) / 2) * SIZE, y: ((1 - v.y) / 2) * SIZE };
  };

/** 位置 (0, 5, 0) に置いたギズモ(カメラは原点から +Y を向く)。 */
function placed(mode: 'translate' | 'rotate' | 'scale', axes: ReadonlySet<GizmoAxis> | null = null): { gizmo: TransformGizmo; cam: ReturnType<typeof camera> } {
  const cam = camera();
  const gizmo = new TransformGizmo();
  gizmo.axes = axes;
  const target = new Group();
  target.position.set(0, 5, 0);
  gizmo.attach(target, mode);
  gizmo.update(cam);
  return { gizmo, cam };
}

describe('UT-7224 TransformGizmo.axes と gizmoProbeHandles', () => {
  it('axes の既定は null で、移動は x・y・z・xy、回転は x・y・z の全部のハンドル・当たり・補助線を持つ(3D モデルの振る舞いのまま)', () => {
    expect(new TransformGizmo().axes).toBeNull();
    const t = placed('translate').gizmo;
    expect(names(t)).toEqual([
      ['x', 'xy', 'y', 'z'],
      ['x', 'xy', 'y', 'z'],
      ['x', 'xy', 'y', 'z'],
    ]);
    const r = placed('rotate').gizmo;
    for (const n of names(r)) expect(n).toEqual(['x', 'y', 'z']);
  });

  it('回転で axes = {z} なら z の輪だけを残し、hitTest は z か null だけを返す', () => {
    const { gizmo, cam } = placed('rotate', new Set<GizmoAxis>(['z']));
    for (const n of names(gizmo)) expect(n).toEqual(['z']);
    const picker = gizmo.root.children.find((c) => c.name === 'picker')!;
    expect(picker.children.map((c) => c.name)).toEqual(['z']);
    const seen = new Set<string | null>();
    for (let x = 0; x <= SIZE; x += 4) for (let y = 0; y <= SIZE; y += 4) seen.add(gizmo.hitTest({ x, y, width: SIZE, height: SIZE }, cam));
    expect([...seen].every((a) => a === null || a === 'z')).toBe(true);
    expect(seen.has('z')).toBe(true);
  });

  it('付けた後に axes を替えると作り直し、同じ中身の集合では作り直さず、null へ戻すと全部の軸に戻る', () => {
    const { gizmo } = placed('rotate');
    const before = gizmo.root.children[0];
    gizmo.axes = new Set<GizmoAxis>(['z']);
    expect(gizmo.root.children[0]).not.toBe(before);
    expect(names(gizmo)[0]).toEqual(['z']);
    const built = gizmo.root.children[0];
    gizmo.axes = new Set<GizmoAxis>(['z']);
    expect(gizmo.root.children[0]).toBe(built);
    gizmo.axes = null;
    expect(names(gizmo)[0]).toEqual(['x', 'y', 'z']);
    gizmo.dispose();
  });

  it('付ける前に axes を置いても作り直さず、付けたときに絞った形で作る', () => {
    const g = new TransformGizmo();
    g.axes = new Set<GizmoAxis>(['x', 'z']);
    expect(g.root.children).toHaveLength(0);
    g.attach(new Group(), 'translate');
    expect(names(g)[0]).toEqual(['x', 'z']);
  });

  it('gizmoProbeHandles は移動で center・x・y・z、回転で加えて rx・ry・rz、axes で絞った軸の点だけ、出していなければ空を返す', () => {
    const t = placed('translate');
    expect(gizmoProbeHandles(t.gizmo, px(t.cam)).map((h) => h.name)).toEqual(['center', 'x', 'y', 'z']);
    const r = placed('rotate');
    expect(gizmoProbeHandles(r.gizmo, px(r.cam)).map((h) => h.name)).toEqual(['center', 'x', 'y', 'z', 'rx', 'ry', 'rz']);
    const rz = placed('rotate', new Set<GizmoAxis>(['z']));
    expect(gizmoProbeHandles(rz.gizmo, px(rz.cam)).map((h) => h.name)).toEqual(['center', 'z', 'rz']);
    const s = placed('scale');
    const handles = gizmoProbeHandles(s.gizmo, px(s.cam));
    expect(handles.map((h) => h.name)).toEqual(['center', 'x', 'y', 'z']);
    // 中心はギズモの位置(画面の中央)に写る。
    expect(handles[0]!.x).toBeCloseTo(SIZE / 2, 6);
    expect(handles[0]!.y).toBeCloseTo(SIZE / 2, 6);
    t.gizmo.detach();
    expect(gizmoProbeHandles(t.gizmo, px(t.cam))).toEqual([]);
    expect(gizmoProbeHandles(new TransformGizmo(), px(t.cam))).toEqual([]);
    // 写せない点は除く。
    expect(gizmoProbeHandles(r.gizmo, () => null)).toEqual([]);
  });
});

describe('UT-7462 回転の輪と向きの矢印は自己遮蔽の素材', () => {
  const visibleMeshes = (g: TransformGizmo): Mesh[] => {
    const out: Mesh[] = [];
    g.root.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh !== true) return;
      const mat = m.material as MeshStandardMaterial;
      if (mat.opacity > 0) out.push(m);
    });
    return out;
  };
  it('a〜d', () => {
    const g = new TransformGizmo();
    g.attach(new Group(), 'rotate');
    const rot = visibleMeshes(g);
    const rings = rot.filter((m) => m.geometry.type === 'TorusGeometry' && (m.material as MeshStandardMaterial).isMeshStandardMaterial === true);
    const arrows = rot.filter((m) => m.geometry.type === 'CylinderGeometry');
    expect(rings.length).toBe(3);
    expect(arrows.length).toBe(3);
    for (const m of [...rings, ...arrows]) {
      const mat = m.material as MeshStandardMaterial;
      expect(mat.transparent).toBe(true);
      expect(mat.depthTest).toBe(true);
      expect(mat.depthWrite).toBe(true);
      expect(m.renderOrder).toBe(1000);
    }
    g.attach(new Group(), 'translate');
    for (const m of visibleMeshes(g)) {
      const mat = m.material as MeshStandardMaterial;
      expect(mat.depthTest).toBe(false);
      expect(mat.depthWrite).toBe(false);
    }
    g.dispose();
    const mat = createSelfOccludingOverlayMaterial(0xff0000);
    const shader = { vertexShader: 'void main() {\n#include <project_vertex>\n}' } as Parameters<NonNullable<typeof mat.onBeforeCompile>>[0];
    mat.onBeforeCompile(shader, undefined as never);
    expect(shader.vertexShader).toContain('gl_Position.z = mix(gl_Position.z, -gl_Position.w, 0.999);');
    mat.dispose();
  });
});

describe('UT-7463 平行投影の大きさの係数', () => {
  it('a〜c', () => {
    expect(GIZMO_ORTHO_SIZE_FACTOR).toBe(0.2);
    const g = new TransformGizmo();
    g.attach(new Group(), 'translate');
    const cam = new OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
    cam.position.set(0, 0, 50);
    cam.updateMatrixWorld(true);
    g.update(cam);
    expect(g.root.scale.x).toBeCloseTo(4, 9);
    cam.zoom = 2;
    cam.updateProjectionMatrix();
    g.update(cam);
    expect(g.root.scale.x).toBeCloseTo(2, 9);
    g.dispose();
  });
});

// ---- 平行投影のドラッグの光線(詳細設計 §53.9。不具合 20261109-site-vantage-ortho-gizmo-drag)----
describe('UT-1494 平行投影ではドラッグの光線を視線の向きに平行に作り、モデルがカーソルの移動と同じ量だけ動く', () => {
  function orthoCamera(): OrthographicCamera {
    const c = createOrthoViewCamera();
    writeOrthoCamera({ ...cameraAt(), orthoMpp: 20 / SIZE }, c, SIZE, SIZE);
    return c;
  }
  const px = 20 / SIZE; // 1 px のサイト座標の長さ(m)

  it.each([
    ['x', 50, 0, [5, 0, 0]],
    ['z', 0, -30, [0, 0, 3]],
  ] as const)('軸 %s を (%d, %d) px ドラッグすると %j m 動く(画面の中心から外れた位置でも)', (axis, dx, dy, moved) => {
    const cam = orthoCamera();
    const target = new Group();
    target.position.set(3, 10, 1);
    target.updateMatrixWorld(true);
    const g = new TransformGizmo();
    g.attach(target, 'translate');
    g.update(cam);
    const at = screen(target.position.clone(), cam as unknown as ReturnType<typeof camera>);
    expect(g.begin(axis as GizmoAxis, { x: at.x, y: at.y, width: SIZE, height: SIZE }, cam)).toBe(true);
    g.drag(at.x + dx, at.y + dy);
    g.end();
    expect(target.position.x - 3).toBeCloseTo(moved[0], 6);
    expect(target.position.y - 10).toBeCloseTo(moved[1], 6);
    expect(target.position.z - 1).toBeCloseTo(moved[2], 6);
    expect(px).toBeCloseTo(0.1, 9);
    g.dispose();
  });
});

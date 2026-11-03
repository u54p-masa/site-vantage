// gizmo.ts(詳細設計 §14.1.3・§14.6.2、機能設計 §13.19.2)。WebGL の無い three のカメラで、ハンドルの当たり・見かけの大きさ・ドラッグを試す。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Group, type Mesh, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { writeCloudCamera } from '../../../../src/renderer/view/cloud-navigator.ts';
import { GIZMO_RENDER_ORDER, TransformGizmo } from '../../../../src/renderer/view/model3d/gizmo.ts';
import { createViewCamera } from '../../../../src/renderer/view/view-engine.ts';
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

    // 描く順は透過の列の最後で、深度を比べない(詳細設計 §14.6.2)。
    const g = new TransformGizmo();
    g.attach(new Group(), 'rotate');
    g.root.traverse((o) => {
      const m = o as Mesh;
      if (m.material === undefined) return;
      expect(m.renderOrder).toBe(GIZMO_RENDER_ORDER);
      const mat = Array.isArray(m.material) ? m.material[0]! : m.material;
      expect(mat.transparent).toBe(true);
      expect(mat.depthTest).toBe(false);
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

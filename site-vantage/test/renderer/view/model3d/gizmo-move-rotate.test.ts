// 移動のギズモに添える水平の回転(詳細設計 §14.14.11、機能設計 §13.19.5)。WebGL の無い three のカメラで、象限・円弧の当たり・回転のドラッグ・作り直しの時機と、
// Model3dController が設定をギズモへ渡すこと・円弧のドラッグを簡易物理へ回転として渡すことを試す。
import { Group, type Mesh, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { writeCloudCamera } from '../../../../src/renderer/view/cloud-navigator.ts';
import { MOVE_ROTATE_ARC_RADIUS, QUADRANT_HYSTERESIS, TransformGizmo, gizmoProbeHandles, nearestQuadrant, quadrantAngle } from '../../../../src/renderer/view/model3d/gizmo.ts';
import type { ModelPhysicsPort } from '../../../../src/renderer/services/model-physics.service.ts';
import { createViewCamera } from '../../../../src/renderer/view/view-engine.ts';
import { SIZE, model3dHarness } from './input-fakes.ts';

/** (0, −6, 6) から原点を斜め 45° に見下ろすカメラ。 */
function slantCamera() {
  const c = createViewCamera();
  c.aspect = 1;
  c.near = 0.1;
  c.far = 1e4;
  writeCloudCamera({ position: [0, -6, 6], yaw: 90, pitch: -45, fov: 60 }, c);
  c.updateMatrixWorld(true);
  return c;
}

const pxOf =
  (cam: ReturnType<typeof slantCamera>) =>
  (p: readonly [number, number, number]): { x: number; y: number } | null => {
    const v = new Vector3(p[0], p[1], p[2]).project(cam);
    return v.z > 1 ? null : { x: ((v.x + 1) / 2) * SIZE, y: ((1 - v.y) / 2) * SIZE };
  };

/** ギズモの子の群(見た目・当たり・補助線)の子の名前の集合。 */
function names(g: TransformGizmo): string[][] {
  return g.root.children.map((group) => [...new Set(group.children.map((c) => c.name))].sort());
}

/** 当たりの XY 平面の箱の局所の X の最大(象限の回転の前)。 */
function xyPickerMaxX(g: TransformGizmo): number {
  const picker = g.root.children.find((c) => c.name === 'picker')!;
  const geometry = (picker.children.find((c) => c.name === 'xy') as Mesh).geometry;
  geometry.computeBoundingBox();
  return geometry.boundingBox!.max.x;
}

function placed(moveWithRotate: boolean, target = new Group()) {
  const cam = slantCamera();
  const gizmo = new TransformGizmo();
  gizmo.moveWithRotate = moveWithRotate;
  gizmo.attach(target, 'translate');
  gizmo.update(cam);
  return { gizmo, cam, target, px: pxOf(cam) };
}

describe('UT-8698 nearestQuadrant と quadrantAngle', () => {
  it('1〜4', () => {
    const q = { sx: 1, sy: 1 } as const;
    // 1. 4 つの象限: カメラへの向きの X・Y の符号。
    expect(nearestQuadrant(new Vector3(1, 1, 1), { sx: -1, sy: -1 })).toEqual({ sx: 1, sy: 1 });
    expect(nearestQuadrant(new Vector3(-1, 1, 1), q)).toEqual({ sx: -1, sy: 1 });
    expect(nearestQuadrant(new Vector3(-1, -1, 1), q)).toEqual({ sx: -1, sy: -1 });
    expect(nearestQuadrant(new Vector3(1, -1, 1), q)).toEqual({ sx: 1, sy: -1 });
    // 2. 境目: 水平の成分に対する割合が ±0.1 の内側の成分は直前を保ち、外側で切り替える。同じなら同じ物を返す。
    const near = (QUADRANT_HYSTERESIS - 0.01) / Math.sqrt(1 - (QUADRANT_HYSTERESIS - 0.01) ** 2);
    expect(nearestQuadrant(new Vector3(-near, 1, 0), q)).toBe(q);
    const far = (QUADRANT_HYSTERESIS + 0.01) / Math.sqrt(1 - (QUADRANT_HYSTERESIS + 0.01) ** 2);
    expect(nearestQuadrant(new Vector3(-far, 1, 0), q)).toEqual({ sx: -1, sy: 1 });
    // 3. 真上・真下(水平の成分が全体の 5% 未満)と長さ 0 は直前を保つ。
    const prev = { sx: -1, sy: 1 } as const;
    expect(nearestQuadrant(new Vector3(0.04, -0.01, 1), prev)).toBe(prev);
    expect(nearestQuadrant(new Vector3(0.01, 0.01, -1), prev)).toBe(prev);
    expect(nearestQuadrant(new Vector3(0, 0, 0), prev)).toBe(prev);
    // 4. 第一象限から Z 軸まわりに回す角。
    expect(quadrantAngle({ sx: 1, sy: 1 })).toBe(0);
    expect(quadrantAngle({ sx: -1, sy: 1 })).toBeCloseTo(Math.PI / 2, 12);
    expect(quadrantAngle({ sx: -1, sy: -1 })).toBeCloseTo(Math.PI, 12);
    expect(quadrantAngle({ sx: 1, sy: -1 })).toBeCloseTo(-Math.PI / 2, 12);
  });
});

describe('UT-8699 移動のギズモに水平の回転を添える形と作り直しの時機', () => {
  it('1. 既定は偽で、移動は今まで通り(円弧なし、XY 平面の当たりは 0.4 角)。真なら見た目・当たり・補助線に rz を足し、回転・尺度のモードは変えない', () => {
    expect(new TransformGizmo().moveWithRotate).toBe(false);
    const off = placed(false).gizmo;
    expect(names(off)).toEqual([
      ['x', 'xy', 'y', 'z'],
      ['x', 'xy', 'y', 'z'],
      ['x', 'xy', 'y', 'z'],
    ]);
    expect(off.buildsMoveWithRotate).toBe(false);
    expect(xyPickerMaxX(off)).toBeCloseTo(0.5, 6);
    const on = placed(true).gizmo;
    expect(names(on)).toEqual([
      ['rz', 'x', 'xy', 'y', 'z'],
      ['rz', 'x', 'xy', 'y', 'z'],
      ['rz', 'x', 'xy', 'y', 'z'],
    ]);
    expect(on.buildsMoveWithRotate).toBe(true);
    // 当たりの XY 平面は見た目と同じ 0.35 角(角は原点から 0.425 < 円弧の当たりの内側 0.62)。
    expect(xyPickerMaxX(on)).toBeCloseTo(0.425, 6);
    // 回転・尺度のモードは設定によらず今まで通り。
    const r = new TransformGizmo();
    r.moveWithRotate = true;
    r.attach(new Group(), 'rotate');
    for (const n of names(r)) expect(n).toEqual(['x', 'y', 'z']);
    expect(r.buildsMoveWithRotate).toBe(false);
  });

  it('2. 出している最中に切り替えるとその場で作り直し、ドラッグ中は確定・取り消しの後に作り直す。付ける前は作らない', () => {
    const { gizmo, px } = placed(false);
    gizmo.moveWithRotate = true;
    expect(names(gizmo)[0]).toContain('rz');
    gizmo.moveWithRotate = false;
    expect(names(gizmo)[0]).not.toContain('rz');
    // ドラッグ中: X の矢印を掴んでから ON にしても作り直さず、離した後に作り直す。
    const x = gizmoProbeHandles(gizmo, px).find((h) => h.name === 'x')!;
    expect(gizmo.begin('x', { ...x, width: SIZE, height: SIZE }, slantCamera())).toBe(true);
    const built = gizmo.root.children[0];
    gizmo.moveWithRotate = true;
    expect(gizmo.root.children[0]).toBe(built);
    gizmo.end();
    expect(names(gizmo)[0]).toContain('rz');
    // 取り消しの後も同じ。
    expect(gizmo.begin('x', { ...x, width: SIZE, height: SIZE }, slantCamera())).toBe(true);
    gizmo.moveWithRotate = false;
    expect(names(gizmo)[0]).toContain('rz');
    gizmo.cancel();
    expect(names(gizmo)[0]).not.toContain('rz');
    // 付ける前に切り替えても何も作らない。
    const g = new TransformGizmo();
    g.moveWithRotate = true;
    expect(g.root.children).toHaveLength(0);
  });
});

describe('UT-8700 象限・円弧の当たりとドラッグ・試験の口', () => {
  it('1. 象限はカメラに近い側へ移り、XY 平面のハンドルと円弧だけを回す。ドラッグ中は変えない', () => {
    const { gizmo, cam, px } = placed(true);
    // カメラは (0, −6, 6): X の成分 0 は直前(+)を保ち、Y は −。
    expect(gizmo.quadrant).toEqual({ sx: 1, sy: -1 });
    const picker = gizmo.root.children.find((c) => c.name === 'picker')!;
    for (const c of picker.children) expect(c.rotation.z).toBeCloseTo(c.name === 'xy' || c.name === 'rz' ? -Math.PI / 2 : 0, 12);
    // 試験の口の xy と arc は今の象限(+X・−Y)に出る。
    const hs = gizmoProbeHandles(gizmo, px);
    const center = hs.find((h) => h.name === 'center')!;
    const xy = hs.find((h) => h.name === 'xy')!;
    expect(xy.x).toBeGreaterThan(center.x);
    expect(xy.y).toBeGreaterThan(center.y);
    expect(hs.map((h) => h.name)).toEqual(['center', 'x', 'y', 'z', 'xy', 'arc']);
    // 2. 当たり: arc の点は rz、xy の点は xy。
    const arc = hs.find((h) => h.name === 'arc')!;
    expect(gizmo.hitTest({ ...arc, width: SIZE, height: SIZE }, cam)).toBe('rz');
    expect(gizmo.hitTest({ ...xy, width: SIZE, height: SIZE }, cam)).toBe('xy');
    // ドラッグ中はカメラが回っても象限を変えない。
    expect(gizmo.begin('xy', { ...xy, width: SIZE, height: SIZE }, cam)).toBe(true);
    const behind = slantCamera();
    writeCloudCamera({ position: [-6, 6, 6], yaw: -45, pitch: -35, fov: 60 }, behind);
    gizmo.update(behind);
    expect(gizmo.quadrant).toEqual({ sx: 1, sy: -1 });
    gizmo.cancel();
    gizmo.update(behind);
    expect(gizmo.quadrant).toEqual({ sx: -1, sy: 1 });
    // 試験の口の点は移動以外のモードと、添えていない移動では出さない。
    const off = placed(false);
    expect(gizmoProbeHandles(off.gizmo, off.px).map((h) => h.name)).toEqual(['center', 'x', 'y', 'z']);
  });

  it('3. 円弧を矢印の向きへドラッグすると、サイト座標では Z 軸まわりに正の向きへ回り、位置は変えない。取り消しで戻る', () => {
    const { gizmo, cam, target, px } = placed(true);
    const arc = gizmoProbeHandles(gizmo, px).find((h) => h.name === 'arc')!;
    expect(gizmo.begin('rz', { ...arc, width: SIZE, height: SIZE }, cam)).toBe(true);
    // 円弧の真ん中(+X・−Y の象限の −45°)の矢印の向きは (1, 1, 0)/√2。
    const s = gizmo.root.scale.x;
    const a = -Math.PI / 4;
    const mid = new Vector3(Math.cos(a), Math.sin(a), 0).multiplyScalar(MOVE_ROTATE_ARC_RADIUS * s);
    const ahead = px(mid.clone().add(new Vector3(1, 1, 0).normalize().multiplyScalar(0.2 * s)).toArray())!;
    expect(gizmo.drag(ahead.x, ahead.y)).toBe(true);
    const axisAngle = new Vector3(target.quaternion.x, target.quaternion.y, target.quaternion.z);
    expect(axisAngle.x).toBeCloseTo(0, 9);
    expect(axisAngle.y).toBeCloseTo(0, 9);
    expect(axisAngle.z * Math.sign(target.quaternion.w)).toBeGreaterThan(0);
    expect(target.position.toArray()).toEqual([0, 0, 0]);
    gizmo.cancel();
    expect(target.quaternion.equals(new Quaternion())).toBe(true);
  });

  it('4. OBJECT 座標(local)では回転の軸が対象の局所の Z', () => {
    const target = new Group();
    target.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 3);
    const start = target.quaternion.clone();
    const cam = slantCamera();
    const gizmo = new TransformGizmo();
    gizmo.space = 'local';
    gizmo.moveWithRotate = true;
    gizmo.attach(target, 'translate');
    gizmo.update(cam);
    const px = pxOf(cam);
    const arc = gizmoProbeHandles(gizmo, px).find((h) => h.name === 'arc')!;
    expect(gizmo.begin('rz', { ...arc, width: SIZE, height: SIZE }, cam)).toBe(true);
    expect(gizmo.drag(arc.x + 15, arc.y + 5)).toBe(true);
    const delta = target.quaternion.clone().multiply(start.clone().invert());
    const axis = new Vector3(delta.x, delta.y, delta.z).normalize();
    const localZ = new Vector3(0, 0, 1).applyQuaternion(start);
    expect(Math.abs(axis.dot(localZ))).toBeCloseTo(1, 9);
    expect(gizmo.end()).toBe(true);
  });
});

describe('UT-8701 Model3dController は設定をギズモへ渡し、円弧のドラッグを回転として簡易物理へ渡す', () => {
  type Physics = ModelPhysicsPort;
  const fakePhysics = () => ({
    active: vi.fn<Physics['active']>(() => true),
    dragBegin: vi.fn<Physics['dragBegin']>(),
    dragMove: vi.fn<Physics['dragMove']>(() => null),
    dragEnd: vi.fn<Physics['dragEnd']>(),
    settle: vi.fn<Physics['settle']>(() => null),
    judge: vi.fn<Physics['judge']>(() => null),
    dropAt: vi.fn<Physics['dropAt']>(() => null),
    queueDrop: vi.fn<Physics['queueDrop']>(),
    takeQueued: vi.fn<Physics['takeQueued']>(() => null),
    shapeChanged: vi.fn<Physics['shapeChanged']>(),
  });

  it('1〜3', () => {
    let on = false;
    const physics = fakePhysics();
    const h = model3dHarness({ camera: [0, 0, 5], over: { moveWithRotate: () => on, physics } });
    h.addModel('M', [0, 10, 0]);
    h.scene.select('M');
    // 1. 偽の間は添えない。真にすると描く前に添えた形に作り直す。
    h.controller.beforeRender();
    expect(h.controller.gizmo.moveWithRotate).toBe(false);
    on = true;
    h.controller.beforeRender();
    expect(h.controller.gizmo.moveWithRotate).toBe(true);
    expect(h.controller.gizmo.buildsMoveWithRotate).toBe(true);
    // 2. 円弧を掴むとギズモのドラッグになり、簡易物理へ回転として渡す。離すと Z 軸まわりに回った変形を場面へ写す。
    const arc = gizmoProbeHandles(h.controller.gizmo, (p) => h.site.projectPoint(p)).find((g) => g.name === 'arc')!;
    h.site.navigator.down(arc.x, arc.y, 0, {}, 1);
    expect(h.controller.state.mode).toBe('gizmo');
    expect(physics.dragBegin).toHaveBeenCalledWith('M', 'rz', 'rotate');
    h.site.navigator.move(arc.x + 30, arc.y);
    h.site.navigator.up(arc.x + 30, arc.y);
    const q = h.layer.get('M')!.outer.quaternion;
    expect(Math.abs(q.z)).toBeGreaterThan(1e-3);
    expect(q.x).toBeCloseTo(0, 9);
    expect(q.y).toBeCloseTo(0, 9);
    expect(h.scene.row('M')!.dirty).toBe(true);
    // 3. 口を省けば偽。
    const h2 = model3dHarness();
    h2.addModel('M', [0, 10, 0]);
    h2.scene.select('M');
    h2.controller.beforeRender();
    expect(h2.controller.gizmo.moveWithRotate).toBe(false);
  });
});

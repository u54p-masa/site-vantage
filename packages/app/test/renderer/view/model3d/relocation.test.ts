// relocation.ts と Model3dController の再配置(詳細設計 §14.6.3、機能設計 §13.19.3)。期待値は移植元(MM cad-relocation-offset.spec.ts と cad-scene.service.ts の再配置)の式を通さずに手で求めた値。
import { Box3, BoxGeometry, Mesh, MeshBasicMaterial, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import {
  RELOCATION_DEAD_ZONE_M,
  RELOCATION_ROTATION_EPSILON_RAD,
  type RelocationSettings,
  applyRelocation,
  levelRotation,
  pivotLocalPoint,
  relocationAlignAngle,
  relocationOffset,
  relocationPlan,
} from '../../../../src/renderer/view/model3d/relocation.ts';
import { model3dHarness, nodeOf } from './input-fakes.ts';

const Z = new Vector3(0, 0, 1);
const UNIT_BOX = new Box3(new Vector3(-0.5, -0.5, -0.5), new Vector3(0.5, 0.5, 0.5));
const settings = (o: Partial<RelocationSettings> = {}): RelocationSettings => ({ limit: 'horizontal', pivot: 'origin', levelHorizontal: false, alignToFace: false, ...o });
const closeVec = (a: { x: number; y: number; z: number }, b: readonly number[], tol = 1e-9): void => {
  expect(Math.abs(a.x - b[0]!), `x ${a.x}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(a.y - b[1]!), `y ${a.y}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(a.z - b[2]!), `z ${a.z}`).toBeLessThanOrEqual(tol);
};
/** 回転が同じか(符号を問わない)。 */
const sameRotation = (a: Quaternion, b: Quaternion, tol = 1e-9): void => expect(1 - Math.abs(a.dot(b))).toBeLessThanOrEqual(tol);

/** 再配置を Ctrl + 左で 1 回行う(CloudNavigator → 持ち手の列 → コントローラ)。 */
function relocateHarness(drawn: Vec3[], wall: Mesh | null) {
  const h = model3dHarness({ drawn: () => (drawn.length === 0 ? [] : [nodeOf(drawn, [-20, -20, -20])]) });
  const m = h.addModel('M', [5, 2, 0]);
  if (wall !== null) h.addModel('W', [0, 10, 0], wall);
  h.scene.setMode('relocate');
  h.scene.select('M');
  h.settings.relocation = settings({ limit: 'horizontal', pivot: 'neg-y', alignToFace: true });
  const relocate = (): void => {
    h.site.navigator.down(100, 100, 0, { ctrl: true }, 1);
    h.site.navigator.up(100, 100);
  };
  return { h, m, outer: h.layer.get('M')!.outer, relocate };
}

describe('relocation', () => {
  it('UT-1488 選択面に合わせるは水平のみのとき Z 軸まわりだけ回して基準面を面へ正対させ(メッシュは面の法線、点群は当てはめ)、乗らなければ位置だけを動かす', () => {
    // a. メッシュの斜めの面(Z まわり 30° に回した壁。手前の面の法線は (sin30°, −cos30°, 0))。
    const wall = new Mesh(new BoxGeometry(4, 0.01, 4).rotateZ(Math.PI / 6), new MeshBasicMaterial());
    const a = relocateHarness([], wall);
    a.relocate();
    const surface = new Vector3(Math.sin(Math.PI / 6), -Math.cos(Math.PI / 6), 0);
    // 基準面(−Y の面)の外向きの法線が、面へ向かう向き(−法線)に正対する(移植元の「選択面に合わせる」)。
    closeVec(new Vector3(0, -1, 0).applyQuaternion(a.outer.quaternion), surface.clone().negate().toArray(), 1e-6);
    // Z 軸まわりだけ回す(上方向は変えない)。
    closeVec(Z.clone().applyQuaternion(a.outer.quaternion), [0, 0, 1], 1e-9);
    // 基準点(−Y の面の中心)が拾った点へ来る(水平のみなので高さは保つ)。
    const hitY = 10 - 0.005 / Math.cos(Math.PI / 6);
    closeVec(new Vector3(0, -0.5, 0).applyQuaternion(a.outer.quaternion).add(a.outer.position), [0, hitY, 0], 1e-6);
    expect(a.h.scene.row('M')!.dirty).toBe(true);
    expect(a.h.events.planeFitFailed).not.toHaveBeenCalled();

    // b. 点群の平面(y = 10 の面。当てはめの法線は (0, −1, 0))。
    // 点群の拾う源は同じ奥行きなら列の先を採るので、中心の点を先に置く。
    const grid: Vec3[] = [[0, 10, 0]];
    for (let i = -5; i <= 5; i++) for (let k = -5; k <= 5; k++) if (i !== 0 || k !== 0) grid.push([i * 0.03, 10, k * 0.03]);
    const b = relocateHarness(grid, null);
    b.relocate();
    closeVec(new Vector3(0, -1, 0).applyQuaternion(b.outer.quaternion), [0, 1, 0], 1e-6);
    closeVec(Z.clone().applyQuaternion(b.outer.quaternion), [0, 0, 1], 1e-9);
    closeVec(new Vector3(0, -0.5, 0).applyQuaternion(b.outer.quaternion).add(b.outer.position), [0, 10, 0], 1e-5);
    expect(b.h.events.planeFitFailed).not.toHaveBeenCalled();

    // c. 点群の 5 点だけの所: 位置だけが動き、姿勢が変わらず、1 回知らせる。
    const five: Vec3[] = [[0, 10, 0], [0.03, 10, 0], [-0.03, 10, 0], [0, 10, 0.03], [0, 10, -0.03]];
    const c = relocateHarness(five, null);
    expect(c.outer.quaternion.equals(new Quaternion())).toBe(true);
    c.relocate();
    expect(c.outer.quaternion.equals(new Quaternion())).toBe(true);
    closeVec(c.outer.position, [0, 10.5, 0], 1e-5);
    expect(c.h.events.planeFitFailed).toHaveBeenCalledTimes(1);
    expect(c.h.scene.row('M')!.dirty).toBe(true);

    // d. 何も無い所: 動かさない。
    const d = relocateHarness([], null);
    d.relocate();
    closeVec(d.outer.position, [5, 2, 0], 0);
    expect(d.h.scene.row('M')!.dirty).toBe(false);
  });

  it('UT-1489 再配置の位置と姿勢の純関数は移動制限・基準点・水平にするを移植元と同じに当てる', () => {
    // 移動量(MM UT-640 と同じ入力): マスクの後に軸ごとの不感帯、1 mm ちょうどは 0、全軸 0 なら null。
    expect(RELOCATION_DEAD_ZONE_M).toBe(0.001);
    expect(relocationOffset({ x: 0.001, y: 0.0011, z: 5 }, 'horizontal')).toEqual({ x: 0, y: 0.0011, z: 0 });
    expect(relocationOffset({ x: -0.001, y: -0.0011, z: 5 }, 'horizontal')).toEqual({ x: 0, y: -0.0011, z: 0 });
    expect(relocationOffset({ x: 5, y: 7, z: 0.001 }, 'vertical')).toBeNull();
    expect(relocationOffset({ x: 5, y: 7, z: -0.0011 }, 'vertical')).toEqual({ x: 0, y: 0, z: -0.0011 });
    expect(relocationOffset({ x: 0.0005, y: 3, z: 0 }, 'horizontal')).toEqual({ x: 0, y: 3, z: 0 });
    expect(relocationOffset({ x: 0.001, y: -0.001, z: 9 }, 'horizontal')).toBeNull();
    expect(relocationOffset({ x: 0, y: 0, z: 0 }, 'vertical')).toBeNull();
    // 選択面に合わせるの角(MM UT-774 の表)。
    expect(RELOCATION_ROTATION_EPSILON_RAD).toBe(1e-6);
    const faces: Record<string, Vec3> = { 'pos-x': [1, 0, 0], 'neg-x': [-1, 0, 0], 'pos-y': [0, 1, 0], 'neg-y': [0, -1, 0] };
    const normals: Vec3[] = [
      [-1, 0, 0],
      [1, 0, 0],
      [0, -1, 0],
      [0, 1, 0],
    ];
    const table: Record<string, (number | null | 'pi')[]> = {
      'pos-x': [null, 'pi', Math.PI / 2, -Math.PI / 2],
      'neg-x': ['pi', null, -Math.PI / 2, Math.PI / 2],
      'pos-y': [-Math.PI / 2, Math.PI / 2, null, 'pi'],
      'neg-y': [Math.PI / 2, -Math.PI / 2, 'pi', null],
    };
    for (const [name, f] of Object.entries(faces)) {
      normals.forEach((n, i) => {
        const got = relocationAlignAngle({ x: f[0], y: f[1], z: f[2] }, { x: n[0], y: n[1], z: n[2] });
        const want = table[name]![i]!;
        if (want === null) expect(got).toBeNull();
        else if (want === 'pi') expect(Math.abs(Math.abs(got!) - Math.PI)).toBeLessThan(1e-9);
        else expect(Math.abs(got! - want)).toBeLessThan(1e-9);
      });
    }
    expect(relocationAlignAngle({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })).toBeNull();
    expect(relocationAlignAngle({ x: 1, y: 0, z: 0 }, { x: -Math.cos(5e-7), y: -Math.sin(5e-7), z: 0 })).toBeNull();

    // 基準点の局所の点。
    expect(pivotLocalPoint(UNIT_BOX, 'top').toArray()).toEqual([0, 0, 0.5]);
    expect(pivotLocalPoint(UNIT_BOX, 'neg-y').toArray()).toEqual([0, -0.5, 0]);
    expect(pivotLocalPoint(UNIT_BOX, 'origin').toArray()).toEqual([0, 0, 0]);

    const target = (position: Vec3, q = new Quaternion(), scale: Vec3 = [1, 1, 1], localBox: Box3 | null = UNIT_BOX) => ({ position: new Vector3(...position), quaternion: q, scale: new Vector3(...scale), localBox });
    // 移動制限 水平のみ・基準点 原点: 位置は XY だけ合い、高さは保つ。
    const p1 = relocationPlan(target([1, 1, 1]), { x: 5, y: 3, z: 9 }, settings(), null);
    expect(p1.rotation).toBeNull();
    closeVec(p1.offset!, [4, 2, 0]);
    // 移動制限 垂直のみ・基準点 底面(スケール 2): 底面の中心 (0, 0, 1) が目標の高さ 0 へ。
    const p2 = relocationPlan(target([0, 0, 2], new Quaternion(), [2, 2, 2]), { x: 7, y: 7, z: 0 }, settings({ limit: 'vertical', pivot: 'bottom' }), null);
    closeVec(p2.offset!, [0, 0, -1]);
    // 水平にする(垂直のみ): Rz(40°)·Rx(30°) は Rz(40°) になる(ヨーを保つ)。
    const rz40 = new Quaternion().setFromAxisAngle(Z, (40 * Math.PI) / 180);
    const tilted = rz40.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 6));
    const p3 = relocationPlan(target([0, 0, 0], tilted), { x: 0, y: 0, z: 0 }, settings({ limit: 'vertical', levelHorizontal: true }), null);
    sameRotation(p3.rotation!.clone().multiply(tilted), rz40);
    expect(p3.offset).toBeNull();
    expect(levelRotation(rz40)).toBeNull();
    // 水平にするは水平のみでは効かない。
    expect(relocationPlan(target([0, 0, 0], tilted), { x: 0, y: 0, z: 0 }, settings({ levelHorizontal: true }), null).rotation).toBeNull();
    // 選択面に合わせる(水平のみ・基準点 +X): 面の法線 (0, −1, 0) に +X の面を正対させる Z まわり +90° と、回した後の基準点 (0, 0.5, 0) からの移動。
    const p4 = relocationPlan(target([0, 0, 0]), { x: 0, y: 10, z: 0 }, settings({ pivot: 'pos-x', alignToFace: true }), { x: 0, y: -1, z: 0 });
    sameRotation(p4.rotation!, new Quaternion().setFromAxisAngle(Z, Math.PI / 2));
    closeVec(p4.offset!, [0, 9.5, 0]);
    // 法線が無い・基準点が面でないなら回さない。
    expect(relocationPlan(target([0, 0, 0]), { x: 0, y: 10, z: 0 }, settings({ pivot: 'pos-x', alignToFace: true }), null).rotation).toBeNull();
    expect(relocationPlan(target([0, 0, 0]), { x: 0, y: 10, z: 0 }, settings({ pivot: 'top', alignToFace: true }), { x: 0, y: -1, z: 0 }).rotation).toBeNull();
    // 箱が無ければ原点を基準点にする。
    closeVec(relocationPlan(target([1, 1, 0], new Quaternion(), [1, 1, 1], null), { x: 2, y: 2, z: 0 }, settings({ pivot: 'top' }), null).offset!, [1, 1, 0]);

    // 同時変形の配り: 参照は自転、他は参照の位置を中心に公転してから移動する。
    const ref = { position: new Vector3(0, 0, 0), quaternion: new Quaternion() };
    const other = { position: new Vector3(1, 0, 0), quaternion: new Quaternion() };
    const rot = new Quaternion().setFromAxisAngle(Z, Math.PI / 2);
    expect(applyRelocation({ rotation: rot, offset: new Vector3(0, 0, 5) }, ref, [ref, other])).toBe(true);
    closeVec(ref.position, [0, 0, 5]);
    closeVec(other.position, [0, 1, 5]);
    sameRotation(other.quaternion, rot);
    expect(applyRelocation({ rotation: null, offset: null }, ref, [ref])).toBe(false);
  });
});

describe('UT-7457 pivotLocalPoint の axisPoint', () => {
  const box = new Box3(new Vector3(-1, -2, 0), new Vector3(3, 2, 5));
  it('a〜d', () => {
    expect(pivotLocalPoint(box, 'top', { x: 0.5, y: -0.25 }).toArray()).toEqual([0.5, -0.25, 5]);
    expect(pivotLocalPoint(box, 'bottom', { x: 0.5, y: -0.25 }).toArray()).toEqual([0.5, -0.25, 0]);
    expect(pivotLocalPoint(box, 'top').toArray()).toEqual([1, 0, 5]);
    expect(pivotLocalPoint(box, 'bottom').toArray()).toEqual([1, 0, 0]);
    expect(pivotLocalPoint(box, 'pos-x', { x: 9, y: 9 }).toArray()).toEqual(pivotLocalPoint(box, 'pos-x').toArray());
    // d. axisPoint を持たない 3D モデルの対象は今までどおり箱の中心
    const target = { position: new Vector3(10, 0, 0), quaternion: new Quaternion(), scale: new Vector3(1, 1, 1), localBox: box };
    const plan = relocationPlan(target, { x: 0, y: 0, z: 20 }, settings({ limit: 'vertical', pivot: 'top' }), null);
    expect(plan.offset!.toArray()).toEqual([0, 0, 15]);
    const withAxis = relocationPlan({ ...target, axisPoint: { x: 0.5, y: -0.25 } }, { x: 0, y: 0, z: 20 }, settings({ limit: 'vertical', pivot: 'top' }), null);
    expect(withAxis.offset!.toArray()).toEqual([0, 0, 15]);
  });
});

// map-model3d.ts(詳細設計 §71.4。単体試験仕様 test-unit/map-gizmo.yml の UT-9190〜UT-9192)。
// 行は rowFromRecord で作り、表示中・アンロック・読み込み済みにして渡す。期待値は手で決めた座標と角。
import { describe, expect, it } from 'vitest';
import { type SceneRow, rowFromRecord } from '../../../../src/renderer/services/model3d-scene.service.ts';
import { type MapModelGizmoInput, mapModelGizmoSpec, mapModelSnapshots, mapModelTargets, mapMovedModels, mapTurnedModels } from '../../../../src/renderer/view/model3d/map-model3d.ts';
import { record } from '../../services/model3d-fakes.ts';

const zq = (deg: number): { x: number; y: number; z: number; w: number } => ({ x: 0, y: 0, z: Math.sin((deg * Math.PI) / 360), w: Math.cos((deg * Math.PI) / 360) });
const row = (id: string, over: Partial<SceneRow> = {}, at = { x: 0, y: 0, z: 0 }, q = zq(0)): SceneRow => ({ ...rowFromRecord(record(id, 'v1', { position: at, quaternion: q })), visible: true, locked: false, load: 'ready', ...over });
const input = (o: Partial<MapModelGizmoInput> = {}): MapModelGizmoInput => ({
  rows: [row('a', {}, { x: 1, y: 2, z: 3 }, zq(30)), row('b', {}, { x: 5, y: 0, z: 0 })],
  selectedId: 'a',
  mode: 'move',
  space: 'object',
  busyTargets: new Set(),
  simultaneous: false,
  simultaneousRef: null,
  moveWithRotate: true,
  measureTool: false,
  ...o,
});
const close = (a: readonly number[], b: readonly number[], d = 6): void => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, d));

describe('UT-9190 対象: 選んでいる 1 件、同時変形なら動かせる全部で参照アイテムを先頭に', () => {
  it('a. OFF は選んでいる行だけ。選んでいない・止める行・読み込む前は空', () => {
    expect(mapModelTargets(input()).map((r) => r.id)).toEqual(['a']);
    expect(mapModelTargets(input({ selectedId: null }))).toEqual([]);
    for (const over of [{ locked: true }, { visible: false }, { load: 'loading' as const }, { writable: false }]) expect(mapModelTargets(input({ rows: [row('a', over)] }))).toEqual([]);
    expect(mapModelTargets(input({ busyTargets: new Set(['a']) }))).toEqual([]);
  });
  it('b. ON は動かせる全部で、参照アイテムが動かせればそれを先頭、そうでなければ選んでいる行を先頭', () => {
    const rows = [row('a'), row('b'), row('c', { locked: true })];
    expect(mapModelTargets(input({ rows, simultaneous: true, simultaneousRef: 'b' })).map((r) => r.id)).toEqual(['b', 'a']);
    expect(mapModelTargets(input({ rows, simultaneous: true, simultaneousRef: 'c' })).map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('UT-9191 置き方: 移動・回転のモードで計測の道具を選んでいないときだけ、先頭の行の原点に出す', () => {
  it('a. 移動は矢印と設定のままの円弧、回転は円弧だけ。ほかのモード・計測の道具・対象なしは null', () => {
    const m = mapModelGizmoSpec(input())!;
    expect(m.origin).toEqual([1, 2]);
    expect([m.translate, m.rotate]).toEqual([true, true]);
    expect(mapModelGizmoSpec(input({ moveWithRotate: false }))!.rotate).toBe(false);
    const r = mapModelGizmoSpec(input({ mode: 'rotate', moveWithRotate: false }))!;
    expect([r.translate, r.rotate]).toEqual([false, true]);
    for (const mode of ['scale', 'relocate', 'deform', 'collision'] as const) expect(mapModelGizmoSpec(input({ mode }))).toBeNull();
    expect(mapModelGizmoSpec(input({ measureTool: true }))).toBeNull();
    expect(mapModelGizmoSpec(input({ selectedId: 'zz' }))).toBeNull();
  });
  it('b. OBJECT 座標は向きの X・Y(Z のまわりに 30°)、サイト座標はサイトの軸。同時変形は参照アイテムの原点', () => {
    const a = mapModelGizmoSpec(input())!.axes;
    close(a.x!, [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)]);
    close(a.y!, [-Math.sin(Math.PI / 6), Math.cos(Math.PI / 6)]);
    expect(mapModelGizmoSpec(input({ space: 'site' }))!.axes).toEqual({ x: [1, 0], y: [0, 1] });
    expect(mapModelGizmoSpec(input({ simultaneous: true, simultaneousRef: 'b' }))!.origin).toEqual([5, 0]);
  });
});

describe('UT-9192 ドラッグの確定: 矢印は全部の対象を射影した水平の差だけ、円弧は原点を通る +Z のまわりに回す(高さは変えない)', () => {
  const snaps = mapModelSnapshots([row('a', {}, { x: 1, y: 0, z: 3 }), row('b', {}, { x: 2, y: 0, z: 0 }, zq(90))]);
  it('a. 控えは押した時の位置・向き・行', () => {
    expect(snaps.map((s) => [s.id, s.position.x, s.row.id])).toEqual([
      ['a', 1, 'a'],
      ['b', 2, 'b'],
    ]);
  });
  it('b. 矢印: X の軸へ射影した差 (+2, 0) を全部へ足す', () => {
    const c = mapMovedModels(snaps, [1, 0], [0, 0], [2, 7]);
    expect(c).toEqual([
      { id: 'a', transform: { position: { x: 3, y: 0, z: 3 } } },
      { id: 'b', transform: { position: { x: 4, y: 0, z: 0 } } },
    ]);
  });
  it('c. 円弧: 原点 (1, 0) から見て 90° 回すと、b は (1, 1) へ移って向きが 180°、a は位置のまま 90°。中心に重なれば null', () => {
    const c = mapTurnedModels(snaps, [1, 0], [2, 0], [1, 1])!;
    const pa = c[0]!.transform!.position!;
    const pb = c[1]!.transform!.position!;
    close([pa.x, pa.y, pa.z], [1, 0, 3]);
    close([pb.x, pb.y, pb.z], [1, 1, 0]);
    const qa = c[0]!.transform!.quaternion!;
    const qb = c[1]!.transform!.quaternion!;
    close([qa.x, qa.y, Math.abs(qa.z), Math.abs(qa.w)], [0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    close([qb.x, qb.y, Math.abs(qb.z), Math.abs(qb.w)], [0, 0, 1, 0]);
    expect(mapTurnedModels(snaps, [1, 0], [1, 0], [2, 0])).toBeNull();
  });
});

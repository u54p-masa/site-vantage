// スペースクリアの 3D 表示の枠線とプレビューの層 hide-volume-layer.ts(詳細設計 §62.14。単体試験仕様 test-unit/hide-volume.yml の UT-6874〜UT-6879)。
// WebGL を持たない three の Scene の上で HideVolumeLayer を直接作り、子の数・材質・probe の値を見る(crop-layer.test.ts と同じ形)。
import { GreaterDepth, LessEqualDepth, Raycaster, Scene, Vector3, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { describe, expect, it, vi } from 'vitest';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { hideClipPlanes, type HideVolumeLayerState } from '../../../src/renderer/view/hide-volume.ts';
import { HIDE_OUTLINE_GROUP_NAME, HideVolumeLayer } from '../../../src/renderer/view/hide-volume-layer.ts';
import { translateVolume } from '../../../src/renderer/view/map-hide-volume.ts';
import { FRAME_RENDER_ORDER } from '../../../src/renderer/view/model3d/model3d-layer.ts';

/** UT-6870 a の立体。 */
const A: HideVolume = { id: 'a', name: 'a', shape: 'polygon', enabled: true, vertices: [[1000.5, 2000.2], [1002.5, 2000.2], [1002.5, 2003.2], [1000.5, 2003.2]], bottom: 50.7, top: 53.7 };
const B: HideVolume = { id: 'b', name: 'b', shape: 'polygon', enabled: true, vertices: [[1005, 2005], [1007, 2005], [1007, 2007], [1005, 2007]], bottom: 51, top: 52 };
const sq = (id: string, enabled: boolean, x0: number): HideVolume => ({ id, name: id, shape: 'polygon', enabled, vertices: [[x0, 0], [x0 + 2, 0], [x0 + 2, 2], [x0, 2]], bottom: 0, top: 3 });
const state = (volumes: readonly HideVolume[], selectedId: string | null = null, session: HideVolumeLayerState['session'] = null, hoverId: string | null = null): HideVolumeLayerState => ({ volumes, selectedId, hoverId, session });
const lines = (l: HideVolumeLayer): LineSegments2[] => l.group.children.filter((o): o is LineSegments2 => o instanceof LineSegments2);
const mat = (o: LineSegments2): LineMaterial => o.material as LineMaterial;

describe('UT-6874 HideVolumeLayer.update は立体ごとに 1 つの geometry を手前と奥の 2 段で共有し、群を原点に置き、深度を書かない透過の材質で作る', () => {
  it('UT-6874 立体 2 個(入り)', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(state([A, B]));
    expect(layer.group.name).toBe(HIDE_OUTLINE_GROUP_NAME);
    expect(layer.group.parent).toBe(scene);
    expect(layer.group.visible).toBe(true);
    expect(layer.group.position.toArray()).toEqual([1000, 2000, 50]);
    expect(layer.group.renderOrder).toBe(0);
    const ls = lines(layer);
    expect(ls).toHaveLength(4);
    expect(ls[0]!.geometry).toBe(ls[1]!.geometry);
    expect(ls[2]!.geometry).toBe(ls[3]!.geometry);
    expect(ls[0]!.geometry).not.toBe(ls[2]!.geometry);
    expect(ls[0]!.geometry.getAttribute('instanceStart').count).toBe(12);
    for (const o of ls) {
      const m = mat(o);
      expect(m).toBeInstanceOf(LineMaterial);
      expect(m.color.getHex()).toBe(0xe5534b);
      expect(m.linewidth).toBe(2);
      expect(m.dashed).toBe(false);
      expect(m.depthTest).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.transparent).toBe(true);
      expect(o.renderOrder).toBe(FRAME_RENDER_ORDER);
      expect(o.frustumCulled).toBe(false);
    }
    expect([mat(ls[0]!).depthFunc, mat(ls[0]!).opacity]).toEqual([LessEqualDepth, 1]);
    expect([mat(ls[1]!).depthFunc, mat(ls[1]!).opacity]).toEqual([GreaterDepth, 0.35]);
    expect(layer.probe().map((o) => o.id)).toEqual(['a', 'b']);
    layer.dispose();
  });
});

describe('UT-6875 層は切っている立体を点線、選んでいる立体を太い線と白の縁、直している立体を下書きの形で描き、probe が描く順の値を返す', () => {
  const a = sq('a', true, 0);
  const b = sq('b', false, 5);
  const c = sq('c', false, 10);
  it('UT-6875 a. selectedId c', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], 'c'));
    const ls = lines(layer);
    // a は 2 個、b は 2 個、c は 4 個(各段で縁 → 線)。
    expect(ls).toHaveLength(8);
    const bLine = mat(ls[2]!);
    expect(bLine.linewidth).toBe(1.5);
    expect(bLine.dashed).toBe(true);
    expect(bLine.dashSize).toBe(0.15);
    expect(bLine.gapSize).toBe(0.1);
    expect(ls[2]!.geometry.getAttribute('instanceDistanceStart')).toBeDefined();
    const cs = ls.slice(4).map(mat);
    expect(cs.map((m) => m.color.getHex())).toEqual([0xffffff, 0xe5534b, 0xffffff, 0xe5534b]);
    expect(cs.map((m) => m.linewidth)).toEqual([5, 3, 5, 3]);
    expect(cs.map((m) => m.dashed)).toEqual([false, true, false, true]);
    const probe = layer.probe();
    expect(probe.map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(probe[2]).toEqual({
      id: 'c',
      segments: 12,
      points: [[10, 0, 0], [12, 0, 0], [12, 2, 0], [10, 2, 0], [10, 0, 3], [12, 0, 3], [12, 2, 3], [10, 2, 3]],
      color: 0xe5534b,
      widthPx: 3,
      dashed: true,
      halo: true,
    });
    layer.dispose();
  });
  it('UT-6875 b. ホバーの立体はマゼンタ', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], null, null, 'a'));
    expect(lines(layer).slice(0, 2).map((o) => mat(o).color.getHex())).toEqual([0xff00ff, 0xff00ff]);
    expect(layer.probe()[0]!.color).toBe(0xff00ff);
    layer.dispose();
  });
  it('UT-6875 c. a を直しているセッションは水色の底面 3 px と残り 1.5 px の実線で縁なし', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], 'c', { id: 'a', vertices: [[0, 0], [1, 0], [0, 1]], bottom: 1, top: 2 }));
    const first = lines(layer).slice(0, 4);
    expect(first.map((o) => mat(o).color.getHex())).toEqual([0x00e5ff, 0x00e5ff, 0x00e5ff, 0x00e5ff]);
    expect(first.map((o) => mat(o).linewidth)).toEqual([3, 3, 1.5, 1.5]);
    expect(first.every((o) => !mat(o).dashed)).toBe(true);
    expect(first[0]!.geometry).toBe(first[1]!.geometry);
    expect(first[0]!.geometry).not.toBe(first[2]!.geometry);
    expect(first[0]!.geometry.getAttribute('instanceStart').count).toBe(3);
    expect(first[2]!.geometry.getAttribute('instanceStart').count).toBe(6);
    // outlines はプレビューでない項目だけ
    expect(layer.probe().map((o) => o.id)).toEqual(['b', 'c']);
    expect(layer.probePreview()).toEqual({
      id: 'a',
      segments: 9,
      points: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [0, 0, 2], [1, 0, 2], [0, 1, 2]],
      color: 0x00e5ff,
      widthPx: { bottom: 3, rest: 1.5 },
    });
    layer.dispose();
  });
  it('UT-6875 d. 追加のセッションは末尾に水色で描き、上面 = 底面なら底面だけ', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], 'c', { id: null, vertices: [[20, 0], [21, 0], [21, 1], [20, 1]], bottom: 0, top: 0 }));
    const last = lines(layer).slice(-2);
    expect(last.map((o) => mat(o).color.getHex())).toEqual([0x00e5ff, 0x00e5ff]);
    expect(layer.probe().map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(layer.probePreview()).toMatchObject({ id: null, segments: 4 });
    layer.update(state([a]));
    expect(layer.probePreview()).toBeNull();
    layer.dispose();
  });
});

describe('UT-6876 update は同じ状態なら作り直さず、違えば解放して作り直し、空と null は群を隠し、dispose は解放して外す', () => {
  it('UT-6876 a〜e', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    const v1 = sq('a', true, 0);
    const v2 = sq('b', true, 5);
    layer.update(state([v1, v2]));
    const before = [...layer.group.children];
    const geoms = lines(layer).map((o) => o.geometry);
    const mats = lines(layer).map(mat);
    const geomSpies = geoms.map((g) => vi.spyOn(g, 'dispose'));
    const matSpies = mats.map((m) => vi.spyOn(m, 'dispose'));
    // a. 同じ中身の新しい配列
    layer.update(state([{ ...v1 }, { ...v2 }]));
    expect(layer.group.children).toEqual(before);
    expect(layer.group.children.every((o, i) => o === before[i])).toBe(true);
    expect(geomSpies.some((s) => s.mock.calls.length > 0)).toBe(false);
    // b. 1 個を動かす
    layer.update(state([translateVolume(v1, 1, 0), v2]));
    expect(geomSpies.every((s) => s.mock.calls.length > 0)).toBe(true);
    expect(matSpies.every((s) => s.mock.calls.length > 0)).toBe(true);
    expect(layer.probe()[0]!.points[0]).toEqual([1, 0, 0]);
    // c. 入切を替える
    const kept = [...layer.group.children];
    layer.update(state([translateVolume({ ...v1, enabled: false }, 1, 0), v2]));
    expect(layer.group.children[0]).not.toBe(kept[0]);
    expect(mat(lines(layer)[0]!).dashed).toBe(true);
    // d. 空と null
    layer.update(state([]));
    expect(layer.group.visible).toBe(false);
    expect(layer.group.children).toHaveLength(0);
    expect(layer.probe()).toEqual([]);
    layer.update(state([v1]));
    layer.update(null);
    expect(layer.group.visible).toBe(false);
    expect(layer.group.children).toHaveLength(0);
    expect(layer.probe()).toEqual([]);
    // e. dispose
    layer.update(state([v1, v2]));
    const last = lines(layer);
    const gs = [...new Set(last.map((o) => o.geometry))].map((g) => vi.spyOn(g, 'dispose'));
    const ms = last.map((o) => vi.spyOn(mat(o), 'dispose'));
    layer.dispose();
    expect(gs.every((s) => s.mock.calls.length > 0)).toBe(true);
    expect(ms.every((s) => s.mock.calls.length > 0)).toBe(true);
    expect(layer.group.parent).toBeNull();
  });
});

describe('UT-6877 setView は 1 つの Plane の配列を全材質に共有させ、pushView・popView で副ペインの間だけ差し替える', () => {
  it('UT-6877 a〜d', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([sq('a', true, 0), sq('b', false, 5)]));
    const six = hideClipPlanes({ center: [0, 0, 1], size: [2, 4, 2], yaw: 0 }, null);
    // a.
    layer.setView(six, 800, 600);
    const ms = layer.materials();
    const shared = ms[0]!.clippingPlanes!;
    expect(ms.every((m) => m.clippingPlanes === shared)).toBe(true);
    expect(shared.map((p) => [...p.normal.toArray(), p.constant])).toEqual(six.map((p) => [...p]));
    expect(ms.every((m) => m.resolution.x === 800 && m.resolution.y === 600)).toBe(true);
    // b. 同じ値なら材質に触らない
    const versions = ms.map((m) => m.version);
    layer.setView(six.map((p) => [...p] as const), 800, 600);
    expect(ms.map((m) => m.version)).toEqual(versions);
    // c. push と pop
    layer.pushView([[0, 0, -1, 3]], 400, 300);
    expect(shared).toHaveLength(1);
    expect(ms.every((m) => m.resolution.x === 400 && m.resolution.y === 300)).toBe(true);
    layer.popView();
    expect(shared).toHaveLength(6);
    expect(shared.map((p) => [...p.normal.toArray(), p.constant])).toEqual(six.map((p) => [...p]));
    expect(ms.every((m) => m.resolution.x === 800 && m.resolution.y === 600)).toBe(true);
    // d. 作り直した材質も同じ配列と解像度
    layer.update(state([sq('a', true, 1)]));
    const next = layer.materials();
    expect(next.every((m) => m.clippingPlanes === shared && m.resolution.x === 800 && m.resolution.y === 600)).toBe(true);
    layer.dispose();
  });
});

describe('UT-6878 枠線の層はピックに掛からない', () => {
  it('UT-6878 底面の辺の中点を通る Raycaster で当たりが 0 件', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(state([sq('a', true, 0)], 'a'));
    scene.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(1, 0, 10), new Vector3(0, 0, -1));
    ray.params.Line = { threshold: 1 };
    expect(ray.intersectObject(layer.group, true)).toHaveLength(0);
    layer.group.traverse((o: Object3D) => {
      if (o instanceof LineSegments2) expect(o.raycast).not.toBe(LineSegments2.prototype.raycast);
    });
    layer.dispose();
  });
});

describe('UT-6879 update の鍵の分岐', () => {
  const a = sq('a', true, 0);
  const b = sq('b', true, 5);
  const fresh = (): HideVolumeLayer => {
    const l = new HideVolumeLayer(new Scene());
    l.update(state([a, b]));
    return l;
  };
  it('UT-6879 a. 選択だけの変化で作り直す', () => {
    const l = fresh();
    const c0 = l.group.children[0];
    l.update(state([a, b], 'a'));
    expect(l.group.children[0]).not.toBe(c0);
    l.dispose();
  });
  it('UT-6879 a2. ホバーだけの変化で作り直す', () => {
    const l = fresh();
    const c0 = l.group.children[0];
    l.update(state([a, b], null, null, 'a'));
    expect(l.group.children[0]).not.toBe(c0);
    l.dispose();
  });
  it('UT-6879 b. セッションの上面だけの変化で作り直す', () => {
    const l = fresh();
    l.update(state([a, b], null, { id: 'a', vertices: a.vertices, bottom: 0, top: 3 }));
    const c0 = l.group.children[0];
    l.update(state([a, b], null, { id: 'a', vertices: a.vertices, bottom: 0, top: 4 }));
    expect(l.group.children[0]).not.toBe(c0);
    l.dispose();
  });
  it('UT-6879 c. 並びだけの変化で作り直す', () => {
    const l = fresh();
    const c0 = l.group.children[0];
    l.update(state([b, a]));
    expect(l.group.children[0]).not.toBe(c0);
    expect(l.probe().map((o) => o.id)).toEqual(['b', 'a']);
    l.dispose();
  });
  it('UT-6879 d. JSON で写した同じ中身は作り直さない', () => {
    const l = fresh();
    const c0 = l.group.children[0];
    l.update(state(JSON.parse(JSON.stringify([a, b])) as HideVolume[]));
    expect(l.group.children[0]).toBe(c0);
    l.dispose();
  });
});

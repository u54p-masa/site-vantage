// スペースクリアの 3D 表示の枠線とプレビューの層 hide-volume-layer.ts(詳細設計 §62.14。単体試験仕様 test-unit/hide-volume.yml の UT-6874〜UT-6879、hide-volume-5.yml の UT-7290)。
// 縞の塗りの子の群(詳細設計 §62.24.4〜§62.24.6・§62.24.9。test-unit/hide-volume-4.yml の UT-7260〜UT-7266・UT-7277)。高さのドラッグ中の水色の上面(§62.24.6。hide-volume-5.yml の UT-7292)。
// WebGL を持たない three の Scene の上で HideVolumeLayer を直接作り、子の数・材質・probe の値を見る(crop-layer.test.ts と同じ形)。
// 立体の向きの写像を掛けた線分・面・縞の位相・鍵・口(§62.25.6。hide-volume-7.yml の UT-8647)。
// 縞の面・水色の上面の polygonOffset と枠線の深度の手前寄せ(§62.24.12。hide-volume-8.yml の UT-8971・UT-8972)。
import { CanvasTexture, DoubleSide, GreaterDepth, Group, LessEqualDepth, Mesh, MeshBasicMaterial, Raycaster, RepeatWrapping, SRGBColorSpace, Scene, Vector3, type Object3D } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { hideClipPlanes, hideOutlinePoints, hideOutlineSegments, type HideOutlineItem, type HideVolumeLayerState } from '../../../src/renderer/view/hide-volume.ts';
import { HIDE_FILL_GROUP_NAME, HIDE_FILL_POLYGON_OFFSET_FACTOR, HIDE_FILL_POLYGON_OFFSET_UNITS, HIDE_FILL_RENDER_ORDER, HIDE_LINE_PULL_ANCHOR, HIDE_OUTLINE_DEPTH_PULL, HIDE_OUTLINE_GROUP_NAME, HIDE_TOP_FACE_OPACITY, HideVolumeLayer, applyHideLineDepthPull } from '../../../src/renderer/view/hide-volume-layer.ts';
import { HIDE_FILL_TILE_M, hideFillClipped, hideFillFaces } from '../../../src/renderer/view/hide-volume-fill.ts';
import { FRAME_RENDER_ORDER } from '../../../src/renderer/view/model3d/model3d-layer.ts';

/** UT-6870 a の立体。 */
/** 姿勢 0(単体試験仕様の各パーツの先頭の注記: 姿勢を書かない形は版 2・基準の点 (0, 0, 0)・向き 0)。 */
const P0 = { origin: [0, 0, 0] as const, orientationDeg: [0, 0, 0] as const };
const A: HideVolume = { id: 'a', name: 'a', version: 2, ...P0, shape: 'polygon', enabled: true, vertices: [[1000.5, 2000.2], [1002.5, 2000.2], [1002.5, 2003.2], [1000.5, 2003.2]], bottom: 50.7, top: 53.7 };
const B: HideVolume = { id: 'b', name: 'b', version: 2, ...P0, shape: 'polygon', enabled: true, vertices: [[1005, 2005], [1007, 2005], [1007, 2007], [1005, 2007]], bottom: 51, top: 52 };
const sq = (id: string, enabled: boolean, x0: number): HideVolume => ({ id, name: id, version: 2, ...P0, shape: 'polygon', enabled, vertices: [[x0, 0], [x0 + 2, 0], [x0 + 2, 2], [x0, 2]], bottom: 0, top: 3 });
/** 層の状態。outlined が null なら一覧の全部の形状の表示を入れる。 */
const state = (volumes: readonly HideVolume[], outlined: readonly string[] | null = null, session: HideVolumeLayerState['session'] = null, hoverId: string | null = null): HideVolumeLayerState => ({
  volumes,
  outlined: new Set(outlined ?? volumes.map((v) => v.id)),
  hoverId,
  session,
});
/** 頂点だけを (dx, dy) 動かした立体。 */
const translateVolume = (v: HideVolume, dx: number, dy: number): HideVolume => ({ ...v, vertices: v.vertices.map(([x, y]) => [x + dx, y + dy] as const) });
const lines = (l: HideVolumeLayer): LineSegments2[] => l.group.children.filter((o): o is LineSegments2 => o instanceof LineSegments2);
const mat = (o: LineSegments2): LineMaterial => o.material as LineMaterial;

describe('UT-6874 HideVolumeLayer.update は立体ごとに 1 つの geometry を手前の実線と奥の点線の 2 段で共有し、群を原点に置き、深度を書かない透過の材質と FRAME_RENDER_ORDER で作る', () => {
  it('UT-6874 立体 2 個(入りと切り、どちらも形状の表示)', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(state([A, { ...B, enabled: false }]));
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
      expect(m.color.getHex()).toBe(0x00e5ff);
      expect(m.linewidth).toBe(1.5);
      expect(m.depthTest).toBe(true);
      expect(m.depthWrite).toBe(false);
      expect(m.transparent).toBe(true);
      expect(m.opacity).toBe(1);
      expect(o.renderOrder).toBe(FRAME_RENDER_ORDER);
      expect(o.frustumCulled).toBe(false);
    }
    for (const [front, back] of [
      [ls[0]!, ls[1]!],
      [ls[2]!, ls[3]!],
    ] as const) {
      expect([mat(front).depthFunc, mat(front).dashed]).toEqual([LessEqualDepth, false]);
      expect([mat(back).depthFunc, mat(back).dashed, mat(back).dashSize, mat(back).gapSize]).toEqual([GreaterDepth, true, 0.07, 0.05]);
      expect(back.geometry.getAttribute('instanceDistanceStart')).toBeDefined();
    }
    expect(layer.probe().map((o) => o.id)).toEqual(['a', 'b']);
    layer.dispose();
  });
});

describe('UT-6875 層はホバーの立体をマゼンタ、セッションの形を水色の底面 4 px と残り 1.5 px で描き、どの項目も縁を持たず、probe が描く順の値を返す', () => {
  const a = sq('a', true, 0);
  const b = sq('b', false, 5);
  const c = sq('c', false, 10);
  it('UT-6875 a. hoverId null', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c]));
    const ls = lines(layer);
    expect(ls).toHaveLength(6);
    expect(ls.every((o) => mat(o).color.getHex() === 0x00e5ff && mat(o).linewidth === 1.5)).toBe(true);
    const probe = layer.probe();
    expect(probe.map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(probe[2]).toEqual({
      id: 'c',
      segments: 12,
      points: [[10, 0, 0], [12, 0, 0], [12, 2, 0], [10, 2, 0], [10, 0, 3], [12, 0, 3], [12, 2, 3], [10, 2, 3]],
      ...P0,
      color: 0x00e5ff,
      widthPx: 1.5,
    });
    expect(layer.probePreview()).toBeNull();
    layer.dispose();
  });
  it('UT-6875 b. ホバーの立体はマゼンタで最後に作られる', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], null, null, 'a'));
    const last = lines(layer).slice(-2);
    expect(last.map((o) => mat(o).color.getHex())).toEqual([0xff00ff, 0xff00ff]);
    expect(last.map((o) => mat(o).linewidth)).toEqual([1.5, 1.5]);
    expect(layer.probe().map((o) => o.id)).toEqual(['b', 'c', 'a']);
    expect(layer.probe()[2]!.color).toBe(0xff00ff);
    layer.dispose();
  });
  it('UT-6875 c. a を直しているセッションは水色の底面 4 px と残り 1.5 px、奥の段は点線', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], null, { id: 'a', ...P0, vertices: [[0, 0], [1, 0], [0, 1]], bottom: 1, top: 2 }));
    const first = lines(layer).slice(0, 4);
    expect(first.map((o) => mat(o).color.getHex())).toEqual([0x00e5ff, 0x00e5ff, 0x00e5ff, 0x00e5ff]);
    expect(first.map((o) => mat(o).linewidth)).toEqual([4, 4, 1.5, 1.5]);
    expect(first.map((o) => mat(o).dashed)).toEqual([false, true, false, true]);
    expect(first[0]!.geometry).toBe(first[1]!.geometry);
    expect(first[0]!.geometry).not.toBe(first[2]!.geometry);
    expect(first[0]!.geometry.getAttribute('instanceStart').count).toBe(3);
    expect(first[2]!.geometry.getAttribute('instanceStart').count).toBe(6);
    expect(layer.probe().map((o) => o.id)).toEqual(['b', 'c']);
    expect(layer.probePreview()).toEqual({
      id: 'a',
      segments: 9,
      points: [[0, 0, 1], [1, 0, 1], [0, 1, 1], [0, 0, 2], [1, 0, 2], [0, 1, 2]],
      ...P0,
      color: 0x00e5ff,
      widthPx: { bottom: 4, rest: 1.5 },
    });
    layer.dispose();
  });
  it('UT-6875 d. 追加のセッションは末尾に水色で描く', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b, c], null, { id: null, ...P0, vertices: [[20, 0], [21, 0], [21, 1], [20, 1]], bottom: 0, top: 1 }));
    const last = lines(layer).slice(-4);
    expect(last.map((o) => mat(o).color.getHex())).toEqual([0x00e5ff, 0x00e5ff, 0x00e5ff, 0x00e5ff]);
    expect(layer.probe().map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(layer.probePreview()).toMatchObject({ id: null, segments: 12 });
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
    // c. 入切を替える(入切は描く項目に入らないので作り直さない)
    const kept = lines(layer);
    layer.update(state([translateVolume({ ...v1, enabled: false }, 1, 0), v2]));
    expect(lines(layer).every((o, i) => o === kept[i])).toBe(true);
    // d. 空と null
    layer.update(state([]));
    expect(layer.group.visible).toBe(false);
    expect(lines(layer)).toHaveLength(0);
    expect(layer.fillGroup.children).toHaveLength(0);
    expect(layer.probe()).toEqual([]);
    layer.update(state([v1]));
    layer.update(null);
    expect(layer.group.visible).toBe(false);
    expect(lines(layer)).toHaveLength(0);
    expect(layer.fillGroup.children).toHaveLength(0);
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
    layer.update(state([sq('a', true, 0)]));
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

describe('UT-6879 update の鍵の分岐: 形状の表示・ホバー・セッションの高さ・並びの変化で作り直し、中身が同じなら作り直さない', () => {
  const a = sq('a', true, 0);
  const b = sq('b', true, 5);
  const c = sq('c', true, 10);
  const fresh = (): HideVolumeLayer => {
    const l = new HideVolumeLayer(new Scene());
    l.update(state([a, b, c], ['a', 'b']));
    return l;
  };
  it('UT-6879 a. outlined に c を足すと作り直す', () => {
    const l = fresh();
    const c0 = lines(l)[0];
    l.update(state([a, b, c], ['a', 'b', 'c']));
    expect(lines(l)[0]).not.toBe(c0);
    expect(l.probe().map((o) => o.id)).toEqual(['a', 'b', 'c']);
    l.dispose();
  });
  it('UT-6879 b. ホバーだけの変化で作り直し、並びが b・a', () => {
    const l = fresh();
    const c0 = lines(l)[0];
    l.update(state([a, b, c], ['a', 'b'], null, 'a'));
    expect(lines(l)[0]).not.toBe(c0);
    expect(l.probe().map((o) => o.id)).toEqual(['b', 'a']);
    l.dispose();
  });
  it('UT-6879 c. セッションの上面だけの変化で作り直す', () => {
    const l = fresh();
    l.update(state([a, b, c], ['a', 'b'], { id: 'a', ...P0, vertices: a.vertices, bottom: 0, top: 3 }));
    const c0 = lines(l)[0];
    l.update(state([a, b, c], ['a', 'b'], { id: 'a', ...P0, vertices: a.vertices, bottom: 0, top: 4 }));
    expect(lines(l)[0]).not.toBe(c0);
    l.dispose();
  });
  it('UT-6879 d. 並びだけの変化で作り直す', () => {
    const l = fresh();
    const c0 = lines(l)[0];
    l.update(state([b, a, c], ['a', 'b']));
    expect(lines(l)[0]).not.toBe(c0);
    expect(l.probe().map((o) => o.id)).toEqual(['b', 'a']);
    l.dispose();
  });
  it('UT-6879 e. JSON で写した同じ中身と新しい outlined の集合は作り直さない', () => {
    const l = fresh();
    const c0 = lines(l)[0];
    l.update(state(JSON.parse(JSON.stringify([a, b, c])) as HideVolume[], ['a', 'b']));
    expect(lines(l)[0]).toBe(c0);
    l.dispose();
  });
});

// ---- 縞の塗り(詳細設計 §62.24) ----

/** 縞の塗りのメッシュ(水色の上面は除く)。 */
const fills = (l: HideVolumeLayer): Mesh[] => l.fillGroup.children.filter((o): o is Mesh => o instanceof Mesh && o !== l.plainTop());
const withFill = (st: HideVolumeLayerState, fill: 'bottom' | 'all' | undefined): HideVolumeLayerState => (fill === undefined ? st : { ...st, fill });
const PREVIEW = { id: null, ...P0, vertices: [[20, 0], [22, 0], [22, 2], [20, 2]] as [number, number][], bottom: 0, top: 1 };

describe('UT-7260 層は子の群 sv-hide-volume-fill に塗りのメッシュを置き、全ての面で 1 つの縞の材質を共有し、枠線の 1 つ前の段で描く', () => {
  it('UT-7260 1〜4', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([A, B]));
    const groups = layer.group.children.filter((o) => o instanceof Group && !(o instanceof LineSegments2));
    expect(groups).toHaveLength(1);
    expect(groups[0]!.name).toBe(HIDE_FILL_GROUP_NAME);
    expect(groups[0]).toBe(layer.fillGroup);
    const ms = fills(layer);
    expect(ms).toHaveLength(2);
    expect(layer.fillGroup.children).toHaveLength(2);
    const m = ms[0]!.material as MeshBasicMaterial;
    expect(ms[1]!.material).toBe(m);
    expect(m).toBeInstanceOf(MeshBasicMaterial);
    expect(m.color.getHex()).toBe(0xffffff);
    expect(m.opacity).toBe(0.3);
    expect(m.transparent).toBe(true);
    expect(m.side).toBe(DoubleSide);
    expect(m.depthTest).toBe(true);
    expect(m.depthFunc).toBe(LessEqualDepth);
    expect(m.depthWrite).toBe(false);
    const map = m.map as CanvasTexture;
    expect(map).toBeInstanceOf(CanvasTexture);
    expect(map.wrapS).toBe(RepeatWrapping);
    expect(map.wrapT).toBe(RepeatWrapping);
    expect(map.repeat.x).toBeCloseTo(1 / HIDE_FILL_TILE_M, 12);
    expect(map.repeat.y).toBeCloseTo(1 / HIDE_FILL_TILE_M, 12);
    expect(map.colorSpace).toBe(SRGBColorSpace);
    expect(HIDE_FILL_RENDER_ORDER).toBe(FRAME_RENDER_ORDER - 1);
    expect(HIDE_FILL_RENDER_ORDER).toBe(899);
    for (const o of ms) {
      expect(o.renderOrder).toBe(HIDE_FILL_RENDER_ORDER);
      expect(o.frustumCulled).toBe(false);
      expect(o.geometry.getAttribute('position')).toBeDefined();
      expect(o.geometry.getAttribute('uv')).toBeDefined();
      expect(o.geometry.getAttribute('normal')).toBeUndefined();
    }
    const six = hideClipPlanes({ center: [0, 0, 1], size: [2, 4, 2], yaw: 0 }, null);
    layer.setView(six, 800, 600);
    expect(m.clippingPlanes).toBe(mat(lines(layer)[0]!).clippingPlanes);
    expect(m.clippingPlanes).toHaveLength(6);
    layer.pushView([[0, 0, -1, 3]], 400, 300);
    expect(m.clippingPlanes).toHaveLength(1);
    layer.popView();
    layer.dispose();
  });
});

describe('UT-7261 塗る対象は描く項目の全部(形状の表示・ホバー・プレビュー)で、形状の表示が切りの立体と直している立体の保存した形は塗らず、全面では項目ごとに 3 つを作る', () => {
  const a = sq('a', true, 0);
  const b = sq('b', false, 5);
  const c = sq('c', true, 10);
  const d = sq('d', true, 15);
  it('UT-7261 a〜d', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a, b, c, d], ['a', 'b'], null, 'c'), 'bottom'));
    expect(fills(layer)).toHaveLength(3);
    layer.update(withFill(state([a, b, c, d], ['a', 'b'], null, 'c'), 'all'));
    expect(fills(layer)).toHaveLength(9);
    layer.update(withFill(state([a, b, c, d], ['a', 'b', 'c'], { id: 'a', ...P0, vertices: [[0, 0], [2, 0], [2, 2], [0, 2]], bottom: 1, top: 2 }), 'all'));
    expect(fills(layer)).toHaveLength(9);
    expect(layer.probeFill().faces.map((f) => [f.id, f.preview])).toEqual([
      ['a', true],
      ['b', false],
      ['c', false],
    ]);
    layer.update(withFill(state([a, b, c, d], [], PREVIEW), 'bottom'));
    expect(fills(layer)).toHaveLength(1);
    layer.dispose();
  });
});

describe('UT-7262 塗りは項目ごとに使い回し、形が変わった項目だけ作り直し、原点が変わると全部作り直し、材質とテクスチャは残す', () => {
  it('UT-7262 a〜e', () => {
    const a = sq('a', true, 0);
    const b = sq('b', true, 5);
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a, b]), 'all'));
    const material = layer.fillMaterial()!;
    const matSpy = vi.spyOn(material, 'dispose');
    const texSpy = vi.spyOn(material.map!, 'dispose');
    const first = fills(layer);
    expect(first).toHaveLength(6);
    const spies = first.map((m) => vi.spyOn(m.geometry, 'dispose'));
    const same = (): void => {
      // ホバーで並びが替わっても、塗りの Mesh と geometry は同じ参照を使い回す(並びは問わない)。
      const now = fills(layer);
      expect(now).toHaveLength(first.length);
      expect(now.every((m) => first.includes(m))).toBe(true);
      expect(first.every((m) => now.find((x) => x === m)?.geometry === m.geometry)).toBe(true);
      expect(spies.some((x) => x.mock.calls.length > 0)).toBe(false);
    };
    // a. ホバーを a に(並びが b・a)・b. ホバーを b に: 線は作り直し、塗りは同じ
    let line0 = lines(layer)[0];
    for (const next of [state([a, b], null, null, 'a'), state([a, b], null, null, 'b')]) {
      layer.update(withFill(next, 'all'));
      expect(lines(layer)[0]).not.toBe(line0);
      line0 = lines(layer)[0];
      same();
    }
    // c. 入切だけ: 線も塗りも同じ
    const linesC = lines(layer);
    layer.update(withFill(state([{ ...a, enabled: false }, b], null, null, 'b'), 'all'));
    expect(lines(layer).every((o, i) => o === linesC[i])).toBe(true);
    same();
    // d. b だけを動かす
    layer.update(withFill(state([{ ...a, enabled: false }, translateVolume(b, 1, 0)], null, null, 'b'), 'all'));
    const d = fills(layer);
    expect(first.slice(0, 3).every((m) => d.includes(m))).toBe(true);
    expect(d.filter((m) => !first.includes(m))).toHaveLength(3);
    expect(spies.slice(0, 3).some((x) => x.mock.calls.length > 0)).toBe(false);
    expect(spies.slice(3).every((x) => x.mock.calls.length > 0)).toBe(true);
    expect(first.slice(3).every((m) => m.parent === null)).toBe(true);
    // e. 原点を変える遠い立体(原点は x・y の最小なので、負の側へ 1000 m 離す)
    const far = sq('c', true, -1000);
    layer.update(withFill(state([{ ...a, enabled: false }, translateVolume(b, 1, 0), far], null, null, 'b'), 'all'));
    expect(layer.origin[0]).toBe(-1000);
    expect(fills(layer).every((m) => !d.includes(m))).toBe(true);
    expect(matSpy).not.toHaveBeenCalled();
    expect(texSpy).not.toHaveBeenCalled();
    expect(fills(layer).every((m) => m.material === material)).toBe(true);
    layer.dispose();
  });
});

describe('UT-7263 塗る範囲の切り替えは早い戻りの鍵に入り、上面と側面を足し外し、fill なしは底面のみ、項目が無ければ塗りを持たない', () => {
  const a = sq('a', true, 0);
  const b = sq('b', true, 5);
  it('UT-7263 a. fill なしと bottom は同じ', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b]));
    const l0 = lines(layer);
    const f0 = fills(layer);
    layer.update(withFill(state([a, b]), 'bottom'));
    expect(lines(layer).every((o, i) => o === l0[i])).toBe(true);
    expect(fills(layer).every((o, i) => o === f0[i])).toBe(true);
    layer.dispose();
  });
  it('UT-7263 b〜d. bottom ⇔ all と空・null', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a, b]), 'bottom'));
    const two = fills(layer);
    const s2 = two.map((m) => vi.spyOn(m.geometry, 'dispose'));
    layer.update(withFill(state([a, b]), 'all'));
    const six = fills(layer);
    expect(six).toHaveLength(6);
    expect(six.every((m) => !two.includes(m))).toBe(true);
    expect(s2.every((x) => x.mock.calls.length > 0)).toBe(true);
    const s6 = six.map((m) => vi.spyOn(m.geometry, 'dispose'));
    layer.update(withFill(state([a, b]), 'bottom'));
    expect(fills(layer)).toHaveLength(2);
    expect(s6.every((x) => x.mock.calls.length > 0)).toBe(true);
    layer.update(withFill(state([a, b]), 'all'));
    const again = fills(layer).map((m) => vi.spyOn(m.geometry, 'dispose'));
    layer.update(withFill(state([]), 'all'));
    expect(layer.group.visible).toBe(false);
    expect(layer.fillGroup.children).toHaveLength(0);
    expect(again.every((x) => x.mock.calls.length > 0)).toBe(true);
    layer.update(withFill(state([a]), 'all'));
    const last = fills(layer).map((m) => vi.spyOn(m.geometry, 'dispose'));
    layer.update(null);
    expect(layer.group.visible).toBe(false);
    expect(layer.fillGroup.children).toHaveLength(0);
    expect(last.every((x) => x.mock.calls.length > 0)).toBe(true);
    layer.dispose();
  });
});

describe('UT-7264 dispose は塗りの geometry・共有の材質・テクスチャを解放し、テクスチャは最初の塗りで作り、2D の文脈が無くても例外にせず、塗りはピックに掛からない', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('UT-7264 a. dispose', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(withFill(state([sq('a', true, 0)]), 'all'));
    const gs = fills(layer).map((m) => vi.spyOn(m.geometry, 'dispose'));
    const m = layer.fillMaterial()!;
    const ms = vi.spyOn(m, 'dispose');
    const ts = vi.spyOn(m.map!, 'dispose');
    layer.dispose();
    expect(gs.every((x) => x.mock.calls.length > 0)).toBe(true);
    expect(ms).toHaveBeenCalled();
    expect(ts).toHaveBeenCalled();
    expect(layer.group.parent).toBeNull();
  });
  it('UT-7264 b. 塗りを作っていない層はテクスチャを持たない', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([]));
    expect(layer.fillMaterial()).toBeNull();
    const spy = vi.spyOn(CanvasTexture.prototype, 'dispose');
    layer.dispose();
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
  it('UT-7264 c. getContext が null の DOM でも例外にしない', () => {
    const canvas = { width: 0, height: 0, getContext: (): null => null };
    vi.stubGlobal('document', { createElement: (tag: string) => (tag === 'canvas' ? canvas : null) });
    const layer = new HideVolumeLayer(new Scene());
    expect(() => layer.update(state([sq('a', true, 0)]))).not.toThrow();
    const image = layer.fillMaterial()!.map!.image as typeof canvas;
    expect(image).toBe(canvas);
    expect([image.width, image.height]).toEqual([128, 128]);
    layer.dispose();
  });
  it('UT-7264 d. 塗りはピックに掛からない', () => {
    const scene = new Scene();
    const layer = new HideVolumeLayer(scene);
    layer.update(withFill(state([sq('a', true, 0)]), 'all'));
    scene.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(1, 1, 10), new Vector3(0, 0, -1));
    expect(ray.intersectObjects(fills(layer), true)).toHaveLength(0);
    expect(fills(layer).every((m) => m.raycast !== Mesh.prototype.raycast)).toBe(true);
    layer.dispose();
  });
});

describe('UT-7265 層の塗りの分岐: 鍵の各要素の変化・同じ形のプレビューと一覧・null の面・テクスチャの作成済み・空から戻す', () => {
  const a = sq('a', true, 0);
  it('UT-7265 a. 頂点・bottom・top の変化で作り直す', () => {
    for (const changed of [{ ...a, vertices: [[0, 0], [2, 0], [2, 2.5], [0, 2]] as [number, number][] }, { ...a, bottom: 0.5 }, { ...a, top: 4 }]) {
      const layer = new HideVolumeLayer(new Scene());
      layer.update(withFill(state([a]), 'all'));
      const before = fills(layer);
      layer.update(withFill(state([changed]), 'all'));
      expect(fills(layer).every((m) => !before.includes(m))).toBe(true);
      layer.dispose();
    }
  });
  it('UT-7265 b. 同じ形の一覧とプレビューは別の Mesh', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a], null, { id: null, ...P0, vertices: a.vertices as [number, number][], bottom: a.bottom, top: a.top }), 'all'));
    const ms = fills(layer);
    expect(ms).toHaveLength(6);
    expect(new Set(ms).size).toBe(6);
    layer.dispose();
  });
  it('UT-7265 c. 2 頂点のプレビューは Mesh を作らない', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a], null, { id: null, ...P0, vertices: [[20, 0], [21, 0]], bottom: 0, top: 1 }), 'all'));
    expect(fills(layer)).toHaveLength(3);
    expect(layer.probeFill().faces.at(-1)).toEqual({ id: null, preview: true, bottom: 0, top: 'none', sides: 0 });
    layer.dispose();
  });
  it('UT-7265 d・e. テクスチャは 1 枚のまま、空から戻しても材質は同じ', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a]), 'all'));
    const m = layer.fillMaterial()!;
    const map = m.map;
    layer.update(withFill(state([a, sq('b', true, 5)]), 'all'));
    expect(layer.fillMaterial()).toBe(m);
    expect(m.map).toBe(map);
    expect(new Set(fills(layer).map((x) => (x.material as MeshBasicMaterial).map)).size).toBe(1);
    layer.update(withFill(state([]), 'all'));
    layer.update(withFill(state([a]), 'all'));
    expect(fills(layer)).toHaveLength(3);
    expect(fills(layer).every((x) => x.material === m)).toBe(true);
    expect(m.map).toBe(map);
    layer.dispose();
  });
});

describe('UT-7266 setTopFill(on) は水色の上面の visible を on、プレビューの縞の上面の visible を !on にして作り直さず、口のプレビューの top を on なら plain にする', () => {
  const a = sq('a', true, 0);
  it('UT-7266 a. 全面', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a], null, PREVIEW), 'all'));
    const ms = fills(layer);
    expect(ms).toHaveLength(6);
    const geoms = ms.map((m) => m.geometry);
    const plain = layer.plainTop()!;
    const plainGeom = plain.geometry;
    const previewTop = ms[4]!;
    layer.setTopFill(true);
    expect(plain.visible).toBe(true);
    expect(previewTop.visible).toBe(false);
    expect(ms.filter((m) => m !== previewTop).every((m) => m.visible)).toBe(true);
    expect(fills(layer).map((m) => m.geometry)).toEqual(geoms);
    expect(layer.plainTop()!.geometry).toBe(plainGeom);
    expect(layer.probeFill().faces.map((f) => f.top)).toEqual(['stripe', 'plain']);
    layer.setTopFill(false);
    expect(plain.visible).toBe(false);
    expect(previewTop.visible).toBe(true);
    expect(layer.probeFill().faces.map((f) => f.top)).toEqual(['stripe', 'stripe']);
    layer.dispose();
  });
  it('UT-7266 b. 底面のみ', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a], null, PREVIEW), 'bottom'));
    layer.setTopFill(true);
    expect(layer.plainTop()!.visible).toBe(true);
    expect(layer.probeFill().faces.map((f) => f.top)).toEqual(['none', 'plain']);
    layer.setTopFill(false);
    expect(layer.plainTop()!.visible).toBe(false);
    expect(layer.probeFill().faces.map((f) => f.top)).toEqual(['none', 'none']);
    layer.dispose();
  });
});

describe('UT-7277 probeFill は塗る範囲と項目ごとの底面・上面・側面の枚数を返し、切り取りで描かない項目を除き、3 頂点未満の項目を底面 0 で載せる', () => {
  const a = sq('a', true, 0);
  const b = sq('b', false, 5);
  it('UT-7277 a〜e', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a, b]), 'all'));
    expect(layer.probeFill()).toEqual({
      mode: 'all',
      faces: [
        { id: 'a', preview: false, bottom: 1, top: 'stripe', sides: 4 },
        { id: 'b', preview: false, bottom: 1, top: 'stripe', sides: 4 },
      ],
    });
    layer.update(withFill(state([a, b]), 'bottom'));
    expect(layer.probeFill()).toEqual({
      mode: 'bottom',
      faces: [
        { id: 'a', preview: false, bottom: 1, top: 'none', sides: 0 },
        { id: 'b', preview: false, bottom: 1, top: 'none', sides: 0 },
      ],
    });
    layer.update(withFill(state([a, b]), 'all'));
    // b(x 5〜7)の頂点を全部外す 1 枚(x ≤ 4 を残す)
    layer.setView([[-1, 0, 0, 4]], 800, 600);
    expect(layer.probeFill().faces.map((f) => f.id)).toEqual(['a']);
    layer.setView([], 800, 600);
    layer.update(withFill(state([a, b], null, { id: null, ...P0, vertices: [[20, 0], [21, 0]], bottom: 0, top: 1 }), 'all'));
    expect(layer.probeFill().faces.at(-1)).toEqual({ id: null, preview: true, bottom: 0, top: 'none', sides: 0 });
    layer.update(withFill(state([]), 'all'));
    expect(layer.probeFill().faces).toEqual([]);
    layer.dispose();
  });
});

describe('UT-7290 プレビューは底面と残りの 2 つの geometry のそれぞれに手前の実線と奥の点線を持ち、ホバーの立体は最後に作られて上に出る', () => {
  const a = sq('a', true, 0);
  const b = sq('b', true, 5);
  it('UT-7290 a. プレビューの 4 本', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b], null, PREVIEW));
    const pv = lines(layer).slice(-4);
    expect(pv.map((o) => mat(o).linewidth)).toEqual([4, 4, 1.5, 1.5]);
    for (const back of [pv[1]!, pv[3]!]) {
      const m = mat(back);
      expect([m.dashed, m.dashSize, m.gapSize, m.opacity, m.depthFunc]).toEqual([true, 0.07, 0.05, 1, GreaterDepth]);
    }
    for (const front of [pv[0]!, pv[2]!]) expect([mat(front).dashed, mat(front).depthFunc]).toEqual([false, LessEqualDepth]);
    layer.dispose();
  });
  it('UT-7290 b. ホバーの a は b より後', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b], null, null, 'a'));
    const ls = lines(layer);
    expect(ls).toHaveLength(4);
    const children = layer.group.children;
    const idx = (o: LineSegments2): number => children.indexOf(o);
    expect(ls.slice(2).map((o) => mat(o).color.getHex())).toEqual([0xff00ff, 0xff00ff]);
    expect(Math.min(...ls.slice(2).map(idx))).toBeGreaterThan(Math.max(...ls.slice(0, 2).map(idx)));
    layer.dispose();
  });
});

describe('UT-7292 高さのドラッグ中の水色の上面は塗りの子の群の 1 つのメッシュで、水色・不透明度 0.3・深度を比べて書かず、枠線と同じ切り取りの配列で描き、プレビューの鍵が変わったときだけ作り直す', () => {
  it('UT-7292 a〜d', () => {
    const layer = new HideVolumeLayer(new Scene());
    const session = { id: null, ...P0, vertices: [[0, 0], [2, 0], [2, 2], [0, 2]] as [number, number][], bottom: 0, top: 1 };
    // a.
    layer.update(state([], null, session));
    layer.setTopFill(true);
    const plain = layer.plainTop()!;
    expect(plain).toBeInstanceOf(Mesh);
    expect(plain.parent).toBe(layer.fillGroup);
    expect(layer.fillGroup.name).toBe(HIDE_FILL_GROUP_NAME);
    const m = plain.material as MeshBasicMaterial;
    expect(m).toBeInstanceOf(MeshBasicMaterial);
    expect(m.color.getHex()).toBe(0x00e5ff);
    expect(HIDE_TOP_FACE_OPACITY).toBe(0.3);
    expect(m.opacity).toBe(0.3);
    expect(m.transparent).toBe(true);
    expect(m.side).toBe(DoubleSide);
    expect(m.depthTest).toBe(true);
    expect(m.depthFunc).toBe(LessEqualDepth);
    expect(m.depthWrite).toBe(false);
    expect(m.map).toBeNull();
    expect(plain.renderOrder).toBe(HIDE_FILL_RENDER_ORDER);
    expect(m.clippingPlanes).toBe(mat(lines(layer)[0]!).clippingPlanes);
    const z = (g: Mesh['geometry']): number[] => {
      const pos = g.getAttribute('position');
      return Array.from({ length: pos.count }, (_, i) => pos.getZ(i) + layer.origin[2]);
    };
    expect(z(plain.geometry).every((v) => Math.abs(v - 1) < 1e-6)).toBe(true);
    // b. ホバーだけの変化では作り直さない
    const g0 = plain.geometry;
    const spy = vi.spyOn(g0, 'dispose');
    layer.update({ ...state([], null, session), hoverId: 'none' });
    expect(layer.plainTop()!.geometry).toBe(g0);
    expect(spy).not.toHaveBeenCalled();
    // c. 上面を 2 に
    layer.update(state([], null, { ...session, top: 2 }));
    const g1 = layer.plainTop()!.geometry;
    expect(g1).not.toBe(g0);
    expect(spy).toHaveBeenCalled();
    expect(z(g1).every((v) => Math.abs(v - 2) < 1e-6)).toBe(true);
    // d. セッションが無ければ持たない
    layer.update(state([], null, null));
    expect(layer.plainTop()).toBeNull();
    expect(layer.fillGroup.children.some((o) => o instanceof Mesh && (o.material as MeshBasicMaterial).color.getHex() === 0x00e5ff)).toBe(false);
    layer.dispose();
  });
});

describe('UT-8647 枠線の線分・口の点は局所の頂点を写してから原点を引き、縞の UV は群の原点によらず、枠線と塗りの鍵は姿勢を含み、hideFillClipped は写した頂点で見る', () => {
  const Bv: HideVolume = { id: 'b', name: 'b', version: 2, origin: [10, 20, 5], orientationDeg: [90, 0, 0], shape: 'polygon', enabled: true, vertices: [[0, 0], [2, 0], [2, 1], [0, 1]], bottom: 0, top: 3 };
  const item = (v: HideVolume): HideOutlineItem => ({ id: v.id, origin: v.origin, orientationDeg: v.orientationDeg, vertices: v.vertices, bottom: v.bottom, top: v.top, hover: false, preview: false });
  const near = (a: readonly number[], b: readonly number[], eps = 1e-6): void => a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));
  it('a. 線分の最初の端点', () => {
    near([...hideOutlineSegments(item(Bv), [10, 17, 5]).slice(0, 3)], [0, 3, 0]);
    // 上面を描かない形の口の点は底面だけ
    const flat = hideOutlinePoints({ ...item(Bv), top: 0 });
    expect([flat.segments, flat.points.length]).toEqual([4, 4]);
  });
  const T = HIDE_FILL_TILE_M;
  const unit: HideVolume = { ...Bv, origin: [10.3, 20.7, 0], orientationDeg: [0, 0, 0], vertices: [[0, 0], [1, 0], [1, 1], [0, 1]], bottom: 0, top: 1 };
  /** 底面の三角形の頂点ごとの (局所の x, y) と UV。局所は写した位置から姿勢を戻して求める。 */
  const uvByLocal = (v: HideVolume, origin: [number, number, number]): number[][] => {
    const f = hideFillFaces(item(v), 'bottom', origin).bottom!;
    const out: number[][] = [];
    for (let k = 0; k < f.uvs.length / 2; k++) out.push([f.uvs[k * 2]!, f.uvs[k * 2 + 1]!]);
    return out;
  };
  it('b. 回していない立体の UV は局所 + 基準の点 − 縞の原点で、群の原点によらない', () => {
    const a = uvByLocal(unit, [0, 0, 0]);
    const b = uvByLocal(unit, [10, 20, 0]);
    expect(b).toEqual(a);
    const f = hideFillFaces(item(unit), 'bottom', [0, 0, 0]).bottom!;
    for (let k = 0; k < a.length; k++) {
      const x = f.positions[k * 3]! - 10.3;
      const y = f.positions[k * 3 + 1]! - 20.7;
      near(a[k]!, [x + 10.3 - 18 * T, y + 20.7 - 36 * T], 1e-5);
    }
  });
  it('c. 回した立体の UV は局所の値ごとに b と同じ(縞が立体に貼り付く)', () => {
    const turned = { ...unit, orientationDeg: [0, 0, 90] as const };
    expect(uvByLocal(turned, [0, 0, 0])).toEqual(uvByLocal(unit, [0, 0, 0]));
  });
  it('d. 向きの X だけ・基準の点の x だけを変えても枠線と塗りを作り直す', () => {
    const layer = new HideVolumeLayer(new Scene());
    const st = (v: HideVolume): HideVolumeLayerState => ({ volumes: [v], outlined: new Set([v.id]), hoverId: null, session: null, fill: 'bottom' });
    layer.update(st(Bv));
    const line0 = lines(layer)[0]!;
    const fill0 = layer.fillGroup.children[0];
    const turned: HideVolume = { ...Bv, orientationDeg: [91, 0, 0] };
    layer.update(st(turned));
    expect(lines(layer)[0]).not.toBe(line0);
    expect(layer.fillGroup.children[0]).not.toBe(fill0);
    const line1 = lines(layer)[0]!;
    const fill1 = layer.fillGroup.children[0];
    layer.update(st({ ...turned, origin: [10.5, 20, 5] }));
    expect(lines(layer)[0]).not.toBe(line1);
    expect(layer.fillGroup.children[0]).not.toBe(fill1);
    layer.dispose();
  });
  it('e. hideFillClipped は写した頂点で見る', () => {
    expect(hideFillClipped(item(Bv), [[0, 1, 0, -20.5]])).toBe(true);
    expect(hideFillClipped(item(Bv), [[0, 1, 0, -19]])).toBe(false);
  });
  it('f. 口の outlines の点と姿勢', () => {
    const layer = new HideVolumeLayer(new Scene());
    layer.update({ volumes: [Bv], outlined: new Set(['b']), hoverId: null, session: null });
    const o = layer.probe()[0]!;
    expect(o.origin).toEqual([10, 20, 5]);
    expect(o.orientationDeg).toEqual([90, 0, 0]);
    near(o.points[0]!, [10, 20, 5], 1e-9);
    near(o.points[1]!, [12, 20, 5], 1e-9);
    expect(o.points).toHaveLength(8);
    near(o.points[4]!, [10, 17, 5], 1e-9);
    layer.dispose();
  });
});

describe('UT-8971 縞の面(底面のみ・全面)と水色の上面の材質は polygonOffset が真で、factor・units が負の定数(手前へずらす)、深度の判定は LessEqualDepth で書かないまま', () => {
  it('UT-8971 1〜3', () => {
    // 1. 定数
    expect(HIDE_FILL_POLYGON_OFFSET_FACTOR).toBe(-3);
    expect(HIDE_FILL_POLYGON_OFFSET_UNITS).toBe(-3);
    const check = (m: MeshBasicMaterial): void => {
      expect(m.polygonOffset).toBe(true);
      expect(m.polygonOffsetFactor).toBe(HIDE_FILL_POLYGON_OFFSET_FACTOR);
      expect(m.polygonOffsetUnits).toBe(HIDE_FILL_POLYGON_OFFSET_UNITS);
      expect(m.depthTest).toBe(true);
      expect(m.depthFunc).toBe(LessEqualDepth);
      expect(m.depthWrite).toBe(false);
    };
    // 2. 底面のみ・全面の縞の面(形状の表示 2 つとホバー)
    const a = sq('a', true, 0);
    const b = sq('b', true, 5);
    const layer = new HideVolumeLayer(new Scene());
    layer.update(withFill(state([a, b], ['a'], null, 'b'), 'bottom'));
    expect(fills(layer)).toHaveLength(2);
    for (const m of fills(layer)) check(m.material as MeshBasicMaterial);
    layer.update(withFill(state([a, b], ['a'], null, 'b'), 'all'));
    expect(fills(layer)).toHaveLength(6);
    for (const m of fills(layer)) check(m.material as MeshBasicMaterial);
    // 3. プレビューの縞と水色の上面
    const session = { id: null, ...P0, vertices: [[0, 0], [2, 0], [2, 2], [0, 2]] as [number, number][], bottom: 0, top: 1 };
    layer.update(withFill(state([], null, session), 'bottom'));
    layer.setTopFill(true);
    expect(fills(layer)).toHaveLength(1);
    check(fills(layer)[0]!.material as MeshBasicMaterial);
    check(layer.plainTop()!.material as MeshBasicMaterial);
    layer.dispose();
  });
});

describe('UT-8972 枠線の実線と点線は同じ深度の手前寄せ(視点からの距離の HIDE_OUTLINE_DEPTH_PULL の割合)を頂点シェーダに持ち、比較の排他を保つ', () => {
  it('UT-8972 1〜3', () => {
    // 1. 定数
    expect(HIDE_OUTLINE_DEPTH_PULL).toBe(0.01);
    // 2. 形状の表示・ホバー・プレビューの全ての線
    const a = sq('a', true, 0);
    const b = sq('b', true, 5);
    const session = { id: null, ...P0, vertices: [[10, 0], [12, 0], [12, 2], [10, 2]] as [number, number][], bottom: 0, top: 1 };
    const layer = new HideVolumeLayer(new Scene());
    layer.update(state([a, b], ['a'], session, 'b'));
    const ls = lines(layer);
    expect(ls).toHaveLength(8);
    const stmt = 'vec4 svHidePulled = projectionMatrix * vec4( mvPosition.xyz * ( 1.0 - svHideDepthPull ), 1.0 );';
    for (const o of ls) {
      const m = mat(o);
      const vs = m.vertexShader;
      expect(vs).toContain('uniform float svHideDepthPull;');
      expect(vs.indexOf(stmt)).toBeGreaterThan(vs.indexOf('gl_Position = clip;'));
      expect(vs).toContain('gl_Position.z = svHidePulled.z / svHidePulled.w * gl_Position.w;');
      expect((m.uniforms['svHideDepthPull'] as { value: number }).value).toBe(HIDE_OUTLINE_DEPTH_PULL);
    }
    const solid = ls.filter((o) => !mat(o).dashed);
    const dashed = ls.filter((o) => mat(o).dashed);
    expect(solid).toHaveLength(4);
    expect(dashed).toHaveLength(4);
    for (const o of solid) expect(mat(o).depthFunc).toBe(LessEqualDepth);
    for (const o of dashed) expect(mat(o).depthFunc).toBe(GreaterDepth);
    expect(new Set(ls.map((o) => mat(o).vertexShader)).size).toBe(1);
    layer.dispose();
    // 3. 素の LineMaterial に差し込み先があり、差し込んだ後は宣言と文が 1 回ずつ
    const raw = new LineMaterial();
    expect(raw.vertexShader).toContain(HIDE_LINE_PULL_ANCHOR);
    expect(raw.vertexShader).not.toContain('svHideDepthPull');
    applyHideLineDepthPull(raw);
    const count = (s: string, t: string): number => s.split(t).length - 1;
    expect(count(raw.vertexShader, 'uniform float svHideDepthPull;')).toBe(1);
    expect(count(raw.vertexShader, stmt)).toBe(1);
    raw.dispose();
  });
});

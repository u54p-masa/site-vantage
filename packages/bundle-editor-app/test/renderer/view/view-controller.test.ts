// renderer/view/view-controller.ts のカーソルを決める所(詳細設計 §4.27。test-unit/app-edit-draft.yml の UT-716)と、点群表示の配線(下の節)。
// 決め方は edit-look.ts の純粋な関数 editCursor に切り出してあり、ViewController はそれを 1 か所で呼ぶだけ(原文で確かめる)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { ROTATE_CURSOR, editCursor } from '../../../src/renderer/edit/edit-look.ts';
import { WHEEL_ZOOM_RATE } from '../../../src/renderer/view/equirect-plane.ts';
import { EditLayer } from '../../../src/renderer/view/edit-layer.ts';
import { OverlayLayer } from '../../../src/renderer/view/overlay-layer.ts';
import { CanvasTexture, type Mesh, type MeshBasicMaterial, type Object3D } from 'three';
import { equirectHarness, pano as eqPano, qz, summaryOf as eqSummaryOf } from './equirect-harness.ts';
import { orbitRowApply } from '../../../src/renderer/view/cloud-preset.ts';
import { H, W, controllerHarness, pano, summaryOf } from './view-harness.ts';

const SRC = (): string => readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
/** メソッドの本体(次のメソッドの始まりまで)。 */
function body(src: string, signature: string): string {
  const start = src.indexOf(signature);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = src.slice(start + signature.length);
  const next = rest.search(/\n {2}(?:[a-zA-Z#][\w#]*\(|\/\*\*|\/\/ ----)/);
  return next < 0 ? rest : rest.slice(0, next);
}

describe('UT-716 カーソルは回転のハンドル > マーカー > 既定の順に 1 か所で決める', () => {
  it('UT-716 1・2. 4 通り', () => {
    const rows = { a: editCursor(true, true), b: editCursor(true, false), c: editCursor(false, true), d: editCursor(false, false) };
    expect(rows).toEqual({ a: ROTATE_CURSOR, b: ROTATE_CURSOR, c: 'pointer', d: '' });
    expect(new Set(Object.values(rows))).toEqual(new Set([ROTATE_CURSOR, 'pointer', '']));
  });

  it('UT-716 ViewController はカーソルを editCursor の 1 か所でだけ書く', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
    const writes = [...src.matchAll(/style\.cursor\s*=\s*([^;]+);/g)].map((m) => m[1]!.trim());
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatch(/^editCursor\(/);
  });
});

// ---- 点群表示のカメラ・投影・クロップの配線(詳細設計 §4.32〜§4.35・§5.30・§5.31。test-unit/app-cloud-camera.yml の UT-799、
// app-cloud-view.yml の UT-800・UT-807・UT-810・UT-811、app-cloud-crop.yml の UT-825・UT-827)。ViewController は view-harness.ts の偽物で直接作る。

const nearC = (a: number, b: number, eps = 1e-6): void => expect(Math.abs(a - b)).toBeLessThanOrEqual(eps);
const nearVC = (a: readonly number[], b: readonly number[], eps = 1e-6): void => a.forEach((v, i) => nearC(v, b[i]!, eps));

describe('UT-799 ダブルクリックは置く道具の間は道具の操作だけ、点群表示でない・マーカーの上・点が無いときは何もせず、ほかは移動先へ、移動先が無ければカメラを点へ移す', () => {
  const dbl = (h: ReturnType<typeof controllerHarness>): void => {
    h.canvas.dispatchEvent(Object.assign(new Event('dblclick'), { clientX: 150, clientY: 100 }));
  };
  it('UT-799 1. a 置く道具・b パノラマ表示・c マーカーの上・d 点なし', () => {
    for (const tool of ['volumePolygon', 'volumeRect'] as const) {
      const h = controllerHarness({ pick: [10, 0, 0] });
      h.enterCloud({ position: [0, 0, 1.5] });
      h.edit.setTool(tool);
      const close = vi.spyOn(h.edit, 'closePolygon');
      dbl(h);
      expect(close).toHaveBeenCalledTimes(1);
      expect(h.picks).toEqual([]);
      expect(h.controller.navigator.flying).toBe(false);
      h.dispose();
    }
    const b = controllerHarness({ pick: [10, 0, 0] });
    dbl(b);
    expect(b.picks).toEqual([]);
    b.dispose();
    const c = controllerHarness({ pick: [10, 0, 0] });
    c.enterCloud({ position: [0, 0, 1.5] });
    c.setMarkerUnder('P');
    c.pointer('pointermove', 150, 100);
    dbl(c);
    expect([c.picks, c.controller.navigator.flying]).toEqual([[], false]);
    c.dispose();
    const d = controllerHarness({ pick: null });
    d.enterCloud({ position: [0, 0, 1.5] });
    dbl(d);
    expect([d.picks.length, d.controller.navigator.flying, d.nav.current()]).toEqual([1, false, null]);
    d.dispose();
  });

  it('UT-799 2・3. e 移動先へ・f 移動先が無ければ点へ', () => {
    const e = controllerHarness({ pick: [9, 0, 0.5], summary: summaryOf([pano('P', [10, 0, 1.6])]) });
    e.enterCloud({ position: [0, 0, 1.5] });
    dbl(e);
    expect(e.nav.current()).toBe('P');
    e.dispose();
    for (const orbit of [false, true]) {
      const f = controllerHarness({ pick: [3, 4, 0.5], summary: summaryOf([pano('P', [10, 0, 1.6], { hidden: true })]) });
      f.enterCloud({ position: [0, 0, 1.5] });
      if (orbit) f.setCamera({ ...f.camera(), control: 'orbit', target: [2, 0, 0] });
      f.frame(0);
      dbl(f);
      f.frame(500);
      f.frame(520);
      nearVC(orbit ? f.camera().target : f.camera().position, [3, 4, 0.5]);
      expect(f.nav.current()).toBeNull();
      f.dispose();
    }
  });
});

describe('UT-800 パノラマ → 点群は今の位置にパノラマ表示の向きと画角のまま一人称で置き、箱かオルソがあれば離れた時の状態へ戻し、点群 → パノラマは箱と投影の選択を残す', () => {
  it('UT-800 1. a', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [10, 0, 1.6], yaw: 40, pitch: 10, fov: 70 });
    const c = h.camera();
    expect([c.control, c.position, c.yaw, c.pitch, c.fov, c.projection]).toEqual(['firstPerson', [10, 0, 1.6], 40, 10, 70, 'perspective']);
    h.dispose();
  });

  it('UT-800 2・3. b・c・d', () => {
    for (const kind of ['crop', 'ortho'] as const) {
      const h = controllerHarness();
      h.enterCloud({ position: [10, 0, 1.6], yaw: 40 });
      if (kind === 'crop') h.controller.toggleCrop();
      else h.controller.setProjection('ortho');
      h.drag(0, [100, 100], [130, 90]);
      const S = h.camera();
      const sentBefore = h.sent.length;
      const cropBefore = h.cloudView.crop();
      h.controller.setMode('pano');
      // d. 材質のクロップを無効にし、CropLayer を隠し、描くカメラをパースペクティブにしてから move を求める。
      expect(h.controller.navigator.camera).toBe(S);
      expect(h.cropVisible.at(-1)).toBe(false);
      expect(h.engine.cameras.isOrtho).toBe(false);
      expect(h.sent.slice(sentBefore).some((m) => m.t === 'req' && m.op === 'panoLevel')).toBe(true);
      expect([h.cloudView.projection(), h.cloudView.crop()]).toEqual([kind === 'ortho' ? 'ortho' : 'perspective', cropBefore]);
      h.controller.setMode('cloud');
      const back = h.camera();
      expect([back.position, back.yaw, back.pitch, back.target, back.orthoHeight, back.control]).toEqual([S.position, S.yaw, S.pitch, S.target, S.orthoHeight, S.control]);
      h.dispose();
    }
  });
});

describe('UT-807 向きのボタンは慣性を止めて当て、サイドとバードだけ角度 0 の回り込みの行を開き、スライダの値ごとに当て、OK・Esc は今の向きのまま閉じ、bundle を閉じると行を捨てる', () => {
  const start = () => {
    const h = controllerHarness({ pick: null });
    h.enterCloud({ position: [3, 4, 0] });
    // 回転の中心 C を (0, 0, 0) にする(画面の中央の点)。
    h.setPick([0, 0, 0]);
    return h;
  };
  it('UT-807 1. a 慣性の途中にサイド', () => {
    const h = start();
    h.advance(0);
    h.pointer('pointerdown', 100, 100);
    h.pointer('pointermove', 120, 100);
    h.advance(16);
    h.pointer('pointermove', 140, 100);
    h.pointer('pointerup', 140, 100);
    h.frame(32);
    h.controller.orient('side');
    const placed = h.camera();
    nearC(Math.hypot(...placed.position), 5);
    h.frame(48);
    h.frame(64);
    expect(h.camera()).toBe(placed);
    expect(h.cloudView.orbitRow()).toEqual({ center: [0, 0, 0], distance: 5, lon0: placed.yaw, pitch: 0, button: 'side', angle: 0 });
    h.dispose();
  });

  it('UT-807 2・3. b トップ・c バード → 30 → OK・d サイド → 30 → Esc', () => {
    const b = start();
    b.controller.orient('top');
    expect(b.cloudView.orbitRow()).toBeNull();
    b.dispose();
    for (const button of ['bird', 'side'] as const) {
      const h = start();
      h.controller.orient(button);
      const row = h.cloudView.orbitRow()!;
      h.controller.orbitRowInput(30);
      h.controller.closeOrbitRow();
      const want = orbitRowApply(h.camera(), row, 30);
      nearVC(h.camera().position, want.position);
      nearC(h.camera().yaw, want.yaw);
      expect(h.cloudView.orbitRow()).toBeNull();
      h.dispose();
    }
  });

  it('UT-807 4. e 行を開いたまま bundle を閉じる', () => {
    const h = start();
    h.controller.orient('side');
    const placed = h.camera();
    h.controller.setSummary(null);
    expect(h.cloudView.orbitRow()).toBeNull();
    expect(h.camera()).toBe(placed);
    h.dispose();
  });
});

describe('UT-810 投影の切り替えは描くカメラを替え、材質のオルソの uniform を書き、LOD をすぐ選び直し、CloudViewService の投影を書く', () => {
  it('UT-810 1・2', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 0], yaw: 0, fov: 90 });
    h.setPick([10, 0, 0]);
    h.advance(1000);
    h.frame(1000);
    const before = h.selects.length;
    h.controller.setProjection('ortho');
    expect(h.engine.cameras.isOrtho).toBe(true);
    expect(h.selects.length).toBe(before + 1);
    expect(h.selects.at(-1)!.ortho).toBe(true);
    expect(h.cloudView.projection()).toBe('ortho');
    h.frame(1001);
    const u = h.cloud.sharedUniforms;
    // UT-802 a: C (10, 0, 0) で orthoHeight 20 → 投影の倍率 200 ÷ 20。
    expect(u.uOrtho.value).toBe(true);
    nearC(u.uProjScale.value, 10);
    h.advance(10);
    h.controller.setProjection('perspective');
    expect(h.engine.cameras.isOrtho).toBe(false);
    expect(h.selects.length).toBe(before + 2);
    // 100 ms を待たずにもう 1 回(前の選び直しから 11 ms 後)。
    expect(h.selects.at(-1)!.at - h.selects.at(-2)!.at).toBeLessThan(100);
    h.frame(1020);
    nearC(u.uProjScale.value, 100);
    expect(u.uOrtho.value).toBe(false);
    h.dispose();
  });
});

describe('UT-811 点群表示での地点の移動はタイルを読まずに今の地点を移し、一人称は位置を、オービットは注視点を cam_head へ向きを保って 0.5 秒・3t² − 2t³ で動かす', () => {
  it('UT-811 1・3. a 一人称', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5], yaw: 30, pitch: -10 });
    const sentBefore = h.sent.length;
    const followsBefore = h.floors.follows.length;
    h.frame(0);
    h.controller.moveTo('P');
    const at: [number, readonly number[]][] = [[125, [1.5625, 0, 1.515625]], [250, [5, 0, 1.55]], [500, [10, 0, 1.6]]];
    for (const [t, p] of at) {
      h.frame(t);
      nearVC(h.camera().position, p);
      expect([h.camera().yaw, h.camera().pitch]).toEqual([30, -10]);
    }
    h.frame(600);
    expect(h.activeFrames).toBe(0);
    nearVC(h.camera().position, [10, 0, 1.6]);
    expect([h.nav.current(), h.nav.lastPano(), h.nav.mode()]).toEqual(['P', 'P', 'cloud']);
    expect(h.floors.follows.length - followsBefore).toBe(1);
    expect(h.sent.slice(sentBefore).filter((m) => m.t === 'req' && (m.op === 'panoLevel' || m.op === 'markers'))).toEqual([]);
    h.dispose();
  });

  it('UT-811 2. b オービット', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 0] });
    h.setCamera({ ...h.camera(), control: 'orbit', target: [2, 0, 0], position: [-3, 0, 0] });
    h.frame(0);
    h.controller.moveTo('P');
    h.frame(500);
    nearVC(h.camera().target, [10, 0, 1.6]);
    nearVC(h.camera().position, [5, 0, 1.6]);
    h.dispose();
  });

  it('UT-811 4. c hidden・nvr なし・無い鍵', () => {
    const h = controllerHarness({ summary: summaryOf([pano('H', [1, 0, 1.6], { hidden: true }), pano('N', [2, 0, 1.6], { hasNvr: false })]) });
    h.enterCloud({ position: [0, 0, 1.5] });
    const before = h.camera();
    const sent = h.sent.length;
    for (const k of ['H', 'N', 'X']) h.controller.moveTo(k);
    expect([h.camera(), h.nav.current(), h.controller.navigator.flying, h.sent.length, h.floors.follows]).toEqual([before, null, false, sent, []]);
    h.dispose();
  });
});

describe('UT-825 点群表示のマーカーはクロップ中に footprint が箱の内側の地点に絞り、階の絞り込みと両方を当て、パノラマ表示のマーカーはクロップでは絞らない', () => {
  it('UT-825 1', () => {
    const floors = [
      { id: 'f1', name: 'F1', building: null, zMin: 0, zMax: 3, polygon: [], siteMap: null },
      { id: 'f2', name: 'F2', building: null, zMin: 3, zMax: 6, polygon: [], siteMap: null },
    ];
    const P0 = pano('P0', [0, 0, 3.6], { footprint: [0, 0, 2], floor: 0 });
    const P1 = pano('P1', [0, 0, 2.6], { footprint: [0, 0, 1], floor: 0 });
    const P2 = pano('P2', [5, 0, 5.6], { footprint: [5, 0, 4], floor: 1 });
    const h = controllerHarness({ summary: summaryOf([P0, P1, P2], floors) });
    h.enterCloud({ position: [0, 0, 1.5] });
    h.controller.toggleCrop();
    h.cloudView.crop.set({ center: [0, 0, 1.5], size: [2, 2, 1], rotation: [1, 0, 0, 0] });
    h.controller.refreshFloor();
    const last = (): Set<string> => new Set(h.shown.at(-1)!.keys);
    expect(last()).toEqual(new Set(['P0', 'P1']));
    h.floors.selectedFloors.set([1]);
    h.controller.refreshFloor();
    expect(last()).toEqual(new Set());
    h.cloudView.crop.set({ center: [5, 0, 4], size: [2, 2, 1], rotation: [1, 0, 0, 0] });
    h.controller.refreshFloor();
    expect(last()).toEqual(new Set(['P2']));
    // d. パノラマ表示のマーカーはクロップでは絞らず、選択の階でだけ絞る(UT-757 c の原文の照合と同じ口)。
    const panoMarkers = body(SRC(), '#showPanoMarkers(): void {');
    expect(panoMarkers).toContain('floorMarkerPoints(points, this.#deps.floors.selectedFloors())');
    expect(panoMarkers).not.toMatch(/crop/i);
    h.dispose();
  });
});

describe('UT-827 箱のドラッグは動きのたびに CloudViewService と材質の uniform と CropLayer を書き、点の配列を作り直さず、LOD とマーカーの絞り込みは最短 100 ms おきにする', () => {
  it('UT-827 1〜4', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5], yaw: 90 });
    h.controller.toggleCrop();
    // 面の丸(+x)を画面に写した位置で押す。
    const box = h.cloudView.crop()!;
    const v = new Vector3(box.center[0] + box.size[0] / 2, box.center[1], box.center[2]).project(h.engine.camera);
    const at: [number, number] = [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
    const crops = vi.spyOn(h.cloudView.crop, 'set');
    const inverses = vi.spyOn(h.cloud, 'setCrop');
    const children = [...h.cloud.root.children];
    h.advance(1000);
    const layerBefore = h.cropStates.length;
    const selBefore = h.selects.length;
    const shownBefore = h.shown.length;
    const look = h.camera();
    h.pointer('pointerdown', at[0], at[1]);
    for (let i = 1; i <= 10; i++) {
      h.advance(20);
      h.pointer('pointermove', at[0] + i, at[1]);
    }
    h.pointer('pointerup', at[0] + 10, at[1]);
    expect(crops).toHaveBeenCalledTimes(10);
    expect(inverses).toHaveBeenCalledTimes(10);
    expect(h.cropStates.length - layerBefore).toBeGreaterThanOrEqual(10);
    expect(h.cloud.root.children).toEqual(children);
    const times = (list: readonly { at: number }[]) => list.map((x) => x.at);
    const sel = times(h.selects.slice(selBefore, -1));
    for (let i = 1; i < sel.length; i++) expect(sel[i]! - sel[i - 1]!).toBeGreaterThanOrEqual(100);
    const shown = times(h.shown.slice(shownBefore, -1));
    for (let i = 1; i < shown.length; i++) expect(shown[i]! - shown[i - 1]!).toBeGreaterThanOrEqual(100);
    // 押下は視点の操作へ届かない。
    expect([h.camera().yaw, h.camera().position]).toEqual([look.yaw, look.position]);
    h.dispose();
  });
});

// ---- 正距円筒の表示(詳細設計 §4.39・§4.40・§5.34・§5.35。test-unit/app-pano-equirect.yml の UT-874〜UT-877・UT-W300・UT-W301・UT-W304) ----

/** 平面の中心と倍率を読み値の目盛から求める(s = s1 × z、目盛の x = W/2 + (X − Xc) s、y = H/2 − (Y − Yc) s)。 */
function planeOf(h: ReturnType<typeof equirectHarness>): { xc: number; yc: number; zoom: number } {
  const r = h.nav.planeReadout();
  if (r === null) throw new Error('読み値が無い');
  const s = Math.min(h.size.width / 360, h.size.height / 180) * r.zoom;
  const lon = r.ticks.lon[0]!;
  const lat = r.ticks.lat[0]!;
  // 目盛の値は畳んだ経度なので、X は窓の中の −値 の写し(x から求めた中心の近くの写し)。
  const xc0 = -lon.value - (lon.x - h.size.width / 2) / s;
  return { xc: xc0, yc: lat.value + (lat.y - h.size.height / 2) / s, zoom: r.zoom };
}
const congruent = (a: number, b: number): void => {
  const d = ((((a - b) % 360) + 540) % 360) - 180;
  expect(Math.abs(d)).toBeLessThan(1e-6);
};
/** 平面の EditLayer(親の親が透視のシーンでない層)の update の回数を数える。 */
function planeUpdates(h: ReturnType<typeof equirectHarness>) {
  const spy = vi.spyOn(EditLayer.prototype, 'update');
  return {
    count: (): number => spy.mock.contexts.filter((c) => (c as EditLayer).group.parent?.parent !== h.engine.scene && (c as EditLayer).group.parent !== h.engine.scene).length,
    layer: (): EditLayer | undefined => spy.mock.contexts.find((c) => (c as EditLayer).group.parent !== h.engine.scene) as EditLayer | undefined,
    restore: () => spy.mockRestore(),
  };
}
const zoomTo = (h: ReturnType<typeof equirectHarness>, z: number): void => h.wheel(h.size.width / 2, h.size.height / 2, -Math.log(z) / WHEEL_ZOOM_RATE);

describe('UT-874 通常 → 正距円筒は下書きを捨てて倍率 1・Yc 0・中心を ψ にし描き方を平面へ、戻すと透視へ戻して読み値を null にする', () => {
  it('UT-874 1〜3', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.look.setYaw(30);
      h.look.setPitch(10);
      h.look.setFov(70);
      h.edit.setTool('maskRect');
      const cancel = vi.spyOn(h.edit, 'cancelPending');
      const before = h.levelReqs().length;
      const ups = planeUpdates(h);
      // a
      h.nav.setPanoView('equirect');
      expect(cancel).toHaveBeenCalledTimes(1);
      const a = planeOf(h);
      expect([a.zoom, a.yc]).toEqual([1, 0]);
      congruent(a.xc, -30);
      expect(typeof h.draws.at(-1)).toBe('function');
      expect(ups.count()).toBe(1);
      ups.restore();
      // b: z 4・Yc 20 にしてから通常へ。
      zoomTo(h, 4);
      h.drag(2, [360, 180], [360, 180 + 20 * 8]);
      expect(planeOf(h).yc).toBeCloseTo(20, 6);
      h.nav.setPanoView('normal');
      expect(cancel).toHaveBeenCalledTimes(2);
      expect(h.draws.at(-1)).toBeNull();
      expect(h.nav.planeReadout()).toBeNull();
      // c
      h.nav.setPanoView('equirect');
      const c = planeOf(h);
      expect([c.zoom, c.yc]).toEqual([1, 0]);
      congruent(c.xc, -30);
      expect([h.look.yaw, h.look.pitch, h.look.fov]).toEqual([30, 10, 70]);
      // 貼り終えた区画のタイルを求め直さない(段ごとに 1 回だけ)。
      const levels = h.levelReqs().slice(before).map((r) => r.args.level);
      expect(new Set(levels).size).toBe(levels.length);
      // d: 矩形の armed の下書きを持ったまま切り替える。
      h.nav.setPanoView('normal');
      h.edit.beginRect('mask2d', [0, 0]);
      h.edit.releaseRect([0, 0], true);
      expect(h.edit.placing()?.kind).toBe('rect');
      h.nav.setPanoView('equirect');
      expect([h.edit.placing(), h.edit.tool()]).toEqual([null, 'maskRect']);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-875 正距円筒のまま地点を移ると倍率と Yc を保って同じ ψ に合わせ直し、点群との行き来と 2D マスクへの移動は通常の表示の向きで中心を決める', () => {
  it('UT-875 1. 地点の移動', async () => {
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', qz(30), 0), eqPano('Q', qz(-40), 1)]) });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      zoomTo(h, 4);
      h.controller.lookAtLatLon('0/P', 20, 20);
      const a0 = planeOf(h);
      congruent(a0.xc, -20);
      expect(a0.yc).toBeCloseTo(20, 6);
      h.controller.moveTo('0/Q');
      await h.settle();
      const q = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0)!;
      await h.answer(q);
      const a = planeOf(h);
      expect(a.zoom).toBeCloseTo(4, 9);
      expect(a.yc).toBeCloseTo(20, 6);
      congruent(a.xc, -90);
      // 平面のシーンのタイルの段に Q の group(32 区画)だけがある。
      const tiles = h.planeScene().children[0]!;
      expect(tiles.children.map((g) => g.children.length)).toEqual([32]);
    } finally {
      h.dispose();
    }
  });

  it('UT-875 2. 点群との行き来', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.look.setYaw(30);
      h.nav.setPanoView('equirect');
      // Xc 100 まで動かす(z 1 の s = 2)。
      h.drag(2, [360, 180], [360 - 130 * 2, 180]);
      congruent(planeOf(h).xc, 100);
      h.nav.setMode('cloud');
      expect(h.nav.mode()).toBe('cloud');
      expect(h.controller.navigator.camera?.yaw).toBeCloseTo(30, 9);
      expect(h.draws.at(-1)).toBeNull();
      h.controller.navigator.set({ ...h.controller.navigator.camera!, yaw: 50 });
      h.nav.setMode('pano');
      await h.settle();
      const back = h.pending().find((r) => r.args.level === 0);
      if (back !== undefined) await h.answer(back);
      const c = planeOf(h);
      expect([c.zoom, c.yc]).toEqual([1, 0]);
      congruent(c.xc, -50);
      expect(typeof h.draws.at(-1)).toBe('function');
    } finally {
      h.dispose();
    }
  });

  it('UT-875 3. 一覧から 2D マスクへ', async () => {
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', qz(-40), 1)]) });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      zoomTo(h, 2);
      h.drag(2, [360, 180], [360 - 350 * 4, 180]);
      congruent(planeOf(h).xc, 350);
      h.controller.lookAtLatLon('0/P', 10, 60);
      void 0;
      const d = planeOf(h);
      expect([d.zoom]).toEqual([expect.closeTo(2, 9)]);
      expect(d.yc).toBeCloseTo(10, 6);
      // 読み値からは畳んだ位置しか読めないので、360 の倍数の差を除いて見る。
      congruent(d.xc, 300);
      expect(h.look.yaw).toBeCloseTo(60, 6);
      expect(h.look.pitch).toBeCloseTo(10, 6);
      // e: 別の地点 Q の 2D マスク(中心 (15, 35))へ。
      h.controller.lookAtLatLon('0/Q', 15, 35);
      await h.settle();
      await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0)!);
      const e = planeOf(h);
      congruent(e.xc, -35);
      expect(e.yc).toBeCloseTo(15, 6);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-876 正距円筒の表示の入力は選ぶ・多角形の道具の左ドラッグとどの道具でも右ドラッグで平面を動かし、ホイールは拡大、見回しとマーカーの当たりは受けない', () => {
  it('UT-876 1〜3', async () => {
    const h = equirectHarness({ width: 720, height: 480 });
    try {
      await h.open();
      h.look.setYaw(30);
      h.nav.setPanoView('equirect');
      zoomTo(h, 2);
      h.drag(2, [360, 240], [360 + planeOf(h).xc * 4, 240]);
      congruent(planeOf(h).xc, 0);
      const look = (): number[] => [h.look.yaw, h.look.pitch, h.look.fov];
      const look0 = look();
      // a. 選ぶで左を (+40, 0)
      h.edit.setTool('select');
      h.drag(0, [360, 240], [400, 240]);
      expect(planeOf(h).xc).toBeCloseTo(-10, 6);
      // b. 多角形の道具で 10 px ドラッグ・3 px で離す
      h.edit.setTool('maskPolygon');
      h.drag(0, [360, 240], [370, 240]);
      expect(planeOf(h).xc).toBeCloseTo(-12.5, 6);
      expect(h.edit.placing()).toBeNull();
      h.drag(0, [360, 240], [363, 240]);
      const p = h.edit.placing();
      expect(p?.kind === 'polygon' ? p.draft.points.length : 0).toBe(1);
      h.edit.cancelPending();
      // c. 矩形の道具: 左は矩形の pressed、右は平面を動かしコンテキストメニューを止める
      h.edit.setTool('maskRect');
      h.pointer('pointerdown', 300, 240, 0);
      expect(h.edit.placing()).toMatchObject({ kind: 'rect', phase: 'pressed' });
      h.pointer('pointerup', 300, 240, 0);
      h.edit.cancelPending();
      const yc0 = planeOf(h).yc;
      h.drag(2, [360, 240], [360, 280]);
      expect(planeOf(h).yc - yc0).toBeCloseTo(10, 6);
      const menu = h.pointer('contextmenu', 360, 240, 2);
      expect(menu.defaultPrevented).toBe(true);
      // d. ホイール
      const z0 = planeOf(h).zoom;
      h.wheel(360, 240, -100);
      expect(planeOf(h).zoom).toBeGreaterThan(z0);
      // e. マーカーの位置へ動かしてクリック
      h.edit.setTool('select');
      h.setMarkerUnder('0/P');
      const moves = vi.spyOn(h.controller, 'moveTo');
      h.pointer('pointermove', 100, 100);
      h.pointer('pointerdown', 100, 100);
      h.pointer('pointerup', 100, 100);
      expect(moves).not.toHaveBeenCalled();
      expect(h.canvas.style.cursor).not.toBe('pointer');
      expect(look()).toEqual(look0);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-877 2D マスクの経路は平面の写しの口を通し、窓の外は null、選ぶは今の地点の 2D マスクだけに当てて外れたら選択を外し、ハンドルは最も近い写しに置く', () => {
  const target = { dataset: 'ds-a', index: 0 };
  it('UT-877 1〜4', async () => {
    const h = equirectHarness({ width: 720, height: 480, summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', [1, 0, 0, 0], 1)]) });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      // Xc 0 にする。
      h.drag(2, [360, 240], [360 + planeOf(h).xc * 2, 240]);
      congruent(planeOf(h).xc, 0);
      h.edit.setMask2dTarget(() => target);
      // a
      h.edit.setTool('maskRect');
      h.pointer('pointerdown', 450, 150, 0);
      const pr = h.edit.placing();
      expect(pr).toMatchObject({ kind: 'rect', lonMode: 'continuous' });
      // 経度は続けた値で持つ(畳むと −45)。
      expect(pr?.kind === 'rect' ? [pr.start[0], ((((pr.start[1] + 180) % 360) + 360) % 360) - 180] : []).toEqual([expect.closeTo(45, 6), expect.closeTo(-45, 6)]);
      // b: armed のまま窓の外で離す・多角形は足さない
      h.pointer('pointerup', 450, 150, 0);
      h.pointer('pointerdown', 360, 50, 0);
      h.pointer('pointerup', 360, 50, 0);
      expect(h.edit.placing()).toMatchObject({ kind: 'rect', phase: 'armed' });
      h.edit.cancelPending();
      h.edit.setTool('maskPolygon');
      h.pointer('pointerdown', 360, 50, 0);
      h.pointer('pointerup', 360, 50, 0);
      expect(h.edit.placing()).toBeNull();
      // c: 選ぶ
      h.edit.setTool('select');
      // M は V0 の地点 P の 2D マスク。別の地点 Q に (−20〜−10, −40〜−30) の 2D マスクを足す。
      h.edit.addMask2d({ dataset: 'ds-a', index: 1 }, { type: 'rect', latMin: -20, latMax: -10, lonMin: -40, lonMax: -30 });
      const mId = 'M';
      h.edit.select(null);
      h.pointer('pointerdown', 290, 210, 0);
      h.pointer('pointerup', 290, 210, 0);
      expect(h.edit.selection()?.id).toBe(mId);
      // A の重ね表示の上(2D マスクの外)と、別の地点の 2D マスクの位置(経度 −35・緯度 −15 → px (430, 270))
      h.pointer('pointerdown', 360, 300, 0);
      h.pointer('pointerup', 360, 300, 0);
      expect(h.edit.selection()).toBeNull();
      h.edit.select(mId);
      h.pointer('pointerdown', 430, 270, 0);
      h.pointer('pointerup', 430, 270, 0);
      expect(h.edit.selection()).toBeNull();
    } finally {
      h.dispose();
    }
  });

  it('UT-877 4・5. ハンドルの写しと表示できない地点', async () => {
    const h = equirectHarness({ width: 720, height: 480 });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      h.drag(2, [360, 240], [360 + (planeOf(h).xc - 350) * 2, 240]);
      congruent(planeOf(h).xc, 350);
      h.edit.setMask2dTarget(() => target);
      const added = h.edit.addMask2d(target, { type: 'rect', latMin: 10, latMax: 20, lonMin: 170, lonMax: -170 })!;
      h.edit.select(added.id);
      h.controller.refreshEdit();
      // 角 0 (10, 170) の画面の位置 (40, 220) で、角のハンドルに当たる。
      h.edit.setTool('select');
      const begin = vi.spyOn(h.edit, 'beginDrag');
      h.pointer('pointerdown', 40, 220, 0);
      expect(begin).toHaveBeenCalledWith(added.id, { kind: 'corner', index: 0 });
      h.pointer('pointerup', 40, 220, 0);
    } finally {
      h.dispose();
    }
    // e: 表示できない地点(最下段の失敗)
    const e = equirectHarness({ width: 720, height: 480 });
    try {
      e.controller.setSummary(eqSummaryOf([eqPano('P')]));
      await e.settle();
      e.fail(e.pending()[0]!);
      await e.settle();
      expect(e.nav.panoError()).not.toBeNull();
      e.nav.setPanoView('equirect');
      e.edit.setTool('maskRect');
      e.pointer('pointerdown', 450, 150, 0);
      expect(e.edit.placing()).toBeNull();
      expect(e.planeScene().children[0]!.children).toHaveLength(0);
    } finally {
      e.dispose();
    }
  });
});

describe('UT-W300 段の目標は通常が最上段・正距円筒が読む段で、中の段は 1 段ずつ全区画を求め、読み込み中に目標が上がれば同じ流れで続け、最上段は見えている区画だけを中心に近い順に求める', () => {
  const of = (h: ReturnType<typeof equirectHarness>, key: string) => h.levelReqs().filter((r) => r.args.pano === key);
  it('UT-W300 1〜3', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', [1, 0, 0, 0], 1)]) });
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      // a: 正距円筒・z 1 で Q に入る → 段 0 だけ。
      h.controller.moveTo('0/Q');
      await h.settle();
      await h.answer(of(h, '0/Q')[0]!);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      await h.settle();
      expect(of(h, '0/Q').map((r) => [r.args.level, r.args.regions])).toEqual([[0, null]]);
      // b: z 64/45 × 1.01 → 段 1。段 1 の応答の前に z 128/45 × 1.01 にすると、同じ流れで段 2 へ進む。
      zoomTo(h, (64 / 45) * 1.01);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      const l1 = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 1)!;
      expect(l1.args.regions).toBeNull();
      h.wheel(360, 180, -Math.log(2) / WHEEL_ZOOM_RATE);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      expect(h.pending().filter((r) => r.args.pano === '0/Q')).toEqual([l1]);
      await h.answer(l1);
      const l2 = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 2)!;
      expect(l2.args.regions).toBeNull();
      await h.answer(l2);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      expect(of(h, '0/Q').map((r) => r.args.level)).toEqual([0, 1, 2]);
      // c: (10, 0)・z 16 → 最上段を {12, 20} → {11, 19} の順に 4 区画。Xc 50 で {13, 21} だけを足す。
      zoomTo(h, 16 / planeOf(h).zoom);
      const p0 = planeOf(h);
      h.drag(2, [360, 180], [360 + (p0.xc - 10) * 32, 180 + (0 - p0.yc) * 32]);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      const top = of(h, '0/Q').filter((r) => r.args.level === 3);
      expect(top).toHaveLength(1);
      const r3 = top[0]!.args.regions!;
      expect([new Set(r3.slice(0, 2)), new Set(r3.slice(2))]).toEqual([new Set([12, 20]), new Set([11, 19])]);
      await h.answer(top[0]!);
      h.drag(2, [360, 180], [360 - 40 * 32, 180]);
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      const top2 = of(h, '0/Q').filter((r) => r.args.level === 3);
      expect(top2).toHaveLength(2);
      expect(new Set(top2[1]!.args.regions)).toEqual(new Set([13, 21]));
    } finally {
      h.dispose();
      vi.useRealTimers();
    }
  });

  it('UT-W300 4. 通常の表示は段 1・2 の全区画の後に段 3 を視野の区画だけ', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      await h.answer(h.pending().find((r) => r.args.level === 1)!);
      await h.answer(h.pending().find((r) => r.args.level === 2)!);
      const reqs = h.levelReqs().map((r) => [r.args.level, r.args.regions === null ? 'all' : 'some']);
      expect(reqs).toEqual([[0, 'all'], [1, 'all'], [2, 'all'], [3, 'some']]);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-W301 段の目標の残りの枝: 下がっても読んだ段を捨てない、通常へ戻すと視野の最上段だけを足す、拡大・移動の見直しは 100 ms おきにまとめる', () => {
  it('UT-W301 1〜3', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', [1, 0, 0, 0], 1)]) });
    const of = (key: string) => h.levelReqs().filter((r) => r.args.pano === key);
    const wait = async (): Promise<void> => {
      h.advance(200);
      await vi.advanceTimersByTimeAsync(200);
      await h.settle();
    };
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      zoomTo(h, (128 / 45) * 1.01);
      h.controller.moveTo('0/Q');
      await h.settle();
      await h.answer(of('0/Q')[0]!);
      await wait();
      await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 1)!);
      await h.answer(h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 2)!);
      await wait();
      const n = of('0/Q').length;
      // a: z 1 にしても何も求めず、今の段は 2 のまま。
      zoomTo(h, 1 / planeOf(h).zoom);
      await wait();
      expect(of('0/Q').length).toBe(n);
      expect(h.nav.level()?.level).toBe(2);
      // b: 通常へ戻すと段 3 を視野の区画だけ求め、段 1・2 は求め直さない。
      h.nav.setPanoView('normal');
      await wait();
      const after = of('0/Q').slice(n);
      expect(after.map((r) => r.args.level)).toEqual([3]);
      expect(after[0]!.args.regions).not.toBeNull();
      expect(after[0]!.args.regions!.length).toBeLessThan(32);
      // c: 10 ms おきに 30 回のホイール。見直しの間は 100 ms 以上で、最後のホイールの後にも 1 回。
      h.nav.setPanoView('equirect');
      await wait();
      const checks: number[] = [];
      const spy = vi.spyOn(h.nav.level, 'set').mockImplementation(() => void checks.push(h.now));
      for (let i = 0; i < 30; i++) {
        h.wheel(360, 180, i % 2 === 0 ? -10 : 10);
        h.advance(10);
        await vi.advanceTimersByTimeAsync(10);
      }
      const lastWheel = h.now - 10;
      await wait();
      spy.mockRestore();
      expect(checks.length).toBeGreaterThan(1);
      for (let i = 1; i < checks.length; i++) expect(checks[i]! - checks[i - 1]!).toBeGreaterThanOrEqual(100);
      expect(checks.at(-1)!).toBeGreaterThan(lastWheel);
    } finally {
      h.dispose();
      vi.useRealTimers();
    }
  });
});

describe('UT-W304 OverlayLayer は球と平面の Mesh に同じ CanvasTexture を使い、拡大・移動で層を作り直さず、平面の EditLayer は R の変化と下書きのある倍率の変化でだけ描き直す', () => {
  it('UT-W304 1〜3', async () => {
    const h = equirectHarness({ width: 720, height: 480 });
    try {
      await h.open();
      h.edit.preview.set(false);
      h.nav.setPanoView('equirect');
      // a: A の区分(区画 12 の左上の 4 × 4 が見えている)を受ける。
      const classes = new Uint8Array(16).fill(1);
      h.overlayLayer.set({ pano: '0/P', generation: 1, coarse: false, value: { format: 'equirect', width: 1024, height: 512, volumes: [{ id: 'A', rects: [{ face: 0, x: 512, y: 128, width: 4, height: 4, classes }] }], invalid: [] } });
      h.controller.refreshEdit();
      const scene = h.planeScene();
      const overlays = scene.children[1]!.children[0]!;
      // 球の側の重ね表示の group(子がすべて CanvasTexture を貼った MeshBasicMaterial の Mesh)。
      const sphereGroup = h.engine.scene.children.find((g) => g.children.length > 0 && g.children.every((m) => ((m as Mesh).material as MeshBasicMaterial | undefined)?.map instanceof CanvasTexture))!;
      const sphereTextures = sphereGroup.children.map((m) => ((m as Mesh).material as MeshBasicMaterial).map);
      const textures = (g: Object3D) => g.children.map((m) => ((m as Mesh).material as unknown as { uniforms: Record<string, { value: unknown }> }).uniforms['map']!.value);
      expect(overlays.children.length).toBeGreaterThan(0);
      expect(textures(overlays)).toEqual(sphereTextures);
      for (let i = 0; i < sphereTextures.length; i++) expect(textures(overlays)[i]).toBe(sphereTextures[i]);
      for (const t of textures(overlays)) expect(t).toBeInstanceOf(CanvasTexture);
      // b〜e
      const rebuilt = vi.spyOn(OverlayLayer.prototype, 'update');
      const ups = planeUpdates(h);
      const count = (): number => ups.count();
      // b: z 1・Xc 0 から (+20, 0) px
      h.drag(2, [360, 240], [360 + planeOf(h).xc * 2, 240]);
      let n = count();
      h.drag(2, [360, 240], [380, 240]);
      expect(count() - n).toBe(0);
      // c: Xc 175 から (−20, 0) px(畳んだ位置が 360° 飛ぶ)
      h.drag(2, [360, 240], [360 + (planeOf(h).xc - 175) * 2, 240]);
      n = count();
      h.drag(2, [360, 240], [340, 240]);
      expect(count() - n).toBe(1);
      // d: 下書きなしで拡大
      n = count();
      h.wheel(360, 240, -100);
      expect(count() - n).toBe(0);
      // e: 矩形の armed で拡大
      h.edit.setTool('maskRect');
      h.edit.beginRect('mask2d', [0, 0], 0, 'continuous');
      h.edit.releaseRect([0, 0], true);
      n = count();
      h.wheel(360, 240, -100);
      expect(count() - n).toBe(1);
      expect(rebuilt).not.toHaveBeenCalled();
      ups.restore();
      rebuilt.mockRestore();
    } finally {
      h.dispose();
    }
  });
});

// ---- データセットの色とパノラマの番号の配線(詳細設計 §5.33・§4.23。test-unit/app-dataset-style.yml の UT-849)。

describe('UT-849 点群表示の番号は MarkerLayer に渡した地点(階とクロップで絞った後)から求め、パノラマ表示では描かず、色の変更はマーカーを作り直さずに色だけを書き換える', () => {
  it('UT-849 1〜3', () => {
    const floors = [
      { id: 'f1', name: 'F1', building: null, zMin: 0, zMax: 3, polygon: [], siteMap: null },
      { id: 'f2', name: 'F2', building: null, zMin: 3, zMax: 6, polygon: [], siteMap: null },
    ];
    const A = pano('0/00001', [0, 0, 2.6], { dataset: 0, index: 1, name: '00001', footprint: [0, 0, 1], floor: 0 });
    const B = pano('0/00002', [5, 0, 5.6], { dataset: 0, index: 2, name: '00002', footprint: [5, 0, 4], floor: 1 });
    const C = pano('1/00001', [10, 0, 2.6], { dataset: 1, index: 1, name: '00001', footprint: [10, 0, 1], floor: 0 });
    const h = controllerHarness({ summary: summaryOf([A, B, C], floors) });
    try {
      h.style.numbered.set(new Set([0]));
      let t = 0;
      /** 1 フレーム描かせ、番号の層へ渡した地点の鍵(テキストから引く)と点群表示かを返す。直前の show の地点の部分集合であることも見る。 */
      const drawn = (): { keys: string[]; active: boolean } => {
        h.frame((t += 16));
        const last = h.labelDraws.at(-1)!;
        const shownKeys = new Set(h.shown.at(-1)?.keys ?? []);
        // 番号の地点の鍵: データセット 0 の地点だけが ON なので、テキストから 0/<番号> で引ける。
        const keys = last.texts.map((text) => `0/${text}`);
        for (const k of keys) expect(shownKeys.has(k)).toBe(true);
        return { keys, active: last.active };
      };
      // a: 点群表示・全階
      h.enterCloud({ position: [0, 0, 1.5] });
      expect(drawn()).toEqual({ keys: ['0/00001', '0/00002'], active: true });
      // b: 選択 F2
      h.floors.selectedFloors.set([1]);
      h.controller.refreshFloor();
      expect(drawn()).toEqual({ keys: ['0/00002'], active: true });
      // c: 全階で A だけを含むクロップの箱
      h.floors.selectedFloors.set(null);
      h.controller.toggleCrop();
      h.cloudView.crop.set({ center: [0, 0, 1.5], size: [2, 2, 1], rotation: [1, 0, 0, 0] });
      h.controller.refreshFloor();
      expect(drawn()).toEqual({ keys: ['0/00001'], active: true });
      // d: パノラマ表示の間は描かない(層へは点群表示でないと渡す)。
      h.nav.mode.set('pano');
      expect(drawn().active).toBe(false);
      // e: 点群表示・全階に戻し numbered を {} にする
      h.nav.mode.set('cloud');
      h.cloudView.crop.set(null);
      h.controller.refreshFloor();
      h.style.numbered.set(new Set());
      h.controller.refreshStyle();
      expect(drawn()).toEqual({ keys: [], active: true });
      // f: 色の表を替える
      const shows = h.shown.length;
      const writes = h.colorWrites.length;
      const renders = h.renders;
      const table = new Map([[0, '#123456'], [1, '#d55e00']]);
      h.style.colors.set(table);
      h.controller.refreshStyle();
      expect(h.shown.length).toBe(shows);
      expect(h.colorWrites.slice(writes)).toEqual([table]);
      expect(h.renders).toBeGreaterThan(renders);
      // 色は番号の文字にも当たる。
      h.style.numbered.set(new Set([0]));
      h.controller.refreshStyle();
      h.frame((t += 16));
      expect(h.labelDraws.at(-1)!.colors).toEqual(['#123456', '#123456']);
    } finally {
      h.dispose();
    }
  });
});

describe('UT-951 編集をつなぐと ViewEngine へ透視の編集の層と「点群表示か」の問いを渡し、問いは点群表示の間だけ真、片付けで外す(詳細設計 §5.38。test-unit/app-volume-occlusion.yml)', () => {
  it('UT-951 1〜3', () => {
    const h = controllerHarness();
    expect(h.depthOverlays).toHaveLength(1);
    const first = h.depthOverlays[0]!;
    expect(first.layer).toBeInstanceOf(EditLayer);
    expect(h.engine.scene.children).toContain(first.layer.group);
    expect(first.cloud()).toBe(false);
    h.enterCloud({ position: [0, 0, 1.5] });
    expect(first.cloud()).toBe(true);
    h.nav.mode.set('pano');
    expect(first.cloud()).toBe(false);
    h.dispose();
    expect(h.depthOverlays.at(-1)).toBeNull();
  });
});

describe('UT-1048 refreshEdl は CloudSettings の edl が ON なら点群の根(シーンの直下の子)を、OFF なら null を ViewEngine へ渡す(詳細設計 §5.38。test-unit/app-volume-occlusion.yml)', () => {
  it('UT-1048', () => {
    const h = controllerHarness();
    expect(h.edls).toEqual([]);
    h.controller.refreshEdl();
    h.settings.setEdl(true);
    h.controller.refreshEdl();
    h.settings.setEdl(false);
    h.controller.refreshEdl();
    expect(h.edls).toEqual([null, h.cloud.root, null]);
    expect(h.engine.scene.children).toContain(h.cloud.root);
    h.dispose();
  });
});

// ---- 点群を消したデータセットの配線(詳細設計 §5.39。test-unit/app-cloud-dataset-visibility.yml の UT-1004) ----

describe('UT-1004 ViewController は要約の始まりと refreshCloudVisibility で消しているデータセットを CloudView へ渡し、点群表示の間だけすぐ選び直す', () => {
  it('UT-1004 1〜4', () => {
    // 点群表示へ入った後の選び直しは setTimeout で予約されるので、偽の時計で進める。
    vi.useFakeTimers();
    const two = (): ReturnType<typeof summaryOf> => {
      const s = summaryOf([pano('P', [10, 0, 1.6])]);
      return { ...s, datasets: [s.datasets[0]!, { ...s.datasets[0]!, position: 1, folder: 'e', displayName: 'e' }] };
    };
    const prep = { box: { min: [0, 0, 0] as [number, number, number], max: [8, 8, 8] as [number, number, number] }, nodes: [{ name: 'r', points: 1 }], colorDivisor: 1, spacing: 1 };
    const h = controllerHarness({ summary: two() });
    h.cloud.addPrepared(0, prep);
    h.cloud.addPrepared(1, prep);
    // 1. パノラマ表示の間は隠すだけで選び直さず、点群表示へ入ったときに今の集合で選ぶ
    h.style.hiddenClouds.set(new Set([1]));
    h.controller.refreshCloudVisibility();
    vi.runOnlyPendingTimers();
    expect(h.selects).toEqual([]);
    h.enterCloud({ position: [0, 0, 1.6] });
    vi.runOnlyPendingTimers();
    expect(h.selects.map((s) => s.datasets)).toEqual([[0]]);
    // 2. 点群表示の間はすぐ選び直す(時計を進めない)
    h.style.hiddenClouds.set(new Set());
    h.controller.refreshCloudVisibility();
    h.style.hiddenClouds.set(new Set([0]));
    h.controller.refreshCloudVisibility();
    expect(h.selects.map((s) => s.datasets)).toEqual([[0], [0, 1], [1]]);
    // 3. 要約の始まりでは、その時点の集合を当てる(CloudView.reset は空に戻すので、当てなければ 2 つとも選ぶ)
    h.style.hiddenClouds.set(new Set([1]));
    h.controller.setSummary(two());
    h.cloud.addPrepared(0, prep);
    h.cloud.addPrepared(1, prep);
    h.enterCloud({ position: [0, 0, 1.6] });
    vi.runOnlyPendingTimers();
    expect(h.selects.at(-1)!.datasets).toEqual([0]);
    h.dispose();
    vi.useRealTimers();
    // 4. 原文: 要約の始まりで CloudView.setSummary の直後に setHidden を呼ぶ
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/view/view-controller.ts'), 'utf8');
    expect(src).toMatch(/this\.#cloud\.setSummary\(summary\);\s*\/\/[^\n]*\n\s*this\.#cloud\.setHidden\(this\.#deps\.style\.hiddenClouds\(\)\);/);
  });
});

// ---- 点の色の選び方とデータセットの色の配線(詳細設計 §5.41。test-unit/app-cloud-color-mode.yml の UT-1036) ----

describe('UT-1036 ViewController は要約の始まりと refreshStyle で色の表を、refreshCloudColor と点群表示へ入るときに選び方を CloudView へ渡し、選び直さない', () => {
  it('UT-1036 1〜4', () => {
    vi.useFakeTimers();
    const h = controllerHarness();
    const colorCalls: (readonly [number, string][])[] = [];
    const order: string[] = [];
    const setSummary = h.cloud.setSummary.bind(h.cloud);
    const setDatasetColors = h.cloud.setDatasetColors.bind(h.cloud);
    vi.spyOn(h.cloud, 'setSummary').mockImplementation((s) => {
      order.push('setSummary');
      setSummary(s);
    });
    vi.spyOn(h.cloud, 'setDatasetColors').mockImplementation((c) => {
      order.push('setDatasetColors');
      colorCalls.push([...c.entries()]);
      setDatasetColors(c);
    });
    // 1. 要約の始まりで、CloudView.setSummary の後に今の色の表を渡す
    h.style.colors.set(new Map([[0, '#112233']]));
    h.controller.setSummary(summaryOf([pano('P', [10, 0, 1.6])]));
    expect(order).toEqual(['setSummary', 'setDatasetColors']);
    expect(colorCalls).toEqual([[[0, '#112233']]]);
    // 2. refreshStyle で色の表を渡し、描き直しを求める(選び直さない)
    h.enterCloud({ position: [0, 0, 1.6] });
    vi.runOnlyPendingTimers();
    const selects = h.selects.length;
    const renders = h.renders;
    h.style.colors.set(new Map([[0, '#ff0000']]));
    h.controller.refreshStyle();
    expect(colorCalls.at(-1)).toEqual([[0, '#ff0000']]);
    expect(h.renders).toBeGreaterThan(renders);
    // 3. refreshCloudColor は設定の選び方を共有の uniform へ当て、描き直しを求める(選び直さない)
    const r3 = h.renders;
    h.settings.setColorMode('dataset');
    h.controller.refreshCloudColor();
    expect([h.cloud.sharedUniforms.uColorMode.value, h.renders > r3]).toEqual([1, true]);
    h.settings.setColorMode('rgb');
    h.controller.refreshCloudColor();
    expect(h.cloud.sharedUniforms.uColorMode.value).toBe(0);
    vi.runOnlyPendingTimers();
    expect(h.selects.length).toBe(selects);
    h.dispose();
    // 4. 点群表示へ入るときに今の選び方を当て直す
    const h2 = controllerHarness();
    h2.settings.setColorMode('dataset');
    expect(h2.cloud.sharedUniforms.uColorMode.value).toBe(0);
    h2.enterCloud({ position: [0, 0, 1.6] });
    expect(h2.cloud.sharedUniforms.uColorMode.value).toBe(1);
    h2.dispose();
    vi.useRealTimers();
  });
});

describe('UT-1230 点群表示から lookAtLatLon を呼ぶと、対象の地点のパノラマ表示へ入り、マスクの中心の方向を向く(今の地点でも別の地点でも点群のままにしない)', () => {
  it('UT-1230 1. a 別の地点・b 今の地点', async () => {
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', qz(-40), 1)]) });
    try {
      await h.open();
      // a: 点群表示で別の地点 Q の 2D マスク(中心 (15, 35))へ。
      h.nav.setMode('cloud');
      h.controller.navigator.set({ ...h.controller.navigator.camera!, yaw: 120, pitch: -20 });
      h.controller.lookAtLatLon('0/Q', 15, 35);
      await h.settle();
      const q = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0);
      expect(q).toBeDefined();
      await h.answer(q!);
      expect([h.nav.mode(), h.nav.current()]).toEqual(['pano', '0/Q']);
      // Q は z 軸まわり −40° なので、局所の経度 35 はサイトの水平の向き −5。点群のカメラの向き(120, −20)を引き継がない。
      congruent(h.look.yaw, -5);
      expect(h.look.pitch).toBeCloseTo(15, 6);
      // b: 点群表示へ戻り(今の地点は Q のまま)、同じ Q の別の向き (−10, 80) へ。
      h.nav.setMode('cloud');
      expect([h.nav.mode(), h.nav.current()]).toEqual(['cloud', '0/Q']);
      h.controller.lookAtLatLon('0/Q', -10, 80);
      await h.settle();
      const back = h.pending().find((r) => r.args.pano === '0/Q' && r.args.level === 0);
      if (back !== undefined) await h.answer(back);
      expect([h.nav.mode(), h.nav.current()]).toEqual(['pano', '0/Q']);
      congruent(h.look.yaw, 40);
      expect(h.look.pitch).toBeCloseTo(-10, 6);
    } finally {
      h.dispose();
    }
  });
});

/** 点群表示で (150, 100) の地点 P に載せた状態を作る。 */
function hoveringP(): ReturnType<typeof controllerHarness> {
  const h = controllerHarness();
  h.enterCloud({ position: [0, 0, 1.5] });
  h.setMarkerUnder('P');
  h.pointer('pointermove', 150, 100);
  expect([h.nav.hover(), h.highlighted, h.canvas.style.cursor]).toEqual([{ key: 'P', x: 150, y: 100 }, 'P', 'pointer']);
  return h;
}
/** t から 16 ms ずつ、until までフレームを進める。 */
function runFrames(h: ReturnType<typeof controllerHarness>, until: number): void {
  for (let t = h.now + 16; t <= until; t += 16) h.frame(t);
}
function cloudWheel(h: ReturnType<typeof controllerHarness>, deltaY: number): void {
  h.canvas.dispatchEvent(Object.assign(new Event('wheel', { cancelable: true }), { clientX: 150, clientY: 100, deltaX: 0, deltaY, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false }));
}

describe('UT-1967 canvas を出るとマーカーの吹き出し・強調・カーソルを消す', () => {
  it('載せたまま出ると消え、戻って載せると出直す', () => {
    const h = hoveringP();
    h.pointer('pointerleave', 150, 100);
    expect([h.nav.hover(), h.highlighted, h.canvas.style.cursor === 'pointer']).toEqual([null, null, false]);
    h.pointer('pointermove', 150, 100);
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'P', x: 150, y: 100 }, 'P']);
    h.dispose();
  });
  it('何も載せていないときに出ても何も描き直さない', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5] });
    const picks = h.markerPicks;
    h.pointer('pointerleave', 150, 100);
    expect([h.markerPicks, h.nav.hover(), h.highlighted]).toEqual([picks, null, null]);
    h.dispose();
  });
});

describe('UT-1290 カメラだけが動くと、覚えた位置で当たりを取り直して吹き出し・強調・カーソルを今の当たりに合わせる', () => {
  it('UT-1290 1. a 慣性', () => {
    const h = hoveringP();
    h.pointer('pointerdown', 20, 20);
    h.advance(16);
    h.pointer('pointermove', 60, 20);
    h.pointer('pointerup', 60, 20);
    // 離した後の当たりを Q にする(以降マウスは動かさない)。
    const yaw = h.camera().yaw;
    h.setMarkerUnder('Q');
    runFrames(h, h.now + 1000);
    expect(h.camera().yaw).not.toBe(yaw);
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'Q', x: 60, y: 20 }, 'Q']);
    h.dispose();
  });
  it('UT-1290 1. b 移動のキー', () => {
    const h = hoveringP();
    h.setMarkerUnder(null);
    h.key('keydown', 'KeyW');
    runFrames(h, h.now + 48);
    h.key('keyup', 'KeyW');
    expect([h.nav.hover(), h.highlighted, h.canvas.style.cursor === 'pointer']).toEqual([null, null, false]);
    h.dispose();
  });
  it('UT-1290 1. c ホイール', () => {
    const h = hoveringP();
    h.setMarkerUnder('Q');
    cloudWheel(h, -100);
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'Q', x: 150, y: 100 }, 'Q']);
    h.dispose();
  });
  it('UT-1290 2. パノラマ表示のホイールのズーム', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.setMarkerUnder('0/P');
      h.pointer('pointermove', 100, 100);
      expect(h.nav.hover()).toEqual({ key: '0/P', x: 100, y: 100 });
      h.setMarkerUnder(null);
      h.wheel(100, 100, -100);
      expect(h.nav.hover()).toBeNull();
    } finally {
      h.dispose();
    }
  });
  it('UT-1290 3. パノラマ → 点群は出し直した点群表示のマーカーで取り直し、強調を残す', () => {
    const h = controllerHarness();
    h.setMarkerUnder('P');
    h.pointer('pointermove', 150, 100);
    h.enterCloud({ position: [0, 0, 1.5] });
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'P', x: 150, y: 100 }, 'P']);
    h.dispose();
  });
});

describe('UT-1291 押している途中・canvas を出た後・正距円筒の表示では取り直さない', () => {
  it('UT-1291 1. ドラッグ中は取り直さず、離した後の動きで取り直す', () => {
    const h = hoveringP();
    const picks = h.markerPicks;
    h.setMarkerUnder('Q');
    h.pointer('pointerdown', 150, 100);
    h.advance(100);
    h.pointer('pointermove', 180, 100);
    expect([h.markerPicks, h.nav.hover()?.key, h.highlighted]).toEqual([picks, 'P', 'P']);
    h.advance(100);
    h.pointer('pointerup', 180, 100);
    expect(h.markerPicks).toBe(picks);
    cloudWheel(h, -100);
    expect([h.markerPicks, h.nav.hover(), h.highlighted]).toEqual([picks + 1, { key: 'Q', x: 180, y: 100 }, 'Q']);
    h.dispose();
  });
  it('UT-1291 2. canvas を出た後は取り直さず、戻ると取り直す', () => {
    const h = hoveringP();
    const picks = h.markerPicks;
    h.setMarkerUnder('Q');
    h.pointer('pointerleave', 150, 100);
    cloudWheel(h, -100);
    expect([h.markerPicks, h.nav.hover()]).toEqual([picks, null]);
    h.pointer('pointermove', 10, 10);
    cloudWheel(h, -100);
    expect([h.markerPicks, h.nav.hover()]).toEqual([picks + 2, { key: 'Q', x: 10, y: 10 }]);
    h.dispose();
  });
  it('UT-1291 3. 一度も載せていなければ取らない', () => {
    const h = controllerHarness();
    h.enterCloud({ position: [0, 0, 1.5] });
    h.setMarkerUnder('Q');
    cloudWheel(h, -100);
    expect([h.markerPicks, h.nav.hover()]).toEqual([0, null]);
    h.dispose();
  });
  it('UT-1291 4. 正距円筒の表示はホイールでも当たりを取らない', async () => {
    const h = equirectHarness();
    try {
      await h.open();
      h.nav.setPanoView('equirect');
      h.pointer('pointermove', 100, 100);
      h.setMarkerUnder('0/P');
      h.wheel(100, 100, -100);
      expect(h.nav.hover()).toBeNull();
    } finally {
      h.dispose();
    }
  });
  it('UT-1291 5. dispose の後はカメラが動いても取らない', () => {
    const h = hoveringP();
    const picks = h.markerPicks;
    h.dispose();
    h.setCamera(h.camera());
    expect(h.markerPicks).toBe(picks);
  });
});

describe('UT-1292 点群表示の moveTo は吹き出しと強調を一緒に消し、動きのフレームで取り直す', () => {
  it('UT-1292 1〜2', () => {
    const summary = summaryOf([pano('P', [10, 0, 1.6]), pano('R', [20, 0, 1.6])]);
    const h = controllerHarness({ summary });
    h.enterCloud({ position: [0, 0, 1.5] });
    h.setMarkerUnder('P');
    h.pointer('pointermove', 150, 100);
    h.setMarkerUnder(null);
    const renders = h.renders;
    h.controller.moveTo('R');
    expect([h.nav.hover(), h.highlighted, h.canvas.style.cursor === 'pointer']).toEqual([null, null, false]);
    expect(h.renders).toBeGreaterThan(renders);
    h.setMarkerUnder('Q');
    runFrames(h, h.now + 32);
    expect([h.nav.hover(), h.highlighted]).toEqual([{ key: 'Q', x: 150, y: 100 }, 'Q']);
    h.dispose();
  });
});

describe('UT-1293 どのボタンでも放せば押している途中を終え、クリックに数えるのは左だけ', () => {
  it('UT-1293 1〜3', () => {
    for (const button of [1, 2]) {
      const h = hoveringP();
      const moves = vi.spyOn(h.controller, 'moveTo');
      h.pointer('pointerdown', 150, 100, button);
      h.pointer('pointerup', 150, 100, button);
      expect(moves).not.toHaveBeenCalled();
      h.setMarkerUnder('Q');
      cloudWheel(h, -100);
      expect([h.nav.hover()?.key, h.highlighted]).toEqual(['Q', 'Q']);
      h.setMarkerUnder(null);
      h.pointer('pointermove', 50, 50);
      expect(h.nav.hover()).toBeNull();
      h.dispose();
    }
    const left = hoveringP();
    const moves = vi.spyOn(left.controller, 'moveTo');
    left.pointer('pointerdown', 150, 100, 0);
    left.pointer('pointerup', 150, 100, 0);
    expect(moves).toHaveBeenCalledWith('P');
    left.dispose();
  });
});

describe('UT-1294 取り直しは当たりが変わったときだけ描き直しを求める', () => {
  it('UT-1294 1〜2', () => {
    const h = hoveringP();
    // カメラの動きそのものの描き直し(CloudNavigator の 1 回)を、当たりが変わらない取り直しで増やさない。
    const before = h.renders;
    h.setCamera(h.camera());
    expect(h.renders - before).toBe(1);
    h.setMarkerUnder(null);
    const changed = h.renders;
    h.setCamera(h.camera());
    expect(h.renders - changed).toBe(2);
    // 止まっている間はフレームの関数を足さない(動きが無ければ活動中のフレームは増えない)。
    const active = h.activeFrames;
    h.setCamera(h.camera());
    expect(h.activeFrames).toBe(active);
    h.dispose();
  });
});

describe('UT-2065 最初の地点の最下段を読んでいる間に点群表示へ切り替えても、その地点で点群の準備が始まる', () => {
  const requests = (h: ReturnType<typeof controllerHarness>, op: string) => h.sent.filter((m) => m.t === 'req' && m.op === op);

  it('UT-2065 1〜3. 開いた直後の切り替えで地点に置き、準備を 1 度だけ送る', () => {
    const h = controllerHarness({ firstMoveInFlight: true, summary: summaryOf([pano('P', [10, 0, 1.6], { floor: 2 }), pano('Q', [20, 0, 1.6])]) });
    expect(requests(h, 'panoLevel')).toHaveLength(1);
    expect(requests(h, 'cloudPrepare')).toHaveLength(0);
    h.controller.setMode('cloud');
    expect(h.nav.mode()).toBe('cloud');
    expect(h.sent.some((m) => m.t === 'cancel')).toBe(true);
    expect([h.nav.current(), h.nav.lastPano()]).toEqual(['P', 'P']);
    expect(h.floors.follows).toEqual([2]);
    expect(h.camera().position).toEqual([10, 0, 1.6]);
    expect(requests(h, 'cloudPrepare')).toHaveLength(1);
    expect(requests(h, 'overlapStart')).toHaveLength(1);
    // 準備は 1 度だけ: パノラマ表示へ戻す途中でまた切り替えても送り直さない。
    h.controller.setMode('pano');
    h.controller.setMode('cloud');
    expect(requests(h, 'cloudPrepare')).toHaveLength(1);
    h.dispose();
  });

  it('UT-2065 4. 別の地点へ移る途中で切り替えると移動先の地点に置く', () => {
    const h = controllerHarness({ firstMoveInFlight: true, summary: summaryOf([pano('P', [10, 0, 1.6]), pano('Q', [20, 0, 1.6])]) });
    h.controller.moveTo('Q');
    h.controller.setMode('cloud');
    expect(h.nav.current()).toBe('Q');
    expect(h.camera().position).toEqual([20, 0, 1.6]);
    expect(requests(h, 'cloudPrepare')).toHaveLength(1);
    h.dispose();
  });
});

describe('UT-2066 地点へ入った後の移動の途中で点群表示へ切り替えると、今の地点は元の地点のまま', () => {
  it('UT-2066 1. 今の地点とカメラを動かさない', async () => {
    const h = equirectHarness({ summary: eqSummaryOf([eqPano('P', [1, 0, 0, 0], 0), eqPano('Q', qz(-40), 1)]) });
    try {
      await h.open();
      const at = h.engine.cameras.perspective.position.toArray();
      h.controller.moveTo('0/Q');
      await h.settle();
      h.nav.setMode('cloud');
      expect([h.nav.mode(), h.nav.current()]).toEqual(['cloud', '0/P']);
      expect(h.controller.navigator.camera?.position).toEqual(at);
    } finally {
      h.dispose();
    }
  });
});

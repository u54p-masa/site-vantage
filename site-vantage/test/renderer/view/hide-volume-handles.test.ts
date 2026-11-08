// hide-volume-handles.ts(詳細設計 §62.17〜§62.19。単体試験仕様 test-unit/hide-volume-2.yml の UT-7225・UT-7226 と hide-volume-3.yml の UT-7228〜UT-7235)。
// WebGL の無い three のカメラ・実物の TransformGizmo・セッションの純関数で持ち手を組み、拾う口だけを偽にする(偽は Pickable の形のまま)。
import { Mesh, OrthographicCamera, Raycaster, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import type { CloudCamera } from '../../../src/renderer/view/cloud-camera.ts';
import { screenRayDir } from '../../../src/renderer/view/cloud-camera.ts';
import type { ClaimPress } from '../../../src/renderer/view/cloud-navigator.ts';
import { writeCloudCamera } from '../../../src/renderer/view/cloud-navigator.ts';
import {
  HIDE_HANDLE_GROUP_NAME,
  HIDE_HANDLE_STYLE,
  HideHandleLayer,
  HideSessionInput,
  pickHideHandle,
  placeHideHandles,
  type HideHandle,
  type HideHandleView,
  type HideSessionInputDeps,
} from '../../../src/renderer/view/hide-volume-handles.ts';
import { type HideSession, type HideSessionShape, setMode, setRelocation, setSpace, startCreateSession, startEditSession, toPolygon, withShape, removeVertex, selectVertex } from '../../../src/renderer/view/hide-volume-session.ts';
import { TransformGizmo, gizmoProbeHandles } from '../../../src/renderer/view/model3d/gizmo.ts';
import { OVERLAY_RENDER_ORDER } from '../../../src/renderer/view/model3d/model3d-layer.ts';
import { PICK_RADIUS_PX, type PickHit, type PickQuery, type Pickable } from '../../../src/renderer/view/pick.ts';
import { createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const W = 400;
const H = 300;
const LEFT: ClaimPress = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 };
const RIGHT: ClaimPress = { ...LEFT, button: 2 };
const CTRL: ClaimPress = { ...LEFT, ctrl: true };

const SQUARE: HideSessionShape['vertices'] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const rectSession = (): HideSession => startCreateSession('N', [0, 0, 0]);
const polySession = (): HideSession => toPolygon(rectSession());

/** 斜め上(0, −6, 6)から原点を見下ろすカメラ(縦の画角 60°)。 */
function makeCamera(cloud: CloudCamera = { position: [0, -6, 6], yaw: 90, pitch: -45, fov: 60 }) {
  const camera = createViewCamera();
  camera.aspect = W / H;
  camera.near = 0.1;
  camera.far = 1e5;
  writeCloudCamera(cloud, camera);
  camera.updateMatrixWorld(true);
  return { cloud, camera };
}

function harness(session0: HideSession | null, o: { cloud?: CloudCamera; hit?: PickHit | null; cloudHit?: PickHit | null } = {}) {
  const { cloud, camera } = makeCamera(o.cloud);
  let s = session0;
  const hit = o.hit === undefined ? null : o.hit;
  const cloudHit = o.cloudHit === undefined ? hit : o.cloudHit;
  const cloudPickable: Pickable = { pick: vi.fn(() => cloudHit) };
  const meshPickable: Pickable = { pick: vi.fn(() => hit) };
  const gizmo = new TransformGizmo();
  const layer = { update: vi.fn<HideHandleLayer['update']>() };
  const scheduled: (() => void)[] = [];
  const deps: HideSessionInputDeps = {
    session: () => s,
    setShape: vi.fn((shape, notice) => {
      if (s !== null && s.shape !== null) s = withShape(s, shape, notice);
    }),
    selectVertex: vi.fn((i) => {
      if (s !== null) s = selectVertex(s, i);
    }),
    place: vi.fn(),
    removeSelected: vi.fn(),
    camera: () => camera,
    size: () => ({ width: W, height: H }),
    pickQuery: (x, y): PickQuery => ({
      x,
      y,
      radius: PICK_RADIUS_PX,
      width: W,
      height: H,
      viewProjection: [],
      near: 0.1,
      ray: { origin: cloud.position, direction: screenRayDir(cloud, x, y, W, H) },
      focalPx: H / 2 / Math.tan((cloud.fov * Math.PI) / 360),
    }),
    project: (p) => {
      const v = new Vector3(p[0], p[1], p[2]).project(camera);
      return v.z > 1 ? null : { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
    },
    cloudPickable,
    pickables: () => [cloudPickable, meshPickable],
    drawnNodes: () => [],
    gizmo,
    layer,
    planeFitFailed: vi.fn(),
    requestRender: vi.fn(),
    cursorChanged: vi.fn(),
    schedule: (fn) => {
      scheduled.push(fn);
      return scheduled.length;
    },
    cancelSchedule: () => undefined,
  };
  const runTimers = (): void => {
    for (const f of scheduled.splice(0)) f();
  };
  const input = new HideSessionInput(deps);
  return {
    input,
    deps,
    gizmo,
    layer,
    camera,
    get s(): HideSession | null {
      return s;
    },
    set s(v: HideSession | null) {
      s = v;
    },
    px: (p: Vec3) => deps.project(p)!,
    runTimers,
  };
}

const handleOf = (hs: readonly HideHandle[], kind: HideHandle['kind'], index = 0): HideHandle => hs.find((h) => h.kind === kind && h.index === index)!;

describe('UT-7228 placeHideHandles・hideMarkerPoints', () => {
  const project = (p: Vec3) => ({ x: p[0] * 10, y: p[1] * 10 });
  it('a. 矩形は角 4 つと高さ、多角形は頂点・中点・高さ', () => {
    const r = placeHideHandles(rectSession(), project);
    expect(r.map((h) => `${h.kind}${h.index}`)).toEqual(['corner0', 'corner1', 'corner2', 'corner3', 'height0']);
    expect(r[4]!.p).toEqual([0, 0, 1]);
    const p = placeHideHandles({ ...polySession(), selected: 2 }, project);
    expect(p.map((h) => h.kind)).toEqual(['vertex', 'vertex', 'vertex', 'vertex', 'mid', 'mid', 'mid', 'mid', 'height']);
    expect(p.filter((h) => h.selected).map((h) => h.index)).toEqual([2]);
    expect(handleOf(p, 'mid', 3).p).toEqual([-1, 0, 0]);
  });
  it('b. 形状編集で置いた後だけ・写せないものは除く', () => {
    expect(placeHideHandles(null, project)).toEqual([]);
    expect(placeHideHandles(startCreateSession('N', null), project)).toEqual([]);
    expect(placeHideHandles(setMode(rectSession(), 'move'), project)).toEqual([]);
    expect(placeHideHandles(rectSession(), (p) => (p[2] > 0 ? null : project(p))).map((h) => h.kind)).toEqual(['corner', 'corner', 'corner', 'corner']);
  });
});

describe('UT-7229 pickHideHandle の順', () => {
  const h = (kind: HideHandle['kind'], x: number, index = 0): HideHandle => ({ kind, index, x, y: 0, p: [0, 0, 0], selected: false });
  it('a〜d', () => {
    // 高さは 16 px 以内で頂点より先
    expect(pickHideHandle([h('vertex', 0), h('height', 15)], 0, 0)!.kind).toBe('height');
    expect(pickHideHandle([h('vertex', 0), h('height', 17)], 0, 0)!.kind).toBe('vertex');
    // 頂点・角は 14 px、中点より先
    expect(pickHideHandle([h('mid', 0), h('corner', 13)], 0, 0)!.kind).toBe('corner');
    expect(pickHideHandle([h('mid', 0), h('vertex', 15)], 0, 0)!.kind).toBe('mid');
    // 同じ種類は近いもの
    expect(pickHideHandle([h('vertex', 10, 0), h('vertex', 3, 1)], 0, 0)!.index).toBe(1);
    expect(pickHideHandle([h('mid', 15)], 0, 0)).toBeNull();
  });
});

describe('UT-7230 HideSessionInput の down と click', () => {
  it('a. セッションが無い・置く前・左でない・修飾キー付きは次へ渡す', () => {
    const h = harness(null);
    expect(h.input.down(0, 0, 0, LEFT)).toBe(false);
    h.s = startCreateSession('N', null);
    expect(h.input.down(0, 0, 0, LEFT)).toBe(false);
    h.s = rectSession();
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, RIGHT)).toBe(false);
    expect(h.input.down(c.x, c.y, 0, { ...LEFT, shift: true })).toBe(false);
    expect(h.input.down(c.x, c.y, 0, { ...LEFT, alt: true })).toBe(false);
    // Ctrl は再配置へ回す(形状編集のモードでは取らない)
    expect(h.input.down(c.x, c.y, 0, CTRL)).toBe(false);
    // ハンドルの外は取らない
    expect(h.input.down(5, 5, 0, LEFT)).toBe(false);
    expect(h.input.active()).toBe(true);
    expect(h.input.placing()).toBe(false);
  });
  it('b. 形状編集でハンドルに当たればドラッグを始めて取る', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    expect(h.input.dragging).toBe(true);
    expect(h.input.cursor()).toBe('grabbing');
    h.input.up(c.x, c.y, 1);
    expect(h.input.dragging).toBe(false);
  });
  it('c. click は置く前の左だけ点群の当たりで place する', () => {
    const hit: PickHit = { point: [3, 4, 5], depth: 1, source: 'cloud' };
    const h = harness(startCreateSession('N', null), { hit, cloudHit: hit });
    expect(h.input.placing()).toBe(true);
    h.input.click(10, 10, 0, RIGHT);
    expect(h.deps.place).not.toHaveBeenCalled();
    h.input.click(10, 10, 0, LEFT);
    expect(h.deps.place).toHaveBeenCalledWith([3, 4, 5]);
    const miss = harness(startCreateSession('N', null), { cloudHit: null });
    miss.input.click(10, 10, 0, LEFT);
    expect(miss.deps.place).not.toHaveBeenCalled();
    const none = harness(null);
    none.input.click(10, 10, 0, LEFT);
    expect(none.deps.place).not.toHaveBeenCalled();
  });
});

describe('UT-7231 ハンドルのドラッグ', () => {
  it('a. 角は押した時の形から毎回求め直す', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 0]);
    h.input.down(c.x, c.y, 0, LEFT);
    const t = h.px([2, 1.5, 0]);
    h.input.move(t.x, t.y);
    h.input.move(c.x + 50, c.y);
    h.input.move(t.x, t.y);
    const v = h.s!.shape!.vertices;
    expect(v[0]).toEqual([-1, -1]);
    expect(v[2]![0]).toBeCloseTo(2, 3);
    expect(v[2]![1]).toBeCloseTo(1.5, 3);
    h.input.up(t.x, t.y, 1);
    expect(h.s!.shape!.kind).toBe('rect');
  });
  it('b. 中点は最初の移動で頂点を足し、動かさずに離せば何もしない', () => {
    const h = harness(polySession());
    const m = h.px([1, 0, 0]);
    h.input.down(m.x, m.y, 0, LEFT);
    h.input.move(m.x + 1, m.y);
    expect(h.s!.shape!.vertices).toHaveLength(4);
    h.input.up(m.x + 1, m.y, 1);
    expect(h.s!.shape!.vertices).toHaveLength(4);
    h.input.down(m.x, m.y, 0, LEFT);
    const t = h.px([2, 0, 0]);
    h.input.move(t.x, t.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    expect(h.s!.selected).toBe(2);
    const t2 = h.px([1.5, 0.2, 0]);
    h.input.move(t2.x, t2.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    expect(h.s!.shape!.vertices[2]![0]).toBeCloseTo(1.5, 3);
    h.input.up(t2.x, t2.y, 1);
    expect(h.s!.notice).toBeNull();
  });
  it('c. 離した時の自己交差は押した時の形と知らせへ戻す(頂点・中点)', () => {
    const h = harness(polySession());
    const base = h.s!.shape!;
    const v0 = h.px([-1, -1, 0]);
    h.input.down(v0.x, v0.y, 0, LEFT);
    expect(h.s!.selected).toBe(0);
    const t = h.px([2, 0, 0]);
    h.input.move(t.x, t.y);
    h.input.up(t.x, t.y, 1);
    expect(h.s!.shape).toEqual(base);
    expect(h.s!.notice).toBe('intersect');
    // 中点で足した頂点を交差させると戻して選択を外す
    const m = h.px([0, -1, 0]);
    h.input.down(m.x, m.y, 0, LEFT);
    const far = h.px([0, 2, 0]);
    h.input.move(far.x, far.y);
    h.input.up(far.x, far.y, 1);
    expect(h.s!.shape!.vertices).toHaveLength(4);
    expect(h.s!.notice).toBe('intersect');
    expect(h.s!.selected).toBeNull();
  });
  it('d. 中点の頂点の上限で知らせを出して終える', () => {
    // 中心 (0, 10)・半径 10 の 64 角形(頂点 48 が原点。手前の辺は画面で頂点どうしが 14 px より離れる)
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, 10 + Math.sin((i / 64) * 2 * Math.PI) * 10] as const);
    const h = harness({ ...polySession(), shape: { kind: 'polygon', vertices: ring, bottom: 0, top: 1 } });
    const hs = placeHideHandles(h.s, (p) => h.deps.project(p));
    const mid = handleOf(hs, 'mid', 48);
    expect(pickHideHandle(hs, mid.x, mid.y)).toBe(mid);
    h.input.down(mid.x, mid.y, 0, LEFT);
    h.input.move(mid.x + 20, mid.y + 20);
    expect(h.s!.notice).toBe('vertexLimit');
    expect(h.input.dragging).toBe(false);
  });
  it('e. 高さは押した時に鉛直線の式に決め、ドラッグの間変えない', () => {
    const h = harness(rectSession());
    const top = h.px([0, 0, 1]);
    h.input.down(top.x, top.y, 0, LEFT);
    expect(h.input.topFill).toBe(true);
    const up = h.px([0, 0, 1.5]);
    h.input.move(up.x, up.y);
    expect(h.s!.shape!.top).toBeCloseTo(1.5, 2);
    // 視線が鉛直線と近すぎる動き(null)は捨てる: 画面の外の遠い点でも上面は跳ばない
    h.input.move(up.x, up.y - 2000);
    h.input.up(up.x, up.y, 1);
    expect(h.input.topFill).toBe(false);
    expect(h.s!.shape!.top).toBeGreaterThan(1);
  });
  it('f. 真上から見ると画面の式(上下の移動量 × 1 px の長さ)', () => {
    const cloud: CloudCamera = { position: [0, 0, 10], yaw: 90, pitch: -89.9, fov: 60 };
    const h = harness(rectSession(), { cloud });
    const top = h.px([0, 0, 1]);
    h.input.down(top.x, top.y, 0, LEFT);
    h.input.move(top.x, top.y - 30);
    const k = (2 * 9 * Math.tan(Math.PI / 6)) / H;
    expect(h.s!.shape!.top).toBeCloseTo(1 + Math.round(30 * k * 1000) / 1000, 2);
    // 平行投影のカメラでも式を決められる
    const o = harness(rectSession());
    const ortho = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.1, 100);
    ortho.position.set(0, 0, 20);
    ortho.updateMatrixWorld(true);
    o.deps.camera = () => ortho;
    o.deps.pickQuery = (x, y) => ({ ...h.deps.pickQuery(x, y)!, ray: { origin: [0, 0, 20], direction: [0, 0, -1] } });
    const t = o.px([0, 0, 1]);
    o.input.down(t.x, t.y, 0, LEFT);
    o.input.move(t.x, t.y - 20);
    expect(o.s!.shape!.top).toBeCloseTo(1 + (15 / H) * 20, 3);
  });
});

describe('UT-7232 key・cancel・passCancel', () => {
  it('a〜d', () => {
    const h = harness(polySession());
    const base = h.s!.shape!;
    const v = h.px([1, 1, 0]);
    h.input.down(v.x, v.y, 0, LEFT);
    const t = h.px([2, 2, 0]);
    h.input.move(t.x, t.y);
    expect(h.input.key('Enter')).toBe(false);
    expect(h.input.key('Escape')).toBe(true);
    expect(h.s!.shape).toEqual(base);
    expect(h.input.dragging).toBe(false);
    // Delete・Backspace は選んだ頂点を消す
    expect(h.s!.selected).toBe(2);
    expect(h.input.key('Delete')).toBe(true);
    expect(h.input.key('Backspace')).toBe(true);
    expect(h.deps.removeSelected).toHaveBeenCalledTimes(2);
    expect(h.input.key('Enter')).toBe(false);
    h.s = { ...h.s!, selected: null };
    expect(h.input.key('Delete')).toBe(false);
    // cancel はドラッグを戻す。中点で足した頂点は選択も外す
    const m = h.px([0, -1, 0]);
    h.input.down(m.x, m.y, 0, LEFT);
    const far = h.px([0, -1.5, 0]);
    h.input.move(far.x, far.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    h.input.cancel();
    expect(h.s!.shape).toEqual(base);
    expect(h.s!.selected).toBeNull();
    h.input.passCancel();
    h.input.cancel();
    expect(h.input.lookDelayPx()).toBe(0);
    // 矩形では Delete を受けない
    const r = harness(rectSession());
    expect(r.input.key('Delete')).toBe(false);
  });
});

describe('UT-7233 prepareFrame と hover', () => {
  it('a. 移動・回転のモードだけ代理の物にギズモを付け、回転は軸 { z }', () => {
    const h = harness(rectSession());
    h.input.prepareFrame();
    expect(h.gizmo.target).toBeNull();
    const view = h.layer.update.mock.lastCall![0]!;
    expect(view.handles.map((x) => x.kind)).toEqual(['corner', 'corner', 'corner', 'corner', 'height']);
    expect(view.plate).toBeNull();
    h.s = setMode(h.s!, 'move');
    h.input.prepareFrame();
    expect(h.gizmo.target).toBe(h.input.proxy);
    expect(h.gizmo.mode).toBe('translate');
    expect(h.gizmo.axes).toBeNull();
    expect(h.gizmo.space).toBe('local');
    expect(h.input.proxy.position.toArray()).toEqual([0, 0, 0]);
    h.s = setSpace(setMode(h.s, 'rotate'), 'site');
    h.input.prepareFrame();
    expect(h.gizmo.mode).toBe('rotate');
    expect([...h.gizmo.axes!]).toEqual(['z']);
    expect(h.gizmo.space).toBe('world');
    h.input.prepareFrame();
    expect([...h.gizmo.axes!]).toEqual(['z']);
    // 多角形の移動はいつも world
    h.s = setMode(setSpace(polySession(), 'object'), 'move');
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('world');
    expect(h.gizmo.axes).toBeNull();
    expect(h.layer.update.mock.lastCall![0]!.markers).toHaveLength(4);
    // 再配置は板を渡し、ギズモを外す
    h.s = setRelocation(setMode(h.s, 'relocate'), { pivot: 'top' });
    h.input.prepareFrame();
    expect(h.gizmo.target).toBeNull();
    expect(h.layer.update.mock.lastCall![0]!.plate).toHaveLength(4);
    // 回した矩形の代理の向き
    const rot = harness(setMode(startEditSession({ id: 'v', name: 'V', shape: 'rect', vertices: [[0, 0], [0, 2], [-1, 2], [-1, 0]], bottom: 1, top: 2, enabled: true }), 'rotate'));
    rot.input.prepareFrame();
    expect(rot.input.proxy.position.toArray()).toEqual([-0.5, 1, 1]);
    expect(rot.input.proxy.quaternion.z).toBeCloseTo(Math.SQRT1_2, 9);
    // セッションが無ければ層を空にしてギズモを外す
    h.s = setMode(rectSession(), 'move');
    h.input.prepareFrame();
    h.s = null;
    h.input.prepareFrame();
    expect(h.gizmo.target).toBeNull();
    expect(h.layer.update).toHaveBeenLastCalledWith(null);
  });
  it('b. hover はハンドルとギズモの上で grab', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 0]);
    h.input.hover(c.x, c.y);
    expect(h.input.cursor()).toBe('grab');
    h.input.hover(5, 5);
    expect(h.input.cursor()).toBe('');
    h.s = setMode(h.s!, 'move');
    h.input.prepareFrame();
    const gx = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'x')!;
    h.input.hover(gx.x, gx.y);
    expect(h.input.cursor()).toBe('grab');
    h.input.hover(null, null);
    expect(h.input.cursor()).toBe('');
    expect(h.deps.cursorChanged).toHaveBeenCalled();
  });
});

describe('UT-7234 HideHandleLayer', () => {
  const { camera } = makeCamera();
  const handles = (s: HideSession): HideHandle[] => placeHideHandles(s, () => ({ x: 0, y: 0 }));
  const view = (over: Partial<HideHandleView> = {}): HideHandleView => ({ camera, heightPx: H, handles: [], markers: [], top: null, plate: null, ...over });
  const meshes = (l: HideHandleLayer): Mesh[] => l.group.children.filter((o): o is Mesh => o instanceof Mesh && o.visible);
  it('a. 群と材質', () => {
    const scene = new Scene();
    const layer = new HideHandleLayer(scene);
    expect(layer.group.name).toBe(HIDE_HANDLE_GROUP_NAME);
    expect(layer.group.parent).toBe(scene);
    expect(layer.group.visible).toBe(false);
    for (const m of layer.materials()) {
      expect(m.depthTest).toBe(false);
      expect(m.depthWrite).toBe(false);
      expect(m.transparent).toBe(true);
    }
    const colors = layer.materials().map((m) => m.color.getHex());
    expect(colors).toContain(HIDE_HANDLE_STYLE.color);
    expect(colors).toContain(HIDE_HANDLE_STYLE.selectedColor);
    expect(colors).toContain(HIDE_HANDLE_STYLE.plateColor);
    layer.dispose();
  });
  it('b. ハンドル・印・高さの箱・上面の塗り・板を描き、OVERLAY_RENDER_ORDER 以上で拾う源に入らない', () => {
    const layer = new HideHandleLayer(new Scene());
    const s = { ...polySession(), selected: 1 };
    const plate: Vec3[] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ];
    layer.update(view({ handles: handles(s), markers: [[0, 0, 0]], top: s.shape, plate }));
    // 頂点 3 + 選んだ頂点 2 + 中点 4 + 高さ 1 + 印 1 + 上面 1 + 板 1
    const ms = meshes(layer);
    expect(ms).toHaveLength(13);
    expect(ms.every((m) => m.renderOrder >= OVERLAY_RENDER_ORDER && m.frustumCulled === false)).toBe(true);
    expect(layer.probe()).toEqual({ handles: 9, markers: 1, topFill: true, plate: true });
    expect(layer.group.visible).toBe(true);
    // 頂点の円の大きさは 24 px × 1 px の長さ
    const vertex = ms.find((m) => (m.material as { opacity: number }).opacity === 1 && m.scale.z === m.scale.x && m.position.x === -1 && m.position.y === -1)!;
    const d = new Vector3(-1, -1, 0).distanceTo(new Vector3(0, -6, 6));
    expect(vertex.scale.x).toBeCloseTo(24 * ((2 * d * Math.tan(Math.PI / 6)) / H), 6);
    scene_ray: {
      const scene = new Scene();
      scene.add(layer.group);
      scene.updateMatrixWorld(true);
      expect(new Raycaster(new Vector3(-1, -1, 10), new Vector3(0, 0, -1)).intersectObject(layer.group, true)).toHaveLength(0);
    }
    // 同じ上面・板は作り直さず、矩形の角は 2 枚の四角
    const topMesh = ms.find((m) => m.position.z === s.shape!.top && m.geometry.type === 'ShapeGeometry');
    layer.update(view({ handles: handles(rectSession()), top: s.shape, plate }));
    expect(meshes(layer).find((m) => m.geometry.type === 'ShapeGeometry')).toBe(topMesh);
    expect(meshes(layer).filter((m) => m.geometry.type === 'PlaneGeometry')).toHaveLength(8);
    layer.dispose();
  });
  it('c. null で全部消し、dispose は外す・平行投影のカメラ', () => {
    const scene = new Scene();
    const layer = new HideHandleLayer(scene);
    const ortho = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.1, 100);
    layer.update(view({ camera: ortho, handles: handles(polySession()), top: polySession().shape, plate: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]] }));
    expect(meshes(layer)[0]!.scale.x).toBeCloseTo(24 * (15 / H), 6);
    layer.update(null);
    expect(meshes(layer)).toHaveLength(0);
    expect(layer.group.visible).toBe(false);
    expect(layer.probe()).toEqual({ handles: 0, markers: 0, topFill: false, plate: false });
    // 3 頂点未満の上面・4 隅でない板は描かない
    layer.update(view({ top: { kind: 'polygon', vertices: [[0, 0]], bottom: 0, top: 1 }, plate: [[0, 0, 0]] }));
    expect(meshes(layer)).toHaveLength(0);
    layer.dispose();
    expect(layer.group.parent).toBeNull();
  });
});

describe('UT-7235 再配置の調停の分岐', () => {
  it('a. ギズモに当たる押下は gizmoBegin・gizmoDrag・gizmoEnd を実行する', () => {
    const h = harness(setMode(rectSession(), 'move'));
    h.input.prepareFrame();
    const gx = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'x')!;
    expect(h.input.down(gx.x, gx.y, 0, LEFT)).toBe(true);
    expect(h.input.dragging).toBe(true);
    h.input.move(gx.x + 40, gx.y);
    h.input.up(gx.x + 40, gx.y, 1);
    expect(h.input.dragging).toBe(false);
    expect(h.s!.shape!.vertices[0]![0]).toBeGreaterThan(-1);
  });
  it('b. 再配置のモードの Ctrl + 左クリックとダブルクリックは relocateAt、右ボタンは取らない、選択は捨てる', () => {
    const hit: PickHit = { point: [0, 0, 5], depth: 1, source: 'cloud' };
    const h = harness(setMode(rectSession(), 'relocate'), { hit });
    expect(h.input.down(100, 100, 0, CTRL)).toBe(true);
    h.input.move(101, 100);
    h.input.up(101, 100, 10);
    expect(h.s!.shape!.bottom).toBe(5);
    // ダブルクリック
    h.s = withShape(h.s!, { ...h.s!.shape!, bottom: 0, top: 1 });
    expect(h.input.down(100, 100, 0, LEFT)).toBe(false);
    h.input.click(100, 100, 10, LEFT);
    expect(h.input.down(100, 100, 100, LEFT)).toBe(false);
    h.input.click(100, 100, 110, LEFT);
    expect(h.s!.shape!.bottom).toBe(5);
    // 右ボタンは取らず、メニューも開かない
    expect(h.input.down(100, 100, 1000, RIGHT)).toBe(false);
    h.input.click(100, 100, 1010, RIGHT);
    // 形状編集以外のモードの左クリック(選択)は何もしない
    const m = harness(setMode(rectSession(), 'move'), { hit });
    const before = m.s!.shape;
    m.input.down(5, 5, 0, LEFT);
    m.input.click(5, 5, 10, LEFT);
    expect(m.s!.shape).toBe(before);
    // Ctrl + 左を押して動かして離すと再配置しない
    const n = harness(setMode(rectSession(), 'relocate'), { hit });
    n.input.down(100, 100, 0, CTRL);
    n.input.up(160, 100, 10);
    expect(n.s!.shape!.bottom).toBe(0);
    n.input.down(100, 100, 0, CTRL);
    n.input.cancel();
    n.input.passCancel();
    expect(n.input.key('Escape')).toBe(false);
  });
});

describe('UT-7225 再配置は代理の物に relocationPlan と applyRelocation を当てて形を求める', () => {
  it('a〜d', () => {
    // a. 垂直のみ・基準点 origin: 底面の中心を当たりの Z へ
    const hit: PickHit = { point: [3, 4, 2.5], depth: 1, source: 'cloud' };
    const h = harness(setMode(rectSession(), 'relocate'), { hit });
    h.input.down(100, 100, 0, CTRL);
    h.input.up(100, 100, 1);
    expect([h.s!.shape!.bottom, h.s!.shape!.top]).toEqual([2.5, 3.5]);
    expect(h.s!.shape!.vertices[0]).toEqual([-1, -1]);
    // b. 水平のみ・基準点 pos-x: 右の面の中心を当たりの xy へ
    h.s = setRelocation(setRelocation(h.s!, { limit: 'horizontal' }), { pivot: 'pos-x' });
    h.input.down(100, 100, 10, CTRL);
    h.input.up(100, 100, 11);
    const v = h.s!.shape!.vertices;
    expect(v[1]![0]).toBeCloseTo(3, 6);
    expect((v[1]![1] + v[2]![1]) / 2).toBeCloseTo(4, 6);
    // c. 選択面に合わせる: 点群で面が求まらなければ planeFitFailed、メッシュの法線は使う
    h.s = setRelocation(h.s!, { toggle: 'align' });
    h.input.down(100, 100, 20, CTRL);
    h.input.up(100, 100, 21);
    expect(h.deps.planeFitFailed).toHaveBeenCalledTimes(1);
    const mesh = harness(setRelocation(setRelocation(setRelocation(setMode(rectSession(), 'relocate'), { limit: 'horizontal' }), { pivot: 'pos-x' }), { toggle: 'align' }), { hit: { point: [5, 0, 0], depth: 0.5, source: 'mesh', normal: [0, -1, 0] }, cloudHit: null });
    mesh.input.down(100, 100, 0, CTRL);
    mesh.input.up(100, 100, 1);
    expect(mesh.deps.planeFitFailed).not.toHaveBeenCalled();
    expect(mesh.s!.shape!.kind).toBe('rect');
    // d. 当たりが無ければ動かさない
    const miss = harness(setMode(rectSession(), 'relocate'), { hit: null, cloudHit: null });
    const before = miss.s!.shape;
    miss.input.down(100, 100, 0, CTRL);
    miss.input.up(100, 100, 1);
    expect(miss.s!.shape).toBe(before);
    // 同じ位置へは動かない(計画が空)
    const same = harness(setMode(rectSession(), 'relocate'), { hit: { point: [0, 0, 0], depth: 1, source: 'cloud' } });
    const s0 = same.s!.shape;
    same.input.down(100, 100, 0, CTRL);
    same.input.up(100, 100, 1);
    expect(same.s!.shape).toBe(s0);
  });
});

describe('UT-7226 ギズモのドラッグは移動を 0.001 m・角を 0.1° に丸め、Esc で押した時の形へ戻す', () => {
  it('a. 移動と取り消し', () => {
    const h = harness(setSpace(setMode(rectSession(), 'move'), 'site'));
    h.input.prepareFrame();
    const base = h.s!.shape!;
    const gx = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'x')!;
    h.input.down(gx.x, gx.y, 0, LEFT);
    h.input.move(gx.x + 33, gx.y + 1);
    const dx = h.s!.shape!.vertices[0]![0] - base.vertices[0]![0];
    expect(dx).toBeGreaterThan(0);
    expect(Math.abs(dx * 1000 - Math.round(dx * 1000))).toBeLessThan(1e-6);
    expect(h.s!.shape!.vertices[0]![1]).toBe(base.vertices[0]![1]);
    expect(h.input.key('Escape')).toBe(true);
    expect(h.s!.shape).toEqual(base);
    expect(h.input.dragging).toBe(false);
  });
  it('b. 回転は Z 軸まわりで 0.1° に丸め、矩形のまま', () => {
    const h = harness(setMode(rectSession(), 'rotate'));
    h.input.prepareFrame();
    const rz = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'rz')!;
    expect(h.input.down(rz.x, rz.y, 0, LEFT)).toBe(true);
    h.input.move(rz.x - 30, rz.y + 10);
    h.input.up(rz.x - 30, rz.y + 10, 1);
    const shape = h.s!.shape!;
    expect(shape.kind).toBe('rect');
    const deg = (Math.atan2(shape.vertices[1]![1] - shape.vertices[0]![1], shape.vertices[1]![0] - shape.vertices[0]![0]) * 180) / Math.PI;
    expect(Math.abs(deg)).toBeGreaterThan(0.05);
    expect(Math.abs(deg * 10 - Math.round(deg * 10))).toBeLessThan(1e-6);
    expect([shape.bottom, shape.top]).toEqual([0, 1]);
    // 置く前・ギズモの当たりが無いときの gizmoBegin は何もしない
    const none = harness(setMode(rectSession(), 'move'));
    none.input.prepareFrame();
    expect(none.input.down(1, 1, 0, LEFT)).toBe(false);
    void removeVertex;
  });
});

describe('UT-7235 再配置の調停の分岐(守りの分岐)', () => {
  it('c. 時計切れ・拾えない問い・ドラッグ中にセッションが消える・既定の時計', () => {
    const hit: PickHit = { point: [0, 0, 5], depth: 1, source: 'mesh' };
    const h = harness(setMode(rectSession(), 'relocate'), { hit });
    // Ctrl + 左を押したまま時計が切れると再配置しない
    h.input.down(100, 100, 0, CTRL);
    h.runTimers();
    h.input.up(100, 100, 6000);
    expect(h.s!.shape!.bottom).toBe(0);
    // 問いが作れない(視点が無い)と拾わない
    h.deps.pickQuery = () => null;
    h.input.down(100, 100, 0, CTRL);
    h.input.up(100, 100, 1);
    expect(h.s!.shape!.bottom).toBe(0);
    const p = harness(startCreateSession('N', null));
    p.deps.pickQuery = () => null;
    p.input.click(1, 1, 0, LEFT);
    expect(p.deps.place).not.toHaveBeenCalled();
    // 問いが作れないハンドルのドラッグは動かさない
    const r = harness(rectSession());
    const c = r.px([1, 1, 0]);
    const top = r.px([0, 0, 1]);
    r.deps.pickQuery = () => null;
    r.input.down(c.x, c.y, 0, LEFT);
    r.input.move(c.x + 10, c.y);
    r.input.up(c.x + 10, c.y, 1);
    expect(r.s!.shape).toEqual(rectSession().shape);
    // 高さは視線が取れなければ画面の式で動かす
    r.input.down(top.x, top.y, 0, LEFT);
    r.input.move(top.x, top.y - 10);
    r.input.up(top.x, top.y - 10, 1);
    expect(r.s!.shape!.top).toBeGreaterThan(1);
    expect(r.input.handles.length).toBe(5);
    // ギズモのドラッグの間にセッションが消えても止まる
    const g = harness(setMode(rectSession(), 'move'));
    g.input.prepareFrame();
    const gx = gizmoProbeHandles(g.gizmo, (q) => g.deps.project(q)).find((x) => x.name === 'x')!;
    g.input.down(gx.x, gx.y, 0, LEFT);
    g.s = null;
    g.input.up(gx.x, gx.y, 1);
    expect(g.input.dragging).toBe(false);
    // 法線の無いメッシュの当たりで選択面に合わせる
    const m = harness(setRelocation(setRelocation(setMode(rectSession(), 'relocate'), { limit: 'horizontal' }), { toggle: 'align' }), { hit: { point: [3, 0, 0], depth: 1, source: 'mesh' } });
    m.input.down(100, 100, 0, CTRL);
    m.input.up(100, 100, 1);
    expect(m.s!.shape!.vertices[0]![0]).toBeCloseTo(2, 6);
    // 既定の時計(setTimeout)で組める
    const { schedule: _s, cancelSchedule: _c, ...plain } = h.deps;
    const d = new HideSessionInput(plain);
    expect(d.lookDelayPx()).toBe(0);
  });
});

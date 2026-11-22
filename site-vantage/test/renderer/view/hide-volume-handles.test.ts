// hide-volume-handles.ts(詳細設計 §62.17〜§62.19。単体試験仕様 test-unit/hide-volume-2.yml の UT-7225・UT-7226 と hide-volume-3.yml の UT-7228〜UT-7235)。
// WebGL の無い three のカメラ・実物の TransformGizmo・セッションの純関数で持ち手を組み、拾う口だけを偽にする(偽は Pickable の形のまま)。
// 単体試験仕様 hide-volume-5.yml の UT-7450〜UT-7456、hide-volume-7.yml の UT-8644〜UT-8646(立体の向き。詳細設計 §62.25.5・§62.25.6)もここに置く。relocationPlan・pickNearest・fitPlaneAt は実物を包んだ spy にする。 形状編集の隅・頂点・中点の上面のハンドルと取っ手(UT-8682〜UT-8686。詳細設計 §62.18・§62.19)もここに置く。
import { LineSegments, Mesh, type MeshBasicMaterial, OrthographicCamera, Quaternion, Raycaster, Scene, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../src/renderer/view/model3d/relocation.ts', async (orig) => {
  const a = await orig<typeof import('../../../src/renderer/view/model3d/relocation.ts')>();
  return { ...a, relocationPlan: vi.fn(a.relocationPlan) };
});
vi.mock('../../../src/renderer/view/pick.ts', async (orig) => {
  const a = await orig<typeof import('../../../src/renderer/view/pick.ts')>();
  return { ...a, pickNearest: vi.fn(a.pickNearest) };
});
vi.mock('../../../src/renderer/view/model3d/plane-fit.ts', async (orig) => {
  const a = await orig<typeof import('../../../src/renderer/view/model3d/plane-fit.ts')>();
  return { ...a, fitPlaneAt: vi.fn(a.fitPlaneAt) };
});
import { relocationPlan } from '../../../src/renderer/view/model3d/relocation.ts';
import { pickNearest } from '../../../src/renderer/view/pick.ts';
import { fitPlaneAt } from '../../../src/renderer/view/model3d/plane-fit.ts';
import { hideRectFrame, hideRectVertices } from '../../../src/shared/hide-volume.ts';
import { hideLocalToSite, hideOrientationMatrix, type HideMat3 } from '../../../src/shared/hide-volume-pose.ts';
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
  hideMatrixOfQuaternion,
  pickHideHandle,
  placeHideHandles,
  type HideHandle,
  type HideHandleView,
  type HideSessionInputDeps,
} from '../../../src/renderer/view/hide-volume-handles.ts';
import { type HideSession, type HideSessionShape, hideBoxCenter, hideModelOrigin, hidePivotPlate, hideRelocationAxes, metersPerPx, rotateHideAbout, insertVertex, rejectWith, setMode, setRelocation, setSpace, startCreateSession, startEditSession, toPolygon, withShape, selectVertex } from '../../../src/renderer/view/hide-volume-session.ts';
import { TransformGizmo, gizmoProbeHandles } from '../../../src/renderer/view/model3d/gizmo.ts';
import { OVERLAY_RENDER_ORDER, relocationAxisLength } from '../../../src/renderer/view/model3d/model3d-layer.ts';
import { PICK_RADIUS_PX, type PickHit, type PickQuery, type Pickable } from '../../../src/renderer/view/pick.ts';
import { createViewCamera } from '../../../src/renderer/view/view-engine.ts';

const W = 400;
const H = 300;
const LEFT: ClaimPress = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 };
const RIGHT: ClaimPress = { ...LEFT, button: 2 };
const CTRL: ClaimPress = { ...LEFT, ctrl: true };

/** 姿勢 0(単体試験仕様の各パーツの先頭の注記: 姿勢を書かない形は基準の点 (0, 0, 0)・向き 0)。 */
const P0 = { origin: [0, 0, 0] as Vec3, orientationDeg: [0, 0, 0] as Vec3 };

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
  /** 拾う地の源(点群の表示は点群、パノラマの表示は奥行きの画像の面。呼ぶたびに読む)。 */
  let ground: Pickable = cloudPickable;
  const gizmo = new TransformGizmo();
  const layer = { update: vi.fn<HideHandleLayer['update']>() };
  /** 差し替えの時計とタイマー(取っ手の猶予)。 */
  const clock = { t: 0 };
  let seq = 0;
  const timers = new Map<number, { readonly at: number; readonly fn: () => void }>();
  const deps: HideSessionInputDeps = {
    now: () => clock.t,
    schedule: (fn, ms) => {
      seq += 1;
      timers.set(seq, { at: clock.t + ms, fn });
      return seq;
    },
    unschedule: (id) => void timers.delete(id as number),
    session: () => s,
    setShape: vi.fn((shape, notice) => {
      if (s !== null && s.shape !== null) s = withShape(s, shape, notice);
    }),
    reject: vi.fn((notice) => {
      if (s !== null) s = rejectWith(s, notice);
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
    groundPickable: () => ground,
    drawnNodes: () => [],
    gizmo,
    layer,
    otherGizmoHit: vi.fn(() => false),
    planeFitFailed: vi.fn(),
    requestRender: vi.fn(),
  };
  const input = new HideSessionInput(deps);
  /** 移動を控えて描く前に当てる(持ち手は移動を prepareFrame で当てる)。 */
  const drag = (x: number, y: number): void => {
    input.move(x, y);
    input.prepareFrame();
  };
  /** 時計を ms 進め、期限の来たタイマーを呼ぶ。 */
  const advance = (ms: number): void => {
    clock.t += ms;
    for (const [id, tm] of [...timers]) {
      if (tm.at <= clock.t) {
        timers.delete(id);
        tm.fn();
      }
    }
  };
  /** 隅・頂点に載せて取っ手を出し、描いた取っ手(試験の口)を返す。 */
  const showGrip = (face: 'bottom' | 'top', index: number) => {
    const shape = s!.shape!;
    const v = shape.vertices[index]!;
    const c = deps.project(hideLocalToSite(shape, [v[0], v[1], face === 'top' ? shape.top : shape.bottom]))!;
    input.hover(c.x, c.y);
    input.prepareFrame();
    return input.grip!;
  };
  return {
    input,
    deps,
    gizmo,
    layer,
    camera,
    clock,
    timers,
    advance,
    showGrip,
    get s(): HideSession | null {
      return s;
    },
    set s(v: HideSession | null) {
      s = v;
    },
    cloudPickable,
    get ground(): Pickable {
      return ground;
    },
    set ground(v: Pickable) {
      ground = v;
    },
    px: (p: Vec3) => deps.project(p)!,
    drag,
  };
}

const hideProxyPoseX = (shape: HideSessionShape): number => (shape.vertices[0]![0] + shape.vertices[2]![0]) / 2;
const handleOf = (hs: readonly HideHandle[], kind: HideHandle['kind'], index = 0): HideHandle => hs.find((h) => h.kind === kind && h.index === index)!;

describe('UT-7228 placeHideHandles・hideMarkerPoints', () => {
  const project = (p: Vec3) => ({ x: p[0] * 10, y: p[1] * 10 });
  it('a. 矩形は底面と上面の隅 8 つ、多角形は底面と上面の頂点と中点(高さのハンドルは無い)', () => {
    const r = placeHideHandles(rectSession(), project, (p) => p[2]);
    expect(r.map((h) => `${h.face}:${h.kind}${h.index}`)).toEqual(['bottom:corner0', 'bottom:corner1', 'bottom:corner2', 'bottom:corner3', 'top:corner0', 'top:corner1', 'top:corner2', 'top:corner3']);
    expect(r[4]!.p).toEqual([-1, -1, 1]);
    expect(r[4]!.depth).toBe(1);
    expect(r[0]!.depth).toBe(0);
    const p = placeHideHandles({ ...polySession(), selected: 2 }, project);
    expect(p.map((h) => h.kind)).toEqual([...Array<string>(8).fill('vertex'), ...Array<string>(8).fill('mid')]);
    expect(p.filter((h) => h.selected).map((h) => `${h.face}${h.index}`)).toEqual(['bottom2', 'top2']);
    expect(handleOf(p, 'mid', 3).p).toEqual([-1, 0, 0]);
    expect(p.filter((h) => h.kind === 'mid' && h.face === 'top' && h.index === 3)[0]!.p).toEqual([-1, 0, 1]);
    expect(placeHideHandles(rectSession(), project)[0]!.depth).toBe(0);
  });
  it('b. 形状編集で置いた後だけ・写せないものは除く', () => {
    expect(placeHideHandles(null, project)).toEqual([]);
    expect(placeHideHandles(startCreateSession('N', null), project)).toEqual([]);
    expect(placeHideHandles(setMode(rectSession(), 'move'), project)).toEqual([]);
    expect(placeHideHandles(rectSession(), (p) => (p[2] > 0 ? null : project(p))).map((h) => `${h.face}:${h.kind}`)).toEqual(Array<string>(4).fill('bottom:corner'));
  });
});

describe('UT-7229 pickHideHandle の順', () => {
  const h = (kind: HideHandle['kind'], index: number, x: number, y: number, face: HideHandle['face'] = 'bottom', depth = 1): HideHandle => ({ kind, face, index, x, y, p: [0, 0, 0], depth, selected: false });
  const hs = [h('mid', 0, 100, 100), h('vertex', 0, 110, 100), h('vertex', 1, 130, 100), h('mid', 1, 100, 120)];
  const at = (x: number, y: number, list = hs): string | null => {
    const r = pickHideHandle(list, x, y);
    return r === null ? null : `${r.face}:${r.kind}${r.index}`;
  };
  it('a〜h. 隅・頂点(12 px)→ 中点(12 px)、同じ距離は手前', () => {
    expect(at(105, 100)).toBe('bottom:vertex0');
    expect(at(99, 100)).toBe('bottom:vertex0');
    expect(at(97.9, 100)).toBe('bottom:mid0');
    expect(at(100, 108)).toBe('bottom:mid0');
    expect(at(100, 120)).toBe('bottom:mid1');
    expect(at(124, 100)).toBe('bottom:vertex1');
    expect(at(100, 132.1)).toBeNull();
    expect(pickHideHandle([], 0, 0)).toBeNull();
    // 重なった底面と上面は奥行きの小さい(カメラに近い)方。0.01 px 未満の差も同じ距離とみなす
    const pair = [h('corner', 0, 50, 50, 'bottom', 5), h('corner', 0, 50.005, 50, 'top', 4)];
    expect(at(50, 50, pair)).toBe('top:corner0');
    expect(at(50, 50, [h('corner', 0, 50, 50, 'bottom', 4), h('corner', 0, 50, 50, 'top', 4)])).toBe('bottom:corner0');
  });
});
describe('UT-7230 HideSessionInput の down と click', () => {
  it('a. セッションが無い・置く前・左でない・3D モデルのギズモの上は次へ渡す。修飾キーは見ない', () => {
    const h = harness(null);
    expect(h.input.down(0, 0, 0, LEFT)).toBe(false);
    h.s = startCreateSession('N', null);
    expect(h.input.down(0, 0, 0, LEFT)).toBe(false);
    h.s = rectSession();
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, RIGHT)).toBe(false);
    // 修飾キーを見ない(Shift・Alt・Ctrl でも形状編集のハンドルを取る)
    for (const press of [{ ...LEFT, shift: true }, { ...LEFT, alt: true }, CTRL]) {
      expect(h.input.down(c.x, c.y, 0, press)).toBe(true);
      h.input.up(c.x, c.y, 1);
    }
    // ハンドルの外は取らない
    expect(h.input.down(5, 5, 0, LEFT)).toBe(false);
    // 選んでいる 3D モデルのギズモに当たれば渡す
    vi.mocked(h.deps.otherGizmoHit).mockReturnValue(true);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(false);
    expect(h.input.active()).toBe(true);
    expect(h.input.placing()).toBe(false);
  });
  it('b. 形状編集でハンドルに当たればドラッグを始めて取る。カーソルは変えない', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    expect(h.input.dragging).toBe(true);
    expect(h.input.dragKind).toBe('corner');
    expect(h.input.cursor()).toBe('');
    h.input.up(c.x, c.y, 1);
    expect(h.input.dragging).toBe(false);
    expect(h.input.dragKind).toBeNull();
  });
  it('c. click は置く前の左だけ点群の当たりで place する', () => {
    const hit: PickHit = { point: [3, 4, 5], depth: 1, source: 'cloud' };
    const h = harness(startCreateSession('N', null), { hit, cloudHit: hit });
    expect(h.input.placing()).toBe(true);
    h.input.click(10, 10, 0, RIGHT);
    expect(h.deps.place).not.toHaveBeenCalled();
    h.input.click(10, 10, 0, LEFT);
    expect(h.deps.place).toHaveBeenCalledWith([3, 4, 5], null);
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
    h.drag(t.x, t.y);
    h.drag(c.x + 50, c.y);
    h.drag(t.x, t.y);
    const v = h.s!.shape!.vertices;
    expect(v[0]).toEqual([-1, -1]);
    expect(v[2]![0]).toBeCloseTo(2, 3);
    expect(v[2]![1]).toBeCloseTo(1.5, 3);
    h.input.up(t.x, t.y, 1);
    expect(h.s!.shape!.kind).toBe('rect');
  });
  it('b. 中点は最初の移動で頂点を足し(しきい値なし)、動かさずに離せば何もしない', () => {
    // 辺 2 の中点(このカメラでは辺 1 の中点が上面の頂点 1 と重なって写り、頂点が先に取る)
    const h = harness(polySession());
    const m = h.px([0, 1, 0]);
    h.input.down(m.x, m.y, 0, LEFT);
    h.input.up(m.x, m.y, 1);
    expect(h.s!.shape!.vertices).toHaveLength(4);
    h.input.down(m.x, m.y, 0, LEFT);
    h.drag(m.x + 1, m.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    expect(h.s!.selected).toBe(3);
    expect(h.input.dragKind).toBe('mid');
    const t2 = h.px([0.2, 1.5, 0]);
    h.drag(t2.x, t2.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    expect(h.s!.shape!.vertices[3]![1]).toBeCloseTo(1.5, 3);
    h.input.up(t2.x, t2.y, 1);
    expect(h.s!.notice).toBeNull();
  });
  it('c. 移動のたびに自己交差を拒み、最後に受け付けた形で止めて知らせる(離しても戻さない)', () => {
    const h = harness(polySession());
    const v0 = h.px([-1, -1, 0]);
    h.input.down(v0.x, v0.y, 0, LEFT);
    expect(h.s!.selected).toBe(0);
    const ok = h.px([-1.5, -1.5, 0]);
    h.drag(ok.x, ok.y);
    const accepted = h.s!.shape!;
    expect(accepted.vertices[0]![0]).toBeCloseTo(-1.5, 3);
    const bad = h.px([2, 0, 0]);
    h.drag(bad.x, bad.y);
    expect(h.s!.shape).toBe(accepted);
    expect(h.s!.notice).toBe('intersect');
    expect(h.input.dragging).toBe(true);
    // 受け付けられる位置へ戻ると追い、知らせは消える
    h.drag(ok.x, ok.y + 1);
    expect(h.s!.notice).toBeNull();
    h.input.up(ok.x, ok.y + 1, 1);
    expect(h.s!.shape!.vertices[0]![0]).toBeCloseTo(-1.5, 1);
    // 中点の最初の移動で交差するなら頂点を足さずに知らせてドラッグを終える
    const g = harness(polySession());
    const m = g.px([0, -1, 0]);
    g.input.down(m.x, m.y, 0, LEFT);
    const far = g.px([0, 2, 0]);
    g.drag(far.x, far.y);
    expect(g.s!.shape!.vertices).toHaveLength(4);
    expect(g.s!.notice).toBe('intersect');
    expect(g.input.dragging).toBe(false);
  });
  it('d. 中点の頂点の上限で知らせを出して終える', () => {
    // 中心 (0, 10)・半径 10 の 64 角形(頂点 48 が原点。手前の辺は画面で頂点どうしが 14 px より離れる)
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, 10 + Math.sin((i / 64) * 2 * Math.PI) * 10] as const);
    const h = harness({ ...polySession(), shape: { kind: 'polygon', ...P0, vertices: ring, bottom: 0, top: 1 } });
    const hs = placeHideHandles(h.s, (p) => h.deps.project(p));
    const mid = handleOf(hs, 'mid', 48);
    expect(pickHideHandle(hs, mid.x, mid.y)).toBe(mid);
    h.input.down(mid.x, mid.y, 0, LEFT);
    h.drag(mid.x + 20, mid.y + 20);
    expect(h.s!.notice).toBe('vertexLimit');
    expect(h.input.dragging).toBe(false);
  });
  it('e. 上面の隅の垂直変形の取っ手は押した時に隅の局所 Z の線の式に決め、上面だけを動かし、ドラッグの間変えない', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('vertical');
    expect(h.input.topFill).toBe(true);
    const a = h.px([-1, -1, 1]);
    const b = h.px([-1, -1, 1.5]);
    h.drag(g.vertical.x + b.x - a.x, g.vertical.y + b.y - a.y);
    expect(h.layer.update.mock.lastCall![0]!.grip).toMatchObject({ hovered: 'vertical' });
    expect(h.s!.shape!.top).toBeCloseTo(1.5, 1);
    expect(h.s!.shape!.bottom).toBe(0);
    h.input.move(g.vertical.x, g.vertical.y - 2000);
    h.input.up(g.vertical.x, g.vertical.y - 2000, 1);
    expect(h.input.topFill).toBe(false);
    expect(h.s!.shape!.top).toBeGreaterThan(1);
  });
  it('f. 真上から見ると画面の式(上下の移動量 × 隅までの 1 px の長さ)', () => {
    // 取っ手の px を通る視線も局所 Z と 15° 未満になるよう、高い所から見下ろす
    const cloud: CloudCamera = { position: [0, 0, 50], yaw: 90, pitch: -89.9, fov: 60 };
    const h = harness(rectSession(), { cloud });
    const g = h.showGrip('top', 0);
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    h.drag(g.vertical.x, g.vertical.y - 30);
    const k = metersPerPx({ fov: 60 }, H, new Vector3(0, 0, 50).distanceTo(new Vector3(-1, -1, 1)));
    expect(h.s!.shape!.top).toBeCloseTo(1 + Math.round(30 * k * 1000) / 1000, 3);
    // 平行投影のカメラでも式を決められる
    const o = harness(rectSession());
    const ortho = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.1, 100);
    ortho.position.set(0, 0, 20);
    ortho.updateMatrixWorld(true);
    const og = o.showGrip('top', 0);
    o.deps.camera = () => ortho;
    o.deps.pickQuery = (x, y) => ({ ...h.deps.pickQuery(x, y)!, ray: { origin: [0, 0, 20], direction: [0, 0, -1] } });
    expect(o.input.down(og.vertical.x, og.vertical.y, 0, LEFT)).toBe(true);
    o.input.move(og.vertical.x, og.vertical.y - 20);
    o.input.up(og.vertical.x, og.vertical.y - 20, 1);
    expect(o.s!.shape!.top).toBeCloseTo(1 + (15 / H) * 20, 3);
    // 1 px の長さが求まらない(画面の高さ 0)なら垂直変形の取っ手を掴まない
    const z = harness(rectSession(), { cloud });
    const zg = z.showGrip('top', 0);
    z.deps.size = () => ({ width: W, height: 0 });
    expect(z.input.down(zg.vertical.x, zg.vertical.y, 0, LEFT)).toBe(false);
  });
});

describe('UT-7232 key・cancel・passCancel', () => {
  it('a〜d', () => {
    const h = harness(polySession());
    const base = h.s!.shape!;
    const v = h.px([1, 1, 0]);
    h.input.down(v.x, v.y, 0, LEFT);
    const t = h.px([1.5, 1.5, 0]);
    h.drag(t.x, t.y);
    expect(h.s!.shape).not.toEqual(base);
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
    h.drag(far.x, far.y);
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
  const r30: HideSessionShape = { kind: 'rect', origin: [5, 5, 1], orientationDeg: [0, 0, 30], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
  const zDeg = (q: { z: number; w: number }): number => (2 * Math.atan2(q.z, q.w) * 180) / Math.PI;
  it('a・b. 移動はモデル原点・回転は箱の中心に代理を置き、向きは R、axes はどちらも null', () => {
    const h = harness(setMode({ ...rectSession(), shape: r30 }, 'move'));
    h.input.prepareFrame();
    expect(h.gizmo.target).toBe(h.input.proxy);
    expect(h.gizmo.mode).toBe('translate');
    expect(h.gizmo.axes).toBeNull();
    expect(h.gizmo.space).toBe('local');
    const round = (v: number[]): number[] => v.map((x) => Math.round(x * 1e9) / 1e9);
    expect(round(h.input.proxy.position.toArray())).toEqual([5, 5, 1]);
    expect(zDeg(h.input.proxy.quaternion)).toBeCloseTo(30, 9);
    expect(h.input.proxyPose()!.orientationDeg).toEqual([0, 0, 30]);
    h.s = setMode(h.s!, 'rotate');
    h.input.prepareFrame();
    expect(h.gizmo.mode).toBe('rotate');
    expect(h.gizmo.axes).toBeNull();
    expect(round(h.input.proxy.position.toArray())).toEqual([5, 5, 2]);
    expect(zDeg(h.input.proxy.quaternion)).toBeCloseTo(30, 9);
    // サイト座標は world
    h.s = setSpace(h.s, 'site');
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('world');
    // 前に軸を絞ったギズモも、セッションは null に戻す
    h.gizmo.axes = new Set(['z']);
    h.input.prepareFrame();
    expect(h.gizmo.axes).toBeNull();
  });
  it('c・d. 形状編集・再配置・属性編集・置く前はギズモを外し、層へハンドルと再配置の軸を渡す', () => {
    const h = harness(setMode({ ...rectSession(), shape: r30 }, 'move'));
    h.input.prepareFrame();
    for (const mode of ['shape', 'relocate', 'attributes'] as const) {
      h.s = setMode(h.s!, mode);
      h.input.prepareFrame();
      expect(h.gizmo.target).toBeNull();
    }
    h.s = setMode(h.s!, 'shape');
    h.input.prepareFrame();
    const v = h.layer.update.mock.lastCall![0]!;
    expect(v.handles).toHaveLength(placeHideHandles(h.s, (q) => h.deps.project(q)).length);
    expect(v.axes).toBeNull();
    expect(v.grip).toBeNull();
    expect(v.plate).toBeNull();
    h.s = setMode(h.s, 'relocate');
    h.input.prepareFrame();
    expect(h.layer.update.mock.lastCall![0]!.axes).toEqual(hideRelocationAxes(h.s));
    h.s = setRelocation(h.s, { pivot: 'top' });
    h.input.prepareFrame();
    expect(h.layer.update.mock.lastCall![0]!.plate).toHaveLength(4);
    // 多角形の移動の頂点の印
    h.s = setMode(setSpace(polySession(), 'object'), 'move');
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('local');
    expect(h.layer.update.mock.lastCall![0]!.markers).toHaveLength(4);
    // 置く前・セッションが無ければ層を空にしてギズモを外す
    h.s = startCreateSession('N', null);
    h.input.prepareFrame();
    expect(h.gizmo.target).toBeNull();
    h.s = setMode(rectSession(), 'move');
    h.input.prepareFrame();
    h.s = null;
    h.input.prepareFrame();
    expect(h.gizmo.target).toBeNull();
    expect(h.layer.update).toHaveBeenLastCalledWith(null);
  });
  it('e. hover はセッションのギズモのハイライトだけを替え、カーソルは変えない', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 0]);
    h.input.hover(c.x, c.y);
    expect(h.input.cursor()).toBe('');
    h.input.down(c.x, c.y, 0, LEFT);
    expect(h.input.cursor()).toBe('');
    h.input.up(c.x, c.y, 1);
    h.input.hover(5, 5);
    expect(h.input.cursor()).toBe('');
    h.s = setMode(h.s!, 'move');
    h.input.prepareFrame();
    const gx = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'x')!;
    h.input.hover(gx.x, gx.y);
    expect(h.gizmo.hoveredAxis).toBe('x');
    expect(h.input.cursor()).toBe('');
    h.input.hover(null, null);
    expect(h.gizmo.hoveredAxis).toBeNull();
    expect(h.deps.requestRender).toHaveBeenCalled();
    h.s = setMode(h.s, 'relocate');
    h.input.prepareFrame();
    expect(h.layer.update.mock.lastCall![0]!.axes).toMatchObject({ origin: [0, 0, 0], orientationDeg: [0, 0, 0], size: [2, 2, 1] });
    expect(h.input.proxyPose()).toBeNull();
  });
});

describe('UT-7234 HideHandleLayer', () => {
  const { camera } = makeCamera();
  const handles = (s: HideSession): HideHandle[] => placeHideHandles(s, () => ({ x: 0, y: 0 }));
  const view = (over: Partial<HideHandleView> = {}): HideHandleView => ({ camera, heightPx: H, handles: [], markers: [], grip: null, plate: null, axes: null, ...over });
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
    expect(colors).toContain(HIDE_HANDLE_STYLE.edgeColor);
    layer.dispose();
  });
  it('b. ハンドル・印・板を描き、OVERLAY_RENDER_ORDER 以上で拾う源に入らない', () => {
    const layer = new HideHandleLayer(new Scene());
    const s = { ...polySession(), selected: 1 };
    const plate: Vec3[] = [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ];
    layer.update(view({ handles: handles(s), markers: [[0, 0, 0]], plate }));
    // 頂点 6 + 選んだ頂点 2 面 × 2 + 中点 8 + 印 1 + 板 1
    const ms = meshes(layer);
    expect(ms).toHaveLength(20);
    expect(ms.every((m) => m.renderOrder >= OVERLAY_RENDER_ORDER && m.frustumCulled === false)).toBe(true);
    expect(layer.probe()).toEqual({ handles: 16, markers: 1, grips: 0, plate: true, axes: false });
    expect(layer.group.visible).toBe(true);
    expect(layer.group.children.some((o) => o instanceof LineSegments && o.visible)).toBe(false);
    // 頂点の円の大きさは 16 px × 1 px の長さ
    const vertex = ms.find((m) => (m.material as { opacity: number }).opacity === 1 && m.scale.z === m.scale.x && m.position.x === -1 && m.position.y === -1 && m.position.z === 0)!;
    const d = new Vector3(-1, -1, 0).distanceTo(new Vector3(0, -6, 6));
    expect(vertex.scale.x).toBeCloseTo(16 * ((2 * d * Math.tan(Math.PI / 6)) / H), 6);
    scene_ray: {
      const scene = new Scene();
      scene.add(layer.group);
      scene.updateMatrixWorld(true);
      expect(new Raycaster(new Vector3(-1, -1, 10), new Vector3(0, 0, -1)).intersectObject(layer.group, true)).toHaveLength(0);
    }
    // 矩形の隅は底面と上面の水色の丸 8 つ
    layer.update(view({ handles: handles(rectSession()), plate }));
    const discs = meshes(layer).filter((m) => m.geometry.type === 'CircleGeometry');
    expect(discs).toHaveLength(8);
    expect(discs.every((m) => (m.material as MeshBasicMaterial).color.getHex() === HIDE_HANDLE_STYLE.color)).toBe(true);
    // 再配置の XYZ 軸
    layer.update(view({ axes: { origin: [1, 2, 3], orientationDeg: [0, 0, 90], size: [2, 2, 1] } }));
    expect(layer.axes.visible).toBe(true);
    expect(layer.axes.position.toArray()).toEqual([1, 2, 3]);
    expect(layer.axes.quaternion.z).toBeCloseTo(Math.SQRT1_2, 9);
    expect(layer.probe().axes).toBe(true);
    layer.dispose();
  });
  it('c. null で全部消し、dispose は外す・平行投影のカメラ', () => {
    const scene = new Scene();
    const layer = new HideHandleLayer(scene);
    const ortho = new OrthographicCamera(-10, 10, 7.5, -7.5, 0.1, 100);
    layer.update(view({ camera: ortho, handles: handles(polySession()), plate: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], axes: { origin: [0, 0, 0], orientationDeg: [0, 0, 0], size: [1, 1, 1] } }));
    expect(meshes(layer)[0]!.scale.x).toBeCloseTo(16 * (15 / H), 6);
    layer.update(null);
    expect(meshes(layer)).toHaveLength(0);
    expect(layer.axes.visible).toBe(false);
    expect(layer.group.visible).toBe(false);
    expect(layer.probe()).toEqual({ handles: 0, markers: 0, grips: 0, plate: false, axes: false });
    // 4 隅でない板は描かない
    layer.update(view({ plate: [[0, 0, 0]] }));
    expect(meshes(layer)).toHaveLength(0);
    layer.dispose();
    expect(layer.group.parent).toBeNull();
  });
});
describe('UT-7450 down の順', () => {
  it('a〜e. セッションのギズモ → 3D モデルのギズモ → 再配置の Ctrl → 形状編集のハンドル', () => {
    // a
    const a = harness(setMode(rectSession(), 'move'));
    a.input.prepareFrame();
    vi.mocked(a.deps.otherGizmoHit).mockReturnValue(true);
    const gx = gizmoProbeHandles(a.gizmo, (p) => a.deps.project(p)).find((g) => g.name === 'x')!;
    expect(a.input.down(gx.x, gx.y, 0, LEFT)).toBe(true);
    expect(a.input.dragKind).toBe('gizmo');
    // b
    const b = harness(setMode(rectSession(), 'move'), { hit: { point: [1, 1, 1], depth: 1, source: 'cloud' } });
    b.input.prepareFrame();
    vi.mocked(b.deps.otherGizmoHit).mockReturnValue(true);
    expect(b.input.down(5, 5, 0, LEFT)).toBe(false);
    expect(b.deps.setShape).not.toHaveBeenCalled();
    // c
    const c = harness(setMode(rectSession(), 'relocate'), { hit: { point: [1, 1, 1], depth: 1, source: 'cloud' } });
    vi.mocked(c.deps.otherGizmoHit).mockReturnValue(true);
    expect(c.input.down(100, 100, 0, CTRL)).toBe(false);
    expect(c.deps.setShape).not.toHaveBeenCalled();
    // d・e
    const d = harness(rectSession());
    const corner = d.px([1, 1, 0]);
    vi.mocked(d.deps.otherGizmoHit).mockReturnValue(true);
    expect(d.input.down(corner.x, corner.y, 0, LEFT)).toBe(false);
    expect(d.input.dragging).toBe(false);
    vi.mocked(d.deps.otherGizmoHit).mockReturnValue(false);
    expect(d.input.down(corner.x, corner.y, 0, LEFT)).toBe(true);
    expect(d.input.dragKind).toBe('corner');
  });
});

describe('UT-7451 垂直変形の取っ手の換算とカメラの後ろ', () => {
  it('a〜c', () => {
    const cloud: CloudCamera = { position: [0, 0, 50], yaw: 90, pitch: -89.9, fov: 60 };
    const a = harness(rectSession(), { cloud });
    const g = a.showGrip('top', 0);
    a.deps.size = () => ({ width: W, height: 0 });
    expect(a.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(false);
    expect(a.input.dragging).toBe(false);
    const b = harness(rectSession(), { cloud });
    const bg = b.showGrip('top', 0);
    b.deps.size = () => ({ width: W, height: 600 });
    expect(b.input.down(bg.vertical.x, bg.vertical.y, 0, LEFT)).toBe(true);
    expect(b.input.dragging).toBe(true);
    // c. 底面の角 2 だけカメラの後ろ(写した深度 1.5 → project が null)
    const c = harness(rectSession());
    const c2 = c.px([1, 1, 0]);
    const real = c.deps.project;
    c.deps.project = (p) => (p[0] === 1 && p[1] === 1 && p[2] === 0 ? null : real(p));
    expect(placeHideHandles(c.s, (p) => c.deps.project(p)).some((h) => h.kind === 'corner' && h.face === 'bottom' && h.index === 2)).toBe(false);
    expect(c.input.down(c2.x, c2.y, 0, LEFT)).toBe(false);
  });
});

describe('UT-7452 頂点のドラッグは移動ごとに判定して拒み、離した時は何もしない', () => {
  it('a〜e', () => {
    const h = harness({ ...polySession(), shape: { kind: 'polygon', ...P0, vertices: [[0, 0], [4, 0], [4, 4], [0, 4]], bottom: 0, top: 1 } });
    const v1 = h.px([4, 0, 0]);
    h.input.down(v1.x, v1.y, 0, LEFT);
    const setShape = vi.mocked(h.deps.setShape);
    const reject = vi.mocked(h.deps.reject);
    const to = (x: number, y: number) => h.px([x, y, 0]);
    // a
    let t = to(5, 0);
    h.drag(t.x, t.y);
    expect(setShape).toHaveBeenCalledTimes(1);
    expect(setShape.mock.lastCall![0].vertices[1]![0]).toBeCloseTo(5, 3);
    expect(setShape.mock.lastCall![1]).toBeNull();
    // b
    t = to(-1, 2);
    h.drag(t.x, t.y);
    expect(setShape).toHaveBeenCalledTimes(1);
    expect(reject).toHaveBeenCalledTimes(1);
    expect(reject).toHaveBeenLastCalledWith('intersect');
    expect(h.input.dragging).toBe(true);
    // c
    t = to(5, 1);
    h.drag(t.x, t.y);
    expect(setShape).toHaveBeenCalledTimes(2);
    expect(setShape.mock.lastCall![0].vertices[1]![1]).toBeCloseTo(1, 3);
    // d
    h.input.up(t.x, t.y, 1);
    expect(setShape).toHaveBeenCalledTimes(2);
    expect(reject).toHaveBeenCalledTimes(1);
    expect(h.input.dragging).toBe(false);
    // e. 1 フレームの間の移動は最後の 1 回だけ当てる
    h.input.down(t.x, t.y, 2, LEFT);
    setShape.mockClear();
    for (const [x, y] of [[4.5, 0.5], [4.6, 0.5], [4.7, 0.5]] as const) {
      const q = to(x, y);
      h.input.move(q.x, q.y);
    }
    h.input.prepareFrame();
    expect(setShape).toHaveBeenCalledTimes(1);
    expect(setShape.mock.lastCall![0].vertices[1]![0]).toBeCloseTo(4.7, 3);
  });
});

describe('UT-7453 中点のドラッグ', () => {
  const quad = (): HideSession => ({ ...polySession(), shape: { kind: 'polygon', ...P0, vertices: [[0, 0], [4, 0], [4, 4], [0, 4]], bottom: 0, top: 1 } });
  it('a. 最初の移動で頂点を足して選ぶ(しきい値なし)', () => {
    const h = harness(quad());
    const m = h.px([2, 0, 0]);
    h.input.down(m.x, m.y, 0, LEFT);
    h.drag(m.x + 0.5, m.y);
    const first = vi.mocked(h.deps.setShape).mock.calls[0]![0];
    const expected = insertVertex(quad().shape!, 0, first.vertices[1]!);
    if (typeof expected === 'string') throw new Error(expected);
    expect(first.vertices).toEqual(expected.shape.vertices);
    expect(h.deps.selectVertex).toHaveBeenLastCalledWith(1);
  });
  it('b・c. 拒めば reject してドラッグを終える', () => {
    const ring = Array.from({ length: 64 }, (_, i) => [Math.cos((i / 64) * 2 * Math.PI) * 10, 10 + Math.sin((i / 64) * 2 * Math.PI) * 10] as const);
    const b = harness({ ...polySession(), shape: { kind: 'polygon', ...P0, vertices: ring, bottom: 0, top: 1 } });
    const mid = handleOf(placeHideHandles(b.s, (p) => b.deps.project(p)), 'mid', 48);
    b.input.down(mid.x, mid.y, 0, LEFT);
    b.drag(mid.x + 20, mid.y + 20);
    expect(b.deps.reject).toHaveBeenCalledWith('vertexLimit');
    expect(b.deps.setShape).not.toHaveBeenCalled();
    expect(b.input.dragging).toBe(false);
    const c = harness(quad());
    const m = c.px([2, 0, 0]);
    c.input.down(m.x, m.y, 0, LEFT);
    const far = c.px([2, 8, 0]);
    c.drag(far.x, far.y);
    expect(c.deps.reject).toHaveBeenCalledWith('intersect');
    expect(c.input.dragging).toBe(false);
    c.input.move(far.x + 3, far.y);
    c.input.up(far.x + 3, far.y, 1);
    c.input.prepareFrame();
    expect(c.deps.setShape).not.toHaveBeenCalled();
  });
  it('d・e. Esc と cancel は先に選択を外してから押した時の形へ戻す', () => {
    for (const how of ['escape', 'cancel'] as const) {
      const h = harness(quad());
      const m = h.px([2, 0, 0]);
      h.input.down(m.x, m.y, 0, LEFT);
      h.drag(m.x + 0.5, m.y);
      const sel = vi.mocked(h.deps.selectVertex);
      const set = vi.mocked(h.deps.setShape);
      sel.mockClear();
      set.mockClear();
      if (how === 'escape') expect(h.input.key('Escape')).toBe(true);
      else h.input.cancel();
      expect(sel).toHaveBeenCalledWith(null);
      expect(set.mock.lastCall![0]).toEqual(quad().shape);
      expect(sel.mock.invocationCallOrder[0]!).toBeLessThan(set.mock.invocationCallOrder[0]!);
    }
  });
});

describe('UT-7454 再配置のモードの Ctrl(Meta)+ 左の押下', () => {
  const hit: PickHit = { point: [10, 5, 2], depth: 1, source: 'cloud' };
  it('a〜e', () => {
    // a・b(Meta は CloudNavigator が ctrl に入れて渡す)
    const a = harness(setMode(rectSession(), 'relocate'), { hit });
    expect(a.input.down(100, 100, 0, CTRL)).toBe(true);
    expect(a.deps.setShape).toHaveBeenCalledTimes(1);
    // c. 取った押下の移動と離すは何もしない(動いた量・時間切れを見ない)
    a.input.move(120, 100);
    a.input.up(120, 100, 6000);
    a.input.prepareFrame();
    expect(a.deps.setShape).toHaveBeenCalledTimes(1);
    expect(a.input.dragging).toBe(false);
    // d
    const d = harness(setMode(rectSession(), 'relocate'), { cloudHit: null });
    expect(d.input.down(100, 100, 0, CTRL)).toBe(false);
    expect(d.deps.setShape).not.toHaveBeenCalled();
    // e
    const e = harness(setMode(rectSession(), 'relocate'), { hit });
    expect(e.input.down(100, 100, 0, LEFT)).toBe(false);
    expect(e.deps.setShape).not.toHaveBeenCalled();
  });
});

describe('UT-7455 dblclick', () => {
  const hit: PickHit = { point: [10, 5, 2], depth: 1, source: 'cloud' };
  it('a〜e', () => {
    const a = harness(rectSession(), { hit });
    const c = a.px([1, 1, 0]);
    a.input.down(c.x, c.y, 0, LEFT);
    a.input.up(c.x, c.y, 1);
    const n = vi.mocked(a.deps.setShape).mock.calls.length;
    expect(a.input.dblclick(c.x, c.y)).toBe(true);
    expect(vi.mocked(a.deps.setShape).mock.calls.length).toBe(n);
    // e. 押下のたびに戻る
    a.input.down(5, 5, 2, LEFT);
    a.input.up(5, 5, 3);
    expect(a.input.dblclick(5, 5)).toBe(false);
    // b
    const b = harness(rectSession(), { hit });
    b.input.down(5, 5, 0, LEFT);
    b.input.up(5, 5, 1);
    expect(b.input.dblclick(5, 5)).toBe(false);
    // c
    const r = harness(setMode(rectSession(), 'relocate'), { hit });
    expect(r.input.dblclick(100, 100)).toBe(true);
    expect(r.deps.setShape).toHaveBeenCalledTimes(1);
    const miss = harness(setMode(rectSession(), 'relocate'), { cloudHit: null });
    expect(miss.input.dblclick(100, 100)).toBe(false);
    // d
    const m = harness(setMode(rectSession(), 'move'), { hit });
    expect(m.input.dblclick(100, 100)).toBe(false);
  });
});

describe('UT-7456 再配置の拾う源・距離の上限・relocationPlan へ渡す値', () => {
  const rect42: HideSessionShape = { kind: 'rect', origin: [0, 0, 0], orientationDeg: [0, 0, 30], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
  const L: HideSessionShape = { kind: 'polygon', ...P0, vertices: [[0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [0, 3]], bottom: 0, top: 2 };
  it('a. 拾う源は groundPickable() の 1 つだけ(点群の表示では点群)', () => {
    const h = harness(setMode(rectSession(), 'relocate'), { hit: { point: [1, 1, 1], depth: 1, source: 'cloud' } });
    vi.mocked(pickNearest).mockClear();
    h.input.down(100, 100, 0, CTRL);
    expect(vi.mocked(pickNearest).mock.calls).toHaveLength(1);
    expect(vi.mocked(pickNearest).mock.calls[0]![0]).toEqual([h.cloudPickable]);
  });
  it('b. カメラから 1000 m を超える当たりは受けない', () => {
    const h = harness(setMode(rectSession(), 'relocate'), { hit: { point: [0, -6 + 1000.5, 6], depth: 1, source: 'cloud' } });
    expect(h.input.down(100, 100, 0, CTRL)).toBe(false);
    expect(h.deps.setShape).not.toHaveBeenCalled();
  });
  const planOf = (shape: HideSessionShape, level: boolean) => {
    const h = harness(setMode({ ...rectSession(), shape }, 'relocate'), { hit: { point: [9, 9, 9], depth: 1, source: 'cloud' } });
    h.s = { ...h.s!, relocation: { ...h.s!.relocation, levelHorizontal: level } };
    vi.mocked(relocationPlan).mockClear();
    h.input.down(100, 100, 0, CTRL);
    return vi.mocked(relocationPlan).mock.calls[0]!;
  };
  const round = (v: number[]): number[] => v.map((x) => Math.round(x * 1e9) / 1e9 + 0);
  it('c. axisPoint (0, 0)・尺度 1・位置はモデル原点・局所の箱・向き R の四元数', () => {
    const [target] = planOf(rect42, false);
    expect(target.axisPoint).toEqual({ x: 0, y: 0 });
    expect(target.scale.toArray()).toEqual([1, 1, 1]);
    expect(round(target.position.toArray())).toEqual([0, 0, 0]);
    expect(round([...target.localBox!.min.toArray(), ...target.localBox!.max.toArray()])).toEqual([-2, -1, 0, 2, 1, 2]);
    expect((2 * Math.atan2(target.quaternion.z, target.quaternion.w) * 180) / Math.PI).toBeCloseTo(30, 9);
    const [lt] = planOf(L, false);
    expect(round([...lt.localBox!.min.toArray(), ...lt.localBox!.max.toArray()])).toEqual([-1.5, -1, 0, 2.5, 2, 2]);
    expect(round(lt.position.toArray())).toEqual([1.5, 1, 0]);
  });
  it('d. levelHorizontal は設定のまま渡す', () => {
    expect(planOf(rect42, false)[2].levelHorizontal).toBe(false);
    expect(planOf(rect42, true)[2].levelHorizontal).toBe(true);
  });
});
describe('UT-7225 再配置は点群の当たりへ基準点を合わせる', () => {
  const base: HideSessionShape = { kind: 'rect', origin: [0, 0, 1], orientationDeg: [0, 0, 0], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
  const hit: PickHit = { point: [10, 5, 2], depth: 1, source: 'cloud' };
  const session = (over: Parameters<typeof setRelocation>[1][] = []): HideSession => over.reduce((s, a) => setRelocation(s, a), setMode({ ...rectSession(), shape: base }, 'relocate'));
  const origin = (h: { s: HideSession | null }): number[] => h.s!.shape!.origin.map((x) => Math.round(x * 1e9) / 1e9 + 0);
  it('a. 基準点 origin の Ctrl + 左(既定の移動制限は垂直のみなので Z だけ、水平のみは X・Y だけ)', () => {
    const v = harness(session(), { hit });
    expect(v.input.down(100, 100, 0, CTRL)).toBe(true);
    expect(origin(v)).toEqual([0, 0, 2]);
    const h = harness(session([{ limit: 'horizontal' }]), { hit });
    h.input.down(100, 100, 0, CTRL);
    expect(origin(h)).toEqual([10, 5, 1]);
    expect([h.s!.shape!.bottom, h.s!.shape!.top, h.s!.shape!.vertices]).toEqual([0, 2, base.vertices]);
  });
  it('b. 基準点 top の dblclick は上面を当たりの Z へ', () => {
    const h = harness(session([{ pivot: 'top' }]), { hit });
    expect(h.input.dblclick(100, 100)).toBe(true);
    expect(origin(h)).toEqual([0, 0, 0]);
  });
  it('c. 選択面に合わせるは relocationPlan の角を 0.1° に丸めて rotateHideAbout で当ててから +X の面の中心を合わせる', () => {
    vi.mocked(fitPlaneAt).mockReturnValueOnce({ normal: [0, 1, 0], used: 10, ratio: 0 });
    const h = harness(session([{ limit: 'horizontal' }, { pivot: 'pos-x' }, { toggle: 'align' }]), { hit });
    h.input.down(100, 100, 0, CTRL);
    const out = h.s!.shape!;
    expect(out.kind).toBe('rect');
    expect(out.orientationDeg[0]).toBe(0);
    expect(out.orientationDeg[1]).toBe(0);
    expect(Math.abs(out.orientationDeg[2])).toBe(90);
    expect([out.vertices, out.bottom, out.top]).toEqual([base.vertices, 0, 2]);
    const plate = hidePivotPlate(out, 'pos-x')!;
    expect(plate.reduce((a, p) => a + p[0], 0) / 4).toBeCloseTo(10, 6);
    expect(plate.reduce((a, p) => a + p[1], 0) / 4).toBeCloseTo(5, 6);
    expect(plate.reduce((a, p) => a + p[2], 0) / 4).toBeCloseTo(2, 6);
    expect(h.deps.planeFitFailed).not.toHaveBeenCalled();
  });
  it('d. 当たりなしは setShape を呼ばず偽', () => {
    const h = harness(session(), { cloudHit: null });
    expect(h.input.down(100, 100, 0, CTRL)).toBe(false);
    expect(h.deps.setShape).not.toHaveBeenCalled();
  });
  it('e. 面が求まらなければ planeFitFailed を出し、向きを変えずに移動だけ', () => {
    const h = harness(session([{ limit: 'horizontal' }, { toggle: 'align' }]), { hit });
    h.input.down(100, 100, 0, CTRL);
    expect(h.deps.planeFitFailed).toHaveBeenCalledTimes(1);
    expect(origin(h)).toEqual([10, 5, 1]);
    expect(h.s!.shape!.orientationDeg).toEqual([0, 0, 0]);
  });
});
describe('UT-7226 ギズモのドラッグ', () => {
  const grab = (s: HideSession, axis: string) => {
    const h = harness(s);
    h.input.prepareFrame();
    const g = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((x) => x.name === axis)!;
    expect(h.input.down(g.x, g.y, 0, LEFT)).toBe(true);
    return h;
  };
  it('a. 移動は丸めた形を置き、代理を丸めた位置へ書き戻す', () => {
    const h = grab(setSpace(setMode(rectSession(), 'move'), 'site'), 'x');
    h.input.proxy.position.x += 0.12345;
    h.gizmo.onChange!();
    expect(h.s!.shape!.origin).toEqual([0.123, 0, 0]);
    expect(h.input.proxy.position.x).toBeCloseTo(0.123, 9);
  });
  it('b. 回転は角を 0.1° に丸め、代理の向きも 12.3° に書き戻す', () => {
    const h = grab(setMode(rectSession(), 'rotate'), 'rz');
    h.input.proxy.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), (12.34 * Math.PI) / 180);
    h.gizmo.onChange!();
    expect(h.s!.shape!.orientationDeg).toEqual([0, 0, 12.3]);
    expect(h.input.proxyPose()!.orientationDeg).toEqual([0, 0, 12.3]);
  });
  it('c. 途中の Escape は gizmo.cancel と押した時の形', () => {
    const h = grab(setSpace(setMode(rectSession(), 'move'), 'site'), 'x');
    const base = h.s!.shape!;
    const cancel = vi.spyOn(h.gizmo, 'cancel');
    h.input.proxy.position.x += 0.5;
    h.gizmo.onChange!();
    expect(h.input.key('Escape')).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(h.deps.setShape).toHaveBeenLastCalledWith(base, null);
    expect(h.input.dragging).toBe(false);
  });
  it('d. OBJECT 座標は矩形・多角形とも local、サイト座標は world', () => {
    const h = harness(setMode(rectSession(), 'move'));
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('local');
    h.s = setSpace(h.s!, 'site');
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('world');
    h.s = setSpace(setMode(polySession(), 'move'), 'object');
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('local');
  });
  it('e. 多角形の回転も拒まない', () => {
    const tiny: HideSessionShape = { kind: 'polygon', ...P0, vertices: [[0, 0], [0.1, 0], [0, 0.1]], bottom: 0, top: 1 };
    const h = grab(setMode({ ...polySession(), shape: tiny }, 'rotate'), 'rz');
    const set = vi.mocked(h.deps.setShape);
    set.mockClear();
    h.input.proxy.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), (10 * Math.PI) / 180);
    h.gizmo.onChange!();
    expect(set).toHaveBeenCalledTimes(1);
    expect(set.mock.calls[0]![0].orientationDeg).toEqual([0, 0, 10]);
    expect(set.mock.calls[0]![1]).toBeNull();
    expect(h.deps.reject).not.toHaveBeenCalled();
  });
});
describe('UT-7231 ハンドルのドラッグ(守りの分岐)', () => {
  it('拾えない問い・ドラッグ中にセッションが消える', () => {
    const p = harness(startCreateSession('N', null));
    p.deps.pickQuery = () => null;
    p.input.click(1, 1, 0, LEFT);
    expect(p.deps.place).not.toHaveBeenCalled();
    const relocate = harness(setMode(rectSession(), 'relocate'), { hit: { point: [0, 0, 5], depth: 1, source: 'cloud' } });
    relocate.deps.pickQuery = () => null;
    expect(relocate.input.down(100, 100, 0, CTRL)).toBe(false);
    // 問いが作れないハンドルのドラッグは動かさない
    const r = harness(rectSession());
    const c = r.px([1, 1, 0]);
    r.deps.pickQuery = () => null;
    r.input.down(c.x, c.y, 0, LEFT);
    r.input.move(c.x + 10, c.y);
    r.input.up(c.x + 10, c.y, 1);
    expect(r.s!.shape).toEqual(rectSession().shape);
    // 垂直変形は視線が取れなければ画面の式で動かす。回転は角が定まらず向きを変えない
    const top = r.showGrip('top', 0);
    r.input.down(top.vertical.x, top.vertical.y, 0, LEFT);
    r.input.move(top.vertical.x, top.vertical.y - 10);
    r.input.up(top.vertical.x, top.vertical.y - 10, 1);
    expect(r.s!.shape!.top).toBeGreaterThan(1);
    expect(r.input.handles.length).toBe(8);
    const rg = r.showGrip('top', 0);
    expect(r.input.down(rg.rotate.x, rg.rotate.y, 0, LEFT)).toBe(true);
    r.input.move(rg.rotate.x + 30, rg.rotate.y);
    r.input.up(rg.rotate.x + 30, rg.rotate.y, 1);
    expect(r.s!.shape!.orientationDeg).toEqual([0, 0, 0]);
    // ギズモのドラッグの間にセッションが消えても止まる
    const g = harness(setMode(rectSession(), 'move'));
    g.input.prepareFrame();
    const gx = gizmoProbeHandles(g.gizmo, (q) => g.deps.project(q)).find((x) => x.name === 'x')!;
    g.input.down(gx.x, gx.y, 0, LEFT);
    g.s = null;
    g.input.up(gx.x, gx.y, 1);
    expect(g.input.dragging).toBe(false);
  });
});

describe('UT-7466 矩形の隅のハンドルの見た目', () => {
  const { camera } = makeCamera();
  const view = (over: Partial<HideHandleView> = {}): HideHandleView => ({ camera, heightPx: H, handles: [], markers: [], grip: null, plate: null, axes: null, ...over });
  it('a〜c', () => {
    const layer = new HideHandleLayer(new Scene());
    const handles = placeHideHandles(rectSession(), (p) => ({ x: p[0], y: p[1] }));
    layer.update(view({ handles }));
    const visible = layer.group.children.filter((o) => o.visible);
    const discs = visible.filter((o): o is Mesh => o instanceof Mesh && o.geometry.type === 'CircleGeometry');
    expect(discs).toHaveLength(8);
    expect(new Set(discs.map((q) => q.position.z))).toEqual(new Set([0, 1]));
    const eye = new Vector3(0, -6, 6);
    for (const q of discs) {
      expect((q.material as MeshBasicMaterial).color.getHex()).toBe(0x00e5ff);
      expect((q.material as MeshBasicMaterial).opacity).toBe(1);
      const d = q.position.distanceTo(eye);
      expect(q.scale.x).toBeCloseTo(16 * ((2 * d * Math.tan(Math.PI / 6)) / H), 6);
    }
    // 四角・高さの箱・縁の線は持たない
    expect(visible.some((o) => o instanceof Mesh && (o.geometry.type === 'PlaneGeometry' || o.geometry.type === 'BoxGeometry'))).toBe(false);
    expect(visible.some((o) => o instanceof LineSegments)).toBe(false);
    // 中点は同じ大きさで不透明度 0.4、選んだ頂点は 0xff3d00 の 20 px に白の 24 px
    layer.update(view({ handles: placeHideHandles({ ...polySession(), selected: 0 }, (p) => ({ x: p[0], y: p[1] })) }));
    const all = layer.group.children.filter((o): o is Mesh => o instanceof Mesh && o.visible);
    const mid = all.find((m) => (m.material as MeshBasicMaterial).opacity === 0.4)!;
    expect(mid.scale.x).toBeCloseTo(16 * ((2 * mid.position.distanceTo(eye) * Math.tan(Math.PI / 6)) / H), 6);
    const inner = all.filter((m) => (m.material as MeshBasicMaterial).color.getHex() === 0xff3d00);
    const outer = all.filter((m) => (m.material as MeshBasicMaterial).color.getHex() === 0xffffff);
    expect(inner).toHaveLength(2);
    expect(outer).toHaveLength(2);
    expect(inner[0]!.scale.x / outer[0]!.scale.x).toBeCloseTo(20 / 24, 9);
    layer.dispose();
  });
});

describe('UT-7467 再配置の XYZ 軸と描く段', () => {
  const { camera } = makeCamera();
  const view = (over: Partial<HideHandleView> = {}): HideHandleView => ({ camera, heightPx: H, handles: [], markers: [], grip: null, plate: null, axes: null, ...over });
  it('a〜c', () => {
    const layer = new HideHandleLayer(new Scene());
    const axes = { origin: [5, 5, 1] as Vec3, orientationDeg: [0, 0, 30] as Vec3, size: [4, 2, 2] as Vec3 };
    layer.update(view({ axes: { ...axes, orientationDeg: [90, 0, 0] } }));
    expect(layer.axes.quaternion.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(layer.axes.quaternion.w).toBeCloseTo(Math.SQRT1_2, 9);
    layer.update(view({ axes }));
    expect(layer.axes.name).toBe('sv-hide-volume-axes');
    expect(layer.axes.visible).toBe(true);
    expect(layer.axes.position.toArray()).toEqual([5, 5, 1]);
    expect((2 * Math.atan2(layer.axes.quaternion.z, layer.axes.quaternion.w) * 180) / Math.PI).toBeCloseTo(30, 9);
    const cyl = (layer.axes.userData as { cylinders: { x: Mesh } }).cylinders.x;
    expect(cyl.scale.y).toBeCloseTo(relocationAxisLength({ x: 4, y: 2, z: 2 }), 9);
    expect(layer.probe().axes).toBe(true);
    // b. 描く段
    const s = { ...polySession(), selected: 0 };
    const handles = placeHideHandles(s, (p) => ({ x: p[0], y: p[1] })).filter((h) => h.kind === 'vertex' && h.index === 0 && h.face === 'bottom');
    const plate: Vec3[] = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
    layer.update(view({ axes, plate, handles }));
    const visible = layer.group.children.filter((o) => o.visible);
    const meshes = visible.filter((o): o is Mesh => o instanceof Mesh);
    const order = (pred: (m: Mesh) => boolean) => meshes.filter(pred).map((m) => m.renderOrder);
    expect(order((m) => m.geometry.type === 'BufferGeometry')).toEqual([OVERLAY_RENDER_ORDER]);
    layer.axes.traverse((o) => expect(o.renderOrder).toBe(OVERLAY_RENDER_ORDER));
    const discs = meshes.filter((m) => m.geometry.type === 'CircleGeometry');
    const inner = discs.find((m) => (m.material as MeshBasicMaterial).color.getHex() === HIDE_HANDLE_STYLE.selectedColor)!;
    const outer = discs.find((m) => (m.material as MeshBasicMaterial).color.getHex() === HIDE_HANDLE_STYLE.edgeColor)!;
    expect(outer.renderOrder).toBe(OVERLAY_RENDER_ORDER + 2);
    expect(inner.renderOrder).toBe(OVERLAY_RENDER_ORDER + 3);
    // c
    layer.update(view());
    expect(layer.axes.visible).toBe(false);
    expect(layer.probe().axes).toBe(false);
    layer.dispose();
  });
});

describe('UT-7493 拾う地の源は groundPickable()(パノラマの表示は奥行きの画像の面)で、面の法線を持つ当たりは選択面に合わせるにその法線を使う(詳細設計 §62.17.3・§62.18)', () => {
  const base: HideSessionShape = { kind: 'rect', origin: [0, 0, 1], orientationDeg: [0, 0, 0], vertices: hideRectVertices([0, 0], 4, 2, 0), bottom: 0, top: 2 };
  const session = (over: Parameters<typeof setRelocation>[1][] = []): HideSession => over.reduce((s, a) => setRelocation(s, a), setMode({ ...rectSession(), shape: base }, 'relocate'));
  const pano = (hit: PickHit | null): Pickable => ({ pick: vi.fn(() => hit) });
  it('a. Ctrl + 左は呼んだ時点の groundPickable() から拾い、パノラマの面の法線で回して +X の面の中心を合わせ、点群の面の当てはめをしない', () => {
    const h = harness(session([{ limit: 'horizontal' }, { pivot: 'pos-x' }, { toggle: 'align' }]), { hit: { point: [99, 99, 99], depth: 1, source: 'cloud' } });
    h.ground = pano({ point: [10, 5, 2], depth: 1, source: 'pano', normal: [0, 1, 0] });
    vi.mocked(pickNearest).mockClear();
    vi.mocked(fitPlaneAt).mockClear();
    expect(h.input.down(100, 100, 0, CTRL)).toBe(true);
    expect(vi.mocked(pickNearest).mock.calls[0]![0]).toEqual([h.ground]);
    expect(h.cloudPickable.pick).not.toHaveBeenCalled();
    expect(fitPlaneAt).not.toHaveBeenCalled();
    expect(h.deps.planeFitFailed).not.toHaveBeenCalled();
    const out = h.s!.shape!;
    expect(Math.abs(out.orientationDeg[2])).toBe(90);
    expect([out.orientationDeg[0], out.orientationDeg[1]]).toEqual([0, 0]);
    const plate = hidePivotPlate(out, 'pos-x')!;
    expect(plate.reduce((a, p) => a + p[0], 0) / 4).toBeCloseTo(10, 6);
    expect(plate.reduce((a, p) => a + p[1], 0) / 4).toBeCloseTo(5, 6);
  });
  it('b. 法線の無い面の当たりは帯を出さず、向きを変えずに移動だけ', () => {
    const h = harness(session([{ limit: 'horizontal' }, { toggle: 'align' }]));
    h.ground = pano({ point: [10, 5, 2], depth: 1, source: 'pano' });
    vi.mocked(fitPlaneAt).mockClear();
    expect(h.input.down(100, 100, 0, CTRL)).toBe(true);
    expect(fitPlaneAt).not.toHaveBeenCalled();
    expect(h.deps.planeFitFailed).not.toHaveBeenCalled();
    expect(h.s!.shape!.origin.slice(0, 2).map((x) => Math.round(x * 1e9) / 1e9)).toEqual([10, 5]);
    expect(h.s!.shape!.orientationDeg).toEqual([0, 0, 0]);
  });
  it('c. dblclick の再配置もパノラマの面で拾い、面に当たらなければ偽で形を変えない', () => {
    const h = harness(session([{ pivot: 'top' }]));
    h.ground = pano({ point: [10, 5, 2], depth: 1, source: 'pano', normal: [0, 0, 1] });
    expect(h.input.dblclick(100, 100)).toBe(true);
    expect(h.s!.shape!.origin[2]).toBeCloseTo(0, 9);
    expect([h.s!.shape!.bottom, h.s!.shape!.top]).toEqual([0, 2]);
    const none = harness(session());
    none.ground = pano(null);
    expect(none.input.dblclick(100, 100)).toBe(false);
    expect(none.input.down(100, 100, 0, CTRL)).toBe(false);
    expect(none.deps.setShape).not.toHaveBeenCalled();
  });
  it('d. 置く前のクリックも groundPickable() の当たりの点で置く', () => {
    const h = harness(startCreateSession('N', null), { hit: { point: [99, 99, 99], depth: 1, source: 'cloud' } });
    h.ground = pano({ point: [1, 2, 0.5], depth: 1, source: 'pano', normal: [0, 0, 1] });
    h.input.click(100, 100, 0, LEFT);
    expect(h.deps.place).toHaveBeenCalledWith([1, 2, 0.5], [0, 0, 1]);
    expect(h.cloudPickable.pick).not.toHaveBeenCalled();
  });
});

describe('UT-7495 パノラマのカメラ(視点が室内の撮影位置・水平に近い視線)でも、ギズモの移動・回転と形状編集のハンドルの当たりとドラッグが効く(詳細設計 §62.18、機能設計 §20.3.5)', () => {
  /** 撮影位置 (0, −3, 1.6) から +Y をやや見下ろすパノラマの視点。 */
  const PANO: CloudCamera = { position: [0, -3, 1.6], yaw: 90, pitch: -20, fov: 60 };
  const grab = (s: HideSession, axis: string) => {
    const h = harness(s, { cloud: PANO });
    h.input.prepareFrame();
    const g = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((x) => x.name === axis)!;
    expect(g).toBeDefined();
    expect(h.input.down(g.x, g.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('gizmo');
    return { h, g };
  };
  it('a. 移動の Z 軸を上へドラッグすると底面・上面が同じだけ上がり、離すと終わる', () => {
    const { h, g } = grab(setSpace(setMode(rectSession(), 'move'), 'site'), 'z');
    const b0 = h.s!.shape!;
    h.drag(g.x, g.y - 40);
    h.input.up(g.x, g.y - 40, 1);
    const out = h.s!.shape!;
    expect(out.origin[2]).toBeGreaterThan(b0.origin[2] + 0.05);
    expect([out.vertices, out.bottom, out.top]).toEqual([b0.vertices, b0.bottom, b0.top]);
    expect(h.input.dragging).toBe(false);
  });
  it('b. 移動の X 軸を右へドラッグすると +X へ動く', () => {
    const { h, g } = grab(setSpace(setMode(rectSession(), 'move'), 'site'), 'x');
    h.drag(g.x + 40, g.y);
    h.input.up(g.x + 40, g.y, 1);
    expect(h.s!.shape!.origin[0]).toBeGreaterThan(0.05);
  });
  it('c. 回転の輪をドラッグすると Z 軸まわりに回る', () => {
    const { h, g } = grab(setMode(rectSession(), 'rotate'), 'rz');
    h.drag(g.x + 60, g.y + 10);
    h.input.up(g.x + 60, g.y + 10, 1);
    const d = h.s!.shape!.orientationDeg;
    expect(Math.max(...d.map(Math.abs))).toBeGreaterThan(1);
  });
  it('d. 形状編集の角を床の上でドラッグし、上面の隅の垂直変形の取っ手を上へドラッグする', () => {
    const h = harness(rectSession(), { cloud: PANO });
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    const t = h.px([1.5, 1.4, 0]);
    h.drag(t.x, t.y);
    h.input.up(t.x, t.y, 1);
    const v = h.s!.shape!.vertices[2]!;
    expect(v[0]).toBeCloseTo(1.5, 2);
    expect(v[1]).toBeCloseTo(1.4, 2);
    const g = h.showGrip('top', 0);
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('vertical');
    h.drag(g.vertical.x, g.vertical.y - 30);
    h.input.up(g.vertical.x, g.vertical.y - 30, 1);
    expect(h.s!.shape!.top).toBeGreaterThan(1.05);
    // 角・垂直変形のドラッグで底面と他の角は動かない(立体が飛ばない)。
    expect(h.s!.shape!.bottom).toBe(0);
    expect(h.s!.shape!.vertices[0]).toEqual([-1, -1]);
  });
  it('e. 角を地平線より上へドラッグしても形は最後に受け付けた位置のまま(床と交わらない視線で遠くへ飛ばない)', () => {
    const h = harness(rectSession(), { cloud: PANO });
    const c = h.px([1, 1, 0]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    const t = h.px([1.3, 1.2, 0]);
    h.drag(t.x, t.y);
    const kept = h.s!.shape!;
    expect(kept.vertices[2]![0]).toBeCloseTo(1.3, 2);
    // 画面の上端(pitch −20° で画角 60° なので水平より 10° 上)。
    h.drag(t.x, 2);
    h.input.up(t.x, 2, 1);
    expect(h.s!.shape).toEqual(kept);
  });
});

// ---- 立体の向き(詳細設計 §62.25.5・§62.25.6。hide-volume-7.yml) ----

const nearAll = (a: readonly number[], b: readonly number[], eps = 1e-9): void => {
  expect(a).toHaveLength(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i]!)).toBeLessThanOrEqual(eps));
};
/** R0 の局所の形(±1)・下 0・上 top の矩形を姿勢で置いたセッションの形。 */
const posedRect = (orientationDeg: Vec3, top = 2, origin: Vec3 = [0, 0, 0]): HideSessionShape => ({ kind: 'rect', origin, orientationDeg, vertices: SQUARE, bottom: 0, top });

describe('UT-8644 ギズモの代理は hideProxyPose に置き、移動は Rᵀ で局所の成分、回転は S の軸と角で当てて結果を書き戻し、Esc で押した時へ戻す', () => {
  const grab = (s: HideSession, axis: string) => {
    const h = harness(s);
    h.input.prepareFrame();
    const g = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((x) => x.name === axis)!;
    expect(h.input.down(g.x, g.y, 0, LEFT)).toBe(true);
    return h;
  };
  const shape = posedRect([0, 0, 90]);
  it('a. 移動はモデル原点・回転は箱の中心、四元数の行列が向きの行列', () => {
    const h = harness(setMode({ ...rectSession(), shape }, 'move'));
    h.input.prepareFrame();
    nearAll(h.input.proxy.position.toArray(), [0, 0, 0]);
    nearAll(hideMatrixOfQuaternion(h.input.proxy.quaternion), hideOrientationMatrix([0, 0, 90]));
    h.s = setMode(h.s!, 'rotate');
    h.input.prepareFrame();
    nearAll(h.input.proxy.position.toArray(), [0, 0, 1]);
    nearAll(hideMatrixOfQuaternion(h.input.proxy.quaternion), hideOrientationMatrix([0, 0, 90]));
  });
  it('b. 向き [30, 20, 10] の代理の四元数', () => {
    const h = harness(setMode({ ...rectSession(), shape: posedRect([30, 20, 10]) }, 'move'));
    h.input.prepareFrame();
    nearAll(hideMatrixOfQuaternion(h.input.proxy.quaternion), hideOrientationMatrix([30, 20, 10]));
  });
  it('c. OBJECT 座標の移動は押した時の Rᵀ で局所の成分にして当てる', () => {
    const h = grab(setSpace(setMode({ ...rectSession(), shape }, 'move'), 'object'), 'x');
    h.input.proxy.position.x += 0.1;
    h.gizmo.onChange!();
    nearAll(h.s!.shape!.origin, [0.1, 0, 0], 1e-12);
    nearAll(h.input.proxy.position.toArray(), hideModelOrigin(h.s!.shape!).site, 1e-12);
  });
  const premultiplyX = (h: ReturnType<typeof harness>, deg: number, q0: Quaternion): void => {
    h.input.proxy.quaternion.copy(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), (deg * Math.PI) / 180).multiply(q0));
    h.gizmo.onChange!();
  };
  it('d. 回転は S = q_now・q_start⁻¹ を当て、箱の中心を動かさず、代理へ新しい R を書き戻す', () => {
    const h = grab(setMode({ ...rectSession(), shape }, 'rotate'), 'rz');
    // 回していない間(S が単位)は押した時の形のまま
    h.gizmo.onChange!();
    expect(h.s!.shape).toEqual(shape);
    premultiplyX(h, 30.04, h.input.proxy.quaternion.clone());
    expect(h.s!.shape!.orientationDeg).toEqual([0, -30, 90]);
    // 基準の点を 1e-6 m に丸めるので、箱の中心はその幅の中で同じ。
    nearAll(hideBoxCenter(h.s!.shape!).site, [0, 0, 1], 2e-6);
    nearAll(hideMatrixOfQuaternion(h.input.proxy.quaternion), hideOrientationMatrix([0, -30, 90]));
  });
  it('e. 180° を超える回転は w ≥ 0 にそろえた逆向きの軸と 0〜180° の角', () => {
    const h = grab(setMode({ ...rectSession(), shape }, 'rotate'), 'rz');
    premultiplyX(h, 200, h.input.proxy.quaternion.clone());
    expect(h.s!.shape).toEqual(rotateHideAbout(shape, [-1, 0, 0], 160));
  });
  it('f. 途中の Escape', () => {
    const h = grab(setMode({ ...rectSession(), shape }, 'rotate'), 'rz');
    const cancel = vi.spyOn(h.gizmo, 'cancel');
    premultiplyX(h, 30.04, h.input.proxy.quaternion.clone());
    expect(h.input.key('Escape')).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(h.deps.setShape).toHaveBeenLastCalledWith(shape, null);
  });
  it('g. 多角形の OBJECT 座標は local・軸を絞らない', () => {
    const h = harness(setSpace(setMode(polySession(), 'move'), 'object'));
    h.input.prepareFrame();
    expect(h.gizmo.space).toBe('local');
    expect(h.gizmo.axes).toBeNull();
  });
});

describe('UT-8645 再配置は relocationPlan へモデル原点・R・局所の箱を渡し、水平にするは levelRotation を丸めずに、選択面に合わせるは Z まわりを 0.1° に丸めて当て、回した後の形で基準点を求め直す', () => {
  const hit: PickHit = { point: [10, 5, 2], depth: 1, source: 'cloud' };
  const reloc = (shape: HideSessionShape, actions: Parameters<typeof setRelocation>[1][], o: { hit?: PickHit } = {}) => {
    const s = actions.reduce((x, a) => setRelocation(x, a), setMode({ ...rectSession(), shape }, 'relocate'));
    return harness(s, { hit: o.hit ?? hit });
  };
  it('a. 水平にする: 向き [30, 0, 45] は [0, 0, 45]、箱の中心の x・y は同じ、モデル原点の z は 2', () => {
    const shape = posedRect([30, 0, 45]);
    const h = reloc(shape, [{ toggle: 'level' }]);
    expect(h.input.down(100, 100, 0, CTRL)).toBe(true);
    const out = h.s!.shape!;
    expect(out.orientationDeg).toEqual([0, 0, 45]);
    nearAll(hideBoxCenter(out).site.slice(0, 2), hideBoxCenter(shape).site.slice(0, 2), 1e-6);
    // 移動量は 0.001 m に丸めて当てる(translateHideShape)ので、その幅の中で 2。
    expect(Math.abs(hideModelOrigin(out).site[2] - 2)).toBeLessThanOrEqual(0.0005);
  });
  it('b. 真下を向く [180, 0, 0] はサイトの Y 軸まわりの 180° で [0, 0, 180]', () => {
    const h = reloc(posedRect([180, 0, 0]), [{ toggle: 'level' }]);
    h.input.down(100, 100, 0, CTRL);
    expect(h.s!.shape!.orientationDeg).toEqual([0, 0, 180]);
  });
  it('c. 向き 0 は単位の四元数と levelHorizontal 真を渡し、回さない', () => {
    const h = reloc(posedRect([0, 0, 0]), [{ toggle: 'level' }]);
    vi.mocked(relocationPlan).mockClear();
    h.input.down(100, 100, 0, CTRL);
    const [target, , settings] = vi.mocked(relocationPlan).mock.calls[0]!;
    nearAll(target.quaternion.toArray(), [0, 0, 0, 1], 1e-12);
    expect(settings.levelHorizontal).toBe(true);
    expect(vi.mocked(relocationPlan).mock.results[0]!.value.rotation).toBeNull();
    expect(h.s!.shape!.orientationDeg).toEqual([0, 0, 0]);
  });
  it('d. 選択面に合わせる: 向き [0, 0, 30] と法線 (0, 1, 0) で [0, 0, ±90]、+X 面の中心が当たりへ', () => {
    vi.mocked(fitPlaneAt).mockReturnValueOnce({ normal: [0, 1, 0], used: 10, ratio: 0 });
    // 当たりの z(2)に +X 面の中心を合わせるため、基準の点の z を 1 に置く(水平移動のみは z を動かさない)。
    const h = reloc(posedRect([0, 0, 30], 2, [0, 0, 1]), [{ limit: 'horizontal' }, { pivot: 'pos-x' }, { toggle: 'align' }]);
    h.input.down(100, 100, 0, CTRL);
    const out = h.s!.shape!;
    expect(Math.abs(out.orientationDeg[2])).toBe(90);
    expect([out.orientationDeg[0], out.orientationDeg[1], out.bottom, out.top]).toEqual([0, 0, 0, 2]);
    const plate = hidePivotPlate(out, 'pos-x')!;
    nearAll([0, 1, 2].map((k) => plate.reduce((a, p) => a + p[k]!, 0) / 4), [10, 5, 2], 1e-6);
  });
  it('e. 基準面の板と再配置の XYZ 軸は向きを掛ける', () => {
    const shape = posedRect([90, 0, 0]);
    const plate = hidePivotPlate(shape, 'top')!.map((p) => p.map((v) => Math.round(v * 1e9) / 1e9 + 0));
    expect(plate.sort((x, y) => x[0]! - y[0]! || x[2]! - y[2]!)).toEqual([
      [-1, -2, -1],
      [-1, -2, 1],
      [1, -2, -1],
      [1, -2, 1],
    ]);
    const axes = hideRelocationAxes(setMode({ ...rectSession(), shape }, 'relocate'))!;
    nearAll(axes.origin, [0, 0, 0]);
    expect(axes.orientationDeg).toEqual([90, 0, 0]);
    nearAll(axes.size, [2, 2, 2]);
  });
});

describe('UT-8646 傾けた形のハンドルは局所の位置を写して置き、ドラッグは視線を局所へ戻して傾いた底面で動かし、高さの画面の式は上へ動かすと局所 Z の正', () => {
  const shape = posedRect([90, 0, 0], 1);
  const ray = (origin: Vec3, direction: Vec3) => (x: number, y: number): PickQuery => ({ x, y, radius: PICK_RADIUS_PX, width: W, height: H, viewProjection: [], near: 0.1, ray: { origin, direction }, focalPx: 1 });
  it('a. ハンドルの置き場', () => {
    const hs = placeHideHandles({ ...rectSession(), shape }, (p) => ({ x: p[0], y: p[1] }));
    const at = (face: 'bottom' | 'top') => hs.filter((h) => h.kind === 'corner' && h.face === face).map((h) => h.p.map((v) => Math.round(v * 1e9) / 1e9 + 0));
    expect(at('bottom')).toEqual([
      [-1, 0, -1],
      [1, 0, -1],
      [1, 0, 1],
      [-1, 0, 1],
    ]);
    expect(at('top')).toEqual([
      [-1, -1, -1],
      [1, -1, -1],
      [1, -1, 1],
      [-1, -1, 1],
    ]);
  });
  const pressCorner2 = () => {
    const h = harness({ ...rectSession(), shape });
    const c = h.px([1, 0, 1]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('corner');
    return h;
  };
  it('b. 視線を局所へ戻して傾いた底面の上で角を動かす', () => {
    const h = pressCorner2();
    h.deps.pickQuery = ray([1.5, -10, 0.7], [0, 1, 0]);
    h.drag(0, 0);
    h.input.up(0, 0, 1);
    const v = h.s!.shape!.vertices.map((p) => p.map((x) => Math.round(x * 1e9) / 1e9 + 0));
    expect(v).toEqual([
      [-1, -1],
      [1.5, -1],
      [1.5, 0.7],
      [-1, 0.7],
    ]);
  });
  it('c・d. 局所の底面に平行な視線と 1000 m 超は動かさない', () => {
    for (const q of [ray([1.5, -10, 0.7], [1, 0, 0]), ray([0, -1000.5, 0], [0, 1, 0])]) {
      const h = pressCorner2();
      vi.mocked(h.deps.setShape).mockClear();
      h.deps.pickQuery = q;
      h.drag(0, 0);
      expect(h.deps.setShape).not.toHaveBeenCalled();
    }
  });
  it('e. 局所 Z に平行な視線は画面の式で、上へ動かすと局所 Z の正へ伸ばす', () => {
    const cloud: CloudCamera = { position: [0, 0, 50], yaw: 90, pitch: -89.9, fov: 60 };
    const down = posedRect([180, 0, 0], 1);
    const h = harness({ ...rectSession(), shape: down }, { cloud });
    const g = h.showGrip('top', 0);
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('vertical');
    h.drag(g.vertical.x, g.vertical.y - 100);
    const eye = new Vector3();
    h.camera.getWorldPosition(eye);
    const k = metersPerPx({ fov: 60 }, H, eye.distanceTo(new Vector3(...hideLocalToSite(down, [-1, -1, 1]))));
    expect(h.s!.shape!.top).toBeCloseTo(1 + 100 * k, 3);
    expect(h.s!.shape!.bottom).toBe(0);
  });
});

describe('UT-8682 取っ手の出し入れ: 隅に載せると出し、外れて 1 秒で消え、すぐ消す契機で消える', () => {
  const corner = (h: ReturnType<typeof harness>, face: 'bottom' | 'top', i: number) => {
    const shape = h.s!.shape!;
    const v = shape.vertices[i]!;
    return h.px(hideLocalToSite(shape, [v[0], v[1], face === 'top' ? shape.top : shape.bottom]));
  };
  it('a. 隅に載せると出し、取っ手に載せると縁を白にする種類を持ち、別の隅へはすぐ替え、中点や外へ外れると 1 秒は出し続け、タイマーで消して描き直す', () => {
    const h = harness(rectSession());
    expect(h.input.grip).toBeNull();
    const g = h.showGrip('top', 0);
    expect(g).toMatchObject({ face: 'top', index: 0, hovered: null });
    h.input.hover(g.rotate.x, g.rotate.y);
    h.input.prepareFrame();
    expect(h.input.grip!.hovered).toBe('rotate');
    expect(h.layer.update.mock.lastCall![0]!.grip).toMatchObject({ hovered: 'rotate' });
    const b2 = corner(h, 'bottom', 2);
    h.input.hover(b2.x, b2.y);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'bottom', index: 2, hovered: null });
    // canvas の外(null)へ外れて 999 ms は出したまま、1000 ms で消えて描き直しを頼む
    h.input.hover(null, null);
    expect(h.timers.size).toBe(1);
    h.advance(999);
    h.input.prepareFrame();
    expect(h.input.grip).not.toBeNull();
    vi.mocked(h.deps.requestRender).mockClear();
    h.advance(1);
    expect(h.deps.requestRender).toHaveBeenCalled();
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    expect(h.layer.update.mock.lastCall![0]!.grip).toBeNull();
    // 猶予の間に取っ手へ戻ると数えるのをやめ、つかめる
    const g2 = h.showGrip('top', 1);
    h.input.hover(5, 5);
    h.advance(500);
    h.input.hover(g2.vertical.x, g2.vertical.y);
    expect(h.timers.size).toBe(0);
    h.advance(2000);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 1, hovered: 'vertical' });
    expect(h.input.down(g2.vertical.x, g2.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('vertical');
  });
  it('b. 中点に載せても出さず、多角形の頂点は出す', () => {
    const h = harness(polySession());
    const m = h.px([0, 1, 0]);
    h.input.hover(m.x, m.y);
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    expect(h.showGrip('bottom', 3)).toMatchObject({ face: 'bottom', index: 3 });
  });
  it('c. 隅のドラッグは最初の移動で取っ手を消し、押して動かさずに離せば消さず、離した位置が隅なら出し、外なら 1 秒出す', () => {
    const h = harness(rectSession());
    h.showGrip('top', 0);
    const c = corner(h, 'top', 2);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 2 });
    h.input.up(c.x, c.y, 1);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 2 });
    h.input.down(c.x, c.y, 0, LEFT);
    h.drag(c.x + 5, c.y + 5);
    expect(h.input.grip).toBeNull();
    h.input.up(c.x + 5, c.y + 5, 1);
    h.input.prepareFrame();
    // 離した位置は動いた隅の上なので、その隅の取っ手を出す
    expect(h.input.grip).toMatchObject({ face: 'top', index: 2, hovered: null });
    // 取っ手のドラッグを外で離すと、その隅の取っ手を今から 1 秒出す
    const g = h.showGrip('top', 0);
    h.input.down(g.vertical.x, g.vertical.y, 0, LEFT);
    h.drag(g.vertical.x, g.vertical.y - 40);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 0, hovered: 'vertical' });
    h.advance(5000);
    h.input.prepareFrame();
    expect(h.input.grip).not.toBeNull();
    h.input.up(5, 5, 1);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 0, hovered: null });
    h.advance(1000);
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
  });
  it('d. 取っ手のドラッグ中の Esc は形を戻し、最後の位置で見直して取っ手を残す。ドラッグしていない Esc は受けない', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    h.input.down(g.rotate.x, g.rotate.y, 0, LEFT);
    h.drag(g.rotate.x + 40, g.rotate.y);
    h.drag(g.rotate.x + 80, g.rotate.y + 20);
    expect(h.s!.shape!.orientationDeg[2]).not.toBe(0);
    expect(h.input.key('Escape')).toBe(true);
    expect(h.s!.shape).toEqual(rectSession().shape);
    h.input.prepareFrame();
    expect(h.input.grip).toMatchObject({ face: 'top', index: 0 });
    expect(h.input.key('Escape')).toBe(false);
    expect(h.input.grip).not.toBeNull();
  });
  it('e. モードを替える・領域をポリゴンにする・頂点を消す・隅がカメラの後ろに入る・セッションが終わるとすぐ消す', () => {
    const h = harness(rectSession());
    h.showGrip('top', 0);
    h.s = setMode(h.s!, 'move');
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    h.s = setMode(h.s, 'shape');
    h.showGrip('top', 0);
    h.s = toPolygon(h.s);
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    h.showGrip('top', 1);
    h.s = selectVertex(h.s, 1);
    expect(h.input.key('Delete')).toBe(true);
    expect(h.deps.removeSelected).toHaveBeenCalled();
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    // 「選んだ点を削除」で頂点の数が変わったとき
    h.showGrip('top', 2);
    h.s = withShape(h.s, { ...h.s.shape!, vertices: h.s.shape!.vertices.slice(0, 3) });
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    // 隅が写らない
    h.showGrip('bottom', 0);
    const real = h.deps.project;
    h.deps.project = (p) => (p[0] === -1 && p[1] === -1 && p[2] === 0 ? null : real(p));
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    h.deps.project = real;
    h.showGrip('bottom', 0);
    h.s = null;
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    // 形状編集でないときのホバーも消す
    h.s = setMode(rectSession(), 'shape');
    h.showGrip('top', 0);
    h.s = setMode(h.s, 'attributes');
    h.input.hover(1, 1);
    expect(h.timers.size).toBe(0);
  });
});

describe('UT-8683 垂直変形の取っ手は、つかんだ隅の面だけを局所 Z の向きに動かし、押した位置で跳ばず、高さ 0.01 m で止める', () => {
  it('a. 底面の隅の取っ手は底面だけを動かし、上面の水色の面を出さない', () => {
    const h = harness(rectSession());
    const g = h.showGrip('bottom', 0);
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.topFill).toBe(false);
    // 押しただけ・押した位置へ動かしただけでは変わらない
    h.drag(g.vertical.x, g.vertical.y);
    expect(h.s!.shape!.bottom).toBeCloseTo(0, 6);
    const a = h.px([-1, -1, 0]);
    const b = h.px([-1, -1, -0.5]);
    h.drag(g.vertical.x + b.x - a.x, g.vertical.y + b.y - a.y);
    expect(Math.abs(h.s!.shape!.bottom + 0.5)).toBeLessThan(0.1);
    expect(h.s!.shape!.top).toBe(1);
    // 上面を越える位置では高さ 0.01 m で止まる
    h.drag(g.vertical.x, g.vertical.y - 400);
    expect(h.s!.shape!.top - h.s!.shape!.bottom).toBeCloseTo(0.01, 9);
    h.input.up(g.vertical.x, g.vertical.y - 400, 1);
    expect(Math.round(h.s!.shape!.bottom * 1000) / 1000).toBe(h.s!.shape!.bottom);
  });
  it('b. 上面の取っ手は底面を越える位置で高さ 0.01 m で止まり、基準の点と向きと形を変えない', () => {
    const h = harness({ ...rectSession(), shape: { ...rectSession().shape!, orientationDeg: [0, 0, 30] } });
    const g = h.showGrip('top', 1);
    h.input.down(g.vertical.x, g.vertical.y, 0, LEFT);
    const shape = h.s!.shape!;
    const v1 = shape.vertices[1]!;
    const a = h.px(hideLocalToSite(shape, [v1[0], v1[1], 1]));
    const b = h.px(hideLocalToSite(shape, [v1[0], v1[1], -1]));
    h.drag(g.vertical.x + b.x - a.x, g.vertical.y + b.y - a.y);
    const s = h.s!.shape!;
    expect(s.top).toBeCloseTo(0.01, 9);
    expect(s.bottom).toBe(0);
    expect(s.origin).toEqual(rectSession().shape!.origin);
    expect(s.orientationDeg).toEqual([0, 0, 30]);
    expect(s.vertices).toEqual(rectSession().shape!.vertices);
  });
});

describe('UT-8684 回転の取っ手は箱の中心を通る局所 Z 軸のまわりに、押した時と今の面の交点の角だけ回し、0.1° に丸め、浅い視線と定まらない角は無視する', () => {
  it('a. 上面の隅の取っ手を回すと隅がカーソルを追う向きに回り、箱の中心と形は変わらない', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    expect(h.input.down(g.rotate.x, g.rotate.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('rotate');
    // 押した点の上面の交点から、その点を中心のまわりに 30° 回した点へ動かす
    const ray0 = h.deps.pickQuery(g.rotate.x, g.rotate.y)!.ray;
    const t0 = (1 - ray0.origin[2]) / ray0.direction[2];
    const p0: [number, number] = [ray0.origin[0] + ray0.direction[0] * t0, ray0.origin[1] + ray0.direction[1] * t0];
    const r = (30 * Math.PI) / 180;
    const p1 = h.px([p0[0] * Math.cos(r) - p0[1] * Math.sin(r), p0[0] * Math.sin(r) + p0[1] * Math.cos(r), 1]);
    h.drag(p1.x, p1.y);
    const s = h.s!.shape!;
    expect(s.orientationDeg[2]).toBeCloseTo(30, 1);
    expect(Math.round(s.orientationDeg[2] * 10) / 10).toBeCloseTo(s.orientationDeg[2], 9);
    expect(s.vertices).toEqual(rectSession().shape!.vertices);
    const c0 = hideBoxCenter(rectSession().shape!).site;
    hideBoxCenter(s).site.forEach((v, i) => expect(v).toBeCloseTo(c0[i]!, 6));
    h.input.up(p1.x, p1.y, 1);
    expect(h.input.dragging).toBe(false);
  });
  it('b. 押した時に交点が定まらなければ、最初に定まった移動の交点を基準にし、その移動では回さない', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    const real = h.deps.pickQuery;
    h.deps.pickQuery = () => null;
    expect(h.input.down(g.rotate.x, g.rotate.y, 0, LEFT)).toBe(true);
    h.deps.pickQuery = real;
    h.drag(g.rotate.x, g.rotate.y);
    expect(h.deps.setShape).not.toHaveBeenCalled();
    h.drag(g.rotate.x + 60, g.rotate.y);
    expect(h.s!.shape!.orientationDeg[2]).not.toBe(0);
  });
  it('c. 局所の視線と面の成す角が 10° 未満の移動は無視する(真横から見た面では回せない)', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    h.input.down(g.rotate.x, g.rotate.y, 0, LEFT);
    h.deps.pickQuery = (x, y) => ({ x, y, radius: PICK_RADIUS_PX, width: W, height: H, viewProjection: [], near: 0.1, ray: { origin: [0, -10, 2], direction: [0.2, 1, -Math.tan((9 * Math.PI) / 180)] }, focalPx: 1 });
    h.drag(g.rotate.x + 50, g.rotate.y);
    expect(h.deps.setShape).not.toHaveBeenCalled();
  });
  it('d. 傾けた立体は局所 Z 軸(向きの Z の列)のまわりに回り、局所 Z の向きは変わらない', () => {
    const shape = { ...rectSession().shape!, orientationDeg: [90, 0, 0] as Vec3 };
    const h = harness({ ...rectSession(), shape });
    const g = h.showGrip('top', 0);
    h.input.down(g.rotate.x, g.rotate.y, 0, LEFT);
    h.drag(g.rotate.x + 60, g.rotate.y + 30);
    const s = h.s!.shape!;
    expect(s.orientationDeg).not.toEqual([90, 0, 0]);
    const z0 = hideOrientationMatrix([90, 0, 0]);
    const z1 = hideOrientationMatrix(s.orientationDeg);
    for (const k of [2, 5, 8]) expect(z1[k]).toBeCloseTo(z0[k]!, 6);
  });
});

describe('UT-8685 層は取っ手を隅から画面で 30 px・58 px の所に紫と橙の丸で描き、結ぶ線・縁・矢印を重ね、載せた取っ手の縁を白くする', () => {
  const { camera } = makeCamera();
  const view = (over: Partial<HideHandleView> = {}): HideHandleView => ({ camera, heightPx: H, handles: [], markers: [], grip: null, plate: null, axes: null, ...over });
  const toPx = (v: Vector3) => {
    const q = v.clone().project(camera);
    return { x: ((q.x + 1) / 2) * W, y: ((1 - q.y) / 2) * H };
  };
  it('a〜c', () => {
    const layer = new HideHandleLayer(new Scene());
    const corner: Vec3 = [-1, -1, 1];
    const c = toPx(new Vector3(...corner));
    layer.update(view({ grip: { corner, direction: { x: 0.6, y: 0.8 }, hovered: null } }));
    expect(layer.probe().grips).toBe(2);
    const ms = layer.group.children.filter((o): o is Mesh => o instanceof Mesh && o.visible);
    const byColor = (hex: number) => ms.filter((m) => (m.material as MeshBasicMaterial).color.getHex() === hex);
    const v = byColor(HIDE_HANDLE_STYLE.verticalColor)[0]!;
    const r = byColor(HIDE_HANDLE_STYLE.rotateColor)[0]!;
    const vp = toPx(v.position);
    const rp = toPx(r.position);
    expect(vp.x - c.x).toBeCloseTo(18, 3);
    expect(vp.y - c.y).toBeCloseTo(24, 3);
    expect(rp.x - c.x).toBeCloseTo(0.6 * 58, 3);
    expect(rp.y - c.y).toBeCloseTo(0.8 * 58, 3);
    expect(v.renderOrder).toBe(OVERLAY_RENDER_ORDER + 4);
    const borders = byColor(HIDE_HANDLE_STYLE.gripBorderColor);
    expect(borders).toHaveLength(2);
    expect(borders.every((m) => m.renderOrder === OVERLAY_RENDER_ORDER + 5)).toBe(true);
    const stalk = byColor(HIDE_HANDLE_STYLE.stalkColor)[0]!;
    expect(stalk.renderOrder).toBe(OVERLAY_RENDER_ORDER + 1);
    expect(stalk.position.toArray()).toEqual(corner);
    const icons = byColor(HIDE_HANDLE_STYLE.edgeColor);
    expect(icons).toHaveLength(3);
    expect(icons.every((m) => m.renderOrder === OVERLAY_RENDER_ORDER + 6)).toBe(true);
    // b. 載せた取っ手は縁を白(太い輪)にする
    layer.update(view({ grip: { corner, direction: { x: 0.6, y: 0.8 }, hovered: 'rotate' } }));
    const ms2 = layer.group.children.filter((o): o is Mesh => o instanceof Mesh && o.visible);
    expect(ms2.filter((m) => (m.material as MeshBasicMaterial).color.getHex() === HIDE_HANDLE_STYLE.gripBorderColor)).toHaveLength(1);
    const white = ms2.filter((m) => (m.material as MeshBasicMaterial).color.getHex() === HIDE_HANDLE_STYLE.edgeColor && m.renderOrder === OVERLAY_RENDER_ORDER + 5);
    expect(white).toHaveLength(1);
    expect(toPx(white[0]!.position).x).toBeCloseTo(rp.x, 3);
    // c. 取っ手を外すと消え、カメラの後ろの隅は描かない
    layer.update(view());
    expect(layer.probe().grips).toBe(0);
    expect(layer.group.children.some((o) => o instanceof Mesh && o.visible)).toBe(false);
    layer.update(view({ grip: { corner: [0, -20, 20], direction: { x: 1, y: 0 }, hovered: null } }));
    expect(layer.probe().grips).toBe(0);
    layer.dispose();
  });
});

describe('UT-8686 上面のハンドルは上面の平面の上で形を変え、取っ手はほかのハンドルより先に取る', () => {
  it('a. 上面の隅のドラッグは上面の平面とカーソルの交点で、底面の同じ隅も一緒に動く', () => {
    const h = harness(rectSession());
    const c = h.px([1, 1, 1]);
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('corner');
    const t = h.px([1.5, 1.4, 1]);
    h.drag(t.x, t.y);
    const v = h.s!.shape!.vertices[2]!;
    expect(v[0]).toBeCloseTo(1.5, 3);
    expect(v[1]).toBeCloseTo(1.4, 3);
    expect([h.s!.shape!.bottom, h.s!.shape!.top]).toEqual([0, 1]);
  });
  it('b. 多角形の上面の頂点も同じ頂点を選んで動かし、上面の中点から頂点を足す', () => {
    const h = harness(polySession());
    const v = h.px([-1, 1, 1]);
    h.input.down(v.x, v.y, 0, LEFT);
    expect(h.s!.selected).toBe(3);
    const t = h.px([-1.4, 1.3, 1]);
    h.drag(t.x, t.y);
    expect(h.s!.shape!.vertices[3]![0]).toBeCloseTo(-1.4, 3);
    h.input.up(t.x, t.y, 1);
    const m = h.px([0, -1, 1]);
    h.input.down(m.x, m.y, 0, LEFT);
    const t2 = h.px([0, -1.5, 1]);
    h.drag(t2.x, t2.y);
    expect(h.s!.shape!.vertices).toHaveLength(5);
    expect(h.s!.shape!.vertices[1]![1]).toBeCloseTo(-1.5, 3);
  });
  it('c. 出ている取っ手がほかの隅のハンドルと重なる所では取っ手を取る', () => {
    const h = harness(rectSession());
    const g = h.showGrip('top', 0);
    const real = h.deps.project;
    // 上面の隅 1 を垂直変形の取っ手と同じ所に写す
    h.deps.project = (p) => (p[0] === 1 && p[1] === -1 && p[2] === 1 ? { x: g.vertical.x, y: g.vertical.y } : real(p));
    expect(h.input.down(g.vertical.x, g.vertical.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('vertical');
  });
});

describe('UT-8702 移動のモードのギズモに添える水平の回転(§62.17.4)', () => {
  it('1. 口 moveWithRotate が真なら移動のモードのギズモに円弧を添え、回転のモードと口を省いたときは添えない', () => {
    const h = harness(setMode(rectSession(), 'move'));
    h.input.prepareFrame();
    expect(h.gizmo.moveWithRotate).toBe(false);
    Object.assign(h.deps, { moveWithRotate: () => true });
    h.input.prepareFrame();
    expect(h.gizmo.moveWithRotate).toBe(true);
    expect(h.gizmo.buildsMoveWithRotate).toBe(true);
    expect(gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).map((g) => g.name)).toContain('arc');
    h.s = setMode(h.s!, 'rotate');
    h.input.prepareFrame();
    expect(h.gizmo.mode).toBe('rotate');
    expect(h.gizmo.buildsMoveWithRotate).toBe(false);
  });

  it('2. 円弧のドラッグは移動のモードのまま回転として写し、箱の中心を通る軸のまわりに 0.1° に丸めて回し、代理はモデル原点に置き直す', () => {
    const base = setSpace(setMode(rectSession(), 'move'), 'site');
    const tilted = withShape(base, { ...base.shape!, orientationDeg: [90, 0, 0] }, null);
    const h = harness(tilted);
    Object.assign(h.deps, { moveWithRotate: () => true });
    h.input.prepareFrame();
    const shape0 = h.s!.shape!;
    const arc = gizmoProbeHandles(h.gizmo, (p) => h.deps.project(p)).find((g) => g.name === 'arc')!;
    expect(h.input.down(arc.x, arc.y, 0, LEFT)).toBe(true);
    expect(h.input.dragKind).toBe('gizmo');
    h.input.proxy.quaternion.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (12.34 * Math.PI) / 180));
    h.gizmo.onChange!();
    const expected = rotateHideAbout(shape0, [0, 0, 1], 12.34);
    expect(h.s!.shape).toEqual(expected);
    nearAll(hideBoxCenter(h.s!.shape!).site, hideBoxCenter(shape0).site, 1e-6);
    nearAll(h.input.proxy.position.toArray(), hideModelOrigin(expected).site, 1e-9);
    expect(h.s!.mode).toBe('move');
    // Esc で押した時の形へ戻る。
    expect(h.input.key('Escape')).toBe(true);
    expect(h.deps.setShape).toHaveBeenLastCalledWith(shape0, null);
  });
});

describe('UT-8827 2D フロアマップのドラッグの間(mapDragging が真)は押下を取らず、描く前に隅の取っ手を消す(§62.27.4)', () => {
  it('a. 取っ手を出した後に地図のドラッグが始まると消え、隅の押下も取らない', () => {
    const h = harness(rectSession());
    let mapDragging = false;
    Object.assign(h.deps, { mapDragging: () => mapDragging });
    h.showGrip('bottom', 0);
    expect(h.input.grip).not.toBeNull();
    mapDragging = true;
    h.input.prepareFrame();
    expect(h.input.grip).toBeNull();
    const shape = h.s!.shape!;
    const c = h.px(hideLocalToSite(shape, [shape.vertices[0]![0], shape.vertices[0]![1], shape.bottom]));
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(false);
    mapDragging = false;
    expect(h.input.down(c.x, c.y, 0, LEFT)).toBe(true);
  });
});

describe('UT-8884 置く前のクリックは押した点と面の法線で place する: 点群は fitPlaneAt の法線(当てはまらなければ null)、パノラマの面は持っている法線(詳細設計 §62.18・§62.25.11)', () => {
  it('a〜c', () => {
    // a. 点群の当たりは fitPlaneAt を当たりの点で呼び、その法線で置く
    const wall: PickHit = { point: [50, 64, 1.5], depth: 1, source: 'cloud' };
    const h = harness(startCreateSession('N', null), { hit: wall, cloudHit: wall });
    vi.mocked(fitPlaneAt).mockClear();
    vi.mocked(fitPlaneAt).mockReturnValueOnce({ normal: [1, 0, 0], used: 20, ratio: 0 });
    h.input.click(10, 10, 0, LEFT);
    expect(fitPlaneAt).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fitPlaneAt).mock.calls[0]![2]).toEqual([50, 64, 1.5]);
    expect(h.deps.place).toHaveBeenCalledWith([50, 64, 1.5], [1, 0, 0]);
    // b. 当てはまらなければ法線なし(知らせは出さない)
    const h2 = harness(startCreateSession('N', null), { hit: wall, cloudHit: wall });
    vi.mocked(fitPlaneAt).mockReturnValueOnce({ normal: null, used: 3, ratio: null });
    h2.input.click(10, 10, 0, LEFT);
    expect(h2.deps.place).toHaveBeenCalledWith([50, 64, 1.5], null);
    expect(h2.deps.planeFitFailed).not.toHaveBeenCalled();
    // c. パノラマの面の当たりは持っている法線で置き、fitPlaneAt を呼ばない。法線を持たなければ null
    const h3 = harness(startCreateSession('N', null));
    h3.ground = { pick: vi.fn((): PickHit => ({ point: [1, 2, 3], depth: 1, source: 'pano', normal: [0, -1, 0] })) };
    vi.mocked(fitPlaneAt).mockClear();
    h3.input.click(10, 10, 0, LEFT);
    expect(h3.deps.place).toHaveBeenCalledWith([1, 2, 3], [0, -1, 0]);
    expect(fitPlaneAt).not.toHaveBeenCalled();
    const h4 = harness(startCreateSession('N', null));
    h4.ground = { pick: vi.fn((): PickHit => ({ point: [1, 2, 3], depth: 1, source: 'pano' })) };
    h4.input.click(10, 10, 0, LEFT);
    expect(h4.deps.place).toHaveBeenCalledWith([1, 2, 3], null);
  });
});

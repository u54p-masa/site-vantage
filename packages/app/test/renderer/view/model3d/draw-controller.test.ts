// draw-controller.ts(詳細設計 §69.5、機能設計 §69.5)。偽のカメラ(実物の CloudCamera)・床を拾う偽の口・層の偽で、押下・クリック・キー・ドラッグの流れを試す。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../../src/shared/node-box.ts';
import { type CloudCamera, projectToScreen, screenRay } from '../../../../src/renderer/view/cloud-camera.ts';
import type { ClaimPress } from '../../../../src/renderer/view/cloud-navigator.ts';
import { DRAW_LOOK_DELAY_PX, DrawController, type DrawControllerDeps } from '../../../../src/renderer/view/model3d/draw-controller.ts';
import { horizontalFrame, toWorld } from '../../../../src/renderer/view/model3d/draw-geometry.ts';
import type { DrawLayerView } from '../../../../src/renderer/view/model3d/draw-layer.ts';
import type { DrawReject, DrawState } from '../../../../src/renderer/view/model3d/draw-session.ts';
import type { PickHit } from '../../../../src/renderer/view/pick.ts';

const W = 800;
const H = 600;
/** 床(z = 0)を斜め上から見るカメラ。 */
const CAM: CloudCamera = { position: [0, -10, 6], yaw: 90, pitch: -30, fov: 60 };
const LEFT: ClaimPress = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 1 };

/** 床の点の画面の px。 */
function px(p: Vec3): { x: number; y: number } {
  const q = projectToScreen(CAM, p, W, H);
  return { x: q.x, y: q.y };
}

/** 床(z = 0)を拾う偽(floor が偽なら何も拾わない)。 */
function harness(options: { floor?: boolean; normal?: Vec3 | null; hitAt?: (x: number, y: number) => PickHit | null } = {}) {
  const updates: (DrawLayerView | null)[] = [];
  const changes: { state: DrawState | null; reject: DrawReject | null }[] = [];
  const floorHit = (x: number, y: number): PickHit | null => {
    if (options.floor === false) return null;
    const r = screenRay(CAM, x, y, W, H);
    const t = -r.origin[2] / r.dir[2];
    return t > 0 ? { point: [r.origin[0] + r.dir[0] * t, r.origin[1] + r.dir[1] * t, 0], depth: t, source: 'cloud' } : null;
  };
  const normalAt = vi.fn<DrawControllerDeps['normalAt']>(() => options.normal ?? null);
  const deps: DrawControllerDeps = {
    camera: () => CAM,
    size: () => ({ width: W, height: H }),
    pickAt: (x, y) => (options.hitAt ?? floorHit)(x, y),
    normalAt,
    layer: { update: (v) => void updates.push(v) },
    requestRender: vi.fn(),
    changed: (state, reject) => void changes.push({ state, reject }),
    cursorChanged: vi.fn(),
  };
  const c = new DrawController(deps);
  const last = (): { state: DrawState | null; reject: DrawReject | null } => changes[changes.length - 1]!;
  const clickAt = (p: Vec3, time: number): void => {
    const s = px(p);
    expect(c.down(s.x, s.y, time, LEFT)).toBe(false);
    c.click(s.x, s.y, time, LEFT);
  };
  return { c, deps, updates, changes, last, clickAt, normalAt };
}

describe('UT-7630 多角形: 押下は取らずクリックで頂点を置き(最初は拾った点の水平面)、ダブルクリック・Enter で閉じ、Backspace・Escape で戻す', () => {
  it('置いて閉じる', () => {
    const h = harness();
    h.c.start('polygon');
    expect(h.c.lookDelayPx()).toBe(DRAW_LOOK_DELAY_PX);
    h.clickAt([0, 0, 0], 0);
    const first = h.last().state!;
    expect(first.frame?.n).toEqual([0, 0, 1]);
    expect(first.points[0]![0]).toBeCloseTo(0, 6);
    h.clickAt([2, 0, 0], 1000);
    h.clickAt([2, 2, 0], 2000);
    expect(h.c.key('Enter')).toBe(true);
    const closed = h.last().state!;
    expect(closed.closed).toBe(true);
    expect(closed.points).toHaveLength(3);
    expect(closed.points[1]![0]).toBeCloseTo(2, 6);
    expect(closed.points[2]![1]).toBeCloseTo(2, 6);
  });
  it('ダブルクリックで閉じる・最初の頂点の近くで閉じる', () => {
    const h = harness();
    h.c.start('polygon');
    h.clickAt([0, 0, 0], 0);
    h.clickAt([2, 0, 0], 1000);
    h.clickAt([2, 2, 0], 2000);
    h.clickAt([2, 2, 0], 2100);
    expect(h.last().state?.closed).toBe(true);
    const g = harness();
    g.c.start('polygon');
    g.clickAt([0, 0, 0], 0);
    g.clickAt([2, 0, 0], 1000);
    g.clickAt([2, 2, 0], 2000);
    g.clickAt([0.01, 0.01, 0], 3000);
    expect(g.last().state?.closed).toBe(true);
    expect(g.last().state?.points).toHaveLength(3);
  });
  it('点の無い所・交わる位置は理由を返し、Backspace は最後の頂点、Escape は全部を捨てる', () => {
    const none = harness({ floor: false });
    none.c.start('polygon');
    none.clickAt([0, 0, 0], 0);
    expect(none.last().reject).toBe('noPoint');
    const h = harness();
    h.c.start('polygon');
    h.clickAt([0, 0, 0], 0);
    h.clickAt([2, 0, 0], 1000);
    h.clickAt([2, 2, 0], 2000);
    h.clickAt([1, -1, 0], 3000);
    expect(h.last().reject).toBe('selfIntersect');
    expect(h.c.key('Backspace')).toBe(true);
    expect(h.last().state?.points).toHaveLength(2);
    expect(h.c.key('Escape')).toBe(true);
    expect(h.last().state?.points).toEqual([]);
    expect(h.c.key('Escape')).toBe(false);
  });
  it('描画の間でなければ何も取らない・修飾キーや右の押下は取らない', () => {
    const h = harness();
    expect(h.c.down(10, 10, 0, LEFT)).toBe(false);
    expect(h.c.key('Enter')).toBe(false);
    expect(h.c.lookDelayPx()).toBe(0);
    expect(h.c.cursor()).toBe('');
    h.c.start('rect');
    expect(h.c.down(10, 10, 0, { ...LEFT, button: 2 })).toBe(false);
    expect(h.c.down(10, 10, 0, { ...LEFT, alt: true })).toBe(false);
    expect(h.c.down(10, 10, 0, { ...LEFT, shift: true })).toBe(false);
    expect(h.c.cursor()).toBe('crosshair');
  });
});

describe('UT-7631 矩形: 左の押下を取り、ドラッグか 2 回のクリックで置く。点の無い押下は noPoint を返して取る', () => {
  it('ドラッグ', () => {
    const h = harness();
    h.c.start('rect');
    const a = px([0, 0, 0]);
    const b = px([1, 2, 0]);
    expect(h.c.down(a.x, a.y, 0, LEFT)).toBe(true);
    h.c.move(b.x, b.y);
    h.c.up(b.x, b.y, 10);
    const s = h.last().state!;
    expect(s.closed).toBe(true);
    expect(s.points[2]![0]).toBeCloseTo(1, 6);
    expect(s.points[2]![1]).toBeCloseTo(2, 6);
  });
  it('2 回のクリック(2 回目が小さすぎれば待つ)', () => {
    const h = harness();
    h.c.start('rect');
    const a = px([0, 0, 0]);
    h.c.down(a.x, a.y, 0, LEFT);
    h.c.up(a.x + 1, a.y, 1);
    expect(h.last().state?.rect?.pressed).toBe(false);
    const tiny = px([0.01, 1, 0]);
    expect(h.c.down(tiny.x, tiny.y, 2, LEFT)).toBe(true);
    h.c.up(tiny.x, tiny.y, 3);
    expect(h.last().reject).toBe('tooSmall');
    const b = px([-1, 1, 0]);
    h.c.down(b.x, b.y, 4, LEFT);
    h.c.up(b.x, b.y, 5);
    expect(h.last().state?.closed).toBe(true);
    expect(h.c.key('Escape')).toBe(false);
  });
  it('点の無い押下・Escape で 1 つ目の角を捨てる', () => {
    const none = harness({ floor: false });
    none.c.start('rect');
    expect(none.c.down(400, 300, 0, LEFT)).toBe(true);
    expect(none.last().reject).toBe('noPoint');
    const h = harness();
    h.c.start('rect');
    const a = px([0, 0, 0]);
    h.c.down(a.x, a.y, 0, LEFT);
    h.c.up(a.x, a.y, 1);
    expect(h.c.key('Escape')).toBe(true);
    expect(h.last().state?.rect).toBeNull();
  });
});

describe('UT-7632 取っ手のドラッグ: 頂点は面の上で動き、交われば離した時に戻して selfIntersect。高さは鉛直の直線で決まる。Escape で押した時へ戻す。垂直は当たりの法線で面を決める', () => {
  const square = (): ReturnType<typeof harness> => {
    const h = harness();
    h.c.start('polygon');
    h.clickAt([0, 0, 0], 0);
    h.clickAt([2, 0, 0], 1000);
    h.clickAt([2, 2, 0], 2000);
    h.clickAt([0, 2, 0], 3000);
    h.c.key('Enter');
    return h;
  };
  it('頂点', () => {
    const h = square();
    const v = px([2, 2, 0]);
    expect(h.c.down(v.x, v.y, 0, LEFT)).toBe(true);
    expect(h.c.cursor()).toBe('grabbing');
    const to = px([3, 3, 0]);
    h.c.move(to.x, to.y);
    h.c.up(to.x, to.y, 1);
    expect(h.last().state?.points[2]![0]).toBeCloseTo(3, 5);
    expect(h.last().reject).toBeNull();
    const v2 = px([3, 3, 0]);
    h.c.down(v2.x, v2.y, 2, LEFT);
    const bad = px([1, -1, 0]);
    h.c.move(bad.x, bad.y);
    h.c.up(bad.x, bad.y, 3);
    expect(h.last().reject).toBe('selfIntersect');
    expect(h.last().state?.points[2]![0]).toBeCloseTo(3, 5);
  });
  it('高さと Escape', () => {
    const h = square();
    const top = px([1, 1, 1]);
    expect(h.c.down(top.x, top.y, 0, LEFT)).toBe(true);
    expect(h.c.cursor()).toBe('ns-resize');
    // 重心の鉛直線の上の z = 2.5 の点の画面の位置へ動かす。
    const up = px([1, 1, 2.5]);
    h.c.move(up.x, up.y);
    expect(h.last().state?.height).toBeCloseTo(2.5, 2);
    expect(h.c.key('Escape')).toBe(true);
    expect(h.last().state?.height).toBe(1);
  });
  it('垂直の面', () => {
    const wall = (x: number, y: number): PickHit | null => {
      const r = screenRay(CAM, x, y, W, H);
      const t = (3 - r.origin[1]) / r.dir[1];
      return { point: [r.origin[0] + r.dir[0] * t, 3, r.origin[2] + r.dir[2] * t], depth: t, source: 'mesh', normal: [0, -1, 0] };
    };
    const h = harness({ hitAt: wall, normal: [0, -1, 0] });
    h.c.start('polygon');
    h.c.setOrientation('vertical');
    expect(h.last().state?.height).toBe(0.2);
    h.clickAt([0, 3, 1], 0);
    expect(h.normalAt).toHaveBeenCalledTimes(1);
    const f = h.last().state!.frame!;
    expect(f.n[1]).toBeCloseTo(-1, 6);
    expect(f.v).toEqual([0, 0, 1]);
    h.c.setOrientation('horizontal');
    expect(h.last().state?.orientation).toBe('vertical');
  });
});

describe('UT-7633 描く前の層の中身・止めると層を消す・パネルの操作(高さ・閉じる・描き直す・頂点を消す)', () => {
  it('流れ', () => {
    const h = harness();
    h.c.prepareFrame();
    expect(h.updates.pop()).toBeNull();
    h.c.start('polygon');
    h.clickAt([0, 0, 0], 0);
    const v = px([1, 0, 0]);
    h.c.hover(v.x, v.y);
    h.c.prepareFrame();
    const view = h.updates.pop()!;
    expect(view.closed).toBe(false);
    expect(view.placed).toHaveLength(1);
    expect(view.figure.dashed).toHaveLength(1);
    expect(h.c.setHeight(3)).toBe(true);
    expect(h.c.setHeight(-1)).toBe(false);
    h.clickAt([2, 0, 0], 1000);
    h.clickAt([2, 2, 0], 2000);
    h.clickAt([0, 2, 0], 3000);
    h.c.close();
    expect(h.last().state?.closed).toBe(true);
    h.c.prepareFrame();
    const ready = h.updates.pop()!;
    expect(ready.handles.filter((x) => x.kind === 'vertex')).toHaveLength(4);
    expect(ready.height).toBe(3);
    h.c.removeVertex(0);
    expect(h.last().state?.points).toHaveLength(3);
    h.c.removeVertex(0);
    expect(h.last().reject).toBe('minVertices');
    h.c.clear();
    expect(h.last().state?.points).toEqual([]);
    h.c.stop();
    expect(h.last().state).toBeNull();
    expect(h.updates.pop()).toBeNull();
    expect(h.c.state).toBeNull();
  });
  it('編集で始めると形が決まった状態で、取っ手がモデルの向きに置かれる', () => {
    const h = harness();
    h.c.startEdit('rec', { shape: 'rect', orientation: 'horizontal', points: [[-1, -1], [1, -1], [1, 1], [-1, 1]], height: 1 }, horizontalFrame([5, 5, 0]), { x: 1, y: 1, z: 1 });
    expect(h.last().state).toMatchObject({ closed: true, editId: 'rec' });
    h.c.prepareFrame();
    const view = h.updates.pop()!;
    const corner = view.handles.find((x) => x.kind === 'corner' && x.index === 2)!;
    expect(corner.at).toEqual(toWorld(horizontalFrame([5, 5, 0]), [1, 1]));
  });
});

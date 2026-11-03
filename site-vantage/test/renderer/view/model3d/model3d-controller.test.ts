// Model3dController(詳細設計 §14.6.3・§14.6.4・§14.7、機能設計 §13.11・§13.18.4)。実物の SiteViewController・Model3dLayer・Model3dSceneService を WebGL の無い Scene で組み、
// 押下は CloudNavigator から持ち手の列を通して送る。計測の持ち手はこのブランチに無いので、実物の口 PointerClaim の形の記録係を置く。
import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { PointerClaim } from '../../../../src/renderer/view/cloud-navigator.ts';
import type { Model3dCanvas, Model3dWindow } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { FOCUS_FALLBACK_RADIUS_M } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { rowFromRecord } from '../../../../src/renderer/services/model3d-scene.service.ts';
import { model3dHarness, nodeOf, record } from './input-fakes.ts';

/** 計測の持ち手の形の記録係(claim を返すかを試験が決める)。 */
function measureClaim() {
  let claims = false;
  const claim: PointerClaim = {
    down: vi.fn<PointerClaim['down']>(() => (claims ? 'claim' : 'pass')),
    move: vi.fn<PointerClaim['move']>(),
    up: vi.fn<PointerClaim['up']>(),
    cancel: vi.fn<PointerClaim['cancel']>(),
    hover: vi.fn<PointerClaim['hover']>(),
    click: vi.fn<PointerClaim['click']>(),
    key: vi.fn<PointerClaim['key']>(() => false),
    lookDelayPx: vi.fn<PointerClaim['lookDelayPx']>(() => 0),
  };
  return { claim, setClaims: (v: boolean) => (claims = v) };
}

/** 捕まえを記録する canvas と window(実物の EventTarget の上)。 */
function targets() {
  const captured = new Set<number>();
  const canvasTarget = new EventTarget();
  const canvas: Model3dCanvas = {
    setPointerCapture: vi.fn((id: number) => void captured.add(id)),
    releasePointerCapture: vi.fn((id: number) => void captured.delete(id)),
    hasPointerCapture: (id: number) => captured.has(id),
    addEventListener: canvasTarget.addEventListener.bind(canvasTarget) as Model3dCanvas['addEventListener'],
    removeEventListener: canvasTarget.removeEventListener.bind(canvasTarget) as Model3dCanvas['removeEventListener'],
  };
  const winTarget = new EventTarget();
  const win: Model3dWindow = {
    addEventListener: winTarget.addEventListener.bind(winTarget) as Model3dWindow['addEventListener'],
    removeEventListener: winTarget.removeEventListener.bind(winTarget) as Model3dWindow['removeEventListener'],
  };
  return { canvas, win, captured, fire: (t: 'canvas' | 'win', type: string) => (t === 'canvas' ? canvasTarget : winTarget).dispatchEvent(new Event(type)) };
}

/** ギズモの Z のハンドルの画面の px。 */
function zHandle(h: ReturnType<typeof model3dHarness>): { x: number; y: number } {
  h.controller.beforeRender();
  const g = h.controller.gizmo.root;
  return h.site.projectPoint(g.position.clone().add(new Vector3(0, 0, 0.3 * g.scale.x)).toArray())!;
}

describe('Model3dController', () => {
  it('UT-1480 SiteViewController は持ち手を 3D モデルの先・計測・3D モデルの後の順に並べる', () => {
    const measure = measureClaim();
    const h = model3dHarness({ pointerClaims: [measure.claim] });
    // 1. 並びが [3D モデルの先, 計測, 3D モデルの後]。
    expect(h.site.pointerClaims).toEqual([h.controller.before, measure.claim, h.controller.after]);
    h.addModel('M', [0, 10, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');

    // 2. ギズモに当たる左は計測に届かない。
    const handle = zHandle(h);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 1);
    expect(h.controller.state.mode).toBe('gizmo');
    expect(measure.claim.down).not.toHaveBeenCalled();
    h.site.navigator.up(handle.x, handle.y);
    expect(h.controller.state.mode).toBe('idle');

    // 3. 計測が取った押下は 3D モデルの後に届かない(選択にならない)。
    measure.setClaims(true);
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(measure.claim.down).toHaveBeenCalledTimes(1);
    expect(measure.claim.up).toHaveBeenCalledTimes(1);
    expect(h.scene.selectedId()).toBe('N');

    // 計測が渡せば、3D モデルの後が選択にする。
    measure.setClaims(false);
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(measure.claim.click).toHaveBeenCalledTimes(1);
    expect(h.scene.selectedId()).toBe('M');

    // 外すと列から抜ける。
    h.offModel3d();
    expect(h.site.pointerClaims).toEqual([measure.claim]);
  });

  it('UT-1482 コントローラは命令をギズモ・拾う口・場面の呼び出しに替え、捕まえと 5 秒の時計を扱う', () => {
    const cloud = [nodeOf([[0, 5, 0]])];
    const h = model3dHarness({ drawn: () => cloud });
    const t = targets();
    h.controller.attach(t.canvas, t.win);
    h.addModel('M', [0, 7, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');

    // 1. ギズモの間は捕まえ、離すと外れる。動かせば確定して場面へ写す。
    const handle = zHandle(h);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 9);
    expect(t.canvas.setPointerCapture).toHaveBeenCalledWith(9);
    h.site.navigator.move(handle.x, handle.y - 10);
    h.site.navigator.up(handle.x, handle.y - 10);
    expect(t.canvas.releasePointerCapture).toHaveBeenCalledWith(9);
    expect(t.captured.size).toBe(0);
    expect(h.scene.row('N')!.dirty).toBe(true);
    expect(h.scene.row('N')!.working.position.z).toBeGreaterThan(0);
    // lostpointercapture はギズモのドラッグを取り消す(押した時の変形へ戻す)。
    const before = h.layer.get('N')!.outer.position.clone();
    const handle2 = zHandle(h);
    h.site.navigator.down(handle2.x, handle2.y, 0, {}, 3);
    h.site.navigator.move(handle2.x, handle2.y - 10);
    expect(h.layer.get('N')!.outer.position.equals(before)).toBe(false);
    t.fire('canvas', 'lostpointercapture');
    expect(h.controller.state.mode).toBe('idle');
    expect(h.layer.get('N')!.outer.position.equals(before)).toBe(true);
    h.site.navigator.up(handle2.x, handle2.y - 10);

    // 2. 再配置の Ctrl + 左は 5 秒の時計を置き、時間切れで状態を残さず捕まえを外す。
    h.scene.setMode('relocate');
    h.site.navigator.down(150, 150, 0, { ctrl: true }, 4);
    expect(h.controller.state.mode).toBe('relocateHold');
    expect(t.captured.has(4)).toBe(true);
    expect(h.timers.map((x) => x.ms)).toContain(5_000);
    h.fireTimers();
    expect(h.controller.state.mode).toBe('idle');
    expect(t.captured.size).toBe(0);
    // window の blur も取り消し。
    h.site.navigator.down(150, 150, 0, { ctrl: true }, 4);
    t.fire('win', 'blur');
    expect(h.controller.state.mode).toBe('idle');
    expect(h.timers.every((x) => x.cancelled)).toBe(true);
    h.site.navigator.cancel();
    h.scene.setMode('move');

    // 3. selectAt はメッシュだけに問い、メニューは点群とメッシュの近いほうに問う。
    h.scene.select(null);
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(h.scene.selectedId()).toBe('M');
    h.site.navigator.down(100, 100, 2, {}, 1);
    h.site.navigator.up(100, 100);
    expect(h.events.openMenu).toHaveBeenCalledTimes(1);
    const [x, y, hit] = h.events.openMenu.mock.calls[0]!;
    expect([x, y]).toEqual([100, 100]);
    expect(hit.source).toBe('cloud');
    expect(hit.depth).toBeCloseTo(5, 6);
    // メニューの Escape は計測より先に受ける。
    h.settings.menuOpen = true;
    expect(h.controller.before.key('Escape')).toBe(true);
    expect(h.events.closeMenu).toHaveBeenCalledTimes(1);

    // 4. 処理中の行にはギズモを出さない。
    h.scene.select('N');
    h.controller.beforeRender();
    expect(h.controller.gizmo.root.visible).toBe(true);
    h.scene.busyTargets.set(new Set(['N']));
    h.controller.beforeRender();
    expect(h.controller.gizmo.root.visible).toBe(false);
    expect(h.controller.gizmo.target).toBeNull();
    h.scene.busyTargets.set(new Set());
    h.controller.beforeRender();
    expect(h.controller.gizmo.root.visible).toBe(true);
    h.controller.dispose();
  });

  it('UT-1471 計測の道具を選んでいる間はコントローラがギズモを隠し、外すと戻す', () => {
    const h = model3dHarness();
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const handle = zHandle(h);
    expect(h.controller.gizmo.root.visible).toBe(true);
    h.settings.measureTool = true;
    h.controller.beforeRender();
    expect(h.controller.gizmo.root.visible).toBe(false);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 1);
    expect(h.controller.state.mode).toBe('pending');
    h.site.navigator.up(handle.x, handle.y);
    h.settings.measureTool = false;
    h.controller.beforeRender();
    expect(h.controller.gizmo.root.visible).toBe(true);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 1);
    expect(h.controller.state.mode).toBe('gizmo');
  });

  it('UT-1478 左の押下を pass するとき、表示中のモデルがあれば持ち手の lookDelayPx を 3 にする', () => {
    const h = model3dHarness();
    h.site.navigator.down(10, 10, 0, {});
    expect(h.controller.before.lookDelayPx()).toBe(0);
    h.site.navigator.up(10, 10);
    h.addModel('M', [30, 10, 0]);
    h.site.navigator.down(10, 10, 0, {});
    expect(h.controller.before.lookDelayPx()).toBe(3);
    // 3 px ちょうどでは向きを変えない。
    const cam = h.site.navigator.camera;
    h.site.navigator.move(13, 10);
    expect(h.site.navigator.camera).toBe(cam);
    h.site.navigator.up(13, 10);
    h.site.navigator.down(10, 10, 2, {});
    expect(h.controller.before.lookDelayPx()).toBe(3);
  });

  it('UT-1485 選択はメッシュの源だけに問い、点群に隠れていても当たる', () => {
    const h = model3dHarness({ drawn: () => [nodeOf([[0, 5, 0]])] });
    h.addModel('M', [0, 7, 0]);
    h.addModel('N', [30, 10, 0]);
    h.scene.select('N');
    h.site.navigator.down(100, 100, 0, {});
    h.site.navigator.up(100, 100);
    expect(h.scene.selectedId()).toBe('M');
    // 何にも当たらない位置では選択を変えない。
    h.site.navigator.down(5, 5, 0, {});
    h.site.navigator.up(5, 5);
    expect(h.scene.selectedId()).toBe('M');
  });

  it('UT-1446 モデルへ視点を移すは箱の外接球か、記録の位置と半径 2 m を渡す', () => {
    const h = model3dHarness();
    const fit = vi.spyOn(h.site, 'fitSphere');
    // a. 読み込み済み(表示中)のモデル: 箱 (1 × 1 × 1、中心 (4, 20, 1)) の外接球。
    h.addModel('A', [4, 20, 1]);
    const yaw = h.site.navigator.camera!.yaw;
    h.controller.focusModel('A');
    const [center, radius] = fit.mock.calls[0]!;
    center.forEach((c, i) => expect(c).toBeCloseTo([4, 20, 1][i]!, 6));
    expect(radius).toBeCloseTo(Math.sqrt(3) / 2, 6);
    // 向きを保って視点を移す。
    expect(h.site.navigator.camera!.yaw).toBe(yaw);
    // b. 読み込む前のモデル(層に無い): 記録の位置と半径 2 m。
    h.scene.upsertRow({ ...rowFromRecord({ id: 'B', version: 'v', content: record('B', [7, 8, 9]), writable: true }), visible: true });
    h.controller.focusModel('B');
    expect(fit.mock.calls[1]).toEqual([[7, 8, 9], FOCUS_FALLBACK_RADIUS_M]);
    expect(FOCUS_FALLBACK_RADIUS_M).toBe(2);
    // c. 非表示のモデル(読み込み済み): 記録の位置と半径 2 m。
    h.addModel('C', [-3, 6, 2], undefined, { visible: false });
    h.controller.focusModel('C');
    expect(fit.mock.calls[2]).toEqual([[-3, 6, 2], 2]);
    // 無い ID は何もしない。
    h.controller.focusModel('none');
    expect(fit).toHaveBeenCalledTimes(3);
  });

  it('遠平面はサイトの箱とモデルの箱の和を使い、変形の確定で求め直す(詳細設計 §14.6.4)', () => {
    const h = model3dHarness();
    const farSiteOnly = h.site.camera.far;
    h.addModel('Far', [0, 500, 0]);
    expect(h.site.camera.far).toBeGreaterThan(500);
    expect(h.site.camera.far).toBeGreaterThan(farSiteOnly);
    h.offModel3d();
    expect(h.site.camera.far).toBeCloseTo(farSiteOnly, 9);
  });
});

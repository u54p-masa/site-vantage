// Model3dController(詳細設計 §14.6.3・§14.6.4・§14.7、機能設計 §13.11・§13.18.4)。実物の SiteViewController・Model3dLayer・Model3dSceneService を WebGL の無い Scene で組み、
// 押下は CloudNavigator から持ち手の列を通して送る。計測の持ち手は並びと取り合いだけを見るので、実物の口 PointerClaim の形の記録係を計測の位置(他の持ち手)に置く。
import { Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import type { PointerClaim } from '../../../../src/renderer/view/cloud-navigator.ts';
import type { Model3dCanvas, Model3dWindow } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { FOCUS_FALLBACK_RADIUS_M } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { rowFromRecord } from '../../../../src/renderer/services/model3d-scene.service.ts';
import URDFLoader from 'urdf-loader';
import { model3dHarness, nodeOf, record } from './input-fakes.ts';
import { installDomParser } from './model3d-fakes.ts';

/** 計測の持ち手の形の記録係(claim を返すかを試験が決める)。 */
function measureClaim() {
  let claims = false;
  const claim: PointerClaim = {
    down: vi.fn<PointerClaim['down']>(() => claims),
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
  it('UT-1480 SiteViewController は持ち手を 3D モデルの先・クロップの取っ手・計測・3D モデルの後の順に並べる', () => {
    const measure = measureClaim();
    const h = model3dHarness({ pointerClaims: [measure.claim] });
    // 1. 並びが [3D モデルの先(カーソルを当て直す包み), クロップの取っ手, 計測, 3D モデルの後]。
    expect(h.site.pointerClaims.slice(1)).toEqual([h.site.crop, measure.claim, h.controller.after]);
    expect(h.site.pointerClaims[0]!.lookDelayPx()).toBe(h.controller.before.lookDelayPx());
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
    expect(h.site.pointerClaims).toEqual([h.site.crop, measure.claim]);
  });

  it('UT-1531 ギズモのハンドルの上は grab、ドラッグの間は grabbing を canvas に当てる(クロップの取っ手と同じ段)', () => {
    const h = model3dHarness();
    const style = { cursor: '' };
    const canvasTarget = new EventTarget();
    const canvas = {
      style,
      addEventListener: canvasTarget.addEventListener.bind(canvasTarget),
      removeEventListener: canvasTarget.removeEventListener.bind(canvasTarget),
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture: () => undefined,
    } as unknown as Parameters<typeof h.site.attach>[0];
    const winTarget = new EventTarget();
    h.site.attach(canvas, { addEventListener: winTarget.addEventListener.bind(winTarget), removeEventListener: winTarget.removeEventListener.bind(winTarget) } as unknown as Parameters<typeof h.site.attach>[1]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const handle = zHandle(h);
    h.site.navigator.move(handle.x, handle.y);
    expect(style.cursor).toBe('grab');
    h.site.navigator.down(handle.x, handle.y, 0, {}, 1);
    expect(style.cursor).toBe('grabbing');
    h.site.navigator.up(handle.x, handle.y);
    expect(style.cursor).toBe('grab');
    h.site.navigator.move(1, 1);
    expect(style.cursor).toBe('');
  });

  it('UT-1532 POI の印と 3D モデルが重なる位置のクリックは POI を選び、3D モデルを選ばない', () => {
    const h = model3dHarness();
    const poi = vi.fn();
    h.site.onPoiPointer(poi);
    h.addModel('M', [0, 10, 0]);
    // 1. 印(0, 9.4, 0)は画面の中心でモデルの手前に重なる。押して離すと POI のクリックになり、モデルは選ばない。
    h.site.setPois([{ id: 7, location: [0, 9.4, 0], importance: 0, iconId: null }]);
    h.site.navigator.press(100, 100, 0, false);
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    h.site.navigator.release(100, 100);
    expect(poi).toHaveBeenCalledWith({ kind: 'click', id: 7 });
    expect(h.scene.selectedId()).toBeNull();
    // 2. 印が無い位置(印を外した後)のクリックはモデルを選ぶ。
    h.site.setPois([]);
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(h.scene.selectedId()).toBe('M');
  });

  it('UT-1533 取らなかった押下の pointercancel は調停の pending を消し、クリックにしない', () => {
    const h = model3dHarness();
    h.addModel('M', [0, 10, 0]);
    // 1. モデルの上の左の押下は pass して pending。pointercancel(navigator.cancel)で idle へ戻り、選択もしない。
    h.site.navigator.down(100, 100, 0, {}, 1);
    expect(h.controller.state.mode).toBe('pending');
    h.site.navigator.cancel();
    expect(h.controller.state.mode).toBe('idle');
    expect(h.scene.selectedId()).toBeNull();
    // 2. 右の押下(メニューの pending)も同じく消え、メニューを開かない。
    h.site.navigator.down(100, 100, 2, {}, 1);
    expect(h.controller.state.mode).toBe('pending');
    h.site.navigator.cancel();
    expect(h.controller.state.mode).toBe('idle');
    expect(h.events.openMenu).not.toHaveBeenCalled();
  });

  it('UT-1534 ギズモのドラッグ中に入力を止める(ダイアログが開く)と、ドラッグを取り消して押す前の変形へ戻す', () => {
    const h = model3dHarness();
    const t = targets();
    h.controller.attach(t.canvas, t.win);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const before = h.layer.get('N')!.outer.position.clone();
    const handle = zHandle(h);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 5);
    h.site.navigator.move(handle.x, handle.y - 10);
    expect(h.layer.get('N')!.outer.position.equals(before)).toBe(false);
    // 1. 入力の停止で idle に戻り、外側の行列は押した時へ戻り、場面へ写さず、捕まえを外す。
    h.site.setInputEnabled(false);
    expect(h.controller.state.mode).toBe('idle');
    expect(h.layer.get('N')!.outer.position.equals(before)).toBe(true);
    expect(h.scene.row('N')!.dirty).toBe(false);
    expect(t.captured.size).toBe(0);
    // 2. その後の移動と離しは変形も確定もしない。
    h.site.navigator.move(handle.x, handle.y - 30);
    h.site.navigator.up(handle.x, handle.y - 30);
    expect(h.layer.get('N')!.outer.position.equals(before)).toBe(true);
    expect(h.scene.row('N')!.dirty).toBe(false);
    h.site.setInputEnabled(true);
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

const URDF = `<?xml version="1.0"?>
<robot name="r">
  <link name="base"><visual name="base_v"><geometry><box size="1 1 1"/></geometry></visual></link>
  <link name="arm"><visual name="arm_v"><origin xyz="1 0 0"/><geometry><box size="1 1 1"/></geometry></visual></link>
  <joint name="rot" type="revolute"><parent link="base"/><child link="arm"/><axis xyz="0 0 1"/><limit lower="-2" upper="2"/></joint>
</robot>`;
const NO_CORRECTION = { leftToRight: false, upCorrection: 'none', originCorrection: 'none' } as const;
const POSE = { position: [0, 0, 0], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] } as const;

describe('Model3dController の可動モデルと同時変形(詳細設計 §14.8.6・§14.8.7)', () => {
  it('UT-1396 関節の値は属性が正で、syncLayer が変わったとき・中身が替わったときに層へ当て、setUrdfJoint が JN_ を場面へ写す', () => {
    const restore = installDomParser();
    try {
      const h = model3dHarness();
      const robot = new URDFLoader().parse(URDF);
      h.layer.add('u', robot, NO_CORRECTION, POSE);
      const content = { ...record('u', [0, 0, 0]), attributes: [{ name: 'mmviewMovable', value: 'True' }, { name: 'JN_rot', value: '0.3' }] };
      h.scene.upsertRow({ ...rowFromRecord({ id: 'u', version: 'v1', writable: true, content }), visible: true, locked: false, load: 'ready' });
      h.controller.syncLayer();
      expect(robot.joints['rot']!.angle).toBeCloseTo(0.3);
      expect(h.controller.urdfJoints('u')).toEqual([{ name: 'rot', type: 'revolute', value: robot.joints['rot']!.angle, lower: -2, upper: 2 }]);
      // 関節を動かすと JN_ が写り、未保存の印が付く(描き直しで当て直しても同じ値)
      h.controller.setUrdfJoint('u', 'rot', 0.5);
      expect(h.scene.row('u')!.dirty).toBe(true);
      expect(h.scene.row('u')!.working.attributes.find((a) => a.name === 'JN_rot')!.value).toBe('0.5');
      expect(robot.joints['rot']!.angle).toBeCloseTo(0.5);
      // 腕が回ると箱が求め直される
      const box = h.layer.localBox('u')!;
      // キャンセル(記録の値へ戻す)で属性が戻り、姿勢も戻る
      h.scene.revertRow('u');
      expect(robot.joints['rot']!.angle).toBeCloseTo(0.3);
      expect(h.layer.localBox('u')!.equals(box)).toBe(false);
      // 読み直しで中身が替わったら、属性が同じでも新しい中身へ当てる
      const reloaded = new URDFLoader().parse(URDF);
      h.layer.add('u', reloaded, NO_CORRECTION, POSE);
      h.controller.syncLayer();
      expect(reloaded.joints['rot']!.angle).toBeCloseTo(0.3);
      // 変形を止める行(ロック)は受けない。URDF でないモデルは関節が無い
      h.scene.setLocked('u', true);
      h.controller.setUrdfJoint('u', 'rot', 1);
      expect(reloaded.joints['rot']!.angle).toBeCloseTo(0.3);
      h.addModel('box', [5, 0, 0]);
      expect(h.controller.urdfJoints('box')).toBeNull();
      expect(h.controller.urdfJoints('none')).toBeNull();
    } finally {
      restore();
    }
  });

  it('UT-1399 同時変形の移動・回転のギズモは参照アイテムに付き、スケールと参照が変形を止める行のときは選んでいる行に付く', () => {
    const h = model3dHarness();
    h.settings.simultaneous = true;
    h.addModel('A', [0, 0, 0]);
    h.addModel('B', [2, 0, 0]);
    // ロックを外した順で最も古い A が参照アイテム
    expect(h.scene.simultaneousRef()).toBe('A');
    h.scene.setReference('B');
    h.scene.select('A');
    h.scene.setMode('move');
    h.controller.beforeRender();
    expect(h.controller.gizmo.target).toBe(h.layer.get('B')!.outer);
    h.scene.setMode('rotate');
    h.controller.beforeRender();
    expect(h.controller.gizmo.target).toBe(h.layer.get('B')!.outer);
    h.scene.setMode('scale');
    h.controller.beforeRender();
    expect(h.controller.gizmo.target).toBe(h.layer.get('A')!.outer);
    // 参照アイテムが処理中なら選んでいる行
    h.scene.setMode('move');
    h.scene.busyTargets.set(new Set(['B']));
    h.controller.beforeRender();
    expect(h.controller.gizmo.target).toBe(h.layer.get('A')!.outer);
    // OFF では選んでいる行
    h.scene.busyTargets.set(new Set());
    h.settings.simultaneous = false;
    h.controller.beforeRender();
    expect(h.controller.gizmo.target).toBe(h.layer.get('A')!.outer);
  });
});

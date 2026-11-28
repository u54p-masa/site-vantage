// Model3dController(詳細設計 §14.6.3・§14.6.4・§14.7、機能設計 §13.11・§13.18.4)。実物の SiteViewController・Model3dLayer・Model3dSceneService を WebGL の無い Scene で組み、
// 押下は CloudNavigator から持ち手の列を通して送る。計測の持ち手は並びと取り合いだけを見るので、実物の口 PointerClaim の形の記録係を計測の位置(他の持ち手)に置く。
import { Vector3 } from 'three';
import { describe, expect, it, vi, type Mock } from 'vitest';
import type { PointerClaim } from '../../../../src/renderer/view/cloud-navigator.ts';
import type { Model3dCanvas, Model3dWindow } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { FOCUS_FALLBACK_RADIUS_M } from '../../../../src/renderer/view/model3d/model3d-controller.ts';
import { rowFromRecord, transformOf } from '../../../../src/renderer/services/model3d-scene.service.ts';
import type { ModelPhysicsPort } from '../../../../src/renderer/services/model-physics.service.ts';
import URDFLoader from 'urdf-loader';
import { orbitKeeping } from '../../../../src/renderer/view/orbit-camera.ts';
import { model3dHarness, nodeOf, record } from './input-fakes.ts';
import { installDomParser } from './model3d-fakes.ts';
import type { BimSelectionPort } from '../../../../src/renderer/view/bim/bim-controller.ts';
import type { Vec3 } from '../../../../src/shared/node-box.ts';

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

  it('UT-8736 形のクリックの受け手が引き取ったモデルは選ばず、POI の印の上・当たり無しでは受け手を呼ばず、引き取らなければ今までどおり選ぶ', () => {
    const h = model3dHarness();
    h.addModel('M', [0, 10, 0]);
    let claim = true;
    const seen: string[] = [];
    const off = h.scene.registerPickClickReceiver((id) => (seen.push(id), claim));
    const click = (x: number, y: number) => {
      h.site.navigator.down(x, y, 0, {}, 1);
      h.site.navigator.up(x, y);
    };
    // a. 当たったモデルを受け手へ渡し、引き取られたら選ばずに描き直す。
    const renders = (h.engine.requestRender as Mock).mock.calls.length;
    click(100, 100);
    expect(seen).toEqual(['M']);
    expect(h.scene.selectedId()).toBeNull();
    expect((h.engine.requestRender as Mock).mock.calls.length).toBeGreaterThan(renders);
    // b. 当たりの無い所は受け手を呼ばない。
    click(5, 5);
    expect(seen).toEqual(['M']);
    // c. POI の印の上は POI を選ぶ側なので受け手を呼ばない。
    const poi = vi.spyOn(h.site, 'poiAt').mockReturnValue(true);
    click(100, 100);
    expect(seen).toEqual(['M']);
    poi.mockRestore();
    // d. 受け手が引き取らなければ選ぶ。外した後も選ぶ。
    claim = false;
    click(100, 100);
    expect(seen).toEqual(['M', 'M']);
    expect(h.scene.selectedId()).toBe('M');
    h.scene.select(null);
    off();
    click(100, 100);
    expect(seen).toHaveLength(2);
    expect(h.scene.selectedId()).toBe('M');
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

describe('UT-7045 コントローラは単体のドラッグに簡易物理を挟み、移動・回転は返った位置と四元数を書き戻し、尺度は当たりだけ、確定の後は settle、数値入力と同時変形は judge、physics が無ければ今までどおり(詳細設計 §65.15)', () => {
  type Physics = ModelPhysicsPort;
  const outcome = (position: readonly [number, number, number] | null, kind: 'hit' | 'edge' | 'outside' | null, models: string[] = [], quaternion: readonly [number, number, number, number] | null = null) => ({ position, quaternion, kind, contacts: kind === 'hit' ? new Float32Array([0, 0, 0]) : null, origin: [0, 0, 0] as [number, number, number], models });
  /** 偽の physics(active 真。dragMove は x を 1 で頭打ちにし、from の四元数・hit・相手 B を返す)。実物の口の形 ModelPhysicsPort だけを持つ。 */
  type PhysicsFake = { readonly [K in keyof Physics]: Mock<Physics[K]> } & { readonly calls: string[] };
  function fakePhysics(): PhysicsFake {
    const calls: string[] = [];
    return {
      calls,
      active: vi.fn<Physics['active']>(() => true),
      dragBegin: vi.fn<Physics['dragBegin']>(() => void calls.push('dragBegin')),
      dragMove: vi.fn<Physics['dragMove']>((_id, from, to) => outcome([Math.min(to.position[0], 1), to.position[1], to.position[2]], 'hit', ['B'], from.quaternion)),
      dragEnd: vi.fn<Physics['dragEnd']>(() => void calls.push('dragEnd')),
      settle: vi.fn<Physics['settle']>(() => (calls.push('settle'), outcome([0, 10, 0.5], null))),
      judge: vi.fn<Physics['judge']>(() => (calls.push('judge'), outcome(null, 'hit', ['B']))),
      dropAt: vi.fn<Physics['dropAt']>(() => (calls.push('dropAt'), outcome([0, 5, 0.25], null))),
      queueDrop: vi.fn<Physics['queueDrop']>(),
      takeQueued: vi.fn<Physics['takeQueued']>(() => null),
      shapeChanged: vi.fn<Physics['shapeChanged']>(() => void calls.push('shapeChanged')),
    };
  }
  const handleOf = (h: ReturnType<typeof model3dHarness>, axis: [number, number, number]): { x: number; y: number } => {
    h.controller.beforeRender();
    const g = h.controller.gizmo.root;
    return h.site.projectPoint(g.position.clone().add(new Vector3(...axis).multiplyScalar(0.3 * g.scale.x)).toArray())!;
  };
  const setup = (physics: PhysicsFake | null = fakePhysics()) => {
    const cloud = [nodeOf([[0, 5, 0]])];
    const h = model3dHarness({ drawn: () => cloud, ...(physics === null ? {} : { over: { physics } }) });
    h.addModel('M', [0, 10, 0]);
    h.addModel('B', [3, 10, 0]);
    h.scene.select('M');
    const tint = vi.spyOn(h.layer, 'setPhysicsTint');
    const contacts = vi.spyOn(h.layer, 'setPhysicsContacts');
    return { h, tint, contacts };
  };
  const dragX = (h: ReturnType<typeof model3dHarness>, dx = 80): void => {
    const p = handleOf(h, [1, 0, 0]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x + dx, p.y);
    h.site.navigator.up(p.x + dx, p.y);
  };
  it('a. X の軸のドラッグは dragBegin(id, x) し、返った x 1 を書き戻して M と B に hit・接触点を当てる', () => {
    const physics = fakePhysics();
    const { h, tint, contacts } = setup(physics);
    dragX(h);
    expect(physics.dragBegin).toHaveBeenCalledWith('M', 'x', 'translate');
    expect(physics.dragMove.mock.calls.at(-1)![2].position[0]).toBeGreaterThan(1);
    expect(h.layer.get('M')!.outer.position.x).toBeCloseTo(1, 9);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
    expect(tint).toHaveBeenCalledWith('B', 'hit');
    expect(contacts.mock.calls.some((c) => c[1] !== null)).toBe(true);
    expect(h.scene.row('M')!.working.position.x).toBeCloseTo(1, 9);
  });
  it('b. Z の軸は返った姿勢を当てて当たりを当て、離すと settle の位置を当ててから commit', () => {
    const physics = fakePhysics();
    physics.dragMove.mockImplementation((_id, from) => outcome([from.position[0], from.position[1], 0.25], 'hit', [], from.quaternion));
    const { h, tint } = setup(physics);
    const p = handleOf(h, [0, 0, 1]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x, p.y - 20);
    expect(physics.dragBegin).toHaveBeenCalledWith('M', 'z', 'translate');
    expect(h.layer.get('M')!.outer.position.z).toBeCloseTo(0.25, 9);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
    h.site.navigator.up(p.x, p.y - 20);
    expect(physics.calls.filter((c) => c !== 'dragBegin')).toEqual(['dragEnd', 'settle']);
    expect(h.scene.row('M')!.working.position.z).toBeCloseTo(0.5, 9);
  });
  it('c. 尺度はドラッグ中は当たりだけ(dragMove を呼ばず judge)、形を作り直してから settle → commit', () => {
    const physics = fakePhysics();
    const { h } = setup(physics);
    h.scene.setMode('scale');
    // スケールのハンドルは軸の 0.8 の位置
    const p = handleOf(h, [0, 0, 0.8 / 0.3]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x, p.y - 20);
    expect(physics.dragMove).not.toHaveBeenCalled();
    expect(physics.judge).toHaveBeenCalled();
    h.site.navigator.up(p.x, p.y - 20);
    expect(physics.calls.slice(-2)).toEqual(['shapeChanged', 'settle']);
    expect(h.scene.row('M')!.dirty).toBe(true);
  });
  it('d. 同時変形では dragBegin を呼ばず、後に judge', () => {
    const physics = fakePhysics();
    const { h } = setup(physics);
    h.settings.simultaneous = true;
    dragX(h, 20);
    expect(physics.dragBegin).not.toHaveBeenCalled();
    expect(physics.judge).toHaveBeenCalled();
  });
  it('d(全部). 同時変形の後は動かしたモデルの全部に judge を呼び、当たったモデルそれぞれに上掛けを当てる', () => {
    const physics = fakePhysics();
    physics.judge.mockImplementation(() => outcome(null, 'hit'));
    const { h, tint, contacts } = setup(physics);
    h.settings.simultaneous = true;
    dragX(h, 20);
    expect(physics.judge.mock.calls.map((c) => c[0]).sort()).toEqual(['B', 'M']);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
    expect(tint).toHaveBeenCalledWith('B', 'hit');
    // 接触点は 2 つの判定をつないで示す(1 件 3 成分 × 2)。
    expect(contacts.mock.calls.at(-1)![1]).toHaveLength(6);
  });
  it('e. 取り消しは上掛けと接触点を消して押した時の位置へ戻す', () => {
    const physics = fakePhysics();
    const { h, tint, contacts } = setup(physics);
    const t = (() => {
      const target = new EventTarget();
      const captured = new Set<number>();
      return {
        canvas: { setPointerCapture: (id: number) => void captured.add(id), releasePointerCapture: (id: number) => void captured.delete(id), hasPointerCapture: (id: number) => captured.has(id), addEventListener: target.addEventListener.bind(target), removeEventListener: target.removeEventListener.bind(target) } as unknown as Model3dCanvas,
        win: { addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as Model3dWindow,
        fire: () => target.dispatchEvent(new Event('lostpointercapture')),
      };
    })();
    h.controller.attach(t.canvas, t.win);
    const p = handleOf(h, [1, 0, 0]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x + 80, p.y);
    t.fire();
    expect(physics.dragEnd).toHaveBeenCalledWith('M', true);
    expect(tint).toHaveBeenLastCalledWith('B', null);
    expect(contacts).toHaveBeenLastCalledWith(null, null);
    expect(h.layer.get('M')!.outer.position.x).toBeCloseTo(0, 9);
    h.site.navigator.up(p.x + 80, p.y);
  });
  for (const on of [true, false]) {
    it(`e(Escape・${on ? '簡易物理あり' : '簡易物理なし'}). オービットの視点でギズモをドラッグ中に Escape を押すと、押した時の位置へ戻し、以後の移動・離すでは動かない`, () => {
      const physics = on ? fakePhysics() : null;
      const { h } = setup(physics);
      // 今のカメラのままオービットへ(画面の px は変わらない)。オービットでは移動のキーを受けないので、Escape は持ち手の dragging でしか届かない。
      h.site.navigator.setOrbit(orbitKeeping(h.site.navigator.camera!, [0, 10, 0]), false);
      expect(h.site.navigator.state?.kind).toBe('orbit');
      const p = handleOf(h, [1, 0, 0]);
      h.site.navigator.down(p.x, p.y, 0, {}, 1);
      h.site.navigator.move(p.x + 80, p.y);
      expect(h.layer.get('M')!.outer.position.x).not.toBeCloseTo(0, 6);
      const prevent = vi.fn();
      const taken = h.site.navigator.keydown({ code: 'Escape', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, preventDefault: prevent, target: { tagName: 'BODY' } });
      expect(taken).toBe(true);
      expect(prevent).toHaveBeenCalled();
      expect(h.layer.get('M')!.outer.position.x).toBeCloseTo(0, 9);
      if (physics !== null) expect(physics.dragEnd).toHaveBeenCalledWith('M', true);
      h.site.navigator.move(p.x + 120, p.y);
      h.site.navigator.up(p.x + 120, p.y);
      expect(h.layer.get('M')!.outer.position.x).toBeCloseTo(0, 9);
    });
  }
  it('f. 数値の入力は judge の結果を当て、位置は替えない', () => {
    const physics = fakePhysics();
    const { h, tint } = setup(physics);
    h.controller.syncLayer();
    const row = h.scene.row('M')!;
    h.scene.commit([{ id: 'M', transform: { ...transformOf(row.working), position: { x: 0.5, y: 10, z: 0 } } }]);
    h.controller.syncLayer();
    expect(physics.judge).toHaveBeenCalledTimes(1);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
    expect(h.layer.get('M')!.outer.position.x).toBeCloseTo(0.5, 9);
  });
  it('f(同じ位置). Z の軸を離して元と同じ位置へ落とし直した(変形の変わらない確定の)後でも、次の数値の入力・± のボタンは judge の結果を当てる', () => {
    const physics = fakePhysics();
    physics.dragMove.mockImplementation((_id, from) => outcome([from.position[0], from.position[1], 0.25], null, [], from.quaternion));
    physics.settle.mockImplementation(() => (physics.calls.push('settle'), outcome([0, 10, 0], null)));
    const { h, tint } = setup(physics);
    h.controller.syncLayer();
    const p = handleOf(h, [0, 0, 1]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x, p.y - 20);
    h.site.navigator.up(p.x, p.y - 20);
    h.controller.syncLayer();
    expect(h.scene.row('M')!.working.position.z).toBeCloseTo(0, 9);
    expect(physics.judge).not.toHaveBeenCalled();
    const row = h.scene.row('M')!;
    h.scene.commit([{ id: 'M', transform: { ...transformOf(row.working), position: { x: 0.01, y: 10, z: 0 } } }]);
    h.controller.syncLayer();
    expect(physics.judge).toHaveBeenCalledTimes(1);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
  });
  it('g. 垂直のみの再配置は dropAt を呼ばず、水平の 1 件の再配置は xy を保つ指定で dropAt を呼び、再配置の xy のまま z を当てて commit', () => {
    const physics = fakePhysics();
    const { h } = setup(physics);
    // 実物と同じく、xy を保つ指定では今の xy(再配置の計画の結果)に z だけを替えた位置を返す。
    let planned: [number, number] | null = null;
    physics.dropAt.mockImplementation((id, _hint, keepXY) => {
      const p = h.layer.get(id)!.outer.position;
      planned = [p.x, p.y];
      return outcome(keepXY === true ? [p.x, p.y, 0.25] : [0, 5, 0.25], null);
    });
    h.scene.setMode('relocate');
    h.settings.relocation = { ...h.settings.relocation, limit: 'vertical' };
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(physics.dropAt).not.toHaveBeenCalled();
    h.settings.relocation = { ...h.settings.relocation, limit: 'horizontal' };
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(physics.dropAt).toHaveBeenCalledTimes(1);
    expect(physics.dropAt.mock.calls[0]![2]).toBe(true);
    const w = h.scene.row('M')!.working.position;
    expect([w.x, w.y]).toEqual(planned);
    expect(w.z).toBeCloseTo(0.25, 9);
  });
  it('g(垂直). 垂直のみの 1 件の再配置は dropAt を呼ばず、commit の後に judge を呼んで当たりを塗る', () => {
    const physics = fakePhysics();
    physics.judge.mockImplementation((id) => (physics.calls.push(`judge:${id}`), outcome(null, 'hit')));
    const { h, tint } = setup(physics);
    // 垂直のみの再配置は z だけを当たった点へ合わせるので、点(z 0)と違う高さへ上げておく。
    h.controller.syncLayer();
    const row = h.scene.row('M')!;
    h.scene.commit([{ id: 'M', transform: { ...transformOf(row.working), position: { x: 0, y: 10, z: 1 } } }]);
    h.controller.syncLayer();
    physics.calls.length = 0;
    h.scene.setMode('relocate');
    h.settings.relocation = { ...h.settings.relocation, limit: 'vertical' };
    // 再配置はダブルクリック(2 回目の押下で当てる)。
    for (let i = 0; i < 2; i++) {
      h.site.navigator.down(100, 100, 0, {}, 1);
      h.site.navigator.up(100, 100);
    }
    expect(physics.dropAt).not.toHaveBeenCalled();
    expect(h.scene.row('M')!.working.position.z).not.toBeCloseTo(1, 6);
    expect(physics.calls).toEqual(['judge:M']);
    expect(tint).toHaveBeenCalledWith('M', 'hit');
  });
  it('h. 待ちのある行は層に載ったら takeQueued → dropAt → commit', () => {
    const physics = fakePhysics();
    const hint = { point: [0, 5, 0] as [number, number, number], source: 'cloud' as const, normal: null, view: [0, 1, 0] as [number, number, number] };
    // 実物と同じく 1 度だけ受ける
    let queued = true;
    physics.takeQueued.mockImplementation((id: string) => (id === 'N' && queued ? ((queued = false), hint) : null));
    const { h } = setup(physics);
    h.addModel('N', [-3, 10, 0]);
    h.controller.syncLayer();
    expect(physics.dropAt).toHaveBeenCalledWith('N', hint);
    expect(h.scene.row('N')!.dirty).toBe(true);
    expect(h.scene.row('N')!.working.position.z).toBeCloseTo(0.25, 9);
  });
  it('i. dropAt が outside なら位置を変えず outside の上掛け', () => {
    const physics = fakePhysics();
    physics.dropAt.mockImplementation(() => outcome(null, 'outside'));
    const hint = { point: [0, 5, 0] as [number, number, number], source: 'cloud' as const, normal: null, view: [0, 1, 0] as [number, number, number] };
    // 実物と同じく 1 度だけ受ける
    let queued = true;
    physics.takeQueued.mockImplementation((id: string) => (id === 'N' && queued ? ((queued = false), hint) : null));
    const { h, tint } = setup(physics);
    h.addModel('N', [-3, 10, 0]);
    h.controller.syncLayer();
    expect(tint).toHaveBeenCalledWith('N', 'outside');
    expect(h.scene.row('N')!.dirty).toBe(false);
  });
  it('j. physics を渡さなければ今までどおり x が 1 を超える', () => {
    const { h, tint } = setup(null);
    dragX(h);
    expect(h.layer.get('M')!.outer.position.x).toBeGreaterThan(1);
    expect(tint).not.toHaveBeenCalled();
  });
  it('k. 回すと dragBegin(id, 軸, rotate) し、dragMove に今の四元数を渡し、外側の四元数が返った四元数になる', () => {
    const physics = fakePhysics();
    const q: readonly [number, number, number, number] = [0, 0, Math.sin(Math.PI / 24), Math.cos(Math.PI / 24)];
    physics.dragMove.mockImplementation((_id, from) => outcome(from.position, null, [], q));
    const { h } = setup(physics);
    h.scene.setMode('rotate');
    // 試験のカメラは +Y を水平に向くので、Z の輪は真横から見えて掴めない。正面に見える Y の輪(半径 0.5 の XZ の面。45° の位置は X・Z の輪に重ならない)で回す。
    const p = handleOf(h, [(0.5 * Math.SQRT1_2) / 0.3, 0, (0.5 * Math.SQRT1_2) / 0.3]);
    h.site.navigator.down(p.x, p.y, 0, {}, 1);
    h.site.navigator.move(p.x + 30, p.y + 10);
    expect(physics.dragBegin).toHaveBeenCalledWith('M', 'y', 'rotate');
    // to の四元数はギズモが回した外側の四元数(ID でない)。
    const to = physics.dragMove.mock.calls.at(-1)![2].quaternion;
    expect(Math.abs(to[3])).toBeLessThan(1);
    const o = h.layer.get('M')!.outer.quaternion;
    [o.x, o.y, o.z, o.w].forEach((v, a) => expect(v).toBeCloseTo(q[a]!, 9));
    h.site.navigator.up(p.x + 30, p.y + 10);
  });
});

describe('UT-7460 gizmoHitAt と gizmoOnly', () => {
  it('a. ギズモの上で真・外で偽', () => {
    const h = model3dHarness();
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const handle = zHandle(h);
    expect(h.controller.gizmoHitAt(handle.x, handle.y)).toBe(true);
    expect(h.controller.gizmoHitAt(1, 1)).toBe(false);
    // b. 計測の道具の間は偽
    h.settings.measureTool = true;
    expect(h.controller.gizmoHitAt(handle.x, handle.y)).toBe(false);
  });
  it('c. gizmoOnly が真の間はモデルの上のクリックで選ばない', () => {
    let only = true;
    const h = model3dHarness({ over: { gizmoOnly: () => only } });
    h.addModel('M', [0, 10, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(h.scene.selectedId()).toBe('N');
    // ギズモの当たりは受ける
    const handle = zHandle(h);
    h.site.navigator.down(handle.x, handle.y, 0, {}, 1);
    expect(h.controller.state.mode).toBe('gizmo');
    h.site.navigator.up(handle.x, handle.y);
    only = false;
    h.site.navigator.down(100, 100, 0, {}, 1);
    h.site.navigator.up(100, 100);
    expect(h.scene.selectedId()).toBe('M');
  });
});

describe('パノラマの表示のギズモの持ち手(詳細設計 §14.7.1・§21.4.3・§21.4.4、機能設計 §20.3.5)', () => {
  const left = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 7 } as const;

  it('UT-1535 gizmoClaim はギズモのハンドルに当たる左の押下だけを受けてドラッグを確定し、他の押下は調停を動かさず、Escape と cancel は押した時の変形へ戻す', () => {
    const h = model3dHarness();
    const t = targets();
    h.controller.attach(t.canvas, t.win);
    h.addModel('M', [0, 10, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const claim = h.controller.gizmoClaim;
    const handle = zHandle(h);
    const start = h.layer.get('N')!.outer.position.clone();
    // a. ハンドルの外の左・ハンドルの上の右は受けず、調停は idle のまま(選択・メニュー・再配置にしない)。
    expect(claim.down(100, 100, 0, left)).toBe(false);
    expect(claim.down(handle.x, handle.y, 0, { ...left, button: 2 })).toBe(false);
    claim.click(100, 100, 0, left);
    expect(h.controller.state.mode).toBe('idle');
    expect(h.scene.selectedId()).toBe('N');
    expect(claim.lookDelayPx()).toBe(0);
    // b. ハンドルの上の左はギズモが受け、動かして離すと確定する(捕まえて離す)。
    expect(claim.down(handle.x, handle.y, 0, left)).toBe(true);
    expect(h.controller.state.mode).toBe('gizmo');
    expect(claim.dragging).toBe(true);
    expect(t.captured.has(7)).toBe(true);
    claim.move(handle.x, handle.y - 20);
    const moved = h.layer.get('N')!.outer.position.clone();
    expect(moved.z).toBeGreaterThan(start.z);
    claim.up(handle.x, handle.y - 20, 0);
    expect(h.controller.state.mode).toBe('idle');
    expect(claim.dragging).toBe(false);
    expect(t.captured.size).toBe(0);
    expect(h.scene.row('N')!.dirty).toBe(true);
    expect(h.scene.row('N')!.working.position.z).toBeCloseTo(moved.z, 9);
    // c. ドラッグ中の Escape は取り消して押した時へ戻し(真を返す)、ドラッグでない間のキーは受けない。
    expect(claim.key('Escape')).toBe(false);
    const handle2 = zHandle(h);
    expect(claim.down(handle2.x, handle2.y, 0, left)).toBe(true);
    claim.move(handle2.x, handle2.y - 20);
    expect(h.layer.get('N')!.outer.position.equals(moved)).toBe(false);
    expect(claim.key('Escape')).toBe(true);
    expect(h.controller.state.mode).toBe('idle');
    expect(h.layer.get('N')!.outer.position.equals(moved)).toBe(true);
    // d. cancel も押した時へ戻す。
    const handle3 = zHandle(h);
    expect(claim.down(handle3.x, handle3.y, 0, left)).toBe(true);
    claim.move(handle3.x, handle3.y - 20);
    claim.cancel();
    expect(h.controller.state.mode).toBe('idle');
    expect(h.layer.get('N')!.outer.position.equals(moved)).toBe(true);
    // e. 計測の道具の間は受けない。
    h.settings.measureTool = true;
    expect(claim.down(handle3.x, handle3.y, 0, left)).toBe(false);
    expect(h.controller.state.mode).toBe('idle');
  });

  it('UT-1536 SiteViewController.panoClaim は 3D モデルの層を載せている間だけギズモの持ち手を渡し、パノラマの表示でもそのハンドルのドラッグでモデルが動き、ナビゲータの持ち手の列には入れない', () => {
    const h = model3dHarness();
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    const claim = h.site.panoClaim;
    expect(claim).not.toBeNull();
    expect(h.site.pointerClaims).not.toContain(claim);
    h.site.setPanoMode(true);
    const handle = zHandle(h);
    const start = h.layer.get('N')!.outer.position.clone();
    // ハンドルの上のホバーで軸を強調し、押して動かすとモデルが動く。
    claim!.hover(handle.x, handle.y);
    expect(h.controller.gizmo.hoveredAxis).not.toBeNull();
    expect(claim!.down(handle.x, handle.y, 0, left)).toBe(true);
    expect(claim!.dragging).toBe(true);
    claim!.move(handle.x, handle.y - 20);
    claim!.up(handle.x, handle.y - 20, 0);
    expect(h.layer.get('N')!.outer.position.z).toBeGreaterThan(start.z);
    expect(h.scene.row('N')!.dirty).toBe(true);
    // 外の押下は受けない(パノラマの見回しのまま)。
    expect(claim!.down(1, 1, 0, left)).toBe(false);
    h.site.setPanoMode(false);
    // 層を外すと null。
    h.offModel3d();
    expect(h.site.panoClaim).toBeNull();
  });
});

describe('パノラマの表示のクリックの選択と再配置(詳細設計 §14.7.1・§21.4.4、機能設計 §20.3.5)', () => {
  const left = { button: 0, shift: false, ctrl: false, alt: false, pointerId: 7 } as const;
  /** 視線 (0, 1, -0.5) の画素 (100, 150) の上の、視点から y 進んだ点。 */
  const below = (y: number): Vec3 => [0, y, -y / 2];

  it('UT-1538 panoClick は点群の表示のクリックと同じく調停で選び、奥行きの画像で隠れる当たり・当たり無し・POI の印の上・計測の道具・スペースクリアのセッションの間は選択を変えず、部材を拾わない', () => {
    const session = { on: false };
    const bim: BimSelectionPort = {
      pickable: { pick: () => null },
      pickAt: vi.fn<BimSelectionPort['pickAt']>(() => ({ id: 'B', depth: 0.1 })),
      select: vi.fn<BimSelectionPort['select']>(),
      selected: vi.fn<BimSelectionPort['selected']>(() => 'B'),
      gizmoTarget: () => null,
      gizmoAttached: vi.fn(),
      gizmoDrag: vi.fn(),
      gizmoEnd: vi.fn(),
    };
    const h = model3dHarness({ over: { gizmoOnly: () => session.on, bim } });
    h.addModel('M', [0, 10, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('N');
    h.site.setPanoMode(true);
    const seen: Vec3[] = [];
    // a. 奥行きの画像で隠れる当たりは選ばない(当たりの点は箱の手前の面 y = 9.5)。
    h.site.setPanoHidden((p) => (seen.push(p), true));
    h.controller.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBe('N');
    expect(seen.some((p) => Math.abs(p[1] - 9.5) < 1e-6)).toBe(true);
    expect(h.controller.state.mode).toBe('idle');
    h.site.setPanoHidden(null);
    // b. 当たりの無い所は選択を変えない(外さない)。
    h.controller.panoClick(10, 10, 0);
    expect(h.scene.selectedId()).toBe('N');
    // c. 計測の道具・スペースクリアのセッションの間は選ばない。
    h.settings.measureTool = true;
    h.controller.panoClick(100, 100, 0);
    h.settings.measureTool = false;
    session.on = true;
    h.controller.panoClick(100, 100, 0);
    session.on = false;
    expect(h.scene.selectedId()).toBe('N');
    // d. POI の印の上は POI を選ぶので、モデルを選ばない。
    const poi = vi.spyOn(h.site, 'poiAt').mockReturnValue(true);
    h.controller.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBe('N');
    poi.mockRestore();
    // e. 見えている当たりはそのモデルを選び、部材は拾わずに部材の選択を外し、描き直す。
    const renders = (h.engine.requestRender as Mock).mock.calls.length;
    h.controller.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBe('M');
    expect(bim.pickAt).not.toHaveBeenCalled();
    expect(bim.select).toHaveBeenCalledWith(null);
    expect((h.engine.requestRender as Mock).mock.calls.length).toBeGreaterThan(renders);
    expect(h.controller.state.mode).toBe('idle');
  });

  it('UT-1539 SiteViewController はパノラマの表示の間だけ panoClick を 3D モデルの層へ渡し、panoHides は奥行きの隠れを、groundPickable は奥行きの画像の面(種類 pano・視線の向きの奥行き・面の法線)を返す', () => {
    const h = model3dHarness();
    h.addModel('M', [0, 10, 0]);
    h.site.setPanoHidden(() => true);
    h.site.setPanoSurface(() => ({ point: below(4), normal: [0, 0, 1] }));
    // a. 点群の表示の間は何もせず、隠れも偽、地は点群。
    h.site.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBeNull();
    expect(h.site.panoHides([0, 9.5, 0])).toBe(false);
    expect(h.site.groundPickable).toBe(h.site.cloudPickable);
    h.site.setPanoMode(true);
    // b. パノラマの表示の間は隠れを返し、地は奥行きの画像の面。
    expect(h.site.panoHides([0, 9.5, 0])).toBe(true);
    const hit = h.site.groundPickable.pick(h.site.pickQuery(100, 150)!);
    expect(hit?.source).toBe('pano');
    expect(hit?.point).toEqual(below(4));
    expect(hit?.normal).toEqual([0, 0, 1]);
    expect(hit?.depth).toBeCloseTo(4, 6);
    // c. 奥行きの値が無い方向は当たり無し。
    h.site.setPanoSurface(() => null);
    expect(h.site.groundPickable.pick(h.site.pickQuery(100, 150)!)).toBeNull();
    // d. 隠れない当たりを選ぶ。
    h.site.setPanoHidden(null);
    h.site.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBe('M');
    // e. 層を外すと何もしない。
    h.scene.select(null);
    h.offModel3d();
    h.site.panoClick(100, 100, 0);
    expect(h.scene.selectedId()).toBeNull();
  });

  it('UT-1541 パノラマの表示の再配置のモードでは、Ctrl + 左のクリックとダブルクリックで選んだモデルを奥行きの画像の面へ動かし、1 回のクリックは時間切れで選び、面の無い方向と再配置のモードの外では動かさない', () => {
    const h = model3dHarness();
    h.addModel('M', [0, 10, 0]);
    h.addModel('N', [3, 10, 0]);
    h.scene.select('M');
    h.site.setPanoMode(true);
    let surface: Vec3 | null = below(4);
    h.site.setPanoSurface(() => (surface === null ? null : { point: surface, normal: [0, 0, 1] }));
    const claim = h.site.panoClaim!;
    const pos = () => h.scene.row('M')!.working.position;
    // a. 再配置のモードの外の Ctrl + 左は受けない。
    expect(claim.down(100, 150, 0, { ...left, ctrl: true })).toBe(false);
    expect(h.controller.state.mode).toBe('idle');
    h.scene.setMode('relocate');
    // b. Ctrl + 左は押した時点で受け(見回さない)、3 px 以内で離すと面の点へ動かす。
    expect(claim.down(100, 150, 0, { ...left, ctrl: true })).toBe(true);
    expect(h.controller.state.mode).toBe('relocateHold');
    claim.up(100, 150, 10);
    expect(h.controller.state.mode).toBe('idle');
    expect(pos().x).toBeCloseTo(0, 6);
    expect(pos().y).toBeCloseTo(4, 6);
    expect(h.scene.row('M')!.dirty).toBe(true);
    // c. ダブルクリック(400 ms 以内・3 px 以内の 2 回のクリック)は面の点へ動かし、選択を変えない。
    surface = below(6);
    h.controller.panoClick(100, 150, 1000);
    expect(h.controller.state.mode).toBe('clickWait');
    h.controller.panoClick(101, 150, 1200);
    expect(h.controller.state.mode).toBe('idle');
    expect(pos().y).toBeCloseTo(6, 6);
    expect(h.scene.selectedId()).toBe('M');
    // d. 面の無い方向(空)のダブルクリックは動かさない。
    surface = null;
    h.controller.panoClick(100, 150, 3000);
    h.controller.panoClick(100, 150, 3100);
    expect(pos().y).toBeCloseTo(6, 6);
    // e. 1 回のクリックは時間切れで選ぶ(点群の表示と同じ)。
    const n = h.site.projectPoint([3, 9.5, 0])!;
    h.controller.panoClick(n.x, n.y, 5000);
    expect(h.scene.selectedId()).toBe('M');
    h.fireTimers();
    expect(h.scene.selectedId()).toBe('N');
  });
});

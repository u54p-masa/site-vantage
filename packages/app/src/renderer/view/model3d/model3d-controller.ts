// 3D モデルの調停・ギズモ・拾う口・層の配線(詳細設計 §14.6.3・§14.6.4・§14.7、機能設計 §13.11・§13.19)。Angular を知らない。
// SiteViewController の持ち手の列の [3D モデルの先, クロップの取っ手, 計測, 3D モデルの後] の先と後を持ち、input-arbiter.ts の命令をギズモ・拾う口・Model3dSceneService の呼び出しに替える。
// 変形は Model3dLayer の外側の行列が正で、確定(ギズモを離す・再配置)のたびに場面へ写す(詳細設計 §14.8.1)。
import { Quaternion, Vector3 } from 'three';
import type { Box3, Vec3 } from '../../../shared/node-box.ts';
import { FILE_NAME_ATTRIBUTE } from '../../services/model-load.service.ts';
import { type Model3dSceneService, type SceneRow, attributeOf, transformOf, transformBlocked } from '../../services/model3d-scene.service.ts';
import type { ClaimPress, PointerClaim } from '../cloud-navigator.ts';
import { type DrawnNode, type PickHit, type Pickable, pickNearest } from '../pick.ts';
import type { SiteModel3d, SiteViewController } from '../site-view-controller.ts';
import { type GizmoAxis, type GizmoMode, TransformGizmo } from './gizmo.ts';
import { type ArbiterCommand, type ArbiterContext, type ArbiterEvent, type ArbiterState, IDLE, step } from './input-arbiter.ts';
import { meshPickable, pickMesh } from './mesh-pick.ts';
import type { BimSelectionPort } from '../bim/bim-controller.ts';
import type { ModelPhysicsPort, PhysicsOutcome } from '../../services/model-physics.service.ts';
import type { DropHint } from '../../physics/surface-normal.ts';
import type { ShapePose } from '../../physics/contact.ts';
import { transformFromObject } from './model-transform.ts';
import type { Model3dLayer, SelectionBoxStyle } from './model3d-layer.ts';
import { resolveLoadCorrections } from './load-corrections.ts';
import { fitPlaneAt } from './plane-fit.ts';
import { type RelocationSettings, applyRelocation, relocationPlan } from './relocation.ts';
import { type UrdfJointInfo, applyUrdfPose, attributeMap, findUrdfRobot, setUrdfJoint, urdfJointInfos, urdfPoseSignature } from './urdf-joints.ts';

/** 読み込む前・非表示のモデルへ視点を移すときの球の半径(m。機能設計 §13.18.4)。 */
export const FOCUS_FALLBACK_RADIUS_M = 2;

/** コントローラが使う 3D 表示の口。 */
export type Model3dSitePort = Pick<SiteViewController, 'pickQuery' | 'cloudPickable' | 'groundPickable' | 'panoOn' | 'panoHides' | 'fitSphere' | 'refreshFar' | 'camera' | 'viewSize' | 'requestRender' | 'poiAt'>;
/** コントローラが使う層の口。 */
export type Model3dLayerPort = Pick<
  Model3dLayer,
  'pickTargets' | 'get' | 'localBox' | 'worldBox' | 'bounds' | 'commitTransform' | 'overlay' | 'onBoundsChanged' | 'setPose' | 'setVisible' | 'setEdges' | 'setTransparent' | 'setBoundingBox' | 'setSelectionBox' | 'setAxes' | 'setCorrections' | 'setPhysicsTint' | 'setPhysicsContacts'
>;
/** コントローラが使う場面の口。 */
export type Model3dScenePort = Pick<Model3dSceneService, 'rows' | 'row' | 'selected' | 'selectedId' | 'mode' | 'space' | 'busyTargets' | 'simultaneousRef' | 'select' | 'commit' | 'setRenderListener' | 'offerPickClick'>;

/** ポインタの捕まえと、取り消しの事象を受ける canvas と window。 */
export type Model3dCanvas = Pick<HTMLElement, 'setPointerCapture' | 'releasePointerCapture' | 'hasPointerCapture' | 'addEventListener' | 'removeEventListener'>;
export type Model3dWindow = Pick<Window, 'addEventListener' | 'removeEventListener'>;

export interface Model3dControllerEvents {
  /** 3D 表示のメニューを開く(開いた位置と、そこで拾った点か面)。 */
  openMenu(x: number, y: number, hit: PickHit | null): void;
  closeMenu(): void;
  /** 選択面に合わせるで面の向きを求められなかった(1 回の再配置で 1 回)。 */
  planeFitFailed(): void;
}

export interface Model3dControllerDeps {
  readonly site: Model3dSitePort;
  readonly layer: Model3dLayerPort;
  readonly scene: Model3dScenePort;
  readonly events: Model3dControllerEvents;
  /** 描いている点群のノード(面の当てはめ)。 */
  drawnNodes(): readonly DrawnNode[];
  /** 計測の道具を選んでいる。 */
  measureTool(): boolean;
  /** 3D 表示のメニューが開いている。 */
  menuOpen(): boolean;
  /** スペースクリアのセッションの間: ギズモの当たりの押下だけを受ける(詳細設計 §62.22)。省けば偽。 */
  gizmoOnly?(): boolean;
  /** 再配置の設定(操作パネル)。 */
  relocation(): RelocationSettings;
  /** スケールの比の固定。 */
  scaleLocked(): boolean;
  /** 同時変形モード(設定)。 */
  simultaneous(): boolean;
  /** 移動のギズモに水平の回転を添える(設定。詳細設計 §14.14.11)。省けば偽。部材のギズモには添えない。 */
  moveWithRotate?(): boolean;
  /** 選択の枠の見た目(出さないなら null)。 */
  selectionBox(): SelectionBoxStyle | null;
  /** 部材の当てはめの選択とギズモ(詳細設計 §18.5.6)。省けば部材を拾わない。 */
  readonly bim?: BimSelectionPort;
  /** 3D モデルの簡易物理(詳細設計 §65.15)。省けば今までどおり落とさず止めない。 */
  readonly physics?: ModelPhysicsPort;
  /** 試験で差し替える(既定は setTimeout・clearTimeout)。 */
  schedule?(fn: () => void, ms: number): unknown;
  cancelSchedule?(handle: unknown): void;
}

const GIZMO_MODES: Partial<Record<string, GizmoMode>> = { move: 'translate', rotate: 'rotate', scale: 'scale' };
/** ギズモを部材の代理に付けているときの #gizmoId(行の ID と重ならない)。 */
const BIM_GIZMO = '\u0000bim';

/** 層へ当てた見た目の控え(変わったときだけ当て直す)。 */
interface Applied {
  visible: boolean;
  edges: boolean;
  transparent: boolean;
  boundingBox: boolean;
  selection: string | null;
  axes: boolean;
  pose: string;
  /** 当てた関節の値と寸法の属性の控えと、当てた中身(読み直しで替わる。詳細設計 §14.8.6)。 */
  urdf: string;
  content: object;
}

/** 同時変形のドラッグの始めの値。 */
interface Snapshot {
  readonly id: string;
  readonly position: Vector3;
  readonly quaternion: Quaternion;
}

export class Model3dController implements SiteModel3d {
  readonly before: PointerClaim;
  readonly after: PointerClaim;
  /** パノラマの表示の持ち手: ギズモのハンドルに当たる左の押下と再配置の Ctrl + 左の押下だけを受け、以後を先の持ち手へ渡す(選択・メニューは受けない。詳細設計 §14.7.1・§21.4.3)。 */
  readonly gizmoClaim: PointerClaim;
  readonly pickable: Pickable;
  readonly gizmo = new TransformGizmo();
  readonly #deps: Model3dControllerDeps;
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  readonly #cancelSchedule: (handle: unknown) => void;
  #state: ArbiterState = IDLE;
  #timer: unknown = null;
  /** 押下のときに当たったギズモの軸。 */
  #hitAxis: GizmoAxis | null = null;
  /** 捕まえているポインタ。 */
  #captured: number | null = null;
  #canvas: Model3dCanvas | null = null;
  /** ギズモのドラッグの対象(参照と、同時変形の他のモデルの始めの値)。 */
  #drag: { readonly id: string; readonly reference: Snapshot; readonly others: readonly Snapshot[] } | null = null;
  /** ギズモを付けている行(選んでいる行か、同時変形の参照アイテム)。 */
  #gizmoId: string | null = null;
  readonly #applied = new Map<string, Applied>();
  readonly #off: (() => void)[] = [];
  /** 簡易物理のドラッグ(最後に通れた姿勢 p0・水平の移動か・尺度か)。 */
  #physicsDrag: { readonly id: string; p0: ShapePose; readonly horizontal: boolean; readonly scale: boolean } | null = null;
  /** 簡易物理の上掛けを当てたモデル。 */
  readonly #physicsTinted = new Set<string>();
  /** 自分で確定した変形(場面からの写しで当たりを求め直さない)。 */
  readonly #ownCommits = new Set<string>();

  constructor(deps: Model3dControllerDeps) {
    this.#deps = deps;
    this.#schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.#cancelSchedule = deps.cancelSchedule ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.pickable = meshPickable(deps.layer);
    deps.layer.overlay.add(this.gizmo.root);
    this.gizmo.onChange = () => this.#gizmoChanged();
    this.#off.push(deps.layer.onBoundsChanged(() => deps.site.refreshFar()));
    deps.scene.setRenderListener(() => {
      this.syncLayer();
      deps.site.requestRender();
    });
    const self = this;
    this.before = {
      down: (x, y, time, press) => this.#down(x, y, time, press),
      move: (x, y) => void this.#dispatch({ type: 'move', x, y }),
      up: (x, y, time) => void this.#dispatch({ type: 'up', x, y, time }),
      cancel: () => this.#dispatch({ type: 'cancel' }),
      // 取らなかった押下の取り消しも調停へ渡す(pending を消す)。
      passCancel: () => void this.#dispatch({ type: 'cancel' }),
      hover: (x, y) => this.#hover(x, y),
      click: () => undefined,
      // キーはメニューの Escape とギズモの取り消しだけ(計測より先。詳細設計 §14.7.3)。
      key: (code) => this.#dispatch({ type: 'key', code }).some((c) => c.type === 'claim'),
      lookDelayPx: () => this.#state.lookDelayPx,
      // ギズモのドラッグ中は、視点(オービット)や入力欄のフォーカスによらず Escape を取り消しに使う(navigator が cancel を呼ぶ。機能設計 §13.11.3)。
      get dragging() {
        return self.#state.mode === 'gizmo';
      },
    };
    const before = this.before;
    this.gizmoClaim = {
      // ギズモのハンドルと、再配置のモードの Ctrl + 左(押した時点。点群の表示と同じ順 1・2)だけを受ける。
      down: (x, y, time, press) => press.button === 0 && (this.gizmoHitAt(x, y) || this.#relocateCtrl(press)) && before.down(x, y, time, press),
      move: (x, y) => before.move(x, y),
      up: (x, y, time) => before.up(x, y, time),
      cancel: () => before.cancel(),
      hover: (x, y) => before.hover(x, y),
      click: () => undefined,
      // キーはギズモのドラッグ中の Escape(取り消し)だけ。メニューはパノラマの表示が自分で閉じる。
      key: (code) => self.#state.mode === 'gizmo' && before.key(code),
      lookDelayPx: () => 0,
      get dragging() {
        return self.#state.mode === 'gizmo';
      },
    };
    this.after = {
      down: () => false,
      move: () => undefined,
      up: () => undefined,
      cancel: () => undefined,
      hover: () => undefined,
      click: (x, y, time, press) => void this.#dispatch({ type: 'click', x, y, button: press.button, time }),
      key: () => false,
      lookDelayPx: () => 0,
    };
  }

  /** 調停の状態(試験で確かめる)。 */
  get state(): ArbiterState {
    return this.#state;
  }

  /** lostpointercapture と window の blur を取り消しとして受ける(詳細設計 §14.7.3)。外す関数を返す。 */
  attach(canvas: Model3dCanvas, win: Model3dWindow): () => void {
    this.#canvas = canvas;
    const lost = (): void => void this.#dispatch({ type: 'cancel' });
    const blur = (): void => void this.#dispatch({ type: 'blur' });
    canvas.addEventListener('lostpointercapture', lost);
    win.addEventListener('blur', blur);
    const off = (): void => {
      canvas.removeEventListener('lostpointercapture', lost);
      win.removeEventListener('blur', blur);
      if (this.#canvas === canvas) this.#canvas = null;
    };
    this.#off.push(off);
    return off;
  }

  // ---- SiteModel3d ----

  bounds(): Box3 | null {
    return this.#deps.layer.bounds();
  }

  beforeRender(): void {
    this.syncLayer();
    this.#syncGizmo();
  }

  viewChanged(): void {
    if (this.#state.mode === 'menuOpen') this.#dispatch({ type: 'viewChange' });
  }

  /** ギズモをドラッグしている間は grabbing、ハンドルの上は grab(クロップの取っ手と同じ段。詳細設計 §13.9.2)。 */
  cursor(): string {
    if (this.#state.mode === 'gizmo') return 'grabbing';
    return this.gizmo.target !== null && this.gizmo.hoveredAxis !== null ? 'grab' : '';
  }

  /** メニューの項目を選んだ(メニューを閉じる)。 */
  menuSelected(): void {
    this.#dispatch({ type: 'menuSelect' });
  }

  /** モデルへ視点を移す(機能設計 §13.18.4): 表示中で読み込み済みなら箱の外接球、他は記録の位置と半径 2 m。 */
  focusModel(id: string): void {
    const row = this.#deps.scene.row(id);
    if (row === null) return;
    const box = row.visible ? this.#deps.layer.worldBox(id) : null;
    if (box !== null && !box.isEmpty()) {
      const c = box.getCenter(new Vector3());
      const radius = box.getSize(new Vector3()).length() / 2;
      this.#deps.site.fitSphere([c.x, c.y, c.z], radius > 0 ? radius : FOCUS_FALLBACK_RADIUS_M);
      return;
    }
    const p = row.working.position;
    this.#deps.site.fitSphere([p.x, p.y, p.z], FOCUS_FALLBACK_RADIUS_M);
  }

  /** 場面の状態を層へ写す(表示・エッジ・透過・枠・選択の枠・再配置の座標軸・確定した変形)。変わったものだけ当てる。 */
  syncLayer(): void {
    const { scene, layer } = this.#deps;
    const selectedId = scene.selectedId();
    const relocate = scene.mode() === 'relocate';
    const style = this.#deps.selectionBox();
    const seen = new Set<string>();
    for (const row of scene.rows()) {
      // 自分の確定(#commit)の印は、変形が変わらなかった確定(Z の軸を上げて同じ位置へ落とし直した等)でも、その確定の後の最初の同期で消す。
      // 残すと次の外からの変形(数値の入力・± のボタン)を自分の確定と取り違え、当たりを示さない。
      const own = this.#ownCommits.delete(row.id);
      if (layer.get(row.id) === null) continue;
      seen.add(row.id);
      const prev = this.#applied.get(row.id);
      const t = transformOf(row.working);
      const pose = JSON.stringify(t);
      const next: Applied = {
        visible: row.visible,
        edges: row.edges,
        transparent: row.transparent,
        boundingBox: row.boundingBox,
        selection: row.id === selectedId && style !== null ? `${style.color}/${style.opacity}` : null,
        axes: relocate && row.id === selectedId && row.visible,
        pose,
        urdf: urdfPoseSignature(attributeMap(row.working.attributes)),
        content: layer.get(row.id)!.content,
      };
      if (prev?.visible !== next.visible) layer.setVisible(row.id, next.visible);
      if (prev?.edges !== next.edges) layer.setEdges(row.id, next.edges);
      if (prev?.transparent !== next.transparent) layer.setTransparent(row.id, next.transparent);
      if (prev?.boundingBox !== next.boundingBox) layer.setBoundingBox(row.id, next.boundingBox);
      if (prev?.selection !== next.selection) layer.setSelectionBox(row.id, next.selection === null ? null : style);
      if (prev?.axes !== next.axes) layer.setAxes(row.id, next.axes);
      // ドラッグ中の外側は層が正なので、確定した値が変わったときだけ置き直す。
      if (prev?.pose !== next.pose && this.#drag === null) {
        layer.setPose(row.id, { position: [t.position.x, t.position.y, t.position.z], quaternion: [t.quaternion.x, t.quaternion.y, t.quaternion.z, t.quaternion.w], scale: [t.scale.x, t.scale.y, t.scale.z] });
        // 外から確定した変形(数値の入力・キャンセル)は遠平面と座標軸を合わせ直す。
        if (prev !== undefined) layer.commitTransform(row.id);
        // 数値の入力・± のボタンの後は、位置を変えずに当たりだけを表示する(詳細設計 §65.15.2)。
        if (prev !== undefined && !own && this.#deps.physics?.active() === true) this.#physicsPaint(row.id, this.#deps.physics.judge(row.id));
      }
      // 関節の値と寸法は属性が正。変わったとき・中身が替わったときに当て直し、箱と枠を求め直す。
      if (prev === undefined || prev.urdf !== next.urdf || prev.content !== next.content) {
        const attrs = attributeMap(row.working.attributes);
        if (applyUrdfPose(layer.get(row.id)!.content, attrs)) layer.setCorrections(row.id, resolveLoadCorrections(attrs, attributeOf(row.working, FILE_NAME_ATTRIBUTE) ?? ''));
      }
      this.#applied.set(row.id, next);
      // 置いた直後の待ち: 層に載ったら落とした位置を当てて確定する(未保存の変形。詳細設計 §65.15.1)。待ちは載った後に届くこともあるので毎回見る。
      this.#takeQueuedDrop(row.id);
    }
    for (const id of [...this.#applied.keys()]) if (!seen.has(id)) this.#applied.delete(id);
  }

  /** 置いた直後の待ちを受けて落とす(簡易物理が判定できるときだけ)。 */
  #takeQueuedDrop(id: string): void {
    const physics = this.#deps.physics;
    if (physics === undefined || !physics.active()) return;
    const hint = physics.takeQueued(id);
    if (hint === null) return;
    this.#physicsDrop(id, hint);
  }

  /** 落として位置を当て、確定する。outside は位置を変えずに判定なしの上掛けにする。 */
  #physicsDrop(id: string, hint: DropHint | null): void {
    const r = this.#deps.physics?.dropAt(id, hint) ?? null;
    if (r === null) return;
    this.#physicsPaint(id, r);
    const outer = this.#deps.layer.get(id)?.outer;
    if (r.position === null || outer === undefined) return;
    outer.position.set(r.position[0], r.position[1], r.position[2]);
    this.#commit([id]);
  }

  /** 判定を層へ当てる(上掛けと接触点。edge では上掛けを出さない。詳細設計 §65.13)。 */
  #physicsPaint(id: string, r: PhysicsOutcome | null): void {
    this.#physicsPaintAll([[id, r]]);
  }

  /** 複数のモデルの判定をまとめて塗る(前の上掛けを消してから、当たったモデルそれぞれと相手に上掛け、接触点はつないで示す)。 */
  #physicsPaintAll(results: readonly (readonly [string, PhysicsOutcome | null])[]): void {
    const { layer } = this.#deps;
    for (const t of this.#physicsTinted) layer.setPhysicsTint(t, null);
    this.#physicsTinted.clear();
    let origin: Vec3 | null = null;
    const contacts: Float32Array[] = [];
    for (const [id, r] of results) {
      if (r === null || r.kind === null || r.kind === 'edge') continue;
      const tint = r.kind === 'outside' ? 'outside' : 'hit';
      for (const t of [id, ...(tint === 'hit' ? r.models : [])]) {
        layer.setPhysicsTint(t, tint);
        this.#physicsTinted.add(t);
      }
      if (r.contacts !== null) {
        origin ??= r.origin;
        contacts.push(r.contacts);
      }
    }
    if (origin === null) {
      layer.setPhysicsContacts(null, null);
      return;
    }
    const all = new Float32Array(contacts.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of contacts) {
      all.set(c, at);
      at += c.length;
    }
    layer.setPhysicsContacts(origin, all);
  }

  /** 上掛けと接触点を消す。 */
  #physicsClear(): void {
    this.#physicsPaint('', null);
  }

  /** 読み込んだ可動モデルの関節(操作パネルの変形。詳細設計 §14.8.6)。読み込む前・URDF でなければ null。 */
  urdfJoints(id: string): UrdfJointInfo[] | null {
    const row = this.#deps.scene.row(id);
    const entry = this.#deps.layer.get(id);
    const robot = entry === null ? null : findUrdfRobot(entry.content);
    return row === null || robot === null ? null : urdfJointInfos(robot, attributeMap(row.working.attributes));
  }

  /** 関節を動かして `JN_` の属性を場面へ写す(未保存の印)。変形を止める行は受けない。 */
  setUrdfJoint(id: string, name: string, value: number): void {
    const { scene, layer } = this.#deps;
    const row = scene.row(id);
    const entry = layer.get(id);
    const robot = entry === null ? null : findUrdfRobot(entry.content);
    if (row === null || robot === null || !Number.isFinite(value) || transformBlocked(row, scene.busyTargets())) return;
    scene.commit([{ id, attributes: setUrdfJoint(robot, attributeMap(row.working.attributes), name, value) }]);
  }

  dispose(): void {
    this.#clearTimer();
    this.#release();
    for (const off of this.#off.splice(0)) off();
    this.gizmo.dispose();
    this.#deps.scene.setRenderListener(() => undefined);
  }

  // ---- 調停 ----

  #context(gizmoHit: boolean): ArbiterContext {
    return {
      relocateMode: this.#deps.scene.mode() === 'relocate',
      measureTool: this.#deps.measureTool(),
      menuOpen: this.#deps.menuOpen(),
      gizmoHit,
      visibleModels: this.#deps.scene.rows().some((r) => r.visible),
      gizmoOnly: this.#deps.gizmoOnly?.() ?? false,
    };
  }

  /** 画面の点が選んでいる 3D モデルのギズモに当たるか(計測の道具の間は偽)。スペースクリアの持ち手が押下の順 2 に使う(詳細設計 §62.22)。 */
  gizmoHitAt(x: number, y: number): boolean {
    if (this.#deps.measureTool()) return false;
    this.#syncGizmo();
    const { width, height } = this.#deps.site.viewSize();
    return this.gizmo.hitTest({ x, y, width, height }, this.#deps.site.camera) !== null;
  }

  /** 再配置のモードの Ctrl + 左の押下か(計測の道具・スペースクリアのセッションの間は偽。調停の順 2 と同じ条件)。 */
  #relocateCtrl(press: ClaimPress): boolean {
    return press.button === 0 && press.ctrl && this.#deps.scene.mode() === 'relocate' && !this.#deps.measureTool() && this.#deps.gizmoOnly?.() !== true;
  }

  /**
   * パノラマの表示の、印に当たらない 3 px 以内の左クリック(詳細設計 §14.7.1、機能設計 §20.3.5)。ギズモ・Ctrl の再配置に当たらない押下とそのクリックとして
   * 調停へ渡す(点群の表示と同じく、再配置のモードでなければ選び、再配置のモードならダブルクリックの再配置か時間切れの選択)。修飾キーは見ない。
   */
  panoClick(x: number, y: number, time: number): void {
    this.#hitAxis = null;
    this.#dispatch({ type: 'down', x, y, button: 0, ctrl: false, shift: false, alt: false, time });
    this.#dispatch({ type: 'click', x, y, button: 0, time });
  }

  #down(x: number, y: number, time: number, press: ClaimPress): boolean {
    this.#hitAxis = null;
    if (press.button === 0 && !this.#deps.measureTool()) {
      this.#syncGizmo();
      const { width, height } = this.#deps.site.viewSize();
      this.#hitAxis = this.gizmo.hitTest({ x, y, width, height }, this.#deps.site.camera);
    }
    const commands = this.#dispatch({ type: 'down', x, y, button: press.button, ctrl: press.ctrl, shift: press.shift, alt: press.alt, time }, press.pointerId);
    return commands.some((c) => c.type === 'claim');
  }

  /** 1 歩進めて命令を実行する。 */
  #dispatch(event: ArbiterEvent, pointerId: number | null = null): readonly ArbiterCommand[] {
    const prev = this.#state;
    const { state, commands } = step(prev, event, this.#context(this.#hitAxis !== null));
    this.#state = state;
    const holding = (m: ArbiterState['mode']): boolean => m === 'gizmo' || m === 'relocateHold';
    if (holding(state.mode) && !holding(prev.mode) && pointerId !== null) this.#capture(pointerId);
    for (const c of commands) this.#run(c);
    if (!holding(state.mode) && holding(prev.mode)) this.#release();
    return commands;
  }

  #run(c: ArbiterCommand): void {
    switch (c.type) {
      case 'setTimer':
        this.#clearTimer();
        this.#timer = this.#schedule(() => {
          this.#timer = null;
          this.#dispatch({ type: 'timeout' });
        }, c.ms);
        return;
      case 'clearTimer':
        this.#clearTimer();
        return;
      case 'gizmoBegin':
        this.#gizmoBegin(c.x, c.y);
        return;
      case 'gizmoDrag':
        this.gizmo.drag(c.x, c.y);
        return;
      case 'gizmoEnd':
        this.#gizmoEnd(c.cancelled);
        return;
      case 'relocateAt':
        this.#relocateAt(c.x, c.y);
        return;
      case 'selectAt':
        this.#selectAt(c.x, c.y);
        return;
      case 'openMenu': {
        const query = this.#deps.site.pickQuery(c.x, c.y);
        this.#deps.events.openMenu(c.x, c.y, query === null ? null : pickNearest([this.#deps.site.cloudPickable, this.pickable], query));
        return;
      }
      case 'closeMenu':
        this.#deps.events.closeMenu();
        return;
      default:
        return;
    }
  }

  #clearTimer(): void {
    if (this.#timer === null) return;
    this.#cancelSchedule(this.#timer);
    this.#timer = null;
  }

  #capture(pointerId: number): void {
    const canvas = this.#canvas;
    if (canvas === null) return;
    try {
      canvas.setPointerCapture(pointerId);
      this.#captured = pointerId;
    } catch {
      // 既に離したポインタ(捕まえられない)。取り消しは blur と時間切れが受ける。
    }
  }

  #release(): void {
    const canvas = this.#canvas;
    const id = this.#captured;
    this.#captured = null;
    if (canvas === null || id === null) return;
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }

  #hover(x: number | null, y: number | null): void {
    if (x === null || y === null || this.#deps.measureTool()) {
      this.gizmo.hover(null);
      return;
    }
    const { width, height } = this.#deps.site.viewSize();
    const axis = this.gizmo.hitTest({ x, y, width, height }, this.#deps.site.camera);
    if (axis !== this.gizmo.hoveredAxis) {
      this.gizmo.hover(axis);
      this.#deps.site.requestRender();
    }
  }

  // ---- ギズモ ----

  /** 選んでいる行にギズモを出すか決めて追従させる。計測の道具・処理中・ロック・非表示・移動回転スケール以外のモードでは隠す。 */
  #syncGizmo(): void {
    const { scene, layer } = this.#deps;
    const row = scene.selected();
    const mode = GIZMO_MODES[scene.mode()];
    const entry = row === null ? null : layer.get(row.id);
    const bim = row === null && !this.#deps.measureTool() ? (this.#deps.bim?.gizmoTarget() ?? null) : null;
    if (bim !== null) {
      // モデルを選んでいないときだけ、部材の代理に付ける(選択はモデルと部材で 1 つ)。
      const fresh = this.gizmo.target !== bim.object || this.gizmo.mode !== bim.mode;
      this.#gizmoId = BIM_GIZMO;
      this.gizmo.space = 'world';
      this.gizmo.uniformScale = false;
      this.gizmo.moveWithRotate = false;
      this.gizmo.attach(bim.object, bim.mode);
      if (fresh) this.#deps.bim?.gizmoAttached();
      this.gizmo.update(this.#deps.site.camera);
      return;
    }
    if (row === null || mode === undefined || entry === null || this.#deps.measureTool() || transformBlocked(row, scene.busyTargets())) {
      if (this.gizmo.target !== null) this.gizmo.detach();
      this.#gizmoId = null;
      return;
    }
    // 同時変形の移動と回転は参照アイテムに付ける(詳細設計 §14.8.7)。参照アイテムが変形を止める行なら選んでいる行。
    const ref = mode !== 'scale' && this.#deps.simultaneous() ? scene.row(scene.simultaneousRef() ?? '') : null;
    const refEntry = ref === null || transformBlocked(ref, scene.busyTargets()) ? null : layer.get(ref.id);
    this.#gizmoId = refEntry === null ? row.id : ref!.id;
    this.gizmo.space = scene.space() === 'object' ? 'local' : 'world';
    this.gizmo.uniformScale = this.#deps.scaleLocked();
    this.gizmo.moveWithRotate = this.#deps.moveWithRotate?.() ?? false;
    this.gizmo.attach((refEntry ?? entry).outer, mode);
    this.gizmo.update(this.#deps.site.camera);
  }

  /** 同時変形の対象(OFF なら選んでいる 1 件)と参照。変形を止める行と読み込む前の行は除く。 */
  #targets(): { readonly referenceId: string; readonly ids: readonly string[] } | null {
    const { scene, layer } = this.#deps;
    const busy = scene.busyTargets();
    const usable = (r: SceneRow): boolean => !transformBlocked(r, busy) && layer.get(r.id) !== null;
    const selected = scene.selected();
    if (!this.#deps.simultaneous()) return selected !== null && usable(selected) ? { referenceId: selected.id, ids: [selected.id] } : null;
    const ids = scene.rows().filter(usable).map((r) => r.id);
    if (ids.length === 0) return null;
    const ref = [scene.simultaneousRef(), selected?.id ?? null].find((id): id is string => id !== null && ids.includes(id)) ?? ids[0]!;
    return { referenceId: ref, ids };
  }

  #snapshot(id: string): Snapshot | null {
    const outer = this.#deps.layer.get(id)?.outer;
    return outer === undefined ? null : { id, position: outer.position.clone(), quaternion: outer.quaternion.clone() };
  }

  #gizmoBegin(x: number, y: number): void {
    const axis = this.#hitAxis;
    const target = this.gizmo.target;
    const selected = this.#gizmoId;
    if (axis === null || target === null || selected === null) return;
    const { width, height } = this.#deps.site.viewSize();
    if (!this.gizmo.begin(axis, { x, y, width, height }, this.#deps.site.camera)) return;
    if (selected === BIM_GIZMO) {
      this.#drag = { id: BIM_GIZMO, reference: { id: BIM_GIZMO, position: target.position.clone(), quaternion: target.quaternion.clone() }, others: [] };
      return;
    }
    const reference = this.#snapshot(selected);
    if (reference === null) return;
    // 同時変形は移動と回転だけ(スケールは選んでいる 1 件。機能設計 §13.10.2)。
    const targets = this.gizmo.mode === 'scale' ? null : this.#targets();
    const others = (targets?.ids ?? []).filter((id) => id !== selected).map((id) => this.#snapshot(id)).filter((s): s is Snapshot => s !== null);
    this.#drag = { id: selected, reference, others };
    // 簡易物理は単体のドラッグにだけ挟む(同時変形では呼ばない。詳細設計 §65.15.2)。
    const physics = this.#deps.physics;
    this.#physicsDrag = null;
    if (physics !== undefined && others.length === 0 && physics.active()) {
      this.#physicsClear();
      // 移動に添えた水平の回転の円弧は回転のドラッグとして渡す(§14.14.11)。
      physics.dragBegin(selected, axis, axis === 'rz' ? 'rotate' : this.gizmo.mode);
      const q = reference.quaternion;
      this.#physicsDrag = {
        id: selected,
        p0: { position: [reference.position.x, reference.position.y, reference.position.z], quaternion: [q.x, q.y, q.z, q.w] },
        horizontal: this.gizmo.mode === 'translate' && (axis === 'x' || axis === 'y' || axis === 'xy'),
        scale: this.gizmo.mode === 'scale',
      };
    }
  }

  /** ドラッグの途中: 参照の変化(回転 → 移動)を同時変形の他のモデルへ配る。 */
  #gizmoChanged(): void {
    const drag = this.#drag;
    if (drag?.id === BIM_GIZMO) {
      this.#deps.bim?.gizmoDrag();
      this.#deps.site.requestRender();
      return;
    }
    if (drag !== null && drag.others.length > 0) {
      const outer = this.#deps.layer.get(drag.id)?.outer;
      if (outer !== undefined) {
        const rotation = outer.quaternion.clone().multiply(drag.reference.quaternion.clone().invert());
        const move = outer.position.clone().sub(drag.reference.position);
        for (const o of drag.others) {
          const other = this.#deps.layer.get(o.id)?.outer;
          if (other === undefined) continue;
          other.quaternion.copy(rotation).multiply(o.quaternion);
          other.position.copy(o.position).sub(drag.reference.position).applyQuaternion(rotation).add(drag.reference.position).add(move);
        }
      }
    }
    const pd = this.#physicsDrag;
    if (pd !== null && drag?.id === pd.id) {
      const outer = this.#deps.layer.get(pd.id)?.outer;
      const physics = this.#deps.physics;
      // 尺度は形を離した時にしか作り直さないので止めず、当たりだけを示す。移動と回転は通れた姿勢に留める(§65.15.2)。
      const r =
        outer === undefined || physics === undefined
          ? null
          : pd.scale
            ? physics.judge(pd.id)
            : physics.dragMove(pd.id, pd.p0, { position: [outer.position.x, outer.position.y, outer.position.z], quaternion: [outer.quaternion.x, outer.quaternion.y, outer.quaternion.z, outer.quaternion.w] });
      if (outer !== undefined && r !== null && r.position !== null) {
        outer.position.set(r.position[0], r.position[1], r.position[2]);
        if (r.quaternion !== null) outer.quaternion.set(r.quaternion[0], r.quaternion[1], r.quaternion[2], r.quaternion[3]);
        pd.p0 = { position: r.position, quaternion: r.quaternion ?? pd.p0.quaternion };
      }
      this.#physicsPaint(pd.id, r);
    }
    this.#deps.site.requestRender();
  }

  #gizmoEnd(cancelled: boolean): void {
    const drag = this.#drag;
    if (drag?.id === BIM_GIZMO) {
      if (cancelled) this.gizmo.cancel();
      else this.gizmo.end();
      this.#drag = null;
      this.#deps.bim?.gizmoEnd(cancelled);
      this.#deps.site.requestRender();
      return;
    }
    const pd = this.#physicsDrag;
    this.#physicsDrag = null;
    if (cancelled) {
      if (pd !== null) {
        this.#deps.physics?.dragEnd(pd.id, true);
        this.#physicsClear();
      }
      this.gizmo.cancel();
      for (const o of drag?.others ?? []) {
        const other = this.#deps.layer.get(o.id)?.outer;
        if (other === undefined) continue;
        other.position.copy(o.position);
        other.quaternion.copy(o.quaternion);
      }
      this.#drag = null;
      this.#deps.site.requestRender();
      return;
    }
    const mode = this.gizmo.mode;
    const moved = this.gizmo.end();
    this.#drag = null;
    const physics = this.#deps.physics;
    if (pd !== null && physics !== undefined) {
      physics.dragEnd(pd.id, false);
      // 自由移動・Z の軸・回転・尺度の後は、その姿勢で落とし直す(尺度なら先に形を作り直す)。
      if (moved && !pd.horizontal) {
        if (mode === 'scale') physics.shapeChanged(pd.id);
        const r = physics.settle(pd.id);
        const outer = this.#deps.layer.get(pd.id)?.outer;
        if (r !== null && r.position !== null && outer !== undefined) outer.position.set(r.position[0], r.position[1], r.position[2]);
        this.#physicsPaint(pd.id, r);
      }
    }
    if (moved && drag !== null) this.#commit([drag.id, ...drag.others.map((o) => o.id)]);
    // 同時変形の後は位置を変えずに当たりだけを表示する。
    if (moved && drag !== null && drag.others.length > 0 && physics?.active() === true) this.#physicsPaintAll([drag.id, ...drag.others.map((o) => o.id)].map((id) => [id, physics.judge(id)] as const));
  }

  /** 外側の変形を場面へ写す(未保存の印。描き直しは 1 回)。 */
  #commit(ids: readonly string[]): void {
    const { layer, scene } = this.#deps;
    const changes = ids.flatMap((id) => {
      const outer = layer.get(id)?.outer;
      return outer === undefined ? [] : [{ id, transform: transformFromObject(outer) }];
    });
    if (changes.length === 0) return;
    for (const c of changes) this.#ownCommits.add(c.id);
    scene.commit(changes);
    for (const c of changes) layer.commitTransform(c.id);
    this.#deps.site.refreshFar();
  }

  // ---- 拾う口 ----

  /**
   * 選択はメッシュの源だけに問い、点群に隠れていても当たる。当たらなければ選択を変えない(機能設計 §13.11.2)。
   * パノラマの表示の間は、今のパノラマの奥行きの画像で隠れる当たりを外し、部材を拾わない(機能設計 §20.3.5)。
   */
  #selectAt(x: number, y: number): void {
    const site = this.#deps.site;
    // POI の印に当たるクリックは POI を選ぶ(印はモデルより上に描く)。モデルの選択は変えない(機能設計 §13.11.3)。
    if (site.poiAt(x, y)) return;
    const query = site.pickQuery(x, y);
    if (query === null) return;
    const mesh = pickMesh(this.#deps.layer, query);
    const hit = mesh !== null && site.panoHides(mesh.point) ? null : mesh;
    // 画面から拾うモードの受け手が引き取れば、モデルも部材も選ばない(詳細設計 §63.5.2。移植元の handleSelectionClick と同じく選択より先)。
    if (hit !== null && this.#deps.scene.offerPickClick(hit.id)) {
      this.#deps.site.requestRender();
      return;
    }
    const bim = this.#deps.bim;
    if (bim !== undefined) {
      // 部材の拾う口を加え、最も手前の側を選ぶ。選択はモデルと部材で 1 つ(詳細設計 §18.5.6)。
      const member = site.panoOn ? null : bim.pickAt(query);
      if (member !== null && (hit === null || member.depth < hit.depth)) {
        if (this.#deps.scene.selectedId() !== null) this.#deps.scene.select(null);
        bim.select(member.id);
        this.#deps.site.requestRender();
        return;
      }
      if (bim.selected() !== null) bim.select(null);
    }
    if (hit === null) return;
    this.#deps.scene.select(hit.id);
    this.#deps.site.requestRender();
  }

  /**
   * 再配置(機能設計 §13.19.3): 点群(パノラマの表示の間は今のパノラマの奥行きの画像の面。site.groundPickable)とメッシュから拾い、
   * 移動制限・基準点・姿勢補正に従って動かす。拾えなければ動かさない。
   */
  #relocateAt(x: number, y: number): void {
    const { site, layer } = this.#deps;
    const query = site.pickQuery(x, y);
    if (query === null) return;
    const hit = pickNearest([site.groundPickable, this.pickable], query);
    if (hit === null) return;
    const targets = this.#targets();
    if (targets === null) return;
    const settings = this.#deps.relocation();
    let normal: Vec3 | null = null;
    if (settings.limit === 'horizontal' && settings.alignToFace) {
      if (hit.source !== 'cloud') normal = hit.normal ?? null;
      else {
        normal = fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal;
        if (normal === null) this.#deps.events.planeFitFailed();
      }
    }
    const reference = layer.get(targets.referenceId)?.outer;
    if (reference === undefined) return;
    const plan = relocationPlan(
      { position: reference.position.clone(), quaternion: reference.quaternion.clone(), scale: reference.scale.clone(), localBox: layer.localBox(targets.referenceId) },
      { x: hit.point[0], y: hit.point[1], z: hit.point[2] },
      settings,
      normal === null ? null : { x: normal[0], y: normal[1], z: normal[2] },
    );
    const outers = targets.ids.flatMap((id) => {
      const o = layer.get(id)?.outer;
      return o === undefined ? [] : [o];
    });
    if (!applyRelocation(plan, reference, outers)) return;
    // 簡易物理: 移動制限が垂直のみでなく対象が 1 件なら、当たりを手がかりに落とす(詳細設計 §65.15.1)。
    const physics = this.#deps.physics;
    if (physics !== undefined && settings.limit !== 'vertical' && targets.ids.length === 1 && physics.active()) {
      const faceNormal = hit.source !== 'cloud' ? (hit.normal ?? null) : (normal ?? fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal);
      // 再配置の計画で決めた xy(基準点の扱いを含む)を保ち、z と横向きの面のずらしだけを受ける。
      const r = physics.dropAt(targets.ids[0]!, { point: hit.point, source: hit.source === 'mesh' ? 'mesh' : 'cloud', normal: faceNormal, view: query.ray.direction }, true);
      this.#physicsPaint(targets.ids[0]!, r);
      if (r !== null && r.position !== null) reference.position.set(r.position[0], r.position[1], r.position[2]);
    }
    this.#commit(targets.ids);
    // 垂直のみの再配置は落とさず、位置を当てた後の当たりだけを示す(数値の入力・± と同じ)。
    if (physics !== undefined && settings.limit === 'vertical' && targets.ids.length === 1 && physics.active()) this.#physicsPaint(targets.ids[0]!, physics.judge(targets.ids[0]!));
  }
}

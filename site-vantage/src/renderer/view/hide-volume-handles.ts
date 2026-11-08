// スペースクリアのセッションの入力の持ち手 HideSessionInput と、ハンドルの置き場・当たり・層 HideHandleLayer(詳細設計 §62.18・§62.19、機能設計 §62.4.3〜§62.4.8)。
// 移植元は mmview2 の pc-hide-volume-session.service.ts(入力)と pc-hide-volume-scene.ts(ハンドルの見た目)。
// ギズモは 3D モデルの調停の実体を借りず、別の TransformGizmo を代理の Object3D に付ける(§62.17.1)。再配置の判定は input-arbiter.ts の step を自前の状態で回す(§62.17.3)。
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  type Material,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  type Scene,
  Shape,
  ShapeGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import type { ClaimPress, PointerClaim } from './cloud-navigator.ts';
import { CLICK_MOVE_PX } from './constants.ts';
import {
  type HideNotice,
  type HideProxyPose,
  type HideSession,
  type HideSessionShape,
  closestZOnVertical,
  dragCorner,
  hideLocalBox,
  hideMarkerPoints,
  hidePivotPlate,
  hideProxyPose,
  hideShapeIssue,
  insertVertex,
  metersPerPx,
  moveVertex,
  rayToFloor,
  shapeCenter,
  shapeFromProxy,
  topFromDrag,
} from './hide-volume-session.ts';
import { type GizmoAxis, TransformGizmo } from './model3d/gizmo.ts';
import { type ArbiterCommand, type ArbiterEvent, type ArbiterState, IDLE, step } from './model3d/input-arbiter.ts';
import { OVERLAY_RENDER_ORDER } from './model3d/model3d-layer.ts';
import { fitPlaneAt } from './model3d/plane-fit.ts';
import { applyRelocation, relocationPlan } from './model3d/relocation.ts';
import { type DrawnNode, type PickQuery, type Pickable, pickNearest } from './pick.ts';

export { hideMarkerPoints };

/** ハンドルの種類。 */
export type HideHandleKind = 'corner' | 'vertex' | 'mid' | 'height';

/** 画面へ写したハンドル(描く面の左上からの CSS の px。p はサイト座標)。 */
export interface HideHandle {
  readonly kind: HideHandleKind;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly p: Vec3;
  readonly selected: boolean;
}

/** ハンドルの当たりの半径(px。詳細設計 §62.18.1)。 */
export const HIDE_HANDLE_HIT_PX = { height: 16, point: 14 } as const;

/** 形状編集のモードで置いた後だけ、ハンドルを画面へ写す(写せないものは除く)。 */
export function placeHideHandles(s: HideSession | null, project: (p: Vec3) => { readonly x: number; readonly y: number } | null): HideHandle[] {
  const shape = s?.shape ?? null;
  if (s === null || shape === null || s.mode !== 'shape') return [];
  const out: HideHandle[] = [];
  const put = (kind: HideHandleKind, index: number, p: Vec3, selected = false): void => {
    const q = project(p);
    if (q !== null) out.push({ kind, index, x: q.x, y: q.y, p, selected });
  };
  const vs = shape.vertices;
  if (shape.kind === 'rect') {
    vs.forEach(([x, y], i) => put('corner', i, [x, y, shape.bottom]));
  } else {
    vs.forEach(([x, y], i) => put('vertex', i, [x, y, shape.bottom], s.selected === i));
    vs.forEach(([x, y], i) => {
      const [nx, ny] = vs[(i + 1) % vs.length]!;
      put('mid', i, [(x + nx) / 2, (y + ny) / 2, shape.bottom]);
    });
  }
  const c = shapeCenter(shape);
  put('height', 0, [c[0], c[1], shape.top]);
  return out;
}

/** 当たったハンドル: 高さ(16 px 以内)→ 頂点・角(14 px)→ 中点(14 px)の順で、前の種類に当たればそれを採る。同じ種類は近いもの。 */
export function pickHideHandle(handles: readonly HideHandle[], x: number, y: number): HideHandle | null {
  const groups: readonly (readonly [readonly HideHandleKind[], number])[] = [
    [['height'], HIDE_HANDLE_HIT_PX.height],
    [['vertex', 'corner'], HIDE_HANDLE_HIT_PX.point],
    [['mid'], HIDE_HANDLE_HIT_PX.point],
  ];
  for (const [kinds, r] of groups) {
    let best: HideHandle | null = null;
    let bestD = Infinity;
    for (const h of handles) {
      if (!kinds.includes(h.kind)) continue;
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= r && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best !== null) return best;
  }
  return null;
}

// ---- ハンドルの層(詳細設計 §62.19)----

export const HIDE_HANDLE_GROUP_NAME = 'sv-hide-volume-handles';
/** ハンドルの色と大きさ(mmview2 pc-hide-volume-scene.ts の値)。 */
export const HIDE_HANDLE_STYLE = {
  color: 0x00e5ff,
  selectedColor: 0xff3d00,
  edgeColor: 0xffffff,
  plateColor: 0xff6600,
  vertexPx: 24,
  midOpacity: 0.4,
  selectedOuterPx: 36,
  selectedInnerPx: 30,
  cornerPx: 12,
  /** 角の四角の白の地(縁は水色の 12 px の四角)。 */
  cornerInnerPx: 8,
  markerPx: 6,
  heightPx: 22,
  heightThickness: 0.6,
  topFillOpacity: 0.3,
  plateOpacity: 0.6,
} as const;

/** 層へ渡すもの(null で全部消す)。 */
export interface HideHandleView {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 描く面の高さ(CSS の px)。 */
  readonly heightPx: number;
  readonly handles: readonly HideHandle[];
  /** 頂点の印(形状編集以外のモードの多角形)。 */
  readonly markers: readonly Vec3[];
  /** 高さのドラッグの間だけ、上面の塗りの形。 */
  readonly top: HideSessionShape | null;
  /** 基準面の板の 4 隅(サイト座標)。 */
  readonly plate: readonly Vec3[] | null;
}

export interface HideHandleProbe {
  readonly handles: number;
  readonly markers: number;
  readonly topFill: boolean;
  readonly plate: boolean;
}

const noRaycast = (): void => {};

type Disc = 'vertex' | 'mid' | 'selectedOuter' | 'selectedInner' | 'marker';
type Square = 'cornerEdge' | 'cornerFill';

export class HideHandleLayer {
  readonly group = new Group();
  readonly #circle = new CircleGeometry(0.5, 32);
  readonly #square = new PlaneGeometry(1, 1);
  readonly #box = new BoxGeometry(1, 1, 1);
  readonly #materials: Record<Disc | Square | 'height' | 'top' | 'plate', MeshBasicMaterial>;
  readonly #pools = new Map<string, Mesh[]>();
  readonly #used = new Map<string, number>();
  #top: { readonly key: string; readonly mesh: Mesh } | null = null;
  #plate: { readonly key: string; readonly mesh: Mesh } | null = null;
  #probe: HideHandleProbe = { handles: 0, markers: 0, topFill: false, plate: false };

  constructor(scene?: Scene) {
    this.group.name = HIDE_HANDLE_GROUP_NAME;
    this.group.visible = false;
    const st = HIDE_HANDLE_STYLE;
    const m = (color: number, opacity = 1, side = false): MeshBasicMaterial =>
      new MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, ...(side ? { side: DoubleSide } : {}) });
    this.#materials = {
      vertex: m(st.color),
      mid: m(st.color, st.midOpacity),
      selectedOuter: m(st.edgeColor),
      selectedInner: m(st.selectedColor),
      marker: m(st.color),
      cornerEdge: m(st.color),
      cornerFill: m(st.edgeColor),
      height: m(st.color),
      top: m(st.color, st.topFillOpacity, true),
      plate: m(st.plateColor, st.plateOpacity, true),
    };
    scene?.add(this.group);
  }

  /** 描き直す(null で全部消す)。円と四角はカメラへ向け、画面の px の大きさに縮める。 */
  update(view: HideHandleView | null): void {
    for (const k of this.#pools.keys()) this.#used.set(k, 0);
    if (view === null) {
      this.#hideUnused();
      this.#setTop(null);
      this.#setPlate(null);
      this.group.visible = false;
      this.#probe = { handles: 0, markers: 0, topFill: false, plate: false };
      return;
    }
    const st = HIDE_HANDLE_STYLE;
    const cam = view.camera;
    cam.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const facing = cam.getWorldQuaternion(new Quaternion());
    const ortho = (cam as Partial<OrthographicCamera>).isOrthographicCamera === true ? cam as OrthographicCamera : null;
    const camLike = ortho !== null ? { fov: 0, orthoHeight: (ortho.top - ortho.bottom) / ortho.zoom } : { fov: (cam as PerspectiveCamera).fov };
    const mpp = (p: Vec3): number => metersPerPx(camLike, view.heightPx, eye.distanceTo(new Vector3(p[0], p[1], p[2])));
    const flat = (pool: Disc | Square, p: Vec3, px: number, order: number): void => {
      const mesh = this.#take(pool, pool === 'cornerEdge' || pool === 'cornerFill' ? this.#square : this.#circle, order);
      mesh.position.set(p[0], p[1], p[2]);
      mesh.quaternion.copy(facing);
      mesh.scale.setScalar(Math.max(px * mpp(p), 1e-6));
    };
    for (const h of view.handles) {
      switch (h.kind) {
        case 'vertex':
          if (h.selected) {
            flat('selectedOuter', h.p, st.selectedOuterPx, 1);
            flat('selectedInner', h.p, st.selectedInnerPx, 2);
          } else flat('vertex', h.p, st.vertexPx, 1);
          break;
        case 'mid':
          flat('mid', h.p, st.vertexPx, 1);
          break;
        case 'corner':
          flat('cornerEdge', h.p, st.cornerPx, 1);
          flat('cornerFill', h.p, st.cornerInnerPx, 2);
          break;
        default: {
          const mesh = this.#take('height', this.#box, 1);
          const k = mpp(h.p);
          mesh.position.set(h.p[0], h.p[1], h.p[2]);
          mesh.quaternion.identity();
          mesh.scale.set(st.heightPx * k, st.heightPx * k, st.heightPx * st.heightThickness * k);
        }
      }
    }
    for (const p of view.markers) flat('marker', p, st.markerPx, 1);
    this.#hideUnused();
    this.#setTop(view.top);
    this.#setPlate(view.plate);
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    this.#probe = { handles: view.handles.length, markers: view.markers.length, topFill: view.top !== null, plate: view.plate !== null };
  }

  probe(): HideHandleProbe {
    return this.#probe;
  }

  /** 群の下の材質(試験で描き方を確かめる)。 */
  materials(): readonly MeshBasicMaterial[] {
    return Object.values(this.#materials);
  }

  dispose(): void {
    this.update(null);
    for (const pool of this.#pools.values()) for (const m of pool) m.removeFromParent();
    this.#pools.clear();
    this.#used.clear();
    for (const g of [this.#circle, this.#square, this.#box]) g.dispose();
    for (const m of Object.values(this.#materials) as Material[]) m.dispose();
    this.group.removeFromParent();
  }

  #take(pool: Disc | Square | 'height', geometry: BufferGeometry, order: number): Mesh {
    const list = this.#pools.get(pool) ?? [];
    this.#pools.set(pool, list);
    const n = this.#used.get(pool) ?? 0;
    this.#used.set(pool, n + 1);
    let mesh = list[n];
    if (mesh === undefined) {
      mesh = this.#mesh(geometry, this.#materials[pool], order);
      list.push(mesh);
    }
    mesh.visible = true;
    return mesh;
  }

  #mesh(geometry: BufferGeometry, material: MeshBasicMaterial, order: number): Mesh {
    const mesh = new Mesh(geometry, material);
    mesh.renderOrder = OVERLAY_RENDER_ORDER + order;
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    this.group.add(mesh);
    return mesh;
  }

  #hideUnused(): void {
    for (const [k, list] of this.#pools) {
      const n = this.#used.get(k) ?? 0;
      list.forEach((m, i) => (m.visible = i < n));
    }
  }

  /** 上面の塗り(凹形も形どおり)。形が変わったときだけ作り直す。 */
  #setTop(shape: HideSessionShape | null): void {
    const key = shape === null ? '' : JSON.stringify([shape.vertices, shape.top]);
    if (this.#top?.key === key) return;
    if (this.#top !== null) {
      this.#top.mesh.geometry.dispose();
      this.#top.mesh.removeFromParent();
      this.#top = null;
    }
    if (shape === null || shape.vertices.length < 3) return;
    const o = shape.vertices[0]!;
    const geometry = new ShapeGeometry(new Shape(shape.vertices.map(([x, y]) => new Vector2(x - o[0], y - o[1]))));
    const mesh = this.#mesh(geometry, this.#materials.top, 0);
    mesh.position.set(o[0], o[1], shape.top);
    this.#top = { key, mesh };
  }

  /** 基準面の板(4 隅の面、両面)。 */
  #setPlate(plate: readonly Vec3[] | null): void {
    const key = plate === null ? '' : JSON.stringify(plate);
    if (this.#plate?.key === key) return;
    if (this.#plate !== null) {
      this.#plate.mesh.geometry.dispose();
      this.#plate.mesh.removeFromParent();
      this.#plate = null;
    }
    if (plate === null || plate.length !== 4) return;
    const o = plate[0]!;
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(plate.flatMap((p) => [p[0] - o[0], p[1] - o[1], p[2] - o[2]]), 3));
    geometry.setIndex([0, 1, 2, 0, 2, 3]);
    const mesh = this.#mesh(geometry, this.#materials.plate, 0);
    mesh.position.set(o[0], o[1], o[2]);
    this.#plate = { key, mesh };
  }
}

// ---- 入力の持ち手(詳細設計 §62.18)----

/** 持ち手の口(HideVolumeService・SiteViewController・層とギズモ)。 */
export interface HideSessionInputDeps {
  session(): HideSession | null;
  setShape(shape: HideSessionShape, notice: HideNotice | null): void;
  selectVertex(index: number | null): void;
  place(p: Vec3): void;
  removeSelected(): void;
  camera(): PerspectiveCamera | OrthographicCamera;
  size(): { readonly width: number; readonly height: number };
  pickQuery(x: number, y: number): PickQuery | null;
  project(p: Vec3): { readonly x: number; readonly y: number } | null;
  readonly cloudPickable: Pickable;
  pickables(): readonly Pickable[];
  drawnNodes(): readonly DrawnNode[];
  readonly gizmo: TransformGizmo;
  readonly layer: Pick<HideHandleLayer, 'update'>;
  planeFitFailed(): void;
  requestRender(): void;
  cursorChanged(): void;
  /** 試験で差し替える(既定は setTimeout・clearTimeout)。 */
  schedule?(fn: () => void, ms: number): unknown;
  cancelSchedule?(handle: unknown): void;
}

/** ハンドルのドラッグの状態。 */
type HandleDrag =
  | { readonly kind: 'corner'; readonly index: number; readonly shape0: HideSessionShape }
  | { readonly kind: 'vertex'; readonly index: number; readonly shape0: HideSessionShape; moved: boolean }
  | { readonly kind: 'mid'; readonly index: number; readonly shape0: HideSessionShape; readonly x0: number; readonly y0: number; inserted: number | null }
  | { readonly kind: 'height'; readonly shape0: HideSessionShape; readonly y0: number; readonly z0: number | null; readonly k: number };

/** 代理の物の Z 軸まわりの角(度)。 */
function proxyDeg(q: Quaternion): number {
  return (2 * Math.atan2(q.z, q.w) * 180) / Math.PI;
}

export class HideSessionInput implements PointerClaim {
  readonly #deps: HideSessionInputDeps;
  /** ギズモを付ける代理の物(シーンに入れない)。 */
  readonly proxy = new Object3D();
  #drag: HandleDrag | null = null;
  /** ギズモのドラッグ(押した時の形と代理の姿勢)。 */
  #gizmoDrag: { readonly shape0: HideSessionShape; readonly pose0: HideProxyPose } | null = null;
  #hitAxis: GizmoAxis | null = null;
  #state: ArbiterState = IDLE;
  #timer: unknown = null;
  #hovering = false;
  #handles: HideHandle[] = [];
  readonly #schedule: (fn: () => void, ms: number) => unknown;
  readonly #cancelSchedule: (handle: unknown) => void;

  constructor(deps: HideSessionInputDeps) {
    this.#deps = deps;
    this.#schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
    this.#cancelSchedule = deps.cancelSchedule ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    deps.gizmo.onChange = () => this.#gizmoChanged();
  }

  /** セッションの間か(クロップの持ち手を退かせる)。 */
  active(): boolean {
    return this.#deps.session() !== null;
  }

  /** 置く前か(POI のクリックへ渡さない)。 */
  placing(): boolean {
    const s = this.#deps.session();
    return s !== null && s.shape === null;
  }

  /** ハンドル・ギズモのドラッグの間だけ真(入力欄のフォーカスによらず Escape を受ける)。 */
  get dragging(): boolean {
    return this.#drag !== null || this.#state.mode === 'gizmo';
  }

  /** 高さのドラッグの間か(上面の塗り)。 */
  get topFill(): boolean {
    return this.#drag?.kind === 'height';
  }

  /** 最後に置いたハンドル(試験の口)。 */
  get handles(): readonly HideHandle[] {
    return this.#handles;
  }

  cursor(): string {
    if (this.dragging) return 'grabbing';
    return this.#hovering ? 'grab' : '';
  }

  down(x: number, y: number, time: number, press: ClaimPress): boolean {
    const s = this.#deps.session();
    this.#hitAxis = null;
    if (s === null || s.shape === null || press.button !== 0 || press.shift || press.alt) return false;
    if (!press.ctrl && s.mode === 'shape') {
      const h = pickHideHandle(this.#placeHandles(s), x, y);
      if (h === null) return false;
      this.#beginHandle(s.shape, h, x, y);
      this.#deps.cursorChanged();
      return true;
    }
    if (this.#deps.gizmo.target !== null) {
      const { width, height } = this.#deps.size();
      this.#hitAxis = this.#deps.gizmo.hitTest({ x, y, width, height }, this.#deps.camera());
    }
    return this.#dispatch({ type: 'down', x, y, button: press.button, ctrl: press.ctrl, shift: press.shift, alt: press.alt, time }).some((c) => c.type === 'claim');
  }

  move(x: number, y: number): void {
    if (this.#drag !== null) {
      this.#moveHandle(x, y);
      return;
    }
    this.#dispatch({ type: 'move', x, y });
  }

  up(x: number, y: number, time: number): void {
    if (this.#drag !== null) {
      this.#endHandle();
      return;
    }
    this.#dispatch({ type: 'up', x, y, time });
  }

  cancel(): void {
    if (this.#drag !== null) {
      this.#revertHandle();
      return;
    }
    this.#dispatch({ type: 'cancel' });
  }

  passCancel(): void {
    this.#dispatch({ type: 'cancel' });
  }

  hover(x: number | null, y: number | null): void {
    const s = this.#deps.session();
    let over = false;
    if (x !== null && y !== null && s !== null && s.shape !== null) {
      if (s.mode === 'shape') over = pickHideHandle(this.#placeHandles(s), x, y) !== null;
      else if (this.#deps.gizmo.target !== null) {
        const { width, height } = this.#deps.size();
        const axis = this.#deps.gizmo.hitTest({ x, y, width, height }, this.#deps.camera());
        this.#deps.gizmo.hover(axis);
        over = axis !== null;
      }
    } else this.#deps.gizmo.hover(null);
    if (over !== this.#hovering) {
      this.#hovering = over;
      this.#deps.cursorChanged();
      this.#deps.requestRender();
    }
  }

  click(x: number, y: number, time: number, press: ClaimPress): void {
    const s = this.#deps.session();
    if (s === null) return;
    if (s.shape === null) {
      if (press.button !== 0) return;
      const query = this.#deps.pickQuery(x, y);
      const hit = query === null ? null : pickNearest([this.#deps.cloudPickable], query);
      if (hit !== null) this.#deps.place(hit.point);
      return;
    }
    this.#dispatch({ type: 'click', x, y, button: press.button, time });
  }

  key(code: string): boolean {
    if (this.#drag !== null) {
      if (code !== 'Escape') return false;
      this.#revertHandle();
      return true;
    }
    if (this.#state.mode === 'gizmo') return this.#dispatch({ type: 'key', code }).some((c) => c.type === 'claim');
    const s = this.#deps.session();
    if ((code === 'Delete' || code === 'Backspace') && s !== null && s.shape?.kind === 'polygon' && s.mode === 'shape' && s.selected !== null) {
      this.#deps.removeSelected();
      return true;
    }
    return false;
  }

  lookDelayPx(): number {
    return 0;
  }

  /** 描く前: 代理の物とギズモの付け外しと追従、ハンドルを層へ渡す。 */
  prepareFrame(): void {
    const s = this.#deps.session();
    const gizmo = this.#deps.gizmo;
    const shape = s?.shape ?? null;
    if (s === null || shape === null) {
      if (gizmo.target !== null) gizmo.detach();
      this.#handles = [];
      this.#deps.layer.update(null);
      return;
    }
    if (s.mode === 'move' || s.mode === 'rotate') {
      if (this.#gizmoDrag === null) this.#placeProxy(shape);
      gizmo.space = shape.kind === 'rect' && s.space === 'object' ? 'local' : 'world';
      const axes: ReadonlySet<GizmoAxis> | null = s.mode === 'rotate' ? new Set<GizmoAxis>(['z']) : null;
      const cur = gizmo.axes;
      if ((cur === null) !== (axes === null) || (cur !== null && axes !== null && (cur.size !== axes.size || ![...axes].every((a) => cur.has(a))))) gizmo.axes = axes;
      gizmo.attach(this.proxy, s.mode === 'rotate' ? 'rotate' : 'translate');
      gizmo.update(this.#deps.camera());
    } else if (gizmo.target !== null) gizmo.detach();
    const handles = this.#placeHandles(s);
    const plate = s.mode === 'relocate' ? hidePivotPlate(shape, s.relocation.pivot) : null;
    this.#deps.layer.update({
      camera: this.#deps.camera(),
      heightPx: this.#deps.size().height,
      handles,
      markers: hideMarkerPoints(s),
      top: this.topFill ? shape : null,
      plate,
    });
  }

  #placeHandles(s: HideSession): HideHandle[] {
    this.#handles = placeHideHandles(s, (p) => this.#deps.project(p));
    return this.#handles;
  }

  #placeProxy(shape: HideSessionShape): void {
    const pose = hideProxyPose(shape);
    this.proxy.position.set(pose.position[0], pose.position[1], pose.position[2]);
    this.proxy.quaternion.setFromAxisAngle(new Vector3(0, 0, 1), (pose.deg * Math.PI) / 180);
    this.proxy.scale.set(1, 1, 1);
    this.proxy.updateMatrixWorld(true);
  }

  #proxyPose(): HideProxyPose {
    const p = this.proxy.position;
    return { position: [p.x, p.y, p.z], deg: proxyDeg(this.proxy.quaternion) };
  }

  // ---- ハンドル ----

  #ray(x: number, y: number): { readonly origin: Vec3; readonly direction: Vec3 } | null {
    return this.#deps.pickQuery(x, y)?.ray ?? null;
  }

  #beginHandle(shape: HideSessionShape, h: HideHandle, x: number, y: number): void {
    if (h.kind === 'height') {
      const c = shapeCenter(shape);
      const ray = this.#ray(x, y);
      const z0 = ray === null ? null : closestZOnVertical(c, ray.origin, ray.direction);
      let k = 0;
      if (z0 === null) {
        const cam = this.#deps.camera();
        const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
        const ortho = (cam as Partial<OrthographicCamera>).isOrthographicCamera === true ? (cam as OrthographicCamera) : null;
        const camLike = ortho !== null ? { fov: 0, orthoHeight: (ortho.top - ortho.bottom) / ortho.zoom } : { fov: (cam as PerspectiveCamera).fov };
        k = metersPerPx(camLike, this.#deps.size().height, eye.distanceTo(new Vector3(c[0], c[1], shape.top)));
      }
      this.#drag = { kind: 'height', shape0: shape, y0: y, z0, k };
      this.#deps.requestRender();
      return;
    }
    if (h.kind === 'corner') this.#drag = { kind: 'corner', index: h.index, shape0: shape };
    else if (h.kind === 'vertex') {
      this.#drag = { kind: 'vertex', index: h.index, shape0: shape, moved: false };
      this.#deps.selectVertex(h.index);
    } else this.#drag = { kind: 'mid', index: h.index, shape0: shape, x0: x, y0: y, inserted: null };
  }

  #moveHandle(x: number, y: number): void {
    const d = this.#drag;
    /* v8 ignore next -- 呼び手が #drag を確かめている */
    if (d === null) return;
    if (d.kind === 'height') {
      let delta: number;
      if (d.z0 !== null) {
        const ray = this.#ray(x, y);
        const z = ray === null ? null : closestZOnVertical(shapeCenter(d.shape0), ray.origin, ray.direction);
        if (z === null) return;
        delta = z - d.z0;
      } else delta = (d.y0 - y) * d.k;
      this.#deps.setShape(topFromDrag(d.shape0, d.shape0.top, delta), null);
      return;
    }
    const ray = this.#ray(x, y);
    const p = ray === null ? null : rayToFloor(ray.origin, ray.direction, d.shape0.bottom);
    if (p === null) return;
    if (d.kind === 'corner') {
      this.#deps.setShape(dragCorner(d.shape0, d.index, p), null);
      return;
    }
    if (d.kind === 'vertex') {
      d.moved = true;
      this.#deps.setShape(moveVertex(d.shape0, d.index, p), null);
      return;
    }
    if (d.inserted === null) {
      if (Math.hypot(x - d.x0, y - d.y0) <= CLICK_MOVE_PX) return;
      const r = insertVertex(d.shape0, d.index, p);
      if (r === 'vertexLimit') {
        this.#drag = null;
        this.#deps.setShape(d.shape0, 'vertexLimit');
        this.#deps.cursorChanged();
        return;
      }
      d.inserted = r.index;
      this.#deps.setShape(r.shape, null);
      this.#deps.selectVertex(r.index);
      return;
    }
    this.#deps.setShape(moveVertex(insertedBase(d.shape0, d.index, d.inserted), d.inserted, p), null);
  }

  #endHandle(): void {
    const d = this.#drag;
    this.#drag = null;
    /* v8 ignore next -- 呼び手が #drag を確かめている */
    if (d === null) return;
    const s = this.#deps.session();
    const shape = s?.shape ?? null;
    if ((d.kind === 'vertex' || d.kind === 'mid') && shape !== null && shape.kind === 'polygon' && shape !== d.shape0) {
      const issue: HideNotice | null = hideShapeIssue(shape.vertices);
      if (issue !== null) {
        // 選び直しは知らせを消すので、形と知らせを戻す前に外す。
        if (d.kind === 'mid') this.#deps.selectVertex(null);
        this.#deps.setShape(d.shape0, issue);
      }
    }
    this.#deps.cursorChanged();
    this.#deps.requestRender();
  }

  #revertHandle(): void {
    const d = this.#drag;
    this.#drag = null;
    if (d === null) return;
    if (d.kind === 'mid' && d.inserted !== null) this.#deps.selectVertex(null);
    this.#deps.setShape(d.shape0, null);
    this.#deps.cursorChanged();
    this.#deps.requestRender();
  }

  // ---- ギズモと再配置の調停(§62.17.3)----

  #dispatch(event: ArbiterEvent): readonly ArbiterCommand[] {
    const s = this.#deps.session();
    const { state, commands } = step(this.#state, event, {
      relocateMode: s?.mode === 'relocate' && s.shape !== null,
      measureTool: false,
      menuOpen: false,
      gizmoHit: this.#hitAxis !== null,
      visibleModels: false,
    });
    this.#state = state;
    for (const c of commands) this.#run(c);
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
        this.#deps.gizmo.drag(c.x, c.y);
        return;
      case 'gizmoEnd':
        this.#gizmoEnd(c.cancelled);
        return;
      case 'relocateAt':
        this.#relocateAt(c.x, c.y);
        return;
      default:
        // selectAt・openMenu・closeMenu は捨てる(右クリックは視点の操作のまま。機能設計 §62.4.8)。
        return;
    }
  }

  #clearTimer(): void {
    if (this.#timer === null) return;
    this.#cancelSchedule(this.#timer);
    this.#timer = null;
  }

  #gizmoBegin(x: number, y: number): void {
    const shape = this.#deps.session()?.shape ?? null;
    const axis = this.#hitAxis;
    if (shape === null || axis === null) return;
    this.#placeProxy(shape);
    const { width, height } = this.#deps.size();
    this.#gizmoDrag = { shape0: shape, pose0: this.#proxyPose() };
    if (!this.#deps.gizmo.begin(axis, { x, y, width, height }, this.#deps.camera())) this.#gizmoDrag = null;
    this.#deps.cursorChanged();
  }

  #gizmoChanged(): void {
    const g = this.#gizmoDrag;
    if (g === null) return;
    this.#deps.setShape(shapeFromProxy(g.shape0, g.pose0, this.#proxyPose()), null);
    this.#deps.requestRender();
  }

  #gizmoEnd(cancelled: boolean): void {
    const g = this.#gizmoDrag;
    if (cancelled) this.#deps.gizmo.cancel();
    else this.#deps.gizmo.end();
    this.#gizmoDrag = null;
    if (cancelled && g !== null) this.#deps.setShape(g.shape0, null);
    const shape = this.#deps.session()?.shape ?? null;
    if (shape !== null) this.#placeProxy(shape);
    this.#deps.cursorChanged();
    this.#deps.requestRender();
  }

  /** 再配置: 拾えた点へ基準点を合わせる(当たらなければ動かさない)。 */
  #relocateAt(x: number, y: number): void {
    const s = this.#deps.session();
    const shape = s?.shape ?? null;
    if (s === null || shape === null) return;
    const query = this.#deps.pickQuery(x, y);
    if (query === null) return;
    const hit = pickNearest(this.#deps.pickables(), query);
    if (hit === null) return;
    const settings = { ...s.relocation, levelHorizontal: false };
    let normal: Vec3 | null = null;
    if (settings.limit === 'horizontal' && settings.alignToFace) {
      if (hit.source === 'cloud') {
        normal = fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal;
        if (normal === null) this.#deps.planeFitFailed();
      } else normal = hit.normal ?? null;
    }
    this.#placeProxy(shape);
    const pose0 = this.#proxyPose();
    const box = hideLocalBox(shape);
    const plan = relocationPlan(
      { position: this.proxy.position.clone(), quaternion: this.proxy.quaternion.clone(), scale: new Vector3(1, 1, 1), localBox: new Box3(new Vector3(...box.min), new Vector3(...box.max)) },
      { x: hit.point[0], y: hit.point[1], z: hit.point[2] },
      settings,
      normal === null ? null : { x: normal[0], y: normal[1], z: normal[2] },
    );
    if (!applyRelocation(plan, this.proxy, [this.proxy])) return;
    this.#deps.setShape(shapeFromProxy(shape, pose0, this.#proxyPose()), null);
    this.#placeProxy(this.#deps.session()?.shape ?? shape);
    this.#deps.requestRender();
  }
}

/** 中点のドラッグで足した頂点の形(押した時の形に足した後の頂点の並び)。 */
function insertedBase(shape0: HideSessionShape, edge: number, index: number): HideSessionShape {
  const r = insertVertex(shape0, edge, shape0.vertices[edge]!);
  /* v8 ignore next -- 足せたことは最初の移動で確かめている */
  return typeof r === 'string' ? shape0 : r.index === index ? r.shape : shape0;
}

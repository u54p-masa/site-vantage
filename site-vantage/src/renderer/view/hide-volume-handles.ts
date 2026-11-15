// スペースクリアのセッションの入力の持ち手 HideSessionInput と、ハンドルの置き場・当たり・層 HideHandleLayer(詳細設計 §62.18・§62.19、機能設計 §62.4.3〜§62.4.8)。
// 移植元は mmview2 の pc-hide-volume-session.service.ts(入力)と pc-hide-volume-scene.ts(ハンドルの見た目)。
// ギズモは 3D モデルの調停の実体を借りず、別の TransformGizmo を代理の Object3D に付ける(§62.17.1)。再配置は押下の時点(Ctrl)と dblclick で受ける(§62.17.3。調停の step は使わない)。
// 形は姿勢と局所の形で持つ(§62.25)。three への変換(行列 ↔ 四元数)はこのファイルだけが持ち、ハンドルのドラッグは視線を局所へ戻して局所の幾何の関数を呼ぶ(§62.25.6)。
import {
  Box3,
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  type Scene,
  Vector3,
} from 'three';
import { canonicalHideOrientation, hideLocalToSite, hideOrientationMatrix, hideRayToLocal, transposeHideMat3, applyHideMat3, type HideMat3 } from '../../shared/hide-volume-pose.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { ClaimPress, PointerClaim } from './cloud-navigator.ts';
import {
  HIDE_SESSION,
  type HideNotice,
  type HideProxyPose,
  type HideSession,
  type HideSessionShape,
  type HideSpace,
  closestZOnVertical,
  dragCorner,
  hideLocalBox,
  hideMarkerPoints,
  hideModelOrigin,
  hidePivotPlate,
  hideProxyPose,
  hideRelocationAxes,
  insertVertex,
  metersPerPx,
  rayToFloor,
  rotateHideAbout,
  rotateHideBy,
  shapeCenter,
  topFromDrag,
  translateHideShape,
  tryMoveVertex,
} from './hide-volume-session.ts';
import { type GizmoAxis, TransformGizmo } from './model3d/gizmo.ts';
import { OVERLAY_RENDER_ORDER, applyAxesLength, createAxesHelper, disposeThreeResources, relocationAxisLength } from './model3d/model3d-layer.ts';
import { fitPlaneAt } from './model3d/plane-fit.ts';
import { type RelocationTarget, relocationOffset, relocationPivotPoint, relocationPlan } from './model3d/relocation.ts';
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

/** 形状編集のモードで置いた後だけ、ハンドルを画面へ写す(写せないもの = 視点が無い・カメラの後ろは除く)。位置は局所の位置を写したサイト座標(§62.25.6)。 */
export function placeHideHandles(s: HideSession | null, project: (p: Vec3) => { readonly x: number; readonly y: number } | null): HideHandle[] {
  const shape = s?.shape ?? null;
  if (s === null || shape === null || s.mode !== 'shape') return [];
  const out: HideHandle[] = [];
  const put = (kind: HideHandleKind, index: number, local: Vec3, selected = false): void => {
    const p = hideLocalToSite(shape, local);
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

/** 当たったハンドル: 頂点・角(14 px 以内)→ 高さ(16 px)→ 中点(14 px)の順で、前の種類に当たればそれを採る。同じ種類は近いもの(mmview2 と同じ順)。 */
export function pickHideHandle(handles: readonly HideHandle[], x: number, y: number): HideHandle | null {
  const groups: readonly (readonly [readonly HideHandleKind[], number])[] = [
    [['vertex', 'corner'], HIDE_HANDLE_HIT_PX.point],
    [['height'], HIDE_HANDLE_HIT_PX.height],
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
export const HIDE_AXES_NAME = 'sv-hide-volume-axes';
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
  markerPx: 6,
  heightPx: 22,
  heightThickness: 0.6,
  /** 高さのドラッグの間の箱の色。 */
  heightDragColor: 0xff3d00,
  plateOpacity: 0.6,
} as const;

/** 再配置の XYZ 軸の置き場(hideRelocationAxes の結果)。 */
export interface HideAxesView {
  readonly origin: Vec3;
  readonly orientationDeg: Vec3;
  readonly size: Vec3;
}

/** 向き(度)の three の四元数。行列から作り、Euler を経由しない(順の取り違えをここに閉じる。§62.25.5)。 */
export function hideQuaternion(deg: Vec3): Quaternion {
  const r = hideOrientationMatrix(deg);
  return new Quaternion().setFromRotationMatrix(new Matrix4().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1));
}

/** 四元数の回転の行列(行優先の 9 値)。 */
export function hideMatrixOfQuaternion(q: Quaternion): HideMat3 {
  const e = new Matrix4().makeRotationFromQuaternion(q).elements;
  return [e[0]!, e[4]!, e[8]!, e[1]!, e[5]!, e[9]!, e[2]!, e[6]!, e[10]!];
}

/** 層へ渡すもの(null で全部消す)。 */
export interface HideHandleView {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 描く面の高さ(CSS の px)。 */
  readonly heightPx: number;
  readonly handles: readonly HideHandle[];
  /** 頂点の印(形状編集以外のモードの多角形)。 */
  readonly markers: readonly Vec3[];
  /** 高さのドラッグの間か(箱を 0xff3d00 にする)。 */
  readonly heightDragging: boolean;
  /** 形の向き(高さの箱を局所の軸にそろえる)。 */
  readonly orientationDeg: Vec3;
  /** 基準面の板の 4 隅(サイト座標)。 */
  readonly plate: readonly Vec3[] | null;
  /** 再配置の XYZ 軸。 */
  readonly axes: HideAxesView | null;
}

export interface HideHandleProbe {
  readonly handles: number;
  readonly markers: number;
  readonly plate: boolean;
  readonly axes: boolean;
}

const noRaycast = (): void => {};

type Disc = 'vertex' | 'mid' | 'selectedOuter' | 'selectedInner' | 'marker';
type Pool = Disc | 'corner' | 'height' | 'heightEdge';
const EMPTY_PROBE: HideHandleProbe = { handles: 0, markers: 0, plate: false, axes: false };

export class HideHandleLayer {
  readonly group = new Group();
  readonly #circle = new CircleGeometry(0.5, 32);
  readonly #square = new PlaneGeometry(1, 1);
  readonly #box = new BoxGeometry(1, 1, 1);
  readonly #boxEdges = new EdgesGeometry(this.#box);
  readonly #materials: Record<Disc | 'corner' | 'height' | 'heightDrag' | 'plate', MeshBasicMaterial>;
  readonly #edgeMaterial: LineBasicMaterial;
  readonly #pools = new Map<Pool, Object3D[]>();
  readonly #used = new Map<Pool, number>();
  readonly #axes: Group;
  #plate: { readonly key: string; readonly mesh: Mesh } | null = null;
  #probe: HideHandleProbe = EMPTY_PROBE;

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
      corner: m(st.color),
      height: m(st.color),
      heightDrag: m(st.heightDragColor),
      plate: m(st.plateColor, st.plateOpacity, true),
    };
    this.#edgeMaterial = new LineBasicMaterial({ color: st.edgeColor, transparent: true, depthTest: false, depthWrite: false });
    this.#axes = createAxesHelper(HIDE_AXES_NAME);
    this.#axes.traverse((o) => (o.raycast = noRaycast));
    this.group.add(this.#axes);
    scene?.add(this.group);
  }

  /** 描き直す(null で全部消す)。円と四角はカメラへ向け、画面の px の大きさに縮める。 */
  update(view: HideHandleView | null): void {
    for (const k of this.#pools.keys()) this.#used.set(k, 0);
    if (view === null) {
      this.#hideUnused();
      this.#setPlate(null);
      this.#axes.visible = false;
      this.group.visible = false;
      this.#probe = EMPTY_PROBE;
      return;
    }
    const st = HIDE_HANDLE_STYLE;
    const cam = view.camera;
    cam.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const facing = cam.getWorldQuaternion(new Quaternion());
    const ortho = (cam as Partial<OrthographicCamera>).isOrthographicCamera === true ? (cam as OrthographicCamera) : null;
    const camLike = ortho !== null ? { fov: 0, orthoHeight: (ortho.top - ortho.bottom) / ortho.zoom } : { fov: (cam as PerspectiveCamera).fov };
    const mpp = (p: Vec3): number => metersPerPx(camLike, view.heightPx, eye.distanceTo(new Vector3(p[0], p[1], p[2])));
    const flat = (pool: Disc | 'corner', p: Vec3, px: number, order: number): void => {
      const mesh = this.#take(pool, order) as Mesh;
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
          flat('corner', h.p, st.cornerPx, 1);
          break;
        default: {
          const k = mpp(h.p);
          const box = this.#take('height', 1) as Mesh;
          box.material = view.heightDragging ? this.#materials.heightDrag : this.#materials.height;
          const edge = this.#take('heightEdge', 2);
          const q = hideQuaternion(view.orientationDeg);
          for (const o of [box, edge]) {
            o.position.set(h.p[0], h.p[1], h.p[2]);
            o.quaternion.copy(q);
            o.scale.set(st.heightPx * k, st.heightPx * k, st.heightPx * st.heightThickness * k);
          }
        }
      }
    }
    for (const p of view.markers) flat('marker', p, st.markerPx, 1);
    this.#hideUnused();
    this.#setPlate(view.plate);
    this.#setAxes(view.axes);
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    this.#probe = { handles: view.handles.length, markers: view.markers.length, plate: view.plate !== null && view.plate.length === 4, axes: view.axes !== null };
  }

  probe(): HideHandleProbe {
    return this.#probe;
  }

  /** 群の下の材質(試験で描き方を確かめる)。 */
  materials(): readonly (MeshBasicMaterial | LineBasicMaterial)[] {
    return [...Object.values(this.#materials), this.#edgeMaterial];
  }

  /** 再配置の XYZ 軸の群(試験の口)。 */
  get axes(): Group {
    return this.#axes;
  }

  dispose(): void {
    this.update(null);
    for (const pool of this.#pools.values()) for (const m of pool) m.removeFromParent();
    this.#pools.clear();
    this.#used.clear();
    for (const g of [this.#circle, this.#square, this.#box, this.#boxEdges]) g.dispose();
    for (const m of [...Object.values(this.#materials), this.#edgeMaterial] as Material[]) m.dispose();
    disposeThreeResources(this.#axes);
    this.#axes.removeFromParent();
    this.group.removeFromParent();
  }

  #take(pool: Pool, order: number): Object3D {
    const list = this.#pools.get(pool) ?? [];
    this.#pools.set(pool, list);
    const n = this.#used.get(pool) ?? 0;
    this.#used.set(pool, n + 1);
    let obj = list[n];
    if (obj === undefined) {
      obj = this.#create(pool);
      obj.renderOrder = OVERLAY_RENDER_ORDER + order;
      obj.frustumCulled = false;
      obj.raycast = noRaycast;
      this.group.add(obj);
      list.push(obj);
    }
    obj.visible = true;
    return obj;
  }

  #create(pool: Pool): Object3D {
    switch (pool) {
      case 'heightEdge':
        return new LineSegments(this.#boxEdges, this.#edgeMaterial);
      case 'height':
        return new Mesh(this.#box, this.#materials.height);
      case 'corner':
        return new Mesh(this.#square, this.#materials.corner);
      default:
        return new Mesh(this.#circle, this.#materials[pool]);
    }
  }

  #hideUnused(): void {
    for (const [k, list] of this.#pools) {
      const n = this.#used.get(k) ?? 0;
      list.forEach((m, i) => (m.visible = i < n));
    }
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
    const mesh = new Mesh(geometry, this.#materials.plate);
    mesh.renderOrder = OVERLAY_RENDER_ORDER;
    mesh.frustumCulled = false;
    mesh.raycast = noRaycast;
    mesh.position.set(o[0], o[1], o[2]);
    this.group.add(mesh);
    this.#plate = { key, mesh };
  }

  /** 再配置の XYZ 軸(3D モデルと同じ部品。長さは relocationAxisLength)。 */
  #setAxes(axes: HideAxesView | null): void {
    if (axes === null) {
      this.#axes.visible = false;
      return;
    }
    this.#axes.position.set(axes.origin[0], axes.origin[1], axes.origin[2]);
    this.#axes.quaternion.copy(hideQuaternion(axes.orientationDeg));
    applyAxesLength(this.#axes, relocationAxisLength({ x: axes.size[0], y: axes.size[1], z: axes.size[2] }));
    this.#axes.visible = true;
  }
}

// ---- 入力の持ち手(詳細設計 §62.18)----

/** 持ち手の口(HideVolumeService・SiteViewController・層とギズモ)。 */
export interface HideSessionInputDeps {
  session(): HideSession | null;
  /** 形の置き換え(受け付けた変更)。 */
  setShape(shape: HideSessionShape, notice: HideNotice | null): void;
  /** 形を変えずに知らせだけを出す(拒んだ変更)。 */
  reject(notice: HideNotice): void;
  selectVertex(index: number | null): void;
  place(p: Vec3): void;
  removeSelected(): void;
  camera(): PerspectiveCamera | OrthographicCamera;
  size(): { readonly width: number; readonly height: number };
  pickQuery(x: number, y: number): PickQuery | null;
  project(p: Vec3): { readonly x: number; readonly y: number } | null;
  /** 拾う地の源(SiteViewController.groundPickable: 点群の表示は点群、パノラマの表示は今のパノラマの奥行きの画像の面)。呼ぶたびに読む。 */
  groundPickable(): Pickable;
  drawnNodes(): readonly DrawnNode[];
  readonly gizmo: TransformGizmo;
  readonly layer: Pick<HideHandleLayer, 'update'>;
  /** 選んでいる 3D モデルのギズモに当たるか(当たれば押下を 3D モデルへ渡す)。 */
  otherGizmoHit(x: number, y: number): boolean;
  planeFitFailed(): void;
  requestRender(): void;
}

/** ハンドルのドラッグの状態。origin は押した時の形(Esc で戻す先。視線を局所へ戻す姿勢もこれ)。 */
type HandleDrag =
  | { readonly kind: 'corner'; readonly index: number; readonly origin: HideSessionShape }
  | { readonly kind: 'vertex'; readonly index: number; readonly origin: HideSessionShape; readonly base: HideSessionShape; readonly inserted: boolean }
  | { readonly kind: 'mid'; readonly index: number; readonly origin: HideSessionShape }
  | { readonly kind: 'height'; readonly origin: HideSessionShape; readonly y0: number; readonly z0: number | null; readonly k: number };

/** ギズモのドラッグ(押した時の形・座標系と代理の位置・四元数)。 */
interface GizmoDrag {
  readonly shape0: HideSessionShape;
  readonly mode: 'move' | 'rotate';
  readonly space: HideSpace;
  readonly position0: Vector3;
  readonly quaternion0: Quaternion;
}

/** 四元数を軸と角(度。w ≥ 0 にそろえて 0〜180°)に直す。角が 0 なら null。 */
function axisAngleOf(q: Quaternion): { readonly axis: Vec3; readonly deg: number } | null {
  const sign = q.w < 0 ? -1 : 1;
  const w = q.w * sign;
  const s = Math.hypot(q.x, q.y, q.z);
  if (!(s > 1e-12)) return null;
  return { axis: [(q.x * sign) / s, (q.y * sign) / s, (q.z * sign) / s], deg: (2 * Math.atan2(s, w) * 180) / Math.PI };
}

/** 試験の口のドラッグの種類。 */
export type HideDragKind = 'corner' | 'vertex' | 'mid' | 'height' | 'gizmo';

export class HideSessionInput implements PointerClaim {
  readonly #deps: HideSessionInputDeps;
  /** ギズモを付ける代理の物(シーンに入れない)。 */
  readonly proxy = new Object3D();
  #drag: HandleDrag | null = null;
  #gizmoDrag: GizmoDrag | null = null;
  /** Ctrl の再配置で取った押下(移動・離すは何もしない)。 */
  #relocPress = false;
  /** 押下のたびに偽にし、ハンドルのドラッグを取ったときだけ真(dblclick をほかへ渡さない)。 */
  #grabbed = false;
  /** 控えた移動(描く前に高々 1 回当てる)。 */
  #pending: { readonly x: number; readonly y: number } | null = null;
  #handles: HideHandle[] = [];

  constructor(deps: HideSessionInputDeps) {
    this.#deps = deps;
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
    return this.#drag !== null || this.#gizmoDrag !== null;
  }

  /** ドラッグの種類(試験の口)。 */
  get dragKind(): HideDragKind | null {
    if (this.#gizmoDrag !== null) return 'gizmo';
    const d = this.#drag;
    if (d === null) return null;
    return d.kind === 'vertex' && d.inserted ? 'mid' : d.kind;
  }

  /** 高さのドラッグの間か(水色の上面)。 */
  get topFill(): boolean {
    return this.#drag?.kind === 'height';
  }

  /** 最後に置いたハンドル(試験の口)。 */
  get handles(): readonly HideHandle[] {
    return this.#handles;
  }

  /** ギズモを付けている間の代理の姿勢(付けていなければ null。試験の口)。 */
  proxyPose(): HideProxyPose | null {
    return this.#deps.gizmo.target === null ? null : this.#proxyPose();
  }

  /** カーソルの形は変えない(mmview2 と同じ)。 */
  cursor(): string {
    return '';
  }

  down(x: number, y: number, _time: number, press: ClaimPress): boolean {
    this.#grabbed = false;
    this.#relocPress = false;
    this.#pending = null;
    const s = this.#deps.session();
    if (press.button !== 0 || s === null || s.shape === null) return false;
    // 1. セッションのギズモ
    if ((s.mode === 'move' || s.mode === 'rotate') && this.#deps.gizmo.target !== null) {
      const { width, height } = this.#deps.size();
      const camera = this.#deps.camera();
      const axis = this.#deps.gizmo.hitTest({ x, y, width, height }, camera);
      if (axis !== null && this.#gizmoBegin(s.shape, s.mode, s.space, axis, x, y)) return true;
    }
    // 2. 選んでいる 3D モデルのギズモ
    if (this.#deps.otherGizmoHit(x, y)) return false;
    // 3. Ctrl の再配置(押下の時点)
    if (s.mode === 'relocate' && press.ctrl) {
      const ok = this.#relocateAt(x, y);
      this.#relocPress = ok;
      return ok;
    }
    // 4. 形状編集のハンドル(修飾キーは見ない)
    if (s.mode === 'shape') {
      const h = pickHideHandle(this.#placeHandles(s), x, y);
      if (h === null || !this.#beginHandle(s.shape, h, x, y)) return false;
      this.#grabbed = true;
      return true;
    }
    return false;
  }

  move(x: number, y: number): void {
    if (this.#drag === null && this.#gizmoDrag === null) return;
    this.#pending = { x, y };
    this.#deps.requestRender();
  }

  up(_x: number, _y: number, _time: number): void {
    this.#flush();
    this.#relocPress = false;
    if (this.#gizmoDrag !== null) {
      this.#deps.gizmo.end();
      this.#gizmoDrag = null;
      this.#deps.requestRender();
      return;
    }
    if (this.#drag !== null) {
      this.#drag = null;
      this.#deps.requestRender();
    }
  }

  cancel(): void {
    this.#relocPress = false;
    this.#revert();
  }

  passCancel(): void {
    this.#revert();
  }

  dblclick(x: number, y: number): boolean {
    if (this.#grabbed) return true;
    const s = this.#deps.session();
    if (s === null || s.shape === null || s.mode !== 'relocate') return false;
    return this.#relocateAt(x, y);
  }

  hover(x: number | null, y: number | null): void {
    const gizmo = this.#deps.gizmo;
    let axis: GizmoAxis | null = null;
    if (x !== null && y !== null && gizmo.target !== null) {
      const { width, height } = this.#deps.size();
      axis = gizmo.hitTest({ x, y, width, height }, this.#deps.camera());
    }
    if (axis !== gizmo.hoveredAxis) {
      gizmo.hover(axis);
      this.#deps.requestRender();
    }
  }

  click(x: number, y: number, _time: number, press: ClaimPress): void {
    const s = this.#deps.session();
    if (s === null || s.shape !== null || press.button !== 0) return;
    const query = this.#deps.pickQuery(x, y);
    const hit = query === null ? null : pickNearest([this.#deps.groundPickable()], query);
    if (hit !== null) this.#deps.place(hit.point);
  }

  key(code: string): boolean {
    if (this.dragging) {
      if (code !== 'Escape') return false;
      this.#revert();
      return true;
    }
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

  /** 描く前: 控えた移動を当て、代理の物とギズモの付け外しと追従、ハンドル・印・板・軸を層へ渡す。 */
  prepareFrame(): void {
    this.#flush();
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
      if (this.#gizmoDrag === null) this.#placeProxy(hideProxyPose(shape, s.mode));
      gizmo.space = s.space === 'object' ? 'local' : 'world';
      // 3 つのリングと全部の矢印・面を出す(軸を絞らない。§62.25.6)。
      if (gizmo.axes !== null) gizmo.axes = null;
      gizmo.attach(this.proxy, s.mode === 'rotate' ? 'rotate' : 'translate');
      gizmo.update(this.#deps.camera());
    } else if (gizmo.target !== null) gizmo.detach();
    const handles = this.#placeHandles(s);
    this.#deps.layer.update({
      camera: this.#deps.camera(),
      heightPx: this.#deps.size().height,
      handles,
      markers: hideMarkerPoints(s),
      heightDragging: this.topFill,
      orientationDeg: shape.orientationDeg,
      plate: s.mode === 'relocate' ? hidePivotPlate(shape, s.relocation.pivot) : null,
      axes: hideRelocationAxes(s),
    });
  }

  #placeHandles(s: HideSession): HideHandle[] {
    this.#handles = placeHideHandles(s, (p) => this.#deps.project(p));
    return this.#handles;
  }

  #placeProxy(pose: HideProxyPose): void {
    this.proxy.position.set(pose.position[0], pose.position[1], pose.position[2]);
    this.proxy.quaternion.copy(hideQuaternion(pose.orientationDeg));
    this.proxy.scale.set(1, 1, 1);
    this.proxy.updateMatrixWorld(true);
  }

  #proxyPose(): HideProxyPose {
    const p = this.proxy.position;
    return { position: [p.x, p.y, p.z], orientationDeg: canonicalHideOrientation(hideMatrixOfQuaternion(this.proxy.quaternion)) };
  }

  /** 控えた移動を当てる。 */
  #flush(): void {
    const p = this.#pending;
    this.#pending = null;
    if (p === null) return;
    if (this.#gizmoDrag !== null) this.#deps.gizmo.drag(p.x, p.y);
    else if (this.#drag !== null) this.#moveHandle(p.x, p.y);
  }

  /** 押した時の形へ戻してドラッグを終える(Esc・取り消し)。 */
  #revert(): void {
    this.#pending = null;
    const g = this.#gizmoDrag;
    if (g !== null) {
      this.#gizmoDrag = null;
      this.#deps.gizmo.cancel();
      this.#deps.setShape(g.shape0, null);
      this.#placeProxy(hideProxyPose(g.shape0, g.mode));
      this.#deps.requestRender();
      return;
    }
    const d = this.#drag;
    this.#drag = null;
    if (d === null) return;
    // 選び直しは知らせを消すので、先に外してから形を戻す。
    if (d.kind === 'vertex' && d.inserted) this.#deps.selectVertex(null);
    this.#deps.setShape(d.origin, null);
    this.#deps.requestRender();
  }

  // ---- ハンドル ----

  /** 視線を押した時の形の局所へ戻したもの(§62.25.6)。 */
  #ray(x: number, y: number, shape: HideSessionShape): { readonly origin: Vec3; readonly direction: Vec3 } | null {
    const ray = this.#deps.pickQuery(x, y)?.ray ?? null;
    if (ray === null) return null;
    const local = hideRayToLocal(shape, ray.origin, ray.direction);
    return { origin: local.origin, direction: local.dir };
  }

  /** ハンドルのドラッグを始める。高さのハンドルで換算が求まらなければ偽(掴まない)。 */
  #beginHandle(shape: HideSessionShape, h: HideHandle, x: number, y: number): boolean {
    if (h.kind === 'height') {
      const c = shapeCenter(shape);
      const ray = this.#ray(x, y, shape);
      const z0 = ray === null ? null : closestZOnVertical(c, ray.origin, ray.direction);
      let k = 0;
      if (z0 === null) {
        const cam = this.#deps.camera();
        cam.updateMatrixWorld();
        const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
        const ortho = (cam as Partial<OrthographicCamera>).isOrthographicCamera === true ? (cam as OrthographicCamera) : null;
        const camLike = ortho !== null ? { fov: 0, orthoHeight: (ortho.top - ortho.bottom) / ortho.zoom } : { fov: (cam as PerspectiveCamera).fov };
        k = metersPerPx(camLike, this.#deps.size().height, eye.distanceTo(new Vector3(...hideLocalToSite(shape, [c[0], c[1], shape.top]))));
        if (!(Number.isFinite(k) && k > 0)) return false;
      }
      this.#drag = { kind: 'height', origin: shape, y0: y, z0, k };
      this.#deps.requestRender();
      return true;
    }
    if (h.kind === 'corner') this.#drag = { kind: 'corner', index: h.index, origin: shape };
    else if (h.kind === 'vertex') {
      this.#drag = { kind: 'vertex', index: h.index, origin: shape, base: shape, inserted: false };
      this.#deps.selectVertex(h.index);
    } else this.#drag = { kind: 'mid', index: h.index, origin: shape };
    return true;
  }

  #moveHandle(x: number, y: number): void {
    const d = this.#drag;
    /* v8 ignore next -- 呼び手が #drag を確かめている */
    if (d === null) return;
    if (d.kind === 'height') {
      let delta: number;
      if (d.z0 !== null) {
        const ray = this.#ray(x, y, d.origin);
        const z = ray === null ? null : closestZOnVertical(shapeCenter(d.origin), ray.origin, ray.direction);
        if (z === null) return;
        delta = z - d.z0;
      } else delta = (d.y0 - y) * d.k;
      this.#deps.setShape(topFromDrag(d.origin, d.origin.top, delta), null);
      return;
    }
    const ray = this.#ray(x, y, d.origin);
    const p = ray === null ? null : rayToFloor(ray.origin, ray.direction, d.origin.bottom);
    if (p === null) return;
    if (d.kind === 'corner') {
      this.#deps.setShape(dragCorner(d.origin, d.index, p), null);
      return;
    }
    if (d.kind === 'mid') {
      // 最初の移動で頂点を足す(px のしきい値なし)。拒めば知らせてドラッグを終える。
      const r = insertVertex(d.origin, d.index, p);
      if (typeof r === 'string') {
        this.#drag = null;
        this.#deps.reject(r);
        this.#deps.requestRender();
        return;
      }
      this.#drag = { kind: 'vertex', index: r.index, origin: d.origin, base: r.shape, inserted: true };
      this.#deps.setShape(r.shape, null);
      this.#deps.selectVertex(r.index);
      return;
    }
    // 頂点: 移動のたびに判定し、拒めば形は最後に受け付けたまま知らせだけを出す。
    const r = tryMoveVertex(d.base, d.index, p);
    if (typeof r === 'string') this.#deps.reject(r);
    else this.#deps.setShape(r, null);
  }

  // ---- ギズモ(§62.17.1)----

  #gizmoBegin(shape: HideSessionShape, mode: 'move' | 'rotate', space: HideSpace, axis: GizmoAxis, x: number, y: number): boolean {
    this.#placeProxy(hideProxyPose(shape, mode));
    const { width, height } = this.#deps.size();
    if (!this.#deps.gizmo.begin(axis, { x, y, width, height }, this.#deps.camera())) return false;
    this.#gizmoDrag = { shape0: shape, mode, space, position0: this.proxy.position.clone(), quaternion0: this.proxy.quaternion.clone() };
    this.#deps.requestRender();
    return true;
  }

  /**
   * ギズモが代理を動かした: 押した時の形から求め直して形へ写し、結果の形の hideProxyPose を代理へ書き戻す(§62.25.5)。
   * 移動は代理の位置の差(OBJECT 座標なら押した時の Rᵀ で局所の成分)、回転は S = q_now・q_start⁻¹ の軸と角(ギズモは回転を前から掛けるので、どちらの座標系でもサイト座標の回転)。
   */
  #gizmoChanged(): void {
    const g = this.#gizmoDrag;
    if (g === null) return;
    let shape: HideSessionShape;
    if (g.mode === 'move') {
      const p = this.proxy.position;
      const d: Vec3 = [p.x - g.position0.x, p.y - g.position0.y, p.z - g.position0.z];
      shape = g.space === 'object' ? translateHideShape(g.shape0, applyHideMat3(transposeHideMat3(hideOrientationMatrix(g.shape0.orientationDeg)), d), 'object') : translateHideShape(g.shape0, d, 'site');
    } else {
      const r = axisAngleOf(this.proxy.quaternion.clone().multiply(g.quaternion0.clone().invert()));
      shape = r === null ? g.shape0 : rotateHideAbout(g.shape0, r.axis, r.deg);
    }
    this.#placeProxy(hideProxyPose(shape, g.mode));
    this.#deps.setShape(shape, null);
    this.#deps.requestRender();
  }

  // ---- 再配置(§62.17.3)----

  /** 再配置: 地の源(点群か、パノラマの表示は奥行きの画像の面)の拾えた点へ基準点を合わせる。拾えたら真(形が変わらなくても)。 */
  #relocateAt(x: number, y: number): boolean {
    const s = this.#deps.session();
    const shape = s?.shape ?? null;
    if (s === null || shape === null) return false;
    const query = this.#deps.pickQuery(x, y);
    if (query === null) return false;
    const hit = pickNearest([this.#deps.groundPickable()], query);
    if (hit === null) return false;
    // 平行投影の光線の起点は視点の後ろへ下げてあるので、距離の上限は透視のときだけ見る。
    const ray = query.ray;
    if (query.ortho === undefined && Math.hypot(hit.point[0] - ray.origin[0], hit.point[1] - ray.origin[1], hit.point[2] - ray.origin[2]) > HIDE_SESSION.pickMaxM) return false;
    const settings = s.relocation;
    let normal: Vec3 | null = null;
    if (settings.limit === 'horizontal' && settings.alignToFace) {
      // パノラマの奥行きの画像の面は法線を持つのでそれを使い、点群の当たりだけ面を当てはめる(3D モデルの再配置と同じ)。
      if (hit.source !== 'cloud') normal = hit.normal ?? null;
      else {
        normal = fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal;
        if (normal === null) this.#deps.planeFitFailed();
      }
    }
    const point = { x: hit.point[0], y: hit.point[1], z: hit.point[2] };
    // 補正の回転だけを使い、移動量は回した後の形から求め直す(§62.25.5)。
    const plan = relocationPlan(relocationTarget(shape), point, settings, normal === null ? null : { x: normal[0], y: normal[1], z: normal[2] });
    let next = shape;
    if (plan.rotation !== null) {
      // 水平にする(垂直移動のみ)は levelRotation をそのまま(丸めない)、選択面に合わせる(水平移動のみ)はサイトの Z 軸まわりの角を 0.1° に丸めて当てる。
      if (settings.limit === 'vertical') next = rotateHideBy(shape, hideMatrixOfQuaternion(plan.rotation));
      else next = rotateHideAbout(shape, [0, 0, 1], (2 * Math.atan2(plan.rotation.z, plan.rotation.w) * 180) / Math.PI);
    }
    const pivot = relocationPivotPoint(relocationTarget(next), settings.pivot);
    const offset = relocationOffset({ x: point.x - pivot.x, y: point.y - pivot.y, z: point.z - pivot.z }, settings.limit);
    if (offset !== null) next = translateHideShape(next, [offset.x, offset.y, offset.z], 'site');
    if (next !== shape) this.#deps.setShape(next, null);
    this.#deps.requestRender();
    return true;
  }
}

/** 再配置の対象(位置はモデル原点・四元数は R・尺度 1・局所の箱・上面中心と下面中心は局所の原点 = 面積の重心。§62.25.5)。 */
function relocationTarget(shape: HideSessionShape): RelocationTarget {
  const box = hideLocalBox(shape);
  return {
    position: new Vector3(...hideModelOrigin(shape).site),
    quaternion: hideQuaternion(shape.orientationDeg),
    scale: new Vector3(1, 1, 1),
    localBox: new Box3(new Vector3(...box.min), new Vector3(...box.max)),
    axisPoint: { x: 0, y: 0 },
  };
}

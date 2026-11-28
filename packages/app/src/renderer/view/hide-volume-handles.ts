// スペースクリアのセッションの入力の持ち手 HideSessionInput と、ハンドルの置き場・当たり・層 HideHandleLayer(詳細設計 §62.18・§62.19、機能設計 §62.4.3〜§62.4.8)。
// 移植元は mmview2 の pc-hide-volume-session.service.ts(入力)と pc-hide-volume-scene.ts(ハンドルの見た目)。
// ギズモは 3D モデルの調停の実体を借りず、別の TransformGizmo を代理の Object3D に付ける(§62.17.1)。再配置は押下の時点(Ctrl)と dblclick で受ける(§62.17.3。調停の step は使わない)。
// 形は姿勢と局所の形で持つ(§62.25)。three への変換(行列 ↔ 四元数)はこのファイルだけが持ち、ハンドルのドラッグは視線を局所へ戻して局所の幾何の関数を呼ぶ(§62.25.6)。
import {
  Box3,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type OrthographicCamera,
  type PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  RingGeometry,
  type Scene,
  Vector3,
} from 'three';
import { canonicalHideOrientation, hideLocalToSite, hideOrientationMatrix, hideRayToLocal, transposeHideMat3, applyHideMat3, type HideMat3 } from '../../shared/hide-volume-pose.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { Vec2 } from '../volume/polygon.ts';
import { ARROW_A1, ROTATE_ARROW_PX, ROTATE_ARROW_RATIO, ROTATE_BORDER_HOVER_PX, ROTATE_BORDER_PX, ROTATE_STALK_PX, arrowHead, verticalIcon } from './crop-layer.ts';
import {
  HIDE_GRIP,
  HIDE_GRIP_IDLE,
  type HideFace,
  type HideGripKind,
  type HideGripPointee,
  type HideGripState,
  type HidePx,
  hideGripDeadline,
  hideGripLayout,
  hideGripTarget,
  hideRayTooShallow,
  hideRotationAngleDeg,
  nextHideGripState,
} from './hide-volume-grips.ts';
import type { ClaimPress, PointerClaim } from './cloud-navigator.ts';
import {
  HIDE_SESSION,
  type HideNotice,
  type HideProxyPose,
  type HideSession,
  type HideSessionShape,
  type HideSpace,
  bottomFromDrag,
  closestZOnVertical,
  dragCorner,
  hideBoxCenter,
  hideFaceZ,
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

/** ハンドルの種類(矩形の隅は corner、多角形の頂点は vertex、辺の中点は mid)。 */
export type HideHandleKind = 'corner' | 'vertex' | 'mid';

/** 画面へ写したハンドル(描く面の左上からの CSS の px。p はサイト座標、depth はカメラの視線の向きの奥行き)。 */
export interface HideHandle {
  readonly kind: HideHandleKind;
  readonly face: HideFace;
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly p: Vec3;
  readonly depth: number;
  readonly selected: boolean;
}

/** ハンドルの当たりの半径(px。直径 16 px の 0.75 倍。詳細設計 §62.18.1)。 */
export const HIDE_HANDLE_HIT_PX = 12;
/** 同じ距離とみなす差(px。真上から見て重なる底面と上面のハンドルは手前を取る)。 */
const SAME_DISTANCE_PX = 0.01;

/**
 * 形状編集のモードで置いた後だけ、ハンドルを画面へ写す(写せないもの = 視点が無い・カメラの後ろは除く)。位置は局所の位置を写したサイト座標(§62.25.6)。
 * 並びは 底面の隅・頂点 → 上面の隅・頂点 → 底面の中点 → 上面の中点(mmview2 shapeHandles)。depthOf は奥行き(省けば 0)。
 */
export function placeHideHandles(s: HideSession | null, project: (p: Vec3) => { readonly x: number; readonly y: number } | null, depthOf: (p: Vec3) => number = () => 0): HideHandle[] {
  const shape = s?.shape ?? null;
  if (s === null || shape === null || s.mode !== 'shape') return [];
  const out: HideHandle[] = [];
  const put = (kind: HideHandleKind, face: HideFace, index: number, local: Vec3, selected = false): void => {
    const p = hideLocalToSite(shape, local);
    const q = project(p);
    if (q !== null) out.push({ kind, face, index, x: q.x, y: q.y, p, depth: depthOf(p), selected });
  };
  const vs = shape.vertices;
  const faces = ['bottom', 'top'] as const;
  const kind: HideHandleKind = shape.kind === 'rect' ? 'corner' : 'vertex';
  for (const face of faces) vs.forEach(([x, y], i) => put(kind, face, i, [x, y, hideFaceZ(shape, face)], kind === 'vertex' && s.selected === i));
  if (shape.kind !== 'rect') {
    for (const face of faces) {
      vs.forEach(([x, y], i) => {
        const [nx, ny] = vs[(i + 1) % vs.length]!;
        put('mid', face, i, [(x + nx) / 2, (y + ny) / 2, hideFaceZ(shape, face)]);
      });
    }
  }
  return out;
}

/** 半径 r 以内で最も近いもの(差が 0.01 px 未満なら奥行きの小さい = カメラに近い方、それも同じなら並びの先)。 */
function nearestWithin<T extends { readonly x: number; readonly y: number; readonly depth: number }>(items: readonly T[], x: number, y: number, r: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const h of items) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d > r) continue;
    const same = Math.abs(d - bestD) < SAME_DISTANCE_PX;
    if (best === null || (!same && d < bestD) || (same && h.depth < best.depth)) {
      best = h;
      bestD = d;
    }
  }
  return best;
}

/** 当たったハンドル: 隅・頂点(12 px)→ 中点(12 px)の順で、前の種類に当たればそれを採る(mmview2 と同じ順。取っ手は持ち手が先に見る)。 */
export function pickHideHandle(handles: readonly HideHandle[], x: number, y: number): HideHandle | null {
  return nearestWithin(handles.filter((h) => h.kind !== 'mid'), x, y, HIDE_HANDLE_HIT_PX) ?? nearestWithin(handles.filter((h) => h.kind === 'mid'), x, y, HIDE_HANDLE_HIT_PX);
}

// ---- ハンドルの層(詳細設計 §62.19)----

export const HIDE_HANDLE_GROUP_NAME = 'sv-hide-volume-handles';
export const HIDE_AXES_NAME = 'sv-hide-volume-axes';
/** ハンドルの色と大きさ(mmview2 pc-hide-volume-scene.ts・pc-hide-volume-handles.ts の値)。取っ手の色はクロップの箱の取っ手と同じ。 */
export const HIDE_HANDLE_STYLE = {
  color: 0x00e5ff,
  selectedColor: 0xff3d00,
  edgeColor: 0xffffff,
  plateColor: 0xff6600,
  handlePx: 16,
  midOpacity: 0.4,
  selectedOuterPx: 24,
  selectedInnerPx: 20,
  markerPx: 6,
  plateOpacity: 0.6,
  verticalColor: 0xbb6bd9,
  rotateColor: 0xf2994a,
  gripBorderColor: 0x333333,
  stalkColor: 0xf2c94c,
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

/** 層へ渡す取っ手(隅・頂点のサイト座標と、画面の外側の単位の向き。載せている取っ手の縁を白にする)。 */
export interface HideGripView {
  readonly corner: Vec3;
  readonly direction: HidePx;
  readonly hovered: HideGripKind | null;
}

/** 層へ渡すもの(null で全部消す)。 */
export interface HideHandleView {
  readonly camera: PerspectiveCamera | OrthographicCamera;
  /** 描く面の高さ(CSS の px)。 */
  readonly heightPx: number;
  readonly handles: readonly HideHandle[];
  /** 頂点の印(形状編集以外のモードの多角形)。 */
  readonly markers: readonly Vec3[];
  /** 取っ手(出していなければ null)。 */
  readonly grip: HideGripView | null;
  /** 基準面の板の 4 隅(サイト座標)。 */
  readonly plate: readonly Vec3[] | null;
  /** 再配置の XYZ 軸。 */
  readonly axes: HideAxesView | null;
}

export interface HideHandleProbe {
  readonly handles: number;
  readonly markers: number;
  readonly grips: number;
  readonly plate: boolean;
  readonly axes: boolean;
}

const noRaycast = (): void => {};

type Disc = 'handle' | 'mid' | 'selectedOuter' | 'selectedInner' | 'marker';
type GripPool = 'stalk' | 'vDisc' | 'rDisc' | 'border' | 'borderHover' | 'arrow' | 'head' | 'vIcon';
type Pool = Disc | GripPool;
const EMPTY_PROBE: HideHandleProbe = { handles: 0, markers: 0, grips: 0, plate: false, axes: false };
/** 描く段(OVERLAY_RENDER_ORDER からの差): 結ぶ線 → ハンドル・印 → 選んだ頂点の内側 → 取っ手の丸 → 縁 → 矢印(§62.19)。 */
const ORDER: Record<Pool, number> = { stalk: 1, handle: 2, mid: 2, selectedOuter: 2, marker: 2, selectedInner: 3, vDisc: 4, rDisc: 4, border: 5, borderHover: 5, arrow: 6, head: 6, vIcon: 6 };

/** 結ぶ線の形(x が 0〜1 の帯。向きと長さはメッシュの回転と尺度で決める)。 */
function stalkGeometry(): BufferGeometry {
  return new PlaneGeometry(1, 1).translate(0.5, 0, 0);
}

export class HideHandleLayer {
  readonly group = new Group();
  readonly #circle = new CircleGeometry(0.5, 32);
  readonly #geometries: Record<GripPool, BufferGeometry>;
  readonly #materials: Record<Pool | 'plate', MeshBasicMaterial>;
  readonly #pools = new Map<Pool, Object3D[]>();
  readonly #used = new Map<Pool, number>();
  readonly #axes: Group;
  #plate: { readonly key: string; readonly mesh: Mesh } | null = null;
  #probe: HideHandleProbe = EMPTY_PROBE;

  constructor(scene?: Scene) {
    this.group.name = HIDE_HANDLE_GROUP_NAME;
    this.group.visible = false;
    const st = HIDE_HANDLE_STYLE;
    const r = HIDE_GRIP.radiusPx;
    this.#geometries = {
      stalk: stalkGeometry(),
      vDisc: new CircleGeometry(r, 32),
      rDisc: new CircleGeometry(r, 32),
      border: new RingGeometry(r - ROTATE_BORDER_PX / 2, r + ROTATE_BORDER_PX / 2, 32),
      borderHover: new RingGeometry(r - ROTATE_BORDER_HOVER_PX / 2, r + ROTATE_BORDER_HOVER_PX / 2, 32),
      arrow: new RingGeometry(r * ROTATE_ARROW_RATIO - ROTATE_ARROW_PX / 2, r * ROTATE_ARROW_RATIO + ROTATE_ARROW_PX / 2, 24, 1, -ARROW_A1, Math.PI * 1.5),
      head: arrowHead(),
      vIcon: verticalIcon(),
    };
    const m = (color: number, opacity = 1, side = false): MeshBasicMaterial =>
      new MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, ...(side ? { side: DoubleSide } : {}) });
    this.#materials = {
      handle: m(st.color),
      mid: m(st.color, st.midOpacity),
      selectedOuter: m(st.edgeColor),
      selectedInner: m(st.selectedColor),
      marker: m(st.color),
      plate: m(st.plateColor, st.plateOpacity, true),
      stalk: m(st.stalkColor, 1, true),
      vDisc: m(st.verticalColor, 1, true),
      rDisc: m(st.rotateColor, 1, true),
      border: m(st.gripBorderColor, 1, true),
      borderHover: m(st.edgeColor, 1, true),
      arrow: m(st.edgeColor, 1, true),
      head: m(st.edgeColor, 1, true),
      vIcon: m(st.edgeColor, 1, true),
    };
    this.#axes = createAxesHelper(HIDE_AXES_NAME);
    this.#axes.traverse((o) => (o.raycast = noRaycast));
    this.group.add(this.#axes);
    scene?.add(this.group);
  }

  /** 描き直す(null で全部消す)。円と取っ手はカメラへ向け、画面の px の大きさに縮める。 */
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
    const mpp = (p: Vec3): number => metersPerPx(cameraLike(cam), view.heightPx, eye.distanceTo(new Vector3(p[0], p[1], p[2])));
    const flat = (pool: Disc, p: Vec3, px: number): void => {
      const mesh = this.#take(pool);
      mesh.position.set(p[0], p[1], p[2]);
      mesh.quaternion.copy(facing);
      mesh.scale.setScalar(Math.max(px * mpp(p), 1e-6));
    };
    for (const h of view.handles) {
      if (h.kind === 'mid') flat('mid', h.p, st.handlePx);
      else if (h.selected) {
        flat('selectedOuter', h.p, st.selectedOuterPx);
        flat('selectedInner', h.p, st.selectedInnerPx);
      } else flat('handle', h.p, st.handlePx);
    }
    for (const p of view.markers) flat('marker', p, st.markerPx);
    const grips = view.grip === null ? 0 : this.#drawGrip(view.grip, cam, view.heightPx, eye, facing);
    this.#hideUnused();
    this.#setPlate(view.plate);
    this.#setAxes(view.axes);
    this.group.visible = true;
    this.group.updateMatrixWorld(true);
    this.#probe = { handles: view.handles.length, markers: view.markers.length, grips, plate: view.plate !== null && view.plate.length === 4, axes: view.axes !== null };
  }

  /**
   * 取っ手(垂直変形・回転)を描く。隅の奥行き(視線の向き)の 1 px の長さ m で、カメラの右・上の軸へ外側の向き × 30 px・58 px ずらした所に置く(画面で隅から 30 px・58 px に写る)。
   * 結ぶ線は隅から回転の取っ手の中心まで。隅がカメラの後ろなら描かない(0 を返す)。
   */
  #drawGrip(g: HideGripView, cam: PerspectiveCamera | OrthographicCamera, heightPx: number, eye: Vector3, facing: Quaternion): number {
    const forward = new Vector3(0, 0, -1).applyQuaternion(facing);
    const corner = new Vector3(g.corner[0], g.corner[1], g.corner[2]);
    const depth = corner.clone().sub(eye).dot(forward);
    if (!(depth > 0) && !isOrtho(cam)) return 0;
    const m = metersPerPx(cameraLike(cam), heightPx, depth);
    const right = new Vector3(1, 0, 0).applyQuaternion(facing);
    const upAxis = new Vector3(0, 1, 0).applyQuaternion(facing);
    const at = (offset: number): Vector3 =>
      corner
        .clone()
        .addScaledVector(right, g.direction.x * offset * m)
        .addScaledVector(upAxis, -g.direction.y * offset * m);
    const place = (pool: GripPool, p: Vector3): Object3D => {
      const o = this.#take(pool);
      o.position.copy(p);
      o.quaternion.copy(facing);
      o.scale.setScalar(Math.max(m, 1e-9));
      return o;
    };
    const stalk = place('stalk', corner);
    stalk.quaternion.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.atan2(-g.direction.y, g.direction.x)));
    stalk.scale.set(Math.max(HIDE_GRIP.rotateOffsetPx * m, 1e-9), Math.max(ROTATE_STALK_PX * m, 1e-9), 1);
    const v = at(HIDE_GRIP.verticalOffsetPx);
    const r = at(HIDE_GRIP.rotateOffsetPx);
    place('vDisc', v);
    place('rDisc', r);
    place(g.hovered === 'vertical' ? 'borderHover' : 'border', v);
    place(g.hovered === 'rotate' ? 'borderHover' : 'border', r);
    place('vIcon', v);
    place('arrow', r);
    place('head', r);
    return 2;
  }

  probe(): HideHandleProbe {
    return this.#probe;
  }

  /** 群の下の材質(試験で描き方を確かめる)。 */
  materials(): readonly MeshBasicMaterial[] {
    return Object.values(this.#materials);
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
    for (const g of [this.#circle, ...Object.values(this.#geometries)]) g.dispose();
    for (const m of Object.values(this.#materials) as Material[]) m.dispose();
    disposeThreeResources(this.#axes);
    this.#axes.removeFromParent();
    this.group.removeFromParent();
  }

  #take(pool: Pool): Object3D {
    const list = this.#pools.get(pool) ?? [];
    this.#pools.set(pool, list);
    const n = this.#used.get(pool) ?? 0;
    this.#used.set(pool, n + 1);
    let obj = list[n];
    if (obj === undefined) {
      obj = new Mesh(pool in this.#geometries ? this.#geometries[pool as GripPool] : this.#circle, this.#materials[pool]);
      obj.renderOrder = OVERLAY_RENDER_ORDER + ORDER[pool];
      obj.frustumCulled = false;
      obj.raycast = noRaycast;
      this.group.add(obj);
      list.push(obj);
    }
    obj.visible = true;
    return obj;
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

const isOrtho = (cam: PerspectiveCamera | OrthographicCamera): cam is OrthographicCamera => (cam as Partial<OrthographicCamera>).isOrthographicCamera === true;

/** metersPerPx へ渡すカメラの値(平行投影は見える高さ)。 */
function cameraLike(cam: PerspectiveCamera | OrthographicCamera): { readonly fov: number; readonly orthoHeight?: number } {
  return isOrtho(cam) ? { fov: 0, orthoHeight: (cam.top - cam.bottom) / cam.zoom } : { fov: cam.fov };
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
  /** 置く前の矩形を押した点と面の法線(null は法線なし)で置く(§62.25.11)。 */
  place(p: Vec3, normal: Vec3 | null): void;
  removeSelected(): void;
  camera(): PerspectiveCamera | OrthographicCamera;
  size(): { readonly width: number; readonly height: number };
  pickQuery(x: number, y: number): PickQuery | null;
  project(p: Vec3): { readonly x: number; readonly y: number } | null;
  /** 拾う地の源(SiteViewController.groundPickable: 点群の表示は点群、パノラマの表示は今のパノラマの奥行きの画像の面)。呼ぶたびに読む。 */
  groundPickable(): Pickable;
  drawnNodes(): readonly DrawnNode[];
  readonly gizmo: TransformGizmo;
  /** 2D フロアマップでドラッグしている間か(押下を取らず、隅の取っ手を消す。§62.27.4)。省けば偽。 */
  mapDragging?(): boolean;
  /** 移動のギズモに水平の回転を添える(3D モデルと同じ設定。§62.17.4)。省けば偽。 */
  moveWithRotate?(): boolean;
  readonly layer: Pick<HideHandleLayer, 'update'>;
  /** 選んでいる 3D モデルのギズモに当たるか(当たれば押下を 3D モデルへ渡す)。 */
  otherGizmoHit(x: number, y: number): boolean;
  planeFitFailed(): void;
  requestRender(): void;
  /** 今の時刻(ms。省けば performance.now。取っ手の猶予を数える。試験で差し替える)。 */
  now?(): number;
  /** ms 後に fn を呼ぶ(省けば setTimeout)。返した値を unschedule に渡すと取り消す。 */
  schedule?(fn: () => void, ms: number): unknown;
  unschedule?(handle: unknown): void;
}

/** 垂直変形の決め方(押した時点で決め、ドラッグの間変えない): 隅の局所 Z の線の最近接点(base は押した時点の値)か、画面の上下の移動量 × 押した時点の 1 px の長さ。 */
type VerticalMethod = { readonly kind: 'line'; readonly corner: Vec2; readonly base: number } | { readonly kind: 'screen'; readonly y0: number; readonly k: number };

/** ハンドル・取っ手のドラッグの状態。origin は押した時の形(Esc で戻す先。視線を局所へ戻す姿勢もこれ)。moved は最初の移動を当てたか。 */
type HandleDrag =
  | { readonly kind: 'corner'; readonly face: HideFace; readonly index: number; readonly origin: HideSessionShape; readonly moved: boolean }
  | { readonly kind: 'vertex'; readonly face: HideFace; readonly index: number; readonly origin: HideSessionShape; readonly base: HideSessionShape; readonly inserted: boolean; readonly moved: boolean }
  | { readonly kind: 'mid'; readonly face: HideFace; readonly index: number; readonly origin: HideSessionShape; readonly moved: boolean }
  | { readonly kind: 'vertical'; readonly face: HideFace; readonly index: number; readonly origin: HideSessionShape; readonly method: VerticalMethod }
  | { readonly kind: 'rotate'; readonly face: HideFace; readonly index: number; readonly origin: HideSessionShape; readonly center: Vec2; readonly anchor: Vec2 | null };

/** 当たったもの: 出している隅の取っ手か、ハンドル。 */
type HideHit = { readonly kind: 'grip'; readonly grip: HideGripKind; readonly face: HideFace; readonly index: number } | HideHandle;

/** ギズモのドラッグ(押した時の形・座標系と代理の位置・四元数)。rotate は回転のドラッグ(回転のモードの輪か、移動のモードの水平の回転の円弧)。 */
interface GizmoDrag {
  readonly shape0: HideSessionShape;
  readonly mode: 'move' | 'rotate';
  readonly rotate: boolean;
  readonly space: HideSpace;
  readonly position0: Vector3;
  readonly quaternion0: Quaternion;
}

/** 取っ手の試験の口(出している隅・載せている取っ手・2 つの丸の中心の px)。 */
export interface HideGripProbe {
  readonly face: HideFace;
  readonly index: number;
  readonly hovered: HideGripKind | null;
  readonly vertical: HidePx;
  readonly rotate: HidePx;
}

/** 四元数を軸と角(度。w ≥ 0 にそろえて 0〜180°)に直す。角が 0 なら null。 */
function axisAngleOf(q: Quaternion): { readonly axis: Vec3; readonly deg: number } | null {
  const sign = q.w < 0 ? -1 : 1;
  const w = q.w * sign;
  const s = Math.hypot(q.x, q.y, q.z);
  if (!(s > 1e-12)) return null;
  return { axis: [(q.x * sign) / s, (q.y * sign) / s, (q.z * sign) / s], deg: (2 * Math.atan2(s, w) * 180) / Math.PI };
}

/** 指したもの(取っ手の出し入れ): 隅・頂点のハンドル / 取っ手 / それ以外。 */
function pointeeOf(hit: HideHit | null): HideGripPointee {
  if (hit === null || hit.kind === 'mid') return { kind: 'none' };
  if (hit.kind === 'grip') return { kind: 'grip', grip: hit.grip };
  return { kind: 'corner', corner: { face: hit.face, index: hit.index } };
}

/** 試験の口のドラッグの種類。 */
export type HideDragKind = 'corner' | 'vertex' | 'mid' | 'vertical' | 'rotate' | 'gizmo';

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
  /** ドラッグで最後に受けたカーソル(Esc の後の取っ手の見直しに使う)。 */
  #last: { readonly x: number; readonly y: number } | null = null;
  #handles: HideHandle[] = [];
  /** 取っ手の出し入れの状態と、猶予が切れる時に描き直すタイマー。 */
  #grip: HideGripState = HIDE_GRIP_IDLE;
  #timer: unknown = null;
  /** 取っ手を出した時の形の種類と頂点の数(変われば消す: 領域をポリゴンにする・頂点を消す)。 */
  #gripShape: string | null = null;
  #gripProbe: HideGripProbe | null = null;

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

  /** ハンドル・取っ手・ギズモのドラッグの間だけ真(入力欄のフォーカスによらず Escape を受ける)。 */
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

  /** 上面の垂直変形の間か(水色の上面)。 */
  get topFill(): boolean {
    return this.#drag?.kind === 'vertical' && this.#drag.face === 'top';
  }

  /** 最後に置いたハンドル(試験の口)。 */
  get handles(): readonly HideHandle[] {
    return this.#handles;
  }

  /** 最後に描いた取っ手(出していなければ null。試験の口)。 */
  get grip(): HideGripProbe | null {
    return this.#gripProbe;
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
    // 2D フロアマップでドラッグしている間は取らない(ドラッグは同時に 1 つ)。
    if (press.button !== 0 || s === null || s.shape === null || this.#deps.mapDragging?.() === true) return false;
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
    // 4. 形状編集の取っ手とハンドル(修飾キーは見ない)
    if (s.mode === 'shape') {
      const now = this.#now();
      const hit = this.#hitAt(s, x, y, now);
      this.#setGrip(nextHideGripState(this.#grip, pointeeOf(hit), now));
      if (hit === null || !this.#beginHandle(s.shape, hit, x, y)) return false;
      this.#last = { x, y };
      this.#grabbed = true;
      return true;
    }
    return false;
  }

  move(x: number, y: number): void {
    if (this.#drag === null && this.#gizmoDrag === null) return;
    this.#pending = { x, y };
    this.#last = { x, y };
    this.#deps.requestRender();
  }

  up(x: number, y: number, _time: number): void {
    this.#flush();
    this.#relocPress = false;
    if (this.#gizmoDrag !== null) {
      this.#deps.gizmo.end();
      this.#gizmoDrag = null;
      this.#deps.requestRender();
      return;
    }
    const d = this.#drag;
    if (d !== null) {
      this.#drag = null;
      this.#reviewGrip(d, x, y);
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

  /** ギズモのハイライトと、形状編集の取っ手の出し入れ(ドラッグの間は見直さない。x が null は canvas の外 = 外れた)。 */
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
    if (this.dragging) return;
    const s = this.#deps.session();
    if (s === null || s.shape === null || s.mode !== 'shape') {
      this.#setGrip(HIDE_GRIP_IDLE);
      return;
    }
    const now = this.#now();
    const hit = x === null || y === null ? null : this.#hitAt(s, x, y, now);
    this.#setGrip(nextHideGripState(this.#grip, pointeeOf(hit), now));
  }

  click(x: number, y: number, _time: number, press: ClaimPress): void {
    const s = this.#deps.session();
    if (s === null || s.shape !== null || press.button !== 0) return;
    const query = this.#deps.pickQuery(x, y);
    const hit = query === null ? null : pickNearest([this.#deps.groundPickable()], query);
    if (query === null || hit === null) return;
    // 置く向きの面の法線: パノラマの奥行きの画像の面は持っている法線、点群の当たりは面を当てはめる(再配置の選択面に合わせると同じ。当てはまらなければ法線なし)。
    this.#deps.place(hit.point, hit.source === 'cloud' ? fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal : (hit.normal ?? null));
  }

  key(code: string): boolean {
    if (this.dragging) {
      if (code !== 'Escape') return false;
      this.#revert();
      return true;
    }
    const s = this.#deps.session();
    if ((code === 'Delete' || code === 'Backspace') && s !== null && s.shape?.kind === 'polygon' && s.mode === 'shape' && s.selected !== null) {
      this.#setGrip(HIDE_GRIP_IDLE);
      this.#deps.removeSelected();
      return true;
    }
    return false;
  }

  lookDelayPx(): number {
    return 0;
  }

  /** 描く前: 控えた移動を当て、代理の物とギズモの付け外しと追従、ハンドル・取っ手・印・板・軸を層へ渡す。 */
  prepareFrame(): void {
    this.#flush();
    const s = this.#deps.session();
    const gizmo = this.#deps.gizmo;
    const shape = s?.shape ?? null;
    if (s === null || shape === null) {
      if (gizmo.target !== null) gizmo.detach();
      this.#handles = [];
      this.#setGrip(HIDE_GRIP_IDLE);
      this.#gripProbe = null;
      this.#deps.layer.update(null);
      return;
    }
    if (s.mode === 'move' || s.mode === 'rotate') {
      if (this.#gizmoDrag === null) this.#placeProxy(hideProxyPose(shape, s.mode));
      gizmo.space = s.space === 'object' ? 'local' : 'world';
      // 3 つのリングと全部の矢印・面を出す(軸を絞らない。§62.25.6)。
      if (gizmo.axes !== null) gizmo.axes = null;
      gizmo.moveWithRotate = this.#deps.moveWithRotate?.() ?? false;
      gizmo.attach(this.proxy, s.mode === 'rotate' ? 'rotate' : 'translate');
      gizmo.update(this.#deps.camera());
    } else if (gizmo.target !== null) gizmo.detach();
    // すぐ消す契機: 形状編集以外のモード・形の種類か頂点の数が変わった(領域をポリゴンにする・頂点を消す)・2D フロアマップでドラッグを始めた。
    if (this.#drag === null && (s.mode !== 'shape' || this.#gripShape !== shapeKey(shape) || this.#deps.mapDragging?.() === true)) this.#setGrip(HIDE_GRIP_IDLE);
    const handles = this.#placeHandles(s);
    this.#deps.layer.update({
      camera: this.#deps.camera(),
      heightPx: this.#deps.size().height,
      handles,
      markers: hideMarkerPoints(s),
      grip: this.#gripView(shape),
      plate: s.mode === 'relocate' ? hidePivotPlate(shape, s.relocation.pivot) : null,
      axes: hideRelocationAxes(s),
    });
  }

  #now(): number {
    return this.#deps.now?.() ?? performance.now();
  }

  /** 視線の向きの奥行き(m)。 */
  #depthOf(): (p: Vec3) => number {
    const cam = this.#deps.camera();
    cam.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const forward = new Vector3(0, 0, -1).applyQuaternion(cam.getWorldQuaternion(new Quaternion()));
    return (p) => new Vector3(p[0], p[1], p[2]).sub(eye).dot(forward);
  }

  #placeHandles(s: HideSession): HideHandle[] {
    this.#handles = placeHideHandles(s, (p) => this.#deps.project(p), this.#depthOf());
    return this.#handles;
  }

  /** 取っ手の隅・頂点と箱の中心の px(隅が写らなければ null)。 */
  #gripAnchor(shape: HideSessionShape, face: HideFace, index: number): { readonly site: Vec3; readonly px: HidePx; readonly center: HidePx | null } | null {
    const v = shape.vertices[index];
    if (v === undefined) return null;
    const site = hideLocalToSite(shape, [v[0], v[1], hideFaceZ(shape, face)]);
    const px = this.#deps.project(site);
    return px === null ? null : { site, px, center: this.#deps.project(hideBoxCenter(shape).site) };
  }

  /**
   * 当たり(押下とホバーで同じ): 形状編集のモードでドラッグ中でないときだけ。出している取っ手(半径 12 px)→ 隅・頂点 → 中点 の順。
   * 出している隅が写らない(カメラの後ろ)ときは取っ手を消す(すぐ消す契機)。
   */
  #hitAt(s: HideSession, x: number, y: number, now: number): HideHit | null {
    const shape = s.shape;
    if (shape === null || s.mode !== 'shape' || this.#drag !== null) return null;
    const target = hideGripTarget(this.#grip, now);
    if (target !== null) {
      const a = this.#gripAnchor(shape, target.face, target.index);
      if (a === null) this.#setGrip(HIDE_GRIP_IDLE);
      else {
        const layout = hideGripLayout(a.px, a.center);
        const dv = Math.hypot(layout.vertical.x - x, layout.vertical.y - y);
        const dr = Math.hypot(layout.rotate.x - x, layout.rotate.y - y);
        if (Math.min(dv, dr) <= HIDE_GRIP.hitPx) return { kind: 'grip', grip: dv <= dr ? 'vertical' : 'rotate', face: target.face, index: target.index };
      }
    }
    return pickHideHandle(this.#placeHandles(s), x, y);
  }

  /** 層へ渡す取っ手と試験の口: 取っ手のドラッグの間はその隅(載せている = つかんでいる取っ手)、ほかは出し入れの状態の隅。 */
  #gripView(shape: HideSessionShape): HideGripView | null {
    const d = this.#drag;
    let ref: { readonly face: HideFace; readonly index: number; readonly hovered: HideGripKind | null } | null = null;
    if (d !== null && (d.kind === 'vertical' || d.kind === 'rotate')) ref = { face: d.face, index: d.index, hovered: d.kind };
    else {
      const t = hideGripTarget(this.#grip, this.#now());
      if (t !== null) ref = { ...t, hovered: this.#grip.hovered };
    }
    const a = ref === null ? null : this.#gripAnchor(shape, ref.face, ref.index);
    if (ref === null || a === null) {
      if (ref !== null && d === null) this.#setGrip(HIDE_GRIP_IDLE);
      this.#gripProbe = null;
      return null;
    }
    const layout = hideGripLayout(a.px, a.center);
    this.#gripProbe = { face: ref.face, index: ref.index, hovered: ref.hovered, vertical: layout.vertical, rotate: layout.rotate };
    return { corner: a.site, direction: layout.direction, hovered: ref.hovered };
  }

  /** 出し入れの状態を替え(同じ物なら何もしない)、猶予が切れる時に描き直すタイマーを掛け直す。 */
  #setGrip(next: HideGripState): void {
    if (next === this.#grip) return;
    this.#grip = next;
    const shape = this.#deps.session()?.shape ?? null;
    this.#gripShape = next.corner === null || shape === null ? null : shapeKey(shape);
    this.#armTimer();
    this.#deps.requestRender();
  }

  #armTimer(): void {
    if (this.#timer !== null) {
      if (this.#deps.unschedule !== undefined) this.#deps.unschedule(this.#timer);
      else clearTimeout(this.#timer as ReturnType<typeof setTimeout>);
      this.#timer = null;
    }
    const deadline = hideGripDeadline(this.#grip);
    if (deadline === null) return;
    const fire = (): void => {
      this.#timer = null;
      if (hideGripTarget(this.#grip, this.#now()) === null) {
        this.#grip = HIDE_GRIP_IDLE;
        this.#gripShape = null;
        this.#deps.requestRender();
      } else this.#armTimer();
    };
    const ms = Math.max(0, deadline - this.#now());
    this.#timer = this.#deps.schedule !== undefined ? this.#deps.schedule(fire, ms) : setTimeout(fire, ms);
  }

  /** ドラッグを離した・Esc で取り消した後の見直し: 取っ手のドラッグなら「その隅を出している」から、ハンドルのドラッグなら「出していない」から、その位置の当たりで次の状態を求める。 */
  #reviewGrip(d: HandleDrag, x: number, y: number): void {
    const s = this.#deps.session();
    const now = this.#now();
    const from: HideGripState = d.kind === 'vertical' || d.kind === 'rotate' ? { corner: { face: d.face, index: d.index }, leftAt: null, hovered: null } : HIDE_GRIP_IDLE;
    this.#grip = from;
    const hit = s === null ? null : this.#hitAt(s, x, y, now);
    this.#grip = nextHideGripState(this.#grip, pointeeOf(hit), now);
    const shape = s?.shape ?? null;
    this.#gripShape = this.#grip.corner === null || shape === null ? null : shapeKey(shape);
    this.#armTimer();
    this.#deps.requestRender();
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

  /** 押した時の形へ戻してドラッグを終える(Esc・取り消し)。ハンドル・取っ手のドラッグは最後に受けた位置で取っ手を見直す。 */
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
    const last = this.#last;
    if (last !== null) this.#reviewGrip(d, last.x, last.y);
    this.#deps.requestRender();
  }

  // ---- ハンドル・取っ手 ----

  /** 視線を形の局所へ戻したもの(§62.25.6)。 */
  #ray(x: number, y: number, shape: HideSessionShape): { readonly origin: Vec3; readonly direction: Vec3 } | null {
    const ray = this.#deps.pickQuery(x, y)?.ray ?? null;
    if (ray === null) return null;
    const local = hideRayToLocal(shape, ray.origin, ray.direction);
    return { origin: local.origin, direction: local.dir };
  }

  /** 視線と、形の局所の面 z の交点の x・y。minDeg を渡すと、局所の視線と面の成す角がそれ未満のときも null(回転の取っ手の浅い角度の足切り)。 */
  #faceHit(x: number, y: number, shape: HideSessionShape, z: number, minDeg = 0): Vec2 | null {
    const ray = this.#ray(x, y, shape);
    if (ray === null || hideRayTooShallow(ray.direction, minDeg)) return null;
    return rayToFloor(ray.origin, ray.direction, z);
  }

  /** ハンドル・取っ手のドラッグを始める。垂直変形で換算が求まらなければ偽(掴まない)。 */
  #beginHandle(shape: HideSessionShape, h: HideHit, x: number, y: number): boolean {
    if (h.kind === 'grip') {
      if (h.grip === 'rotate') {
        this.#drag = { kind: 'rotate', face: h.face, index: h.index, origin: shape, center: shapeCenter(shape), anchor: this.#faceHit(x, y, shape, hideFaceZ(shape, h.face), HIDE_GRIP.rotateMinAngleDeg) };
      } else {
        const method = this.#verticalMethod(shape, h.face, h.index, x, y);
        if (method === null) return false;
        this.#drag = { kind: 'vertical', face: h.face, index: h.index, origin: shape, method };
      }
      this.#deps.requestRender();
      return true;
    }
    if (h.kind === 'corner') this.#drag = { kind: 'corner', face: h.face, index: h.index, origin: shape, moved: false };
    else if (h.kind === 'vertex') {
      this.#drag = { kind: 'vertex', face: h.face, index: h.index, origin: shape, base: shape, inserted: false, moved: false };
      this.#deps.selectVertex(h.index);
    } else this.#drag = { kind: 'mid', face: h.face, index: h.index, origin: shape, moved: false };
    return true;
  }

  /** 垂直変形の決め方: 隅の局所 Z の線の最近接点が求まれば線、求まらなければ画面(係数はカメラから隅のサイト座標までの 1 px の長さ。有限の正でなければ null)。 */
  #verticalMethod(shape: HideSessionShape, face: HideFace, index: number, x: number, y: number): VerticalMethod | null {
    const v = shape.vertices[index];
    if (v === undefined) return null;
    const corner: Vec2 = [v[0], v[1]];
    const ray = this.#ray(x, y, shape);
    const base = ray === null ? null : closestZOnVertical(corner, ray.origin, ray.direction);
    if (base !== null) return { kind: 'line', corner, base };
    const cam = this.#deps.camera();
    cam.updateMatrixWorld();
    const eye = new Vector3().setFromMatrixPosition(cam.matrixWorld);
    const k = metersPerPx(cameraLike(cam), this.#deps.size().height, eye.distanceTo(new Vector3(...hideLocalToSite(shape, [corner[0], corner[1], hideFaceZ(shape, face)]))));
    return Number.isFinite(k) && k > 0 ? { kind: 'screen', y0: y, k } : null;
  }

  #moveHandle(x: number, y: number): void {
    const d = this.#drag;
    /* v8 ignore next -- 呼び手が #drag を確かめている */
    if (d === null) return;
    if (d.kind === 'vertical') {
      let delta: number;
      if (d.method.kind === 'line') {
        const ray = this.#ray(x, y, d.origin);
        const z = ray === null ? null : closestZOnVertical(d.method.corner, ray.origin, ray.direction);
        if (z === null) return;
        delta = z - d.method.base;
      } else delta = (d.method.y0 - y) * d.method.k;
      this.#deps.setShape(d.face === 'top' ? topFromDrag(d.origin, d.origin.top, delta) : bottomFromDrag(d.origin, d.origin.bottom, delta), null);
      return;
    }
    if (d.kind === 'rotate') {
      const p = this.#faceHit(x, y, d.origin, hideFaceZ(d.origin, d.face), HIDE_GRIP.rotateMinAngleDeg);
      if (p === null) return;
      if (d.anchor === null) {
        this.#drag = { ...d, anchor: p };
        return;
      }
      const deg = hideRotationAngleDeg(d.center, d.anchor, p);
      if (deg === null) return;
      const r = hideOrientationMatrix(d.origin.orientationDeg);
      this.#deps.setShape(rotateHideAbout(d.origin, [r[2], r[5], r[8]], deg), null);
      return;
    }
    // ハンドルを動かし始めた時点で取っ手を消す。
    if (!d.moved) {
      this.#drag = { ...d, moved: true };
      this.#setGrip(HIDE_GRIP_IDLE);
    }
    const p = this.#faceHit(x, y, d.origin, hideFaceZ(d.origin, d.face));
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
      this.#drag = { kind: 'vertex', face: d.face, index: r.index, origin: d.origin, base: r.shape, inserted: true, moved: true };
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
    this.#gizmoDrag = { shape0: shape, mode, rotate: mode === 'rotate' || axis === 'rz', space, position0: this.proxy.position.clone(), quaternion0: this.proxy.quaternion.clone() };
    this.#deps.requestRender();
    return true;
  }

  /**
   * ギズモが代理を動かした: 押した時の形から求め直して形へ写し、結果の形の hideProxyPose を代理へ書き戻す(§62.25.5)。
   * 移動は代理の位置の差(OBJECT 座標なら押した時の Rᵀ で局所の成分)、回転は S = q_now・q_start⁻¹ の軸と角(ギズモは回転を前から掛けるので、どちらの座標系でもサイト座標の回転)。
   * 移動のモードの水平の回転の円弧も回転として写し、箱の中心のまわりに回す(代理はモデル原点のまま。§62.17.4)。
   */
  #gizmoChanged(): void {
    const g = this.#gizmoDrag;
    if (g === null) return;
    let shape: HideSessionShape;
    if (!g.rotate) {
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

/** 取っ手を出した時の形の見分け(種類と頂点の数)。 */
function shapeKey(shape: HideSessionShape): string {
  return `${shape.kind}:${shape.vertices.length}`;
}

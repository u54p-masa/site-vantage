// 移動・回転・スケールのギズモ(詳細設計 §14.1.3、§14.6.2、機能設計 §13.19.2)。移植元は MM cad-transform-gizmo.ts。
// 部品の形・色・大きさの係数・ドラッグの式は移植元のまま、入力は Model3dController が入力の調停(詳細設計 §14.7)から渡す。
// 移植元の 3D ビューの口・document の押下の先取り・カメラの操作の抑止・canvas のタッチの既定動作の保持は持たない(入力は詳細設計 §14.7 の調停が受ける)。ハンドルの当たりは自前の光線で判定する。
import {
  BoxGeometry,
  BufferGeometry,
  type Camera,
  type OrthographicCamera,
  Color,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';

/** ギズモの操作モード。 */
export type GizmoMode = 'translate' | 'rotate' | 'scale';
/** 座標系('world' はサイト座標、'local' は OBJECT 座標)。 */
export type GizmoSpace = 'world' | 'local';
/** 操作の軸('xy' は XY 平面のハンドル、'xyz' は中央のハンドルの等倍スケール、'rz' は移動のギズモに添える水平の回転の円弧)。 */
export type GizmoAxis = 'x' | 'y' | 'z' | 'xy' | 'xyz' | 'rz';

/** 象限の符号(X・Y の向き。移動に添える水平の回転。詳細設計 §14.14.11)。 */
export interface GizmoQuadrant {
  readonly sx: 1 | -1;
  readonly sy: 1 | -1;
}

/** 移動に添える水平の回転の円弧の半径(mmview2 MOVE_ROTATE_ARC_RADIUS と同じ。XY 平面のハンドルの角 ≒ 0.60 と当たりが重ならない値)。 */
export const MOVE_ROTATE_ARC_RADIUS = 0.68;
/** 円弧の当たりの管の半径(内側 0.62 で XY 平面のハンドルの当たりの角 0.60 に届かない)。 */
const MOVE_ROTATE_ARC_PICKER_TUBE = 0.06;
/** 象限の切り替えのヒステリシス(水平の成分に対する反対側の割合がこれを超えたら切り替える。mmview2 と同じ)。 */
export const QUADRANT_HYSTERESIS = 0.1;
/** 真上・真下とみなす割合(視線の水平の成分 / 全体がこれ未満なら直前の象限を保つ)。 */
export const QUADRANT_VERTICAL_RATIO = 0.05;
const FIRST_QUADRANT: GizmoQuadrant = { sx: 1, sy: 1 };

/**
 * 視点にいちばん近い象限(mmview2 nearestQuadrant の写し)。toCamera はギズモの座標系での原点からカメラへの向き。
 * 境目(水平の成分に対する割合が ±QUADRANT_HYSTERESIS の内側)と、真上・真下(水平の成分が全体の QUADRANT_VERTICAL_RATIO 未満)では直前を保つ。
 */
export function nearestQuadrant(toCamera: Vector3, previous: GizmoQuadrant): GizmoQuadrant {
  const horizontal = Math.hypot(toCamera.x, toCamera.y);
  const length = toCamera.length();
  if (length < 1e-9 || horizontal < length * QUADRANT_VERTICAL_RATIO) return previous;
  const pick = (component: number, prev: 1 | -1): 1 | -1 => {
    const ratio = component / horizontal;
    if (ratio > QUADRANT_HYSTERESIS) return 1;
    if (ratio < -QUADRANT_HYSTERESIS) return -1;
    return prev;
  };
  const sx = pick(toCamera.x, previous.sx);
  const sy = pick(toCamera.y, previous.sy);
  return sx === previous.sx && sy === previous.sy ? previous : { sx, sy };
}

/** 第一象限から Z 軸まわりに回す角(回すだけなので円弧の矢印の向き = 回転のプラスは保たれる)。 */
export function quadrantAngle(quadrant: GizmoQuadrant): number {
  if (quadrant.sx === 1) return quadrant.sy === 1 ? 0 : -Math.PI / 2;
  return quadrant.sy === 1 ? Math.PI / 2 : Math.PI;
}

/** 描く順(詳細設計 §14.6.2。透過の列の最後)。 */
export const GIZMO_RENDER_ORDER = 1000;
/** カメラからの距離に対する見かけの大きさの係数(移植元と同じ)。 */
export const GIZMO_SCREEN_SIZE_FACTOR = 0.3;
/** 平行投影の大きさの係数(見える高さに掛ける。mmview2 cad-transform-gizmo.ts の ORTHO_SIZE_FACTOR と同じ。詳細設計 §53.9・§62.17.1)。 */
export const GIZMO_ORTHO_SIZE_FACTOR = 0.2;

/** 平行投影のカメラか(three の OrthographicCamera)。 */
const isOrtho = (camera: Camera): boolean => (camera as Partial<OrthographicCamera>).isOrthographicCamera === true;

const AXIS_VECTORS: Record<'x' | 'y' | 'z', Vector3> = {
  x: new Vector3(1, 0, 0),
  y: new Vector3(0, 1, 0),
  z: new Vector3(0, 0, 1),
};

interface HandleMaterialBase {
  baseColor: number;
  baseEmissiveIntensity: number;
  baseOpacity: number;
}

const HIGHLIGHT_LERP = 0.45;
const HIGHLIGHT_EMISSIVE = 1.2;

// 補助の表示は深度を比べず、透過の列で最後に描く(詳細設計 §14.6.2)。
function createColorMaterial(hex: number, opacity = 1): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35, metalness: 0, roughness: 0.35, depthTest: false, depthWrite: false, fog: false, toneMapped: false, transparent: true, opacity });
  material.userData = { baseColor: hex, baseEmissiveIntensity: 0.35, baseOpacity: opacity } satisfies HandleMaterialBase;
  return material;
}

/**
 * 回転の輪と向きの矢印の素材(mmview2 cad-transform-gizmo.ts の createSelfOccludingOverlayMaterial の写し。詳細設計 §62.17.1)。
 * depthTest・depthWrite を真にしたまま、頂点シェーダで clip の z を近平面へ寄せる。点群とモデルより手前に出たまま、輪の奥側の半分を手前の半分が隠す。
 */
export function createSelfOccludingOverlayMaterial(hex: number, opacity = 1): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ color: hex, emissive: hex, emissiveIntensity: 0.35, metalness: 0, roughness: 0.35, depthTest: true, depthWrite: true, fog: false, toneMapped: false, transparent: true, opacity });
  material.userData = { baseColor: hex, baseEmissiveIntensity: 0.35, baseOpacity: opacity } satisfies HandleMaterialBase;
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
  gl_Position.z = mix(gl_Position.z, -gl_Position.w, 0.999);`);
  };
  return material;
}

function setMaterialHighlight(material: MeshStandardMaterial, highlighted: boolean): void {
  const base = material.userData as Partial<HandleMaterialBase>;
  if (base.baseColor === undefined || base.baseEmissiveIntensity === undefined || base.baseOpacity === undefined) return;
  if (highlighted) {
    material.color.setHex(base.baseColor).lerp(new Color(0xffffff), HIGHLIGHT_LERP);
    material.emissive.setHex(base.baseColor).lerp(new Color(0xffffff), HIGHLIGHT_LERP / 2);
    material.emissiveIntensity = HIGHLIGHT_EMISSIVE;
    material.opacity = Math.min(base.baseOpacity + 0.25, 1);
  } else {
    material.color.setHex(base.baseColor);
    material.emissive.setHex(base.baseColor);
    material.emissiveIntensity = base.baseEmissiveIntensity;
    material.opacity = base.baseOpacity;
  }
}

/** 当たりの判定用(描かない。自前の光線だけが当てる)。 */
function createPickerMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({ depthTest: false, depthWrite: false, fog: false, toneMapped: false, transparent: true, opacity: 0 });
}

function createHelperLineMaterial(): LineBasicMaterial {
  return new LineBasicMaterial({ depthTest: false, depthWrite: false, fog: false, toneMapped: false, transparent: true, opacity: 0.5 });
}

function createHelperPlaneMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({ side: DoubleSide, wireframe: true, opacity: 0.5, transparent: true, depthTest: false, depthWrite: false });
}

function arrowGeometry(): CylinderGeometry {
  const geometry = new CylinderGeometry(0, 0.04, 0.1, 12);
  geometry.translate(0, 0.05, 0);
  return geometry;
}

function rotateDirectionArrowGeometry(): CylinderGeometry {
  const geometry = new CylinderGeometry(0, 0.07, 0.18, 14);
  geometry.translate(0, 0.09, 0);
  return geometry;
}

/** 円錐(根本が原点、+Y に先端)を位置と向きへ焼き込む。 */
function bakeDirectionalCone(geometry: CylinderGeometry, position: [number, number, number], direction: [number, number, number]): CylinderGeometry {
  const quaternion = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(...direction).normalize());
  const baked = geometry.clone();
  baked.applyMatrix4(new Matrix4().compose(new Vector3(...position), quaternion, new Vector3(1, 1, 1)));
  geometry.dispose();
  return baked;
}

function scaleHandleGeometry(): BoxGeometry {
  return new BoxGeometry(0.08, 0.08, 0.08);
}

function scaleLineGeometry(): CylinderGeometry {
  const geometry = new CylinderGeometry(0.009, 0.009, 0.76, 12);
  geometry.translate(0, 0.38, 0);
  return geometry;
}

function lineGeometry(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute([0, 0, 0, 1, 0, 0], 3));
  return geometry;
}

function lineGeometry2(): CylinderGeometry {
  const geometry = new CylinderGeometry(0.014, 0.014, 0.5, 12);
  geometry.translate(0, 0.25, 0);
  return geometry;
}

/** 部分木のジオメトリと材質を捨てる(同じものは 1 回)。 */
function disposeTree(root: Object3D): void {
  const seen = new Set<unknown>();
  root.traverse((o) => {
    const m = o as Object3D & { geometry?: BufferGeometry; material?: Material | Material[] };
    if (m.geometry !== undefined && !seen.has(m.geometry)) {
      seen.add(m.geometry);
      m.geometry.dispose();
    }
    for (const mat of m.material === undefined ? [] : Array.isArray(m.material) ? m.material : [m.material]) {
      if (seen.has(mat)) continue;
      seen.add(mat);
      mat.dispose();
    }
  });
}

/**
 * 移動に添える水平の回転の円弧(第一象限の 1/4)と、真ん中(45°)に置くプラスの向き(X→Y)の矢印(mmview2 moveRotateArcParts の写し)。
 * 太さと矢印の大きさは回転のリングの半分(管の半径 0.01、矢印は底の半径 0.035・長さ 0.09)。象限へは #applyQuadrant が Z 軸まわりに回して合わせる。
 */
function moveRotateArcParts(): Record<string, GizmoPart[]> {
  const arrow = new CylinderGeometry(0, 0.035, 0.09, 14);
  arrow.translate(0, 0.045, 0);
  const r = (MOVE_ROTATE_ARC_RADIUS * Math.SQRT2) / 2;
  return {
    rz: [
      [new Mesh(new TorusGeometry(MOVE_ROTATE_ARC_RADIUS, 0.01, 12, 32, Math.PI / 2), createColorMaterial(0x0000ff))],
      [new Mesh(bakeDirectionalCone(arrow, [r, r, 0], [-r, r, 0]), createColorMaterial(0x0000ff))],
    ],
  };
}

/** [部品, 位置?, 回転?, 拡大?](移植元の gizmoMap の 1 要素と同じ形)。 */
type GizmoPart = [Mesh | Line, number[]?, number[]?, number[]?];

/** 位置・回転・拡大をジオメトリへ焼き込んで 1 つのグループにまとめる。 */
function setupGizmo(parts: Record<string, GizmoPart[]>): Group {
  const group = new Group();
  for (const name of Object.keys(parts)) {
    for (const [object, position, rotation, scale] of parts[name]!) {
      object.name = name;
      if (position) object.position.set(position[0]!, position[1]!, position[2]!);
      if (rotation) object.rotation.set(rotation[0]!, rotation[1]!, rotation[2]!);
      if (scale) object.scale.set(scale[0]!, scale[1]!, scale[2]!);
      object.updateMatrix();
      const baked = object.geometry.clone();
      baked.applyMatrix4(object.matrix);
      object.geometry.dispose();
      object.geometry = baked;
      object.renderOrder = GIZMO_RENDER_ORDER;
      object.position.set(0, 0, 0);
      object.rotation.set(0, 0, 0);
      object.scale.set(1, 1, 1);
      group.add(object);
    }
  }
  return group;
}

/** 描く面の上の位置(CSS の px)と大きさ。 */
export interface GizmoPointer {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * 3D モデルの移動・回転・スケールのギズモ。translate・rotate は座標系の軸、scale はモデルの局所の軸。
 * root は層の補助の表示のグループに置き、モデルの外側の子にしない(詳細設計 §14.6.1)。
 */
export class TransformGizmo {
  readonly root = new Group();
  /** ドラッグで変えたとき(毎回)。 */
  onChange: (() => void) | null = null;
  /** 座標系。translate・rotate の軸に効く(scale はいつも局所の軸)。 */
  space: GizmoSpace = 'world';
  /** スケールの軸のハンドルを全軸へ同じ倍率で掛ける(比の固定)。 */
  uniformScale = false;
  /** 移動のギズモに水平の回転(手前の象限の XY 平面のハンドルと 1/4 の円弧)を添えるか(既定 偽)。 */
  #moveWithRotate = false;
  /** 作ったときの移動に添えた水平の回転(作り直しが要るかの判定)。 */
  #builtMoveWithRotate = false;
  #quadrant: GizmoQuadrant = FIRST_QUADRANT;
  /** 象限に合わせて回す部品(XY 平面のハンドルと円弧の見た目・当たり)。 */
  #quadrantParts: Object3D[] = [];

  #target: Object3D | null = null;
  #axes: ReadonlySet<GizmoAxis> | null = null;
  #mode: GizmoMode = 'translate';
  #builtMode: GizmoMode | null = null;
  #helperGroup: Group | null = null;
  #pickerGroup: Group | null = null;
  readonly #handleMaterials = new Map<GizmoAxis, MeshStandardMaterial[]>();
  #hoveredAxis: GizmoAxis | null = null;
  #camera: Camera | null = null;
  #size = { width: 0, height: 0 };

  #dragging = false;
  #dragMoved = false;
  #dragAxis: GizmoAxis = 'x';
  readonly #dragPlaneNormal = new Vector3();
  readonly #dragPlaneOrigin = new Vector3();
  readonly #dragAxisDir = new Vector3();
  readonly #dragStartPoint = new Vector3();
  readonly #startPosition = new Vector3();
  readonly #startQuaternion = new Quaternion();
  readonly #startScale = new Vector3();
  readonly #guideQuaternionInverse = new Quaternion();

  constructor() {
    this.root.name = 'sv-model3d-gizmo';
    this.root.visible = false;
  }

  get isDragging(): boolean {
    return this.#dragging;
  }

  get target(): Object3D | null {
    return this.#target;
  }

  get mode(): GizmoMode {
    return this.#mode;
  }

  /** 出す軸(null は全部。詳細設計 §62.17.1)。含まない軸のハンドル・当たり・補助線を出さない。替えると作り直す。 */
  get axes(): ReadonlySet<GizmoAxis> | null {
    return this.#axes;
  }

  set axes(value: ReadonlySet<GizmoAxis> | null) {
    const same = value === this.#axes || (value !== null && this.#axes !== null && value.size === this.#axes.size && [...value].every((a) => this.#axes!.has(a)));
    if (same) return;
    if (this.#dragging) this.cancel();
    this.#axes = value;
    if (this.#builtMode !== null) this.#rebuild();
  }

  get hoveredAxis(): GizmoAxis | null {
    return this.#hoveredAxis;
  }

  /**
   * 移動のギズモに水平の回転を添えるか(詳細設計 §14.14.11)。移動のギズモを出しているときに変えたらその場で作り直し、
   * ドラッグ中ならドラッグの確定・取り消しの後に作り直す。
   */
  get moveWithRotate(): boolean {
    return this.#moveWithRotate;
  }

  set moveWithRotate(value: boolean) {
    if (this.#moveWithRotate === value) return;
    this.#moveWithRotate = value;
    this.#rebuildIfStale();
  }

  /** 水平の回転を添えた移動のギズモを作っているか。 */
  get buildsMoveWithRotate(): boolean {
    return this.#builtMode === 'translate' && this.#builtMoveWithRotate;
  }

  /** 今の象限(水平の回転を添えた移動のギズモのときだけ動く)。 */
  get quadrant(): GizmoQuadrant {
    return this.#quadrant;
  }

  /** 作った形が今の設定と食い違っていれば作り直す(ドラッグ中・作る前は何もしない)。 */
  #rebuildIfStale(): void {
    if (this.#dragging || this.#builtMode !== 'translate') return;
    if (this.#builtMoveWithRotate !== this.#moveWithRotate) this.#rebuild();
  }

  /** 対象にギズモを出す。ドラッグ中の付け替えは前のドラッグを取り消してから。 */
  attach(target: Object3D, mode: GizmoMode): void {
    if (this.#target !== target && this.#dragging) this.cancel();
    this.#target = target;
    if (this.#mode !== mode || this.#builtMode !== mode || (mode === 'translate' && this.#builtMoveWithRotate !== this.#moveWithRotate)) {
      this.#mode = mode;
      this.#rebuild();
    }
    this.root.visible = true;
  }

  /** ギズモを隠す。ドラッグ中なら取り消す(対象を押した時の変形へ戻す)。 */
  detach(): void {
    if (this.#dragging) this.cancel();
    this.#target = null;
    this.#setHovered(null);
    this.#hideHelpers();
    this.root.visible = false;
  }

  /** 捨てる。2 回目以降は何もしない。 */
  dispose(): void {
    this.detach();
    disposeTree(this.root);
    this.root.clear();
    this.root.removeFromParent();
    this.#handleMaterials.clear();
    this.#helperGroup = null;
    this.#pickerGroup = null;
    this.#quadrantParts = [];
    this.#builtMode = null;
  }

  /** 毎フレームの追従。対象の位置へ置き、カメラからの距離 × 0.3 の大きさにする(ドラッグ中は大きさを保つ)。 */
  update(camera: Camera): void {
    this.#camera = camera;
    const target = this.#target;
    if (target === null || !this.root.visible) return;
    target.updateWorldMatrix(true, false);
    target.getWorldPosition(this.root.position);
    if (this.#mode === 'scale' || this.space === 'local') target.getWorldQuaternion(this.root.quaternion);
    else this.root.quaternion.identity();
    this.#updateQuadrant(camera);
    if (this.#dragging && this.#helperGroup !== null) {
      // ガイドはドラッグを始めた位置に留める(root の追従を打ち消す)。
      const guide = this.#helperGroup.children.find((c) => c.name === this.#dragAxis);
      if (guide !== undefined) {
        const scale = this.root.scale.x || 1;
        this.#guideQuaternionInverse.copy(this.root.quaternion).invert();
        guide.position.copy(this.#dragPlaneOrigin).sub(this.root.position).applyQuaternion(this.#guideQuaternionInverse).divideScalar(scale);
      }
    }
    if (!this.#dragging) {
      camera.updateMatrixWorld();
      const ortho = camera as Partial<OrthographicCamera>;
      if (ortho.isOrthographicCamera === true) {
        this.root.scale.setScalar(Math.max(((ortho.top! - ortho.bottom!) / ortho.zoom!) * GIZMO_ORTHO_SIZE_FACTOR, 0.001));
      } else {
        const cameraPosition = new Vector3().setFromMatrixPosition(camera.matrixWorld);
        this.root.scale.setScalar(Math.max(cameraPosition.distanceTo(this.root.position) * GIZMO_SCREEN_SIZE_FACTOR, 0.001));
      }
    }
    this.root.updateMatrixWorld(true);
  }

  /** 位置がハンドルに当たればその軸(自前の光線。出していない・対象が無ければ null)。状態を変えない。 */
  hitTest(p: GizmoPointer, camera: Camera): GizmoAxis | null {
    const picker = this.#pickerGroup;
    if (picker === null || this.#target === null || !this.root.visible || p.width <= 0 || p.height <= 0) return null;
    this.root.updateMatrixWorld(true);
    const raycaster = new Raycaster();
    raycaster.setFromCamera(new Vector2((p.x / p.width) * 2 - 1, -(p.y / p.height) * 2 + 1), camera);
    const hits = raycaster.intersectObjects(picker.children, false);
    return hits.length > 0 ? (hits[0]!.object.name as GizmoAxis) : null;
  }

  /** ホバーの軸のハイライト。 */
  hover(axis: GizmoAxis | null): void {
    if (this.#dragging || axis === this.#hoveredAxis) return;
    this.#setHovered(axis);
  }

  /** ドラッグを始める。ドラッグの平面と交われなければ始めずに偽。 */
  begin(axis: GizmoAxis, p: GizmoPointer, camera: Camera): boolean {
    const target = this.#target;
    if (target === null) return false;
    this.#camera = camera;
    this.#size = { width: p.width, height: p.height };
    this.#dragging = true;
    this.#dragMoved = false;
    this.#dragAxis = axis;
    target.getWorldPosition(this.#dragPlaneOrigin);
    this.#startPosition.copy(target.position);
    this.#startQuaternion.copy(target.quaternion);
    this.#startScale.copy(target.scale);
    if (axis === 'x' || axis === 'y' || axis === 'z' || axis === 'rz') {
      this.#dragAxisDir.copy(AXIS_VECTORS[axis === 'rz' ? 'z' : axis]);
      if (this.#mode === 'scale' || this.space === 'local') this.#dragAxisDir.applyQuaternion(this.#startQuaternion).normalize();
    }
    camera.updateMatrixWorld();
    // ギズモへ向かう視線の逆向き。平行投影は画面のどこでも視線の向きが同じなので、カメラの向きから採る(詳細設計 §53.9)。
    const eye = isOrtho(camera)
      ? new Vector3(0, 0, 1).transformDirection(camera.matrixWorld)
      : new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(this.#dragPlaneOrigin).normalize();
    if (axis === 'xyz') {
      this.#dragPlaneNormal.copy(eye);
    } else if (axis === 'xy') {
      this.#dragPlaneNormal.copy(AXIS_VECTORS.z);
      if (this.space === 'local') this.#dragPlaneNormal.applyQuaternion(this.#startQuaternion).normalize();
    } else if (this.#mode === 'rotate' || axis === 'rz') {
      // 回転(移動に添えた水平の回転の円弧も): 回転の軸に垂直な面。
      this.#dragPlaneNormal.copy(this.#dragAxisDir);
    } else {
      this.#dragPlaneNormal.copy(this.#dragAxisDir).cross(new Vector3().copy(eye).cross(this.#dragAxisDir));
      if (this.#dragPlaneNormal.lengthSq() < 1e-10) this.#dragPlaneNormal.copy(eye);
      this.#dragPlaneNormal.normalize();
    }
    const start = this.#intersectDragPlane(p.x, p.y);
    if (start === null) {
      this.#dragging = false;
      return false;
    }
    this.#dragStartPoint.copy(start);
    this.#showHelper(axis);
    this.#refreshHighlights();
    return true;
  }

  /** ドラッグの移動。対象を変えたら真。 */
  drag(x: number, y: number): boolean {
    const target = this.#target;
    if (!this.#dragging || target === null) return false;
    const point = this.#intersectDragPlane(x, y);
    if (point === null) return false;
    if (this.#mode === 'rotate' || this.#dragAxis === 'rz') {
      const from = new Vector3().subVectors(this.#dragStartPoint, this.#dragPlaneOrigin);
      const to = new Vector3().subVectors(point, this.#dragPlaneOrigin);
      from.addScaledVector(this.#dragAxisDir, -from.dot(this.#dragAxisDir));
      to.addScaledVector(this.#dragAxisDir, -to.dot(this.#dragAxisDir));
      if (from.lengthSq() < 1e-10 || to.lengthSq() < 1e-10) return false;
      const angle = Math.atan2(new Vector3().crossVectors(from, to).dot(this.#dragAxisDir), from.dot(to));
      target.quaternion.copy(new Quaternion().setFromAxisAngle(this.#dragAxisDir, angle)).multiply(this.#startQuaternion);
    } else if (this.#mode === 'translate') {
      const offset = new Vector3().subVectors(point, this.#dragStartPoint);
      if (this.#dragAxis === 'xy') target.position.copy(this.#startPosition).add(offset);
      else target.position.copy(this.#startPosition).addScaledVector(this.#dragAxisDir, offset.dot(this.#dragAxisDir));
    } else if (this.#dragAxis === 'xyz') {
      const startDistance = this.#dragStartPoint.distanceTo(this.#dragPlaneOrigin);
      if (startDistance < 1e-10) return false;
      target.scale.copy(this.#startScale).multiplyScalar(Math.max(point.distanceTo(this.#dragPlaneOrigin) / startDistance, 0.01));
    } else if (this.#dragAxis !== 'xy') {
      const amount = new Vector3().subVectors(point, this.#dragStartPoint).dot(this.#dragAxisDir);
      // ギズモの見かけの大きさを基準に倍率へ直す。
      const factor = Math.max(1 + amount / Math.max(this.root.scale.x, 1e-6), 0.01);
      const scale = target.scale.copy(this.#startScale);
      if (this.uniformScale) scale.multiplyScalar(factor);
      else scale[this.#dragAxis] = this.#startScale[this.#dragAxis] * factor;
    } else {
      return false;
    }
    this.#dragMoved = true;
    this.onChange?.();
    return true;
  }

  /** ドラッグを終える。動かしていれば真(確定する)。 */
  end(): boolean {
    if (!this.#dragging) return false;
    this.#dragging = false;
    this.#hideHelpers();
    this.#refreshHighlights();
    this.#rebuildIfStale();
    return this.#dragMoved;
  }

  /** ドラッグを取り消し、押した時の変形へ戻す。 */
  cancel(): void {
    const target = this.#target;
    if (!this.#dragging) return;
    this.#dragging = false;
    this.#hideHelpers();
    if (this.#dragMoved && target !== null) {
      target.position.copy(this.#startPosition);
      target.quaternion.copy(this.#startQuaternion);
      target.scale.copy(this.#startScale);
      this.onChange?.();
    }
    this.#refreshHighlights();
    this.#rebuildIfStale();
  }

  /**
   * 視点にいちばん近い象限を決め直す(水平の回転を添えた移動のギズモのときだけ。ドラッグ中は固定)。root の向きを決めた後に呼ぶ。
   * 透視はギズモからカメラへの向き、平行投影は視線の逆向きで見る。
   */
  #updateQuadrant(camera: Camera): void {
    if (!this.buildsMoveWithRotate || this.#dragging) return;
    camera.updateMatrixWorld();
    const toCamera = isOrtho(camera) ? new Vector3(0, 0, 1).transformDirection(camera.matrixWorld) : new Vector3().setFromMatrixPosition(camera.matrixWorld).sub(this.root.position);
    toCamera.applyQuaternion(this.root.quaternion.clone().invert());
    const next = nearestQuadrant(toCamera, this.#quadrant);
    if (next !== this.#quadrant) {
      this.#quadrant = next;
      this.#applyQuadrant();
    }
  }

  /** 象限に合わせて XY 平面のハンドルと円弧(見た目・当たり)を Z 軸まわりに回す(補助線は回さない)。 */
  #applyQuadrant(): void {
    const angle = quadrantAngle(this.#quadrant);
    for (const part of this.#quadrantParts) {
      part.rotation.set(0, 0, angle);
      part.updateMatrix();
    }
  }

  #setHovered(axis: GizmoAxis | null): void {
    this.#hoveredAxis = axis;
    this.#refreshHighlights();
  }

  #refreshHighlights(): void {
    const active = this.#dragging ? this.#dragAxis : this.#hoveredAxis;
    for (const [axis, materials] of this.#handleMaterials) for (const m of materials) setMaterialHighlight(m, axis === active);
  }

  #showHelper(axis: GizmoAxis): void {
    for (const child of this.#helperGroup?.children ?? []) child.visible = child.name === axis;
  }

  #hideHelpers(): void {
    for (const child of this.#helperGroup?.children ?? []) child.visible = false;
  }

  /** 光線とドラッグの平面の交点(カメラの後ろ・平行なら null)。 */
  #intersectDragPlane(x: number, y: number): Vector3 | null {
    const camera = this.#camera;
    const { width, height } = this.#size;
    if (camera === null || width <= 0 || height <= 0) return null;
    const ndcX = (x / width) * 2 - 1;
    const ndcY = -(y / height) * 2 + 1;
    // 平行投影の光線は画面の点の近い面から視線の向きへ平行に出る。透視の形(カメラの位置から遠い面の点へ)で作ると、
    // 視点の深さ(カメラから ORTHO_DEPTH_M、遠い面の半分)ではずれが半分になり、ドラッグ量の半分しか動かない(詳細設計 §53.9)。
    const origin = isOrtho(camera)
      ? new Vector3(ndcX, ndcY, -1).unproject(camera)
      : new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const direction = isOrtho(camera)
      ? new Vector3(0, 0, -1).transformDirection(camera.matrixWorld)
      : new Vector3(ndcX, ndcY, 1).unproject(camera).sub(origin).normalize();
    const denominator = direction.dot(this.#dragPlaneNormal);
    if (Math.abs(denominator) < 1e-6) return null;
    const t = new Vector3().subVectors(this.#dragPlaneOrigin, origin).dot(this.#dragPlaneNormal) / denominator;
    if (t <= 0) return null;
    return origin.addScaledVector(direction, t);
  }

  #rebuild(): void {
    disposeTree(this.root);
    this.root.clear();
    this.#builtMode = this.#mode;
    this.#builtMoveWithRotate = this.#mode === 'translate' && this.#moveWithRotate;
    this.#quadrantParts = [];
    const withRotate = this.#builtMoveWithRotate;
    const matRed = (): MeshStandardMaterial => createColorMaterial(0xff0000);
    const matGreen = (): MeshStandardMaterial => createColorMaterial(0x00ff00);
    const matBlue = (): MeshStandardMaterial => createColorMaterial(0x0000ff);
    const axisLines = (): Record<string, GizmoPart[]> => ({
      x: [[new Line(lineGeometry(), createHelperLineMaterial()), [-1e3, 0, 0], undefined, [1e6, 1, 1]]],
      y: [[new Line(lineGeometry(), createHelperLineMaterial()), [0, -1e3, 0], [0, 0, Math.PI / 2], [1e6, 1, 1]]],
      z: [[new Line(lineGeometry(), createHelperLineMaterial()), [0, 0, -1e3], [0, -Math.PI / 2, 0], [1e6, 1, 1]]],
    });
    let gizmo: Group;
    let picker: Group;
    let helper: Group;
    if (this.#mode === 'translate') {
      gizmo = setupGizmo({
        x: [
          [new Mesh(arrowGeometry(), matRed()), [0.5, 0, 0], [0, 0, -Math.PI / 2]],
          [new Mesh(arrowGeometry(), matRed()), [-0.5, 0, 0], [0, 0, Math.PI / 2]],
          [new Mesh(lineGeometry2(), matRed()), [0, 0, 0], [0, 0, -Math.PI / 2]],
        ],
        y: [
          [new Mesh(arrowGeometry(), matGreen()), [0, 0.5, 0]],
          [new Mesh(arrowGeometry(), matGreen()), [0, -0.5, 0], [Math.PI, 0, 0]],
          [new Mesh(lineGeometry2(), matGreen())],
        ],
        z: [
          [new Mesh(arrowGeometry(), matBlue()), [0, 0, 0.5], [Math.PI / 2, 0, 0]],
          [new Mesh(arrowGeometry(), matBlue()), [0, 0, -0.5], [-Math.PI / 2, 0, 0]],
          [new Mesh(lineGeometry2(), matBlue()), undefined, [Math.PI / 2, 0, 0]],
        ],
        xy: [[new Mesh(new BoxGeometry(0.35, 0.35, 0.01), createColorMaterial(0x0000ff, 0.5)), [0.25, 0.25, 0]]],
        ...(withRotate ? moveRotateArcParts() : {}),
      });
      const cone = (): CylinderGeometry => new CylinderGeometry(0.2, 0, 0.6, 4);
      picker = setupGizmo({
        x: [
          [new Mesh(cone(), createPickerMaterial()), [0.3, 0, 0], [0, 0, -Math.PI / 2]],
          [new Mesh(cone(), createPickerMaterial()), [-0.3, 0, 0], [0, 0, Math.PI / 2]],
        ],
        y: [
          [new Mesh(cone(), createPickerMaterial()), [0, 0.3, 0]],
          [new Mesh(cone(), createPickerMaterial()), [0, -0.3, 0], [0, 0, Math.PI]],
        ],
        z: [
          [new Mesh(cone(), createPickerMaterial()), [0, 0, 0.3], [Math.PI / 2, 0, 0]],
          [new Mesh(cone(), createPickerMaterial()), [0, 0, -0.3], [-Math.PI / 2, 0, 0]],
        ],
        // 水平の回転を添えるときは、円弧の当たり(内側 0.62)と重ならないよう見た目と同じ 0.35 角(角は原点から約 0.60)にする。
        xy: [withRotate ? [new Mesh(new BoxGeometry(0.35, 0.35, 0.01), createPickerMaterial()), [0.25, 0.25, 0]] : [new Mesh(new BoxGeometry(0.4, 0.4, 0.01), createPickerMaterial()), [0.3, 0.3, 0]]],
        ...(withRotate ? { rz: [[new Mesh(new TorusGeometry(MOVE_ROTATE_ARC_RADIUS, MOVE_ROTATE_ARC_PICKER_TUBE, 4, 12, Math.PI / 2), createPickerMaterial())] as GizmoPart] } : {}),
      });
      helper = setupGizmo({
        ...axisLines(),
        xy: [[new Mesh(new PlaneGeometry(20, 20, 60, 60), createHelperPlaneMaterial())]],
        // 回転のモードの Z のリングと同じ補助線(半円)。
        ...(withRotate ? { rz: [[new Line(new TorusGeometry(0.6, 0.008, 8, 32, Math.PI), createHelperLineMaterial())] as GizmoPart] } : {}),
      });
    } else if (this.#mode === 'rotate') {
      const ringGeometry = (): TorusGeometry => new TorusGeometry(0.5, 0.02, 16, 64);
      const ringPickerGeometry = (): TorusGeometry => new TorusGeometry(0.5, 0.08, 4, 16);
      const helperArcGeometry = (): TorusGeometry => new TorusGeometry(0.6, 0.008, 8, 32, Math.PI);
      const r = (0.5 * Math.SQRT2) / 2;
      const rotRed = (): MeshStandardMaterial => createSelfOccludingOverlayMaterial(0xff0000);
      const rotGreen = (): MeshStandardMaterial => createSelfOccludingOverlayMaterial(0x00ff00);
      const rotBlue = (): MeshStandardMaterial => createSelfOccludingOverlayMaterial(0x0000ff);
      gizmo = setupGizmo({
        x: [
          [new Mesh(ringGeometry(), rotRed()), [0, 0, 0], [0, Math.PI / 2, 0]],
          [new Mesh(bakeDirectionalCone(rotateDirectionArrowGeometry(), [0, r, -r], [0, r, r]), rotRed())],
        ],
        y: [
          [new Mesh(ringGeometry(), rotGreen()), [0, 0, 0], [Math.PI / 2, 0, 0]],
          [new Mesh(bakeDirectionalCone(rotateDirectionArrowGeometry(), [r, 0, r], [-r, 0, r]), rotGreen())],
        ],
        z: [
          [new Mesh(ringGeometry(), rotBlue()), [0, 0, 0]],
          [new Mesh(bakeDirectionalCone(rotateDirectionArrowGeometry(), [r, r, 0], [-r, r, 0]), rotBlue())],
        ],
      });
      picker = setupGizmo({
        x: [[new Mesh(ringPickerGeometry(), createPickerMaterial()), [0, 0, 0], [0, Math.PI / 2, 0]]],
        y: [[new Mesh(ringPickerGeometry(), createPickerMaterial()), [0, 0, 0], [Math.PI / 2, 0, 0]]],
        z: [[new Mesh(ringPickerGeometry(), createPickerMaterial()), [0, 0, 0]]],
      });
      helper = setupGizmo({
        x: [[new Line(helperArcGeometry(), createHelperLineMaterial()), [0, 0, 0], [0, Math.PI / 2, 0]]],
        y: [[new Line(helperArcGeometry(), createHelperLineMaterial()), [0, 0, 0], [Math.PI / 2, 0, 0]]],
        z: [[new Line(helperArcGeometry(), createHelperLineMaterial()), [0, 0, 0]]],
      });
    } else {
      gizmo = setupGizmo({
        x: [
          [new Mesh(scaleHandleGeometry(), matRed()), [0.8, 0, 0]],
          [new Mesh(scaleLineGeometry(), matRed()), [0, 0, 0], [0, 0, -Math.PI / 2]],
        ],
        y: [
          [new Mesh(scaleHandleGeometry(), matGreen()), [0, 0.8, 0]],
          [new Mesh(scaleLineGeometry(), matGreen())],
        ],
        z: [
          [new Mesh(scaleHandleGeometry(), matBlue()), [0, 0, 0.8]],
          [new Mesh(scaleLineGeometry(), matBlue()), undefined, [Math.PI / 2, 0, 0]],
        ],
        xyz: [[new Mesh(scaleHandleGeometry(), createColorMaterial(0xffffff, 0.25)), [0, 0, 0]]],
      });
      const box = (): BoxGeometry => scaleHandleGeometry().scale(1.5, 1.5, 1.5);
      picker = setupGizmo({
        x: [[new Mesh(box(), createPickerMaterial()), [0.8, 0, 0]]],
        y: [[new Mesh(box(), createPickerMaterial()), [0, 0.8, 0]]],
        z: [[new Mesh(box(), createPickerMaterial()), [0, 0, 0.8]]],
        xyz: [[new Mesh(box(), createPickerMaterial()), [0, 0, 0]]],
      });
      helper = setupGizmo(axisLines());
    }
    const axes = this.#axes;
    if (axes !== null) {
      for (const g of [gizmo, picker, helper]) {
        for (const child of [...g.children]) {
          if (axes.has(child.name as GizmoAxis)) continue;
          disposeTree(child);
          child.removeFromParent();
        }
      }
    }
    this.#handleMaterials.clear();
    this.#hoveredAxis = null;
    for (const child of gizmo.children) {
      const material = (child as Mesh).material as MeshStandardMaterial;
      if (!('baseColor' in material.userData)) continue;
      const axis = child.name as GizmoAxis;
      const list = this.#handleMaterials.get(axis) ?? [];
      list.push(material);
      this.#handleMaterials.set(axis, list);
    }
    for (const child of helper.children) child.visible = false;
    if (withRotate) this.#quadrantParts = [...gizmo.children, ...picker.children].filter((c) => c.name === 'xy' || c.name === 'rz');
    this.#applyQuadrant();
    picker.name = 'picker';
    this.#helperGroup = helper;
    this.#pickerGroup = picker;
    this.root.add(gizmo, picker, helper);
  }
}

/**
 * 試験の口のギズモの点(詳細設計 §62.23): 中心と各軸の先(移動・回転は 0.5、尺度は 0.8)の画面の px。回転は輪の上の 45° の点 rx・ry・rz も返す
 * (x・y・z の点は 2 つの輪の交わりに乗るので掴むとどちらの輪かが定まらない)。水平の回転を添えた移動は今の象限の xy(面のハンドルの中心)と arc(円弧の真ん中)も返す(§14.14.11)。
 * axes が null でなければ出していない軸の点を除く。出していなければ空。
 */
export function gizmoProbeHandles(gizmo: TransformGizmo, px: (p: readonly [number, number, number]) => { x: number; y: number } | null): { name: string; x: number; y: number }[] {
  const handles: { name: string; x: number; y: number }[] = [];
  if (gizmo.target === null || !gizmo.root.visible) return handles;
  const root = gizmo.root;
  root.updateMatrixWorld(true);
  const axes = gizmo.axes;
  const shown = (axis: GizmoAxis): boolean => axes === null || axes.has(axis);
  const put = (name: string, local: readonly [number, number, number]): void => {
    const p = root.localToWorld(new Vector3(local[0], local[1], local[2]));
    const s = px([p.x, p.y, p.z]);
    if (s !== null) handles.push({ name, ...s });
  };
  const reach = gizmo.mode === 'scale' ? 0.8 : 0.5;
  put('center', [0, 0, 0]);
  for (const [name, local] of [['x', [reach, 0, 0]], ['y', [0, reach, 0]], ['z', [0, 0, reach]]] as const) if (shown(name)) put(name, local);
  if (gizmo.mode === 'rotate') {
    const r = 0.5 * Math.SQRT1_2;
    for (const [name, axis, local] of [['rx', 'x', [0, r, r]], ['ry', 'y', [r, 0, r]], ['rz', 'z', [r, r, 0]]] as const) if (shown(axis)) put(name, local);
  }
  if (gizmo.mode === 'translate' && gizmo.buildsMoveWithRotate) {
    // 水平の回転を添えた移動: 今の象限の XY 平面のハンドルの中心 xy と、円弧の真ん中(矢印の位置)arc。
    const a = quadrantAngle(gizmo.quadrant);
    const rot = (x: number, y: number): readonly [number, number, number] => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a), 0];
    const m = MOVE_ROTATE_ARC_RADIUS * Math.SQRT1_2;
    if (shown('xy')) put('xy', rot(0.25, 0.25));
    if (shown('rz')) put('arc', rot(m, m));
  }
  return handles;
}

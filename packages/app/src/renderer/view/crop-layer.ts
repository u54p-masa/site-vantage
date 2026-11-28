// クロップの箱の辺と取っ手を three で描く(詳細設計 §10.1・§10.5・§10.7、機能設計 §9.5)。移植元は BE の crop-layer.ts。
// 群を箱の中心に置き、線と面の頂点を中心からの相対(m)で作る(three が modelViewMatrix を倍精度で掛けるので、点と同じく桁を落とさない)。
// 取っ手は transparent: true・depthTest: false で点群の後に、深度で隠さずに描く(three は透明の組を不透明の組の後に描く)。
// 辺は mmview2 のスペースクリアの立体(pc-hide-volume-scene.ts)と同じく同じ線を 2 回描き、点群の手前の分は LessEqualDepth の実線、点群に隠れた分は GreaterDepth の点線にする
// (深度は判定して書かない。比較が排他なので 1 つの画素に出るのはどちらか一方。詳細設計 §10.14.5)。
// 色と大きさは crop-box.ts の定数から読む。辺は黄、角の四角は白に暗い縁、面の丸・軸の線・円弧は箱の軸の色、カーソルを載せた取っ手は黄。
// 頂点の回転の取っ手は 2D フロアマップ(floor-map.ts の drawCropHandles)と同じ見た目: 頂点と結ぶ黄の線、橙の丸に暗い縁(載せると白く太い縁)、白の 3/4 周の矢印と矢じり。
// 垂直変形の取っ手も同じ作法で、紫の丸に白の上下の矢印(↕)。
import { BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, GreaterDepth, Group, LessEqualDepth, LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, RingGeometry, Vector3, type Camera, type Material, type Scene } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { CORNER_SQUARE_PX, CROP_CORNER_BORDER, CROP_EDGE_COLOR, CROP_HIDDEN_DASH_M, CROP_HIDDEN_GAP_M, FACE_DOT_PX, ROTATE_HANDLE_PX, cropCorners, cropHandleColor, sameHandle, type CropBox, type CropHandle, type PlacedCropHandle } from './crop-box.ts';

/** 描く中身。 */
export interface CropLayerState {
  readonly box: CropBox;
  readonly handles: readonly PlacedCropHandle[];
  readonly hover: CropHandle | null;
  /** 辺の色(省けば黄の CROP_EDGE_COLOR。他のペインの箱を線だけで描くときは水色。詳細設計 §58.15)。 */
  readonly edgeColor?: string;
  /** その奥行き(m)での画面の 1 px の長さ(m。取っ手を画面で一定の大きさにする)。 */
  metersPerPx(depth: number): number;
}

/** 辺の 12 本(cropCorners の番号の組。ビットが 1 つだけ違う頂点どうし)。 */
const EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/** 角の四角の暗い縁の幅(px)。 */
const CORNER_BORDER_PX = 1.5;

/** 回転の取っ手の描き方(px。floor-map.ts の drawCropHandles と同じ値): 結ぶ線の太さ、縁の太さ(載せていない / 載せた)、矢印の円弧の半径の比と太さ。 */
export const ROTATE_STALK_PX = 1.5;
export const ROTATE_BORDER_PX = 1;
export const ROTATE_BORDER_HOVER_PX = 2;
export const ROTATE_ARROW_RATIO = 0.5;
export const ROTATE_ARROW_PX = 1.5;
/** 縁(載せた時)と矢印の色。載せていない縁は CROP_CORNER_BORDER。 */
export const ROTATE_MARK_COLOR = '#ffffff';
/** 矢印の円弧の終わりの角(canvas の角で −π/4 から 5π/4 の時計回り。three の局所は y が上なので角の符号を反す)。 */
export const ARROW_A1 = Math.PI * 1.25;

/** canvas の座標(y が下)の点を、カメラへ向けた面の局所(y が上)へ。 */
const up = (x: number, y: number): [number, number, number] => [x, -y, 0];

/** 垂直変形の取っ手の絵(上下の矢印 ↕。px、局所の y が上): 太さ 1.5 px の縦の棒(±3 px)と、上下の矢じり(先が ±6.5 px、幅 6 px)。 */
export function verticalIcon(): BufferGeometry {
  const w = ROTATE_ARROW_PX / 2;
  const g = new BufferGeometry();
  g.setAttribute(
    'position',
    new Float32BufferAttribute([-w, -3, 0, w, -3, 0, w, 3, 0, -w, -3, 0, w, 3, 0, -w, 3, 0, 0, 6.5, 0, -3, 2.5, 0, 3, 2.5, 0, 0, -6.5, 0, 3, -2.5, 0, -3, -2.5, 0], 3),
  );
  return g;
}

/** 矢じりの三角形(canvas の drawCropHandles と同じ 3 点。px)。スペースクリアの取っ手(hide-volume-handles.ts)も使う。 */
export function arrowHead(): BufferGeometry {
  const ar = ROTATE_HANDLE_PX * ROTATE_ARROW_RATIO;
  const ex = ar * Math.cos(ARROW_A1);
  const ey = ar * Math.sin(ARROW_A1);
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([...up(ex + 3, ey), ...up(ex, ey - 3), ...up(ex - 1.5, ey + 2)], 3));
  return g;
}

export class CropLayer {
  readonly group = new Group();
  readonly #camera: Camera;
  readonly #dot = new CircleGeometry(0.5, 24);
  readonly #square = new PlaneGeometry(1, 1);
  /** 回転の取っ手の形(px の大きさで作り、奥行きの 1 px の長さで縮める)。 */
  readonly #rotDisc = new CircleGeometry(ROTATE_HANDLE_PX, 32);
  readonly #rotBorder = new RingGeometry(ROTATE_HANDLE_PX - ROTATE_BORDER_PX / 2, ROTATE_HANDLE_PX + ROTATE_BORDER_PX / 2, 32);
  readonly #rotBorderHover = new RingGeometry(ROTATE_HANDLE_PX - ROTATE_BORDER_HOVER_PX / 2, ROTATE_HANDLE_PX + ROTATE_BORDER_HOVER_PX / 2, 32);
  readonly #rotArrow = new RingGeometry(ROTATE_HANDLE_PX * ROTATE_ARROW_RATIO - ROTATE_ARROW_PX / 2, ROTATE_HANDLE_PX * ROTATE_ARROW_RATIO + ROTATE_ARROW_PX / 2, 24, 1, -ARROW_A1, Math.PI * 1.5);
  readonly #rotHead = arrowHead();
  readonly #vertIcon = verticalIcon();
  readonly #shared: readonly BufferGeometry[] = [this.#dot, this.#square, this.#rotDisc, this.#rotBorder, this.#rotBorderHover, this.#rotArrow, this.#rotHead, this.#vertIcon];

  constructor(scene: Scene, camera: Camera) {
    this.#camera = camera;
    this.group.renderOrder = 20;
    this.group.visible = false;
    scene.add(this.group);
  }

  /** 描き直す(null で消す)。 */
  update(state: CropLayerState | null): void {
    this.#clear();
    this.group.visible = state !== null;
    if (state === null) return;
    const center = state.box.center;
    this.group.position.set(center[0], center[1], center[2]);
    this.group.updateMatrixWorld();
    const rel = (p: Vec3): Vector3 => new Vector3(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
    const corners = cropCorners(state.box);
    const edgePoints: Vector3[] = [];
    for (const [a, b] of EDGES) edgePoints.push(rel(corners[a]!), rel(corners[b]!));
    const edgeColor = new Color(state.edgeColor ?? CROP_EDGE_COLOR);
    // 点群の手前の分の実線と、点群に隠れた分の点線(破線の距離は点線の線にだけ求める)。
    this.#add(new LineSegments(new BufferGeometry().setFromPoints(edgePoints), new LineBasicMaterial({ color: edgeColor, transparent: true, depthTest: true, depthWrite: false, depthFunc: LessEqualDepth })), 20);
    const hidden = new LineSegments(new BufferGeometry().setFromPoints(edgePoints), new LineDashedMaterial({ color: edgeColor, transparent: true, depthTest: true, depthWrite: false, depthFunc: GreaterDepth, dashSize: CROP_HIDDEN_DASH_M, gapSize: CROP_HIDDEN_GAP_M, scale: 1 }));
    hidden.computeLineDistances();
    this.#add(hidden, 20);
    for (const h of state.handles) {
      const hovered = sameHandle(state.hover, h.handle);
      const color = cropHandleColor(h.handle, hovered);
      if (h.point !== undefined) {
        const m = state.metersPerPx(h.point.depth);
        if (h.handle.kind === 'rotate' || h.handle.kind === 'vertical') {
          const icons = h.handle.kind === 'rotate' ? [this.#rotArrow, this.#rotHead] : [this.#vertIcon];
          this.#addHoverHandle(rel(h.point.site), h.point.px, h.base ?? h.point.px, m, color, hovered, icons);
        } else if (h.handle.kind === 'corner') {
          this.#addFacing(this.#square, CROP_CORNER_BORDER, rel(h.point.site), (CORNER_SQUARE_PX + 2 * CORNER_BORDER_PX) * m, 22);
          this.#addFacing(this.#square, color, rel(h.point.site), CORNER_SQUARE_PX * m, 23);
        } else {
          this.#addFacing(this.#dot, color, rel(h.point.site), FACE_DOT_PX * m, 22);
        }
      } else {
        const points: Vector3[] = [];
        for (const s of h.segments ?? []) points.push(rel(s.a), rel(s.b));
        this.#add(new LineSegments(new BufferGeometry().setFromPoints(points), this.#lineMaterial(color)), 21);
      }
    }
  }

  /** 群の下の材質(試験で色と描き方を確かめる)。 */
  materials(): Material[] {
    const out: Material[] = [];
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) out.push(o.material as Material);
    });
    return out;
  }

  #add(o: Mesh | LineSegments, order: number): void {
    o.renderOrder = order;
    o.frustumCulled = false;
    this.group.add(o);
  }

  /**
   * 頂点のホバーの取っ手(2D の drawCropHandles と同じ順: 結ぶ線・丸・縁・中の絵。絵は回転なら矢印と矢じり、垂直変形なら上下の矢印)。形は px で作ってあり、取っ手の奥行きの 1 px の長さ m で縮めてカメラへ向ける。
   * 結ぶ線は取っ手の面の上で、画面の取っ手から頂点への px の差を局所の (x, −y) にして引く(面が視線に垂直なので頂点の px に重なる)。
   */
  #addHoverHandle(at: Vector3, px: readonly [number, number], base: readonly [number, number], m: number, color: string, hovered: boolean, icons: readonly BufferGeometry[]): void {
    const bx = base[0] - px[0];
    const by = base[1] - px[1];
    const len = Math.hypot(bx, by);
    if (len > 0) {
      const nx = (-by / len) * (ROTATE_STALK_PX / 2);
      const ny = (bx / len) * (ROTATE_STALK_PX / 2);
      const stalk = new BufferGeometry();
      stalk.setAttribute('position', new Float32BufferAttribute([...up(nx, ny), ...up(bx + nx, by + ny), ...up(bx - nx, by - ny), ...up(nx, ny), ...up(bx - nx, by - ny), ...up(-nx, -ny)], 3));
      this.#addFacing(stalk, CROP_EDGE_COLOR, at, m, 24);
    }
    this.#addFacing(this.#rotDisc, color, at, m, 25);
    this.#addFacing(hovered ? this.#rotBorderHover : this.#rotBorder, hovered ? ROTATE_MARK_COLOR : CROP_CORNER_BORDER, at, m, 26);
    for (const icon of icons) this.#addFacing(icon, ROTATE_MARK_COLOR, at, m, 27);
  }

  /** カメラへ向けた面(丸か四角)。 */
  #addFacing(geometry: BufferGeometry, color: string, at: Vector3, size: number, order: number): void {
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false, side: DoubleSide }));
    mesh.position.copy(at);
    mesh.quaternion.copy(this.#camera.quaternion);
    mesh.scale.setScalar(size);
    this.#add(mesh, order);
  }

  #lineMaterial(color: string): LineBasicMaterial {
    return new LineBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false });
  }

  #clear(): void {
    for (const o of [...this.group.children]) {
      o.removeFromParent();
      if (o instanceof Mesh || o instanceof LineSegments) {
        if (!this.#shared.includes(o.geometry)) o.geometry.dispose();
        (o.material as Material).dispose();
      }
    }
  }

  dispose(): void {
    this.#clear();
    for (const g of this.#shared) g.dispose();
    this.group.removeFromParent();
  }
}

// クロップの箱の辺と取っ手を three で描く(詳細設計 §10.1・§10.5・§10.7、機能設計 §9.5)。移植元は BE の crop-layer.ts。
// 群を箱の中心に置き、線と面の頂点を中心からの相対(m)で作る(three が modelViewMatrix を倍精度で掛けるので、点と同じく桁を落とさない)。
// 辺と取っ手は transparent: true・depthTest: false で点群の後に、深度で隠さずに描く(three は透明の組を不透明の組の後に描く)。
// 色と大きさは crop-box.ts の定数から読む。辺は黄、角の四角は白に暗い縁、面の丸・軸の線・円弧は箱の軸の色、カーソルを載せた取っ手は黄。
import { BufferGeometry, CircleGeometry, Color, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, Vector3, type Camera, type Material, type Scene } from 'three';
import type { Vec3 } from '../../shared/node-box.ts';
import { CORNER_SQUARE_PX, CROP_CORNER_BORDER, CROP_EDGE_COLOR, FACE_DOT_PX, cropCorners, cropHandleColor, sameHandle, type CropBox, type CropHandle, type PlacedCropHandle } from './crop-box.ts';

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

export class CropLayer {
  readonly group = new Group();
  readonly #camera: Camera;
  readonly #dot = new CircleGeometry(0.5, 24);
  readonly #square = new PlaneGeometry(1, 1);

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
    this.#add(new LineSegments(new BufferGeometry().setFromPoints(edgePoints), this.#lineMaterial(state.edgeColor ?? CROP_EDGE_COLOR)), 20);
    for (const h of state.handles) {
      const color = cropHandleColor(h.handle, sameHandle(state.hover, h.handle));
      if (h.point !== undefined) {
        const m = state.metersPerPx(h.point.depth);
        if (h.handle.kind === 'corner') {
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

  /** カメラへ向けた面(丸か四角)。 */
  #addFacing(geometry: BufferGeometry, color: string, at: Vector3, size: number, order: number): void {
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false }));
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
        if (o.geometry !== this.#dot && o.geometry !== this.#square) o.geometry.dispose();
        (o.material as Material).dispose();
      }
    }
  }

  dispose(): void {
    this.#clear();
    this.#dot.dispose();
    this.#square.dispose();
    this.group.removeFromParent();
  }
}

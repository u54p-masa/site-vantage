// クロップの箱の辺とハンドルを three で描く(詳細設計 §4.34、機能設計 §2.10.8)。辺は細い線、ハンドル(面の丸・軸の線・回転の円弧)は
// transparent: true・depthTest: false で点群より手前に描く(three は透明の組を不透明の組の後に描くので、点の上に必ず出る)。
// 色は crop-box.ts に置く。辺は CROP_COLOR(黄)、ハンドルは cropHandleColor(箱の軸ごとに X 赤・Y 緑・Z 青、カーソルを載せたものは黄)。
// パノラマ表示の間は群ごと隠す。
import { BufferGeometry, CircleGeometry, Color, Group, Line, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Vector3, type Material, type Quaternion, type Scene } from 'three';
import type { Vec3 } from '../../shared/pano-geometry.ts';
import { CROP_COLOR, FACE_DOT_PX, cropCorners, cropHandleColor, type CropBox, type CropHandle, type PlacedCropHandle } from './crop-box.ts';

/** 描く中身。 */
export interface CropLayerState {
  readonly box: CropBox;
  readonly handles: readonly PlacedCropHandle[];
  readonly hover: CropHandle | null;
  /** その点での画面の 1 px の長さ(m。面の丸を画面で一定の大きさにする)。 */
  metersPerPx(p: Vec3): number;
  /** 面の丸をカメラへ向ける向き(カメラの四元数)。 */
  readonly facing: Quaternion;
}

/** 辺の 12 本(cropCorners の番号の組。ビットが 1 つだけ違う頂点どうし)。 */
const EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

const sameHandle = (a: CropHandle | null, b: CropHandle): boolean =>
  a !== null && a.kind === b.kind && a.axis === b.axis && (a.kind !== 'face' || b.kind !== 'face' || a.sign === b.sign);

export class CropLayer {
  readonly group = new Group();
  readonly #dot = new CircleGeometry(0.5, 24);

  constructor(scene: Scene) {
    this.group.renderOrder = 20;
    scene.add(this.group);
  }

  /** 描き直す(null で消す)。 */
  update(state: CropLayerState | null): void {
    this.#clear();
    if (state === null) return;
    const corners = cropCorners(state.box);
    const edgePoints: Vector3[] = [];
    for (const [a, b] of EDGES) edgePoints.push(new Vector3(...corners[a]!), new Vector3(...corners[b]!));
    const edges = new LineSegments(new BufferGeometry().setFromPoints(edgePoints), this.#lineMaterial(CROP_COLOR));
    edges.renderOrder = 20;
    this.group.add(edges);
    for (const h of state.handles) {
      const color = cropHandleColor(h.handle, sameHandle(state.hover, h.handle));
      if (h.handle.kind === 'face') {
        const p = h.points[0]!;
        const mesh = new Mesh(this.#dot, new MeshBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false }));
        mesh.position.set(...p);
        mesh.quaternion.copy(state.facing);
        mesh.scale.setScalar(FACE_DOT_PX * state.metersPerPx(p));
        mesh.renderOrder = 22;
        this.group.add(mesh);
      } else {
        const line = new Line(new BufferGeometry().setFromPoints(h.points.map((p) => new Vector3(...p))), this.#lineMaterial(color));
        line.renderOrder = 21;
        this.group.add(line);
      }
    }
  }

  setVisible(visible: boolean): void {
    this.group.visible = visible;
  }

  /** 群の下の材質(試験で色と描き方を確かめる)。 */
  materials(): Material[] {
    const out: Material[] = [];
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof Line) out.push(o.material as Material);
    });
    return out;
  }

  #lineMaterial(color: string): LineBasicMaterial {
    return new LineBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false });
  }

  #clear(): void {
    for (const o of [...this.group.children]) {
      o.removeFromParent();
      if (o instanceof Mesh || o instanceof Line) {
        if (o.geometry !== this.#dot) o.geometry.dispose();
        (o.material as Material).dispose();
      }
    }
  }

  dispose(): void {
    this.#clear();
    this.#dot.dispose();
    this.group.removeFromParent();
  }
}

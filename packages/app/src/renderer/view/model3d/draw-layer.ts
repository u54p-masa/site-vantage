// 描いている立体と取っ手を three で描く層(詳細設計 §69.6、機能設計 §69.6)。描き方はクロップの箱の層(crop-layer.ts)と同じ作法で、
// 立体の線は点群の手前を LessEqualDepth の実線、点群の裏を GreaterDepth の点線で 2 回描く。面は LessEqualDepth で塗り、点群の裏の面は塗らない。
// 下書きの線と取っ手は depthTest: false で手前に描く。色は詳細設計 §69.6 の値(bundle-editor のアプリ(手順 5 で消した)のボリュームの表から移した)。
import { BufferGeometry, CircleGeometry, Color, DoubleSide, Float32BufferAttribute, GreaterDepth, Group, LessEqualDepth, LineBasicMaterial, LineDashedMaterial, LineSegments, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, type Camera, type Material, type Scene } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { frameQuaternion, toWorld, type DrawFrame, type Point2 } from './draw-geometry.ts';
import { edgePositions, extrudeGeometry } from './draw-model.ts';
import type { DrawFigure, DrawHandle } from './draw-session.ts';

/** 色(bundle-editor の強調色・赤・高さの取っ手の水色)と描き方の値。 */
export const DRAW_ACCENT = '#ff9a2e';
export const DRAW_INVALID = '#ff4040';
export const DRAW_HEIGHT_HANDLE = '#29b6f6';
export const DRAW_HOVER = '#ffffff';
export const DRAW_FACE_OPACITY_EDITING = 0.3;
/** 取っ手の大きさ(px): 四角の幅、閉じられる最初の頂点の幅、高さの丸の幅。 */
export const DRAW_HANDLE_PX = { square: 10, closable: 14, height: 14 } as const;
/** 点線の線と隙間(m)。 */
const DASH_M = 0.06;
const GAP_M = 0.04;

/** 描く中身。 */
export interface DrawLayerView {
  readonly frame: DrawFrame;
  readonly closed: boolean;
  readonly points: readonly Point2[];
  readonly height: number;
  readonly figure: DrawFigure;
  readonly handles: readonly DrawHandle[];
  /** カーソルを載せた・ドラッグしている取っ手。 */
  readonly hover: DrawHandle | null;
  /** 置いている途中の頂点(面の座標)。 */
  readonly placed: readonly Point2[];
  readonly selected: number | null;
  /** その奥行き(m)での画面の 1 px の長さ(m)。 */
  metersPerPx(depth: number): number;
  /** 置いている途中の頂点の奥行き(m。画面へ写せなければ null)。 */
  depthOf(p: Vec3): number | null;
}

const sameHandle = (a: DrawHandle | null, b: DrawHandle): boolean => a !== null && a.kind === b.kind && a.index === b.index;

export class DrawLayer {
  readonly group = new Group();
  /** 面の原点・向きに置く立体の群。 */
  readonly #solid = new Group();
  /** 面の原点に置き回さない群(下書き・取っ手。カメラへ向けるため)。 */
  readonly #overlay = new Group();
  readonly #camera: () => Camera;
  readonly #square = new PlaneGeometry(1, 1);
  readonly #dot = new CircleGeometry(0.5, 24);

  constructor(scene: Scene, camera: () => Camera) {
    this.#camera = camera;
    this.group.name = 'sv-model3d-draw';
    this.group.renderOrder = 20;
    this.group.visible = false;
    this.group.add(this.#solid, this.#overlay);
    scene.add(this.group);
  }

  /** 描き直す(null で消す)。 */
  update(view: DrawLayerView | null): void {
    this.#clear();
    this.group.visible = view !== null;
    if (view === null) return;
    const f = view.frame;
    const [qx, qy, qz, qw] = frameQuaternion(f);
    this.#solid.position.set(f.origin[0], f.origin[1], f.origin[2]);
    this.#solid.quaternion.copy(new Quaternion(qx, qy, qz, qw));
    this.#overlay.position.set(f.origin[0], f.origin[1], f.origin[2]);
    this.group.updateMatrixWorld(true);
    const rel = (p: Vec3): [number, number, number] => [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
    if (view.closed && view.points.length >= 3) this.#addSolid(view.points, view.height);
    this.#addFigure(view, rel);
    for (const h of view.handles) this.#addHandle(h, view, rel);
  }

  /** 群の下の材質(試験で描き方を確かめる)。 */
  materials(): Material[] {
    const out: Material[] = [];
    this.group.traverse((o) => {
      if (o instanceof Mesh || o instanceof LineSegments) out.push(o.material as Material);
    });
    return out;
  }

  #addSolid(points: readonly Point2[], height: number): void {
    const color = new Color(DRAW_ACCENT);
    this.#add(this.#solid, new Mesh(extrudeGeometry(points, height), new MeshBasicMaterial({ color, transparent: true, opacity: DRAW_FACE_OPACITY_EDITING, side: DoubleSide, depthWrite: false, depthFunc: LessEqualDepth })), 20);
    const positions = edgePositions(points, height);
    const solid = new BufferGeometry();
    solid.setAttribute('position', new Float32BufferAttribute(positions, 3));
    this.#add(this.#solid, new LineSegments(solid, new LineBasicMaterial({ color, transparent: true, depthTest: true, depthWrite: false, depthFunc: LessEqualDepth })), 21);
    const hidden = new BufferGeometry();
    hidden.setAttribute('position', new Float32BufferAttribute(positions, 3));
    const dashed = new LineSegments(hidden, new LineDashedMaterial({ color, transparent: true, depthTest: true, depthWrite: false, depthFunc: GreaterDepth, dashSize: DASH_M, gapSize: GAP_M }));
    dashed.computeLineDistances();
    this.#add(this.#solid, dashed, 21);
  }

  #addFigure(view: DrawLayerView, rel: (p: Vec3) => [number, number, number]): void {
    const f = view.frame;
    const seg = (list: readonly (readonly [Point2, Point2])[]): number[] => list.flatMap(([a, b]) => [...rel(toWorld(f, a)), ...rel(toWorld(f, b))]);
    const fig = view.figure;
    if (fig.solid.length > 0) {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(seg(fig.solid), 3));
      this.#add(this.#overlay, new LineSegments(g, new LineBasicMaterial({ color: new Color(DRAW_ACCENT), transparent: true, depthTest: false, depthWrite: false })), 24);
    }
    if (fig.dashed.length > 0) {
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(seg(fig.dashed), 3));
      const line = new LineSegments(g, new LineDashedMaterial({ color: new Color(fig.invalid ? DRAW_INVALID : DRAW_ACCENT), transparent: true, depthTest: false, depthWrite: false, dashSize: DASH_M, gapSize: GAP_M }));
      line.computeLineDistances();
      this.#add(this.#overlay, line, 24);
    }
    // 置いている途中の頂点(閉じられるときの最初の頂点は大きく)。
    for (const p of view.placed) {
      const at = toWorld(f, p);
      const depth = view.depthOf(at);
      if (depth === null) continue;
      const closable = fig.closable !== null && fig.closable[0] === p[0] && fig.closable[1] === p[1];
      const px = closable ? DRAW_HANDLE_PX.closable : DRAW_HANDLE_PX.square;
      if (closable) this.#addFacing(this.#square, DRAW_HOVER, rel(at), (px + 3) * view.metersPerPx(depth), 25);
      this.#addFacing(this.#square, DRAW_ACCENT, rel(at), px * view.metersPerPx(depth), 26);
    }
  }

  #addHandle(h: DrawHandle, view: DrawLayerView, rel: (p: Vec3) => [number, number, number]): void {
    const m = view.metersPerPx(h.depth);
    const hovered = sameHandle(view.hover, h) || ((h.kind === 'vertex' || h.kind === 'corner') && view.selected === h.index);
    if (h.kind === 'height') {
      this.#addFacing(this.#dot, '#203040', rel(h.at), (DRAW_HANDLE_PX.height + 3) * m, 27);
      this.#addFacing(this.#dot, hovered ? DRAW_HOVER : DRAW_HEIGHT_HANDLE, rel(h.at), DRAW_HANDLE_PX.height * m, 28);
      return;
    }
    const mesh = this.#addFacing(this.#square, hovered ? DRAW_HOVER : DRAW_ACCENT, rel(h.at), DRAW_HANDLE_PX.square * m, h.kind === 'mid' ? 26 : 27);
    if (h.kind === 'mid') (mesh.material as MeshBasicMaterial).opacity = 0.5;
  }

  #add(parent: Group, o: Mesh | LineSegments, order: number): void {
    o.renderOrder = order;
    o.frustumCulled = false;
    parent.add(o);
  }

  /** カメラへ向けた面(四角か丸)。 */
  #addFacing(geometry: BufferGeometry, color: string, at: readonly [number, number, number], size: number, order: number): Mesh {
    const mesh = new Mesh(geometry, new MeshBasicMaterial({ color: new Color(color), transparent: true, depthTest: false, depthWrite: false, side: DoubleSide }));
    mesh.position.set(at[0], at[1], at[2]);
    mesh.quaternion.copy(this.#camera().quaternion);
    mesh.scale.setScalar(size);
    this.#add(this.#overlay, mesh, order);
    return mesh;
  }

  #clear(): void {
    for (const parent of [this.#solid, this.#overlay]) {
      for (const o of [...parent.children]) {
        o.removeFromParent();
        if (o instanceof Mesh || o instanceof LineSegments) {
          if (o.geometry !== this.#square && o.geometry !== this.#dot) o.geometry.dispose();
          (o.material as Material).dispose();
        }
      }
    }
  }

  dispose(): void {
    this.#clear();
    this.#square.dispose();
    this.#dot.dispose();
    this.group.removeFromParent();
  }
}

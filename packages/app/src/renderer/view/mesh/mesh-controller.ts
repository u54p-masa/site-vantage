// メッシュの層・拾う口・面の選択の配線(詳細設計 §17.5.4・§17.5.5)。Angular を知らない。MeshService の MeshViewPort を満たす(vitest の数えない対象)。
// 拾うはカーソルの光線と描いている面(削った面を除く)の最も手前の当たりで、表示の面の番号を元の面の番号へ写す。
// クリックの選択は mesh-select.ts の selectConnected、矩形の選択は mesh-render.ts の面の番号の画像で見えている面を集める。
import { Matrix4, Ray, Vector3, type Camera, type Object3D, type Scene, type WebGLRenderer } from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import { buildAdjacency, selectConnected, type FaceAdjacency } from '../../mesh/mesh-select.ts';
import type { MeshDrawState, MeshViewPort } from '../../services/mesh.service.ts';
import type { PickQuery } from '../pick.ts';
import { MeshLayer } from './mesh-layer.ts';
import { facesInScreenRect, renderMeshFaces } from './mesh-render.ts';

export interface MeshControllerDeps {
  readonly scene: Scene;
  readonly renderer: WebGLRenderer;
  requestRender(): void;
  /** 点群の根(「メッシュ」の表示で点群を描かない)。 */
  readonly cloudRoot: Object3D;
  pickQuery(x: number, y: number): PickQuery | null;
  camera(): Camera;
  size(): { readonly width: number; readonly height: number };
}

export interface MeshFaceHit {
  readonly face: number;
  /** サイト座標。 */
  readonly point: Vec3;
  readonly depth: number;
}

export class MeshController implements MeshViewPort {
  readonly layer: MeshLayer;
  readonly #deps: MeshControllerDeps;
  #adjacency: FaceAdjacency | null = null;
  #state: MeshDrawState | null = null;

  constructor(deps: MeshControllerDeps) {
    this.#deps = deps;
    this.layer = new MeshLayer(deps.scene, () => deps.requestRender());
  }

  async show(view: MeshDrawState & { readonly glb: Uint8Array }): Promise<void> {
    this.#adjacency = null;
    this.#state = view;
    await this.layer.load(view.glb, view);
    this.#applyCloud(view);
  }

  update(view: MeshDrawState): void {
    this.#state = view;
    this.layer.update(view);
    this.#applyCloud(view);
  }

  #applyCloud(view: MeshDrawState): void {
    this.#deps.cloudRoot.visible = view.display !== 'mesh';
    this.#deps.requestRender();
  }

  clear(): void {
    this.#adjacency = null;
    this.#state = null;
    this.layer.clear();
    this.#deps.cloudRoot.visible = true;
    this.#deps.requestRender();
  }

  renderFaces(position: Vec3): Promise<{ readonly faces: readonly Uint8Array[]; readonly ids: readonly Uint32Array[] }> {
    return renderMeshFaces(this.#deps.renderer, this.layer, position);
  }

  /** カーソルの位置の面(表示していなければ null)。 */
  pickFace(x: number, y: number): MeshFaceHit | null {
    const body = this.layer.body();
    const src = this.layer.source();
    const q = this.#deps.pickQuery(x, y);
    if (body === null || src === null || q === null || !this.layer.root.visible) return null;
    this.layer.root.updateMatrixWorld(true);
    const inverse = new Matrix4().copy(body.matrixWorld).invert();
    const ray = new Ray(new Vector3(...q.ray.origin), new Vector3(...q.ray.direction).normalize()).applyMatrix4(inverse);
    const index = this.layer.visibleIndex();
    const p = src.positions;
    const a = new Vector3();
    const b = new Vector3();
    const c = new Vector3();
    const hit = new Vector3();
    let best: { face: number; local: Vector3; t: number } | null = null;
    for (let i = 0; i + 2 < index.length; i += 3) {
      a.fromArray(p, index[i]! * 3);
      b.fromArray(p, index[i + 1]! * 3);
      c.fromArray(p, index[i + 2]! * 3);
      if (ray.intersectTriangle(a, b, c, false, hit) === null) continue;
      const t = hit.distanceTo(ray.origin);
      if (best === null || t < best.t) best = { face: i / 3, local: hit.clone(), t };
    }
    if (best === null) return null;
    const face = this.layer.originalFace(best.face);
    if (face === null) return null;
    const world = best.local.clone().applyMatrix4(body.matrixWorld);
    return { face, point: [world.x, world.y, world.z], depth: world.distanceTo(new Vector3(...q.ray.origin)) };
  }

  /** クリックの選択: 当たった面からつながった面(法線の差 20° 以内・2 m 以内)。 */
  connectedFaces(x: number, y: number, deleted: Uint8Array): number[] {
    const hit = this.pickFace(x, y);
    const src = this.layer.source();
    const body = this.layer.body();
    if (hit === null || src === null || body === null) return [];
    this.#adjacency ??= buildAdjacency(src.faces);
    const local = new Vector3(...hit.point).applyMatrix4(new Matrix4().copy(body.matrixWorld).invert());
    return selectConnected({ vertices: src.positions, faces: src.faces, adjacency: this.#adjacency, deleted, start: hit.face, hit: [local.x, local.y, local.z] });
  }

  /** 矩形の選択(描く面の CSS px)。見えている面だけ。 */
  facesInRect(rect: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }): number[] {
    if (this.layer.body() === null) return [];
    return facesInScreenRect(this.#deps.renderer, this.layer, this.#deps.camera(), this.#deps.size(), rect);
  }

  /** 今の描画の状態(見比べの描画に使う)。 */
  state(): MeshDrawState | null {
    return this.#state;
  }

  dispose(): void {
    this.layer.dispose();
    this.#deps.cloudRoot.visible = true;
  }
}

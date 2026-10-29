// ロケーションマーカー(詳細設計 §4.23・機能設計 §2.11)。床に沿う円盤の InstancedMesh と当たり判定。
import { CircleGeometry, Color, InstancedMesh, Matrix4, MeshBasicMaterial, Raycaster, Vector2, type Camera, type Scene } from 'three';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { MARKER_RADIUS_M } from './constants.ts';

const BASE = new Color(0xffffff);
const HOVER = new Color(0x7fd0ff);

export class MarkerLayer {
  readonly #scene: Scene;
  #mesh: InstancedMesh | null = null;
  #keys: string[] = [];
  #hover = -1;
  readonly #geometry = new CircleGeometry(MARKER_RADIUS_M, 32);
  readonly #material = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false });

  constructor(scene: Scene) {
    this.#scene = scene;
  }

  /** 地点の円盤を出す。depthTest は点群表示で真(点と深度を比べる)。 */
  show(panoramas: readonly SummaryPanorama[], depthTest: boolean): void {
    this.clear();
    if (panoramas.length === 0) return;
    this.#material.depthTest = depthTest;
    const mesh = new InstancedMesh(this.#geometry, this.#material, panoramas.length);
    const m = new Matrix4();
    panoramas.forEach((p, i) => {
      m.makeTranslation(p.footprint[0], p.footprint[1], p.footprint[2] + 0.01);
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, BASE);
    });
    mesh.renderOrder = depthTest ? 0 : 5;
    mesh.frustumCulled = false;
    this.#mesh = mesh;
    this.#keys = panoramas.map((p) => p.key);
    this.#scene.add(mesh);
  }

  get keys(): readonly string[] {
    return this.#keys;
  }

  clear(): void {
    this.#mesh?.removeFromParent();
    this.#mesh?.dispose();
    this.#mesh = null;
    this.#keys = [];
    this.#hover = -1;
  }

  /** 画面の位置(正規化 −1〜1)の下の地点。 */
  pick(camera: Camera, ndcX: number, ndcY: number): string | null {
    if (this.#mesh === null) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(ndcX, ndcY), camera);
    const hits = ray.intersectObject(this.#mesh);
    const id = hits[0]?.instanceId;
    return id === undefined ? null : (this.#keys[id] ?? null);
  }

  /** カーソルを載せた地点を濃くする。変わったら真。 */
  setHover(key: string | null): boolean {
    const index = key === null ? -1 : this.#keys.indexOf(key);
    if (index === this.#hover || this.#mesh === null) return false;
    if (this.#hover >= 0) this.#mesh.setColorAt(this.#hover, BASE);
    if (index >= 0) this.#mesh.setColorAt(index, HOVER);
    if (this.#mesh.instanceColor !== null) this.#mesh.instanceColor.needsUpdate = true;
    this.#hover = index;
    return true;
  }
}

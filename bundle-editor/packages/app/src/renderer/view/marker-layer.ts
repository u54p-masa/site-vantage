// ロケーションマーカー(詳細設計 §4.23・§4.68・§5.33・機能設計 §2.11・§2.11.1・§2.11.4)。床に沿う円盤の InstancedMesh と当たり判定。
// 塗りはデータセットの色をインスタンスの色にした不透明度 0.6 の InstancedMesh、縁は暗い灰色の細い輪の InstancedMesh。
// カーソルを載せた地点は、その地点に不透明の同じ色の円盤と白の太い輪を 1.2 倍の大きさで別に重ねる
// (1 つの材質の InstancedMesh ではインスタンスごとに不透明度を変えられないため)。当たりは塗りの円盤で取る。
import { CircleGeometry, Color, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, OrthographicCamera, Raycaster, RingGeometry, Vector2, type Camera, type Scene } from 'three';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { colorOfDataset } from '../services/dataset-style.ts';
import { MARKER_RADIUS_M } from './constants.ts';

/** 縁の輪の色(暗い灰色)。 */
const EDGE_COLOR = 0x2a2b2e;
/** カーソルを載せた地点の大きさの倍率。 */
const HOVER_SCALE = 1.2;
/** 床からの高さ(塗り・縁・強調の順に少しずつ上げる)。 */
const LIFT_FILL = 0.01;
const LIFT_EDGE = 0.011;
const LIFT_HOVER = 0.012;
const LIFT_HOVER_RING = 0.013;

export class MarkerLayer {
  readonly #scene: Scene;
  #mesh: InstancedMesh | null = null;
  #edge: InstancedMesh | null = null;
  #points: readonly SummaryPanorama[] = [];
  #keys: string[] = [];
  #hover = -1;
  #colors: ReadonlyMap<number, string> = new Map();
  /** 地点の footprint から上へ浮かせる高さ(m)。 */
  #liftM = 0;
  readonly #geometry = new CircleGeometry(MARKER_RADIUS_M, 32);
  readonly #edgeGeometry = new RingGeometry(MARKER_RADIUS_M * 0.9, MARKER_RADIUS_M, 32);
  readonly #hoverRingGeometry = new RingGeometry(MARKER_RADIUS_M * 0.75, MARKER_RADIUS_M, 32);
  readonly #material = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6, depthWrite: false });
  readonly #edgeMaterial = new MeshBasicMaterial({ color: EDGE_COLOR, depthWrite: false });
  readonly #hoverMaterial = new MeshBasicMaterial({ color: 0xffffff, depthWrite: false });
  readonly #hoverRingMaterial = new MeshBasicMaterial({ color: 0xffffff, depthWrite: false });
  /** カーソルを載せた地点の強調(不透明の円盤と白の太い輪)。 */
  readonly #hoverDisk = new Mesh(this.#geometry, this.#hoverMaterial);
  readonly #hoverRing = new Mesh(this.#hoverRingGeometry, this.#hoverRingMaterial);

  constructor(scene: Scene) {
    this.#scene = scene;
    for (const m of [this.#hoverDisk, this.#hoverRing]) {
      m.scale.setScalar(HOVER_SCALE);
      m.frustumCulled = false;
      m.visible = false;
    }
  }

  /**
   * 地点の円盤を出す(色はデータセットの色の表。表に無い位置は既定の色)。depthTest が真なら点と深度を比べ(点群表示の遮蔽有り)、
   * 偽なら点群より後に深度を見ずに描く(パノラマ表示・点群表示の遮蔽無し。§4.68)。liftM は円盤・縁・強調をまとめて浮かせる高さ(当たりも同じ高さになる)。
   */
  show(panoramas: readonly SummaryPanorama[], depthTest: boolean, colors: ReadonlyMap<number, string> = this.#colors, liftM = 0): void {
    this.clear();
    this.#colors = colors;
    this.#liftM = liftM;
    if (panoramas.length === 0) return;
    for (const m of [this.#material, this.#edgeMaterial, this.#hoverMaterial, this.#hoverRingMaterial]) m.depthTest = depthTest;
    const mesh = new InstancedMesh(this.#geometry, this.#material, panoramas.length);
    const edge = new InstancedMesh(this.#edgeGeometry, this.#edgeMaterial, panoramas.length);
    const m = new Matrix4();
    panoramas.forEach((p, i) => {
      m.makeTranslation(p.footprint[0], p.footprint[1], p.footprint[2] + liftM + LIFT_FILL);
      mesh.setMatrixAt(i, m);
      m.makeTranslation(p.footprint[0], p.footprint[1], p.footprint[2] + liftM + LIFT_EDGE);
      edge.setMatrixAt(i, m);
    });
    const order = depthTest ? 0 : 5;
    mesh.renderOrder = order;
    edge.renderOrder = order;
    this.#hoverDisk.renderOrder = order + 1;
    this.#hoverRing.renderOrder = order + 1;
    mesh.frustumCulled = false;
    edge.frustumCulled = false;
    this.#mesh = mesh;
    this.#edge = edge;
    this.#points = panoramas;
    this.#keys = panoramas.map((p) => p.key);
    this.#paint();
    this.#scene.add(mesh, edge, this.#hoverDisk, this.#hoverRing);
  }

  get keys(): readonly string[] {
    return this.#keys;
  }

  /** 色の表を替える(円盤を作り直さずに、インスタンスの色とカーソルの強調の色だけを書き換える)。 */
  setColors(colors: ReadonlyMap<number, string>): void {
    this.#colors = colors;
    this.#paint();
  }

  clear(): void {
    for (const m of [this.#mesh, this.#edge]) {
      m?.removeFromParent();
      m?.dispose();
    }
    this.#hoverDisk.removeFromParent();
    this.#hoverRing.removeFromParent();
    this.#hoverDisk.visible = false;
    this.#hoverRing.visible = false;
    this.#mesh = null;
    this.#edge = null;
    this.#points = [];
    this.#keys = [];
    this.#hover = -1;
  }

  /** 画面の位置(正規化 −1〜1)の下の地点。 */
  pick(camera: Camera, ndcX: number, ndcY: number): string | null {
    if (this.#mesh === null) return null;
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(ndcX, ndcY), camera);
    // オルソの光線の起点はカメラの面にあり、その後ろの地点に当たらない。描かれる範囲の始まり(近い面)へ戻す(詳細設計 §4.63)。
    if (camera instanceof OrthographicCamera) ray.ray.origin.addScaledVector(ray.ray.direction, camera.near);
    // Raycaster は遠平面を見ないので、描かれていない遠平面の外の当たりを捨てる(詳細設計 §4.63)。
    const id = ray.intersectObject(this.#mesh).find((hit) => hit.point.clone().project(camera).z <= 1)?.instanceId;
    return id === undefined ? null : (this.#keys[id] ?? null);
  }

  /** カーソルを載せた地点を強調する。変わったら真。 */
  setHover(key: string | null): boolean {
    const index = key === null ? -1 : this.#keys.indexOf(key);
    if (index === this.#hover || this.#mesh === null) return false;
    this.#hover = index;
    this.#placeHover();
    return true;
  }

  /** インスタンスの色と強調の色を今の色の表で塗る。 */
  #paint(): void {
    const mesh = this.#mesh;
    if (mesh === null) return;
    const c = new Color();
    this.#points.forEach((p, i) => mesh.setColorAt(i, c.set(colorOfDataset(this.#colors, p.dataset))));
    if (mesh.instanceColor !== null) mesh.instanceColor.needsUpdate = true;
    this.#placeHover();
  }

  /** 強調を今のカーソルの地点へ置く(無ければ隠す)。 */
  #placeHover(): void {
    const p = this.#hover >= 0 ? this.#points[this.#hover] : undefined;
    this.#hoverDisk.visible = p !== undefined;
    this.#hoverRing.visible = p !== undefined;
    if (p === undefined) return;
    this.#hoverMaterial.color.set(colorOfDataset(this.#colors, p.dataset));
    this.#hoverDisk.position.set(p.footprint[0], p.footprint[1], p.footprint[2] + this.#liftM + LIFT_HOVER);
    this.#hoverRing.position.set(p.footprint[0], p.footprint[1], p.footprint[2] + this.#liftM + LIFT_HOVER_RING);
  }
}

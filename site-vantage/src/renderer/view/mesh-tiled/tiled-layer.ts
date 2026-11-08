// タイル化したモデルの層(詳細設計 §19.5.3・§19.5.4、機能設計 §18.6.1)。three のオブジェクトだけを持つ(vitest の数えない対象)。
// Group を範囲の底面の中心 c(サイト座標)に置いて yaw で回し、タイルごとに 1 つの段の Mesh を子に持つ。GLB は Y が上なので、中の Group を
// X 軸の周りに +90° 回して R(Z が上)へ戻す。GLB の原点は全タイルで R の原点なので、タイルの Mesh には位置を持たせない。
// 段の選びは tile-lod.ts の selectLevels を動いている間 200 ms ごとに、取り寄せと入れ替えは tile-loader.ts の TileLoader に任せ、描画の前に毎フレーム frame() を呼ぶ。
// 枠は全タイルの芯の底面の輪郭を 1 つの LineSegments にし、色を頂点の属性で持つ。拾う口は段 0 の Mesh だけを辿る。
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Frustum,
  Group,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  Raycaster,
  Vector3,
  type Camera,
  type Scene,
} from 'three';
import type { Vec3 } from '../../../shared/node-box.ts';
import type { MeshTiledLayerProbe } from '../../../shared/test-probe.ts';
import { siteToTile } from '../../../shared/tile-grid.ts';
import type { TiledDrawState, TiledViewPort } from '../../services/mesh-tiled.service.ts';
import { applyLitOutputEncoding, disposeThreeResources, ensureSceneLights } from '../model3d/model3d-layer.ts';
import { MESH_RENDER_ORDER } from '../mesh/mesh-layer.ts';
import type { TileArrays } from './tile-glb-parse.ts';
import { TileLoader, type TileGlbFetch, type TileGlbParse, type TileLoaderSink } from './tile-loader.ts';
import { LOD_FACE_BUDGET, LOD_GPU_BUDGET_BYTES, selectLevels, type LodTile, type TileLevel } from './tile-lod.ts';

export const TILED_LAYER_NAME = 'sv-mesh-tiled';
/** 動いている間の選び直しの間隔(§19.9)。 */
export const TILED_RESELECT_MS = 200;

/** 枠の色(状態・選択・実行中)。 */
const OUTLINE_COLORS = { wait: [0.55, 0.56, 0.6], done: [0.45, 0.47, 0.5], failed: [0.85, 0.2, 0.15], skipped: [0.75, 0.75, 0.78], running: [0.1, 0.45, 0.91], selected: [0.2, 0.8, 1] } as const;

export interface TiledLayerDeps {
  readonly scene: Scene;
  requestRender(): void;
  camera(): Camera;
  readonly fetch: TileGlbFetch;
  /** worker の解析(作るたびに新しい worker)。 */
  createParser(): { readonly parse: TileGlbParse; dispose(): void };
  /** 点群の表示の読み込みが待っているか。 */
  cloudLoading(): boolean;
  now(): number;
}

export class TiledLayer implements TiledViewPort {
  readonly root = new Group();
  readonly inner = new Group();
  readonly #deps: TiledLayerDeps;
  readonly #meshes = new Map<string, { mesh: Mesh; level: TileLevel; faces: number }>();
  #outline: LineSegments | null = null;
  #loader: TileLoader | null = null;
  #parser: { readonly parse: TileGlbParse; dispose(): void } | null = null;
  #state: TiledDrawState | null = null;
  #workId: string | null = null;
  #lastSelect = -Infinity;
  #lastCamera = new Vector3(Number.NaN, 0, 0);
  #pinned: string | null = null;

  constructor(deps: TiledLayerDeps) {
    this.#deps = deps;
    this.root.name = TILED_LAYER_NAME;
    this.inner.rotation.x = Math.PI / 2;
    this.root.add(this.inner);
    deps.scene.add(this.root);
    ensureSceneLights(deps.scene);
  }

  // ---- TiledViewPort ----

  show(state: TiledDrawState): void {
    if (state.work.workId !== this.#workId || this.#loader === null) this.#rebuild(state);
    this.update(state);
  }

  update(state: TiledDrawState): void {
    const prev = this.#state;
    this.#state = state;
    if (this.#loader === null) return this.show(state);
    this.root.position.set(state.work.range.center[0], state.work.range.center[1], state.work.range.center[2]);
    this.root.rotation.z = state.work.range.yaw;
    this.#loader.setTiles(state.work.tiles.filter((t) => t.levels !== undefined && (t.state === 'done' || t.state === 'wait')).map((t) => t.name));
    for (const [tile, faces] of state.deleted) if (prev?.deleted.get(tile) !== faces) this.#loader.setDeleted(tile, faces);
    for (const tile of prev?.deleted.keys() ?? []) if (!state.deleted.has(tile)) this.#loader.setDeleted(tile, []);
    for (const m of this.#meshes.values()) {
      const mat = m.mesh.material as MeshLambertMaterial;
      mat.opacity = state.opacity;
      mat.transparent = state.opacity < 1;
    }
    this.#writeOutline(state);
    this.#lastSelect = -Infinity;
    this.#select();
    this.#deps.requestRender();
  }

  clear(): void {
    this.#loader?.dispose();
    this.#loader = null;
    this.#parser?.dispose();
    this.#parser = null;
    for (const t of [...this.#meshes.keys()]) this.#hide(t);
    if (this.#outline !== null) {
      this.root.remove(this.#outline);
      disposeThreeResources(this.#outline);
      this.#outline = null;
    }
    this.#state = null;
    this.#workId = null;
    this.#deps.requestRender();
  }

  #rebuild(state: TiledDrawState): void {
    this.clear();
    this.#workId = state.work.workId;
    this.#state = state;
    const parser = this.#deps.createParser();
    this.#parser = parser;
    const sink: TileLoaderSink = {
      show: (tile, level, arrays) => this.#showTile(tile, level, arrays),
      hide: (tile) => this.#hide(tile),
      unreadable: () => this.#deps.requestRender(),
      pending: () => this.#deps.requestRender(),
    };
    this.#loader = new TileLoader({ fetch: this.#deps.fetch, parse: parser.parse, sink, cloudLoading: () => this.#deps.cloudLoading() });
  }

  // ---- 段の選びと入れ替え ----

  /** 描画の前に毎フレーム呼ぶ。動いている間は 200 ms ごとに選び直し、1 フレームの量だけ入れ替える。 */
  frame(): void {
    const loader = this.#loader;
    if (loader === null) return;
    const now = this.#deps.now();
    const cam = new Vector3();
    this.#deps.camera().getWorldPosition(cam);
    if (!cam.equals(this.#lastCamera) && now - this.#lastSelect >= TILED_RESELECT_MS) this.#select();
    loader.frame();
  }

  /** 面の選択のモードでカーソルが当たったタイル(段 0 に固定。外すと null)。 */
  setPinned(tile: string | null): void {
    if (this.#pinned === tile) return;
    this.#pinned = tile;
    this.#lastSelect = -Infinity;
    this.#select();
  }

  #select(): void {
    const loader = this.#loader;
    const state = this.#state;
    if (loader === null || state === null) return;
    const camera = this.#deps.camera();
    const world = new Vector3();
    camera.getWorldPosition(world);
    this.#lastCamera.copy(world);
    this.#lastSelect = this.#deps.now();
    this.root.updateMatrixWorld(true);
    camera.updateMatrixWorld();
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const frame = { center: state.work.range.center, yaw: state.work.range.yaw };
    const camR = siteToTile([world.x, world.y, world.z], frame);
    const drawn = loader.drawn();
    const unreadable = loader.unreadable();
    const tiles: LodTile[] = [];
    for (const t of state.work.tiles) {
      if (t.levels === undefined) continue;
      const bbox = t.levels[0].bbox;
      const box = new Box3(new Vector3(...bbox.min), new Vector3(...bbox.max)).applyMatrix4(this.root.matrixWorld);
      tiles.push({
        name: t.name,
        core: t.core,
        bbox,
        current: drawn.get(t.name) ?? null,
        readable: !unreadable.has(t.name),
        inView: frustum.intersectsBox(box),
        levels: t.levels.map((l) => ({ faces: l.faces, vertices: l.vertices })),
      });
    }
    loader.select(selectLevels({ tiles, camera: camR, budget: { faces: LOD_FACE_BUDGET, bytes: LOD_GPU_BUDGET_BYTES }, pinned: this.#pinned }));
  }

  #showTile(tile: string, level: TileLevel, arrays: TileArrays): void {
    this.#hide(tile);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(arrays.positions, 3));
    g.setAttribute('normal', new BufferAttribute(arrays.normals, 3));
    g.setAttribute('color', new BufferAttribute(arrays.colors, 3, true));
    g.setIndex(new BufferAttribute(arrays.indices, 1));
    const opacity = this.#state?.opacity ?? 1;
    const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide, opacity, transparent: opacity < 1 });
    applyLitOutputEncoding(material, { decodeVertexColors: true });
    const mesh = new Mesh(g, material);
    mesh.renderOrder = MESH_RENDER_ORDER;
    mesh.name = tile;
    this.inner.add(mesh);
    this.#meshes.set(tile, { mesh, level, faces: arrays.indices.length / 3 });
    this.#deps.requestRender();
  }

  #hide(tile: string): void {
    const m = this.#meshes.get(tile);
    if (m === undefined) return;
    this.inner.remove(m.mesh);
    disposeThreeResources(m.mesh);
    this.#meshes.delete(tile);
    this.#deps.requestRender();
  }

  // ---- 枠 ----

  #writeOutline(state: TiledDrawState): void {
    const tiles = state.work.tiles;
    if (this.#outline === null || this.#outline.geometry.getAttribute('position').count !== tiles.length * 8) {
      if (this.#outline !== null) {
        this.root.remove(this.#outline);
        disposeThreeResources(this.#outline);
      }
      const pos = new Float32Array(tiles.length * 8 * 3);
      tiles.forEach((t, i) => {
        const z = t.core.min[2];
        const c: Vec3[] = [
          [t.core.min[0], t.core.min[1], z],
          [t.core.max[0], t.core.min[1], z],
          [t.core.max[0], t.core.max[1], z],
          [t.core.min[0], t.core.max[1], z],
        ];
        for (let e = 0; e < 4; e++) {
          pos.set(c[e]!, (i * 8 + e * 2) * 3);
          pos.set(c[(e + 1) % 4]!, (i * 8 + e * 2 + 1) * 3);
        }
      });
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(pos, 3));
      g.setAttribute('color', new BufferAttribute(new Float32Array(tiles.length * 8 * 3), 3));
      this.#outline = new LineSegments(g, new LineBasicMaterial({ vertexColors: true, depthTest: false }));
      this.#outline.renderOrder = MESH_RENDER_ORDER + 8;
      this.root.add(this.#outline);
    }
    const colors = this.#outline.geometry.getAttribute('color') as BufferAttribute;
    tiles.forEach((t, i) => {
      const key = state.selected.has(t.name) ? 'selected' : state.running.has(t.name) ? 'running' : t.state;
      const rgb = OUTLINE_COLORS[key];
      for (let k = 0; k < 8; k++) colors.setXYZ(i * 8 + k, rgb[0], rgb[1], rgb[2]);
    });
    colors.needsUpdate = true;
    this.#outline.visible = state.outline;
  }

  // ---- 拾う口 ----

  /** 光線(サイト座標)が最初に当たる段 0 のタイルの面。段 0 でないタイルは辿らない。 */
  pickFace(origin: Vec3, direction: Vec3): { readonly tile: string; readonly face: number; readonly point: Vec3 } | null {
    const targets = [...this.#meshes.values()].filter((m) => m.level === 0).map((m) => m.mesh);
    if (targets.length === 0 || !this.root.visible) return null;
    this.root.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(...origin), new Vector3(...direction).normalize());
    const hit = ray.intersectObjects(targets, false)[0];
    if (hit === undefined || hit.faceIndex === undefined || hit.faceIndex === null) return null;
    return { tile: hit.object.name, face: hit.faceIndex, point: [hit.point.x, hit.point.y, hit.point.z] };
  }

  /** meshTiledLayer() の値(全タイルの描いている段と面の数。層に作業が無ければ null)。 */
  probe(): MeshTiledLayerProbe | null {
    const state = this.#state;
    if (state === null) return null;
    const tiles = state.work.tiles.map((t) => {
      const m = this.#meshes.get(t.name);
      return { name: t.name, level: m?.level ?? null, faces: m?.faces ?? 0 };
    });
    return { tiles, faces: tiles.reduce((n, t) => n + t.faces, 0), gpuBytes: this.#loader?.stats().gpuBytes ?? 0 };
  }

  dispose(): void {
    this.clear();
    this.#deps.scene.remove(this.root);
  }
}

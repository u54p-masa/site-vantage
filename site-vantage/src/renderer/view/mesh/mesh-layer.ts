// メッシュ化の結果の層(詳細設計 §17.5.4、機能設計 §16.8.3・§16.8.4)。three のオブジェクトだけを持ち、記録・版を持たない(vitest の数えない対象)。
// GLB(自分が書いた形。§17.4.4)を GLTFLoader で読み、Group を記録の箱の底面の中心(サイト座標)に置いて yaw で回す。GLB は Y が上なので、
// 中の Group を X 軸の周りに +90° 回して L(Z が上)へ戻す。描く面は mesh-marks.ts の visibleFaces の添字で、削除・元に戻す・入切は添字の差し替えだけ。
// 印は種類ごとの Mesh(同じ位置の属性を共有、単色、以下等しいの深度・polygonOffset で本体より手前)をビットの小さい順に描く。
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LessEqualDepth,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  Points,
  PointsMaterial,
  type Object3D,
  type Scene,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CropBox } from '../../../shared/crop.ts';
import { MESH_MARK_KINDS, type MeshMarkKind } from '../../../shared/mesh-api.ts';
import { facesIndex, markLayers, visibleFaces } from '../../mesh/mesh-marks.ts';
import type { MeshDrawState } from '../../services/mesh.service.ts';
import { applyLitOutputEncoding, disposeThreeResources, ensureSceneLights } from '../model3d/model3d-layer.ts';

/** 印の色(機能設計 §16.8.4。テーマに依らない)。 */
export const MESH_MARK_COLORS: Readonly<Record<MeshMarkKind, number>> = { far: 0xff8c00, filled: 0x22aa44, suspect: 0x9b3fd6, pointed: 0xe0201b };
/** 選んだ面の色。 */
export const MESH_SELECTED_COLOR = 0x33ccff;
/** 点群の後に描く。 */
export const MESH_RENDER_ORDER = 20;
export const MESH_LAYER_NAME = 'sv-mesh';

/** 読んだ GLB の中身(L の頂点・色・面の添字)。 */
export interface MeshGeometrySource {
  readonly positions: Float32Array;
  readonly colors: BufferAttribute | null;
  readonly faces: Uint32Array;
}

/** 自分が書いた GLB を読む(1 メッシュ 1 プリミティブ)。 */
export async function parseMeshGlb(glb: Uint8Array): Promise<MeshGeometrySource> {
  const buffer = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer;
  const gltf = await new GLTFLoader().parseAsync(buffer, '');
  let found: Mesh | null = null;
  gltf.scene.traverse((o: Object3D) => {
    if (found === null && (o as Mesh).isMesh === true) found = o as Mesh;
  });
  if (found === null) throw new Error('GLB にメッシュが無い');
  const geometry = (found as Mesh).geometry;
  const pos = geometry.getAttribute('position');
  const color = (geometry.getAttribute('color') as BufferAttribute | undefined) ?? null;
  const index = geometry.getIndex();
  const positions = Float32Array.from(pos.array as ArrayLike<number>);
  const faces = index === null ? Uint32Array.from({ length: pos.count }, (_, i) => i) : Uint32Array.from(index.array as ArrayLike<number>);
  const colors = color === null ? null : new BufferAttribute(Uint8Array.from(color.array as ArrayLike<number>), color.itemSize, color.normalized);
  disposeThreeResources(gltf.scene);
  return { positions, colors, faces };
}

export class MeshLayer {
  readonly #scene: Scene;
  readonly #requestRender: () => void;
  readonly root = new Group();
  /** GLB の Y-up を Z-up へ戻す内側(頂点は箱の底面の中心が原点)。 */
  readonly inner = new Group();
  #faces: Uint32Array = new Uint32Array(0);
  #positions: BufferAttribute | null = null;
  #colors: BufferAttribute | null = null;
  #body: Mesh | null = null;
  #map: Uint32Array = new Uint32Array(0);
  readonly #marks = new Map<MeshMarkKind, Mesh>();
  #selected: Mesh | null = null;
  #panos: Points | null = null;
  #panoIds: number[] = [];

  constructor(scene: Scene, requestRender: () => void) {
    this.#scene = scene;
    this.#requestRender = requestRender;
    this.root.name = MESH_LAYER_NAME;
    this.inner.rotation.x = Math.PI / 2;
    this.root.add(this.inner);
    scene.add(this.root);
    ensureSceneLights(scene);
  }

  /** 結果を読む(前の結果は捨てる)。 */
  async load(glb: Uint8Array, state: MeshDrawState): Promise<void> {
    const src = await parseMeshGlb(glb);
    this.#clearMeshes();
    this.#faces = src.faces;
    this.#positions = new BufferAttribute(src.positions, 3);
    this.#colors = src.colors;
    const bodyMaterial = new MeshLambertMaterial({ vertexColors: this.#colors !== null, flatShading: true, side: DoubleSide });
    applyLitOutputEncoding(bodyMaterial, { decodeVertexColors: true });
    const body = new Mesh(this.#geometry(new Uint32Array(0), true), bodyMaterial);
    body.renderOrder = MESH_RENDER_ORDER;
    this.#body = body;
    this.inner.add(body);
    for (const kind of MESH_MARK_KINDS) {
      const m = new Mesh(this.#geometry(new Uint32Array(0), false), overlayMaterial(MESH_MARK_COLORS[kind], 1 + MESH_MARK_KINDS.indexOf(kind)));
      m.renderOrder = MESH_RENDER_ORDER + 1 + MESH_MARK_KINDS.indexOf(kind);
      this.#marks.set(kind, m);
      this.inner.add(m);
    }
    const sel = new Mesh(this.#geometry(new Uint32Array(0), false), overlayMaterial(MESH_SELECTED_COLOR, 6));
    sel.renderOrder = MESH_RENDER_ORDER + 6;
    this.#selected = sel;
    this.inner.add(sel);
    this.update(state);
  }

  #geometry(index: Uint32Array, withColor: boolean): BufferGeometry {
    const g = new BufferGeometry();
    if (this.#positions !== null) g.setAttribute('position', this.#positions);
    if (withColor && this.#colors !== null) g.setAttribute('color', this.#colors);
    g.setIndex(new BufferAttribute(index, 1));
    return g;
  }

  /** 削った面・印の入切・表示・選んだ面・パノラマの印を当てる。 */
  update(state: MeshDrawState): void {
    if (this.#body === null) return;
    placeOnBox(this.root, state.box);
    const visible = visibleFaces(this.#faces, state.deleted);
    this.#map = visible.map;
    setIndex(this.#body, visible.index);
    for (const layer of markLayers(state.marks, state.deleted)) {
      const m = this.#marks.get(layer.kind)!;
      setIndex(m, facesIndex(this.#faces, layer.faces));
      m.visible = state.markVisible[layer.kind] && state.display !== 'cloud';
    }
    const selected = [...state.selected].filter((f) => state.deleted[f] === 0).sort((a, b) => a - b);
    setIndex(this.#selected!, facesIndex(this.#faces, selected));
    const mat = this.#body.material as MeshLambertMaterial;
    const overlay = state.display === 'overlay';
    mat.transparent = overlay;
    mat.opacity = overlay ? state.opacity : 1;
    mat.depthWrite = !overlay;
    mat.needsUpdate = true;
    this.root.visible = state.display !== 'cloud';
    this.#setPanos(state.panoramas);
    this.#requestRender();
  }

  #setPanos(panos: MeshDrawState['panoramas']): void {
    if (this.#panos !== null) {
      this.#scene.remove(this.#panos);
      disposeThreeResources(this.#panos);
      this.#panos = null;
    }
    if (panos.length === 0) return;
    const o = panos[0]!.position;
    const pos = new Float32Array(panos.length * 3);
    const col = new Float32Array(panos.length * 3);
    panos.forEach((p, i) => {
      pos.set([p.position[0] - o[0], p.position[1] - o[1], p.position[2] - o[2]], i * 3);
      const c = new Color(p.used ? 0x1a73e8 : 0x9aa0a6);
      col.set([c.r, c.g, c.b], i * 3);
    });
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('color', new BufferAttribute(col, 3));
    const points = new Points(g, new PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false }));
    points.position.set(o[0], o[1], o[2]);
    points.renderOrder = MESH_RENDER_ORDER + 10;
    this.#panos = points;
    this.#panoIds = panos.map((p) => p.imageId);
    this.#scene.add(points);
  }

  /** パノラマの印の画像 ID(並びは印の頂点の順)。 */
  panoIds(): readonly number[] {
    return this.#panoIds;
  }

  /** 描いている本体の Mesh(拾う・描画に使う。結果が無ければ null)。 */
  body(): Mesh | null {
    return this.#body;
  }

  /** 表示の面の番号 → 元の面の番号。 */
  originalFace(visible: number): number | null {
    return visible < this.#map.length ? this.#map[visible]! : null;
  }

  /** L の頂点(面の選択に使う)と元の面の添字。 */
  source(): { readonly positions: Float32Array; readonly faces: Uint32Array } | null {
    return this.#positions === null ? null : { positions: this.#positions.array as Float32Array, faces: this.#faces };
  }

  /** 位置と色の属性(見比べ・描画の別のシーンで同じ属性を使う)。 */
  attributes(): { readonly position: BufferAttribute; readonly color: BufferAttribute | null } | null {
    return this.#positions === null ? null : { position: this.#positions, color: this.#colors };
  }

  /** 描いている面の添字(削った面を除く)。 */
  visibleIndex(): Uint32Array {
    return (this.#body?.geometry.getIndex()?.array as Uint32Array | undefined) ?? new Uint32Array(0);
  }

  #clearMeshes(): void {
    for (const child of [...this.inner.children]) {
      this.inner.remove(child);
      disposeGeometryOnly(child as Mesh);
    }
    this.#marks.clear();
    this.#body = null;
    this.#selected = null;
  }

  clear(): void {
    this.#clearMeshes();
    this.#positions = null;
    this.#colors = null;
    this.#faces = new Uint32Array(0);
    this.#setPanos([]);
    this.#requestRender();
  }

  dispose(): void {
    this.clear();
    this.#scene.remove(this.root);
  }
}

/** 印・選んだ面の材質(単色、以下等しいの深度、本体より手前)。 */
function overlayMaterial(color: number, offset: number): MeshBasicMaterial {
  return new MeshBasicMaterial({ color, side: DoubleSide, depthFunc: LessEqualDepth, polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset });
}

function setIndex(mesh: Mesh, index: Uint32Array): void {
  mesh.geometry.setIndex(new BufferAttribute(index, 1));
  mesh.geometry.computeBoundingSphere();
}

/** 属性は層で共有しているので、添字と材質だけを捨てる。 */
function disposeGeometryOnly(mesh: Mesh): void {
  mesh.geometry.dispose();
  const m = mesh.material;
  (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
}

/** 箱の底面の中心に置き、鉛直の軸の周りに yaw 回す。 */
export function placeOnBox(root: Group, box: CropBox): void {
  root.position.set(box.center[0], box.center[1], box.center[2] - box.size[2] / 2);
  root.rotation.set(0, 0, box.yaw);
  root.updateMatrixWorld(true);
}

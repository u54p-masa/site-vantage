// オブジェクトの重ね(詳細設計 §20.5.3、機能設計 §19.8.5)。three のオブジェクトだけを持ち、記録・版を持たない(vitest の数えない対象)。
// 候補・確定・却下の 3 つのまとめにそれぞれ 1 つの Mesh(頂点の色、陰は §14.6.1 の光源)を持ち、中のオブジェクトが変わったときだけ作り直す。
// 選んだオブジェクトは別の Mesh(不透明)で描き、外接箱の 12 本の稜線を LineSegments2(#1a73e8、2 px)で、入にした印の面を polygonOffset で手前に重ねる。
// 分ける平面は半透明の矩形(#1a73e8、不透明度 0.3)。頂点は層の原点(描くまとまりの外接箱の中心を 1 m に丸めた点)からの相対の float32。
import { BufferAttribute, BufferGeometry, Color, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, type Scene } from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Vec3Tuple } from '../../../shared/bim-api.ts';
import type { BimObject } from '../../../shared/bim-object-api.ts';
import { OBJECT_MARK_KINDS, type ObjectGroupKind, type ObjectGroupMesh, layerOriginOf, markFaces, objectGroups, placeGeometry, type ObjectMesh } from '../../bim/bim-object-mesh.ts';
import { objectPickTargets, type BimPickTarget } from '../../bim/bim-pick.ts';
import { splitRectangle } from '../../bim/bim-split-plane.ts';
import type { BimDrawState } from '../../services/bim.service.ts';
import { applyLitOutputEncoding, disposeThreeResources, ensureSceneLights } from '../model3d/model3d-layer.ts';
import { MESH_MARK_COLORS } from '../mesh/mesh-layer.ts';

/** 見分け(値の正は機能設計 §19.8.5)。 */
const GROUP_STYLE: Readonly<Record<ObjectGroupKind, { readonly opacity: number; readonly gray: boolean }>> = {
  confirmed: { opacity: 1, gray: false },
  candidate: { opacity: 0.6, gray: false },
  rejected: { opacity: 0.2, gray: true },
};
const BOX_COLOR = 0x1a73e8;
const BOX_EDGE_PX = 2;
const PLANE_OPACITY = 0.3;

function geometryOf(m: Pick<ObjectGroupMesh, 'positions' | 'colors' | 'indices'>): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setAttribute('color', new BufferAttribute(m.colors, 3, true));
  g.setIndex(new BufferAttribute(m.indices, 1));
  g.computeVertexNormals();
  return g;
}

function groupMesh(m: ObjectGroupMesh, kind: ObjectGroupKind): Mesh {
  const s = GROUP_STYLE[kind];
  const transparent = s.opacity < 1;
  const mat = s.gray
    ? new MeshLambertMaterial({ color: new Color('#9e9e9e'), transparent, opacity: s.opacity, depthWrite: !transparent, side: DoubleSide })
    : new MeshLambertMaterial({ vertexColors: true, transparent, opacity: s.opacity, depthWrite: !transparent, side: DoubleSide });
  applyLitOutputEncoding(mat, { decodeVertexColors: true });
  const mesh = new Mesh(geometryOf(m), mat);
  // 確定は点群と同じ不透明の段、候補と却下は部材の透過の段の後(§18.5.5)。
  mesh.renderOrder = transparent ? 2 : 0;
  return mesh;
}

export class BimObjectLayer {
  readonly root = new Group();
  readonly #requestRender: () => void;
  readonly #groups = new Map<ObjectGroupKind, { sig: string; mesh: Mesh | null }>();
  readonly #selected = new Group();
  readonly #plane = new Group();
  #origin: Vec3Tuple = [0, 0, 0];
  #selectedSig = '';
  #planeSig = '';
  #targets: BimPickTarget[] = [];
  #objects: readonly BimObject[] = [];
  #triangles = 0;

  constructor(scene: Scene, requestRender: () => void) {
    this.#requestRender = requestRender;
    this.root.name = 'sv-bim-objects';
    this.root.add(this.#selected, this.#plane);
    scene.add(this.root);
    ensureSceneLights(scene);
  }

  update(state: BimDrawState): void {
    this.#objects = state.objects;
    const drawn = state.objects.filter((o) => state.geometries.has(o.id));
    const origin = layerOriginOf(drawn);
    const originChanged = origin.some((v, i) => v !== this.#origin[i]);
    if (originChanged) {
      this.#origin = origin;
      for (const g of this.#groups.values()) g.sig = '';
      this.#selectedSig = '';
    }
    const meshes = new Map<string, ObjectMesh>();
    for (const o of drawn) meshes.set(o.id, placeGeometry(o.id, state.geometries.get(o.id)!, o.box.center, origin));
    const groups = objectGroups(drawn, meshes, state.selected, state.unreadable);
    this.#triangles = 0;
    for (const kind of ['candidate', 'confirmed', 'rejected'] as const) {
      const g = groups[kind];
      this.#triangles += g.triangles;
      const sig = g.ids.map((id) => `${id}@${drawn.find((o) => o.id === id)?.mesh.file ?? ''}`).join('|');
      const entry = this.#groups.get(kind);
      if (entry !== undefined && entry.sig === sig) continue;
      if (entry?.mesh != null) {
        disposeThreeResources(entry.mesh);
        entry.mesh.removeFromParent();
      }
      const mesh = g.triangles > 0 ? groupMesh(g, kind) : null;
      if (mesh !== null) {
        mesh.position.set(origin[0], origin[1], origin[2]);
        this.root.add(mesh);
      }
      this.#groups.set(kind, { sig, mesh });
    }
    const selected = drawn.find((o) => o.id === state.selected) ?? null;
    this.#syncSelected(selected, selected === null ? null : meshes.get(selected.id)!, state);
    this.#syncPlane(state);
    this.#targets = objectPickTargets(state.objects, state.geometries);
    this.#requestRender();
  }

  #syncSelected(o: BimObject | null, mesh: ObjectMesh | null, state: BimDrawState): void {
    const sw = state.markSwitch;
    const sig = o === null ? '' : `${o.id}@${o.mesh.file}@${sw.far}${sw.filled}${sw.suspect}`;
    if (sig === this.#selectedSig) return;
    this.#selectedSig = sig;
    disposeThreeResources(this.#selected);
    this.#selected.clear();
    if (o === null || mesh === null) return;
    this.#selected.position.set(this.#origin[0], this.#origin[1], this.#origin[2]);
    const body = groupMesh({ ids: [o.id], positions: mesh.positions, colors: mesh.colors, indices: mesh.indices, triangles: mesh.faces }, 'confirmed');
    this.#selected.add(body);
    // 印の面(選んだオブジェクトの頂点を共有し、polygonOffset で手前に出す)。
    const marks = state.marks.get(o.id);
    if (marks !== undefined) {
      const faces = markFaces(marks, sw, mesh.indices);
      for (const k of OBJECT_MARK_KINDS) {
        if (faces[k].length === 0) continue;
        const g = new BufferGeometry();
        g.setAttribute('position', body.geometry.getAttribute('position'));
        g.setIndex(new BufferAttribute(faces[k], 1));
        const mat = new MeshBasicMaterial({ color: MESH_MARK_COLORS[k], side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 - OBJECT_MARK_KINDS.indexOf(k) });
        const m = new Mesh(g, mat);
        m.renderOrder = 1;
        this.#selected.add(m);
      }
    }
    // 外接箱の 12 本の稜線。
    const [hx, hy, hz] = o.box.size.map((v) => v / 2) as [number, number, number];
    const c = Math.cos(o.box.yaw);
    const s = Math.sin(o.box.yaw);
    const dx = o.box.center[0] - this.#origin[0];
    const dy = o.box.center[1] - this.#origin[1];
    const dz = o.box.center[2] - this.#origin[2];
    const corner = (i: number): number[] => {
      const x = i & 1 ? hx : -hx;
      const y = i & 2 ? hy : -hy;
      return [dx + x * c - y * s, dy + x * s + y * c, dz + (i & 4 ? hz : -hz)];
    };
    const pairs = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const lg = new LineSegmentsGeometry();
    lg.setPositions(pairs.flatMap(([a, b]) => [...corner(a!), ...corner(b!)]));
    const lm = new LineMaterial({ color: BOX_COLOR, linewidth: BOX_EDGE_PX });
    lm.resolution.set(1920, 1080);
    this.#selected.add(new LineSegments2(lg, lm));
  }

  #syncPlane(state: BimDrawState): void {
    const sp = state.split;
    const o = sp === null ? null : (state.objects.find((x) => x.id === sp.objectId) ?? null);
    const sig = o === null || sp === null ? '' : `${o.id}@${sp.orientation}@${sp.offset}@${sp.angle}`;
    if (sig === this.#planeSig) return;
    this.#planeSig = sig;
    disposeThreeResources(this.#plane);
    this.#plane.clear();
    if (o === null || sp === null) return;
    const rect = splitRectangle(o.box, sp).local;
    if (rect.length < 3) return;
    const positions = new Float32Array(rect.flatMap((p) => [p[0], p[1], p[2]]));
    const indices: number[] = [];
    for (let i = 1; i + 1 < rect.length; i++) indices.push(0, i, i + 1);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(positions, 3));
    g.setIndex(indices);
    const mesh = new Mesh(g, new MeshBasicMaterial({ color: BOX_COLOR, transparent: true, opacity: PLANE_OPACITY, depthWrite: false, side: DoubleSide }));
    mesh.renderOrder = 3;
    this.#plane.position.set(o.box.center[0], o.box.center[1], o.box.center[2]);
    this.#plane.add(mesh);
  }

  setResolution(width: number, height: number): void {
    for (const c of this.#selected.children) if (c instanceof LineSegments2) (c.material as LineMaterial).resolution.set(width, height);
  }

  bimPickTargets(): readonly BimPickTarget[] {
    return this.root.visible ? this.#targets : [];
  }

  object(id: string): BimObject | null {
    return this.#objects.find((o) => o.id === id) ?? null;
  }

  probe(): { readonly objects: number; readonly triangles: number } {
    return { objects: this.#targets.length, triangles: this.#triangles };
  }

  clear(): void {
    for (const g of this.#groups.values()) {
      if (g.mesh !== null) {
        disposeThreeResources(g.mesh);
        g.mesh.removeFromParent();
      }
    }
    this.#groups.clear();
    disposeThreeResources(this.#selected);
    this.#selected.clear();
    disposeThreeResources(this.#plane);
    this.#plane.clear();
    this.#selectedSig = '';
    this.#planeSig = '';
    this.#targets = [];
    this.#objects = [];
    this.#triangles = 0;
    this.#requestRender();
  }

  dispose(): void {
    this.clear();
    this.root.removeFromParent();
  }
}

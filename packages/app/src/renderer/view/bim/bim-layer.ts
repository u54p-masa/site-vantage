// 部材の重ね(詳細設計 §18.5.5、機能設計 §17.9.5)。three のオブジェクトだけを持ち、記録・版を持たない(vitest の数えない対象)。
// 種類 × 確認の状態の 20 のまとまりごとに 1 つの Mesh と 1 つの LineSegments、選んだ部材は別の Mesh と太い縁(LineSegments2)。
// まとまりは中の部材が変わったときだけ作り直す。範囲の枠は破線の 12 本の稜線を depthTest 偽で描く。頂点はまとまりの origin(外接箱の中心を
// 1 m に丸めた点)からの相対の float32 で、Group の位置に origin を持たせる。部材の形は CloudView の点の上限と保持の数えに入れない。
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Group,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  type Scene,
} from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { BIM_COLORS, BIM_KINDS, BIM_STATES, OPENING_COLORS, type BimKind, type BimMember, type BimState } from '../../../shared/bim-api.ts';
import { boxCenter, memberBox } from '../../../shared/bim-match.ts';
import { pivotOf } from '../../../shared/bim-geometry.ts';
import type { CropBox } from '../../../shared/crop.ts';
import type { Vec3 } from '../../../shared/node-box.ts';
import type { BimPickTarget } from '../../bim/bim-pick.ts';
import { memberMesh, type BimMesh } from '../../bim/bim-shapes.ts';
import type { BimDrawState } from '../../services/bim.service.ts';

/** 見分け(機能設計 §17.9.5)。 */
const OPACITY: Readonly<Record<BimState, number>> = { candidate: 0.25, approved: 0.5, edited: 0.5, rejected: 0.1 };
const SELECTED_OPACITY = 0.6;
const REJECTED_COLOR = '#9e9e9e';
const SELECTED_EDGE_PX = 3;

interface GroupEntry {
  readonly key: string;
  signature: string;
  readonly root: Group;
}

const round1 = (v: number): number => Math.round(v);

/** 部材の列の origin(外接箱の中心を 1 m に丸めた点)。 */
function originOf(members: readonly BimMember[]): Vec3 {
  let lo = [Infinity, Infinity, Infinity];
  let hi = [-Infinity, -Infinity, -Infinity];
  for (const m of members) {
    const b = memberBox(m);
    lo = lo.map((v, i) => Math.min(v, b.min[i]!));
    hi = hi.map((v, i) => Math.max(v, b.max[i]!));
  }
  return [round1((lo[0]! + hi[0]!) / 2), round1((lo[1]! + hi[1]!) / 2), round1((lo[2]! + hi[2]!) / 2)];
}

function mergeMeshes(meshes: readonly BimMesh[]): { positions: Float32Array; indices: Uint32Array; edges: Float32Array } {
  const pn = meshes.reduce((s, m) => s + m.positions.length, 0);
  const inn = meshes.reduce((s, m) => s + m.indices.length, 0);
  const en = meshes.reduce((s, m) => s + m.edges.length, 0);
  const positions = new Float32Array(pn);
  const indices = new Uint32Array(inn);
  const edges = new Float32Array(en);
  let p = 0;
  let i = 0;
  let e = 0;
  for (const m of meshes) {
    const base = p / 3;
    positions.set(m.positions, p);
    for (let k = 0; k < m.indices.length; k++) indices[i + k] = m.indices[k]! + base;
    edges.set(m.edges, e);
    p += m.positions.length;
    i += m.indices.length;
    e += m.edges.length;
  }
  return { positions, indices, edges };
}

function meshObject(positions: Float32Array, indices: Uint32Array, color: string, opacity: number): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(positions, 3));
  g.setIndex(new BufferAttribute(indices, 1));
  const mat = new MeshBasicMaterial({ color: new Color(color), transparent: true, opacity, depthWrite: false, depthTest: true, side: DoubleSide });
  return new Mesh(g, mat);
}

function edgeObject(edges: Float32Array, color: string, dashed: boolean): LineSegments {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(edges, 3));
  const mat = dashed
    ? new LineDashedMaterial({ color: new Color(color), dashSize: 0.1, gapSize: 0.06, transparent: true, depthWrite: false })
    : new LineBasicMaterial({ color: new Color(color), transparent: true, depthWrite: false });
  const line = new LineSegments(g, mat);
  if (dashed) line.computeLineDistances();
  return line;
}

const disposeTree = (root: Object3D): void => {
  root.traverse((o) => {
    const any = o as Partial<Mesh>;
    any.geometry?.dispose();
    const m = any.material;
    if (Array.isArray(m)) m.forEach((x) => x.dispose());
    else m?.dispose();
  });
  root.clear();
};

export class BimLayer {
  readonly root = new Group();
  /** ギズモの代理(選んだ部材の回転の中心に置く)。 */
  readonly proxy = new Object3D();
  readonly #requestRender: () => void;
  readonly #groups = new Map<string, GroupEntry>();
  readonly #selected = new Group();
  readonly #range = new Group();
  #selectedSig = '';
  #rangeSig = '';
  /** 拾う口の対象(表示中の部材)。 */
  #targets: BimPickTarget[] = [];
  #members: readonly BimMember[] = [];

  constructor(scene: Scene, requestRender: () => void) {
    this.#requestRender = requestRender;
    this.root.name = 'sv-bim';
    this.root.add(this.#selected, this.#range, this.proxy);
    scene.add(this.root);
  }

  update(state: BimDrawState): void {
    this.#members = state.members;
    const byGroup = new Map<string, BimMember[]>();
    for (const m of state.members) {
      if (m.id === state.selected) continue;
      const k = `${m.kind}/${m.state}`;
      const list = byGroup.get(k);
      if (list === undefined) byGroup.set(k, [m]);
      else list.push(m);
    }
    for (const kind of BIM_KINDS) {
      for (const st of BIM_STATES) {
        const key = `${kind}/${st}`;
        this.#syncGroup(key, kind, st, byGroup.get(key) ?? []);
      }
    }
    this.#syncSelected(state.members.find((m) => m.id === state.selected) ?? null);
    this.#syncRange(state.range);
    this.#targets = [];
    for (const m of state.members) {
      const origin = boxCenter(memberBox(m));
      this.#targets.push({ id: m.id, origin, mesh: memberMesh(m, origin) });
    }
    this.#requestRender();
  }

  #syncGroup(key: string, kind: BimKind, st: BimState, members: readonly BimMember[]): void {
    const sig = members.map((m) => `${m.id}@${m.changedAt}@${m.state}`).join('|');
    const entry = this.#groups.get(key);
    if (entry !== undefined && entry.signature === sig) return;
    if (entry !== undefined) {
      disposeTree(entry.root);
      entry.root.removeFromParent();
      this.#groups.delete(key);
    }
    if (members.length === 0) return;
    const origin = originOf(members);
    const meshes = members.map((m) => memberMesh(m, origin));
    const merged = mergeMeshes(meshes);
    const color = st === 'rejected' ? REJECTED_COLOR : BIM_COLORS[kind];
    const root = new Group();
    root.position.set(origin[0], origin[1], origin[2]);
    root.add(meshObject(merged.positions, merged.indices, color, OPACITY[st]));
    root.add(edgeObject(merged.edges, color, st === 'candidate'));
    for (const mm of meshes) for (const f of mm.frames) root.add(edgeObject(f.edges, OPENING_COLORS[f.kind], false));
    this.root.add(root);
    this.#groups.set(key, { key, signature: sig, root });
  }

  #syncSelected(member: BimMember | null): void {
    const sig = member === null ? '' : `${member.id}@${JSON.stringify(member.params)}@${member.state}`;
    if (sig === this.#selectedSig) return;
    this.#selectedSig = sig;
    disposeTree(this.#selected);
    if (member === null) return;
    const origin = originOf([member]);
    const mesh = memberMesh(member, origin);
    const color = member.state === 'rejected' ? REJECTED_COLOR : BIM_COLORS[member.kind];
    this.#selected.position.set(origin[0], origin[1], origin[2]);
    this.#selected.add(meshObject(mesh.positions, mesh.indices, color, SELECTED_OPACITY));
    const g = new LineSegmentsGeometry();
    g.setPositions(mesh.edges);
    const mat = new LineMaterial({ color: new Color(color).getHex(), linewidth: SELECTED_EDGE_PX, transparent: true, depthWrite: false });
    mat.resolution.set(1920, 1080);
    this.#selected.add(new LineSegments2(g, mat));
    for (const f of mesh.frames) this.#selected.add(edgeObject(f.edges, OPENING_COLORS[f.kind], false));
    const pivot = pivotOf(member);
    this.proxy.position.set(pivot[0], pivot[1], pivot[2]);
    this.proxy.quaternion.identity();
    this.proxy.updateMatrixWorld(true);
  }

  #syncRange(box: CropBox | null): void {
    const sig = box === null ? '' : JSON.stringify(box);
    if (sig === this.#rangeSig) return;
    this.#rangeSig = sig;
    disposeTree(this.#range);
    if (box === null) return;
    const [sx, sy, sz] = box.size.map((s) => s / 2) as [number, number, number];
    const corners: [number, number, number][] = [];
    for (let c = 0; c < 8; c++) corners.push([c & 1 ? sx : -sx, c & 2 ? sy : -sy, c & 4 ? sz : -sz]);
    const pairs = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const edges = new Float32Array(pairs.flatMap(([a, b]) => [...corners[a!]!, ...corners[b!]!]));
    const line = edgeObject(edges, '#ffffff', true);
    const mat = line.material as LineDashedMaterial;
    mat.depthTest = false;
    line.renderOrder = 1;
    this.#range.position.set(box.center[0], box.center[1], box.center[2]);
    this.#range.rotation.set(0, 0, box.yaw);
    this.#range.add(line);
  }

  /** 線の太さの解像度(画面の大きさ)。 */
  setResolution(width: number, height: number): void {
    for (const c of this.#selected.children) if (c instanceof LineSegments2) (c.material as LineMaterial).resolution.set(width, height);
  }

  /** 拾う口の対象(表示中の部材)。 */
  bimPickTargets(): readonly BimPickTarget[] {
    return this.root.visible ? this.#targets : [];
  }

  member(id: string): BimMember | null {
    return this.#members.find((m) => m.id === id) ?? null;
  }

  probe(): { readonly members: number; readonly groups: number } {
    return { members: this.#members.length, groups: this.#groups.size };
  }

  clear(): void {
    for (const g of this.#groups.values()) {
      disposeTree(g.root);
      g.root.removeFromParent();
    }
    this.#groups.clear();
    disposeTree(this.#selected);
    disposeTree(this.#range);
    this.#selectedSig = '';
    this.#rangeSig = '';
    this.#targets = [];
    this.#members = [];
    this.#requestRender();
  }

  dispose(): void {
    this.clear();
    this.root.removeFromParent();
  }
}

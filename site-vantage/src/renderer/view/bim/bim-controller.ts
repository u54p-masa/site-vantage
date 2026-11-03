// 部材の層・ギズモ・拾う口・残差の色の配線(詳細設計 §18.5.5・§18.5.6)。Angular を知らない。BimService の BimViewPort を満たす(vitest の数えない対象)。
// 選択は Model3dController の選択の問い合わせに部材の拾う口を加えて行い、モデルと部材で 1 つにする(selection の口)。
// ギズモは Model3dController の TransformGizmo を層の代理(回転の中心)に付けて使い、ドラッグの間は仮の params で選んだ部材だけを描き直し、
// 離した時点で move の変更を 1 回送る。回転は鉛直の軸の周りの角だけを採る。
import { Euler, Quaternion, type Object3D, type Scene, Vector3 } from 'three';
import type { BimMember, BimParams } from '../../../shared/bim-api.ts';
import { boxCenter, memberBox } from '../../../shared/bim-match.ts';
import { rotateMember, translateMember } from '../../../shared/bim-geometry.ts';
import type { Vec3 } from '../../../shared/node-box.ts';
import { bimPickable, pickMember } from '../../bim/bim-pick.ts';
import { overlayResidual, residualPaint, type ResidualColors } from '../../bim/bim-residual.ts';
import type { BimDrawState, BimViewPort } from '../../services/bim.service.ts';
import type { DrawnNode, PickQuery, Pickable } from '../pick.ts';
import { BimLayer } from './bim-layer.ts';

export interface BimControllerDeps {
  readonly scene: Scene;
  requestRender(): void;
  /** 描いている点群のノード(データセットとノードの名前と組で)。 */
  drawnNodeEntries(): readonly { readonly dataset: number; readonly name: string; readonly node: DrawnNode }[];
  /** ラベルの色の後に重ねる色の受け手を替える(LabelService.setOverlay)。 */
  setOverlay(overlay: ((dataset: number, name: string, colors: Uint8Array) => Uint8Array | null) | null): void;
  /** 視線の向きを変えずに球を画面に収める。 */
  fitSphere(center: Vec3, radius: number): void;
  /** 視点を position へ置いて target へ向ける。 */
  lookFrom(position: Vec3, target: Vec3): void;
  /** 選択(BimService.select)と、ギズモのドラッグを離したときの移動(BimService.change の move)。 */
  select(id: string | null): void;
  move(id: string, params: BimParams): void;
}

/** Model3dController が使う部材の選択とギズモの口(詳細設計 §18.5.6)。 */
export interface BimSelectionPort {
  readonly pickable: Pickable;
  /** 光線に最も手前で当たる部材の ID と奥行き。 */
  pickAt(query: PickQuery): { readonly id: string; readonly depth: number } | null;
  select(id: string | null): void;
  selected(): string | null;
  /** ギズモを付ける代理とモード(部材を選んでギズモのモードを入れているときだけ)。 */
  gizmoTarget(): { readonly object: Object3D; readonly mode: 'translate' | 'rotate' } | null;
  /** ギズモを代理に付け直した直後(ドラッグの始めの位置を控える)。 */
  gizmoAttached(): void;
  gizmoDrag(): void;
  gizmoEnd(cancelled: boolean): void;
}

export class BimController implements BimViewPort, BimSelectionPort {
  readonly layer: BimLayer;
  readonly pickable: Pickable;
  readonly #deps: BimControllerDeps;
  #state: BimDrawState | null = null;
  /** ドラッグの始めの代理の位置と、その時の部材。 */
  #drag: { readonly member: BimMember; readonly position: Vector3; readonly quaternion: Quaternion } | null = null;
  #residualKey = '';

  constructor(deps: BimControllerDeps) {
    this.#deps = deps;
    this.layer = new BimLayer(deps.scene, () => deps.requestRender());
    this.pickable = bimPickable({ bimPickTargets: () => this.layer.bimPickTargets() });
  }

  // ---- BimViewPort ----

  update(state: BimDrawState): void {
    this.#state = state;
    if (this.#drag === null) this.layer.update(state);
    this.#syncResidual();
  }

  focus(id: string): void {
    const m = this.layer.member(id);
    if (m === null) return;
    const b = memberBox(m);
    const r = Math.hypot(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]) / 2;
    this.#deps.fitSphere(boxCenter(b), Math.max(r, 0.1));
  }

  lookFrom(position: Vec3, target: Vec3): void {
    this.#deps.lookFrom(position, target);
  }

  clear(): void {
    this.#state = null;
    this.#drag = null;
    this.layer.clear();
    this.#residualKey = '';
    this.#deps.setOverlay(null);
  }

  dispose(): void {
    this.clear();
    this.layer.dispose();
  }

  /** 残差の色(選んだ部材・パラメータ・入切が変わったとき、とノードの載せ替えで塗り直す)。 */
  #syncResidual(force = false): void {
    const s = this.#state;
    const member = s !== null && s.residual && s.selected !== null ? (s.members.find((m) => m.id === s.selected) ?? null) : null;
    const key = member === null ? '' : `${member.id}@${JSON.stringify(member.params)}`;
    if (!force && key === this.#residualKey) return;
    this.#residualKey = key;
    if (member === null) {
      this.#deps.setOverlay(null);
      return;
    }
    const entries = this.#deps.drawnNodeEntries();
    const painted = residualPaint(member, entries.map((e) => e.node));
    const byKey = new Map<string, ResidualColors>();
    for (const e of entries) {
      const rc = painted.get(e.node);
      if (rc !== undefined) byKey.set(`${e.dataset}/${e.name}`, rc);
    }
    this.#deps.setOverlay((dataset, name, colors) => {
      const rc = byKey.get(`${dataset}/${name}`);
      return rc === undefined ? null : overlayResidual(colors, rc);
    });
  }

  /** ノードの載せ替えの後に残差を塗り直す。 */
  nodesChanged(): void {
    if (this.#residualKey !== '') this.#syncResidual(true);
  }

  // ---- BimSelectionPort ----

  pickAt(query: PickQuery): { readonly id: string; readonly depth: number } | null {
    const hit = pickMember({ bimPickTargets: () => this.layer.bimPickTargets() }, query);
    return hit === null ? null : { id: hit.id, depth: hit.depth };
  }

  select(id: string | null): void {
    this.#deps.select(id);
  }

  selected(): string | null {
    return this.#state?.selected ?? null;
  }

  gizmoTarget(): { readonly object: Object3D; readonly mode: 'translate' | 'rotate' } | null {
    const s = this.#state;
    if (s === null || s.selected === null || s.gizmo === 'none' || this.layer.member(s.selected) === null) return null;
    return { object: this.layer.proxy, mode: s.gizmo === 'move' ? 'translate' : 'rotate' };
  }

  gizmoDrag(): void {
    const s = this.#state;
    if (s === null || s.selected === null) return;
    if (this.#drag === null) {
      const member = this.layer.member(s.selected);
      if (member === null) return;
      // 代理は begin の前の位置にある(gizmo.ts は begin で始めの変形を控える)。最初の変化で始めの値を控える。
      this.#drag = { member, position: this.#startPosition ?? this.layer.proxy.position.clone(), quaternion: new Quaternion() };
    }
    const params = this.#paramsOf(this.#drag);
    if (params !== null) this.layer.update({ ...s, members: s.members.map((m) => (m.id === this.#drag!.member.id ? ({ ...m, params } as BimMember) : m)) });
    this.#deps.requestRender();
  }

  /** 代理の始めの位置(ギズモを付けたときに控える)。 */
  #startPosition: Vector3 | null = null;

  /** ギズモを付けた直後(Model3dController が呼ぶ)。 */
  gizmoAttached(): void {
    this.#startPosition = this.layer.proxy.position.clone();
  }

  gizmoEnd(cancelled: boolean): void {
    const drag = this.#drag;
    this.#drag = null;
    if (drag === null) return;
    const params = cancelled ? null : this.#paramsOf(drag);
    // 代理を元へ戻す(層の描き直しで回転の中心へ置き直す)。
    this.layer.proxy.position.copy(drag.position);
    this.layer.proxy.quaternion.identity();
    if (params !== null) this.#deps.move(drag.member.id, params);
    else if (this.#state !== null) this.layer.update(this.#state);
  }

  /** 代理の今の変形から仮の params(移動は 3 軸、回転は鉛直の軸の周りの角だけ)。 */
  #paramsOf(drag: { readonly member: BimMember; readonly position: Vector3 }): BimParams | null {
    const p = this.layer.proxy;
    const d: Vec3 = [p.position.x - drag.position.x, p.position.y - drag.position.y, p.position.z - drag.position.z];
    const yaw = new Euler().setFromQuaternion(p.quaternion, 'ZYX').z;
    if (Math.abs(yaw) > 1e-9) return rotateMember(drag.member, yaw);
    if (d.some((v) => Math.abs(v) > 1e-9)) return translateMember(drag.member, d);
    return null;
  }

  probe(): { readonly members: number; readonly groups: number } {
    return this.layer.probe();
  }
}

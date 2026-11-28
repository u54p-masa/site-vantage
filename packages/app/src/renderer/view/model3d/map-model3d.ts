// 2D フロアマップの 3D モデルのギズモ(詳細設計 §71.4、機能設計 §71.4)。地図のギズモ(map-gizmo.ts)に渡す置き方と、ドラッグの量を場面の確定へ直す純関数。
// 対象の決め方は操作パネルの数値の入力と同じ(同時変形が ON ならアンロック中の全モデルで先頭が参照アイテム、OFF なら選んでいる 1 件)。three の Quaternion で回す。
import { Quaternion, Vector3 } from 'three';
import type { Point3, Quaternion4 } from '../../../shared/model3d-api.ts';
import { type CoordinateSpace, type OperationMode, type SceneCommit, type SceneRow, transformBlocked } from '../../services/model3d-scene.service.ts';
import { MAP_GIZMO_SITE_AXES, type MapGizmoSpec, type MapGizmoVec, mapGizmoAxes, mapGizmoMove, mapGizmoTurnDeg } from '../map-gizmo.ts';

/** 地図のギズモの状態の入力。 */
export interface MapModelGizmoInput {
  readonly rows: readonly SceneRow[];
  readonly selectedId: string | null;
  readonly mode: OperationMode;
  readonly space: CoordinateSpace;
  readonly busyTargets: ReadonlySet<string>;
  readonly simultaneous: boolean;
  readonly simultaneousRef: string | null;
  readonly moveWithRotate: boolean;
  /** 計測の道具(地図か 3D で点を置く道具・立体を描く道具)を選んでいるか。 */
  readonly measureTool: boolean;
}

/** 変形の対象の 1 件の、押した時の中身(取り消しで戻す)。 */
export interface MapModelSnapshot {
  readonly id: string;
  readonly position: Point3;
  readonly quaternion: Quaternion4;
  /** 押した時の行の中身と未保存の印(取り消しはこれをそのまま戻す)。 */
  readonly row: SceneRow;
}

/** 動かせる行か: 変形を止める行(transformBlocked)でなく、読み込み終えている。 */
const usable = (r: SceneRow, busy: ReadonlySet<string>): boolean => !transformBlocked(r, busy) && r.load === 'ready';

/**
 * 変形の対象(先頭が中心と軸の行)。選んでいる行が動かせなければ空。同時変形が ON なら動かせる全部の行で、参照アイテムが動かせればそれを先頭に、
 * そうでなければ選んでいる行を先頭にする(操作パネルの数値の入力と同じ。詳細設計 §14.8.7)。
 */
export function mapModelTargets(input: Pick<MapModelGizmoInput, 'rows' | 'selectedId' | 'busyTargets' | 'simultaneous' | 'simultaneousRef'>): SceneRow[] {
  const selected = input.rows.find((r) => r.id === input.selectedId);
  if (selected === undefined || !usable(selected, input.busyTargets)) return [];
  if (!input.simultaneous) return [selected];
  const all = [selected, ...input.rows.filter((r) => r.id !== selected.id && usable(r, input.busyTargets))];
  const ref = all.find((r) => r.id === input.simultaneousRef);
  return ref === undefined ? all : [ref, ...all.filter((r) => r !== ref)];
}

/** 姿勢の X・Y の列(サイト座標)。 */
function columnsOf(q: Quaternion4): { readonly x: [number, number, number]; readonly y: [number, number, number] } {
  const quat = new Quaternion(q.x, q.y, q.z, q.w);
  const x = new Vector3(1, 0, 0).applyQuaternion(quat);
  const y = new Vector3(0, 1, 0).applyQuaternion(quat);
  return { x: [x.x, x.y, x.z], y: [y.x, y.y, y.z] };
}

/**
 * 地図のギズモの置き方: 操作のモードが移動か回転で、計測の道具を選んでおらず、変形の対象があるときだけ。原点は先頭の行(参照アイテムか選んでいる行)のモデル原点を上から見た点、
 * 軸はサイト座標ならサイトの +X・+Y、OBJECT 座標ならその行の向きの X・Y を上から見た向き。移動は矢印と(設定 ON なら)円弧、回転は円弧だけ。
 */
export function mapModelGizmoSpec(input: MapModelGizmoInput): MapGizmoSpec | null {
  if ((input.mode !== 'move' && input.mode !== 'rotate') || input.measureTool) return null;
  const ref = mapModelTargets(input)[0];
  if (ref === undefined) return null;
  const p = ref.working.position;
  const c = columnsOf(ref.working.quaternion);
  const axes = input.space === 'site' ? MAP_GIZMO_SITE_AXES : mapGizmoAxes(c.x, c.y);
  return { origin: [p.x, p.y], axes, translate: input.mode === 'move', rotate: input.mode === 'rotate' || input.moveWithRotate };
}

/** 対象の押した時の中身を控える。 */
export function mapModelSnapshots(targets: readonly SceneRow[]): MapModelSnapshot[] {
  return targets.map((r) => ({ id: r.id, position: r.working.position, quaternion: r.working.quaternion, row: r }));
}

/** 矢印のドラッグ: 全部の対象を、軸の向き dir へ射影した水平の差だけ動かした確定(高さと向きは変えない)。 */
export function mapMovedModels(snapshots: readonly MapModelSnapshot[], dir: MapGizmoVec, from: MapGizmoVec, to: MapGizmoVec): SceneCommit[] {
  const [dx, dy] = mapGizmoMove(dir, from, to);
  return snapshots.map((s) => ({ id: s.id, transform: { position: { x: s.position.x + dx, y: s.position.y + dy, z: s.position.z } } }));
}

/**
 * 円弧のドラッグ: ギズモの原点 center から見た方位の差だけ、center を通るサイトの +Z 軸のまわりに全部の対象を回した確定(向きと位置。高さは変えない)。
 * 角が定まらなければ null。
 */
export function mapTurnedModels(snapshots: readonly MapModelSnapshot[], center: MapGizmoVec, from: MapGizmoVec, to: MapGizmoVec): SceneCommit[] | null {
  const deg = mapGizmoTurnDeg(center, from, to);
  if (deg === null) return null;
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), (deg * Math.PI) / 180);
  const c = new Vector3(center[0], center[1], 0);
  return snapshots.map((s) => {
    const q = turn.clone().multiply(new Quaternion(s.quaternion.x, s.quaternion.y, s.quaternion.z, s.quaternion.w)).normalize();
    const p = new Vector3(s.position.x, s.position.y, 0).sub(c).applyQuaternion(turn).add(c);
    return { id: s.id, transform: { position: { x: p.x, y: p.y, z: s.position.z }, quaternion: { x: q.x, y: q.y, z: q.z, w: q.w } } };
  });
}

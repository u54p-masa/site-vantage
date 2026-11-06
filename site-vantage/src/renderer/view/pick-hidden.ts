// 描画で描かない点を拾う側で判定する(詳細設計 §12.12.3・§62.6、機能設計 §11.6・§62.6)。cloud-material.ts の頂点シェーダが描かない条件のうち、
// スペースクリアの立体の中と、視点に依るドールハウスの裏側と範囲の奥行きを、拾う点に同じ式で当てる(描かない点の条件はここの 1 か所)。
// クロップの外と天井より上は PickQuery.accept が受け持つ。閾値の定数は dollhouse-cull.ts の 1 か所、立体の内外は hide-volume.ts の hiddenByShapes。DOM を持たない。
import type { Vec3 } from '../../shared/node-box.ts';
import { MIN_NORMAL_LENGTH, isBackfacingDir } from './dollhouse-cull.ts';
import { type HideShape, hiddenByShapes } from './hide-volume.ts';
import type { PickQuery } from './pick.ts';

/** 拾う時点の描画の状態(CloudView の dollhouse・rangeFar・hideShapes。シェーダの uDollhouse・uRangeFar・uHideTable と同じ値)。 */
export interface DrawState {
  readonly dollhouse: boolean;
  /** 範囲の奥行き(m。null か 0 以下は切らない)。 */
  readonly rangeFar: number | null;
  /** 当てているスペースクリアの立体(省けば無し)。 */
  readonly volumes?: readonly HideShape[];
}

/** 判定しない状態(ドールハウスの切・範囲なし)。 */
export const NO_HIDE: DrawState = { dollhouse: false, rangeFar: null };

/** 拾う点に当てる視点と状態。 */
export interface HideView {
  readonly dollhouse: boolean;
  readonly rangeFar: number | null;
  readonly volumes: readonly HideShape[];
  /** 透視の視点の位置(サイト座標)。平行投影は null。 */
  readonly eye: Vec3 | null;
  /** 平行投影の視線の向き(単位)。透視は null。 */
  readonly viewDir: Vec3 | null;
}

/** 問いと描画の状態から判定の視点を作る。透視の光線の起点は視点の位置、平行投影の光線の向きは視線の向き(詳細設計 §53.6)。 */
export function hideViewOf(query: Pick<PickQuery, 'ray' | 'ortho'>, state: DrawState): HideView {
  const ortho = query.ortho !== undefined;
  return { dollhouse: state.dollhouse, rangeFar: state.rangeFar, volumes: state.volumes ?? [], eye: ortho ? null : query.ray.origin, viewDir: ortho ? query.ray.direction : null };
}

/** 判定が何も当たらない視点か(走査の前に省くため)。 */
export function hidesNothing(view: HideView): boolean {
  return !view.dollhouse && !(view.eye !== null && view.rangeFar !== null && view.rangeFar > 0) && view.volumes.length === 0;
}

/** 視点に依らない描かない条件: スペースクリアの立体のどれかの中(シェーダの svHidden と同じ順と式。断面の走査もこれを当てる)。 */
export function isPointHiddenFixed(p: Vec3, volumes: readonly HideShape[]): boolean {
  return volumes.length > 0 && hiddenByShapes(volumes, p);
}

/**
 * normals(Int8 × 127、3 項目ずつ)の index 番目の点の法線を、rotate(行優先 3 × 3。transform の逆転置)でサイトへ回す。
 * 長さ ÷ 127 が MIN_NORMAL_LENGTH 未満なら null(法線なし。シェーダの length(normal) >= 0.5 と同じ)。
 */
export function siteNormal(normals: ArrayLike<number>, index: number, rotate: readonly number[]): Vec3 | null {
  const o = index * 3;
  const nx = normals[o]!;
  const ny = normals[o + 1]!;
  const nz = normals[o + 2]!;
  if (Math.hypot(nx, ny, nz) / 127 < MIN_NORMAL_LENGTH) return null;
  const r = rotate;
  return [r[0]! * nx + r[1]! * ny + r[2]! * nz, r[3]! * nx + r[4]! * ny + r[5]! * nz, r[6]! * nx + r[7]! * ny + r[8]! * nz];
}

/**
 * 描画で描かない点か。p はサイト座標、n はサイト座標の法線(長さは問わない。法線なしは null)、depth は視線の向きの奥行き(透視の w = −視点の座標の z)。
 * シェーダとの対応: 立体の中は isPointHiddenFixed、範囲は `uRangeFar > 0 && 透視 && −mvPosition.z > uRangeFar`、裏側は `uDollhouse && uNormals && dot(normalize(n), normalize(v)) > uBackfaceDot`
 * (v は透視で視点から点への向き、平行投影で視線の向き)。
 */
export function isPointHidden(p: Vec3, n: Vec3 | null, depth: number, view: HideView): boolean {
  if (isPointHiddenFixed(p, view.volumes)) return true;
  if (view.eye !== null && view.rangeFar !== null && view.rangeFar > 0 && depth > view.rangeFar) return true;
  if (!view.dollhouse || n === null) return false;
  const e = view.eye;
  const d: Vec3 | null = view.viewDir ?? (e === null ? null : [p[0] - e[0], p[1] - e[1], p[2] - e[2]]);
  return d !== null && isBackfacingDir(n, d);
}

// 描く面と印の層の添字(詳細設計 §17.5.4)。印のビット・削った面から、描く面の添字・表示の面 → 元の面の写し・印の種類ごとの層を作る純関数。
// 面の削除・元に戻す・印の入切では添字を作り直すだけで、GLB を読み直さない。
import { MESH_MARK, MESH_MARK_KINDS, type MeshMarkKind } from '../../shared/mesh-api.ts';

export interface VisibleFaces {
  /** 描く面の頂点の添字(u32 × 3 × 描く面の数)。 */
  readonly index: Uint32Array;
  /** 表示の面の番号 → 元の面の番号。 */
  readonly map: Uint32Array;
}

const isDeleted = (deleted: ArrayLike<number | boolean>, f: number): boolean => Boolean(deleted[f]);

/** 削っていない面の添字と写し。deleted は面ごとの真偽(0/1 でもよい)。 */
export function visibleFaces(faces: Uint32Array, deleted: ArrayLike<number | boolean>): VisibleFaces {
  const m = faces.length / 3;
  const map: number[] = [];
  for (let f = 0; f < m; f++) if (!isDeleted(deleted, f)) map.push(f);
  return { index: facesIndex(faces, map), map: Uint32Array.from(map) };
}

/** 面の番号の列の頂点の添字。 */
export function facesIndex(faces: Uint32Array, list: ArrayLike<number>): Uint32Array {
  const out = new Uint32Array(list.length * 3);
  for (let i = 0; i < list.length; i++) out.set(faces.subarray(list[i]! * 3, list[i]! * 3 + 3), i * 3);
  return out;
}

export interface MarkLayer {
  readonly kind: MeshMarkKind;
  readonly bit: number;
  /** その印を持ち削っていない面の番号(昇順)。 */
  readonly faces: Uint32Array;
}

/** 印の層をビットの小さい順(描く順)に作る。数は faces の長さ(削った面を除く)。 */
export function markLayers(marks: Uint8Array, deleted: ArrayLike<number | boolean>): MarkLayer[] {
  return MESH_MARK_KINDS.map((kind) => {
    const bit = MESH_MARK[kind];
    const list: number[] = [];
    for (let f = 0; f < marks.length; f++) if ((marks[f]! & bit) !== 0 && !isDeleted(deleted, f)) list.push(f);
    return { kind, bit, faces: Uint32Array.from(list) };
  });
}

/** 種類ごとの数(削った面を除く)。 */
export function markCounts(marks: Uint8Array, deleted: ArrayLike<number | boolean>): Record<MeshMarkKind, number> {
  const out = { far: 0, filled: 0, suspect: 0, pointed: 0 } as Record<MeshMarkKind, number>;
  for (const l of markLayers(marks, deleted)) out[l.kind] = l.faces.length;
  return out;
}

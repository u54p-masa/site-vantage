// 指摘の印の面を集める(詳細設計 §17.5.6)。指摘の箱(面の 0〜1000 の整数 [x0, y0, x1, y1])を面の画素へ ×1,008 ÷ 1,000 で写し(端を含む)、
// 面の番号の画像(面の番号 + 1 の u32 の行優先、0 は背景)の箱の中の 0 でない値を面の番号として集める純関数。
import { MESH_FACE_SIZE, MESH_LIMITS, MESH_MARK, type MeshPointedFaces } from '../../shared/mesh-api.ts';

/** 箱 → 画素の範囲 [a0, b0, a1, b1](両端を含み、0〜1,007 に収める)。a が横、b が縦。 */
export function boxToPixels(box: readonly [number, number, number, number]): readonly [number, number, number, number] {
  const S = MESH_FACE_SIZE;
  const px = (v: number): number => Math.min(S - 1, Math.max(0, Math.floor((v * S) / MESH_LIMITS.boxCoordMax)));
  return [px(box[0]), px(box[1]), px(box[2]), px(box[3])];
}

/** 面の番号の画像の箱の中の面の番号(昇順で重ならない)。 */
export function facesInBox(ids: Uint32Array, box: readonly [number, number, number, number]): number[] {
  const S = MESH_FACE_SIZE;
  const [a0, b0, a1, b1] = boxToPixels(box);
  const found = new Set<number>();
  for (let b = b0; b <= b1; b++) {
    for (let a = a0; a <= a1; a++) {
      const v = ids[b * S + a]!;
      if (v !== 0) found.add(v - 1);
    }
  }
  return [...found].sort((x, y) => x - y);
}

/** 指摘の項目ごとに面を集め、指摘の ID と面の番号の列の対にする。面が無くても項目は残す。 */
export function pointedFaces(ids: Uint32Array, items: readonly { readonly id: string; readonly box: readonly [number, number, number, number] }[]): MeshPointedFaces[] {
  return items.map((item) => ({ id: item.id, faces: facesInBox(ids, item.box) }));
}

/** 指摘の面の印にビット 8 を立てる(marks を書き換える)。 */
export function markPointed(marks: Uint8Array, pointed: readonly MeshPointedFaces[]): void {
  for (const p of pointed) for (const f of p.faces) if (f < marks.length) marks[f] = marks[f]! | MESH_MARK.pointed;
}

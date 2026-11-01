// 重なりの整理の描画側(機能設計 §2.32.4・詳細設計 §4.73)。読み取り側が点ごとに決めた印を頂点属性 aOverlap で受け、消す点と勝者の点の大きさを頂点シェーダで決める。
import { BufferAttribute, type BufferGeometry } from 'three';
import { OVERLAP_MARK } from '../../shared/overlap-grid.ts';

/** 印の頂点属性の名前。 */
export const OVERLAP_ATTRIBUTE = 'aOverlap';
/** ON の間、消す相手のいる格子で勝者の点を描く大きさの倍率(実画面で決めた値)。 */
export const OVERLAP_WINNER_POINT_SCALE = 1.5;

/** 頂点シェーダの判定。OFF(uOverlapOn が偽)では印を見ない。 */
export const OVERLAP_GLSL = `
uniform bool uOverlapOn;
attribute float ${OVERLAP_ATTRIBUTE};
bool overlapDrops() {
  return uOverlapOn && ${OVERLAP_ATTRIBUTE} > ${OVERLAP_MARK.winner.toFixed(1)} + 0.5;
}
float overlapPointScale() {
  return (uOverlapOn && ${OVERLAP_ATTRIBUTE} > ${OVERLAP_MARK.none.toFixed(1)} + 0.5) ? ${OVERLAP_WINNER_POINT_SCALE.toFixed(2)} : 1.0;
}
`;

/** ノードの印を当てる。null は全部 none(属性を外す)。同じ長さの属性があれば GPU のバッファを作り直さない。 */
export function applyOverlapMarks(geometry: BufferGeometry, marks: Uint8Array | null): void {
  if (marks === null) {
    geometry.deleteAttribute(OVERLAP_ATTRIBUTE);
    return;
  }
  const current = geometry.getAttribute(OVERLAP_ATTRIBUTE) as BufferAttribute | undefined;
  if (current !== undefined && current.count === marks.length) {
    (current.array as Uint8Array).set(marks);
    current.needsUpdate = true;
    return;
  }
  geometry.setAttribute(OVERLAP_ATTRIBUTE, new BufferAttribute(marks, 1));
}

// 重なりの整理が入のとき、読んだノードから負けの点を除く(詳細設計 §72.10.5。AI のラベル付け・BIM・メッシュ化・タイル化メッシュ・プレートが使う)。
// 描かない点はこれらにも渡さない。除いても点の元の番号(indices)は保つので、ラベルの番号(元のノードの点の番号)と合う。
import { OVERLAP_MARK } from '../../shared/overlap-grid.ts';
import { type OverlapJudge, overlapPointMarks } from '../view/cloud-overlap.ts';
import type { FullResNode, FullResSource } from './full-res-reader.ts';

/** 判定が無い・負けが無ければ node をそのまま返す。あれば負けの点を位置・元の番号・元の色から除いた新しいノードを返す。 */
export function withoutOverlapLosers(node: FullResNode, source: Pick<FullResSource, 'id' | 'matrix'>, judge: OverlapJudge | null): FullResNode {
  if (judge === null) return node;
  const marks = overlapPointMarks(judge, source.id, source.matrix, node.positions, node.nodeMin);
  if (marks === null || !marks.includes(OVERLAP_MARK.drop)) return node;
  let kept = 0;
  for (const m of marks) if (m !== OVERLAP_MARK.drop) kept++;
  const positions = new Float32Array(kept * 3);
  const indices = new Uint32Array(kept);
  const hasColors = node.colors instanceof Uint8Array && node.colors.length === marks.length * 3;
  const colors = hasColors ? new Uint8Array(kept * 3) : null;
  let k = 0;
  for (let i = 0; i < marks.length; i++) {
    if (marks[i] === OVERLAP_MARK.drop) continue;
    for (let a = 0; a < 3; a++) {
      positions[k * 3 + a] = node.positions[i * 3 + a]!;
      if (colors !== null) colors[k * 3 + a] = node.colors![i * 3 + a]!;
    }
    indices[k] = node.indices === null ? i : node.indices[i]!;
    k++;
  }
  return { ...node, points: kept, positions, indices, colors: colors ?? node.colors };
}

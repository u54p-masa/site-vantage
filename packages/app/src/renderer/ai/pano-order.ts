// 対象のパノラマの並び(詳細設計 §15.10.2、機能設計 §14.6)。対象の列の先頭から始め、済んでいない最も近いものを次にする。
// 隣どうしで読む点の多くが重なり、ラベルの worker の点の保持を使い回せる。距離の等しいものは列の先のほうを採る。
import type { Vec3Tuple } from '../../shared/ai-api.ts';

/** 並べる対象の位置(サイト座標)。 */
export interface OrderTarget {
  readonly position: Vec3Tuple;
}

const distance2 = (a: Vec3Tuple, b: Vec3Tuple): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** 対象の列の番号を、写す順に並べて返す。 */
export function orderPanoramas(targets: readonly OrderTarget[]): number[] {
  if (targets.length === 0) return [];
  const left = new Set<number>();
  for (let i = 1; i < targets.length; i++) left.add(i);
  const out = [0];
  let at = targets[0]!.position;
  while (left.size > 0) {
    let best = -1;
    let bestD = Infinity;
    for (const i of left) {
      const d = distance2(at, targets[i]!.position);
      if (d < bestD) {
        best = i;
        bestD = d;
      }
    }
    left.delete(best);
    out.push(best);
    at = targets[best]!.position;
  }
  return out;
}

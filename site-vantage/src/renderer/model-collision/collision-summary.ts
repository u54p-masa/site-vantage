// 干渉チェックの結果の要約の行(詳細設計 §61.8、機能設計 §61.6)。文言は辞書 model3d.collision から組む。
import type { CollisionResult } from './collision-run.ts';

export type Translate = (key: string, params?: Record<string, unknown>) => string;

const n = (v: number): string => v.toLocaleString('en-US');

/** 箱の大きさ・読んだノードと点・処理の時間と、あれば読めないノード・間引きの行。 */
export function collisionSummaryLines(r: CollisionResult, t: Translate): string[] {
  const lines = [
    t('model3d.collision.boxSize', { x: r.size[0].toFixed(2), y: r.size[1].toFixed(2), z: r.size[2].toFixed(2) }),
    t('model3d.collision.readStats', { nodes: n(r.nodes), points: n(r.points) }),
    t('model3d.collision.elapsed', { seconds: (r.elapsedMs / 1000).toFixed(1) }),
  ];
  if (r.unreadable > 0) lines.push(t('model3d.collision.unreadable', { count: n(r.unreadable) }));
  if (r.sampled) lines.push(t('model3d.collision.sampled', { shown: n(r.shown.length / 3) }));
  return lines;
}

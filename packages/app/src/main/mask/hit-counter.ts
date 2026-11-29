// 数え上げの順(詳細設計 §73.12.2。bundle-editor の reader/hit-counter.ts を移し、地点を imageId にしたもの)。数え直しの要る区画の集合について、
// 各地点の「区画の中心との水平の距離の最小」の昇順に並べ、地点ごとに HitLedger に無い鍵の組を作る(写りそうな地点から先に数えて、行の数が早く埋まるようにする)。
// 区画の中心は core の volumeCorners の隅の x・y の平均(サイトの座標)。bundle-editor は shape の座標を使っていて、垂直・自由の区画で順が狂う(結果は同じ)。純粋。
import { volumeCorners, type Volume } from '../../shared/be-core.ts';
import type { HitLedger } from './hit-ledger.ts';

export interface CountPano {
  /** 地点の imageId。 */
  readonly imageId: number;
  /** サイト座標の位置(水平の距離は x・y だけで測る)。 */
  readonly position: readonly [number, number, number];
}

export interface CountVolume {
  /** maskShapeKey。 */
  readonly key: string;
  /** 中心(サイト座標の x・y。volumeCenter)。 */
  readonly center: readonly [number, number];
}

export interface CountItem {
  /** 地点の imageId。 */
  readonly pano: number;
  readonly keys: readonly string[];
}

/** 区画の中心: volumeCorners の隅(サイトの座標)の x・y の平均。 */
export function volumeCenter(volume: Volume): readonly [number, number] {
  const corners = volumeCorners(volume);
  let x = 0;
  let y = 0;
  for (const c of corners) {
    x += c[0];
    y += c[1];
  }
  return [x / corners.length, y / corners.length];
}

/**
 * 数える組を並べる。panos は数える地点(.nvr を持つ全地点。隠した地点を含む)。鍵ごとに数え終えた地点は除き、残りの無い地点は出さない。
 * 距離が等しい地点は panos の順のまま。
 */
export function countItems(panos: readonly CountPano[], volumes: readonly CountVolume[], ledger: Pick<HitLedger, 'has'>): CountItem[] {
  const byKey = new Map<string, CountVolume>();
  for (const v of volumes) if (!byKey.has(v.key)) byKey.set(v.key, v);
  const needed = [...byKey.values()].filter((v) => panos.some((p) => !ledger.has(p.imageId, v.key)));
  if (needed.length === 0) return [];
  const scored = panos.map((pano, order) => {
    const keys = needed.filter((v) => !ledger.has(pano.imageId, v.key)).map((v) => v.key);
    const distance = Math.min(...needed.map((v) => Math.hypot(pano.position[0] - v.center[0], pano.position[1] - v.center[1])));
    return { pano: pano.imageId, keys, distance, order };
  });
  return scored
    .filter((s) => s.keys.length > 0)
    .sort((a, b) => a.distance - b.distance || a.order - b.order)
    .map((s) => ({ pano: s.pano, keys: s.keys }));
}

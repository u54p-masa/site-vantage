// 数え上げの順(詳細設計 §4.28)。数え直しの要るボリュームの集合について、各地点の「ボリュームの中心との水平の距離の最小」の昇順に並べ、
// 地点ごとに HitLedger に無い鍵の組を作る(写りそうな地点から先に数えて、一覧の数が早く埋まるようにする)。純粋。
import type { Volume } from '@bundle-editor/core/geometry';
import type { HitLedger } from './hit-ledger.ts';

export interface CountPano {
  /** 地点の鍵。 */
  readonly key: string;
  /** サイト座標の位置(水平の距離は x・y だけで測る)。 */
  readonly position: readonly [number, number, number];
}

export interface CountVolume {
  /** volumeShapeKey。 */
  readonly key: string;
  /** 底面の中心(サイト座標の x・y)。 */
  readonly center: readonly [number, number];
}

export interface CountItem {
  readonly pano: string;
  readonly keys: readonly string[];
}

/** ボリュームの底面の中心(rect は中心、polygon は頂点の外接矩形の中心)。 */
export function volumeCenter(volume: Pick<Volume, 'shape'>): readonly [number, number] {
  const shape = volume.shape;
  if (shape.type === 'rect') return [shape.center[0], shape.center[1]];
  const xs = shape.points.map((p) => p[0]);
  const ys = shape.points.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/**
 * 数える組を並べる。panos は数える地点(nvr を持つ全地点。hidden を含む)。鍵ごとに数え終えた地点は除き、残りの無い地点は出さない。
 * 距離が等しい地点は panos の順のまま。
 */
export function countItems(panos: readonly CountPano[], volumes: readonly CountVolume[], ledger: Pick<HitLedger, 'has'>): CountItem[] {
  const byKey = new Map<string, CountVolume>();
  for (const v of volumes) if (!byKey.has(v.key)) byKey.set(v.key, v);
  const needed = [...byKey.values()].filter((v) => panos.some((p) => !ledger.has(p.key, v.key)));
  if (needed.length === 0) return [];
  const scored = panos.map((pano, order) => {
    const keys = needed.filter((v) => !ledger.has(pano.key, v.key)).map((v) => v.key);
    const distance = Math.min(...needed.map((v) => Math.hypot(pano.position[0] - v.center[0], pano.position[1] - v.center[1])));
    return { pano: pano.key, keys, distance, order };
  });
  return scored
    .filter((s) => s.keys.length > 0)
    .sort((a, b) => a.distance - b.distance || a.order - b.order)
    .map((s) => ({ pano: s.pano, keys: s.keys }));
}

// 干渉した点のクラスター分け・判定の帯・カメラ移動の距離の純関数(詳細設計 §61.13)。three も Angular も知らない。
// 移植元は origin/moha-devel-main の mmview2 `melco-shared/collision-math.ts`(clusterPoints・assignPointsToClusters・verdictKind・preferredViewingDistance)。
import type { Vec3 } from '../../shared/node-box.ts';

/** クラスター分けの升目(m。melco `clusterPoints` の既定)。 */
export const CLUSTER_VOXEL_M = 0.25;

/** 干渉した点のクラスター(結果の一覧の 1 行)。 */
export interface CollisionCluster {
  /** 点の多い順の 1 からの番号。 */
  readonly id: number;
  /** 重心(origin からの相対のサイト座標)。 */
  readonly centroid: Vec3;
  /** 所属する点の数。 */
  readonly count: number;
  /** 所属する点(origin からの相対のサイト座標。重ねたときの黄色の強調に使う)。 */
  readonly points: Float32Array;
}

/**
 * 干渉した点をクラスターに分ける(melco `clusterPoints` の写し)。升目(既定 0.25 m)に落とし、占有した升目を 26 近傍の連結成分でまとめる。
 * 点の多い順に並べ、id を 1 から振る。所属する点は連結成分そのもので決める(melco の `assignPointsToClusters` の最寄りの重心では割り当てない)。
 */
export function clusterPoints(positions: Float32Array, voxel = CLUSTER_VOXEL_M): CollisionCluster[] {
  const n = Math.floor(positions.length / 3);
  if (n === 0) return [];
  const key = (x: number, y: number, z: number): string => `${x},${y},${z}`;
  const cells = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = key(Math.round(positions[i * 3]! / voxel), Math.round(positions[i * 3 + 1]! / voxel), Math.round(positions[i * 3 + 2]! / voxel));
    const cell = cells.get(k);
    if (cell === undefined) cells.set(k, [i]);
    else cell.push(i);
  }
  const visited = new Set<string>();
  const groups: number[][] = [];
  for (const start of cells.keys()) {
    if (visited.has(start)) continue;
    visited.add(start);
    const queue = [start];
    const members: number[] = [];
    while (queue.length > 0) {
      const k = queue.pop()!;
      members.push(...cells.get(k)!);
      const [x, y, z] = k.split(',').map(Number) as [number, number, number];
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dz = -1; dz <= 1; dz++) {
            if (dx === 0 && dy === 0 && dz === 0) continue;
            const nk = key(x + dx, y + dy, z + dz);
            if (cells.has(nk) && !visited.has(nk)) {
              visited.add(nk);
              queue.push(nk);
            }
          }
    }
    groups.push(members);
  }
  groups.sort((a, b) => b.length - a.length);
  return groups.map((members, g) => {
    const points = new Float32Array(members.length * 3);
    let sx = 0;
    let sy = 0;
    let sz = 0;
    members.forEach((i, k) => {
      const x = positions[i * 3]!;
      const y = positions[i * 3 + 1]!;
      const z = positions[i * 3 + 2]!;
      points[k * 3] = x;
      points[k * 3 + 1] = y;
      points[k * 3 + 2] = z;
      sx += x;
      sy += y;
      sz += z;
    });
    return { id: g + 1, centroid: [sx / members.length, sy / members.length, sz / members.length] as Vec3, count: members.length, points };
  });
}

/** 判定の帯の種類(melco `verdictKind`)。 */
export type CollisionVerdict = 'hit' | 'incomplete' | 'ok';

/** 判定の帯の 3 種を決める(クラスターが 1 つでもあれば hit、0 で読めないノードがあれば incomplete、無ければ ok)。 */
export function verdictKind(clusterCount: number, unreadable: number): CollisionVerdict {
  if (clusterCount > 0) return 'hit';
  return unreadable > 0 ? 'incomplete' : 'ok';
}

/** 高精度の判定の帯の 1 行に要る結果の値。 */
export interface VerdictInput {
  readonly hits: number;
  readonly shown: Float32Array;
  readonly sampled: boolean;
  readonly unreadable: number;
  readonly clusters: readonly unknown[];
}

/**
 * 高精度の判定の帯の文(melco `showVerdict` の KS の分): hit は「干渉があり(N クラスター)」で、間引きの上限で打ち切ったら全数と描いた数を続ける(E-KAN-028)。
 * incomplete は「判定できた範囲では干渉なし」、ok は「干渉なし」。読めないノードの数は付記の行が出すので帯には続けない。t は辞書の引き、n は数の書式。
 */
export function verdictLine(r: VerdictInput, t: (key: string, params?: Record<string, string>) => string, n: (v: number) => string): string {
  const kind = verdictKind(r.clusters.length, r.unreadable);
  if (kind === 'incomplete') return t('model3d.collision.verdictIncomplete');
  if (kind === 'ok') return t('model3d.collision.verdictNone');
  const head = t('model3d.collision.verdictHit', { N: n(r.clusters.length) });
  return r.sampled ? `${head}${t('model3d.collision.verdictCapped', { total: n(r.hits), shown: n(r.shown.length / 3) })}` : head;
}

/** 見る距離の理想(melco `preferredViewingDistance`: モデルの外接球の半径 × 1.6 を 2.5〜10 m に収める。半径が読めなければ 2.5 m)。 */
export function preferredViewingDistance(radius: number | null): number {
  if (radius === null || !Number.isFinite(radius) || radius <= 0) return 2.5;
  return Math.min(10, Math.max(2.5, radius * 1.6));
}

/**
 * クラスターへ視点を移すときに収める球の半径(m)。今の向きのまま球を画角に収める視点の寄せ(fitSphere)は、縦の画角 60° で球の半径の 2 倍の距離へ寄るので、
 * 見る距離の理想の半分を渡す(重心から理想の距離に視点が来る)。
 */
export function clusterFocusRadius(modelRadius: number | null): number {
  return preferredViewingDistance(modelRadius) / 2;
}

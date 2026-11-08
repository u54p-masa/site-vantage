// 底面の高さマップとそのキャッシュ(詳細設計 §65.7)。three も Angular も知らない。
// 今の姿勢と尺度でのモデルの外接箱の xy を間隔の格子に切り、格子の中心ごとに外接箱の下から上向きのレイの最初の当たりの高さを、位置からの相対の z で持つ。
import type { Quat, ShapePort } from './contact.ts';
import { PHYSICS_FOOTPRINT_CELLS_MAX } from './physics-constants.ts';

export interface HeightMap {
  /** 格子の間隔(上限を超えて広げた後の値)。 */
  readonly spacing: number;
  /** 格子の最小の角(位置からの相対の xy)。 */
  readonly minX: number;
  readonly minY: number;
  readonly nx: number;
  readonly ny: number;
  /** 格子ごとの底の高さ(位置からの相対の z。当たらない格子は NaN。x が速く回る)。 */
  readonly heights: Float64Array;
  /** 足元の格子の最も低い高さ(足元が無ければ NaN)。 */
  readonly lowest: number;
  /**
   * 標本の最も低い高さ lowest − 外接箱の底(0 以上。足元が無ければ 0)。傾けたモデルの最も低い角・辺は格子の中心の標本の間に落ちるので、標本の最も低い高さより低い。
   * 落とし直し(§65.10)は lowest を支持 + クリアランスに置いたうえでこの分だけ上げ、本当の最も低い所を支持 + クリアランスに来させる。軸に平行な箱では 0。
   */
  readonly edgeDrop: number;
  /** 外接箱の高さ(z の幅)と位置からの相対の外接箱(xy)。 */
  readonly height: number;
  readonly box: { readonly min: readonly [number, number, number]; readonly max: readonly [number, number, number] };
}

/** 足元の 1 格子(位置からの相対)。 */
export interface FootCell {
  readonly x: number;
  readonly y: number;
  readonly h: number;
}

/** 間隔を格子の数の上限まで広げる。 */
export function fitSpacing(width: number, depth: number, spacing: number, cellsMax: number = PHYSICS_FOOTPRINT_CELLS_MAX): number {
  let s = spacing;
  const count = (v: number): number => Math.max(1, Math.ceil(width / v)) * Math.max(1, Math.ceil(depth / v));
  if (count(s) > cellsMax) s = Math.max(s, Math.sqrt((width * depth) / cellsMax));
  while (count(s) > cellsMax) s *= 1.01;
  return s;
}

/** 高さマップを作る(位置は 0 として問う)。 */
export function buildHeightMap(shape: ShapePort, quaternion: Quat, spacing: number, cellsMax: number = PHYSICS_FOOTPRINT_CELLS_MAX): HeightMap {
  const pose = { position: [0, 0, 0] as const, quaternion };
  const b = shape.bounds(pose);
  const w = b.max[0] - b.min[0];
  const d = b.max[1] - b.min[1];
  const s = fitSpacing(w, d, spacing, cellsMax);
  const nx = Math.max(1, Math.ceil(w / s));
  const ny = Math.max(1, Math.ceil(d / s));
  // 格子を外接箱の中心へ揃える(端の格子が箱からはみ出す分を両側へ分ける)。
  const minX = (b.min[0] + b.max[0]) / 2 - (nx * s) / 2;
  const minY = (b.min[1] + b.max[1]) / 2 - (ny * s) / 2;
  const heights = new Float64Array(nx * ny);
  const below = b.min[2] - Math.max(1e-3, (b.max[2] - b.min[2]) * 1e-3);
  let lowest = Infinity;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const z = shape.raycastUp(pose, [minX + (i + 0.5) * s, minY + (j + 0.5) * s, below]);
      const h = z === null ? Number.NaN : z;
      heights[i + nx * j] = h;
      if (h < lowest) lowest = h;
    }
  }
  return { spacing: s, minX, minY, nx, ny, heights, lowest: lowest === Infinity ? Number.NaN : lowest, edgeDrop: lowest === Infinity ? 0 : Math.max(0, lowest - b.min[2]), height: b.max[2] - b.min[2], box: { min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]] } };
}

/** 足元の格子(当たった格子)。 */
export function footCells(map: HeightMap): FootCell[] {
  const out: FootCell[] = [];
  for (let j = 0; j < map.ny; j++) {
    for (let i = 0; i < map.nx; i++) {
      const h = map.heights[i + map.nx * j]!;
      if (Number.isNaN(h)) continue;
      out.push({ x: map.minX + (i + 0.5) * map.spacing, y: map.minY + (j + 0.5) * map.spacing, h });
    }
  }
  return out;
}

/** 足元の下面: 足元の格子のうち、最も低い高さから stepHeight 以内のもの。 */
export function baseCells(map: HeightMap, stepHeight: number): FootCell[] {
  return footCells(map).filter((c) => c.h <= map.lowest + stepHeight);
}

/** モデルごとの高さマップのキャッシュ。鍵は形の鍵・クォータニオン・間隔(移動では作り直さない)。 */
export class HeightMapCache {
  readonly #maps = new Map<string, { readonly key: string; readonly map: HeightMap }>();

  get(id: string, shapeKey: string, shape: ShapePort, quaternion: Quat, spacing: number): HeightMap {
    const key = JSON.stringify([shapeKey, quaternion, spacing]);
    const hit = this.#maps.get(id);
    if (hit !== undefined && hit.key === key) return hit.map;
    const map = buildHeightMap(shape, quaternion, spacing);
    this.#maps.set(id, { key, map });
    return map;
  }

  delete(id: string): void {
    this.#maps.delete(id);
  }

  clear(): void {
    this.#maps.clear();
  }

  get size(): number {
    return this.#maps.size;
  }
}

// パノラマの先読みとタイルの並べ方(詳細設計 §43.5.1、機能設計 §43.4)。先読みの相手の選び・タイルの置き場の純関数と、先読みの絵の棚。
// WebGL と DOM を持たない(絵を作るのは app.config.ts の decodePanoImage、要求の段取りは PanoViewService)。
import type { Vec3Tuple } from '../../shared/ai-api.ts';

/** 先読みする件数。 */
export const PANO_PREFETCH_COUNT = 6;
/** 先読みする相手の今のパノラマからの距離の上限(m)。 */
export const PANO_PREFETCH_RADIUS_M = 30;
/** 先読みの同時の要求の数。 */
export const PANO_PREFETCH_LANES = 2;
/** 先読みの絵を持つ枚数。 */
export const PANO_PREFETCH_KEEP = 8;

interface Placed {
  readonly imageId: number;
  readonly position: Vec3Tuple;
}

/** current から radius 以内の(current と skip を除く)パノラマの画像 ID を近い順に count 件(距離が並べば画像 ID の小さい順)。 */
export function prefetchTargets(panos: readonly Placed[], current: Placed, skip: ReadonlySet<number>, count = PANO_PREFETCH_COUNT, radius = PANO_PREFETCH_RADIUS_M): number[] {
  const [cx, cy, cz] = current.position;
  return panos
    .filter((p) => p.imageId !== current.imageId && !skip.has(p.imageId))
    .map((p) => ({ id: p.imageId, d: Math.hypot(p.position[0] - cx, p.position[1] - cy, p.position[2] - cz) }))
    .filter((p) => p.d <= radius)
    .sort((a, b) => a.d - b.d || a.id - b.id)
    .slice(0, Math.max(0, count))
    .map((p) => p.id);
}

/** タイル m の置き場(列 = m mod columns、行 = m ÷ columns。左上から)。 */
export function tilePlace(m: number, columns: number, tileWidth: number, tileHeight: number): { readonly x: number; readonly y: number } {
  return { x: (m % columns) * tileWidth, y: Math.floor(m / columns) * tileHeight };
}

/** 先読みの絵の棚(画像 ID → 絵。keep 枚まで、古いものから close して捨てる)。 */
export class PanoShelf<T extends { close(): void }> {
  readonly #keep: number;
  readonly #items = new Map<number, T>();

  constructor(keep = PANO_PREFETCH_KEEP) {
    this.#keep = keep;
  }

  /** 置く(同じ ID があれば前のものを close して置き換え、新しいものとして後ろへ)。 */
  put(id: number, item: T): void {
    const old = this.#items.get(id);
    if (old !== undefined && old !== item) old.close();
    this.#items.delete(id);
    this.#items.set(id, item);
    while (this.#items.size > this.#keep) {
      const [k, v] = this.#items.entries().next().value as [number, T];
      this.#items.delete(k);
      v.close();
    }
  }

  /** 取り出して棚から外す(close しない。無ければ null)。 */
  take(id: number): T | null {
    const item = this.#items.get(id);
    if (item === undefined) return null;
    this.#items.delete(id);
    return item;
  }

  has(id: number): boolean {
    return this.#items.has(id);
  }

  /** 古い順の ID。 */
  ids(): number[] {
    return [...this.#items.keys()];
  }

  /** 全部 close して空にする。 */
  clear(): void {
    for (const v of this.#items.values()) v.close();
    this.#items.clear();
  }
}

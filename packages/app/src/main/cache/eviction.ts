// 書き込みの受け入れと追い出す記録の選定、上限の検査、推奨値、GB とバイトの換算(詳細設計 §8.5)。純関数だけを置く。
import { CACHE_LIMITS, type CacheKind, GB_BYTES, type PinShortage, gbToBytes } from '../../shared/cache-api.ts';

export interface EvictCandidate {
  readonly key: string;
  readonly length: number;
  readonly lastUsed: number;
  /** PIN を含む記録は追い出さない(見積もりの取り置きの中に数える)。 */
  readonly pinned: boolean;
}

export interface WritePlan {
  /** 書いてよいか。偽なら何も追い出さない。 */
  readonly fits: boolean;
  /** 書く前に消す記録(lastUsed の古い順)。 */
  readonly evict: string[];
}

/**
 * 普段使いの書き込みの受け入れ。PIN していない記録の合計 + incoming を「上限 − PIN の見積もりの合計」以下に保つ。
 * incoming 0 は上限の変更・PIN の解除・見積もりの増加の追い出し(収まらなくても消せる分は全部選ぶ)。
 */
export function planWrite(entries: Iterable<EvictCandidate>, limitBytes: number, pinnedEstimate: number, incoming: number): WritePlan {
  const budget = limitBytes - pinnedEstimate;
  const unpinned = [...entries].filter((e) => !e.pinned).sort((a, b) => a.lastUsed - b.lastUsed);
  let used = unpinned.reduce((sum, e) => sum + e.length, 0);
  if (incoming > 0 && incoming > budget) return { fits: false, evict: [] };
  const evict: string[] = [];
  for (const e of unpinned) {
    if (used + incoming <= budget) break;
    evict.push(e.key);
    used -= e.length;
  }
  const fits = used + incoming <= budget;
  // 全部消しても収まらない書き込みは書かないので、何も消さない。
  return { fits, evict: fits || incoming === 0 ? evict : [] };
}

/** 上限(GB)が PIN の見積もりの合計を下回らないか。 */
export function limitCovers(limitGb: number, pinnedEstimate: number, gbBytes = GB_BYTES): boolean {
  return gbToBytes(limitGb, gbBytes) >= pinnedEstimate;
}

/** 推奨値(今回を含む PIN の合計 + 余白)と、それ以上で最小の選択肢(無ければ null)。 */
export function recommend(kind: CacheKind, totalPinned: number, gbBytes = GB_BYTES): { readonly recommendedBytes: number; readonly recommendedGb: number | null } {
  const recommendedBytes = totalPinned + gbToBytes(CACHE_LIMITS[kind].marginGb, gbBytes);
  const option = CACHE_LIMITS[kind].options.find((gb) => gbToBytes(gb, gbBytes) >= recommendedBytes);
  return { recommendedBytes, recommendedGb: option ?? null };
}

/** PIN の容量の検査: 見積もり ≦ 上限 − 他の PIN の見積もりの合計。収まれば null。 */
export function checkPinCapacity(kind: CacheKind, limitBytes: number, otherPinned: number, estimate: number, gbBytes = GB_BYTES): PinShortage | null {
  const availableBytes = Math.max(0, limitBytes - otherPinned);
  if (estimate <= availableBytes) return null;
  return { neededBytes: estimate, availableBytes, ...recommend(kind, otherPinned + estimate, gbBytes) };
}

/** 空きの検査: 取得の残り(見積もり − すでにある記録)≦ 空き。 */
export function hasFreeSpace(estimate: number, existingBytes: number, freeBytes: number): boolean {
  return Math.max(0, estimate - existingBytes) <= freeBytes;
}

/** 起動時の引き上げ先: PIN の合計以上で最小の選択肢(最大でも足りなければ最大)。 */
export function raisedLimit(kind: CacheKind, pinnedEstimate: number, gbBytes = GB_BYTES): number {
  const options = CACHE_LIMITS[kind].options;
  return options.find((gb) => gbToBytes(gb, gbBytes) >= pinnedEstimate) ?? options[options.length - 1]!;
}

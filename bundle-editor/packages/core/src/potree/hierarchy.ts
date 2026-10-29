// hierarchy.bin の解析と書き換え(詳細設計 §2.4・§4.5)。1 記録 22 バイト(little-endian):
// 0 type(下位 4 ビットが種類、上位 4 ビットは保つ)・1 childMask・2 pointCount(u32)・6 offset(u64)・14 size(u64)。

export const HIERARCHY_RECORD_SIZE = 22;

/** type の下位 4 ビットの種類。 */
export const NODE_KIND = { NORMAL: 0, LEAF: 1, PROXY: 2 } as const;

export type NodeKind = (typeof NODE_KIND)[keyof typeof NODE_KIND];

/** 実ノード(offset・size は octree.bin の中の圧縮済みのバイト列の範囲)。 */
export interface HierarchyNode {
  readonly name: string;
  /** 記録の hierarchy.bin の中のバイト位置。 */
  readonly recordOffset: number;
  /** type のバイトそのもの。 */
  readonly typeByte: number;
  readonly kind: NodeKind;
  readonly childMask: number;
  readonly pointCount: number;
  readonly offset: number;
  readonly size: number;
}

/** プロキシ(offset・size は hierarchy.bin の中の別チャンクを指す)。 */
export interface HierarchyProxy {
  readonly name: string;
  readonly recordOffset: number;
  readonly typeByte: number;
  readonly childMask: number;
  readonly pointCount: number;
  readonly chunkOffset: number;
  readonly chunkSize: number;
}

export interface ParsedHierarchy {
  /** 実ノード(記録の hierarchy.bin の中の位置の順)。 */
  readonly nodes: readonly HierarchyNode[];
  readonly proxies: readonly HierarchyProxy[];
}

/** 実ノードの新しい値。 */
export interface NodeUpdate {
  readonly pointCount: number;
  readonly offset: number;
  readonly size: number;
}

/**
 * 解析する。チャンクは先頭(0 から firstChunkSize)から始まり、記録はチャンクの根から幅優先、子の名前は親の名前 + ビット番号。
 * firstChunkSize が 22 の倍数でない・hierarchy.bin を超える、チャンクの範囲が超える、同じチャンクを 2 度指すときは POTREE_FORMAT。
 */
export function parseHierarchy(bytes: Uint8Array, firstChunkSize: number): ParsedHierarchy {
  throw new Error('未実装: parseHierarchy');
}

/**
 * 元の Buffer の写しに、実ノードの pointCount・offset・size を書き直す(updates は実ノードの名前で引く。無い名前は元のまま)。
 * プロキシは offset・size を変えず、pointCount を同じ名前の実ノードの新しい値に合わせる。type と childMask は触らない。
 */
export function rewriteHierarchy(
  bytes: Uint8Array,
  parsed: ParsedHierarchy,
  updates: ReadonlyMap<string, NodeUpdate>,
): Buffer {
  throw new Error('未実装: rewriteHierarchy');
}

// hierarchy.bin の解析と書き換え(詳細設計 §2.4・§4.5)。1 記録 22 バイト(little-endian):
// 0 type(下位 4 ビットが種類、上位 4 ビットは保つ)・1 childMask・2 pointCount(u32)・6 offset(u64)・14 size(u64)。

import { BundleEditorError, ERROR_CODES } from '../errors.ts';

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
  if (
    !Number.isInteger(firstChunkSize) ||
    firstChunkSize <= 0 ||
    firstChunkSize % HIERARCHY_RECORD_SIZE !== 0 ||
    firstChunkSize > bytes.length
  ) {
    throw formatError('firstChunkSize');
  }
  const nodes: HierarchyNode[] = [];
  const proxies: HierarchyProxy[] = [];
  const seenChunks = new Set<number>([0]);
  // チャンクは見つけた順に処理する(並びは最後に記録の位置で整える)。
  const chunks: { name: string; offset: number; size: number }[] = [{ name: 'r', offset: 0, size: firstChunkSize }];
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c]!;
    const count = chunk.size / HIERARCHY_RECORD_SIZE;
    // チャンクの根から幅優先。names[i] はチャンクの i 番目の記録の名前。
    const names: string[] = [chunk.name];
    for (let i = 0; i < names.length; i++) {
      const recordOffset = chunk.offset + i * HIERARCHY_RECORD_SIZE;
      const name = names[i]!;
      const r = readRecord(bytes, recordOffset);
      const kind = r.typeByte & 0x0f;
      if (kind === NODE_KIND.PROXY) {
        // チャンクの根がプロキシだと実ノードに行き着かない。
        if (i === 0) throw formatError('chunk');
        // 指す先のチャンクが hierarchy.bin を超える・記録の倍数でない・同じチャンクを 2 度指す。
        if (r.size <= 0 || r.size % HIERARCHY_RECORD_SIZE !== 0 || r.offset + r.size > bytes.length) {
          throw formatError('chunk');
        }
        if (seenChunks.has(r.offset)) throw formatError('chunk');
        seenChunks.add(r.offset);
        chunks.push({ name, offset: r.offset, size: r.size });
        proxies.push({
          name,
          recordOffset,
          typeByte: r.typeByte,
          childMask: r.childMask,
          pointCount: r.pointCount,
          chunkOffset: r.offset,
          chunkSize: r.size,
        });
        continue;
      }
      if (kind !== NODE_KIND.NORMAL && kind !== NODE_KIND.LEAF) throw formatError('type');
      nodes.push({
        name,
        recordOffset,
        typeByte: r.typeByte,
        kind,
        childMask: r.childMask,
        pointCount: r.pointCount,
        offset: r.offset,
        size: r.size,
      });
      for (let bit = 0; bit < 8; bit++) {
        if ((r.childMask >>> bit) & 1) names.push(name + bit);
      }
      // 子の記録がチャンクに収まらない。
      if (names.length > count) throw formatError('chunk');
    }
  }
  nodes.sort((a, b) => a.recordOffset - b.recordOffset);
  proxies.sort((a, b) => a.recordOffset - b.recordOffset);
  return { nodes, proxies };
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
  const out = Buffer.from(bytes);
  for (const n of parsed.nodes) {
    const u = updates.get(n.name);
    if (u === undefined) continue;
    out.writeUInt32LE(u.pointCount, n.recordOffset + 2);
    writeU64(out, n.recordOffset + 6, u.offset);
    writeU64(out, n.recordOffset + 14, u.size);
  }
  for (const p of parsed.proxies) {
    const u = updates.get(p.name);
    if (u === undefined) continue;
    out.writeUInt32LE(u.pointCount, p.recordOffset + 2);
  }
  return out;
}

interface RawRecord {
  readonly typeByte: number;
  readonly childMask: number;
  readonly pointCount: number;
  readonly offset: number;
  readonly size: number;
}

function readRecord(bytes: Uint8Array, at: number): RawRecord {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    typeByte: view.getUint8(at),
    childMask: view.getUint8(at + 1),
    pointCount: view.getUint32(at + 2, true),
    offset: readU64(view, at + 6),
    size: readU64(view, at + 14),
  };
}

/** u64 little-endian を number で読む(2^53 を超える値は octree.bin・hierarchy.bin の範囲の検査で弾かれる)。 */
function readU64(view: DataView, at: number): number {
  return view.getUint32(at, true) + view.getUint32(at + 4, true) * 0x100000000;
}

function writeU64(buf: Buffer, at: number, value: number): void {
  buf.writeUInt32LE(value % 0x100000000, at);
  buf.writeUInt32LE(Math.floor(value / 0x100000000), at + 4);
}

function formatError(reason: string): BundleEditorError {
  return new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry: '', reason });
}

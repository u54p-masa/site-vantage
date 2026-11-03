// hierarchy.bin の塊 1 つを読む純関数(詳細設計 §5.4)。レコードは 22 バイトで type(1) childMask(1) pointCount(u32) offset(u64) size(u64)。
// 下位 4 bit が種別(0 通常・1 葉・2 PROXY)、可視性の階層では上位 4 bit が 0 部分可視・1 全可視・2 全不可視。レンダラの worker とメインの PIN の走査(詳細設計 §8.1)が同じ読み手を使う。
// proxy は後続の塊へ辿らず、結果に分けて返す(選択が当たったときに読む)。

export const HIERARCHY_RECORD_BYTES = 22;
const TYPE_PROXY = 2;

export const VISIBILITY_PARTIAL = 0;
export const VISIBILITY_FULL = 1;
export const VISIBILITY_NONE = 2;

export interface HierarchyNode {
  readonly name: string;
  readonly points: number;
  /** MAX_SAFE_INTEGER を超える範囲は null(木に残し、読むときに invalid にする)。 */
  readonly offset: number | null;
  readonly size: number | null;
  /** 可視性の階層のときだけ。 */
  readonly visibility?: number;
}

export interface HierarchyProxy {
  readonly name: string;
  readonly offset: number | null;
  readonly size: number | null;
}

export interface HierarchyChunk {
  readonly nodes: HierarchyNode[];
  readonly proxies: HierarchyProxy[];
}

const safeNumber = (v: bigint): number | null => (v > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(v));

/** 塊を読む。レコードは幅優先の順で並ぶので、子を列へ積みながら読み進める。 */
export function readHierarchyChunk(bytes: Uint8Array, rootName: string, decodeVisibility: boolean): HierarchyChunk {
  // 長さが契約に合わない塊は部分的な結果を返さず失敗にする(worker の応答で invalid になる)。
  if (bytes.byteLength === 0 || bytes.byteLength % HIERARCHY_RECORD_BYTES !== 0) throw new Error('invalid hierarchy chunk');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records = bytes.byteLength / HIERARCHY_RECORD_BYTES;
  const out: HierarchyChunk = { nodes: [], proxies: [] };
  const pending: string[] = [rootName];
  for (let i = 0; i < records && i < pending.length; i++) {
    const name = pending[i]!;
    const base = i * HIERARCHY_RECORD_BYTES;
    const typeByte = view.getUint8(base);
    const childMask = view.getUint8(base + 1);
    const points = view.getUint32(base + 2, true);
    const offset = safeNumber(view.getBigUint64(base + 6, true));
    const size = safeNumber(view.getBigUint64(base + 14, true));
    if ((typeByte & 0x0f) === TYPE_PROXY) {
      out.proxies.push({ name, offset, size });
      continue;
    }
    out.nodes.push(decodeVisibility ? { name, points, offset, size, visibility: (typeByte >> 4) & 0x0f } : { name, points, offset, size });
    for (let child = 0; child < 8; child++) if (childMask & (1 << child)) pending.push(`${name}${child}`);
  }
  if (pending.length > records) throw new Error('invalid hierarchy chunk');
  return out;
}

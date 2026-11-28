// hierarchy.bin の塊を組み立てる試験の共通(22 バイトのレコード。詳細設計 §5.4)。
export type HierarchyRow = readonly [type: number, childMask: number, points: number, offset: number | bigint, size: number | bigint];

export const NORMAL = 0;
export const LEAF = 1;
export const PROXY = 2;

/** 22 バイトのレコード列。 */
export function records(rows: readonly HierarchyRow[]): Uint8Array {
  const buf = new Uint8Array(rows.length * 22);
  const v = new DataView(buf.buffer);
  rows.forEach(([type, mask, points, offset, size], i) => {
    v.setUint8(i * 22, type);
    v.setUint8(i * 22 + 1, mask);
    v.setUint32(i * 22 + 2, points, true);
    v.setBigUint64(i * 22 + 6, BigInt(offset), true);
    v.setBigUint64(i * 22 + 14, BigInt(size), true);
  });
  return buf;
}

// shared/overlap-table.ts(詳細設計 §74.1.2。test-unit/overlap.yml の UT-9741)。WinnerTable の移した試験は test/main/bundle/overlap-counts.test.ts の UT-9716・UT-9717・UT-9721。
import { describe, expect, it } from 'vitest';
import { WinnerTable, plainWinnerWire, type WinnerTableWire } from '../../src/shared/overlap-table.ts';

/** 表の全部の組。 */
function entriesOf(table: WinnerTable): Map<number, number> {
  const out = new Map<number, number>();
  table.forEach((cell, winner) => out.set(cell, winner));
  return out;
}

/** wire のどの配列の置き場も SharedArrayBuffer か。 */
const sharedOf = (wire: WinnerTableWire): boolean[] => [wire.keys, wire.values, wire.heights, ...wire.survivors.map((s) => s.keys)].map((a) => a.buffer instanceof SharedArrayBuffer);

describe('UT-9741 plainWinnerWire はどの配列も普通の ArrayBuffer の写しにし、写しから作った表は元と同じ', () => {
  const pairs = Array.from({ length: 300 }, (_, i) => [i * 65536 + 7, (i % 254) + 1, (i * 37) >>> 0] as const);
  it('UT-9741 置き場が SharedArrayBuffer でなく、元と equals で中身が一致する', () => {
    const table = WinnerTable.build(pairs, [[1, [7, 65543]], [4, [0]]]);
    expect(sharedOf(table.wire)).toEqual([true, true, true, true, true]);
    const plain = plainWinnerWire(table.wire);
    expect(sharedOf(plain)).toEqual([false, false, false, false, false]);
    const again = new WinnerTable(plain);
    expect(again.equals(table)).toBe(true);
    expect(table.equals(again)).toBe(true);
    expect(entriesOf(again)).toEqual(entriesOf(table));
    expect([plain.size, again.size, again.keeps(1, 65543), again.keeps(4, 0), again.keeps(4, 7)]).toEqual([300, 300, true, true, false]);
    // 高さのビットは 0 でない升でも写る(升 7 は 0 なので、表に無い升と見分けられない。全部の升を見る)。
    expect(again.heightsAt(65543)).toBe(37);
    for (const [cell, , bits] of pairs) expect(again.heightsAt(cell)).toBe(bits);
    expect(plain.survivors.map((s) => [s.position, s.size])).toEqual([[1, 2], [4, 1]]);
  });
  it('UT-9741 写しなので元の配列と置き場を共有せず、枠の数(長さ)は同じ', () => {
    const table = WinnerTable.build(pairs);
    const plain = plainWinnerWire(table.wire);
    expect(plain.keys).not.toBe(table.wire.keys);
    expect(plain.keys.buffer).not.toBe(table.wire.keys.buffer);
    expect([plain.keys.length, plain.values.length, plain.heights.length]).toEqual([table.wire.keys.length, table.wire.values.length, table.wire.heights.length]);
    expect(Array.from(plain.keys)).toEqual(Array.from(table.wire.keys));
  });
  it('UT-9741 普通の ArrayBuffer の wire はそのまま structuredClone でき、作り直しても同じ', () => {
    const plain = plainWinnerWire(WinnerTable.build([[3, 2, 5]]).wire);
    const again = new WinnerTable(structuredClone(plain));
    expect([again.get(3), again.heightsAt(3), again.size]).toEqual([2, 5, 1]);
  });
});

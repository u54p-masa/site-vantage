// 簡易物理の索引の鍵の重なりの整理の要約(詳細設計 §65.5.1。単体試験仕様 test-unit/model-physics-7.yml)。表と格子の中身だけで決まり、世代・表の作りの順に依らないことを見る。
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { overlapKeyBytes, overlapKeyDigest } from '../../../src/renderer/physics/overlap-key.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import { planOverlapGrid, type OverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';

const GRID = planOverlapGrid([{ min: [0, 0, 0], max: [8, 8, 8] }], 4)!;
const ENTRIES: [number, number, number][] = [
  [13, 2, 0xff],
  [0, 1, 0xffff_ffff],
  [5, 2, 3],
];
const SURVIVORS: [number, number[]][] = [
  [0, [7, 2]],
  [1, [4]],
];
const judge = (over: { generation?: number; grid?: OverlapGrid; entries?: [number, number, number][]; survivors?: [number, number[]][] } = {}): OverlapJudge => ({
  generation: over.generation ?? 1,
  grid: over.grid ?? GRID,
  table: WinnerTable.build(over.entries ?? ENTRIES, over.survivors ?? SURVIVORS),
});
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const sha256 = async (bytes: Uint8Array): Promise<string> => createHash('sha256').update(bytes).digest('hex');

describe('UT-9922 overlapKeyBytes は表(勝ち・高さ・残す格子)と格子の中身だけで決まり、世代と表の作りの順に依らない', () => {
  it('a. 世代・表の項目の順・残す格子の順が違っても同じバイト列', () => {
    const a = hex(overlapKeyBytes(judge()));
    expect(hex(overlapKeyBytes(judge({ generation: 9 })))).toBe(a);
    expect(hex(overlapKeyBytes(judge({ entries: [...ENTRIES].reverse() })))).toBe(a);
    expect(hex(overlapKeyBytes(judge({ survivors: [[1, [4]], [0, [2, 7]]] })))).toBe(a);
  });
  it('b. 勝ち・高さ・升・残す格子・残す格子の持ち主・格子の間隔・原点・階が 1 つ違えば別のバイト列', () => {
    const a = hex(overlapKeyBytes(judge()));
    const others = [
      judge({ entries: [[13, 1, 0xff], ENTRIES[1]!, ENTRIES[2]!] }),
      judge({ entries: [[13, 2, 0xfe], ENTRIES[1]!, ENTRIES[2]!] }),
      judge({ entries: [[14, 2, 0xff], ENTRIES[1]!, ENTRIES[2]!] }),
      judge({ entries: ENTRIES.slice(0, 2) }),
      judge({ survivors: [[0, [7, 3]], [1, [4]]] }),
      judge({ survivors: [[0, [7, 2]], [2, [4]]] }),
      judge({ survivors: [[0, [7, 2]]] }),
      judge({ grid: { ...GRID, interval: 8 } }),
      judge({ grid: { ...GRID, origin: [0, 0, 0.5] } }),
      judge({ grid: { ...GRID, floors: [{ zMin: -Infinity, zMax: Infinity, polygon: [] }] } }),
      judge({ grid: { ...GRID, floors: [{ zMin: 0, zMax: 3, polygon: [] }] } }),
    ].map((j) => hex(overlapKeyBytes(j)));
    for (const o of others) expect(o).not.toBe(a);
    expect(new Set(others).size).toBe(others.length);
  });
});

describe('UT-9923 overlapKeyDigest は判定が null なら null、あれば overlapKeyBytes の SHA-256 の 16 進', () => {
  it('a. null は null で、ハッシュを呼ばない', async () => {
    const h = vi.fn(sha256);
    expect(await overlapKeyDigest(null, h)).toBeNull();
    expect(h).not.toHaveBeenCalled();
  });
  it('b. 判定は 64 字の 16 進で、世代だけが違えば同じ、表が違えば別', async () => {
    const d = await overlapKeyDigest(judge(), sha256);
    expect(d).toMatch(/^[0-9a-f]{64}$/);
    expect(d).toBe(createHash('sha256').update(overlapKeyBytes(judge())).digest('hex'));
    expect(await overlapKeyDigest(judge({ generation: 5 }), sha256)).toBe(d);
    expect(await overlapKeyDigest(judge({ entries: ENTRIES.slice(1) }), sha256)).not.toBe(d);
  });
});

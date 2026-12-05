// shared/overlap-api.ts の形の確かめ(詳細設計 §74.3.2。test-unit/overlap.yml の UT-9759、overlap-2.yml の UT-9983)。main は読み取りプロセスから届いた表をここで確かめ、合わなければ捨てる。
import { describe, expect, it } from 'vitest';
import { OVERLAP_TABLE_MAX_SLOTS, isOverlapEvent, isReaderOverlapProgress, parseOverlapTableView } from '../../src/shared/overlap-api.ts';
import { planOverlapGrid } from '../../src/shared/overlap-grid.ts';
import { WinnerTable, plainWinnerWire } from '../../src/shared/overlap-table.ts';

/** 正しい表(格子は階 2 つ、残す格子のあるデータセット 1 つ)。 */
function validView(): Record<string, unknown> {
  const table = plainWinnerWire(WinnerTable.build([[3, 1, 5], [70, 2]], [[1, [7, 9]]]).wire);
  return {
    generation: 4,
    grid: { origin: [0, -1, 2.5], interval: 0.05, dims: [10, 20, 2], floors: [{ zMin: 0, zMax: 3, polygon: [[0, 0], [1, 0], [1, 1]] }, { zMin: 3, zMax: 6, polygon: [] }] },
    table: { ...table, survivors: table.survivors.map((s) => ({ ...s })) },
  };
}

type Edit = (v: Record<string, unknown>) => void;
const grid = (v: Record<string, unknown>): Record<string, unknown> => v['grid'] as Record<string, unknown>;
const table = (v: Record<string, unknown>): Record<string, unknown> => v['table'] as Record<string, unknown>;

describe('UT-9759 parseOverlapTableView は形の合う表だけを受け、合わない表を null にする(詳細設計 §74.3.2)', () => {
  it('a 正しい表は受け、知らない項目を落とした写しを返す。返した表から WinnerTable を作れる。階の無い格子も受ける', () => {
    const v = validView();
    const got = parseOverlapTableView({ ...v, extra: 1 });
    expect(got).not.toBeNull();
    expect(Object.keys(got!).sort()).toEqual(['generation', 'grid', 'table']);
    expect(got!.generation).toBe(4);
    expect(got!.grid.dims).toEqual([10, 20, 2]);
    expect(got!.grid.floors).toHaveLength(2);
    const t = new WinnerTable(got!.table);
    expect([t.get(3), t.get(70), t.get(4), t.keeps(1, 7), t.keeps(1, 8)]).toEqual([1, 2, 0, true, false]);
    const { floors: _drop, ...plain } = grid(v);
    expect(parseOverlapTableView({ ...v, grid: { ...plain, dims: [10, 20, 30] } })?.grid.floors).toBeUndefined();
  });

  it.each<[string, Edit]>([
    ['表でない', (v) => void (v['table'] = null)],
    ['世代が負', (v) => void (v['generation'] = -1)],
    ['世代が整数でない', (v) => void (v['generation'] = 1.5)],
    ['keys の長さが 2 のべき乗でない', (v) => void (table(v)['keys'] = new Uint32Array(24))],
    ['keys の長さが 16 未満', (v) => void (table(v)['keys'] = new Uint32Array(8))],
    ['keys が Uint32Array でない', (v) => void (table(v)['keys'] = Array.from(table(v)['keys'] as Uint32Array))],
    ['values の長さが keys と違う', (v) => void (table(v)['values'] = new Uint8Array((table(v)['keys'] as Uint32Array).length * 2))],
    ['values が Uint8Array でない', (v) => void (table(v)['values'] = new Uint32Array((table(v)['keys'] as Uint32Array).length))],
    ['heights の長さが keys と違う', (v) => void (table(v)['heights'] = new Uint32Array(1))],
    ['size が keys の半分を越える', (v) => void (table(v)['size'] = (table(v)['keys'] as Uint32Array).length / 2 + 1)],
    ['size が入っている数と違う', (v) => void (table(v)['size'] = 1)],
    ['空きの無い keys(引くと終わらない)', (v) => {
      const keys = new Uint32Array(16).fill(1);
      Object.assign(table(v), { keys, values: new Uint8Array(16), heights: new Uint32Array(16), size: 8, survivors: [] });
    }],
    ['残す格子の keys の長さが 2 のべき乗でない', (v) => void ((table(v)['survivors'] as Record<string, unknown>[])[0]!['keys'] = new Uint32Array(20))],
    ['残す格子の size が入っている数と違う', (v) => void ((table(v)['survivors'] as Record<string, unknown>[])[0]!['size'] = 3)],
    ['残す格子の位置が整数でない', (v) => void ((table(v)['survivors'] as Record<string, unknown>[])[0]!['position'] = 'a')],
    ['残す格子が配列でない', (v) => void (table(v)['survivors'] = {})],
    ['格子の dims が 0', (v) => void (grid(v)['dims'] = [10, 0, 2])],
    ['格子の dims が整数でない', (v) => void (grid(v)['dims'] = [10, 2.5, 2])],
    ['格子の dims の積が上限を越える', (v) => void (grid(v)['dims'] = [65536, 65536, 2])],
    ['格子の dims が 3 つでない', (v) => void (grid(v)['dims'] = [10, 20])],
    ['格子の interval が 0', (v) => void (grid(v)['interval'] = 0)],
    ['格子の origin が有限でない', (v) => void (grid(v)['origin'] = [0, Number.NaN, 0])],
    ['階の多角形が数の組でない', (v) => void (grid(v)['floors'] = [{ zMin: 0, zMax: 3, polygon: [[0, 'x']] }])],
    ['階の多角形の組が 2 つでない', (v) => void (grid(v)['floors'] = [{ zMin: 0, zMax: 3, polygon: [[0, 1, 2]] }])],
    ['階の高さが数でない', (v) => void (grid(v)['floors'] = [{ zMin: '0', zMax: 3, polygon: [] }])],
    ['階が配列でない', (v) => void (grid(v)['floors'] = { zMin: 0 })],
  ])('b %s は null', (_name, edit) => {
    const v = validView();
    edit(v);
    expect(parseOverlapTableView(v)).toBeNull();
  });

  it('c 枠の数が OVERLAP_TABLE_MAX_SLOTS を越える keys は、中を見ずに null', () => {
    const v = validView();
    const keys = new Uint32Array(16);
    // 本物の 2 ** 27 枠は 512 MB なので、長さだけを大きく見せる。
    Object.defineProperty(keys, 'length', { value: OVERLAP_TABLE_MAX_SLOTS * 2 });
    table(v)['keys'] = keys;
    expect(parseOverlapTableView(v)).toBeNull();
    expect(parseOverlapTableView(null)).toBeNull();
    expect(parseOverlapTableView([])).toBeNull();
  });

  it('d isOverlapEvent は知らせの形だけを受ける', () => {
    const e = { handle: 3, generation: 2, state: 'counting', percent: 37, levelsDone: 2, levelsTotal: 5 };
    expect(isOverlapEvent(e)).toBe(true);
    for (const state of ['preparing', 'done', 'stopped', 'tooMany']) expect(isOverlapEvent({ ...e, state })).toBe(true);
    expect(isOverlapEvent({ ...e, state: 'other' })).toBe(false);
    expect(isOverlapEvent({ ...e, percent: 101 })).toBe(false);
    expect(isOverlapEvent({ ...e, handle: -1 })).toBe(false);
    expect(isOverlapEvent({ ...e, generation: 0.5 })).toBe(false);
    expect(isOverlapEvent({ ...e, levelsTotal: undefined })).toBe(false);
    expect(isOverlapEvent(null)).toBe(false);
  });
});

describe('UT-9983 四角柱の格子は dims[2] と階の数が合うものだけを受け、階の無い bundle の格子(高さが無限の 1 段)も受ける。isReaderOverlapProgress は形の分からない値も確かめる(詳細設計 §74.3.2)', () => {
  it('a dims[2] と階の数が違えば null', () => {
    for (const nz of [1, 3]) {
      const v = validView();
      grid(v)['dims'] = [10, 20, nz];
      expect(parseOverlapTableView(v)).toBeNull();
    }
  });
  it('b planOverlapGrid が階の無い bundle で作る格子(zMin −∞・zMax +∞ の 1 段)は受ける。NaN の高さは null', () => {
    const planned = planOverlapGrid([{ min: [0, 0, 0], max: [1, 1, 1] }], 0.05, []);
    const v = validView();
    // 読み取りプロセス・worker・IPC はどれも structured clone で運ぶ。±∞ の高さが運んだ後も残ることを押さえる。
    v['grid'] = structuredClone(planned);
    expect(parseOverlapTableView(v)?.grid.floors).toEqual([{ zMin: -Infinity, zMax: Infinity, polygon: [] }]);
    for (const f of [{ zMin: Number.NaN, zMax: 1 }, { zMin: 0, zMax: Number.NaN }]) {
      grid(v)['floors'] = [{ ...f, polygon: [] }];
      expect(parseOverlapTableView(v)).toBeNull();
    }
  });
  it('c isReaderOverlapProgress は表のほかの値の形を確かめ、記録でない値では投げずに偽', () => {
    const m = { t: 'overlap', generation: 1, state: 'counting', percent: 10, levelsDone: 0, levelsTotal: 3, table: null };
    expect(isReaderOverlapProgress(m)).toBe(true);
    expect(isReaderOverlapProgress({ ...m, state: 'x' })).toBe(false);
    expect(isReaderOverlapProgress({ ...m, percent: -1 })).toBe(false);
    expect(isReaderOverlapProgress({ ...m, levelsDone: 1.5 })).toBe(false);
    expect(isReaderOverlapProgress(null)).toBe(false);
    expect(isReaderOverlapProgress('overlap')).toBe(false);
  });
});

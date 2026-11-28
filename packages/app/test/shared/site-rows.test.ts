// shared/site-rows.ts(詳細設計 §12.1・§12.2.3・§10.2.2)。サイトごとの保存の行の列への操作。
import { describe, expect, it, vi } from 'vitest';
import { MAX_SITE_ROWS, filterSiteRows, findSiteRow, putSiteRow, readSiteRows, removeSiteRow, type SiteRowKey } from '../../src/shared/site-rows.ts';

interface Row extends SiteRowKey {
  readonly v: number;
}

const row = (instanceId: string, siteId: number, v = 0): Row => ({ instanceId, siteId, v });
const keys = (rows: readonly SiteRowKey[]): string[] => rows.map((r) => `${r.instanceId}/${r.siteId}`);
const parseV = (key: SiteRowKey, r: Readonly<Record<string, unknown>>): Row | null => (typeof r['v'] === 'number' ? { ...key, v: r['v'] } : null);
const many = (n: number): Row[] => Array.from({ length: n }, (_, i) => row('A', i));

describe('UT-1040 行の列への書き込みは同じ組を除いて末尾へ足し、500 行を超えたら先頭から捨てる', () => {
  it('a. 同じ組を書く b. 新しい組を書く', () => {
    const rows = [row('A', 1), row('A', 2), row('B', 1)];
    const copy = structuredClone(rows);
    const a = putSiteRow(rows, row('A', 1, 9));
    expect(keys(a)).toEqual(['A/2', 'B/1', 'A/1']);
    expect(a[2]!.v).toBe(9);
    expect(keys(putSiteRow(rows, row('C', 5)))).toEqual(['A/1', 'A/2', 'B/1', 'C/5']);
    expect(rows).toEqual(copy);
  });
  it('c. 500 行に新しい組 d. 499 行に新しい組 e. 500 行にある組', () => {
    expect(MAX_SITE_ROWS).toBe(500);
    const c = putSiteRow(many(500), row('B', 1));
    expect(c).toHaveLength(500);
    expect(keys(c)[0]).toBe('A/1');
    expect(keys(c).at(-1)).toBe('B/1');
    const d = putSiteRow(many(499), row('B', 1));
    expect(d).toHaveLength(500);
    expect(keys(d)[0]).toBe('A/0');
    const full = many(500);
    const e = putSiteRow(full, row('A', 10, 7));
    expect(e).toHaveLength(500);
    expect(keys(e).at(-1)).toBe('A/10');
    expect(new Set(keys(e))).toEqual(new Set(keys(full)));
    expect(full).toHaveLength(500);
  });
});

describe('UT-1041 行の列から組を消し、無ければ何もしない', () => {
  it('a. 在る組 b. 無い組', () => {
    const rows = [row('A', 1, 1), row('A', 2, 2), row('B', 1, 3)];
    expect(keys(removeSiteRow(rows, 'A', 2))).toEqual(['A/1', 'B/1']);
    expect(removeSiteRow(rows, 'C', 9)).toEqual(rows);
    expect(rows).toHaveLength(3);
  });
});

describe('UT-1042 読んだ行の列は形と中身の合わない行・未登録のインスタンスを捨て、重なりと件数を整える', () => {
  const ids = new Set(['A', 'B']);
  it('a. 配列でない値', () => {
    for (const v of [{}, null, 'x']) expect(readSiteRows(v, ids, parseV)).toEqual([]);
  });
  it('b. 中身の検証が偽 c. 未登録のインスタンス', () => {
    expect(readSiteRows([{ instanceId: 'A', siteId: 1, v: 'x' }, { instanceId: 'A', siteId: 2, v: 2 }], ids, parseV)).toEqual([row('A', 2, 2)]);
    expect(readSiteRows([{ instanceId: 'C', siteId: 1, v: 1 }, { instanceId: 'B', siteId: 1, v: 1 }], ids, parseV)).toEqual([row('B', 1, 1)]);
  });
  it('d. 同じ組が 2 行 e. 正しい 501 行', () => {
    expect(readSiteRows([{ instanceId: 'A', siteId: 1, v: 1 }, { instanceId: 'B', siteId: 1, v: 0 }, { instanceId: 'A', siteId: 1, v: 2 }], ids, parseV)).toEqual([row('B', 1, 0), row('A', 1, 2)]);
    const e = readSiteRows(Array.from({ length: 501 }, (_, i) => ({ instanceId: 'A', siteId: i, v: i })), ids, parseV);
    expect(e).toHaveLength(500);
    expect(e[0]!.siteId).toBe(1);
    expect(e.at(-1)!.siteId).toBe(500);
  });
});

describe('UT-1043 インスタンスで絞ると一覧に無いインスタンスの行が消える', () => {
  it('a. [A] b. [A, B] c. []', () => {
    const rows = [row('A', 1), row('B', 1), row('A', 2)];
    expect(keys(filterSiteRows(rows, new Set(['A'])))).toEqual(['A/1', 'A/2']);
    expect(filterSiteRows(rows, new Set(['A', 'B']))).toEqual(rows);
    expect(filterSiteRows(rows, new Set())).toEqual([]);
    expect(findSiteRow(rows, 'B', 1)).toBe(rows[1]);
    expect(findSiteRow(rows, 'B', 2)).toBeUndefined();
  });
});

describe('UT-W603 site-rows.ts の行の形の全分岐と中身の検証の差し込み', () => {
  const ids = new Set(['A']);
  const bad = [null, 3, [1], { instanceId: 1, siteId: 1 }, { instanceId: 'A', siteId: '1' }, { instanceId: 'A', siteId: 1.5 }, { instanceId: 'A', siteId: -1 }];
  it('形の合わない行は中身の検証を呼ばずに捨てる', () => {
    const parse = vi.fn(() => row('A', 0));
    expect(readSiteRows(bad, ids, parse)).toEqual([]);
    expect(parse).not.toHaveBeenCalled();
  });
  it('中身の検証は形の合う行ごとに 1 回呼ばれ、偽の行だけを捨てる', () => {
    const good = [{ instanceId: 'A', siteId: 1 }, { instanceId: 'A', siteId: 2 }];
    const never = vi.fn(() => null);
    expect(readSiteRows([...bad, ...good], ids, never)).toEqual([]);
    expect(never).toHaveBeenCalledTimes(2);
    const always = vi.fn((key: SiteRowKey) => ({ ...key, v: 1 }));
    expect(keys(readSiteRows([...bad, ...good], ids, always))).toEqual(['A/1', 'A/2']);
    expect(always).toHaveBeenCalledTimes(2);
    expect(always.mock.calls[0]![0]).toEqual({ instanceId: 'A', siteId: 1 });
  });
});

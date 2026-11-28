// POIツールの口の検証(詳細設計 §26.2)。
import { describe, expect, it } from 'vitest';
import { isUnregistered, parsePoiCreates, parsePoiFileSave, parsePoiIds, parsePoiUpdates } from '../../src/shared/poi-api.ts';

const create = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ location: [1, 2, 3], orientation: [1, 0, 0, 0], typeId: 5, titles: { ja: 'A' }, descriptions: { ja: '<p>x</p>' }, attributes: { k: 'v' }, ...over });

describe('UT-3400 parsePoiCreates は 1〜200 件の正しい作成の行だけを受け、形の違いは null', () => {
  it('正しい 1 件は同じ値で返る', () => {
    expect(parsePoiCreates([create()])).toEqual([create()]);
    expect(parsePoiCreates([create({ typeId: null })])).toEqual([create({ typeId: null })]);
  });
  it.each([
    ['0 件', []],
    ['201 件', Array.from({ length: 201 }, () => create())],
    ['位置が数 2 つ', [create({ location: [1, 2] })]],
    ['NaN を含む', [create({ location: [1, Number.NaN, 3] })]],
    ['typeId が小数', [create({ typeId: 1.5 })]],
    ['言語の鍵が空', [create({ titles: { '': 'x' } })]],
    ['属性の値が数', [create({ attributes: { k: 1 } })]],
    ['説明が 64 KiB を超える', [create({ descriptions: { ja: 'a'.repeat(64 * 1024 + 1) } })]],
    ['配列でない', create()],
  ])('%s は null', (_n, v) => {
    expect(parsePoiCreates(v)).toBeNull();
  });
});

describe('UT-3401 parsePoiUpdates は ID が重ならず変える項目のある行だけを受ける', () => {
  it('位置だけ・groupRead だけの行は受ける', () => {
    expect(parsePoiUpdates([{ id: 1, location: [0, 0, 1] }, { id: 2, groupRead: 0 }])).toEqual([{ id: 1, location: [0, 0, 1] }, { id: 2, groupRead: 0 }]);
  });
  it.each([
    ['項目なし', [{ id: 1 }]],
    ['ID が重なる', [{ id: 1, typeId: 2 }, { id: 1, typeId: 3 }]],
    ['groupRead が負', [{ id: 1, groupRead: -1 }]],
    ['ID が文字列', [{ id: '1', typeId: 2 }]],
  ])('%s は null', (_n, v) => {
    expect(parsePoiUpdates(v)).toBeNull();
  });
});

describe('UT-3402 parsePoiIds と parsePoiFileSave の上限と形', () => {
  it('ID の列', () => {
    expect(parsePoiIds([1, 2, 3])).toEqual([1, 2, 3]);
    expect(parsePoiIds([])).toBeNull();
    expect(parsePoiIds([1, 1])).toBeNull();
    expect(parsePoiIds(Array.from({ length: 501 }, (_, i) => i))).toBeNull();
  });
  it('保存の引数', () => {
    const bytes = new Uint8Array([1, 2]);
    expect(parsePoiFileSave({ name: 'out.xlsx', extension: 'xlsx', bytes })).toEqual({ name: 'out.xlsx', extension: 'xlsx', bytes });
    expect(parsePoiFileSave({ name: 'a/b.xlsx', extension: 'xlsx', bytes })).toBeNull();
    expect(parsePoiFileSave({ name: 'a.txt', extension: 'txt', bytes })).toBeNull();
    expect(parsePoiFileSave({ name: 'a.csv', extension: 'csv', bytes: [1, 2] })).toBeNull();
  });
});

describe('UT-3403 isUnregistered は z が -3776 以下の位置だけ真', () => {
  it('境界は位置未登録の側', () => {
    expect(isUnregistered([0, 0, -3776])).toBe(true);
    expect(isUnregistered([0, 0, -4000])).toBe(true);
    expect(isUnregistered([0, 0, -3775.9])).toBe(false);
    expect(isUnregistered([0, 0, 0])).toBe(false);
  });
});

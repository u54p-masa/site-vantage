// shared/dollhouse.ts(詳細設計 §12.2.2・§12.2.3・§12.3.2)。表示の状態と保存の行の検証、行の列への書き込み。
import { describe, expect, it } from 'vitest';
import * as dollhouse from '../../src/shared/dollhouse.ts';
import { applyDollhousePatch, findDollhouse, parseDollhousePatch, parseDollhouseState, readDollhouseRows, type DollhouseRow } from '../../src/shared/dollhouse.ts';

const keys = (rows: readonly DollhouseRow[]): string[] => rows.map((r) => `${r.instanceId}/${r.siteId}`);

describe('UT-1038 表示の状態は mode と任意の camera で、前の版の cut・ceiling は形だけ確かめて捨てる', () => {
  it('a〜d は通る', () => {
    const a = parseDollhouseState({ mode: 'normal' });
    expect(a).toEqual({ mode: 'normal' });
    expect(a).not.toHaveProperty('ceiling');
    expect(parseDollhouseState({ mode: 'dollhouse', ceiling: null })).toEqual({ mode: 'dollhouse' });
    expect(parseDollhouseState({ mode: 'dollhouse', cut: true, ceiling: 12.3 })).toEqual({ mode: 'dollhouse' });
    expect(parseDollhouseState({ mode: 'dollhouse', camera: 'orbit', ceiling: -5000 })).toEqual({ mode: 'dollhouse', camera: 'orbit' });
  });
  it('e. mode が other・欠落 f. ceiling が文字列・NaN・Infinity は拒む', () => {
    expect(parseDollhouseState({ mode: 'other' })).toBeNull();
    expect(parseDollhouseState({ ceiling: 1 })).toBeNull();
    for (const ceiling of ['12', NaN, Infinity]) expect(parseDollhouseState({ mode: 'dollhouse', ceiling }), String(ceiling)).toBeNull();
  });
  it('g. JSON で往復しても cut・ceiling を持たない', () => {
    const a = parseDollhouseState(JSON.parse(JSON.stringify({ mode: 'normal' })));
    const b = parseDollhouseState(JSON.parse(JSON.stringify({ mode: 'dollhouse', cut: true, ceiling: null })));
    expect(a).not.toHaveProperty('ceiling');
    expect(b).not.toHaveProperty('ceiling');
    expect(b).not.toHaveProperty('cut');
  });
});

describe('UT-1039 保存の行の検証と書き込みは組ごとに 1 行で、消す操作を持たない', () => {
  const ids = new Set(['A']);
  it('a. instanceId・siteId・state の不正な行は拒む', () => {
    const state = { mode: 'normal' };
    for (const v of [{ instanceId: 1, siteId: 1, state }, { instanceId: 'A', siteId: 1.5, state }, { instanceId: 'A', siteId: '1', state }, { instanceId: 'A', siteId: 1, state: { mode: 'x' } }]) {
      expect(parseDollhousePatch(v), JSON.stringify(v)).toBeNull();
      expect(readDollhouseRows([v], ids), JSON.stringify(v)).toEqual([]);
    }
  });
  it('b. 同じ組を書くと末尾へ移って新しい値になる', () => {
    const rows: DollhouseRow[] = [
      { instanceId: 'A', siteId: 1, state: { mode: 'dollhouse' } },
      { instanceId: 'A', siteId: 2, state: { mode: 'normal' } },
    ];
    const next = applyDollhousePatch(rows, { instanceId: 'A', siteId: 1, state: { mode: 'normal' } });
    expect(keys(next)).toEqual(['A/2', 'A/1']);
    expect(findDollhouse(next, 'A', 1)).toEqual({ mode: 'normal' });
  });
  it('c. 通常へ戻しても行は消えず、オービットを覚えておく。行を消す口を持たない', () => {
    const rows: DollhouseRow[] = [{ instanceId: 'A', siteId: 1, state: { mode: 'dollhouse', camera: 'orbit' } }];
    const next = applyDollhousePatch(rows, { instanceId: 'A', siteId: 1, state: { mode: 'normal', camera: 'orbit' } });
    expect(next).toEqual([{ instanceId: 'A', siteId: 1, state: { mode: 'normal', camera: 'orbit' } }]);
    expect(Object.keys(dollhouse).filter((k) => /remove|delete|clear/i.test(k))).toEqual([]);
    expect(findDollhouse(next, 'A', 9)).toBeNull();
  });
});

describe('UT-W604 shared/dollhouse.ts の検証の全分岐', () => {
  it('state と ceiling の型の違う値', () => {
    for (const v of [null, [], 3, 'normal', { mode: 'normal', extra: 1 }]) expect(parseDollhouseState(v), JSON.stringify(v)).toBeNull();
    expect(parseDollhouseState({ mode: 'normal', ceiling: true })).toBeNull();
    expect(parseDollhouseState({ mode: 'normal', ceiling: undefined })).toEqual({ mode: 'normal' });
    expect(parseDollhouseState({ mode: 'dollhouse', ceiling: 0 })).toEqual({ mode: 'dollhouse' });
    expect(parseDollhouseState({ mode: 'normal', cut: 'yes' })).toBeNull();
  });
  it('patch の dollhouse の形', () => {
    for (const v of [null, [], { instanceId: 'A', siteId: 1, state: { mode: 'normal' }, extra: 1 }, { instanceId: '', siteId: 1, state: { mode: 'normal' } }, { instanceId: 'A', siteId: 1 }]) {
      expect(() => parseDollhousePatch(v)).not.toThrow();
      expect(parseDollhousePatch(v), JSON.stringify(v)).toBeNull();
    }
    expect(parseDollhousePatch({ instanceId: 'A', siteId: 0, state: { mode: 'normal' } })).toEqual({ instanceId: 'A', siteId: 0, state: { mode: 'normal' } });
  });
});

describe('UT-1070 保存の行は既定の値の camera を書かず、以前の形の行(cut・ceiling を持つ)も読める', () => {
  it('a〜d', () => {
    expect(parseDollhouseState({ mode: 'dollhouse', camera: 'orbit', cut: true, ceiling: 5 })).toEqual({ mode: 'dollhouse', camera: 'orbit' });
    const old = parseDollhouseState({ mode: 'dollhouse', ceiling: 5 });
    expect(old).toEqual({ mode: 'dollhouse' });
    expect(old).not.toHaveProperty('camera');
    expect(old).not.toHaveProperty('cut');
    expect(parseDollhouseState({ mode: 'normal', camera: 'firstPerson', cut: false })).toEqual({ mode: 'normal' });
    for (const v of [{ mode: 'normal', camera: 'x' }, { mode: 'normal', cut: 'yes' }, { mode: 'normal', cut: 1 }, { mode: 'normal', orbit: true }]) expect(parseDollhouseState(v), JSON.stringify(v)).toBeNull();
  });
  it('UT-W604 camera・cut の分岐', () => {
    expect(parseDollhouseState({ mode: 'normal', camera: 'orbit' })).toEqual({ mode: 'normal', camera: 'orbit' });
    expect(parseDollhouseState({ mode: 'normal', cut: true, ceiling: null })).toEqual({ mode: 'normal' });
    expect(parseDollhouseState({ mode: 'normal', ceiling: true })).toBeNull();
  });
});

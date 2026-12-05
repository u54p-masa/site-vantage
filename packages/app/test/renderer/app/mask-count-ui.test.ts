// マスクの写るパノラマの数の表示(詳細設計 §73.13.3・§73.13.4。単体試験仕様 test-unit/mask-4.yml の UT-9544・UT-9545、mask-6.yml の UT-9635)。純粋な関数と辞書。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { maskCountNotes, maskCountText, maskHitRows } from '../../../src/renderer/app/mask-count-ui.ts';
import type { MaskCount } from '../../../src/renderer/services/mask-preview.service.ts';

const dict = (l: string): Record<string, unknown> => JSON.parse(readFileSync(join(process.cwd(), 'src', 'renderer', 'i18n', `${l}.json`), 'utf8')) as Record<string, unknown>;
const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);

const counting: MaskCount = { kind: 'counting', done: 2, total: 5, found: [1000001], unreadable: 1 };
const done = (found: number[], unreadable = 0): MaskCount => ({ kind: 'done', total: 5, found, unreadable });

describe('UT-9544 行の数の文言: 写る N 枚・写らない・数え中 k / M・—・数えられません、読めない地点とパノラマ「なし」の添え書き', () => {
  it('maskCountText', () => {
    expect(maskCountText(done([1, 2, 3]), null, false)).toEqual({ key: 'mask.count.found', params: { count: 3 } });
    expect(maskCountText(done([]), null, false)).toEqual({ key: 'mask.count.none' });
    expect(maskCountText(counting, null, false)).toEqual({ key: 'mask.count.counting', params: { done: 2, total: 5 } });
    expect(maskCountText(undefined, null, false)).toEqual({ key: 'mask.count.waiting' });
    // 使えないは失敗・数より強い。失敗は数より強い。
    for (const b of ['notReady', 'stopped', 'nodeNotFound', 'nodeTooOld', 'cliNotFound'] as const) expect(maskCountText(done([1]), b, true), b).toEqual({ key: 'mask.count.blocked' });
    expect(maskCountText(done([1]), null, true)).toEqual({ key: 'mask.count.failed' });
  });
  it('maskCountNotes', () => {
    expect(maskCountNotes(done([1]), null, false, 'gaussian')).toEqual([]);
    expect(maskCountNotes(done([], 2), null, false, 'gaussian')).toEqual([{ key: 'mask.count.unreadable', params: { count: 2 } }]);
    expect(maskCountNotes(counting, null, false, 'none')).toEqual([{ key: 'mask.count.unreadableOne', params: { count: 1 } }, { key: 'mask.count.panoramaNone' }]);
    expect(maskCountNotes(counting, 'stopped', false, 'none')).toEqual([{ key: 'mask.count.panoramaNone' }]);
    expect(maskCountNotes(counting, null, true, 'fill')).toEqual([]);
    expect(maskCountNotes(undefined, null, false, 'mosaic')).toEqual([]);
  });
  it('辞書(ja・en)に鍵がある', () => {
    const ja = dict('ja');
    expect(lookup(ja, 'mask.count.found')).toBe('写る {count} 枚');
    expect(lookup(ja, 'mask.count.none')).toBe('写らない');
    expect(lookup(ja, 'mask.count.counting')).toBe('数え中 {done} / {total}');
    expect(lookup(ja, 'mask.count.blocked')).toBe('—');
    expect(lookup(ja, 'mask.count.failed')).toBe('数えられません');
    expect(lookup(ja, 'mask.count.unreadable')).toBe('(読めないパノラマ {count} 枚)');
    expect(lookup(ja, 'mask.count.panoramaNone')).toBe('(パノラマ: なし)');
    const keys = ['found', 'none', 'counting', 'waiting', 'blocked', 'failed', 'unreadable', 'panoramaNone', 'block.notReady', 'block.stopped', 'block.nodeNotFound', 'block.nodeTooOld', 'block.cliNotFound'];
    for (const l of ['ja', 'en']) for (const k of keys) expect(typeof lookup(dict(l), `mask.count.${k}`), `${l} ${k}`).toBe('string');
  });
});

describe('UT-9545 maskHitRows: found の順、「データセット名 #番号」、表示していない・一覧に無い地点は移れない。データセットを表示に戻すと移れる(Review Focus 5)', () => {
  const datasets = [
    { id: 1, label: '1 階' },
    { id: 2, label: '2 階' },
  ];
  it('並び・ラベル・移れるか', () => {
    const found = [2000007, 1000003, 3000001, 1000012];
    const shown = new Set([1000003, 1000012]);
    expect(maskHitRows(found, datasets, shown)).toEqual([
      { imageId: 2000007, label: '2 階 #7', index: 7, navigable: false },
      { imageId: 1000003, label: '1 階 #3', index: 3, navigable: true },
      { imageId: 3000001, label: '3 #1', index: 1, navigable: false },
      { imageId: 1000012, label: '1 階 #12', index: 12, navigable: true },
    ]);
    // データセットの行が無い地点は unknownLabel で名付ける。
    expect(maskHitRows([3000001], datasets, shown, (id) => `データセット ${id}`)[0]!.label).toBe('データセット 3 #1');
    expect(maskHitRows([], datasets, shown)).toEqual([]);
  });
  it('2 階を表示に戻すと、2 階の地点が移れる行になる', () => {
    const hidden = maskHitRows([2000007], datasets, new Set([1000003]));
    const shownAgain = maskHitRows([2000007], datasets, new Set([1000003, 2000007]));
    expect(hidden[0]!.navigable).toBe(false);
    expect(shownAgain[0]!.navigable).toBe(true);
  });
});

describe('UT-9635 写るパノラマが 1 枚・読めない地点が 1 つなら単数の鍵(英語の "In 1 panorama")、2 枚からは複数の鍵', () => {
  it('UT-9635', () => {
    expect(maskCountText(done([1]), null, false)).toEqual({ key: 'mask.count.foundOne', params: { count: 1 } });
    expect(maskCountText(done([1, 2]), null, false)).toEqual({ key: 'mask.count.found', params: { count: 2 } });
    expect(maskCountNotes(done([], 1), null, false, 'gaussian')).toEqual([{ key: 'mask.count.unreadableOne', params: { count: 1 } }]);
    expect(maskCountNotes(done([], 2), null, false, 'gaussian')).toEqual([{ key: 'mask.count.unreadable', params: { count: 2 } }]);
    const en = dict('en');
    expect(lookup(en, 'mask.count.foundOne')).toBe('In 1 panorama');
    expect(lookup(en, 'mask.count.found')).toBe('In {count} panoramas');
    expect(lookup(en, 'mask.count.unreadableOne')).toBe('(1 unreadable panorama)');
    const ja = dict('ja');
    expect(lookup(ja, 'mask.count.foundOne')).toBe('写る 1 枚');
    expect(lookup(ja, 'mask.count.unreadableOne')).toBe('(読めないパノラマ 1 枚)');
  });
});

describe('UT-10004 a. 数がまだ無く、数え上げが動いていなければ「数え中…」でなく「—」', () => {
  it('UT-10004 a', () => {
    expect(maskCountText(undefined, null, false, false)).toEqual({ key: 'mask.count.blocked' });
    expect(maskCountText(undefined, null, false, true)).toEqual({ key: 'mask.count.waiting' });
    // 数がある・失敗は動いているかによらない。
    expect(maskCountText(counting, null, false, false)).toEqual({ key: 'mask.count.counting', params: { done: 2, total: 5 } });
    expect(maskCountText(undefined, null, true, false)).toEqual({ key: 'mask.count.failed' });
  });
});

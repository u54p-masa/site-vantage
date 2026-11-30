// 区画「マスク」のパノラマのマスクの行(詳細設計 §73.24.1。単体試験仕様 test-unit/mask-8.yml の UT-9698)。純粋な関数と辞書。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { maskPanoPlaceText, maskPanoRows, maskPanoSummary, type MaskPanoRowsCtx } from '../../../src/renderer/app/mask-pano-rows.ts';
import type { MaskPanoView } from '../../../src/shared/mask-pano.ts';

const dict = (l: string): Record<string, unknown> => JSON.parse(readFileSync(join(process.cwd(), 'src', 'renderer', 'i18n', `${l}.json`), 'utf8')) as Record<string, unknown>;
const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);

/** 日本語の辞書で引く t(差し込みは {名前} を置き換える)。 */
const ja = dict('ja');
const t = (key: string, params?: Record<string, string | number>): string => {
  const s = lookup(ja, key);
  if (typeof s !== 'string') return key;
  return s.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''));
};

const rect = { type: 'rect', latMin: -10, latMax: 10, lonMin: 0, lonMax: 20 } as const;
const pano = (id: string, imageId: number | null, extra: Partial<MaskPanoView['mask']> = {}): MaskPanoView => ({ id, mask: { id, shape: rect, panorama: { method: 'gaussian' }, ...extra }, imageId });

const CTX: MaskPanoRowsCtx = { shown: new Set([1_000_012, 2_000_003]), datasets: [{ id: 1, label: '1F 東' }, { id: 2, label: '2F' }], t };

describe('UT-9698 パノラマのマスクの行: 表示の名前・処理の要約・描いたパノラマの欄・開けるか', () => {
  it('名前の無いマスクは一覧の順の「パノラマのマスク N」、名前があればその名前', () => {
    const rows = maskPanoRows([pano('a', 1_000_012), pano('b', 1_000_012, { name: '社員の顔' }), pano('c', 1_000_012, { name: '' })], CTX);
    expect(rows.map((r) => r.name)).toEqual(['パノラマのマスク 1', '社員の顔', 'パノラマのマスク 3']);
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  it('要約は方式と強さ(ぼかす・モザイク)、べた塗りは方式だけ。強さを省けば方式の既定', () => {
    expect(maskPanoSummary({ method: 'gaussian' }, t)).toBe('ぼかす 1.0°');
    expect(maskPanoSummary({ method: 'mosaic', strengthDeg: 2 }, t)).toBe('モザイク 2.0°');
    expect(maskPanoSummary({ method: 'gaussian', strengthDeg: 0.25 }, t)).toBe('ぼかす 0.3°');
    expect(maskPanoSummary({ method: 'fill', strengthDeg: 3, fillColor: '#000000' }, t)).toBe('べた塗り');
    expect(maskPanoRows([pano('a', 1_000_012, { panorama: { method: 'fill' } })], CTX)[0]!.summary).toBe('べた塗り');
  });

  it('描いたパノラマ: 開ける → 「データセットの名前 #番号」、見つからない(imageId が null)・表示していない → その文で開けない', () => {
    const rows = maskPanoRows([pano('ok', 1_000_012), pano('ok2', 2_000_003), pano('lost', null), pano('hid', 1_000_015), pano('nods', 9_000_001)], { ...CTX, shown: new Set([...CTX.shown, 9_000_001]) });
    expect(rows.map((r) => r.pano)).toEqual([
      { kind: 'ok', label: '1F 東 #12' },
      { kind: 'ok', label: '2F #3' },
      { kind: 'missing' },
      { kind: 'hidden' },
      // データセットの行が無ければ 4b の当たるパノラマの一覧と同じ名前で書く。
      { kind: 'ok', label: `${t('mask.attr.hits.dataset', { id: 9 })} #1` },
    ]);
    expect(rows.map((r) => r.canOpen)).toEqual([true, true, false, false, true]);
    expect(maskPanoPlaceText(rows[0]!.pano, t)).toBe('1F 東 #12');
    expect(maskPanoPlaceText({ kind: 'missing' }, t)).toBe('(パノラマが見つかりません)');
    expect(maskPanoPlaceText({ kind: 'hidden' }, t)).toBe('(表示していないパノラマ)');
  });

  it('辞書: 欄の文と見出しは両方の言語にある', () => {
    for (const key of ['mask.panoRow.missing', 'mask.panoRow.hidden', 'mask.panoRow.heading']) {
      expect(typeof lookup(dict('ja'), key)).toBe('string');
      expect(typeof lookup(dict('en'), key)).toBe('string');
    }
    expect(lookup(ja, 'mask.panoRow.heading')).toBe('パノラマのマスク');
  });
});

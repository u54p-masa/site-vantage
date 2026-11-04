// 辞書の plates の名前空間(詳細設計 §16.9.2、要件 §4.15.6)。理由のコードと節の文言が日本語と英語の両方にあり、空でないことを見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONFIDENCES, DIRECTION_CLASSES, PLACES, PLATE_REASONS, READER_STATUSES, REVIEW_STATES } from '../../src/shared/plate-api.ts';
import { GROUP_FIELDS, ITEM_COLUMNS } from '../../src/shared/plate-group.ts';
import { PLATE_RUN_STAGES } from '../../src/shared/test-probe.ts';
import { DEFAULT_GROUPS } from '../../src/main/plates/default-groups.ts';

const dict = (lang: 'ja' | 'en'): Record<string, unknown> => JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as Record<string, unknown>;

/** 道(a.b.c)の値。 */
const at = (d: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);

const nonEmpty = (d: Record<string, unknown>, path: string): boolean => {
  const v = at(d, path);
  return typeof v === 'string' && v.trim() !== '';
};

describe('UT-1952 plates の理由のコードと節の文言が日本語と英語の辞書の両方にある', () => {
  const langs = ['ja', 'en'] as const;

  it.each(langs)('%s: plate-api.ts の理由のコードが全部 plates.reason にある', (lang) => {
    const d = dict(lang);
    const missing = PLATE_REASONS.filter((r) => !nonEmpty(d, `plates.reason.${r}`));
    expect(missing).toEqual([]);
  });

  it.each(langs)('%s: 段階・確度・確認の状態・場所・向き・読み手の状態・欄の理由・共通の列が plates にある', (lang) => {
    const d = dict(lang);
    const keys = [
      ...PLATE_RUN_STAGES.map((s) => `plates.stage.${s}`),
      ...CONFIDENCES.map((c) => `plates.confidence.${c}`),
      ...REVIEW_STATES.map((r) => `plates.review.${r}`),
      ...PLACES.map((p) => `plates.place.${p}`),
      ...DIRECTION_CLASSES.map((c) => `plates.directionClass.${c}`),
      ...READER_STATUSES.map((s) => `plates.readerStatus.${s}`),
      ...['missing', 'extra', 'type', 'length', 'range', 'order', 'pattern', 'control', 'duplicate', 'flowRule'].map((r) => `plates.groupIssue.${r}`),
      ...ITEM_COLUMNS.map((c) => `plates.column.${c}`),
      ...['noSite', 'noGroup', 'noTarget', 'labelRunning', 'saveFailed'].map((b) => `plates.block.${b}`),
      'plates.title',
      'plates.run',
      'plates.cancel',
      'plates.finishEarly',
      'plates.retrySave',
      'plates.discard',
      'plates.editGroups',
      'aiLabel.plateRunning',
    ];
    expect(keys.filter((k) => !nonEmpty(d, k))).toEqual([]);
    // 欄の名前は辞書に置かず、欄の理由の文言に {key} で差す。
    expect(GROUP_FIELDS.length).toBeGreaterThan(0);
  });

  it('ja と en の plates のキーの集合が一致する', () => {
    const flat = (o: unknown, prefix = ''): string[] =>
      typeof o === 'object' && o !== null ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => flat(v, `${prefix}${k}.`)) : [prefix.slice(0, -1)];
    expect(flat(dict('ja')['plates']).sort()).toEqual(flat(dict('en')['plates']).sort());
  });

  it('初めのグループの名前は定義に日英の両方を持ち、空でない(辞書で訳さない)', () => {
    expect(DEFAULT_GROUPS).toHaveLength(5);
    for (const g of DEFAULT_GROUPS) {
      expect(typeof g.name).toBe('object');
      const name = g.name as { ja: string; en: string };
      expect(name.ja.trim()).not.toBe('');
      expect(name.en.trim()).not.toBe('');
    }
  });
});

describe('UT-2548 辞書の差し込みはどれも interpolate の受ける {名前} の形で書き、日本語と英語で同じ名前を持つ', () => {
  /** 全部の文字列の値を道ごとに。 */
  const strings = (o: unknown, path = ''): [string, string][] =>
    typeof o === 'string' ? [[path, o]] : typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => strings(v, path === '' ? k : `${path}.${k}`)) : [];
  const names = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
  it('a. {{名前}}・{ 名前 } のような受けない形の括弧が無い(interpolate が {名前} だけを差し替えるため)', () => {
    for (const lang of ['ja', 'en'] as const) {
      const bad = strings(dict(lang)).filter(([, v]) => v.replace(/\{\w+\}/g, '').includes('{') || v.replace(/\{\w+\}/g, '').includes('}'));
      expect(bad, lang).toEqual([]);
    }
  });
  it('b. 同じキーの差し込みの名前の集合が ja と en で一致する', () => {
    const en = new Map(strings(dict('en')));
    const diff = strings(dict('ja')).filter(([k, v]) => en.has(k) && JSON.stringify([...new Set(names(v))]) !== JSON.stringify([...new Set(names(en.get(k)!))]));
    expect(diff).toEqual([]);
  });
});

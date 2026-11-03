// i18n.service.ts と辞書(詳細設計 §1.4)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { of } from 'rxjs';
import { AUTH_REASONS, DEFAULT_SETTINGS } from '../../../src/shared/bridge-api.ts';
import { ERROR_KINDS, ok } from '../../../src/shared/result.ts';
import { I18nService, interpolate, resolveLanguage } from '../../../src/renderer/services/i18n.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';

describe('i18n.service', () => {
  it('差し込みと言語の決定', () => {
    expect(interpolate('a {x} {y}', { x: 1 })).toBe('a 1 {y}');
    expect(resolveLanguage('en', 'ja')).toBe('en');
    expect(resolveLanguage(null, 'ja')).toBe('ja');
  });

  it('辞書を読んでから切り替える', async () => {
    const setActiveLang = vi.fn();
    const setDoc = vi.fn();
    const s = new I18nService({ translate: ((k: string) => `T:{n}:${k}`) as never, setActiveLang: setActiveLang as never, load: (() => of({})) as never }, setDoc);
    await s.setLanguage('en');
    expect(setActiveLang).toHaveBeenCalledWith('en');
    expect(setDoc).toHaveBeenCalledWith('en');
    expect(s.language()).toBe('en');
    expect(s.t('k', { n: 3 })).toBe('T:3:k');
  });
});

describe('UT-282 言語は既定が OS の言語で、再起動なしで切り替わる', () => {
  it('順に ja・en・en', () => {
    expect([resolveLanguage(null, 'ja'), resolveLanguage(null, 'en'), resolveLanguage('en', 'ja')]).toEqual(['ja', 'en', 'en']);
  });

  it('切り替えで翻訳の値が変わり、settings:update が出る', async () => {
    let active = 'en';
    const words: Record<string, string> = { ja: 'はい', en: 'yes' };
    const s = new I18nService({ translate: (() => words[active]) as never, setActiveLang: ((l: string) => (active = l)) as never, load: (() => of({})) as never }, () => undefined);
    const settingsUpdate = vi.fn(async (p: Parameters<typeof mergeSettings>[1]) => ok({ settings: mergeSettings(DEFAULT_SETTINGS, p), saved: true }));
    const settings = new SettingsService({ settingsGet: async () => ok({ settings: DEFAULT_SETTINGS, osLanguage: 'en', encryptionAvailable: true, loadFailed: false }), settingsUpdate });
    await s.setLanguage('en');
    expect(s.t('k')).toBe('yes');
    // 切り替えの口(top-bar の toggleLanguage)は保存と切り替えの両方を呼ぶ。部品は TestBed なしでは起こさないので、同じ 2 つを呼び、原文で口を確かめる。
    await settings.patch({ language: 'ja' });
    await s.setLanguage('ja');
    expect(s.t('k')).toBe('はい');
    expect(settingsUpdate).toHaveBeenCalledExactlyOnceWith({ language: 'ja' });
    const topBar = readFileSync(join(process.cwd(), 'src/renderer/app/top-bar.ts'), 'utf8');
    expect(topBar).toContain('this.#settings.patch({ language: next })');
    expect(topBar).toContain('this.i18n.setLanguage(next)');
  });
});

describe('UT-283 ja と en の辞書のキーが一致し、エラー種別と auth の reason がすべて訳せる', () => {
  const flat = (o: Record<string, unknown>, prefix = ''): [string, unknown][] => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v as Record<string, unknown>, `${prefix}${k}.`) : [[`${prefix}${k}`, v] as [string, unknown]]));
  const dict = (lang: string): Map<string, unknown> => new Map(flat(JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as Record<string, unknown>));
  const ja = dict('ja');
  const en = dict('en');

  it('1. 両辞書のキーの集合が同じで値が空でない', () => {
    expect([...ja.keys()].sort()).toEqual([...en.keys()].sort());
    for (const d of [ja, en]) for (const [k, v] of d) expect(typeof v === 'string' && v.trim() !== '', k).toBe(true);
  });

  it('2. 全種別と reason の 5 種の文言が両方にある', () => {
    expect(AUTH_REASONS.length).toBe(5);
    for (const d of [ja, en]) {
      for (const k of ERROR_KINDS) expect(d.has(`errors.${k}`), k).toBe(true);
      for (const r of AUTH_REASONS) expect(d.has(`login.reason.${r}`), r).toBe(true);
    }
  });
});

describe('UT-994 辞書の volume の名前空間に高さの上限の文言と失敗の理由がある', () => {
  const read = (lang: string): Record<string, unknown> => (JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as Record<string, Record<string, unknown>>)['volume']!;
  it('ja の文言と、ja・en の失敗の文言', () => {
    const ja = read('ja');
    for (const [k, v] of [['ceiling', '高さの上限'], ['ceilingOn', '指定する'], ['ceilingBase', '底面から'], ['ceilingSite', 'サイトの座標の高さ']]) expect(ja[k!]).toBe(v);
    for (const lang of ['ja', 'en']) {
      const v = read(lang);
      const fail = v['fail'] as Record<string, string>;
      for (const k of ['noPoints', 'vertexNoPoints', 'tooLarge', 'invalid', 'compute']) expect(fail[k]?.length, `${lang} ${k}`).toBeGreaterThan(0);
      expect((v['saveFailed'] as string).length).toBeGreaterThan(0);
    }
  });
});

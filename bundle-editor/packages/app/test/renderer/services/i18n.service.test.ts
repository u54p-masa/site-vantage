// renderer/services/i18n.service.ts(詳細設計 §3.11。test-unit/app-renderer.yml の UT-510)。
// TestBed を使わず、TranslocoService の偽物(実物の型の translate だけ)を Injector に置いて I18nService を作る。
// transloco の注入可能なクラスは部分コンパイルの形なので、読み込みに JIT のコンパイラが要る。
import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppTranslocoLoader, I18nService, interpolate } from '../../../src/renderer/services/i18n.service.ts';

afterEach(() => vi.unstubAllGlobals());

describe('UT-510 文言は {name} の形で params を差し込み(無い名前はそのまま残す)、辞書に無いキーはキーそのものを出し、辞書は同じオリジンの i18n/<lang>.json から読む', () => {
  it('UT-510 a 差し込み', () => {
    expect([
      interpolate('{a} と {b}', { a: 1, b: 'x' }),
      interpolate('{a} と {c}', { a: 0 }),
      interpolate('{a}'),
      interpolate('{a}{a}', { a: null }),
      interpolate('括弧 {} と { a }', { a: 1 }),
    ]).toEqual(['1 と x', '0 と {c}', '{a}', 'nullnull', '括弧 {} と { a }']);
  });

  it('UT-510 b 引き方', () => {
    const dictionary: Record<string, unknown> = { 'view.title': '地点 {name}', 'view.nested': { x: 1 } };
    const transloco: Pick<TranslocoService, 'translate'> = { translate: ((key: string) => dictionary[key] ?? key) as TranslocoService['translate'] };
    const injector = Injector.create({ providers: [{ provide: TranslocoService, useValue: transloco }] });
    const service = runInInjectionContext(injector, () => new I18nService());
    expect([service.t('view.title', { name: 'P1' }), service.t('view.title'), service.t('view.nested'), service.t('view.missing', { name: 'P1' })]).toEqual([
      '地点 P1',
      '地点 {name}',
      'view.nested',
      'view.missing',
    ]);
  });

  it('UT-510 c 辞書の読み込み', async () => {
    const urls: string[] = [];
    const fetchStub = (async (url: string) => {
      urls.push(url);
      return url === 'i18n/ja.json' ? new Response(JSON.stringify({ app: { title: 't' } }), { status: 200 }) : new Response('', { status: 404 });
    }) as typeof fetch;
    vi.stubGlobal('fetch', fetchStub);
    const loader = new AppTranslocoLoader();
    expect(await loader.getTranslation('ja')).toEqual({ app: { title: 't' } });
    await expect(loader.getTranslation('en')).rejects.toThrow('辞書を読めない: en');
    expect(urls).toEqual(['i18n/ja.json', 'i18n/en.json']);
  });
});

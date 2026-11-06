// site-list.ts・cache-panel.ts の原文と辞書(詳細設計 §49.5・§49.6)。DOM と配線は E2E(e2e/cache-download.spec.ts)で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('UT-6140 サイトの行の原文は印・進みの行・ダウンロードの操作・キャッシュの削除を持ち、右パネルは POI の選択を持たない', () => {
  it('testid と操作の組み立て、回る印の止め方', () => {
    const src = read('src/renderer/app/site-list.ts');
    for (const id of ['site-download', 'site-download-status', 'site-download-queued', 'site-download-error', 'site-cache-delete']) expect(src).toContain(`data-testid="${id}"`);
    expect(src).toContain(`[attr.data-testid]="'site-download-' + a"`);
    expect(src).toContain('downloadActions(');
    expect(src).toContain('prefers-reduced-motion');
    expect(read('src/renderer/app/cache-panel.ts')).not.toContain('cache-include-pois');
  });
});

describe('UT-6141 辞書は cache.download.* を ja / en の両方に持ち、右パネルの言い方が「ダウンロード」になっている', () => {
  it('キーと言い方', () => {
    const ja = JSON.parse(read('src/renderer/i18n/ja.json')) as { cache: Record<string, unknown> & { download: Record<string, unknown> } };
    const en = JSON.parse(read('src/renderer/i18n/en.json')) as typeof ja;
    for (const d of [ja, en]) {
      const dl = d.cache.download as { state: Record<string, string>; status: Record<string, string> } & Record<string, unknown>;
      for (const k of ['menu', 'cancel', 'refresh', 'resume', 'unpin', 'failed']) expect(typeof dl[k], k).toBe('string');
      expect(Object.keys(dl.state).sort()).toEqual(['checking', 'diff', 'estimating', 'fetching', 'queued', 'shortage', 'stopped']);
      expect(Object.keys(dl.status).sort()).toEqual(['checking', 'estimating', 'fetching', 'queued']);
      expect(d.cache['includePois']).toBeUndefined();
    }
    const at = (d: typeof ja, path: string): string => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], d.cache) as string;
    for (const path of ['pinTitle', 'state.fetching', 'action.unpin']) {
      expect(at(ja, path)).toContain('ダウンロード');
      expect(at(en, path)).toMatch(/Download/i);
    }
  });
});

describe('UT-6146 サイトの行の 2 つの大きさのツールチップ', () => {
  it('完了の印はダウンロードの大きさを先頭に添え、キャッシュの大きさはキャッシュ全体と内訳を出す。辞書は ja / en', () => {
    const src = read('src/renderer/app/site-list.ts');
    expect(src).toContain('data-testid="site-cache-size" [title]="sizeTitle(s.id)"');
    expect(src).toContain("this.i18n.t('cache.download.cacheTitle', { value })");
    expect(src).toContain('siteCacheValue(u.usedBytes, u.pinnedBytes, this.#t, formatCacheSize)');
    expect(src).toContain('this.#cache.usageOf({ instanceId, siteId })');
    expect(src).toContain("pin.state === 'done' || pin.state === 'diff' ? `${this.i18n.t('cache.download.sizeTitle', { size: formatCacheSize(totalEstimate(pin)) ?? '0 MB' })}\\n${status}` : status");
    const ja = JSON.parse(read('src/renderer/i18n/ja.json')) as { cache: { download: Record<string, string> } };
    const en = JSON.parse(read('src/renderer/i18n/en.json')) as typeof ja;
    expect([ja.cache.download['sizeTitle'], ja.cache.download['cacheTitle']]).toEqual(['ダウンロード {size}', 'キャッシュ全体 {value}']);
    expect([en.cache.download['sizeTitle'], en.cache.download['cacheTitle']]).toEqual(['Download {size}', 'Whole cache {value}']);
  });
});

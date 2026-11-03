// 部品のテンプレートと辞書・CSP の原文照合(詳細設計 §1.4・機能設計 §2.11)。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ERROR_KINDS } from '../../../src/shared/result.ts';
import { AUTH_REASONS } from '../../../src/shared/bridge-api.ts';
import { CACHE_KINDS } from '../../../src/shared/cache-api.ts';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;

function flat(o: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' && v !== null ? flat(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? sources(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('辞書', () => {
  const ja = flat(dict('ja'));
  const en = flat(dict('en'));

  it('ja と en のキーが一致する', () => {
    expect([...ja].sort()).toEqual([...en].sort());
  });

  it('コードが固定のキーで引く文言がすべて辞書にある', () => {
    const missing: string[] = [];
    for (const file of sources(ROOT)) {
      for (const m of readFileSync(file, 'utf8').matchAll(/i18n\.t\('([a-zA-Z.]+)'/g)) if (!ja.includes(m[1]!) && !m[1]!.endsWith('.')) missing.push(m[1]!);
    }
    expect(missing).toEqual([]);
  });

  it('動的に引くキーがすべてある', () => {
    for (const k of ERROR_KINDS) expect(ja).toContain(`errors.${k}`);
    for (const r of AUTH_REASONS) expect(ja).toContain(`login.reason.${r}`);
    for (const r of ['oldVersion', 'notPotree2', 'noReferenceSystem', 'encoding', 'noPosition', 'noRgb', 'metadata']) expect(ja).toContain(`datasets.reason.${r}`);
    for (const k of ['settingsReset', 'gpuBudgetLowered']) expect(ja).toContain(`notice.${k}`);
    for (const kind of CACHE_KINDS) {
      expect(ja).toContain(`cache.kind.${kind}`);
      for (const k of ['cacheDiskFull', 'cacheDiskError', 'cacheIndexReset']) expect(ja).toContain(`notice.${k}.${kind}`);
    }
    for (const s of ['queued', 'estimating', 'checking']) expect(ja).toContain(`cache.state.${s}`);
    for (const a of ['cancel', 'unpin', 'resume', 'check', 'refetch']) expect(ja).toContain(`cache.action.${a}`);
    for (const kind of CACHE_KINDS) expect(ja).toContain(`cache.side.${kind}`);
    for (const r of ['notLoggedIn', 'unreachable']) expect(ja).toContain(`offline.reason.${r}`);
    expect(ja).toContain('notice.backOnline');
  });
});

describe('原文', () => {
  it('CSP の meta は app-protocol.ts と同じ値', () => {
    const html = /content="(default-src[^"]+)"/.exec(read('index.html'))![1]!;
    expect(readFileSync(join(process.cwd(), 'src/main/app-protocol.ts'), 'utf8')).toContain(html);
  });

  it('シェーダは modelViewMatrix を使い、modelMatrix を別に掛けない', () => {
    const s = read('view/cloud-material.ts');
    expect(s).toContain('modelViewMatrix');
    expect(s).not.toContain('modelMatrix');
  });
});

describe('UT-365 サイトの節の見出しに再読み込みのアイコンボタンを置く', () => {
  const src = read('app/site-list.ts');
  const head = /<div class="panel-head">([\s\S]*?)<\/div>/.exec(src)![1]!;
  const button = /<button[^>]*data-testid="sites-reload"[^>]*>([\s\S]*?)<\/button>/.exec(head);

  it('見出しの中の cmd-btn で、文言はツールチップと読み上げ名の両方に辞書から引く', () => {
    expect(button).not.toBeNull();
    const tag = button![0];
    expect(tag).toContain('class="cmd-btn"');
    expect(tag).toContain(`[title]="i18n.t('sites.reload')"`);
    expect(tag).toContain(`[attr.aria-label]="i18n.t('sites.reload')"`);
    expect(button![1]!).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(button![1]!.replace(/<svg[\s\S]*<\/svg>/, '').trim()).toBe('');
  });

  it('押すと sites:list を読み直す loadSites を呼び、読み直しの間とログインが無いオフラインの間は押せない', () => {
    const tag = button![0];
    expect(tag).toContain('(click)="site.loadSites()"');
    expect(tag).toContain(`[disabled]="site.sitesState() === 'loading' || site.offline() === 'notLoggedIn'"`);
  });

  it('ja と en に文言がある', () => {
    for (const lang of ['ja', 'en']) {
      const sites = dict(lang)['sites'] as Record<string, unknown>;
      expect(typeof sites['reload'], lang).toBe('string');
      expect((sites['reload'] as string).length, lang).toBeGreaterThan(0);
    }
  });
});

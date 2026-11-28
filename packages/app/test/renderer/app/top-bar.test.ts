// top-bar.ts のオフラインの印のツールチップ(機能設計 §7.15.6)と、ユーザーメニューの原文(詳細設計 §59.5)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LANGUAGES, THEMES, offlineTooltipText } from '../../../src/renderer/app/top-bar.ts';

const t = (key: string, params: Readonly<Record<string, unknown>> = {}): string => (Object.keys(params).length === 0 ? key : `${key}${JSON.stringify(params)}`);

describe('トップバーのオフラインの印', () => {
  it('ツールチップは理由と最後にオンラインだった時刻。時刻が無ければその旨、オンラインなら空', () => {
    const at = new Date(2026, 10, 3, 10, 42).getTime();
    expect(offlineTooltipText(t, 'unreachable', at)).toBe(`offline.reason.unreachable offline.lastOnline${JSON.stringify({ time: new Date(at).toLocaleString() })}`);
    expect(offlineTooltipText(t, 'notLoggedIn', null)).toBe('offline.reason.notLoggedIn offline.neverOnline');
    expect(offlineTooltipText(t, null, at)).toBe('');
  });
});

const source = (path: string): string => readFileSync(join(process.cwd(), path), 'utf8');

describe('UT-6607 トップバーのユーザーメニューの原文(詳細設計 §59.5)', () => {
  const src = source('src/renderer/app/top-bar.ts');
  it('利用者の情報・区切り線・言語・テーマ・区切り線・ログアウトの順で、一覧の項目とテスト ID を持つ', () => {
    const at = (s: string): number => src.indexOf(s);
    const ids = ['data-testid="user-menu-identity"', 'data-testid="user-menu-divider"', 'data-testid="user-menu-language"', 'data-testid="user-menu-theme"', 'data-testid="logout"'];
    for (const id of ids) expect(at(id), id).toBeGreaterThan(0);
    expect(ids.map(at)).toEqual([...ids.map(at)].sort((a, b) => a - b));
    expect(src.split('data-testid="user-menu-divider"')).toHaveLength(3);
    expect(src.lastIndexOf('data-testid="user-menu-divider"')).toBeGreaterThan(at('data-testid="user-menu-theme"'));
    expect(src.lastIndexOf('data-testid="user-menu-divider"')).toBeLessThan(at('data-testid="logout"'));
    expect(src).toContain(`[attr.data-testid]="'user-menu-language-' + lang.id"`);
    expect(src).toContain(`[attr.data-testid]="'user-menu-theme-' + t.id"`);
    expect(LANGUAGES.map((l) => l.id)).toEqual(['ja', 'en']);
    expect(THEMES.map((t) => t.id)).toEqual(['light', 'dark']);
  });
  it('名前は最大 14em で略して title に全文、language・theme はログインしていない間だけ、選ぶと保存して閉じる', () => {
    expect(src).toMatch(/\.user-name \{[^}]*max-width: 14em;[^}]*text-overflow: ellipsis;/);
    expect(src).toContain('data-testid="user-menu" [title]="label()"');
    const guard = src.indexOf('@if (!loggedIn()) {');
    const orElse = src.indexOf('} @else {');
    expect(guard).toBeGreaterThan(0);
    for (const id of ['data-testid="language"', 'data-testid="theme"']) {
      expect(src.indexOf(id)).toBeGreaterThan(guard);
      expect(src.indexOf(id)).toBeLessThan(orElse);
    }
    expect(src.indexOf('data-testid="user-menu"')).toBeGreaterThan(orElse);
    const body = (name: string): string => src.slice(src.indexOf(`protected ${name}(`), src.indexOf('\n  }\n', src.indexOf(`protected ${name}(`)));
    expect(body('selectLanguage')).toContain('this.#settings.patch({ language: next })');
    expect(body('selectLanguage')).toContain('this.i18n.setLanguage(next)');
    expect(body('selectLanguage')).toContain('this.closeMenu()');
    expect(body('selectTheme')).toContain('this.theme.set(next)');
    expect(body('selectTheme')).toContain('this.closeMenu()');
  });
});

describe('UT-6608 辞書と loadUser', () => {
  it('ja と en に 5 つのキーがあり、ipc.ts は loadUser: true を渡す', () => {
    for (const lang of ['ja', 'en']) {
      const top = (JSON.parse(source(`src/renderer/i18n/${lang}.json`)) as { top: Record<string, unknown> }).top;
      for (const k of ['userMenu', 'menuLanguage', 'menuTheme', 'themeLight', 'themeDark']) expect(typeof top[k] === 'string' && top[k] !== '', `${lang} ${k}`).toBe(true);
    }
    expect(source('src/main/ipc.ts')).toContain('loadUser: true');
  });
});

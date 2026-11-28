// キャッシュの削除の部品の原文と辞書の照合(詳細設計 §35.4・§35.5)。部品の DOM と Angular の配線は E2E(e2e/cache-delete.spec.ts)で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, Record<string, Record<string, unknown>>> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, Record<string, Record<string, unknown>>>;

describe('UT-4550 インスタンスの行・サイトの行・確認のダイアログの原文と辞書', () => {
  it('インスタンスの行は大きさと右クリックとメニューの「キャッシュを削除」を持つ', () => {
    const src = read('app/instance-panel.ts');
    expect(src).toContain('(contextmenu)="openMenu($event, i.id)"');
    expect(src).toContain('data-testid="instance-cache-size"');
    expect(src).toContain('data-testid="instance-cache-delete" [disabled]="!canDelete(i.id)"');
    expect(src).toContain("siteId: null, instanceName: instance.name, siteName: null");
  });
  it('サイトの行はこれまでの site-row と selected を残し、大きさ・ホバーの「⋮」・右クリック・メニューを持つ', () => {
    const src = read('app/site-list.ts');
    // 2026-11-06 から行の押下は選ぶだけ、開くのは開くボタンとダブルクリック(詳細設計 §57.6)。
    expect(src).toContain('data-testid="site-row" [class.selected]="s.id === site.pickedSite()?.id"');
    expect(src).toContain('(click)="site.pickSite(s)" (dblclick)="open(s)"');
    expect(src).toContain('(contextmenu)="openMenu($event, s.id)"');
    expect(src).toContain('data-testid="site-cache-size"');
    expect(src).toContain('data-testid="site-menu"');
    expect(src).toContain('data-testid="site-cache-delete" [disabled]="!canDelete(s.id)"');
    expect(src).toContain('.item:hover .more, .item.menu-open .more');
  });
  it('確認のダイアログは全体に置き、PIN を残すの既定はオン、進行中は閉じない', () => {
    expect(read('app/app-shell.ts')).toContain('<sv-cache-delete-dialog />');
    const src = read('app/cache-delete-dialog.ts');
    expect(src).toContain('readonly keepPins = signal(true)');
    expect(src).toContain("if (this.phase() === 'running' || this.cache.deleteTarget() === null) return;");
    for (const id of ['cache-delete-dialog', 'cache-delete-target', 'cache-delete-size', 'cache-delete-pins', 'cache-delete-keep-pins', 'cache-delete-offline-warning', 'cache-delete-confirm', 'cache-delete-cancel', 'cache-delete-progress', 'cache-delete-done', 'cache-delete-close']) expect(src).toContain(`data-testid="${id}"`);
  });
  it('辞書の cache.delete は ja と en で同じキーを持ち、部品が引くキーが全部ある', () => {
    const ja = dict('ja')['cache']!['delete'] as Record<string, string>;
    const en = dict('en')['cache']!['delete'] as Record<string, string>;
    expect(Object.keys(en).sort()).toEqual(Object.keys(ja).sort());
    const used = new Set<string>();
    for (const f of ['app/cache-delete-dialog.ts', 'app/instance-panel.ts', 'app/site-list.ts']) for (const m of read(f).matchAll(/'cache\.delete\.(\w+)'/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(10);
    for (const k of used) expect(ja, k).toHaveProperty(k);
  });
});

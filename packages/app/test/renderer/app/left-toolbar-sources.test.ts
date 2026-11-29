// 左ツールバー・左パネル・全体・トップバーの原文と辞書の照合(詳細設計 §24.4〜§24.6・§24.8)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, Record<string, unknown>> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, Record<string, unknown>>;

describe('左ツールバーの部品', () => {
  it('UT-3220 <sv-left-toolbar> のボタンは testId・disabled・aria-pressed・title・aria-label を持ち、全体は縦の toolbar', () => {
    const src = read('app/left-toolbar.ts');
    expect(src).toContain(`[attr.data-testid]="'left-tool-' + id"`);
    expect(src).toContain('[disabled]="disabled().has(id)"');
    expect(src).toContain('[attr.aria-pressed]="shown() === id"');
    // title と aria-label は節の名前。機能の有無で押せない節(bundle)は「名前 — bundle では使えません」(詳細設計 §72.7.6)。
    expect(src).toContain('[title]="title(id)" [attr.aria-label]="title(id)"');
    expect(src).toContain('unsupportedTitle((k, p) => this.i18n.t(k, p), this.i18n.t(this.labels[id]), this.#unsupported().has(id))');
    expect(src).toContain('role="toolbar" aria-orientation="vertical"');
    expect(src).toContain("i18n.t('leftToolbar.label')");
    for (const name of ['pressSection<LeftSectionId>(', 'shownLeftSection(', 'disabledLeftSections(', 'leftPanelParts(']) expect(src).toContain(name);
  });

  it('UT-3221 トップバーに左パネルの開閉のボタンが無く、全体は左ツールバーと左パネルの部品を置き、列と幅の計算に左右のツールバーの幅を使う', () => {
    const top = read('app/top-bar.ts');
    // 2026-11-06 にトップバーへパネルの入切を戻した(機能設計 §58.14.1)。左パネルの入切は左ツールバーと同じ設定 panels.left.open を入切する。
    expect(top).toContain('data-testid="toggle-left-panel"');
    expect(top).toContain('panels: { left: { open: !this.leftOpen() } }');
    const shell = read('app/app-shell.ts');
    expect(shell).toContain('<sv-left-toolbar data-testid="left-toolbar" />');
    expect(shell).toContain('<sv-left-panel />');
    for (const tag of ['<sv-instance-panel', '<sv-site-list', '<sv-dataset-list', '<sv-login-section', 'sv-poi-list']) expect(shell).not.toContain(tag);
    expect(shell).toContain('const parts: string[] = [`${LEFT_TOOLBAR_PX}px`];');
    expect(shell).toContain('fitColumns(this.windowWidth() - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX');
    expect(shell).toContain('window.innerWidth - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX');
    for (const lang of ['ja', 'en']) expect(dict(lang)['top']).not.toHaveProperty('toggleLeft');
    expect(existsSync(join(ROOT, 'app/poi-list.ts'))).toBe(false);
  });

  it('UT-3222 <sv-left-panel> は 4 つの節を隠して置いたままにし、出し分けは leftPanelParts で決める', () => {
    const src = read('app/left-panel.ts');
    const tpl = src.slice(src.indexOf('template:'), src.indexOf('styles:'));
    for (const id of ['site', 'dataset', 'poi', 'project']) expect(tpl).toContain(`data-testid="left-section-${id}" [hidden]="shown() !== '${id}'"`);
    const site = tpl.slice(tpl.indexOf('left-section-site'), tpl.indexOf('left-section-dataset'));
    const dataset = tpl.slice(tpl.indexOf('left-section-dataset'), tpl.indexOf('left-section-poi'));
    expect(tpl.slice(tpl.indexOf('left-section-poi'), tpl.indexOf('left-section-project'))).toContain('<sv-poi-tree');
    for (const tag of ['<sv-instance-panel', '<sv-login-section', '<sv-site-list']) expect(site).toContain(tag);
    expect(dataset).toContain('<sv-dataset-list');
    expect(tpl).not.toContain('sv-poi-list');
    expect(src).toContain('.section[hidden] { display: none; }');
    for (const name of ['leftPanelParts(', 'shownLeftSection(', 'disabledLeftSections(']) expect(src).toContain(name);
  });

  it('UT-3223 辞書の leftToolbar の名前空間は ja と en で同じキーを持ち、値が空でない', () => {
    const ja = dict('ja')['leftToolbar'] as { label: string; section: Record<string, string> };
    const en = dict('en')['leftToolbar'] as { label: string; section: Record<string, string> };
    for (const d of [ja, en]) {
      expect(d.label.length).toBeGreaterThan(0);
      expect(Object.keys(d.section)).toEqual(['site', 'dataset', 'poi', 'project', 'cache']);
      for (const v of Object.values(d.section)) expect(v.length).toBeGreaterThan(0);
    }
    expect(ja.label).not.toBe(en.label);
    for (const id of ['site', 'dataset', 'poi', 'project']) expect(ja.section[id]).not.toBe(en.section[id]);
  });
});

// 右ツールバー・右パネル・全体・トップバーの原文と辞書の照合(詳細設計 §22.4〜§22.6・§22.8)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, Record<string, unknown>> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, Record<string, unknown>>;

describe('右ツールバーの部品', () => {
  it('UT-3020 <sv-right-toolbar> のボタンは testId・aria-pressed・title・aria-label を持ち、全体は縦の toolbar', () => {
    const src = read('app/right-toolbar.ts');
    expect(src).toContain(`[attr.data-testid]="'right-tool-' + item.id"`);
    expect(src).toContain(`[attr.data-testid]="'right-tool-' + id"`);
    expect(src).toContain('[attr.aria-pressed]="shown() === item.id"');
    // title と aria-label は区画の名前。機能の有無で押せない区画(bundle)は disabled で「名前 — bundle では使えません」(詳細設計 §72.7.6)。
    expect(src).toContain('[disabled]="disabled().has(item.id)" [title]="title(item.id)" [attr.aria-label]="title(item.id)"');
    expect(src).toContain('unsupportedTitle((k, p) => this.i18n.t(k, p), this.i18n.t(this.labels[id]), this.disabled().has(id))');
    expect(src).toContain('role="toolbar" aria-orientation="vertical"');
    expect(src).toContain('data-testid="right-toolbar-more"');
    expect(src).toContain(`[attr.data-testid]="'right-toolbar-more-' + item.id"`);
    for (const name of ['pressSection(', 'foldTopItems(', 'refreshStatus()']) expect(src).toContain(name);
  });

  it('UT-3021 トップバーに右パネルの開閉のボタンが無く、列は右ツールバーの幅を足して幅の計算から引く', () => {
    const top = read('app/top-bar.ts');
    // 2026-11-06 にトップバーへパネルの入切を戻した(機能設計 §58.14.1)。右パネルの入切は右ツールバーと同じ設定 panels.right.open を入切する。
    expect(top).toContain('data-testid="toggle-right-panel"');
    expect(top).toContain('panels: { right: { open: !this.rightOpen() } }');
    const shell = read('app/app-shell.ts');
    expect(shell).toContain('<sv-right-toolbar');
    expect(shell).toContain('<sv-right-panel');
    expect(shell).not.toContain('sv-right-tabs');
    expect(shell).toContain('parts.push(`${RIGHT_TOOLBAR_PX}px`)');
    expect(shell).toContain('fitColumns(this.windowWidth() - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX');
    expect(shell).toContain('window.innerWidth - LEFT_TOOLBAR_PX - RIGHT_TOOLBAR_PX');
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      expect(d['top']).not.toHaveProperty('toggleRight');
      const tabs = (d['model3d'] as Record<string, Record<string, unknown>>)['tabs'];
      expect(Object.keys(tabs!)).toEqual(['noSite']);
    }
  });

  it('UT-3022 <sv-right-panel> は旧「表示」の区画を隠して置いたままにし、3D モデルとライブラリは出している間だけ置く', () => {
    const src = read('app/right-panel.ts');
    const tpl = src.slice(src.indexOf('template:'), src.indexOf('styles:'));
    expect(tpl).not.toContain('right-section-clip');
    for (const id of ['poi', 'measure', 'volume', 'hideVolume', 'aiLabel', 'plate', 'mesh', 'bim']) expect(tpl).toContain(`data-testid="right-section-${id}" [hidden]="shown() !== '${id}'"`);
    // キャッシュの区画は左パネルへ移した(2026-11-07。機能設計 §7.10)。
    for (const gone of ['right-section-cache', '<sv-cache-panel']) expect(tpl).not.toContain(gone);
    // POI の区画は POIツール(詳細設計 §26.6)。設定の区画は「POI を表示」を POIツールへ移して除いた(機能設計 §21.11)。
    expect(tpl).toContain('<sv-poi-tools class="grow" />');
    expect(tpl).not.toContain('right-section-settings');
    // サイトの情報の区画は左パネルのサイトの節のサブパネルへ移して除いた(機能設計 §57.4)。
    for (const gone of ['right-section-site', '<sv-site-info']) expect(tpl).not.toContain(gone);
    // 表示の区画は 2026-11-07 にペインの帯の表示設定(display-popover.ts)へ移して除いた(機能設計 §21.11)。
    for (const gone of ['right-section-display', '<sv-primary-display-panel', '<sv-display-panel']) expect(tpl).not.toContain(gone);
    expect(tpl).not.toContain('sv-clip-panel');
    for (const tag of ['sv-measure-panel', 'sv-volume-panel', 'sv-ai-label-section', 'sv-plate-section', 'sv-mesh-section', 'sv-bim-section']) expect(tpl).toContain(`<${tag} />`);
    const fill = tpl.slice(tpl.indexOf("@if (shown() === 'models' || shown() === 'library')"));
    expect(fill.length).toBeLessThan(tpl.length);
    expect(fill).toContain('<sv-model3d-panel');
    expect(fill).toContain('<sv-library-panel');
    expect(tpl.indexOf('<sv-model3d-panel')).toBeGreaterThan(tpl.indexOf("@if (shown() === 'models' || shown() === 'library')"));
    for (const id of ['model3d-storage-gate', 'model3d-no-site']) expect(tpl).toContain(`data-testid="${id}"`);
    expect(src).toContain('.section[hidden] { display: none; }');
    // 推論の部品の画面は区画の外に 1 つだけ置く(隠した区画の中のモーダルは見えない。詳細設計 §22.9)。
    expect(tpl.split('<sv-inference-dialog').length - 1).toBe(1);
    expect(tpl.lastIndexOf('</div>')).toBeLessThan(tpl.indexOf('<sv-inference-dialog'));
  });

  it('UT-3023 POI を選ぶと右パネルを開いて POI の詳細の区画にする', () => {
    const shell = read('app/app-shell.ts');
    const at = shell.indexOf('this.poi.selectedId()');
    expect(at).toBeGreaterThan(0);
    expect(shell.slice(at, at + 400)).toContain("panels: { right: { open: true, section: 'poi' } }");
  });
});

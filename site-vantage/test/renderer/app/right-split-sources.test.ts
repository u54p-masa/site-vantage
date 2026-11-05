// 右パネルの区画への振り分けの原文と辞書の照合(詳細設計 §22.9、機能設計 §21.11)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const template = (src: string): string => src.slice(src.indexOf('template:'), src.indexOf('styles:'));
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
const lookup = (d: Record<string, unknown>, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (typeof o === 'object' && o !== null ? (o as Record<string, unknown>)[k] : undefined), d);
const testIds = (tpl: string): string[] => [...tpl.matchAll(/data-testid="([^"]+)"/g)].map((m) => m[1]!);
/** 別の機能の操作の testId(その区画に在ってはいけないもの)。 */
const hasForeign = (tpl: string, prefixes: readonly string[]): string[] => testIds(tpl).filter((id) => prefixes.some((p) => id.startsWith(p)));

describe('区画への振り分け', () => {
  it('UT-3030 <sv-display-panel> は見出し「表示」と点の上限・点の大きさ・背景色だけを持つ', () => {
    const tpl = template(read('app/display-panel.ts'));
    expect(tpl).toContain(`{{ i18n.t('settings.displayTitle') }}`);
    for (const id of ['point-budget', 'point-size-mode', 'point-size', 'point-size-value', 'background-color', 'background-reset']) expect(tpl).toContain(`data-testid="${id}"`);
    expect(tpl).toContain(`[attr.data-testid]="'background-preset-' + p.key"`);
    expect(hasForeign(tpl, ['crop-', 'floor-cut-', 'show-pois', 'inference-open', 'plate', 'settings-plate', 'bim-'])).toEqual([]);
  });

  it('UT-3031 <sv-clip-panel> は見出し「断面」とクロップ・階の切り取りだけを持ち、クロップが先、階の切り取りが後', () => {
    const tpl = template(read('app/clip-panel.ts'));
    expect(tpl).toContain(`{{ i18n.t('settings.clipTitle') }}`);
    for (const id of ['crop-toggle', 'crop-reset', 'floor-cut-toggle', 'floor-cut-floor', 'floor-cut-height', 'floor-cut-height-value']) expect(tpl).toContain(`data-testid="${id}"`);
    expect(tpl.indexOf('data-testid="crop-toggle"')).toBeLessThan(tpl.indexOf('data-testid="floor-cut-toggle"'));
    expect(hasForeign(tpl, ['point-budget', 'point-size', 'background-', 'show-pois', 'inference-open', 'bim-'])).toEqual([]);
  });

  it('UT-3032 <sv-settings-panel> は見出し「設定」と「POI を表示」だけを持つ', () => {
    const src = read('app/settings-panel.ts');
    const tpl = template(src);
    expect(tpl).toContain(`{{ i18n.t('settings.title') }}`);
    expect(testIds(tpl)).toEqual(['show-pois']);
    expect(src).not.toContain('sv-inference-dialog');
    expect(hasForeign(tpl, ['point-budget', 'point-size', 'background-', 'crop-', 'floor-cut-', 'inference-open', 'settings-plate-groups', 'bim-'])).toEqual([]);
  });

  it('UT-3033 AI のラベル付けの節は推論の部品の入口を節の状態によらず出し、hidden の間は案内と入口だけを出す', () => {
    const tpl = template(read('app/ai-label-section.ts'));
    const open = tpl.indexOf("@if (kind() !== 'hidden') {");
    const otherwise = tpl.lastIndexOf('} @else {');
    const entry = tpl.indexOf('data-testid="inference-open"');
    expect(open).toBeGreaterThan(0);
    expect(otherwise).toBeGreaterThan(open);
    // 入口は hidden の枝(@else)の閉じの後、どの枝にも入らない位置にある。
    const none = tpl.indexOf('data-testid="ai-label-install-none"');
    expect(none).toBeGreaterThan(otherwise);
    expect(entry).toBeGreaterThan(none);
    expect(tpl.slice(none, entry)).toMatch(/\}\s*<!--/);
    expect(tpl).toMatch(/<button[^>]*data-testid="inference-open"[^>]*\(click\)="aiStatus\.openDialog\(\)"/);
    for (const key of ['aiLabel.install.open', 'aiLabel.install.openButton', 'aiLabel.install.none']) expect(tpl).toContain(`i18n.t('${key}')`);
  });

  it('UT-3034 プレートの節は使えない状態でもグループの編集を出し、部材の当てはめの節は末尾に設定を置く', () => {
    const plate = template(read('app/plate-section.ts'));
    const branch = plate.slice(plate.indexOf("@if (kind() === 'unusable') {\n          <!--"));
    expect(branch.length).toBeLessThan(plate.length);
    expect(branch.slice(0, branch.indexOf('\n        }'))).toMatch(/data-testid="plate-edit-groups" \(click\)="groups\.open\(\)"/);
    const bim = template(read('app/bim/bim-section.ts'));
    expect(bim).toContain('<sv-bim-settings />');
    expect(bim.indexOf('<sv-bim-settings />')).toBeGreaterThan(bim.lastIndexOf('</div>'));
    const settings = template(read('app/bim/bim-settings.ts'));
    expect(settings).toContain(`{{ i18n.t('bim.settings.section') }}`);
    for (const id of ['bim-wall-thickness', 'bim-slab-thickness', 'bim-objects-settings', 'bim-settings-range', 'bim-settings-pair']) expect(settings).toContain(`data-testid="${id}"`);
    expect(settings).toContain(`[attr.data-testid]="'bim-object-' + k"`);
    expect(settings).not.toContain('data-testid="bim-object-range"');
  });

  it('UT-3035 足した区画と見出しの辞書のキーが ja と en にあり、設定の区画の名前と見出しが同じ', () => {
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      for (const key of ['rightToolbar.section.display', 'rightToolbar.section.clip', 'settings.displayTitle', 'settings.clipTitle', 'bim.settings.section', 'aiLabel.install.none']) {
        const v = lookup(d, key);
        expect(typeof v === 'string' && v.length > 0, `${lang} ${key}`).toBe(true);
      }
      expect(lookup(d, 'settings.displayTitle')).toBe(lookup(d, 'rightToolbar.section.display'));
      expect(lookup(d, 'settings.clipTitle')).toBe(lookup(d, 'rightToolbar.section.clip'));
      expect(lookup(d, 'settings.title')).toBe(lookup(d, 'rightToolbar.section.settings'));
    }
    expect(lookup(dict('ja'), 'settings.title')).toBe('設定');
  });
});

// 右パネルの区画への振り分けの原文と辞書の照合(詳細設計 §22.9、機能設計 §21.11)。
import { existsSync, readFileSync } from 'node:fs';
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
  it('UT-3030 <sv-display-panel> は見出し「表示」と、点群品質のプリセットと詳細設定(範囲・詳細度・最小ノードサイズ・上限)、点群表示のプリセットと詳細設定(点の色・透明度・点の大きさ)、ドールハウス表示(入力を渡したときだけ)・重なりの整理(入力を渡したときだけ)・エッジの強調・背景色をこの順に持ち、遮蔽の入切を持たない', () => {
    const tpl = template(read('app/display-panel.ts'));
    expect(tpl).toContain(`{{ i18n.t('settings.displayTitle') }}`);
    for (const id of ['cloud-quality-presets', 'cloud-quality-more', 'cloud-quality-panel', 'point-budget', 'display-presets', 'display-more', 'display-detail-panel', 'point-color-mode', 'point-transparency', 'point-size-mode', 'point-size', 'point-size-value', 'cloud-edl', 'background-color', 'background-reset']) expect(tpl).toContain(`data-testid="${id}"`);
    expect(tpl).toContain(`[attr.data-testid]="'cloud-quality-preset-' + p"`);
    expect(tpl).toContain(`[attr.data-testid]="q.testId"`);
    expect(tpl).toContain(`[attr.data-testid]="'display-preset-' + p"`);
    expect(tpl).toContain(`[attr.data-testid]="'background-preset-' + p.key"`);
    expect(tpl).not.toContain('marker-occlusion');
    // ドールハウス表示の行は入力 dollhouse を渡したときだけ(右パネルの「表示」の区画には出さない)。
    expect(tpl).toMatch(/@if \(dollhouse\(\); as d\) \{\s*<label class="field check">\s*<input type="checkbox" data-testid="view-dollhouse-toggle" \[checked\]="d\.on" \[disabled\]="d\.disabled"/);
    expect(tpl).toContain("{{ i18n.t('view.dollhouseDisplay') }}");
    // 重なりの整理の行は入力 overlap を渡したときだけ(右パネルの「表示」の区画・機能の口が偽のサイトには出さない。詳細設計 §74.5.2)。
    expect(tpl).toMatch(/@if \(overlap\(\); as o\) \{\s*<div class="field check" \[title\]="i18n\.t\('settings\.cloudOverlapTitle'\)">\s*<label class="check-label">\s*<input type="checkbox" data-testid="cloud-overlap" \[checked\]="o\.on"/);
    const order = ['settings.qualityTitle', 'cloud-quality-presets', 'cloud-quality-more', 'settings.displayPresetTitle', 'display-presets', 'display-more', 'view-dollhouse-toggle', 'data-testid="cloud-overlap"', 'cloud-overlap-status', 'cloud-edl', 'background-color'].map((s) => tpl.indexOf(s));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
    expect(hasForeign(tpl, ['crop-', 'floor-cut-', 'show-pois', 'inference-open', 'plate', 'settings-plate', 'bim-'])).toEqual([]);
  });

  it('UT-3031 断面の区画(<sv-clip-panel>)は 2026-11-07 に廃止し、clip-panel.ts は無く、右パネルに置かない(箱の編集・ギズモ・リセット・階の切り取りは帯のクロップの設定へ移した)', () => {
    expect(existsSync(join(ROOT, 'app/clip-panel.ts'))).toBe(false);
    const panel = read('app/right-panel.ts');
    for (const gone of ['sv-clip-panel', 'ClipPanel', 'right-section-clip']) expect(panel).not.toContain(gone);
    const tpl = template(read('app/crop-popover.ts'));
    for (const id of ['crop-edit', 'crop-gizmo-toggle', 'crop-floor', 'crop-floor-height']) expect(tpl).toContain(`'${id}'`);
  });

  it('UT-3032 設定の区画は除き、settings-panel.ts は無い。「POI を表示」は POIツールからも除いた(機能設計 §21.11・§33)', () => {
    expect(existsSync(join(ROOT, 'app/settings-panel.ts'))).toBe(false);
    expect(testIds(template(read('app/poi-tools.ts')))).not.toContain('show-pois');
    expect(read('app/right-panel.ts')).not.toContain('sv-settings-panel');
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
      for (const key of ['settings.displayTitle', 'bim.settings.section', 'aiLabel.install.none']) {
        const v = lookup(d, key);
        expect(typeof v === 'string' && v.length > 0, `${lang} ${key}`).toBe(true);
      }
      // 表示の区画は 2026-11-07 にペインの帯の表示設定へ移して除いた(機能設計 §21.11)。見出し settings.displayTitle は帯の表示設定のパネルが使う。
      expect(lookup(d, 'rightToolbar.section.display')).toBeUndefined();
      // 断面の区画は 2026-11-07 に帯のクロップの設定へ移して除いた(機能設計 §21.11)。
      expect(lookup(d, 'settings.clipTitle')).toBeUndefined();
      expect(lookup(d, 'rightToolbar.section.clip')).toBeUndefined();
      // 設定の区画は除いた(機能設計 §21.11)。
      expect(lookup(d, 'settings.title')).toBeUndefined();
      expect(lookup(d, 'rightToolbar.section.settings')).toBeUndefined();
    }
  });
});

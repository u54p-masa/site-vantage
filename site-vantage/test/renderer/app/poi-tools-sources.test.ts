// POIツールの部品の原文と辞書(詳細設計 §26.6)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;

/** 入れ子の鍵を平らにする。 */
function flatten(value: unknown, prefix = ''): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return { [prefix]: value };
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => Object.entries(flatten(v, prefix === '' ? k : `${prefix}.${k}`))));
}

describe('UT-3460 右パネルの POI の区画は sv-poi-tools を置き、POI を表示の切り替えは持たない(表示の入切は表示の木。詳細設計 §31)', () => {
  it('部品の原文', () => {
    expect(read('app/right-panel.ts')).toContain(`<div class="section fill" data-testid="right-section-poi" [hidden]="shown() !== 'poi'"><sv-poi-tools class="grow" /></div>`);
    expect(existsSync(join(ROOT, 'app/settings-panel.ts'))).toBe(false);
    const tools = read('app/poi-tools.ts');
    for (const id of ['poi-tools-head', 'poi-tools-refresh', 'poi-unregistered', 'poi-locate', 'poi-locate-hint', 'poi-search', 'poi-check-all', 'poi-uncheck-all', 'poi-delete', 'poi-sort', 'poi-export', 'poi-tool-row', 'poi-tool-check', 'poi-place', 'poi-import', 'poi-writeback', 'poi-batch-edit', 'poi-tools-message', 'poi-tools-status']) {
      expect(tools, id).toContain(`data-testid="${id}"`);
    }
    expect(tools).not.toContain('show-pois');
    expect(read('app/poi-format-dialog.ts')).toMatch(/poi-format-xlsx[\s\S]*poi-format-csv|poi-format-csv[\s\S]*poi-format-xlsx/);
    for (const f of ['app/poi-writeback-dialog.ts', 'app/poi-import-dialog.ts', 'app/poi-batch-edit-dialog.ts', 'app/poi-format-dialog.ts']) {
      const src = read(f);
      // 背景のクリックと Escape では閉じない。
      expect(src, f).not.toContain('keydown.escape');
      expect(src, f).toContain('<div class="modal-backdrop"></div>');
    }
    expect(read('app/viewport.ts')).toContain('data-testid="poi-locate-marker"');
  });
});

describe('UT-3461 poiTools の辞書は ja と en で同じ鍵を持ち、区画の名前が POIツール', () => {
  it('辞書', () => {
    const ja = flatten(dict('ja')['poiTools']);
    const en = flatten(dict('en')['poiTools']);
    expect(Object.keys(ja).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of [...Object.entries(ja), ...Object.entries(en)]) expect(typeof v === 'string' && v !== '', k).toBe(true);
    // Transloco の {{ }} の差し込みに当たらない(書式の例は {example} で渡す)。
    for (const [k, v] of [...Object.entries(ja), ...Object.entries(en)]) expect(String(v), k).not.toContain('{{');
    expect((dict('ja')['rightToolbar'] as { section: { poi: string } }).section.poi).toBe('POIツール');
    expect((dict('en')['rightToolbar'] as { section: { poi: string } }).section.poi).toBe('POI tools');
  });
});

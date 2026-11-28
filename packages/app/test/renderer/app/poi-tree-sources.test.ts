// POI の表示の木の部品・左パネルの節・POIツールの原文と辞書の照合(詳細設計 §33.6・§33.9)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src/renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, Record<string, unknown>> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, Record<string, unknown>>;

describe('UT-4031 <sv-poi-tree> と左パネルの節と POIツールの原文、辞書が設計どおり', () => {
  it('<sv-poi-tree> のテスト ID と中間の見た目の束縛', () => {
    const src = read('app/poi-tree.ts');
    for (const id of ['poi-tree-head', 'poi-tree-all', 'poi-tree-select-all', 'poi-tree-select-none', 'poi-tree-expand-all', 'poi-tree-collapse-all', 'poi-tree-group', 'poi-tree-type', 'poi-tree-check', 'poi-tree-count', 'poi-tree-message']) expect(src, id).toContain(`data-testid="${id}"`);
    expect(src).toContain(`'data-testid': 'poi-tree'`);
    expect(src).not.toContain('filter.allCheck()');
    expect(src).toContain('.row.group .label { font-weight: 600; }');
    expect(src).toContain('[indeterminate]="filter.checkOfGroup(g) === \'mixed\'"');
    expect(src).toContain('[attr.data-key]="g.key"');
    expect(src).toContain('[attr.data-key]="t.key"');
    for (const name of ['filter.selectAll()', 'filter.selectNone()', 'filter.setAllCollapsed(false)', 'filter.setAllCollapsed(true)', 'toggleGroup(group)', 'toggleType(key)']) expect(src).toContain(name);
  });

  it('左パネルに POI の節、POIツールとビューに「POI を表示」が無い', () => {
    const panel = read('app/left-panel.ts');
    expect(panel).toMatch(/data-testid="left-section-poi" \[hidden\]="shown\(\) !== 'poi'">\s*<sv-poi-tree/);
    for (const p of ['app/poi-tools.ts', 'app/viewport.ts']) {
      const src = read(p);
      expect(src, p).not.toContain('show-pois');
      expect(src, p).not.toContain('showPois');
      expect(src, p).not.toContain('poi.setEnabled(');
    }
    expect(read('app/viewport.ts')).toContain('inject(PoiFilterService)');
  });

  it('辞書は ja と en に poiTree・leftToolbar.section.poi・notice.poiFilterSaveFailed を持ち、settings.showPois と pois.off が無い', () => {
    const keys = ['title', 'count', 'selectAll', 'selectNone', 'unnamed', 'ungrouped', 'untyped', 'noSite', 'loading', 'error', 'empty', 'collapse', 'expand', 'expandAll', 'collapseAll'];
    const ja = dict('ja');
    const en = dict('en');
    for (const d of [ja, en]) {
      const tree = d['poiTree'] as Record<string, string>;
      expect(Object.keys(tree).sort()).toEqual([...keys].sort());
      for (const k of keys) expect(tree[k]!.length, k).toBeGreaterThan(0);
      expect((d['leftToolbar'] as { section: Record<string, string> }).section['poi']).toBeTruthy();
      expect(d['notice']!['poiFilterSaveFailed']).toBeTruthy();
      expect(d['settings']).not.toHaveProperty('showPois');
      expect(d['pois']).not.toHaveProperty('off');
      expect(d['poiTools']).not.toHaveProperty('off');
    }
    expect((ja['poiTree'] as Record<string, string>)['count']).toContain('{shown}');
    expect((en['poiTree'] as Record<string, string>)['count']).toContain('{total}');
    expect(ja['poiTree']!['ungrouped']).not.toBe(en['poiTree']!['ungrouped']);
  });
});

describe('UT-4047 グループの行の左に開閉の矢印があり、畳んだグループは種類の行を出さず、チェックは畳んでも操作できる(詳細設計 §33.6)', () => {
  it('poi-tree.ts の開閉', () => {
    const src = read('app/poi-tree.ts');
    expect(src).toContain('data-testid="poi-tree-toggle"');
    expect(src).toContain('@let folded = filter.isCollapsed(g);');
    expect(src).toContain('[attr.aria-expanded]="!folded"');
    expect(src).toContain('(click)="filter.toggleCollapsed(g)"');
    expect(src).toContain("{{ folded ? '▸' : '▾' }}");
    expect(src).toContain('@for (t of folded ? [] : g.types; track t.key)');
    // 開閉のボタンはグループの行の中でチェックの label より前(IVION と同じく左)に置き、label の外なのでチェックを入切しない。
    const group = src.slice(src.indexOf('data-testid="poi-tree-group"'));
    expect(group.indexOf('poi-tree-toggle')).toBeLessThan(group.indexOf('<label class="check">'));
    expect(group.slice(0, group.indexOf('</li>'))).toContain('(change)="onGroup(g, $event)"');
  });

  it('辞書の poiTree.collapse・poiTree.expand は ja と en で異なる文字', () => {
    const ja = dict('ja')['poiTree'] as Record<string, string>;
    const en = dict('en')['poiTree'] as Record<string, string>;
    for (const k of ['collapse', 'expand']) {
      expect(ja[k], k).toBeTruthy();
      expect(en[k], k).toBeTruthy();
      expect(ja[k]).not.toBe(en[k]);
    }
  });
});

describe('UT-4044 3D 表示の POI の名札は IVION と同じく印の右に題名だけを出し、吹き出しは無い(詳細設計 §33.8)', () => {
  it('viewport.ts の名札', () => {
    const src = read('app/viewport.ts');
    expect(src).toContain('data-testid="poi-label" [attr.data-poi-id]="l.id" [attr.data-state]="l.state" [style.left.px]="l.x + 16" [style.top.px]="l.y">{{ l.title }}</div>');
    expect(src).not.toContain('poi-tooltip');
    expect(src).toMatch(/\.poi-label \{[^}]*transform: translateY\(-50%\);[^}]*height: 32px;[^}]*color: #ffffff; background: rgba\(32, 33, 36, 0\.82\)/);
    expect(src).toContain('controller.poiScreenPosition(id)');
  });
});

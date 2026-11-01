// renderer/app/app-shell.ts の左の列(詳細設計 §4.47。test-unit/app-dataset-list.yml の UT-1017)。部品は多くのサービスを要るので作らず、原文を照らす。
import { describe, expect, it } from 'vitest';
import { source, tagWith } from './component-world.ts';

describe('UT-1017 左の列は上の枠・境目・下の枠の格子で、境目のドラッグは中央の列と同じ作りで listRatio を覚え、下の枠へ上の枠の chosen を渡す', () => {
  const src = source('app-shell.ts');

  it('UT-1017 1 テンプレート', () => {
    const left = src.slice(src.indexOf('<div class="left"'), src.indexOf('<div class="center"'));
    const at = (s: string) => {
      const i = left.indexOf(s);
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const order = [at('<be-dataset-list #datasets class="datasets" />'), at('data-testid="left-splitter"'), at('<be-panorama-list class="panos" [dataset]="datasets.chosen()" />')];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(tagWith(src, '<div class="left"'.slice(1))).toContain('[style.grid-template-rows]="thumbRows()"');
    expect(tagWith(src, '<div class="upper"'.slice(1))).toContain('[style.grid-template-rows]="leftRows()"');
    expect(tagWith(src, 'data-testid="left-splitter"')).toContain('(pointerdown)="startListSplit($event, upper)"');
    expect(src).toContain(':host(.orbit-open) .top, :host(.orbit-open) .left,');
    expect(src).not.toMatch(/\.list[ ,{]/);
  });

  it('UT-1017 2 比率と境目', () => {
    for (const s of [
      "const MIN_LIST_PX = 80;",
      "const LIST_RATIO_KEY = 'bundle-editor.listRatio';",
      'const LIST_RATIO_DEFAULT = 0.35;',
      "const MAP_RATIO_KEY = 'bundle-editor.mapRatio';",
      'protected readonly listRatio = signal(readRatio(LIST_RATIO_KEY, LIST_RATIO_DEFAULT));',
      'protected readonly mapRatio = signal(readRatio(MAP_RATIO_KEY, MAP_RATIO_DEFAULT));',
      'return `minmax(${MIN_LIST_PX}px, ${r}fr) ${SPLITTER_PX}px minmax(${MIN_LIST_PX}px, ${1 - r}fr)`;',
      'const r = topPaneRatio(ev.clientY, rect.top, rect.height, SPLITTER_PX, MIN_LIST_PX, grab);',
      'const grab = e.clientY - target.getBoundingClientRect().top;',
      'const mapPx = Math.min(Math.max(rect.bottom - (ev.clientY - grab) - SPLITTER_PX, MIN_PANE_PX), usable - MIN_PANE_PX);',
      'writeRatio(LIST_RATIO_KEY, this.listRatio());',
      'writeRatio(MAP_RATIO_KEY, this.mapRatio());',
    ])
      expect(src).toContain(s);
    const split = src.slice(src.indexOf('protected startListSplit('), src.indexOf('constructor()'));
    expect(split).toMatch(/if \(e\.button !== 0\) return;\s*e\.preventDefault\(\);/);
    expect(split).toContain('target.setPointerCapture(e.pointerId);');
    for (const ev of ['pointermove', 'pointerup', 'pointercancel']) expect(split).toContain(`target.removeEventListener('${ev}'`);
  });
});

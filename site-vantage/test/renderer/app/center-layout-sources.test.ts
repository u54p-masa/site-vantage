// 中央パネルの分割レイアウトの部品の原文と辞書(詳細設計 §58.5・§58.6・§58.11。単体試験仕様 test-unit/center-layout.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6519 ペインのメニュー・立面のペイン・Viewport の原文が testid と辞書の鍵を持ち、地図の閉じる・開くのボタンを持たない', () => {
  it('原文', () => {
    const menu = read('app/pane-menu.ts');
    for (const s of ["'pane-menu-' + slot()", "'pane-menu-kind-' + k", "'pane-menu-facing-' + f", "'pane-menu-crop-' + c", 'pane-menu-split-row', 'pane-menu-unsplit-row', 'pane-menu-split-center', 'pane-menu-unsplit-center']) expect(menu, s).toContain(s);
    const vp = read('app/viewport.ts');
    for (const s of ['layout-splitter-center', 'layout-splitter-top', 'layout-splitter-bottom', "'layout-pane-' + slot", 'data-testid="layout-pane-top-left"', 'data-testid="view-canvas"']) expect(vp, s).toContain(s);
    expect(read('app/elevation-pane.ts')).toContain('data-testid="elevation-canvas"');
    const map = read('app/floor-map.ts');
    expect(map).not.toContain('floor-map-close');
    expect(map).not.toContain('floor-map-open');
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const l = (JSON.parse(read(`i18n/${lang}.json`)) as { layout: Record<string, unknown> }).layout;
      for (const k of ['menu', 'primary', 'splitRow', 'unsplitRow', 'splitCenter', 'unsplitCenter', 'splitter', 'noSite', 'elevationCanvas']) expect(typeof l[k], `${lang} ${k}`).toBe('string');
      for (const [group, keys] of [['kind', ['view3d', 'map', 'elevation']], ['facing', ['north', 'east', 'south', 'west']], ['crop', ['linked', 'own', 'off']]] as const) {
        const g = l[group] as Record<string, unknown>;
        for (const k of keys) expect(typeof g[k], `${lang} ${group}.${k}`).toBe('string');
      }
    }
  });
});

// 3D モデルとライブラリの区画の部品の原文と辞書を、mmview2 の構成と値に照らす(詳細設計 §14.14・機能設計 §13.27)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
/** 原文の中で needles がこの順に現れること。 */
function expectInOrder(src: string, needles: readonly string[]): void {
  let at = -1;
  for (const n of needles) {
    const i = src.indexOf(n, at + 1);
    expect(i, n).toBeGreaterThan(at);
    at = i;
  }
}
const templateOf = (src: string): string => src.slice(src.indexOf('template: `'), src.indexOf('styles: `'));

describe('UT-1580 区画の原文は見出し・保存バー・コマンドバー・帯・一覧を mmview2 の並びで持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/model3d-panel.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="panel-head m3d-head"', 'class="save-bar"', 'class="command-bar"', 'list-error-bar', 'list-warn-bar', 'class="loading-band"', 'class="model-list"']);
    expectInOrder(tpl, ['model3d-select-all', 'model3d-clear-selection', 'model3d-sort', 'class="spacer"', 'model3d-bulk-show', 'model3d-bulk-hide', 'model3d-bulk-unlock', 'model3d-bulk-lock', 'model3d-bulk-duplicate', 'model3d-bulk-remove']);
    for (const id of ['model3d-panel-head', 'model3d-search', 'model3d-search-clear', 'model3d-refresh', 'model3d-settings-open', 'model3d-save-all', 'model3d-list', 'model3d-list-loading', 'model3d-list-error', 'model3d-readonly', 'model3d-no-reference']) expect(tpl, id).toContain(`data-testid="${id}"`);
    expect(tpl).not.toContain('model3d-check-all');
    // 保存バーと帯の色は MM と同じ固定の値。
    for (const v of ['#d1242f', 'rgba(209, 36, 47, 0.12)', '#8f1420', '#f0b429', '#2b1a00']) expect(src, v).toContain(v);
    expect(src).toContain('.cmd-btn { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px;');
    expect(tpl).toContain("i18n.t(scene.dirtyCount() > 0 ? 'model3d.panel.saveDirty' : 'model3d.panel.saveClean')");
  });
});

describe('UT-1581 行の原文は mmview2 の model-row の構成と右端のボタンの並びと覆いを持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/model3d-row.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="model-row"', 'class="model-row-top"', 'class="row-check"', 'poi-icon', 'class="model-info"', 'class="model-title-line"', 'class="model-content"', 'class="model-status"', 'row-loading-overlay', 'row-error-overlay']);
    expectInOrder(tpl, ['model3d-row-reference', 'model3d-row-lock', 'model3d-row-visible', 'model3d-row-edit']);
    for (const id of ['model3d-row', 'model3d-row-check', 'model3d-row-title', 'model3d-row-dirty', 'model3d-row-conflict', 'model3d-row-memo', 'model3d-row-details', 'model3d-row-error-close', 'model3d-row-loading']) expect(tpl, id).toContain(`data-testid="${id}"`);
    expect(tpl).toContain('@if (r.visible && writable())');
    expect(src).toContain('.poi-icon { flex: none; width: 28px; height: 28px; border-radius: 50%;');
    expect(src).toContain('.dirty-mark { flex: none; width: 7px; height: 7px; border-radius: 50%;');
    expect(src).toContain('background: color-mix(in srgb, #8f1420 58%, transparent)');
    expect(src).toContain('const ICON_ZOOM_DELAY_MS = 1000;');
  });
});

describe('UT-1582 操作パネルの原文は mmview2 の float-menu の区画を同じ class で持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/model3d-ops-panel.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="head-row"', 'class="mode-shortcut-grid"', 'class="mode-shortcut-divider"', 'coord-row', 'class="op-block"', 'class="axis-grid"', 'scale-block', 'reloc-block', 'joint-block', 'action-row', 'class="base-notices"', 'class="disp-block"', 'class="save-row"']);
    expect(tpl).toContain('class="amount-presets"');
    expect(tpl).not.toContain('<fieldset');
    for (const id of ['model3d-ops-title', 'model3d-ops-lock', 'model3d-ops-visible', 'model3d-ops-close', 'model3d-move-step', 'model3d-move-preset', 'model3d-rotate-step', 'model3d-rotate-preset', 'model3d-scale-lock', 'model3d-scale-factor', 'model3d-scale-shrink', 'model3d-scale-enlarge', 'model3d-reloc-pivot', 'model3d-reloc-level', 'model3d-reloc-align', 'model3d-space-site', 'model3d-space-object', 'model3d-base-notice', 'model3d-disp', 'model3d-multi-count', 'model3d-baseline-set', 'model3d-baseline-reset', 'model3d-look-edges', 'model3d-look-bbox', 'model3d-look-transparent', 'model3d-ops-cancel', 'model3d-ops-save', 'model3d-joint', 'model3d-resize']) {
      expect(tpl, id).toContain(`data-testid="${id}"`);
    }
    for (const id of ["'model3d-mode-' + m", "'model3d-move-' + a + '-plus'", "'model3d-rotate-' + a + '-minus'", "'model3d-scale-' + a", "'model3d-reloc-limit-' + l"]) expect(tpl, id).toContain(id);
    expect(src).toContain('.mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px;');
    expect(src).toContain('.op-input { flex: none; width: 148px;');
    expect(src).toContain('.base-notice-set { color: #d1242f; }');
    expect(src).toContain('.base-notice-restored { color: #1a7f37; }');
    expect(src).toContain('readonly relocation = signal<RelocationSettings>(DEFAULT_RELOCATION);');
  });
});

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

describe('UT-1583 ライブラリの原文は mmview2 の model3d-library-view の構成を同じ class で持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/library-panel.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="panel-head lib-head"', 'library-search-clear', 'class="toolbar"', 'class="view-switch"', 'class="items-scroll"', 'class="item-list"', 'class="item-row"', 'class="item-meta"', 'class="item-grid"', 'class="item-tile"', 'class="hint"', 'class="actions"', 'class="spacer"', 'btn-danger']);
    expectInOrder(tpl, ['data-testid="library-category-rename"', '<sv-m3d-icon name="pencil" />', 'data-testid="library-category-remove"', '<sv-m3d-icon name="trash" />']);
    for (const id of ['library-panel-head', 'library-search', 'library-search-clear', 'library-category', 'library-category-add', 'library-list', 'library-item', 'library-item-meta', 'library-thumb', 'library-noimage', 'library-add', 'library-add-file', 'library-edit', 'library-remove']) expect(tpl, id).toContain(`data-testid="${id}"`);
    expect(tpl).toContain("'library-view-' + m");
    expect(src).toContain('.item-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));');
    expect(src).toContain('.item-grid.grid-small { grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));');
    expect(src).toContain('.thumb-row { width: 40px; height: 40px; flex: none; }');
  });
});

describe('UT-1585 sv-m3d-icon は 24 の格子で描き、当たりを持たない', () => {
  it('原文', () => {
    const src = read('app/model3d/model3d-icon.ts');
    expect(src).toContain('viewBox="0 0 24 24"');
    expect(src).toContain('aria-hidden="true"');
    expect(src).toContain('M3D_ICON_STROKE[this.name()] ?? 1.8');
    expect(src).toContain('pointer-events: none');
  });
});

/** 入れ子の鍵を平らにする。 */
function flatten(value: unknown, prefix = ''): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return { [prefix]: value };
  return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => Object.entries(flatten(v, prefix === '' ? k : `${prefix}.${k}`))));
}
const svDict = (lang: string): Record<string, unknown> => flatten((JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>)['model3d']);
const mmDict = (lang: string): Record<string, unknown> => flatten(JSON.parse(readFileSync(join(process.cwd(), '..', 'ng-apps', 'projects', 'mmview2', 'public', 'i18n', `${lang}.json`), 'utf8')));
/** 詳細設計 §14.14.4 の対(SiteVantage の model3d の下のキー → mmview2 のキー)。 */
const PAIRS: Readonly<Record<string, string>> = {
  'panel.title': 'rightTool.model3d', 'panel.search': 'cad.quickFilter', 'panel.clearSearch': 'cad.clearSearch', 'panel.refresh': 'cad.refreshList',
  'panel.saveDirty': 'cad.saveBarDirty', 'panel.saveClean': 'cad.saveBarClean', 'panel.selectAll': 'cad.selectAll', 'panel.clearSelection': 'cad.clearSelection',
  'panel.sort.default': 'poiTk.sortByTitleDefault', 'panel.sort.asc': 'poiTk.sortByTitleAsc', 'panel.sort.desc': 'poiTk.sortByTitleDesc',
  'panel.show': 'cad.showSelected', 'panel.hide': 'cad.hideSelected', 'panel.unlock': 'cad.unlockSelected', 'panel.lock': 'cad.lockSelected', 'panel.duplicate': 'cad.duplicateSelected', 'panel.remove': 'cad.deleteSelected',
  'panel.loading': 'cad.loading', 'panel.listFailed': 'cad.errorRefreshListFailed', 'panel.empty': 'cad.noSiteModels', 'panel.noReference': 'cad.warnNoReferenceItem',
  'row.dirty': 'cad.unsaved', 'row.failed': 'cad.errorShowFailed', 'row.details': 'cad.showErrorDetail', 'row.close': 'cad.close', 'row.edit': 'cadFloat.editAttributes',
  'ops.lock': 'cad.lock', 'ops.unlock': 'cad.unlock', 'ops.show': 'cad.show', 'ops.hide': 'cad.hide', 'ops.close': 'cad.close',
  'ops.mode.move': 'cadRibbon.move', 'ops.mode.rotate': 'cadRibbon.rotate', 'ops.mode.scale': 'cadRibbon.scale', 'ops.mode.relocate': 'cadRibbon.relocation', 'ops.mode.deform': 'cadFloat.deform',
  'ops.coordAxis': 'cadFloat.coordAxis', 'ops.coordAxisRotate': 'cadFloat.coordAxisRotate', 'ops.spaceSite': 'cadRibbon.coordSite', 'ops.spaceObject': 'cadRibbon.coordObject',
  'ops.moveStep': 'cadRibbon.moveAmount', 'ops.rotateStep': 'cadRibbon.rotateAmount', 'ops.scaleFactor': 'cadRibbon.scaleFactor', 'ops.shrink': 'cadRibbon.shrink', 'ops.enlarge': 'cadRibbon.enlarge',
  'ops.lockRatioOn': 'cadFloat.lockRatioOn', 'ops.lockRatioOff': 'cadFloat.lockRatioOff', 'ops.limitValue.vertical': 'cadFloat.limitVertical', 'ops.limitValue.horizontal': 'cadFloat.limitHorizontal',
  'ops.pivotValue.origin': 'cadFloat.pivotOrigin', 'ops.pivotValue.posx': 'cadFloat.pivotPosX', 'ops.level': 'cadFloat.relocLevel', 'ops.alignToFace': 'cadFloat.relocAlignFace', 'ops.relocateGuide': 'cadFloat.relocHint',
  'ops.baselineSet': 'cadFloat.baseSet', 'ops.baselineReset': 'cadFloat.baseRestore', 'ops.baseSetNotice': 'cad.baseSetNotice', 'ops.baseRestoredNotice': 'cad.baseRestoredNotice', 'ops.baseNotSet': 'cad.baseNotSetDisabled',
  'ops.dispSite': 'cadFloat.baseDispSite', 'ops.dispObject': 'cadFloat.baseDispObject', 'ops.edges': 'cad.edges', 'ops.transparent': 'cad.transparent', 'ops.boundingBox': 'cadFloat.boundingBox',
  'ops.cancel': 'cadFloat.discardChanges', 'ops.save': 'cad.save', 'ops.multiCount': 'cadFloat.multiTransformCount',
  'library.title': 'rightTool.model3dLibrary', 'library.search': 'cad.searchItems', 'library.clearSearch': 'cad.clearSearch', 'library.allCategories': 'cad.allCategories',
  'library.addCategory': 'cad.addCategory', 'library.renameCategory': 'cad.renameCategory', 'library.removeCategory': 'cad.deleteCategory',
  'library.view.iconl': 'cad.viewLargeIcons', 'library.view.icons': 'cad.viewSmallIcons', 'library.view.list': 'cad.viewList', 'library.loading': 'cad.loading', 'library.failed': 'cad.loadFailed', 'library.empty': 'cad.empty',
  'library.add': 'cad.addItem', 'library.addTip': 'cad.addItemTip', 'library.edit': 'cad.editItem', 'library.editTip': 'cad.editItemTip', 'library.removeItem': 'cad.delete', 'library.removeTip': 'cad.deleteItemTip',
};

describe('UT-1584 辞書の model3d は ja と en で同じ鍵を持ち、§14.14.4 の値が mmview2 の辞書の値と同じ', () => {
  it('鍵の集合・mmview2 の値・消したキー', () => {
    const ja = svDict('ja');
    const en = svDict('en');
    const scoped = (d: Record<string, unknown>): string[] => Object.keys(d).filter((k) => /^(panel|row|ops|library)\./.test(k)).sort();
    expect(scoped(ja)).toEqual(scoped(en));
    for (const k of scoped(ja)) expect(String(ja[k]), k).not.toBe('');
    for (const lang of ['ja', 'en']) {
      const sv = lang === 'ja' ? ja : en;
      const mm = mmDict(lang);
      for (const [k, mk] of Object.entries(PAIRS)) expect(sv[k], `${lang} ${k}`).toBe(String(mm[mk]).replace(/\{\{\s*(\w+)\s*\}\}/g, '{$1}'));
    }
    for (const gone of ['panel.saveAll', 'panel.sort.none', 'row.locked', 'row.unlocked', 'row.visible', 'row.loading', 'ops.displacement', 'ops.scaleLock', 'ops.limit', 'ops.pivot', 'library.rename', 'library.remove']) expect(ja[gone], gone).toBeUndefined();
  });
});

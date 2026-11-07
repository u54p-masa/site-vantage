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
    expectInOrder(tpl, ['class="head-row"', 'class="mode-shortcuts"', 'class="mode-shortcut-viewport"', 'class="mode-shortcut-grid"', 'class="mode-shortcut-nav"', 'class="mode-shortcut-expand"', 'class="mode-shortcut-divider"', 'mode-moved-row', 'multi-count-row', 'coord-row', 'class="op-block"', 'class="axis-grid"', 'scale-block', 'reloc-block', 'joint-block', '<sv-model-collision-panel />', 'action-row', 'port-btn', 'model3d-look-edges', 'class="base-notices"', 'class="disp-block"', 'class="save-row"']);
    expect(tpl).toContain('class="amount-presets"');
    expect(tpl).not.toContain('<fieldset');
    // ショートカット・座標系・op-block は変形できる(または同時変形で動かせる)ときだけ描く(MM と同じ条件)
    expect(tpl).toMatch(/@if \(showOps\(\)\) \{\s*<!--[^>]*-->\s*<div class="mode-shortcuts"/);
    // 見出しは MM の埋め込みの見出し(26 px・--surface・13 px の太くない題)で、ロック・表示は共有の部品
    expect(tpl).toContain('<sv-model3d-head-actions [row]="r" />');
    expect(read('app/model3d/model3d-head-actions.ts')).toContain('data-testid="model3d-ops-lock"');
    expect(src).toContain('.head-row { display: flex; align-items: center; gap: 2px; height: 26px; box-sizing: border-box; margin: 0 -6px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }');
    expect(src).toContain('.head-row .title { flex: 1; min-width: 0; font-size: 13px; font-weight: normal;');
    for (const id of ['model3d-ops-title', 'model3d-ops-close', 'model3d-mode-prev', 'model3d-mode-next', 'model3d-mode-expand', 'model3d-mode-moved', 'model3d-collision-auto', 'model3d-move-step', 'model3d-move-preset', 'model3d-rotate-step', 'model3d-rotate-preset', 'model3d-scale-lock', 'model3d-scale-factor', 'model3d-scale-shrink', 'model3d-scale-enlarge', 'model3d-reloc-pivot', 'model3d-reloc-level', 'model3d-reloc-align', 'model3d-space-site', 'model3d-space-object', 'model3d-base-notice', 'model3d-disp', 'model3d-multi-count', 'model3d-baseline-set', 'model3d-baseline-reset', 'model3d-look-edges', 'model3d-look-bbox', 'model3d-look-transparent', 'model3d-ops-cancel', 'model3d-ops-save', 'model3d-joint', 'model3d-resize']) {
      expect(tpl, id).toContain(`data-testid="${id}"`);
    }
    for (const id of ["'model3d-mode-' + m.id", "'model3d-move-' + a + '-plus'", "'model3d-rotate-' + a + '-minus'", "'model3d-scale-' + a", "'model3d-reloc-limit-' + l"]) expect(tpl, id).toContain(id);
    expect(src).toContain('.mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; transition: transform 0.15s ease; }');
    expect(src).toContain('.mode-shortcut-viewport { flex: 1; min-width: 0; height: 44px; overflow: hidden; }');
    expect(src).toContain('.mode-shortcut-nav .icon-btn { width: 20px; height: 20px; }');
    expect(src).toContain('.mode-moved-row { align-items: flex-start; padding: 4px 6px; color: #2b1a00; background: #f0b429; border-radius: 4px; line-height: 1.35; }');
    expect(src).toContain('.head-row + .action-row, .action-row:first-child { padding-top: 0; border-top: none; margin-top: 0; }');
    expect(src).toContain('.port-btn { margin-right: 8px; }');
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

describe('UT-1586 配置ダイアログの原文は mmview2 の見出しの行・2 列・4 節とアイコンの撮影を持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/place-dialog.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="dialog-header"', 'class="dialog-title"', 'class="spacer"', 'data-testid="place-cancel"', 'data-testid="place-submit"', 'class="dialog-columns"', 'form-column', "'model3d.place.sectionBasic'", "'model3d.place.sectionLoad'", "'model3d.place.sectionTransform'", "'model3d.place.sectionIcon'", 'class="preview-column"']);
    expect(tpl).toContain('<textarea rows="3" data-testid="place-memo"');
    for (const id of ['place-dialog-title', 'place-file', 'place-yup', 'place-origin', 'place-icon-default', 'place-icon-capture', 'place-icon-recapture', 'place-icon-sample', 'place-validation']) expect(tpl, id).toContain(`data-testid="${id}"`);
    expect(tpl).not.toContain('btn-row');
    expect(src).toContain('.form-column { flex: 0 0 420px;');
    expect(src).toContain('.preview-column { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; height: 480px; }');
    expect(src).toContain("[disabled]=\"!previewLoaded()\" (change)=\"selectIcon('capture')\"");
  });
});

describe('UT-1587 アイテムの追加・編集ダイアログの原文は mmview2 の見出しの行・2 節・サムネイルの並びを持つ', () => {
  it('構成とテスト ID', () => {
    const src = read('app/model3d/item-dialog.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="dialog-header"', 'data-testid="item-cancel"', 'data-testid="item-submit"', 'class="form-column"', "'model3d.item.sectionBasic'", 'data-testid="item-replace"', 'data-testid="item-thumbnail-capture"', 'data-testid="item-thumbnail-file"', 'class="thumbnail-preview"', "'model3d.place.sectionTransform'", 'class="preview-column"']);
    expect(tpl).not.toContain('btn-row');
    expect(src).toContain('.form-column { flex: 0 0 300px;');
    expect(src).toContain('.thumbnail-preview { width: 96px; height: 96px;');
  });
});

describe('UT-1588 読み込みのエラーのダイアログとプレビューの原文は mmview2 の構成と CSS を持つ', () => {
  it('エラー', () => {
    const tpl = templateOf(read('app/model3d/load-error-dialog.ts'));
    expectInOrder(tpl, ['class="modal-title"', 'class="model-name"', 'class="error-guide"', '<pre class="error-detail">', 'btn btn-primary']);
    expect(read('app/model3d/load-error-dialog.ts')).toContain('color: #d1242f; background: rgba(209, 36, 47, 0.08);');
  });
  it('プレビュー', () => {
    const src = read('app/model3d/model-preview.ts');
    const tpl = templateOf(src);
    expectInOrder(tpl, ['class="preview-toolbar"', 'data-testid="model-preview-edges"', 'data-testid="model-preview-axes"', 'type="color" data-testid="model-preview-background"', 'class="preview-root"', 'preview-placeholder', 'preview-overlay', 'preview-error']);
    expect(src).toContain('protected readonly axes = signal(true);');
    expect(src).not.toContain('model3d.preview.label');
  });
});

describe('UT-1589 ダイアログ・プレビュー・メニューの辞書の値が mmview2 と同じで、一覧のスクロールで行の拡大を閉じる', () => {
  const DIALOG_PAIRS: Readonly<Record<string, string>> = {
    'place.title': 'cadAdd.title', 'place.titleFromLibrary': 'cadAdd.titleFromLibrary', 'place.editTitle': 'cadAttr.title', 'place.submit': 'cadAdd.load', 'place.add': 'cadAdd.add', 'place.ok': 'cadAttr.ok', 'place.loading': 'cadAdd.loading', 'place.saving': 'cadAttr.saving',
    'place.sectionBasic': 'cadAdd.sectionBasic', 'place.sectionBasicDesc': 'cadAdd.sectionBasicDesc', 'place.sectionLoad': 'cadAdd.sectionLoad', 'place.sectionLoadDesc': 'cadAdd.sectionLoadDesc', 'place.sectionTransform': 'cadAdd.sectionTransform', 'place.sectionTransformDesc': 'cadAdd.sectionTransformDesc', 'place.sectionIcon': 'cadAdd.sectionIcon', 'place.sectionIconDesc': 'cadAdd.sectionIconDesc',
    'place.titleLabel': 'cadAdd.poiTitle', 'place.memo': 'cadAdd.memo', 'place.position': 'cadAdd.position', 'place.yUp': 'cadAdd.yUpToZUp', 'place.origin': 'cadAdd.originCorrection', 'place.file': 'cad.cadFile',
    'place.iconKeep': 'cadAdd.iconKeep', 'place.iconThumbnail': 'cadAdd.iconLibraryThumbnail', 'place.iconCapture': 'cadAdd.iconPreview', 'place.iconNotReady': 'cadAdd.iconPreviewNotReady', 'place.iconRecapture': 'cadAdd.iconRecapture', 'place.saveFirst': 'cadAttr.dirtyBlocked', 'place.previewUnavailable': 'cadAttr.previewUnavailable',
    'item.addTitle': 'cad.addItemTitle', 'item.editTitle': 'cad.editItemTitle', 'item.register': 'cad.register', 'item.save': 'cad.save', 'item.sectionBasic': 'cad.itemSectionBasic', 'item.sectionBasicDesc': 'cad.itemSectionBasicDesc', 'item.sectionTransformDesc': 'cad.itemSectionTransformDesc',
    'item.category': 'cad.category', 'item.newCategory': 'cad.newCategory', 'item.newCategoryName': 'cad.newCategoryName', 'item.currentFile': 'cad.currentFile', 'item.thumbnail': 'cad.thumbnail', 'item.thumbnailCapture': 'cadPreview.useAsThumbnail',
    'preview.edges': 'cadPreview.showEdges', 'preview.axes': 'cadPreview.showAxes', 'preview.background': 'cadPreview.background', 'preview.load': 'cadPreview.showPreview', 'preview.placeholder': 'cadPreview.placeholder', 'preview.failed': 'cad.previewFailed',
    'load.errorTitle': 'cad.errorShowFailed', 'load.formatHint': 'cad.errorInvalidFileFormat', 'load.close': 'cad.close',
    'menu.load': 'cad.ctxLoadModel', 'menu.loadAtOrigin': 'cad.ctxLoadModelAtOrigin', 'menu.fromLibrary': 'cad.ctxAddFromLibrary', 'library.guide': 'cad.placeHint',
  };
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const sv = svDict(lang);
      const mm = mmDict(lang);
      for (const [k, mk] of Object.entries(DIALOG_PAIRS)) expect(sv[k], `${lang} ${k}`).toBe(String(mm[mk]).replace(/\{\{\s*(\w+)\s*\}\}/g, '{$1}'));
      for (const gone of ['place.icon', 'item.replace', 'item.thumbnailPick', 'preview.loading', 'preview.label']) expect(sv[gone], gone).toBeUndefined();
    }
  });
  it('スクロールで拡大を閉じる', () => {
    expect(read('app/model3d/model3d-panel.ts')).toContain('data-testid="model3d-list" (scroll)="listScrolled()"');
    expect(read('app/model3d/model3d-panel.ts')).toContain('this.#ui.listScrolled.update((n) => n + 1);');
    expect(read('app/model3d/model3d-row.ts')).toMatch(/ui\.listScrolled\(\);\s*untracked\(\(\) => this\.zoomHide\(\)\);/);
  });
});

describe('UT-7165 属性編集の attr-cad-convert の行は convertOf(id) の方式と時間を出し、null なら行を出さない', () => {
  it('原文と辞書', () => {
    const src = read('app/model3d/place-dialog.ts');
    const section = src.slice(src.indexOf("i18n.t('model3d.place.sectionTransform')"), src.indexOf("i18n.t('model3d.place.sectionIcon')"));
    expect(section).toContain('@if (cadConvert(); as c) {');
    expect(section).toContain('data-testid="attr-cad-convert"');
    expect(section).toContain("i18n.t('cadConvert.attr', { method: i18n.t('cadConvert.method.' + c.method), time: (c.ms / 1000).toFixed(1) })");
    expect(src).toMatch(/if \(r\.type === 'edit'\) return this\.#loads\?\.convertOf\(r\.row\.id\) \?\? null;/);
    expect(src).toContain('return this.preview()?.convert() ?? this.#trialConvert();');
    // 置いたときはプレビュー(無ければ試し読み)の変換の結果と記録を渡す(属性編集の行と変換結果の書き。FT-4713・FT-4718・詳細設計 §67.6)。
    expect(src).toContain('{ object: preview.takeContent(), occtResult: preview.occtResult, convert: preview.convert() }');
    expect(src).toContain('chooseLoadedModel(shown, this.#trialModel)');
    expect(src).toContain('...(converted === undefined ? {} : { converted })');
    expect(read('services/placement-catalog.service.ts')).toContain('this.#deps.loader.adopt(row.id, request.object, source, request.converted)');
    for (const lang of ['ja', 'en']) {
      const d = JSON.parse(read(`i18n/${lang}.json`)) as { cadConvert: { attr: string; method: Record<string, string> } };
      expect(d.cadConvert.attr).toContain('{method}');
      expect(d.cadConvert.attr).toContain('{time}');
      for (const m of ['native', 'wasm', 'reused', 'wasmFallback']) expect(d.cadConvert.method[m], `${lang} ${m}`).toBeTypeOf('string');
    }
    const ja = JSON.parse(read('i18n/ja.json')) as { cadConvert: { attr: string } };
    expect(ja.cadConvert.attr.startsWith('変換: ')).toBe(true);
  });
});

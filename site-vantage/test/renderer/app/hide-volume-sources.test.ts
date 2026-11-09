// スペースクリアの区画と配線の原文と辞書(詳細設計 §62.8・§62.10・§62.11・§62.21.3・§62.24。塗りは hide-volume-4.yml の UT-7267・UT-7272・UT-7273・UT-7275。単体試験仕様 test-unit/hide-volume.yml の UT-6864)。3D 表示の枠線の層の配線(詳細設計 §62.14.7・§62.14.8。UT-6880)。操作パネル・窓・埋め込み・メニュー・入口・排他の原文と辞書(詳細設計 §62.18〜§62.23。hide-volume-3.yml の UT-7247・UT-7248)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DestroyRef, ElementRef, Injector, computed, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { HideVolumePanel } from '../../../src/renderer/app/hide-volume-panel.ts';
import { HideVolumeService } from '../../../src/renderer/services/hide-volume.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type HideFillMode, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import { HIDE_MODE_LABEL_KEYS, HIDE_NOTICE_KEYS, HIDE_SAVE_BLOCK_KEYS } from '../../../src/renderer/app/hide-volume-ops-panel.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const KEYS = [
  'vertices',
  'defaultName',
  'deleteConfirmTitle',
  'deleteConfirmBody',
  'deleteConfirmOk',
  'panel.nameFilterPlaceholder',
  'panel.empty',
  'panel.noMatch',
  'command.selectAll',
  'command.clearSelection',
  'command.sortDefault',
  'command.sortAsc',
  'command.sortDesc',
  'command.hideSelected',
  'command.unhideSelected',
  'command.fillAllFaces',
  'command.deleteSelected',
  'command.add',
  'row.select',
  'row.hideOn',
  'row.hideOff',
  'row.edit',
  'row.editing',
  'editor.titleCreate',
  'editor.titleEdit',
  'editor.nameLabel',
  'editor.cancel',
  'editor.save',
  'menu.add',
  'editor.shapeEditMode',
  'editor.attributesMode',
  'editor.convertPolygon',
  'editor.convertPolygonTip',
  'editor.deleteSelected',
  'editor.guide.beforePlace',
  'editor.guide.transform',
  'editor.guide.relocate',
  'editor.guide.shapeRect',
  'editor.guide.shapePolygon',
  'editor.guide.attributes',
  'editor.reason.notPlaced',
  'editor.reason.horizontalOnly',
  'editor.reason.alwaysLevel',
  'editor.reason.selectPoint',
  'editor.reason.minVertices',
  'editor.reason.invalidShape',
  'editor.name.empty',
  'editor.name.tooLong',
  'editor.reject.intersect',
  'editor.reject.tooClose',
  'editor.reject.vertexLimit',
  'editor.reject.minVertices',
  'dialog.deleteTitle',
  'dialog.deleteConfirm',
  'dialog.bulkDeleteMessage',
];

/** mmview2 の辞書(pc-hide-volume/i18n)と同じ文言のキー(SiteVantage の hideVolume のキー → mmview2 のキー。{{x}} は {x} に読み替える)。 */
const MM_SAME: Readonly<Record<string, string>> = {
  'panel.nameFilterPlaceholder': 'pcHideVolume.panel.nameFilterPlaceholder',
  'panel.empty': 'pcHideVolume.panel.empty',
  'panel.noMatch': 'pcHideVolume.panel.noMatch',
  'command.selectAll': 'pcHideVolume.command.selectAll',
  'command.clearSelection': 'pcHideVolume.command.clearSelection',
  'command.sortDefault': 'pcHideVolume.command.sortDefault',
  'command.sortAsc': 'pcHideVolume.command.sortAsc',
  'command.sortDesc': 'pcHideVolume.command.sortDesc',
  'command.hideSelected': 'pcHideVolume.command.hideSelected',
  'command.unhideSelected': 'pcHideVolume.command.unhideSelected',
  'command.fillAllFaces': 'pcHideVolume.command.fillAllFaces',
  'command.deleteSelected': 'pcHideVolume.command.deleteSelected',
  'command.add': 'pcHideVolume.command.add',
  'row.select': 'pcHideVolume.row.select',
  'row.hideOn': 'pcHideVolume.row.hideOn',
  'row.hideOff': 'pcHideVolume.row.hideOff',
  'row.edit': 'pcHideVolume.row.edit',
  'row.editing': 'pcHideVolume.row.editing',
  'editor.titleCreate': 'pcHideVolume.editor.titleCreate',
  'editor.titleEdit': 'pcHideVolume.editor.titleEdit',
  'editor.nameLabel': 'pcHideVolume.editor.nameLabel',
  'editor.cancel': 'pcHideVolume.editor.cancel',
  'editor.save': 'pcHideVolume.editor.save',
  'menu.add': 'pcHideVolume.menu.add',
  'editor.shapeEditMode': 'pcHideVolume.editor.shapeEditMode',
  'editor.attributesMode': 'pcHideVolume.editor.attributesMode',
  'editor.convertPolygon': 'pcHideVolume.editor.convertPolygon',
  'editor.convertPolygonTip': 'pcHideVolume.editor.convertPolygonTip',
  'editor.deleteSelected': 'pcHideVolume.editor.deleteSelected',
  'editor.guide.beforePlace': 'pcHideVolume.editor.guide.beforePlace',
  'editor.reason.notPlaced': 'pcHideVolume.editor.reason.notPlaced',
  'editor.reason.horizontalOnly': 'pcHideVolume.editor.reason.horizontalOnly',
  'editor.reason.alwaysLevel': 'pcHideVolume.editor.reason.alwaysLevel',
  'editor.reason.selectPoint': 'pcHideVolume.editor.reason.selectPoint',
  'editor.reason.minVertices': 'pcHideVolume.editor.reason.minVertices',
  'editor.name.empty': 'pcHideVolume.editor.name.empty',
  'editor.reject.intersect': 'pcHideVolume.editor.reject.selfIntersection',
  'editor.reject.minVertices': 'pcHideVolume.editor.reject.minVertices',
  defaultName: 'pcHideVolume.editor.defaultName',
  'dialog.deleteTitle': 'pcHideVolume.dialog.deleteTitle',
  'dialog.deleteConfirm': 'pcHideVolume.dialog.deleteConfirm',
  'dialog.bulkDeleteMessage': 'pcHideVolume.dialog.bulkDeleteMessage',
};

const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
const MM_I18N = join(process.cwd(), '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'pc-hide-volume', 'i18n');

describe('UT-6864 区画・配線の原文と辞書', () => {
  it('1. 右パネルに単独の区画 hideVolume として置き、断面の区画には置かない', () => {
    const panel = read('app/right-panel.ts');
    expect(panel).toContain(`<div class="section fill" data-testid="right-section-hideVolume" [hidden]="shown() !== 'hideVolume'"><sv-hide-volume-panel class="grow" /></div>`);
    expect(panel).toMatch(/imports: \[[^\]]*HideVolumePanel[^\]]*\]/);
    // 断面の区画(clip-panel.ts)は 2026-11-07 に廃止した(機能設計 §21.11)。
    expect(existsSync(join(process.cwd(), 'src/renderer/app/clip-panel.ts'))).toBe(false);
  });
  it('2. 区画の要素は mmview2 の右パネル「スペースクリア」と同じ構成・順・class(追加は 1 つで、平面図で描く入口と高さの欄・下書きの欄は持たない)', () => {
    const s = read('app/hide-volume-panel.ts');
    for (const id of ['panel-head', 'search', 'select-all', 'clear-selection', 'sort', 'hide-selected', 'unhide-selected', 'fill', 'delete-selected', 'add', 'empty', 'no-match', 'list', 'row', 'row-check', 'name', 'editing', 'toggle', 'edit', 'embed-split', 'embed'])
      expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    for (const gone of ['new-polygon', 'new-rect', 'draft', 'draft-title', 'draft-close', 'draft-name', 'bottom', 'top', 'draft-vertices', 'height-invalid', 'rejected'])
      expect(s, gone).not.toContain(`data-testid="hide-volume-${gone}"`);
    // 見出し → コマンドバー → 一覧 → 分割ハンドル → 埋め込みの順。コマンドバーは 全選択・解除・並べ替え・(空き)・除去 ON・OFF・削除・追加 の順。
    const order = ['hide-volume-panel-head', 'class="command-bar"', 'hide-volume-select-all', 'hide-volume-clear-selection', 'hide-volume-sort', 'class="spacer"', 'hide-volume-hide-selected', 'hide-volume-unhide-selected', 'hide-volume-fill', 'hide-volume-delete-selected', 'hide-volume-add', 'class="volume-list"', 'hide-volume-embed-split', 'data-testid="hide-volume-embed"'].map((t) => s.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const cls of ['pc-hide-panel', 'cmd-btn cmd-select-all', 'cmd-btn cmd-clear-selection', 'cmd-btn cmd-sort', 'cmd-btn cmd-hide', 'cmd-btn cmd-unhide', 'cmd-btn cmd-fill', 'cmd-btn cmd-delete', 'cmd-btn cmd-add', 'group-gap', 'volume-row', 'volume-row-top', 'row-check', 'poi-icon poi-icon-fallback', 'volume-info', 'volume-title-line', 'volume-name', 'editing-mark', 'volume-meta', 'row-actions', 'status-icon hide-toggle', 'status-icon edit', 'embed-splitter'])
      expect(s, cls).toContain(cls);
    expect(s).toContain('[class.removing]="v.enabled"');
    expect(s).toContain('[class.selected]="checked().has(v.id)"');
    expect(s).toContain(`[class.title-sort-active]="sort() !== 'default'"`);
    // 追加は置く前のセッション、行の編集は編集のセッション、行のダブルクリックは focusRow、ホバーは setHover(直している行は除く)。
    expect(s).toContain('[attr.aria-disabled]="!canAdd() || null" (click)="add()"');
    expect(s).toContain('this.hide.startCreate(null);');
    expect(s).toContain('[attr.aria-disabled]="!hide.canStart() || editing || null"');
    expect(s).toContain('this.hide.startEdit(id);');
    expect(s).toContain('this.hide.focusRow(v.id);');
    expect(s).toContain(`(mouseenter)="!editing && hide.setHover(v.id)" (mouseleave)="!editing && hide.setHover(null)"`);
    expect(s).toContain("this.hide.session()?.targetId ?? null");
    expect(s).toContain('<sv-hide-volume-ops-panel [floating]="false" />');
    expect(s).not.toMatch(/startPolygon|startRect|setBottom|setTop|canSave/);
    // 行の削除・「すべて」のスイッチは持たない(mmview2 の右パネルに無い)。
    expect(s).not.toContain('hide-volume-all');
    expect(s).not.toContain('data-testid="hide-volume-delete"');
  });
  it('3. CSS の値は mmview2 の pc-hide-volume-panel.scss・poi-list-panel.scss・panel-embed-split.ts と同じ', () => {
    const s = read('app/hide-volume-panel.ts');
    for (const rule of [
      '.command-bar { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 2px; margin: 8px 8px 6px; }',
      '.cmd-btn { display: flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; color: var(--muted); background: none; border: 1px solid var(--border); border-radius: 4px;',
      '.cmd-btn .icon { width: 15px; height: 15px; pointer-events: none; }',
      '.empty { margin: 8px; font-size: 12px; color: var(--muted); }',
      '.volume-list { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--border); overflow-y: auto; overflow-anchor: none; flex: 1; min-height: 0; }',
      '.volume-row { display: flex; flex-direction: column; gap: 4px; padding: 7px 8px; border-bottom: 1px solid var(--border); user-select: none; }',
      '.volume-row.removing { background: var(--active-bg); }',
      '.volume-row-top > .poi-icon { width: 32px; height: 32px; }',
      '.volume-name { min-width: 0; font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.volume-name.shown { color: var(--accent); }',
      '.editing-mark { flex: none; padding: 0 6px; font-size: 10px; color: var(--accent); background: color-mix(in srgb, var(--accent) 15%, transparent); border-radius: 8px; }',
      '.volume-meta { display: flex; align-items: center; gap: 10px; font-size: 11px; color: var(--muted); min-width: 0; }',
      '.status-icon { display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: none; border-radius: 4px; background: none; color: var(--muted); cursor: pointer;',
      '.status-icon.on { color: var(--accent); }',
      '.embed-splitter { flex: none; height: 6px; cursor: row-resize; background: var(--border); touch-action: none; }',
    ])
      expect(s, rule).toContain(rule);
  });
  it('4. Viewport・地図・提供の配線(平面図の 2 つ目の PlanInput は持たない)', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const shapes = this\.hide\.shapes\(\);[\s\S]*?c\?\.view\.setHideShapes\(shapes\);/);
    expect(vp).not.toContain('controller.planOn && controller.inputEnabled && hide.editing()');
    expect(vp).not.toContain('hideDraftOverlay');
    expect(vp).toContain('hide.attachView(controller);');
    const map = read('app/floor-map.ts');
    expect(map).toContain('drawMapHide(ctx, hideLayout, this.#hide.selectedId());');
    expect(map).toContain('this.#hideInput.down(x, y, from)');
    expect(map).toContain("this.#hideInput.up() === 'click'");
    const config = read('app.config.ts');
    expect(config).toMatch(/hide\.follow\(instanceId === null \|\| opened === null \? null : \{ instanceId, siteId: opened\.id \}\)/);
    expect(config).toContain("confirm.ask({ title: i18n.t('hideVolume.dialog.deleteTitle'), body: i18n.t('hideVolume.dialog.bulkDeleteMessage', { count }), confirmLabel: i18n.t('hideVolume.dialog.deleteConfirm') })");
    // 外枠に浮いた窓を 3D モデルの窓と並べて置く。
    const shell = read('app/app-shell.ts');
    expect(shell).toContain('<sv-model3d-floating />\n    <sv-hide-volume-floating />');
  });
  it('5. 辞書は ja / en にあり、mmview2 と同じ文言のキーは値が同じ。区画の名前は mmview2 の右ツール rightTool.pcHideVolume と同じ', () => {
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as { hideVolume: Record<string, unknown>; notice: Record<string, unknown> };
      const mm = JSON.parse(readFileSync(join(MM_I18N, `${lang}.json`), 'utf8')) as unknown;
      for (const k of KEYS) {
        const v = lookup(dict.hideVolume, k);
        expect(typeof v, `${lang} ${k}`).toBe('string');
        expect((v as string).length, `${lang} ${k}`).toBeGreaterThan(0);
      }
      for (const [k, mmKey] of Object.entries(MM_SAME)) expect(lookup(dict.hideVolume, k), `${lang} ${k}`).toBe((lookup(mm, mmKey) as string).replace(/\{\{(\w+)\}\}/g, '{$1}'));
      expect(lookup(dict, 'rightToolbar.section.hideVolume')).toBe(lookup(mm, 'rightTool.pcHideVolume'));
      expect(typeof dict.notice['hideVolumeSaveFailed']).toBe('string');
      // 平面図で描く方式の文言は持たない(§62.11)。
      for (const gone of ['guideDraw', 'guideEdit', 'bottom', 'top', 'heightInvalid', 'tooMany', 'unit', 'command.addPolygon']) expect(lookup(dict.hideVolume, gone), `${lang} ${gone}`).toBeUndefined();
    }
  });
});

describe('UT-6880 枠線の層の配線: viewport の effect と描く前の同期・副ペイン・view-engine・2D フロアマップの drawn.hides', () => {
  it('UT-6880 viewport は 1 つの effect で volumes・selectedId・hoverId・session を読み、untracked で update と requestRender を呼ぶ', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(
      /effect\(\(\) => \{\s*const c = this\.controller\(\);\s*const volumes = this\.hide\.volumes\(\);\s*const selectedId = this\.hide\.selectedId\(\);\s*const hoverId = this\.hide\.hoverId\(\);\s*const session = this\.hide\.session\(\);\s*const fill = this\.#hideFill\(\);\s*untracked\(\(\) => \{[\s\S]*?this\.#hideOutline\.update\(c === null \? null : \{ volumes, selectedId, hoverId, session: s, fill \}\);\s*this\.#engine\?\.requestRender\(\);/,
    );
    expect(vp).toContain('readonly #hideOutline = new HideVolumeLayer();');
    expect(vp).toContain('engine.scene.add(this.#hideOutline.group);');
    expect(vp).toMatch(/engine\.beforeEachRender\(\(\) => \{\s*this\.#hideOutline\.setView\(hideClipPlanes\(controller\.view\.crop, controller\.view\.depth\), engine\.width, engine\.height\);/);
    expect(vp).toMatch(/ngOnDestroy\(\): void \{[\s\S]*?this\.#hideOutline\.dispose\(\);/);
    expect(vp).toMatch(/pane3dHost: Pane3dHost = \{[\s\S]*?hideOutline: \(\) =>/);
    expect(vp).toMatch(/installRendererProbe\(globalThis, \{[\s\S]*?hideVolume: \(\) => this\.#probeHideVolume\(\)/);
    expect(vp).toMatch(/#probeHideVolume\(\): HideVolumeProbe \| null \{[\s\S]*?outlines: this\.#hideOutline\.probe\(\),\s*preview: this\.#hideOutline\.probePreview\(\),/);
  });
  it('UT-6880 pane-3d は only に群を足し、before に pushView、after に popView', () => {
    const pane = read('app/pane-3d.ts');
    expect(pane).toMatch(/hideOutline\(\): HideVolumeLayer \| null;/);
    expect(pane).toMatch(/const hideOutline = this\.host\(\)\.hideOutline\(\);\s*if \(hideOutline !== null\) only\.push\(hideOutline\.group\);/);
    expect(pane).toMatch(/before: \(scale\) => \{[\s\S]*?hideOutline\?\.pushView\(hideClipPlanes\(c\.view\.crop, slab\), w \* scale, h \* scale\);[\s\S]*?after: \(\) => \{\s*hideOutline\?\.popView\(\);/);
  });
  it('UT-6880 view-engine は localClippingEnabled を真にする', () => {
    expect(read('view/view-engine.ts')).toContain('this.renderer.localClippingEnabled = true;');
  });
  it('UT-6880 floor-map は layoutMapHide の結果から drawn.hides を作り、FloorMapDrawn が hides を持つ', () => {
    const map = read('app/floor-map.ts');
    expect(map).toMatch(/const hideLayout = layoutMapHide\([\s\S]*?const hides: FloorMapDrawn\['hides'\] = hideLayout\.map\(/);
    expect(map).toMatch(/this\.drawn = \{[^\n]*hides \};/);
    expect(read('services/floor-map.service.ts')).toMatch(/readonly hides: readonly \{ readonly id: string; readonly points: readonly \(readonly \[number, number\]\)\[\]; readonly enabled: boolean; readonly selected: boolean \}\[\];/);
  });
});

describe('UT-7247 操作パネルと窓のテンプレートの data-testid と配線の原文', () => {
  it('1. 操作パネルは要素の testid を全部持ち、名前の欄は行の名前と別の hide-volume-name-input で maxlength を付けない', () => {
    const s = read('app/hide-volume-ops-panel.ts');
    expect(s).toContain("selector: 'sv-hide-volume-ops-panel'");
    for (const id of ['ops-title', 'panel-float', 'ops-close', 'mode-prev', 'mode-next', 'mode-expand', 'guide', 'space-site', 'space-object', 'move-step', 'move-preset', 'rotate-step', 'rotate-preset', 'reloc-pivot', 'reloc-level', 'reloc-align', 'delete-point', 'convert-polygon', 'name-input', 'name-error', 'notice', 'cancel', 'save'])
      expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-mode-' + m"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-move-' + a + '-plus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-move-' + a + '-minus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-plus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-minus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-reloc-limit-' + l"`);
    expect(s).not.toContain('data-testid="hide-volume-name"');
    expect(s).not.toMatch(/data-testid="hide-volume-name-input"[^>]*maxlength/);
  });
  it('2. 押せる条件: 置く前のショートカット・回転の X/Y・水平にする・保存は aria-disabled と理由のツールチップで、ハンドラの先頭で捨てる', () => {
    const s = read('app/hide-volume-ops-panel.ts');
    expect(s).toContain(`[attr.aria-disabled]="!placed || null"`);
    expect(s).toContain(`[title]="shortcutReason() ?? ''"`);
    expect(s).toContain("this.i18n.t('hideVolume.editor.reason.notPlaced')");
    expect(s).toContain(`[attr.aria-disabled]="a !== 'z' || null" [title]="a !== 'z' ? i18n.t('hideVolume.editor.reason.horizontalOnly') : ''"`);
    expect(s).toMatch(/data-testid="hide-volume-reloc-level" aria-disabled="true" \[title\]="i18n\.t\('hideVolume\.editor\.reason\.alwaysLevel'\)"/);
    expect(s).toContain(`data-testid="hide-volume-save" [attr.aria-disabled]="hide.saveBlock() !== null || null" [title]="saveReason() ?? ''" (click)="save()"`);
    expect(s).toMatch(/protected save\(\): void \{\s*if \(this\.hide\.saveBlock\(\) !== null\) return;\s*this\.hide\.save\(\);/);
    expect(s).toMatch(/protected pickMode\(mode: HideOpMode\): void \{\s*const s = this\.hide\.session\(\);\s*if \(s === null \|\| shortcutBlock\(s\) !== null\) return;/);
    expect(s).toMatch(/protected rotate\(axis: Axis, sign: 1 \| -1\): void \{\s*if \(axis !== 'z'\) return;\s*this\.hide\.nudgeRotate\(sign\);/);
    expect(s).toMatch(/protected deletePoint\(\): void \{\s*if \(this\.deleteReason\(\) !== null\) return;\s*this\.hide\.removeSelected\(\);/);
    // 座標系は spaceShown のとき、知らせは session.notice のとき、案内文は hideSessionGuideKey。
    expect(s).toContain('@if (showSpace()) {');
    expect(s).toContain('@if (s.notice; as n) {');
    expect(s).toContain('hideSessionGuideKey(s)');
    expect(s).toContain("@if (s.shape!.kind === 'rect') {");
    expect(s).toContain(`[title]="i18n.t('hideVolume.editor.convertPolygonTip')" (click)="hide.toPolygon()"`);
    // 見出しの行は埋め込みのときだけ。題のダブルクリックで形へ寄せる。フローティングは panels.hideVolume.dock へ。
    expect(s).toMatch(/@if \(!floating\(\)\) \{\s*<div class="head-row">/);
    expect(s).toContain('(dblclick)="hide.fitSession()"');
    expect(s).toContain("void this.#settings.patch({ panels: { hideVolume: { dock: 'float' } } });");
    // プリセット・アイコン・並べ方は 3D モデルと共有する。
    expect(s).toContain("from './model3d/mode-shortcut-layout.ts'");
    expect(s).toMatch(/import \{ MOVE_PRESETS, PIVOT_ICONS, PIVOT_LABEL_KEYS, ROTATE_PRESETS, visiblePivots/);
    expect(s).toContain("import { Model3dIcon } from './model3d/model3d-icon.ts';");
  });
  it('3. 浮いた窓は testid と出す条件・閉じる・埋め込む・移動ハンドルのダブルクリック・保存先が panels.hideVolume', () => {
    const s = read('app/hide-volume-floating.ts');
    expect(s).toContain("selector: 'sv-hide-volume-floating'");
    for (const id of ['floating', 'floating-head', 'panel-dock', 'floating-close']) expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    expect(s).toContain('[attr.data-x]="p.x"');
    expect(s).toContain('[attr.data-y]="p.y"');
    expect(s).toContain('<sv-hide-volume-ops-panel [floating]="true" />');
    expect(s).toContain("this.hide.session() !== null && this.#settings.settings().panels.hideVolume.dock === 'float' && this.#site.openHandle() !== null");
    expect(s).toContain('data-testid="hide-volume-floating-close"');
    expect(s).toMatch(/data-testid="hide-volume-floating-close"[^>]*\(click\)="hide\.cancel\(\)"/);
    expect(s).toMatch(/data-testid="hide-volume-floating-head"[^>]*\(dblclick\)="hide\.fitSession\(\)"/);
    expect(s).toContain("void this.#settings.patch({ panels: { hideVolume: { dock: 'embed' } } });");
    expect(s).toContain('void this.#settings.patch({ panels: { hideVolume: { x: Math.round(end.x), y: Math.round(end.y) } } });');
    expect(s).toContain('void this.#settings.patch({ panels: { hideVolume: { width } } });');
    expect(s).toContain("from '../model3d-dock/floating-layout.ts'");
    // ロック・表示の見出しのボタンは置かない。
    expect(s).not.toContain('sv-model3d-head-actions');
  });
  it('4. 埋め込みは分割ハンドルのドラッグを離す・取り消し・捕捉を失ったときに 1 回だけ embedHeight へ保存する', () => {
    const s = read('app/hide-volume-panel.ts');
    expect(s).toContain("this.hide.session() !== null && this.#settings.settings().panels.hideVolume.dock === 'embed'");
    expect(s).toContain('resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.hideVolume.embedHeight, this.#bodyHeight())');
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) expect(s, ev).toContain(`handle.addEventListener('${ev}', end);`);
    expect(s).toContain('if (done) return;');
    expect(s).toContain('panels: { hideVolume: { embedHeight:');
    expect(s).toContain('new ResizeObserver(read)');
  });
});

describe('UT-7248 区画・メニュー・描画を編集の原文と辞書の ja / en', () => {
  it('1. メニューは項目 hideVolume を clearSpace のとき place によらず最後に出す', () => {
    const s = read('app/model3d/view-menu.ts');
    expect(s).toContain("export type ViewMenuItem = 'load' | 'fromLibrary' | 'drawPolygon' | 'drawRect' | 'hideVolume';");
    expect(s).toContain('readonly clearSpace = input(false);');
    expect(s).toContain(`<button type="button" role="menuitem" data-testid="view-menu-hide-volume" (click)="chosen.emit('hideVolume')"><sv-m3d-icon name="clearSpace" /><span>{{ i18n.t('hideVolume.menu.add') }}</span></button>`);
    // place の @if の外で、描画の項目より後。
    expect(s.indexOf('@if (clearSpace())')).toBeGreaterThan(s.indexOf('data-testid="view-menu-draw-rect"'));
    expect(s).toMatch(/\}\s*\}\s*@if \(clearSpace\(\)\) \{/);
  });
  it('2. 描画を編集はスペースクリアのセッションの間押せず、外枠に浮いた窓を置く', () => {
    expect(read('app/model3d/model3d-row.ts')).toContain('(this.#hide?.editing() ?? false)');
    expect(read('app/app-shell.ts')).toMatch(/imports: \[[^\]]*HideVolumeFloating[^\]]*\]/);
  });
  it('3. 操作パネルが引く辞書のキーは ja / en に揃って在り、文言は機能設計 §62.4.10・詳細設計 §62.20.3 のとおり', () => {
    const ops = read('app/hide-volume-ops-panel.ts');
    const keys = new Set([...ops.matchAll(/'((?:hideVolume|model3d)\.[A-Za-z.]+)'/g)].map((m) => m[1]!));
    for (const k of Object.values(HIDE_MODE_LABEL_KEYS)) keys.add(k);
    for (const k of Object.values(HIDE_SAVE_BLOCK_KEYS)) keys.add(k);
    for (const k of Object.values(HIDE_NOTICE_KEYS)) keys.add(k);
    for (const g of ['beforePlace', 'transform', 'relocate', 'shapeRect', 'shapePolygon', 'attributes']) keys.add(`hideVolume.editor.guide.${g}`);
    const dicts = ['ja', 'en'].map((l) => JSON.parse(read(`i18n/${l}.json`)) as unknown);
    for (const k of keys) {
      // 文字列で終わるキーだけを見る(接頭辞の 'model3d.ops.limitValue.' などは除く)。
      if (k.endsWith('.')) continue;
      for (const [i, d] of dicts.entries()) expect(typeof lookup(d, k), `${i === 0 ? 'ja' : 'en'} ${k}`).toBe('string');
    }
    const [ja, en] = dicts;
    expect(lookup(ja, 'hideVolume.menu.add')).toBe('スペースクリアを追加');
    expect(lookup(en, 'hideVolume.menu.add')).toBe('Add Clear Space here');
    expect(lookup(ja, 'hideVolume.editor.reason.invalidShape')).toBe('形の条件を満たしていません');
    expect(lookup(ja, 'hideVolume.editor.reject.vertexLimit')).toBe('頂点は 64 個までです。');
    expect(lookup(en, 'hideVolume.editor.reject.vertexLimit')).toBe('Up to 64 vertices.');
    expect(lookup(ja, 'hideVolume.editor.name.tooLong')).toBe('名前は 100 文字までです。');
    expect(lookup(ja, 'hideVolume.editor.guide.beforePlace')).toBe('点群をクリックすると、その位置に 2 m × 2 m の矩形のスペースクリアを置きます。');
    expect(lookup(ja, 'hideVolume.editor.guide.attributes')).toBe('名前を付けて保存します。');
    expect(lookup(ja, 'hideVolume.editor.convertPolygonTip')).toBe('矩形には戻せません');
  });
  it('4. viewport は持ち手・層・ギズモを載せ、メニューの当たりを点群の源だけで取り、パノラマの置く前のクリックと 3D モデルの退きを配線し、app.config は排他の片付けと終わりを置く', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toContain('this.#startHideSession(engine, controller);');
    expect(vp).toMatch(/#startHideSession\(engine: ViewEngine, controller: SiteViewController\): void \{[\s\S]*?new HideHandleLayer\(engine\.scene\)[\s\S]*?new TransformGizmo\(\)[\s\S]*?this\.#modelLayer\?\.overlay\.add\(gizmo\.root\)[\s\S]*?new HideSessionInput\(\{[\s\S]*?controller\.useHideSession\(input\), engine\.beforeEachRender\(\(\) => input\.prepareFrame\(\)\)/);
    expect(vp).toContain('pickNearest([controller.cloudPickable], query)');
    expect(vp).toContain('[clearSpace]="m.clear !== null"');
    expect(vp).toMatch(/surfaceClick: \(_x, _y, hit\) => \{\s*if \(!this\.hide\.placing\(\) \|\| hit === null\) return false;\s*this\.hide\.place\(hit\.point\);/);
    expect(vp).toMatch(/menu: \(x, y, hit\) => \{\s*\/\/[^\n]*\n\s*if \(this\.hide\.editing\(\)\) return;/);
    expect(vp).toContain('measureTool: () => this.measure.tool() !== null || this.#draw.active() || this.hide.editing(),');
    expect(vp).toMatch(/if \(item === 'hideVolume'\) \{[\s\S]*?this\.hide\.startCreate\(m\.clear\.point\);[\s\S]*?panels: \{ right: \{ open: true, section: 'hideVolume' \} \}/);
    const cfg = read('app.config.ts');
    expect(cfg).toContain('busy: () => volume.measuring() || draw.active(),');
    expect(cfg).toMatch(/beforeStart: \(\) => \{\s*scene\.select\(null\);\s*measure\.tool\.set\(null\);/);
    expect(cfg).toContain('if (volume.measuring() || measure.tool() !== null || scene.selectedId() !== null) untracked(() => hide.cancel());');
    const svc = read('view/site-view-controller.ts');
    expect(svc).toMatch(/useHideSession\(hide: SiteHideSession\): \(\) => void \{[\s\S]*?this\.#claims\.unshift\(claim\);[\s\S]*?down: \(x, y, time, press\) => !hide\.active\(\) && crop\.down\(x, y, time, press\),/);
    expect(svc).toContain('if (this.#hide?.placing() === true) return;');
    const pano = read('view/pano-view-controller.ts');
    expect(pano).toContain("else if (id === null && this.#deps.events.surfaceClick?.(x, y, this.#hitAt(x, y)) !== true) this.#deps.events.poiPointer?.({ kind: 'click', x, y });");
  });
});

describe('UT-7267 配線: viewport は塗る範囲を設定から層の状態へ渡す effect、描く前の setTopFill、試験の口の fill を持つ', () => {
  it('UT-7267 1〜4', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toContain('readonly #hideFill = computed(() => this.#settings.settings().panels.hideVolume.fill);');
    expect(vp).toMatch(/const fill = this\.#hideFill\(\);\s*untracked\(\(\) => \{[\s\S]*?this\.#hideOutline\.update\(c === null \? null : \{ volumes, selectedId, hoverId, session: s, fill \}\);/);
    expect(vp).toMatch(/engine\.beforeEachRender\(\(\) => \{\s*this\.#hideOutline\.setView\([^\n]*\);\s*this\.#hideOutline\.setTopFill\(this\.#hideInput\?\.topFill \?\? false\);\s*\}\)/);
    expect(vp).toMatch(/#probeHideVolume\(\): HideVolumeProbe \| null \{[\s\S]*?fill: this\.#hideOutline\.probeFill\(\),/);
    // 塗る範囲を書くのはトグルだけ(effect の中で fill を patch しない)。
    expect(vp).not.toMatch(/patch\(\{ panels: \{ hideVolume: \{ fill/);
  });
});

/** コマンドバーの中の hide-volume-fill のボタンの要素(開きタグから閉じタグまで)。 */
const fillButton = (src: string): string => /<button[^>]*data-testid="hide-volume-fill"[\s\S]*?<\/button>/.exec(src)![0];
/** CSS の規則の宣言。 */
const rule = (src: string, sel: string): string => new RegExp(`${sel.replace(/\./g, '\\.')} \\{([^}]*)\\}`).exec(src)![1]!.trim();

describe('UT-7272 区画のトグル hide-volume-fill は除去 OFF の後の group-gap の後に 1 つだけのグループで置かれ、全面のときアクセントと aria-pressed を出し、いつも押せる', () => {
  it('UT-7272 1〜5', () => {
    const src = read('app/hide-volume-panel.ts');
    const order = ['hide-volume-unhide-selected', 'hide-volume-fill', 'hide-volume-delete-selected', 'hide-volume-add'].map((t) => src.indexOf(`data-testid="${t}"`));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
    // 除去 OFF のボタンの閉じ → group-gap → hide-volume-fill のボタン → 次の group-gap(1 つだけのグループ)
    expect(src).toMatch(/data-testid="hide-volume-unhide-selected"[\s\S]*?<\/button>\s*(<!--[\s\S]*?-->\s*)?<span class="group-gap"><\/span>\s*<button[^>]*data-testid="hide-volume-fill"[\s\S]*?<\/button>\s*(<!--[\s\S]*?-->\s*)?@if \(hide\.volumes\(\)\.length > 0\) \{\s*<span class="group-gap"><\/span>/);
    const btn = fillButton(src);
    expect(btn).toContain('class="cmd-btn cmd-fill"');
    expect(btn).toContain('[class.fill-all-active]="fillAll()"');
    expect(btn).toContain('[attr.aria-pressed]="fillAll()"');
    expect(btn).toContain(`[title]="i18n.t('hideVolume.command.fillAllFaces')"`);
    expect(btn).toContain(`[attr.aria-label]="i18n.t('hideVolume.command.fillAllFaces')"`);
    expect(btn).toContain('icons.fillAll');
    expect(btn).toContain('(click)="toggleFill()"');
    expect(btn).not.toContain('aria-disabled');
    expect(btn).not.toContain('disabled');
    expect(rule(src, '.cmd-btn.fill-all-active')).toBe(rule(src, '.cmd-btn.title-sort-active'));
    expect(src).toContain("protected readonly fillAll = computed(() => this.#settings.settings().panels.hideVolume.fill === 'all');");
  });
});

type FakeSettings = Pick<SettingsService, 'settings' | 'patch'>;
type HideCalls = Pick<HideVolumeService, 'volumes' | 'session' | 'editing' | 'selectedId' | 'canAdd' | 'canStart' | 'setEnabled' | 'toggle' | 'startCreate' | 'startEdit' | 'setHover' | 'removeMany' | 'focusRow'>;

/** 部品の押下の口と画面の間の状態(protected を試験から読む)。 */
interface PanelView {
  fillAll(): boolean;
  toggleFill(): void;
  checked: { (): ReadonlySet<string>; set(v: ReadonlySet<string>): void };
  sort: { (): string; set(v: 'default' | 'asc' | 'desc'): void };
  query: { (): string; set(v: string): void };
}

function makePanel(fill: HideFillMode): { panel: PanelView; patches: SettingsPatch[]; hideCalls: () => number } {
  const settings = signal<AppSettings>(mergeSettings(DEFAULT_SETTINGS, { panels: { hideVolume: { fill } } }));
  const patches: SettingsPatch[] = [];
  const fakeSettings: FakeSettings = {
    settings,
    patch: async (p: SettingsPatch) => {
      patches.push(p);
      return true;
    },
  };
  const fn = vi.fn();
  const hide: HideCalls = {
    volumes: signal([]),
    session: signal(null),
    editing: computed(() => false),
    selectedId: signal(null),
    canAdd: computed(() => true),
    canStart: computed(() => true),
    setEnabled: (...a) => void fn('setEnabled', ...a),
    toggle: (...a) => void fn('toggle', ...a),
    startCreate: (...a) => void fn('startCreate', ...a),
    startEdit: (...a) => void fn('startEdit', ...a),
    setHover: (...a) => void fn('setHover', ...a),
    removeMany: async (...a) => (fn('removeMany', ...a), true),
    focusRow: (...a) => void fn('focusRow', ...a),
  };
  const injector = Injector.create({
    providers: [
      { provide: SettingsService, useValue: fakeSettings },
      { provide: HideVolumeService, useValue: hide },
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
      { provide: ElementRef, useValue: new ElementRef({ getBoundingClientRect: () => ({ height: 0 }) }) },
      { provide: DestroyRef, useValue: { onDestroy: () => () => {} } satisfies Pick<DestroyRef, 'onDestroy'> },
    ],
  });
  const panel = runInInjectionContext(injector, () => new HideVolumePanel()) as unknown as PanelView;
  return { panel, patches, hideCalls: () => fn.mock.calls.length };
}

describe('UT-7273 トグルの押下は塗る範囲を反転する patch だけを呼び、チェック・並べ替え・絞り込み・入切・セッションに触れない', () => {
  it('UT-7273 a〜c', () => {
    for (const [from, to] of [
      ['bottom', 'all'],
      ['all', 'bottom'],
    ] as const) {
      const { panel, patches, hideCalls } = makePanel(from);
      panel.checked.set(new Set(['x']));
      panel.sort.set('asc');
      panel.query.set('q');
      expect(panel.fillAll()).toBe(from === 'all');
      panel.toggleFill();
      expect(patches).toEqual([{ panels: { hideVolume: { fill: to } } }]);
      expect([...panel.checked()]).toEqual(['x']);
      expect(panel.sort()).toBe('asc');
      expect(panel.query()).toBe('q');
      expect(hideCalls()).toBe(0);
    }
  });
});

describe('UT-7275 辞書 hideVolume.command.fillAllFaces が ja / en にあり、mmview2 の値と同じ', () => {
  it('UT-7275 ja・en', () => {
    const want = { ja: '側面・上面も塗る', en: 'Fill side and top faces' } as const;
    for (const lang of ['ja', 'en'] as const) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as unknown;
      const mm = JSON.parse(readFileSync(join(MM_I18N, `${lang}.json`), 'utf8')) as unknown;
      expect(lookup(dict, 'hideVolume.command.fillAllFaces')).toBe(want[lang]);
      expect(lookup(mm, 'pcHideVolume.command.fillAllFaces')).toBe(want[lang]);
    }
  });
});

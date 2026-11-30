// スペースクリアの区画と配線の原文と辞書(詳細設計 §62.8・§62.10・§62.11・§62.21.3・§62.24。塗りは hide-volume-4.yml の UT-7267・UT-7272・UT-7273・UT-7275。単体試験仕様 test-unit/hide-volume.yml の UT-6864)。3D 表示の枠線の層の配線(詳細設計 §62.14.7・§62.14.8。UT-6880)。操作パネル・窓・埋め込み・メニュー・入口・排他の原文と辞書(詳細設計 §62.18〜§62.23。hide-volume-3.yml の UT-7247・UT-7248)。セッション中の排他と 3D モデルのギズモの配線(詳細設計 §62.22。hide-volume-5.yml の UT-7461)。区画・操作パネル・埋め込み・窓・確認・辞書・2D フロアマップの撤去(hide-volume-6.yml の UT-7469〜UT-7476・UT-7485〜UT-7487・UT-7489)。一覧の場所 .list-area(§62.21.3。hide-volume-8.yml の UT-8973)。客のセッションの操作パネル・窓・区画(§62.28。mask.yml の UT-9370〜UT-9372)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DestroyRef, ElementRef, Injector, computed, runInInjectionContext, signal } from '@angular/core';
import { describe, expect, it, vi } from 'vitest';
import { HideVolumePanel } from '../../../src/renderer/app/hide-volume-panel.ts';
import { HIDE_TEXT_KEYS, HideVolumeService, type HideGuest } from '../../../src/renderer/services/hide-volume.service.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';
import { SettingsService, mergeSettings } from '../../../src/renderer/services/settings.service.ts';
import { DEFAULT_SETTINGS, type AppSettings, type HideFillMode, type SettingsPatch } from '../../../src/shared/bridge-api.ts';
import type { HideVolume } from '../../../src/shared/hide-volume.ts';
import { startCreateSession, startEditSession } from '../../../src/renderer/view/hide-volume-session.ts';
import { HideVolumeOpsPanel } from '../../../src/renderer/app/hide-volume-ops-panel.ts';
import { HIDE_MODE_LABEL_KEYS, HIDE_NOTICE_KEYS, HIDE_SAVE_BLOCK_KEYS, placeGuestAttributes } from '../../../src/renderer/app/hide-volume-ops-panel.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const KEYS = [
  'vertices',
  'defaultName',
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
  'command.showOutlines',
  'command.hideOutlines',
  'command.fillAllFaces',
  'command.deleteSelected',
  'command.add',
  'row.select',
  'row.hideOn',
  'row.hideOff',
  'row.showOutline',
  'row.hideOutline',
  'row.edit',
  'row.editing',
  'notice.hideLimit',
  'editor.titleCreate',
  'editor.titleEdit',
  'editor.close',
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
  'editor.guide.placed',
  'editor.reason.notPlaced',
  'editor.reason.selectPoint',
  'editor.reason.minVertices',
  'editor.reason.invalidShape',
  'editor.name.empty',
  'editor.name.tooLong',
  'editor.reject.intersect',
  'editor.reject.vertexLimit',
  'editor.reject.minVertices',
  'dialog.deleteTitle',
  'dialog.deleteConfirm',
  'dialog.bulkDeleteMessage',
  'dialog.bulkDeleteExcluded',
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
  'command.showOutlines': 'pcHideVolume.command.showOutlines',
  'command.hideOutlines': 'pcHideVolume.command.hideOutlines',
  'command.fillAllFaces': 'pcHideVolume.command.fillAllFaces',
  'command.deleteSelected': 'pcHideVolume.command.deleteSelected',
  'command.add': 'pcHideVolume.command.add',
  'row.select': 'pcHideVolume.row.select',
  'row.hideOn': 'pcHideVolume.row.hideOn',
  'row.hideOff': 'pcHideVolume.row.hideOff',
  'row.showOutline': 'pcHideVolume.row.showOutline',
  'row.hideOutline': 'pcHideVolume.row.hideOutline',
  'notice.hideLimit': 'pcHideVolume.notice.hideLimit',
  'row.edit': 'pcHideVolume.row.edit',
  'row.editing': 'pcHideVolume.row.editing',
  'editor.titleCreate': 'pcHideVolume.editor.titleCreate',
  'editor.titleEdit': 'pcHideVolume.editor.titleEdit',
  'editor.nameLabel': 'pcHideVolume.editor.nameLabel',
  'editor.cancel': 'pcHideVolume.editor.cancel',
  'editor.save': 'pcHideVolume.editor.save',
  // menu.add は照合しない: mmview2 は試行版の印 (Beta) を付けるが、SiteVantage は付けない(2026-11-21 ユーザー決定。詳細設計 §62.11)。
  'editor.shapeEditMode': 'pcHideVolume.editor.shapeEditMode',
  'editor.attributesMode': 'pcHideVolume.editor.attributesMode',
  'editor.convertPolygon': 'pcHideVolume.editor.convertPolygon',
  'editor.convertPolygonTip': 'pcHideVolume.editor.convertPolygonTip',
  'editor.deleteSelected': 'pcHideVolume.editor.deleteSelected',
  'editor.guide.beforePlace': 'pcHideVolume.editor.guide.beforePlace',
  'editor.guide.placed': 'pcHideVolume.editor.guide.placed',
  'editor.reason.invalidShape': 'pcHideVolume.editor.reason.invalidShape',
  'editor.reason.notPlaced': 'pcHideVolume.editor.reason.notPlaced',
  'editor.reason.selectPoint': 'pcHideVolume.editor.reason.selectPoint',
  'editor.reason.minVertices': 'pcHideVolume.editor.reason.minVertices',
  'editor.name.empty': 'pcHideVolume.editor.name.empty',
  'editor.reject.intersect': 'pcHideVolume.editor.reject.selfIntersection',
  'editor.reject.minVertices': 'pcHideVolume.editor.reject.minVertices',
  defaultName: 'pcHideVolume.editor.defaultName',
  'dialog.deleteTitle': 'pcHideVolume.dialog.deleteTitle',
  'dialog.deleteConfirm': 'pcHideVolume.dialog.deleteConfirm',
  'dialog.bulkDeleteMessage': 'pcHideVolume.dialog.bulkDeleteMessage',
  'dialog.bulkDeleteExcluded': 'pcHideVolume.dialog.bulkDeleteExcluded',
};

const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
const MM_I18N = join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'pc-hide-volume', 'i18n');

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
    // 埋め込みの枠(分割ハンドル・箱・見出し・本体)はマスクの区画と共有の部品 hide-volume-embed.ts に移した(§62.21.3・§73.5.2)。
    const e = read('app/hide-volume-embed.ts');
    for (const id of ['panel-head', 'search', 'select-all', 'clear-selection', 'sort', 'hide-selected', 'unhide-selected', 'show-outline-selected', 'hide-outline-selected', 'fill', 'delete-selected', 'add', 'empty', 'no-match', 'list', 'row', 'row-check', 'name', 'editing', 'toggle', 'outline-toggle', 'edit', 'notice'])
      expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    for (const id of ['embed-split', 'embed', 'ops-title', 'panel-float', 'ops-close']) expect(e, id).toContain(`data-testid="hide-volume-${id}"`);
    for (const gone of ['new-polygon', 'new-rect', 'draft', 'draft-title', 'draft-close', 'draft-name', 'bottom', 'top', 'draft-vertices', 'height-invalid', 'rejected'])
      expect(s, gone).not.toContain(`data-testid="hide-volume-${gone}"`);
    // 見出し → コマンドバー → 一覧 → 分割ハンドル → 埋め込み → 知らせの行の順。コマンドバーは 全選択・解除・並べ替え・(空き)・除去 ON・OFF・形状表示・非表示・塗り・削除・追加 の順。
    // 行のボタンは 除去・形状の表示・編集 の順。
    const order = ['hide-volume-panel-head', 'class="command-bar"', 'hide-volume-select-all', 'hide-volume-clear-selection', 'hide-volume-sort', 'class="spacer"', 'hide-volume-hide-selected', 'hide-volume-unhide-selected', 'hide-volume-show-outline-selected', 'hide-volume-hide-outline-selected', 'hide-volume-fill', 'hide-volume-delete-selected', 'hide-volume-add', 'class="volume-list"', 'data-testid="hide-volume-toggle"', 'data-testid="hide-volume-outline-toggle"', 'data-testid="hide-volume-edit"', '<sv-hide-volume-embed ', 'data-testid="hide-volume-notice"'].map((t) => s.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const cls of ['pc-hide-panel', 'cmd-btn cmd-select-all', 'cmd-btn cmd-clear-selection', 'cmd-btn cmd-sort', 'cmd-btn cmd-hide', 'cmd-btn cmd-unhide', 'cmd-btn cmd-show-outline', 'cmd-btn cmd-hide-outline', 'cmd-btn cmd-fill', 'cmd-btn cmd-delete', 'cmd-btn cmd-add', 'group-gap', 'volume-row', 'volume-row-top', 'row-check', 'poi-icon poi-icon-fallback', 'volume-info', 'volume-title-line', 'volume-name', 'editing-mark', 'volume-meta', 'row-actions', 'status-icon hide-toggle', 'status-icon outline-toggle', 'status-icon edit'])
      expect(s, cls).toContain(cls);
    for (const cls of ['embed-splitter', 'embed-header', 'embed-title', 'embed-body']) expect(e, cls).toContain(cls);
    expect(s).toContain('[class.removing]="v.enabled"');
    expect(s).toContain('[class.selected]="checked().has(v.id)"');
    expect(s).toContain(`[class.title-sort-active]="sort() !== 'default'"`);
    // 追加は置く前のセッション、行の編集は編集のセッション、行のダブルクリックは viewVolume、ホバーは setHover(直している行は除く)。選んだ立体の印は持たない。
    expect(s).toContain('[attr.aria-disabled]="!hide.canStart() || null" (click)="add()"');
    expect(s).toContain('this.hide.startCreate(null);');
    expect(s).toContain('[attr.aria-disabled]="!hide.canStart() || editing || null"');
    expect(s).toContain('this.hide.startEdit(id);');
    expect(s).toContain('this.hide.viewVolume(v.id);');
    expect(s).not.toMatch(/focusRow|selectVolume|selectedId|class\.current|canAdd/);
    expect(s).toContain("event.target.closest('button, input, select, textarea') !== null");
    expect(s).toContain(`(click)="!editing && hide.setOutlined(v.id, !outlined)"`);
    expect(s).toContain('this.hide.setOutlinedMany(this.checkedIds(), on);');
    // 削除はセッションの間も押せる(直している行は bulkDeleteTargets が外す)。
    expect(s).toContain('data-testid="hide-volume-delete-selected" [svTooltip]="i18n.t(\'hideVolume.command.deleteSelected\')" [attr.aria-label]="i18n.t(\'hideVolume.command.deleteSelected\')" [attr.aria-disabled]="noneChecked() || null"');
    expect(s).toContain('bulkDeleteTargets(this.rows(), new Set(this.checkedIds()), this.editingId())');
    // 名前は aria-label、吹き出しは svTooltip(行のボタンは左)。title 属性は付けない。
    expect(s).not.toMatch(/\[title\]=|\stitle="/);
    expect(s).toContain('svTooltipPosition="left"');
    expect(s).toContain(`(mouseenter)="hide.setHover(v.id)" (mouseleave)="hide.setHover(null)"`);
    expect(s).toContain("this.hide.session()?.targetId ?? null");
    expect(s).toContain('<sv-hide-volume-embed [heading]="embedTitle()" [bodyHeight]="bodyHeight()" />');
    expect(e).toContain('<div class="embed-body">\n          <sv-hide-volume-ops-panel />');
    expect(e).toContain('(dblclick)="hide.viewSession()"');
    expect(s).not.toMatch(/startPolygon|startRect|setBottom|setTop|canSave/);
    // 行の削除・「すべて」のスイッチは持たない(mmview2 の右パネルに無い)。
    expect(s).not.toContain('hide-volume-all');
    expect(s).not.toContain('data-testid="hide-volume-delete"');
  });
  it('3. CSS の値は mmview2 の pc-hide-volume-panel.scss・poi-list-panel.scss・panel-embed-split.ts と同じ', () => {
    // 埋め込みの枠の CSS は共有の部品 hide-volume-embed.ts にある(§62.21.3)。
    const s = read('app/hide-volume-panel.ts') + read('app/hide-volume-embed.ts');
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
      '.hide-volume-panel-head { flex: none; display: flex; align-items: center; height: 34px; padding: 0 6px 0 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--border); }',
      '.embed-splitter { flex: none; position: relative; height: 10px; margin: -2px 0; cursor: row-resize; touch-action: none; }',
      ".embed-splitter::before { content: ''; position: absolute; left: 0; right: 0; top: 50%; height: 1px; background: var(--border); }",
      ".embed-splitter::after { content: ''; position: absolute; left: 50%; top: 50%; width: 24px; height: 2px; margin: -1px 0 0 -12px; border-radius: 1px; background: var(--muted); }",
      '.embed-splitter:hover::after { background: var(--accent); }',
      '.embed-header { flex: none; display: flex; align-items: center; gap: 2px; height: 26px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }',
      'margin-right: 56px;',
      '.embed-body { flex: 1; min-height: 0; padding-top: 4px; overflow-y: auto; display: flex; flex-direction: column; }',
      '.notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }',
    ])
      expect(s, rule).toContain(rule);
    // 検索のクリアの × は線の太さ 2。
    expect(s).toMatch(/data-testid="hide-volume-search-clear"[\s\S]*?stroke-width="2"/);
  });
  it('4. Viewport・提供の配線(2D フロアマップはスペースクリアを持たない。§62.9)', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const shapes = this\.hide\.shapes\(\);[\s\S]*?c\?\.view\.setHideShapes\(shapes\);/);
    expect(vp).not.toContain('controller.planOn && controller.inputEnabled && hide.editing()');
    expect(vp).not.toContain('hideDraftOverlay');
    expect(vp).toMatch(/hide\.attachView\(\{\s*camera: \(\) => controller\.navigator\.camera,[\s\S]*?placeViewAt: \(camera, target\) => controller\.placeViewAt\(camera, target\),/);
    // 2D フロアマップは作成・編集中の 1 つを描いて操作する(§62.27。配線は UT-8826)。
    expect(read('app/floor-map.ts')).toContain('readonly #hide = inject(HideVolumeService);');
    expect(existsSync(join(ROOT, 'view/map-hide-volume.ts'))).toBe(true);
    const config = read('app.config.ts');
    expect(config).toMatch(/hide\.follow\(instanceId === null \|\| opened === null \? null : \{ instanceId, siteId: opened\.id \}\)/);
    // まとめての削除の確認は件数・外した数の行・layout 'framed'。1 件ずつの削除の確認は持たない。
    expect(config).toMatch(/confirmRemoveMany: \(count, excluded\) =>\s*confirm\.ask\(\{\s*title: i18n\.t\('hideVolume\.dialog\.deleteTitle'\),\s*body: i18n\.t\('hideVolume\.dialog\.bulkDeleteMessage', \{ count \}\),\s*\.\.\.\(excluded > 0 \? \{ lines: \[i18n\.t\('hideVolume\.dialog\.bulkDeleteExcluded', \{ count: excluded \}\)\] \} : \{\}\),\s*confirmLabel: i18n\.t\('hideVolume\.dialog\.deleteConfirm'\),\s*layout: 'framed',/);
    expect(config).not.toContain('confirmRemove:');
    expect(config).not.toContain('hideVolume.deleteConfirm');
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

describe('UT-6880 枠線の層の配線: viewport の effect と描く前の同期・副ペイン・view-engine', () => {
  it('UT-6880 viewport は 1 つの effect で volumes・outlined・hoverId・session を読み、untracked で update と requestRender を呼ぶ', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(
      /effect\(\(\) => \{\s*const c = this\.controller\(\);\s*const volumes = this\.hide\.volumes\(\);\s*const outlined = this\.hide\.outlined\(\);\s*const hoverId = this\.hide\.hoverId\(\);\s*const session = this\.hide\.session\(\);\s*const guest = this\.hide\.guest\(\);\s*const fill = this\.#hideFill\(\);\s*untracked\(\(\) => \{[\s\S]*?this\.#hideOutline\.update\(c === null \? null : \{ volumes, outlined, hoverId, session: s, fill \}\);\s*this\.#engine\?\.requestRender\(\);/,
    );
    expect(vp).not.toContain('hide.selectedId');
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
});

describe('UT-7247 操作パネルと窓のテンプレートの data-testid と配線の原文', () => {
  it('1. 操作パネルは要素の testid を全部持ち、名前の欄は行の名前と別の hide-volume-name-input で maxlength を付けない', () => {
    const s = read('app/hide-volume-ops-panel.ts');
    expect(s).toContain("selector: 'sv-hide-volume-ops-panel'");
    for (const id of ['mode-prev', 'mode-next', 'mode-expand', 'guide', 'space-site', 'space-object', 'move-step', 'move-preset', 'rotate-step', 'rotate-preset', 'reloc-pivot', 'reloc-level', 'reloc-align', 'delete-point', 'convert-polygon', 'name-input', 'name-error', 'ops-notice', 'cancel', 'save'])
      expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-mode-' + m"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-move-' + a + '-plus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-move-' + a + '-minus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-plus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-minus'"`);
    expect(s).toContain(`[attr.data-testid]="'hide-volume-reloc-limit-' + l"`);
    expect(s).not.toContain('data-testid="hide-volume-name"');
    expect(s).not.toMatch(/data-testid="hide-volume-name-input"[^>]*maxlength/);
    // 見出し(題・姿の切り替え・閉じる)は宿が持つ。区画の知らせの行と testid を分ける。
    for (const gone of ['ops-title', 'panel-float', 'ops-close', 'notice']) expect(s, gone).not.toContain(`data-testid="hide-volume-${gone}"`);
    expect(s).not.toMatch(/= input(<[^>]*>)?\(/);
    // 理由と知らせのキーの対応(§62.20.2)。
    expect(HIDE_SAVE_BLOCK_KEYS).toEqual({ notPlaced: 'hideVolume.editor.reason.notPlaced', invalidShape: 'hideVolume.editor.reason.invalidShape', nameEmpty: 'hideVolume.editor.name.empty', nameTooLong: 'hideVolume.editor.name.tooLong' });
    expect(HIDE_NOTICE_KEYS).toEqual({ intersect: 'hideVolume.editor.reject.intersect', vertexLimit: 'hideVolume.editor.reject.vertexLimit', minVertices: 'hideVolume.editor.reject.minVertices' });
    // 量の欄は min・step を付けず、打つたびに反映する。
    expect(s).toContain('<input id="sv-hide-move-amount" type="number" data-testid="hide-volume-move-step" [value]="s.moveStepMm" (input)="setMoveStep($event)" />');
    expect(s).toContain('<input id="sv-hide-rotate-amount" type="number" data-testid="hide-volume-rotate-step" [value]="s.rotateStepDeg" (input)="setRotateStep($event)" />');
    // 並び: ショートカット → 座標系 → モードの欄 → 案内文 → ポリゴン化 → 知らせ → 保存の行。
    const order = ['class="mode-shortcuts"', 'class="mode-shortcut-divider"', '@if (showSpace())', '@switch (mode)', 'data-testid="hide-volume-guide"', 'data-testid="hide-volume-convert-polygon"', 'data-testid="hide-volume-ops-notice"', 'class="save-row"'].map((t) => s.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(s).toContain('<span class="required">*</span>');
    expect(s).toContain('.save-row { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }');
    expect(s).toContain('.convert-polygon { display: inline-flex; align-items: center; align-self: flex-start; gap: 4px; }');
    expect(s).toContain('.deform-block .delete-selected span { font-size: 13px; color: var(--app-fg); }');
    expect(s).toMatch(/class="reloc-btn delete-selected"[^\n]*>\s*<span>\{\{ i18n\.t\('hideVolume\.editor\.deleteSelected'\) \}\}<\/span>\s*<\/button>/);
  });
  it('2. 押せる条件: 置く前のショートカット・保存は aria-disabled と理由のツールチップで、ハンドラの先頭で捨てる(回転の 6 つと水平にするは押せる。§62.20.2)', () => {
    const s = read('app/hide-volume-ops-panel.ts');
    expect(s).toContain(`[attr.aria-disabled]="!placed || null"`);
    expect(s).toContain('[svTooltip]="shortcutReason()"');
    expect(s).toContain("this.i18n.t('hideVolume.editor.reason.notPlaced')");
    // ▲▼・すべて表示は置く前も押せる。
    expect(s).toContain(`data-testid="hide-volume-mode-prev" [attr.aria-label]="i18n.t('model3d.ops.shortcutPrev')" [attr.aria-disabled]="shortcutRow() === 0 || null" (click)="moveShortcutRow(-1)"`);
    expect(s).toContain(`data-testid="hide-volume-mode-expand" [attr.aria-expanded]="shortcutsExpanded()" (click)="shortcutsExpanded.set(!shortcutsExpanded())"`);
    expect(s).not.toContain('horizontalOnly');
    expect(s).not.toContain('alwaysLevel');
    expect(s).toContain(`data-testid="hide-volume-save" [attr.aria-disabled]="hide.saveBlock() !== null || null" [svTooltip]="saveReason()" svTooltipPosition="above" [attr.aria-describedby]="saveReason() === null ? null : reasonId('save')" (click)="save()"`);
    expect(s).toContain('<span class="float-btn-reason" [id]="reasonId(\'save\')">{{ reason }}</span>');
    expect(s).toContain('.float-btn-reason { display: none; }');
    expect(s).not.toMatch(/\[title\]=/);
    expect(s).toMatch(/protected save\(\): void \{\s*if \(this\.hide\.saveBlock\(\) !== null\) return;\s*this\.hide\.save\(\);/);
    expect(s).toMatch(/protected pickMode\(mode: HideOpMode\): void \{\s*const s = this\.hide\.session\(\);\s*if \(s === null \|\| shortcutBlock\(s\) !== null\) return;/);
    expect(s).toContain(`(click)="hide.nudgeRotate(a, 1)"`);
    expect(s).toMatch(/protected deletePoint\(\): void \{\s*if \(this\.deleteReason\(\) !== null\) return;\s*this\.hide\.removeSelected\(\);/);
    // 座標系は spaceShown のとき、知らせは session.notice のとき、案内文は hideSessionGuideKey。
    expect(s).toContain('@if (showSpace()) {');
    expect(s).toContain('@if (s.notice; as n) {');
    expect(s).toContain('hideSessionGuideKey(s)');
    expect(s).toContain("@if (placed && mode === 'shape' && s.shape!.kind === 'rect') {");
    expect(s).toContain(`[svTooltip]="i18n.t('hideVolume.editor.convertPolygonTip')" (click)="hide.toPolygon()"`);
    // 見出しの行は持たない(宿が持つ)。
    expect(s).not.toContain('head-row');
    expect(s).not.toContain('fitSession');
    // プリセット・アイコン・並べ方は 3D モデルと共有する。
    expect(s).toContain("from './model3d/mode-shortcut-layout.ts'");
    expect(s).toMatch(/import \{ MOVE_PRESETS, PIVOT_ICONS, PIVOT_LABEL_KEYS, ROTATE_PRESETS, visiblePivots/);
    expect(s).toContain("import { Model3dIcon } from './model3d/model3d-icon.ts';");
    expect(s).not.toContain('Model3dOpsPanel');
  });
  it('3. 浮いた窓は testid と出す条件・閉じる・埋め込む・移動ハンドルのダブルクリック・保存先が panels.hideVolume', () => {
    const s = read('app/hide-volume-floating.ts');
    expect(s).toContain("selector: 'sv-hide-volume-floating'");
    for (const id of ['floating', 'floating-head', 'panel-dock', 'floating-close']) expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    expect(s).toContain('[attr.data-x]="p.x"');
    expect(s).toContain('[attr.data-y]="p.y"');
    expect(s).toContain('<sv-hide-volume-ops-panel />');
    expect(s).toContain("this.hide.session() !== null && this.#settings.settings().panels.hideVolume.dock === 'float' && this.#site.openHandle() !== null");
    expect(s).toContain('data-testid="hide-volume-floating-close"');
    expect(s).toMatch(/data-testid="hide-volume-floating-close"[^>]*\(click\)="hide\.cancel\(\)"/);
    expect(s).toMatch(/data-testid="hide-volume-floating-close" \[svTooltip\]="i18n\.t\('hideVolume\.editor\.close'\)" svTooltipPosition="left" \[attr\.aria-label\]="i18n\.t\('hideVolume\.editor\.close'\)"/);
    expect(s).toMatch(/data-testid="hide-volume-floating-head"[^>]*\(dblclick\)="hide\.viewSession\(\)"/);
    expect(s).not.toMatch(/\[title\]=/);
    expect(s).toContain("void this.#settings.patch({ panels: { hideVolume: { dock: 'embed' } } });");
    expect(s).toContain('void this.#settings.patch({ panels: { hideVolume: { x: Math.round(end.x), y: Math.round(end.y) } } });');
    expect(s).toContain('void this.#settings.patch({ panels: { hideVolume: { width } } });');
    expect(s).toContain("from '../model3d-dock/floating-layout.ts'");
    // ロック・表示の見出しのボタンは置かない。
    expect(s).not.toContain('sv-model3d-head-actions');
    expect(read('app/app-shell.ts').match(/<sv-hide-volume-floating \/>/g)).toHaveLength(1);
  });
  it('4. 埋め込みは分割ハンドルのドラッグを離す・取り消し・捕捉を失ったときに 1 回だけ embedHeight へ保存する', () => {
    const s = read('app/hide-volume-panel.ts');
    // ドラッグと保存は共有の部品 hide-volume-embed.ts、本体の高さの読み取りは区画が持つ(§62.21.3)。
    const e = read('app/hide-volume-embed.ts');
    expect(s).toContain("this.hide.session() !== null && this.hide.guest() === null && this.#settings.settings().panels.hideVolume.dock === 'embed'");
    expect(e).toContain('resolveHideEmbedHeight(this.#dragHeight() ?? this.#settings.settings().panels.hideVolume.embedHeight, this.bodyHeight())');
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) expect(e, ev).toContain(`handle.addEventListener('${ev}', end);`);
    expect(e).toContain('if (done) return;');
    expect(e).toContain('panels: { hideVolume: { embedHeight:');
    expect(s).toContain('new ResizeObserver(read)');
  });
});

describe('UT-7248 区画・メニュー・描画を編集の原文と辞書の ja / en', () => {
  it('1. メニューは項目 hideVolume を clearSpace のとき place によらず最後に出す', () => {
    const s = read('app/model3d/view-menu.ts');
    expect(s).toContain("export type ViewMenuItem = 'load' | 'fromLibrary' | 'drawPolygon' | 'drawRect' | 'hideVolume' | 'mask' | 'savePreset';");
    expect(s).toContain('readonly clearSpace = input(false);');
    expect(s).toContain(`<button type="button" role="menuitem" data-testid="view-menu-hide-volume" (click)="chosen.emit('hideVolume')"><sv-m3d-icon name="clearSpace" /><span>{{ i18n.t('hideVolume.menu.add') }}</span></button>`);
    // place の @if の外で、描画の項目より後。
    expect(s.indexOf('@if (clearSpace())')).toBeGreaterThan(s.indexOf('data-testid="view-menu-draw-rect"'));
    expect(s).toMatch(/\}\s*\}\s*@if \(clearSpace\(\)\) \{/);
  });
  it('2. 描画を編集はスペースクリアのセッションの間押せず、外枠に浮いた窓を置く', () => {
    // よそのセッション(パノラマのマスク)の間も押せない(busySession は、よそのセッションが無ければ editing と同じ。§62.28.7)。
    expect(read('app/model3d/model3d-row.ts')).toContain('(this.#hide?.busySession() ?? false)');
    expect(read('app/app-shell.ts')).toMatch(/imports: \[[^\]]*HideVolumeFloating[^\]]*\]/);
  });
  it('3. 操作パネルが引く辞書のキーは ja / en に揃って在り、文言は機能設計 §62.4.10・詳細設計 §62.20.3 のとおり', () => {
    const ops = read('app/hide-volume-ops-panel.ts');
    const keys = new Set([...ops.matchAll(/'((?:hideVolume|model3d)\.[A-Za-z.]+)'/g)].map((m) => m[1]!));
    for (const k of Object.values(HIDE_MODE_LABEL_KEYS)) keys.add(k);
    for (const k of Object.values(HIDE_SAVE_BLOCK_KEYS)) keys.add(k);
    for (const k of Object.values(HIDE_NOTICE_KEYS)) keys.add(k);
    for (const g of ['beforePlace', 'placed']) keys.add(`hideVolume.editor.guide.${g}`);
    const dicts = ['ja', 'en'].map((l) => JSON.parse(read(`i18n/${l}.json`)) as unknown);
    for (const k of keys) {
      // 文字列で終わるキーだけを見る(接頭辞の 'model3d.ops.limitValue.' などは除く)。
      if (k.endsWith('.')) continue;
      for (const [i, d] of dicts.entries()) expect(typeof lookup(d, k), `${i === 0 ? 'ja' : 'en'} ${k}`).toBe('string');
    }
    const [ja, en] = dicts;
    expect(lookup(ja, 'hideVolume.menu.add')).toBe('スペースクリアを追加');
    expect(lookup(en, 'hideVolume.menu.add')).toBe('Add Clear Space here');
    expect(lookup(ja, 'hideVolume.editor.reason.invalidShape')).toBe('形が条件を満たしていません');
    expect(lookup(ja, 'hideVolume.editor.close')).toBe('閉じる');
    expect(lookup(en, 'hideVolume.editor.close')).toBe('Close');
    expect(lookup(ja, 'hideVolume.editor.reject.vertexLimit')).toBe('頂点は 64 個までです。');
    expect(lookup(en, 'hideVolume.editor.reject.vertexLimit')).toBe('Up to 64 vertices.');
    expect(lookup(ja, 'hideVolume.editor.name.tooLong')).toBe('名前は 100 文字までです。');
    expect(lookup(ja, 'hideVolume.editor.guide.beforePlace')).toBe('点群をクリックすると、その位置に 2 m × 2 m の矩形のスペースクリアを置きます。押した面の向きに合わせて、床・天井では水平に、壁では垂直に置きます。');
    expect(lookup(ja, 'hideVolume.editor.guide.placed')).toBe('ギズモ・数値の欄・形状編集のモードのハンドルで形を整えます。隅に載せると出る取っ手で高さを変え、回せます。向きは「回転」のモードで変えられます。形状編集のモードの「領域をポリゴンにする」で多角形にできます。');
    // 持たないキー(モード別の案内文・近すぎる頂点・1 件ずつの削除の確認)。
    for (const d of dicts) for (const gone of ['editor.guide.transform', 'editor.guide.relocate', 'editor.guide.shapeRect', 'editor.guide.shapePolygon', 'editor.guide.attributes', 'editor.reject.tooClose', 'deleteConfirmTitle', 'deleteConfirmBody', 'deleteConfirmOk', 'guideDraw', 'guideEdit', 'bottom', 'top', 'heightInvalid', 'tooMany', 'unit', 'command.addPolygon']) expect(lookup(d, `hideVolume.${gone}`), gone).toBeUndefined();
    expect(lookup(ja, 'hideVolume.editor.convertPolygonTip')).toBe('矩形には戻せません');
  });
  it('4. viewport は持ち手・層・ギズモを載せ、メニューの当たりを点群の源だけで取り、パノラマの置く前のクリックを配線する(app.config の排他は UT-7461)', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toContain('this.#startHideSession(engine, controller);');
    expect(vp).toMatch(/#startHideSession\(engine: ViewEngine, controller: SiteViewController\): void \{[\s\S]*?new HideHandleLayer\(engine\.scene\)[\s\S]*?new TransformGizmo\(\)[\s\S]*?this\.#modelLayer\?\.overlay\.add\(gizmo\.root\)[\s\S]*?new HideSessionInput\(\{[\s\S]*?controller\.useHideSession\(input\), engine\.beforeEachRender\(\(\) => input\.prepareFrame\(\)\)/);
    expect(vp).toContain('pickNearest([controller.cloudPickable], query)');
    expect(vp).toContain('[clearSpace]="m.clear !== null"');
    expect(vp).toContain('const clear = cloud !== null && this.hide.canStart() ? { ...cloud, ...(fit === null ? {} : { normal: fit }) } : null;');
    expect(vp).toContain('this.menu.set({ x, y, hit, place, clear });');
    expect(vp).toMatch(/surfaceClick: \(_x, _y, hit\) => \{\s*if \(!this\.hide\.placing\(\) \|\| hit === null\) return false;\s*this\.hide\.place\(hit\.point, hit\.normal \?\? null\);/);
    expect(vp).toMatch(/menu: \(x, y, hit\) => \{\s*\/\/[^\n]*\n\s*if \(this\.hide\.busySession\(\)\) return;/);
    // 3D モデルの持ち手は計測の道具・描画の間だけ退き、スペースクリアのセッションの間は gizmoOnly で譲る。
    expect(vp).toContain('measureTool: () => this.measure.tool() !== null || this.#draw.active(),');
    expect(vp).toContain('gizmoOnly: () => this.hide.editing(),');
    expect(vp).toMatch(/if \(item === 'hideVolume'\) \{[\s\S]*?this\.hide\.startCreate\(m\.clear\.point, m\.clear\.normal \?\? null\);[\s\S]*?panels: \{ right: \{ open: true, section: 'hideVolume' \} \}/);
    // ギズモの試験の口は 3D モデルとスペースクリアで gizmoProbeHandles を共有する。
    expect(vp).toContain('gizmoHandles: gizmo === null ? [] : gizmoProbeHandles(gizmo, (q) => controller.projectPoint(q)),');
    expect(vp).toContain('const handles = gizmoProbeHandles(m3d.gizmo, px);');
    const cfg = read('app.config.ts');
    expect(cfg).toContain('busy: () => volume.measuring() || draw.active(),');
    const svc = read('view/site-view-controller.ts');
    expect(svc).toMatch(/useHideSession\(hide: SiteHideSession\): \(\) => void \{[\s\S]*?this\.#claims\.unshift\(claim\);[\s\S]*?down: \(x, y, time, press\) => !hide\.active\(\) && crop\.down\(x, y, time, press\),/);
    expect(svc).toContain('if (this.#hide?.placing() === true) return;');
    const pano = read('view/pano-view-controller.ts');
    expect(pano).toContain("if (this.#deps.events.surfaceClick?.(x, y, this.#hitAt(x, y)) !== true) this.#deps.events.poiPointer?.({ kind: 'click', x, y });");
  });
});

describe('UT-7461 配線: app.config の beforeStart は計測の道具を外すだけで 3D モデルの選択を外さず、セッションを終える effect は体積の計測と計測の道具だけを見て、viewport が gizmoOnly と otherGizmoHit を渡す', () => {
  it('UT-7461 1〜4', () => {
    const cfg = read('app.config.ts');
    const factory = /provide: HideVolumeService,[\s\S]*?return hide;/.exec(cfg)![0];
    // 1. beforeStart は tool.set(null) だけ(select(null) を持たない)。
    expect(factory).toContain('beforeStart: () => measure.tool.set(null),');
    expect(factory).not.toContain('select(null)');
    // 2. cancel() の effect は measuring() と tool() を読み、3D モデルの selectedId() を読まない。
    expect(factory).toContain('if (volume.measuring() || measure.tool() !== null) untracked(() => hide.cancel());');
    expect(factory).not.toMatch(/scene\.selectedId\(\)|Model3dSceneService/);
    // 3. setHover(null) の effect は右パネルの開閉と区画を読む。
    expect(factory).toMatch(/const right = settings\.settings\(\)\.panels\.right;\s*if \(!right\.open \|\| right\.section !== 'hideVolume'\) untracked\(\(\) => hide\.setHover\(null\)\);/);
    // 4. viewport は 3D モデルの口に gizmoOnly、持ち手の口に otherGizmoHit(gizmoHitAt)を渡す。
    const vp = read('app/viewport.ts');
    expect(vp).toContain('gizmoOnly: () => this.hide.editing(),');
    expect(vp).toContain('otherGizmoHit: (x, y) => this.#model3d?.gizmoHitAt(x, y) ?? false,');
  });
});

describe('UT-7267 配線: viewport は塗る範囲を設定から層の状態へ渡す effect、描く前の setTopFill、試験の口の fill を持つ', () => {
  it('UT-7267 1〜4', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toContain('readonly #hideFill = computed(() => this.#settings.settings().panels.hideVolume.fill);');
    expect(vp).toMatch(/const outlined = this\.hide\.outlined\(\);[\s\S]*?const fill = this\.#hideFill\(\);\s*untracked\(\(\) => \{[\s\S]*?this\.#hideOutline\.update\(c === null \? null : \{ volumes, outlined, hoverId, session: s, fill \}\);/);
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

describe('UT-7272 区画のトグル hide-volume-fill は形状の非表示の後の group-gap の後に 1 つだけのグループで置かれ、全面のときアクセントと aria-pressed を出し、いつも押せる', () => {
  it('UT-7272 1〜5', () => {
    const src = read('app/hide-volume-panel.ts');
    const order = ['hide-volume-hide-outline-selected', 'hide-volume-fill', 'hide-volume-delete-selected', 'hide-volume-add'].map((t) => src.indexOf(`data-testid="${t}"`));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
    // 形状の非表示のボタンの閉じ → group-gap → hide-volume-fill のボタン → 次の group-gap(1 つだけのグループ)
    expect(src).toMatch(/data-testid="hide-volume-hide-outline-selected"[\s\S]*?<\/button>\s*(<!--[\s\S]*?-->\s*)?<span class="group-gap"><\/span>\s*<button[^>]*data-testid="hide-volume-fill"[\s\S]*?<\/button>\s*(<!--[\s\S]*?-->\s*)?@if \(hide\.volumes\(\)\.length > 0\) \{\s*<span class="group-gap"><\/span>/);
    const btn = fillButton(src);
    expect(btn).toContain('class="cmd-btn cmd-fill"');
    expect(btn).toContain('[class.fill-all-active]="fillAll()"');
    expect(btn).toContain('[attr.aria-pressed]="fillAll()"');
    expect(btn).toContain(`[svTooltip]="i18n.t('hideVolume.command.fillAllFaces')"`);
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
type HideCalls = Pick<HideVolumeService, 'volumes' | 'session' | 'editing' | 'outlined' | 'notice' | 'canStart' | 'setEnabled' | 'toggle' | 'setOutlined' | 'setOutlinedMany' | 'startCreate' | 'startEdit' | 'setHover' | 'removeMany' | 'viewVolume' | 'viewSession'>;

/** 部品の押下の口と画面の間の状態(protected を試験から読む)。 */
interface PanelView {
  fillAll(): boolean;
  toggleFill(): void;
  noneChecked(): boolean;
  bulk(on: boolean): void;
  bulkOutline(on: boolean): void;
  bulkDelete(): void;
  checked: { (): ReadonlySet<string>; set(v: ReadonlySet<string>): void };
  sort: { (): string; set(v: 'default' | 'asc' | 'desc'): void };
  query: { (): string; set(v: string): void };
}

function makePanel(fill: HideFillMode, opts: { volumes?: readonly HideVolume[]; editingId?: string | null } = {}): { panel: PanelView; patches: SettingsPatch[]; hideCalls: () => number; calls: () => unknown[][] } {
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
    volumes: signal(opts.volumes ?? []),
    session: signal(opts.editingId == null ? null : startEditSession(opts.volumes!.find((v) => v.id === opts.editingId)!)),
    editing: computed(() => opts.editingId != null),
    outlined: signal<ReadonlySet<string>>(new Set()),
    notice: signal(null),
    canStart: computed(() => true),
    setEnabled: (...a) => void fn('setEnabled', ...a),
    toggle: (...a) => void fn('toggle', ...a),
    setOutlined: (...a) => void fn('setOutlined', ...a),
    setOutlinedMany: (...a) => void fn('setOutlinedMany', ...a),
    startCreate: (...a) => void fn('startCreate', ...a),
    startEdit: (...a) => void fn('startEdit', ...a),
    setHover: (...a) => void fn('setHover', ...a),
    removeMany: async (...a) => (fn('removeMany', ...a), true),
    viewVolume: (...a) => void fn('viewVolume', ...a),
    viewSession: () => void fn('viewSession'),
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
  return { panel, patches, hideCalls: () => fn.mock.calls.length, calls: () => fn.mock.calls };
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

const hv = (id: string): HideVolume => ({ id, name: id.toUpperCase(), version: 2, origin: [0, 0, 0], orientationDeg: [0, 0, 0], shape: 'polygon', vertices: [[0, 0], [1, 0], [0, 1]], bottom: 0, top: 1, enabled: false });
/** 部品の原文のテンプレートの部分。 */
const template = (src: string): string => /template: `([\s\S]*?)`,\n  styles:/.exec(src)![1]!;

describe('UT-7469 行の右端は除去・形状の表示の目・編集の順で、目は形状の表示で on・aria-pressed・絵・ツールチップを替え、知らせの行は区画の最下段に notice があるときだけ出る', () => {
  it('UT-7469 1〜5', () => {
    const s = read('app/hide-volume-panel.ts');
    const row = /<div class="row-actions">([\s\S]*?)<\/div>\n/.exec(s)![1]!;
    const at = ['data-testid="hide-volume-toggle"', 'data-testid="hide-volume-outline-toggle"', 'data-testid="hide-volume-edit"'].map((t) => row.indexOf(t));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    const eye = /<button[^>]*data-testid="hide-volume-outline-toggle"[\s\S]*?<\/button>/.exec(row)![0];
    expect(eye).toContain('class="status-icon outline-toggle"');
    expect(eye).toContain('[class.on]="outlined" [attr.aria-pressed]="outlined"');
    expect(eye).toContain('outlined ? icons.eye : icons.eyeOff');
    expect(eye).toContain(`[svTooltip]="i18n.t(outlined ? 'hideVolume.row.hideOutline' : 'hideVolume.row.showOutline')"`);
    expect(s).toContain('@let outlined = hide.outlined().has(v.id);');
    // 3. 直している行では 3 つとも押せない。
    expect(row.match(/\[attr\.aria-disabled\]="[^"]*editing[^"]*"/g)).toHaveLength(3);
    // 4. 知らせの行は埋め込みの後に 1 つ。
    const tpl = template(s);
    expect(tpl.match(/data-testid="hide-volume-notice"/g)).toHaveLength(1);
    expect(tpl).toMatch(/@if \(hide\.notice\(\) === 'hideLimit'\) \{\s*<p class="notice" role="status" data-testid="hide-volume-notice">\{\{ i18n\.t\('hideVolume\.notice\.hideLimit', \{ max: maxEnabled \}\) \}\}<\/p>/);
    expect(tpl.indexOf('data-testid="hide-volume-notice"')).toBeGreaterThan(tpl.indexOf('<sv-hide-volume-embed '));
    expect(s).toContain('protected readonly maxEnabled = HIDE_VOLUME_LIMITS.maxEnabled;');
    // 5.
    expect(s).toContain('.notice { flex: none; margin: 0; padding: 6px 8px; font-size: 12px; color: var(--app-fg); border-top: 1px solid var(--border); }');
  });
});

describe('UT-7470 見出しの行は 34 px・padding 0 6px 0 12px・13 px・600、検索のクリアは stroke-width 2、ボタンは aria-label と svTooltip で title を持たず、選んだ立体の印を持たない', () => {
  it('UT-7470 1〜5', () => {
    const s = read('app/hide-volume-panel.ts');
    const tpl = template(s);
    expect(s).toContain('.hide-volume-panel-head { flex: none; display: flex; align-items: center; height: 34px; padding: 0 6px 0 12px; font-size: 13px; font-weight: 600; border-bottom: 1px solid var(--border); }');
    expect(tpl).toMatch(/data-testid="hide-volume-search-clear"[\s\S]*?<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"/);
    expect(tpl).not.toMatch(/\stitle=|\[title\]|\[attr\.title\]/);
    for (const b of tpl.match(/<button[^>]*>/g)!) {
      expect(b, b).toContain('[attr.aria-label]=');
      expect(b, b).toContain('[svTooltip]=');
    }
    const row = /<div class="row-actions">([\s\S]*?)<\/div>\n/.exec(s)![1]!;
    expect(row.match(/svTooltipPosition="left"/g)).toHaveLength(3);
    expect(tpl).not.toMatch(/selected-volume|focused|class\.current/);
    expect(tpl).toContain('[class.selected]="checked().has(v.id)" [class.removing]="v.enabled"');
    expect(tpl).not.toMatch(/info-icon|refresh/i);
  });
});

describe('UT-7471 区画のまとめての操作はチェックした ID で setEnabled・setOutlinedMany・removeMany を呼び、削除が真なら消えた ID のチェックを外し、チェックが無ければ何もせず、削除はセッションの間も押せる', () => {
  const list = [hv('a'), hv('b'), hv('c')];
  it('UT-7471 a. a・b をチェックして 5 つを押す', async () => {
    const { panel, calls } = makePanel('bottom', { volumes: list });
    panel.checked.set(new Set(['a', 'b']));
    panel.bulk(true);
    panel.bulk(false);
    panel.bulkOutline(true);
    panel.bulkOutline(false);
    panel.bulkDelete();
    await Promise.resolve();
    await Promise.resolve();
    expect(calls()).toEqual([
      ['setEnabled', ['a', 'b'], true],
      ['setEnabled', ['a', 'b'], false],
      ['setOutlinedMany', ['a', 'b'], true],
      ['setOutlinedMany', ['a', 'b'], false],
      ['removeMany', ['a', 'b'], 0],
    ]);
    expect([...panel.checked()]).toEqual([]);
  });
  it('UT-7471 b. チェックが無ければどれも口を呼ばず、5 つは aria-disabled', () => {
    const { panel, calls } = makePanel('bottom', { volumes: list });
    expect(panel.noneChecked()).toBe(true);
    panel.bulk(true);
    panel.bulk(false);
    panel.bulkOutline(true);
    panel.bulkOutline(false);
    panel.bulkDelete();
    expect(calls()).toEqual([]);
    const tpl = template(read('app/hide-volume-panel.ts'));
    for (const id of ['hide-selected', 'unhide-selected', 'show-outline-selected', 'hide-outline-selected', 'delete-selected'])
      expect(new RegExp(`data-testid="hide-volume-${id}"[^>]*\\[attr\\.aria-disabled\\]="noneChecked\\(\\) \\|\\| null"`).test(tpl), id).toBe(true);
  });
  it('UT-7471 c. c を直している間に a・c を削除すると removeMany([a]) で、削除ボタンはセッションでは押せなくならない', async () => {
    const { panel, calls } = makePanel('bottom', { volumes: list, editingId: 'c' });
    panel.checked.set(new Set(['a', 'c']));
    panel.bulkDelete();
    await Promise.resolve();
    expect(calls()).toEqual([['removeMany', ['a'], 1]]);
    expect(template(read('app/hide-volume-panel.ts'))).not.toMatch(/data-testid="hide-volume-delete-selected"[^>]*editing/);
  });
  it('UT-7471 d. 行の目は今の形状の表示の逆で setOutlined を呼ぶ', () => {
    // テンプレートは TestBed なしでは起こさないので原文で見る(outlined は hide.outlined().has(v.id))。
    expect(read('app/hide-volume-panel.ts')).toContain(`(click)="!editing && hide.setOutlined(v.id, !outlined)"`);
  });
});

/** 操作パネルの部品の口を、記録する偽の this で呼ぶ(部品は effect を持つので TestBed なしでは作れない)。 */
const opsProto = HideVolumeOpsPanel.prototype as unknown as Record<string, (this: unknown, ...a: unknown[]) => void>;

describe('UT-7472 操作パネルは案内文をモードの欄の下、ポリゴン化を案内文の下の左寄せの inline-flex、選んだ点を削除は絵なしの 13 px の文字、名前に必須の印、保存の行に上線を持つ', () => {
  it('UT-7472 1〜6', () => {
    const s = read('app/hide-volume-ops-panel.ts');
    const tpl = template(s);
    const at = ['class="mode-shortcuts"', '@if (showSpace())', '@switch (mode)', 'data-testid="hide-volume-guide"', 'data-testid="hide-volume-convert-polygon"', 'data-testid="hide-volume-ops-notice"', 'class="save-row"'].map((t) => tpl.indexOf(t));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    expect(s).toContain('.convert-polygon { display: inline-flex; align-items: center; align-self: flex-start; gap: 4px; }');
    expect(s).toContain('.convert-polygon .icon { width: 14px; height: 14px; pointer-events: none; }');
    expect(s).toContain('.convert-polygon span { font-size: 10px; }');
    expect(tpl).toContain(`class="btn convert-polygon" data-testid="hide-volume-convert-polygon" [svTooltip]="i18n.t('hideVolume.editor.convertPolygonTip')"`);
    const del = /<button[^>]*data-testid="hide-volume-delete-point"[\s\S]*?<\/button>/.exec(tpl)![0];
    expect(del).toContain('class="reloc-btn delete-selected"');
    expect(del).not.toMatch(/<svg|sv-m3d-icon/);
    expect(s).toContain('.deform-block .delete-selected span { font-size: 13px; color: var(--app-fg); }');
    expect(tpl).toContain(`{{ i18n.t('hideVolume.editor.nameLabel') }} <span class="required">*</span>`);
    expect(s).toContain('.save-row { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }');
    expect(tpl).toMatch(/@if \(s\.notice; as n\) \{\s*<p class="notice" role="status" data-testid="hide-volume-ops-notice">/);
  });
});

describe('UT-7473 移動量・回転量の欄は打つたびに有限の正の数だけを反映して min・step を持たず、▲▼・すべて表示は置く前も押せる', () => {
  it('UT-7473 1・a・b', () => {
    const tpl = template(read('app/hide-volume-ops-panel.ts'));
    for (const id of ['move-step', 'rotate-step']) {
      const el = new RegExp(`<input[^>]*data-testid="hide-volume-${id}"[^>]*>`).exec(tpl)![0];
      expect(el).toContain('(input)=');
      expect(el).not.toMatch(/\smin=|\sstep=|\(change\)/);
    }
    const got: unknown[][] = [];
    const self = { hide: { setMoveStep: (v: number) => got.push(['move', v]), setRotateStep: (v: number) => got.push(['rotate', v]) } };
    for (const v of ['25', '0', '-3', 'abc', '']) opsProto['setMoveStep']!.call(self, { target: { value: v } });
    opsProto['setRotateStep']!.call(self, { target: { value: '7.5' } });
    expect(got).toEqual([
      ['move', 25],
      ['rotate', 7.5],
    ]);
  });
  it('UT-7473 c. 置く前も ▲▼ で行を送り、すべて表示を押せる(モードのボタンだけ notPlaced で押せない)', () => {
    const tpl = template(read('app/hide-volume-ops-panel.ts'));
    for (const id of ['mode-prev', 'mode-next', 'mode-expand']) {
      const el = new RegExp(`<button[^>]*data-testid="hide-volume-${id}"[^>]*>`).exec(tpl)![0];
      expect(el, id).not.toContain('placed');
    }
    expect(tpl).toContain('[attr.aria-disabled]="!placed || null"');
    const row = signal(0);
    const self = { shortcutRow: row, shortcutRowCount: () => 2 };
    opsProto['moveShortcutRow']!.call(self, 1);
    expect(row()).toBe(1);
    opsProto['moveShortcutRow']!.call(self, -1);
    expect(row()).toBe(0);
  });
});

describe('UT-7474 押せないボタンは aria-disabled で描いてクリックの先頭で捨て、理由を .float-btn-reason に置いて aria-describedby で指し、理由と知らせのキーは詳細設計の対応のとおり', () => {
  it('UT-7474 1〜4', () => {
    expect(HIDE_SAVE_BLOCK_KEYS).toEqual({ notPlaced: 'hideVolume.editor.reason.notPlaced', invalidShape: 'hideVolume.editor.reason.invalidShape', nameEmpty: 'hideVolume.editor.name.empty', nameTooLong: 'hideVolume.editor.name.tooLong' });
    expect(HIDE_NOTICE_KEYS).toEqual({ intersect: 'hideVolume.editor.reject.intersect', vertexLimit: 'hideVolume.editor.reject.vertexLimit', minVertices: 'hideVolume.editor.reject.minVertices' });
    for (const block of ['notPlaced', 'invalidShape', 'nameEmpty', 'nameTooLong'] as const) {
      const saved: unknown[] = [];
      opsProto['save']!.call({ hide: { saveBlock: () => block, save: () => saved.push(1) } });
      expect(saved, block).toEqual([]);
    }
    const saved: unknown[] = [];
    opsProto['save']!.call({ hide: { saveBlock: () => null, save: () => saved.push(1) } });
    expect(saved).toEqual([1]);
    const s = read('app/hide-volume-ops-panel.ts');
    const tpl = template(s);
    expect(tpl).toContain(`data-testid="hide-volume-save" [attr.aria-disabled]="hide.saveBlock() !== null || null" [svTooltip]="saveReason()" svTooltipPosition="above" [attr.aria-describedby]="saveReason() === null ? null : reasonId('save')"`);
    for (const id of ['deleteSelected', 'save']) {
      expect(tpl, id).toContain(`<span class="float-btn-reason" [id]="reasonId('${id}')">`);
      expect(tpl, id).toContain(`reasonId('${id}')`);
    }
    expect(s).toContain('.float-btn-reason { display: none; }');
    expect(tpl).not.toMatch(/\[disabled\]|\sdisabled[\s=>]/);
  });
});

describe('UT-7475 埋め込みの見出しはスクロールの外で 26 px・題の右余白 56 px・題の dblclick で viewSession、閉じるは「閉じる」、分割ハンドルは 10 px の当たりに 1 px の線と 24 × 2 px の握り', () => {
  it('UT-7475 1〜4', () => {
    // 埋め込みの枠は共有の部品 hide-volume-embed.ts(§62.21.3)。
    const s = read('app/hide-volume-embed.ts');
    const tpl = template(s);
    expect(tpl).toMatch(/<div class="embed-header">[\s\S]*?<\/div>\s*<div class="embed-body">\s*<sv-hide-volume-ops-panel \/>/);
    expect(s).toContain('.embed-header { flex: none; display: flex; align-items: center; gap: 2px; height: 26px; padding: 0 4px 0 6px; border-bottom: 1px solid var(--border); background: var(--surface); }');
    expect(s).toMatch(/\.embed-title \{[^}]*margin-right: 56px;[^}]*font-size: 13px; font-weight: normal;/);
    expect(tpl).toContain('<span class="embed-title" data-testid="hide-volume-ops-title" (dblclick)="hide.viewSession()">');
    expect(tpl).toContain(`data-testid="hide-volume-ops-close" [svTooltip]="i18n.t('hideVolume.editor.close')" svTooltipPosition="left" [attr.aria-label]="i18n.t('hideVolume.editor.close')" (click)="hide.cancel()"`);
    expect(s).toContain('.embed-splitter { flex: none; position: relative; height: 10px; margin: -2px 0; cursor: row-resize; touch-action: none; }');
    expect(s).toMatch(/\.embed-splitter::before \{[^}]*height: 1px;/);
    expect(s).toMatch(/\.embed-splitter::after \{[^}]*width: 24px; height: 2px;[^}]*background: var\(--muted\);/);
    expect(s).toContain('.embed-splitter:hover::after { background: var(--accent); }');
  });
});

describe('UT-7476 浮く窓は既定で 3D 表示の左上から (12, 12)、移動ハンドルの題はセッションの題で dblclick が viewSession、右端は姿の切り替えと閉じるだけで閉じるは cancel', () => {
  it('UT-7476 1〜4', () => {
    expect(DEFAULT_SETTINGS.panels.hideVolume.x).toBe(12);
    expect(DEFAULT_SETTINGS.panels.hideVolume.y).toBe(12);
    const s = read('app/hide-volume-floating.ts');
    expect(s).toContain("const el = document.querySelector('sv-viewport');");
    expect(s).toContain('[style.left.px]="a.left + p.x"');
    expect(s).toContain('[style.top.px]="a.top + p.y"');
    expect(s).toContain("this.i18n.t(this.hide.textKey(this.hide.session()?.kind === 'edit' ? 'titleEdit' : 'titleCreate'))");
    expect(s).toMatch(/data-testid="hide-volume-floating-head"[^>]*\(dblclick\)="hide\.viewSession\(\)"/);
    const tpl = template(s);
    const buttons = (tpl.match(/<button[^>]*data-testid="([^"]+)"/g) ?? []).map((b) => /data-testid="([^"]+)"/.exec(b)![1]);
    expect(buttons).toEqual(['hide-volume-floating-head', 'hide-volume-panel-dock', 'hide-volume-floating-close']);
    expect(tpl).toMatch(/data-testid="hide-volume-floating-close" \[svTooltip\]="i18n\.t\('hideVolume\.editor\.close'\)" svTooltipPosition="left" \[attr\.aria-label\]="i18n\.t\('hideVolume\.editor\.close'\)"[^>]*\(click\)="hide\.cancel\(\)"/);
  });
});

describe('UT-7485 まとめての削除の確認は題・本文・外した件数の行・確定の文言と layout framed で ConfirmRequests.ask を呼ぶ', () => {
  it('UT-7485', () => {
    const cfg = read('app.config.ts');
    expect(cfg).toMatch(
      /confirmRemoveMany: \(count, excluded\) =>\s*confirm\.ask\(\{\s*title: i18n\.t\('hideVolume\.dialog\.deleteTitle'\),\s*body: i18n\.t\('hideVolume\.dialog\.bulkDeleteMessage', \{ count \}\),\s*\.\.\.\(excluded > 0 \? \{ lines: \[i18n\.t\('hideVolume\.dialog\.bulkDeleteExcluded', \{ count: excluded \}\)\] \} : \{\}\),\s*confirmLabel: i18n\.t\('hideVolume\.dialog\.deleteConfirm'\),\s*layout: 'framed',\s*\}\),/,
    );
    const factory = /provide: HideVolumeService,[\s\S]*?return hide;/.exec(cfg)![0];
    expect(factory).not.toMatch(/confirmRemove:|\bremove:/);
    expect(read('services/hide-volume.service.ts')).not.toMatch(/confirmRemove\(|async remove\(/);
  });
});

describe('UT-8886 置く向きの配線: メニューは開いた時点で点群の面を当てはめて法線を控え、選ぶとその法線で始め、パノラマの置く前のクリックと持ち手の place は法線を渡す(詳細設計 §62.18・§62.22・§62.25.11)', () => {
  it('a〜c', () => {
    const vp = read('app/viewport.ts');
    // a. 点群の表示の openMenu: 拾い直した当たりの点で fitPlaneAt を呼び、法線を当たりに載せて控える
    expect(vp).toMatch(/const cloud = query === null \? null : pickNearest\(\[controller\.cloudPickable\], query\);\s*\/\/[^\n]*\n\s*const fit = query === null \|\| cloud === null \? null : fitPlaneAt\(controller\.view\.drawnNodes\(\), query, cloud\.point\)\.normal;/);
    expect(vp).toContain('this.hide.startCreate(m.clear.point, m.clear.normal ?? null);');
    // b. パノラマの表示の置く前のクリックは面の法線を渡す
    expect(vp).toContain('this.hide.place(hit.point, hit.normal ?? null);');
    // c. 持ち手の口 place は法線をそのまま渡す
    expect(vp).toContain('place: (p, normal) => hide.place(p, normal),');
    const handles = read('view/hide-volume-handles.ts');
    expect(handles).toContain("this.#deps.place(hit.point, hit.source === 'cloud' ? fitPlaneAt(this.#deps.drawnNodes(), query, hit.point).normal : (hit.normal ?? null));");
  });
});

describe('UT-7486 辞書は形状の表示・知らせ・案内文・閉じるのキーを ja / en に持ち、mmview2 に同じものがある文言は値が同じで、invalidShape と vertexLimit の ja が設計の文', () => {
  it('UT-7486 1〜3', () => {
    for (const lang of ['ja', 'en']) {
      const hv = (JSON.parse(read(`i18n/${lang}.json`)) as { hideVolume: unknown }).hideVolume;
      const mm = (JSON.parse(readFileSync(join(MM_I18N, `${lang}.json`), 'utf8')) as { pcHideVolume: unknown }).pcHideVolume;
      for (const k of ['command.showOutlines', 'command.hideOutlines', 'row.showOutline', 'row.hideOutline', 'notice.hideLimit', 'editor.close', 'editor.guide.beforePlace', 'editor.guide.placed']) {
        const v = lookup(hv, k);
        expect(typeof v === 'string' && v.length > 0, `${lang} ${k}`).toBe(true);
      }
      for (const group of ['command', 'row', 'notice', 'editor.guide']) {
        const mine = lookup(hv, group) as Record<string, string>;
        const theirs = lookup(mm, group) as Record<string, string>;
        for (const [k, v] of Object.entries(mine)) if (typeof theirs[k] === 'string') expect(v, `${lang} ${group}.${k}`).toBe(theirs[k]!.replace(/\{\{(\w+)\}\}/g, '{$1}'));
      }
    }
    const ja = JSON.parse(read('i18n/ja.json')) as unknown;
    expect(lookup(ja, 'hideVolume.editor.reason.invalidShape')).toBe('形が条件を満たしていません');
    expect(lookup(ja, 'hideVolume.editor.reject.vertexLimit')).toBe('頂点は 64 個までです。');
  });
});

describe('UT-7487 辞書は案内文 2・拒否 3・確認 4 だけを持ち、1 件ずつの削除・モード別の案内・近すぎる頂点の文を持たない', () => {
  it('UT-7487', () => {
    const keys = (o: unknown, p = ''): string[] => (typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, p === '' ? k : `${p}.${k}`)) : [p]);
    const dicts = ['ja', 'en'].map((l) => (JSON.parse(read(`i18n/${l}.json`)) as { hideVolume: Record<string, unknown> }).hideVolume);
    for (const hv of dicts) {
      expect(Object.keys(lookup(hv, 'editor.guide') as object)).toEqual(['beforePlace', 'placed']);
      expect(Object.keys(lookup(hv, 'editor.reject') as object).sort()).toEqual(['intersect', 'minVertices', 'vertexLimit']);
      expect(Object.keys(lookup(hv, 'dialog') as object).sort()).toEqual(['bulkDeleteExcluded', 'bulkDeleteMessage', 'deleteConfirm', 'deleteTitle']);
      for (const gone of ['deleteConfirmTitle', 'deleteConfirmBody', 'deleteConfirmOk']) expect(hv[gone], gone).toBeUndefined();
    }
    expect(keys(dicts[0]).sort()).toEqual(keys(dicts[1]).sort());
  });
});

describe('UT-8826 2D フロアマップの配線: 作成・編集中の 1 つを最も上に描き、形状編集の当たりをクロップの箱より先に見て、地図のドラッグを mapDrag に置き、Esc で押した時の形へ戻し、口 drawn.hide を出す', () => {
  const map = read('app/floor-map.ts');
  it('1. 描くのはクロップの箱の取っ手の後で、描き直しはセッション・地図のドラッグ・取っ手のホバーを追う', () => {
    expect(map.indexOf('drawHideVolume(ctx, hideLayout, gripStrong)')).toBeGreaterThan(map.indexOf('drawCropHandles(ctx, cropLayout, cropHover);'));
    expect(map).toMatch(/this\.#hide\.session\(\);\s*this\.#hide\.mapDrag\(\);\s*this\.#hideGripHover\(\);/);
    expect(map).toContain('const hideLayout = layoutMapHide(this.#hide.session(), (x, y) => applyAffine(toScreen, x, y));');
  });
  it('2. 押下は地図を回すドラッグの後、クロップの箱より先にスペースクリアの当たり(形状編集のときだけ)を見る', () => {
    const down = map.slice(map.indexOf('protected down(e: PointerEvent)'), map.indexOf('/** クロップの箱のドラッグの移動'));
    expect(down.indexOf('e.button === 2 || (e.button === 0 && e.shiftKey)')).toBeLessThan(down.indexOf('this.#hideHit(x, y)'));
    expect(down.indexOf('this.#hideHit(x, y)')).toBeLessThan(down.indexOf('this.#cropHit(x, y)'));
    expect(map).toContain("return s === null || s.shape === null || s.mode !== 'shape' ? null : pickMapHide(this.#hideLayout, x, y);");
  });
  it('3. 押した時点の見え方で換算を控え、mapDrag を置き、離す・取り消しで外す。内側は動かさず 1 秒未満ならクリック', () => {
    expect(map).toContain('const toSite = (px: number, py: number): readonly [number, number] => screenToSite(view, px, py, w, h, rotation);');
    expect(map).toContain('this.#hide.mapDrag.set(target.kind);');
    expect(map).toContain('this.#hide.mapDrag.set(null);');
    expect(map).toContain("if (hd.kind === 'inside' && !hd.moved && isMapHideClick(hd.px, [x, y], performance.now() - hd.time)) this.#click(x, y);");
    expect(map).toContain('if (d.moved) this.#hide.setShape(d.start);');
    expect(map).toContain('this.#hideDrag === null && this.#gizmoDrag === null && this.#cropDrag === null && this.#rotateDrag === null');
  });
  it('4. 口 FloorMapProbe と FloorMapDrawn に hide、viewport は mapDragging を持ち手へ渡す', () => {
    const probe = readFileSync(join(process.cwd(), 'src/shared/test-probe.ts'), 'utf8');
    const fm = /export interface FloorMapProbe \{[\s\S]*?\n\}/.exec(probe)![0];
    expect(fm).toMatch(/readonly hide: \{/);
    expect(read('services/floor-map.service.ts')).toContain('readonly hide: FloorMapHideDrawn | null;');
    expect(read('app/viewport.ts')).toContain('mapDragging: () => hide.mapDrag() !== null,');
  });
});

// ---- 立体の向きの操作パネル・辞書・試験の口(詳細設計 §62.20.2・§62.11・§62.23。hide-volume-7.yml の UT-8648) ----

describe('UT-8648 操作パネルは座標系を多角形にも出し、回転の 6 つと水平にするを押せ、辞書は回転と水平にするの理由を持たず、口がセッションの姿勢を出す', () => {
  const tpl = (): string => template(read('app/hide-volume-ops-panel.ts'));
  it('a. 座標系のラジオは spaceShown(多角形の移動・回転でも出し、形状編集では出さない)', async () => {
    const { setMode, startCreateSession, spaceShown, toPolygon } = await import('../../../src/renderer/view/hide-volume-session.ts');
    const poly = toPolygon(startCreateSession('N', [0, 0, 0]));
    expect((['move', 'rotate', 'shape'] as const).map((m) => spaceShown(setMode(poly, m)))).toEqual([true, true, false]);
    const s = read('app/hide-volume-ops-panel.ts');
    expect(s).toMatch(/showSpace = computed\(\(\) => \{\s*const s = this\.hide\.session\(\);\s*return s !== null && spaceShown\(s\);/);
    const t = tpl();
    const at = t.indexOf('@if (showSpace())');
    expect(t.indexOf('data-testid="hide-volume-space-site"')).toBeGreaterThan(at);
    expect(t.indexOf('data-testid="hide-volume-space-object"')).toBeGreaterThan(at);
  });
  it('b. 回転の ±X・±Y・±Z の 6 つは aria-disabled を持たず nudgeRotate(軸, 符号) を呼ぶ', () => {
    const t = tpl();
    const block = t.slice(t.indexOf("@case ('rotate')"), t.indexOf("@case ('relocate')"));
    expect(block).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-plus'" (click)="hide.nudgeRotate(a, 1)"`);
    expect(block).toContain(`[attr.data-testid]="'hide-volume-rotate-' + a + '-minus'" (click)="hide.nudgeRotate(a, -1)"`);
    expect(block).not.toContain('aria-disabled');
    expect(read('app/hide-volume-ops-panel.ts')).toContain("const AXES: readonly Axis[] = ['x', 'y', 'z'];");
    // 押下はサービスの nudgeRotate(軸, 符号) へそのまま渡り、セッションの nudgeRotate を当てる(UT-7239 で値を見る)。
    expect(read('services/hide-volume.service.ts')).toMatch(/nudgeRotate\(axis: 'x' \| 'y' \| 'z', sign: 1 \| -1\): void \{\s*this\.#apply\(\(s\) => nudgeRotate\(s, axis, sign\)\);/);
  });
  it('c. 水平にするは押すたびに入切し、[class.active] と aria-pressed が levelHorizontal', () => {
    const t = tpl();
    expect(t).toContain(`data-testid="hide-volume-reloc-level" [class.active]="reloc.levelHorizontal" [attr.aria-pressed]="reloc.levelHorizontal" (click)="relocate({ toggle: 'level' })"`);
    const level = t.slice(t.indexOf('data-testid="hide-volume-reloc-level"') - 60, t.indexOf('data-testid="hide-volume-reloc-level"') + 200);
    expect(level).not.toContain('aria-disabled');
    const calls: unknown[] = [];
    opsProto['relocate']!.call({ hide: { setRelocation: (a: unknown) => calls.push(a) } }, { toggle: 'level' });
    expect(calls).toEqual([{ toggle: 'level' }]);
  });
  it('d. 辞書の editor.reason は notPlaced・selectPoint・minVertices・invalidShape と、点群の表示の pointDisplayPanorama(詳細設計 §62.26.6)だけ', () => {
    for (const lang of ['ja', 'en']) {
      const d = JSON.parse(read(`i18n/${lang}.json`)) as { hideVolume: { editor: { reason: Record<string, string> } } };
      expect(Object.keys(d.hideVolume.editor.reason).sort(), lang).toEqual(['invalidShape', 'minVertices', 'notPlaced', 'pointDisplayPanorama', 'selectPoint']);
    }
  });
  it('e. viewport.ts の口はセッションの姿勢・サイト座標の点・モデル原点・箱の中心・水平にする、代理の position・orientationDeg を出す', () => {
    const v = read('app/viewport.ts');
    const body = /#probeHideVolume\(\): HideVolumeProbe \| null \{[\s\S]*?\n {2}\}/.exec(v)![0];
    for (const t of [
      'origin: shape?.origin ?? null,',
      'orientationDeg: shape?.orientationDeg ?? null,',
      'points: shape === null ? [] : hideOutlinePoints(shape).points,',
      'modelOrigin: shape === null ? null : hideModelOrigin(shape).site,',
      'boxCenter: shape === null ? null : hideBoxCenter(shape).site,',
      'level: s.relocation.levelHorizontal,',
      '{ position: pose.position, orientationDeg: pose.orientationDeg }',
    ])
      expect(body, t).toContain(t);
  });
});

describe('UT-8973 区画は一覧の状態(空・該当なし・行)を一覧の場所 .list-area の 1 つの箱にまとめ、箱は縦の flex 列で残りの高さを取り、埋め込みの分割ハンドルは箱の直後に置く', () => {
  it('UT-8973 1〜3', () => {
    const s = read('app/hide-volume-panel.ts');
    const tpl = template(s);
    // 1. 箱は 1 つで、空・該当なし・一覧の 3 つが箱の中にある
    expect(tpl.match(/class="list-area"/g)).toHaveLength(1);
    const open = tpl.indexOf('<div class="list-area" data-testid="hide-volume-list-area">');
    expect(open).toBeGreaterThan(0);
    const after = tpl.slice(open);
    const close = /\n {6}<\/div>\n/.exec(after)!.index;
    const inner = after.slice(0, close);
    for (const id of ['hide-volume-empty', 'hide-volume-no-match', 'hide-volume-list']) expect(inner).toContain(`data-testid="${id}"`);
    // 2. 箱の後ろに埋め込みの分割ハンドルと箱、その後に知らせの行
    // 分割ハンドルと箱は共有の部品 sv-hide-volume-embed の中(§62.21.3。部品の要素は display: contents)。
    const split = tpl.indexOf('<sv-hide-volume-embed ');
    expect(split).toBeGreaterThan(open + close);
    expect(template(read('app/hide-volume-embed.ts'))).toMatch(/^\s*@if \(embedHeight\(\); as h\) \{\s*<div class="embed-splitter" data-testid="hide-volume-embed-split"/);
    expect(read('app/hide-volume-embed.ts')).toContain(':host { display: contents; }');
    expect(tpl.slice(open + close, tpl.lastIndexOf('<', split))).not.toMatch(/<(p|ul|div) /);
    expect(tpl.indexOf('data-testid="hide-volume-notice"')).toBeGreaterThan(split);
    // 3. CSS(MM pc-hide-volume-panel.scss の .list-area と同じ値)
    expect(s).toContain('.list-area { display: flex; flex-direction: column; flex: 1; min-height: 0; }');
  });
});

// ---- 客のセッション(詳細設計 §62.28。mask.yml の UT-9370〜UT-9372)----

/** 客の部品の代わり(型として渡すだけ)。 */
class GuestAttributes {}

/** 実物の HideVolumeService(サイト A/1 を開き、立体 a・b がある)。 */
function realHide(settings: FakeSettings): HideVolumeService {
  const hide = new HideVolumeService({
    settings,
    notices: { report: () => {}, clear: () => {} },
    bounds: () => ({ min: [0, 0, 0], max: [10, 10, 10] }),
    busy: () => false,
    nameFor: (k) => `スペースクリア ${k}`,
    confirmRemoveMany: async () => true,
    beforeStart: () => {},
  });
  hide.follow({ instanceId: 'A', siteId: 1 });
  return hide;
}

const guestOf = (over: Partial<HideGuest> = {}): HideGuest => ({ key: 'mask', section: 'models', textKeys: {}, attributes: null, save: async () => true, ...over });

describe('UT-9370 客の attributes があるとき、属性編集のモードの名前の欄の下にその部品を出す。無いとき属性編集のモードの DOM は今と同じ', () => {
  it('a. テンプレート: 名前の欄・名前の誤りの後に、客の部品があるときだけ置き場を置く', () => {
    const tpl = template(read('app/hide-volume-ops-panel.ts'));
    const block = /@case \('attributes'\) \{([\s\S]*?)\n {12}\}\n/.exec(tpl)![1]!;
    const at = ['data-testid="hide-volume-name-input"', 'data-testid="hide-volume-name-error"', '@if (hide.guest()?.attributes) {', '<ng-container #guestAttributes />'].map((t) => block.indexOf(t));
    expect(at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1]!))).toBe(true);
    // 客の部品の @if を除くと、今の属性編集のモードと同じ(客がいなければ @if は何も出さない)。
    const without = block.replace(/\n\s*<!-- 客の部品[^\n]*-->\n\s*@if \(hide\.guest\(\)\?\.attributes\) \{\s*<ng-container #guestAttributes \/>\s*\}/, '');
    expect(without).toBe(`
              <!-- 属性編集は名前だけ(maxlength を付けない: 100 文字を超えた誤りを出す) -->
              <div class="op-block attr-block">
                <label class="field name-field">
                  <span>{{ i18n.t('hideVolume.editor.nameLabel') }} <span class="required">*</span></span>
                  <input type="text" data-testid="hide-volume-name-input" [value]="s.name" (input)="hide.setName(value($event))" />
                </label>
                @if (nameError(); as k) {
                  <p class="problem" data-testid="hide-volume-name-error">{{ i18n.t(k) }}</p>
                }
              </div>`);
    expect(read('app/hide-volume-ops-panel.ts')).toContain("viewChild('guestAttributes', { read: ViewContainerRef })");
  });
  it('b. 置き場があれば作り直し、客の部品があればそれを作る。置き場が無ければ何もしない', () => {
    const calls: unknown[][] = [];
    const host = { clear: () => void calls.push(['clear']), createComponent: ((t: unknown) => (calls.push(['create', t]), null)) as never };
    placeGuestAttributes(null, GuestAttributes);
    expect(calls).toEqual([]);
    placeGuestAttributes(host, GuestAttributes);
    expect(calls).toEqual([['clear'], ['create', GuestAttributes]]);
    calls.length = 0;
    placeGuestAttributes(host, null);
    expect(calls).toEqual([['clear']]);
  });
});

describe('UT-9371 客の textKeys.titleCreate があるとき、浮かせる窓の題はその鍵の文言になる', () => {
  it('窓の題は hide.textKey で引き、客の鍵を返す', () => {
    const s = read('app/hide-volume-floating.ts');
    expect(s).toContain("protected readonly title = computed(() => this.i18n.t(this.hide.textKey(this.hide.session()?.kind === 'edit' ? 'titleEdit' : 'titleCreate')));");
    expect(template(s)).toContain('<span class="drag-title">{{ title() }}</span>');
    const settings: FakeSettings = { settings: signal<AppSettings>({ ...DEFAULT_SETTINGS, hideVolumes: [{ instanceId: 'A', siteId: 1, volumes: [hv('a')] }] }), patch: async () => true };
    const hide = realHide(settings);
    expect(hide.startGuest(guestOf({ textKeys: { titleCreate: 'mask.editor.titleCreate' } }), startCreateSession('マスク 1', null))).toBe(true);
    expect(hide.textKey('titleCreate')).toBe('mask.editor.titleCreate');
    expect(hide.textKey('titleEdit')).toBe(HIDE_TEXT_KEYS.titleEdit);
    // 客の鍵の無い文言(点の見せ方の 2 つ・置く前の案内)も操作パネルは hide.textKey で引く。
    const ops = read('app/hide-volume-ops-panel.ts');
    expect(ops).toContain("{{ i18n.t(hide.textKey('pointsInsideOnly')) }}");
    expect(ops).toContain("{{ i18n.t(hide.textKey('pointsHighlight')) }}");
    expect(ops).toContain("return s === null || s.shape === null ? this.hide.textKey('guideBeforePlace') : hideSessionGuideKey(s);");
    // スペースクリアの鍵は ja / en に在る。
    for (const l of ['ja', 'en']) {
      const d = JSON.parse(read(`i18n/${l}.json`)) as unknown;
      for (const k of Object.values(HIDE_TEXT_KEYS)) expect(typeof lookup(d, k), `${l} ${k}`).toBe('string');
    }
  });
});

describe('UT-9372 客のセッションの間、スペースクリアの区画は埋め込みの操作パネルを出さず、「追加」と行の編集が押せない', () => {
  it('埋め込みの姿・客のセッション', () => {
    const settings: FakeSettings = {
      settings: signal<AppSettings>(mergeSettings({ ...DEFAULT_SETTINGS, hideVolumes: [{ instanceId: 'A', siteId: 1, volumes: [hv('a'), hv('b')] }] }, { panels: { hideVolume: { dock: 'embed' } } })),
      patch: async () => true,
    };
    const hide = realHide(settings);
    const injector = Injector.create({
      providers: [
        { provide: SettingsService, useValue: settings },
        { provide: HideVolumeService, useValue: hide },
        { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
        { provide: ElementRef, useValue: new ElementRef({ getBoundingClientRect: () => ({ height: 0 }) }) },
        { provide: DestroyRef, useValue: { onDestroy: () => () => {} } satisfies Pick<DestroyRef, 'onDestroy'> },
      ],
    });
    const panel = runInInjectionContext(injector, () => new HideVolumePanel()) as unknown as PanelView & { embedShown(): boolean; add(): void; edit(id: string, editing: boolean): void };
    // スペースクリアのセッションなら埋め込む(今のまま)。
    hide.startEdit('a');
    expect(panel.embedShown()).toBe(true);
    hide.cancel();
    // 客のセッション。
    const s = startEditSession(hv('m'));
    expect(hide.startGuest(guestOf(), s)).toBe(true);
    expect(panel.embedShown()).toBe(false);
    expect(hide.canStart()).toBe(false);
    panel.add();
    panel.edit('b', false);
    expect(hide.session()).toBe(s);
    expect(hide.guest()).not.toBeNull();
    const tpl = template(read('app/hide-volume-panel.ts'));
    expect(tpl).toMatch(/data-testid="hide-volume-add"[^>]*\[attr\.aria-disabled\]="!hide\.canStart\(\) \|\| null"/);
    expect(tpl).toMatch(/data-testid="hide-volume-edit" \[attr\.aria-disabled\]="!hide\.canStart\(\) \|\| editing \|\| null"/);
    expect(tpl.indexOf('@if (embedShown())')).toBeLessThan(tpl.indexOf('<sv-hide-volume-embed '));
  });
});

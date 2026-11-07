// スペースクリアの区画と配線の原文と辞書(詳細設計 §62.8・§62.10・§62.11。単体試験仕様 test-unit/hide-volume.yml の UT-6864)。3D 表示の枠線の層の配線(詳細設計 §62.14.7・§62.14.8。UT-6880)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const KEYS = [
  'vertices',
  'defaultName',
  'guideDraw',
  'guideEdit',
  'bottom',
  'top',
  'deleteConfirmTitle',
  'deleteConfirmBody',
  'deleteConfirmOk',
  'heightInvalid',
  'tooMany',
  'unit',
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
  'command.deleteSelected',
  'command.add',
  'command.addPolygon',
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
  it('2. 区画の要素は mmview2 の右パネル「スペースクリア」と同じ構成・順・class', () => {
    const s = read('app/hide-volume-panel.ts');
    for (const id of ['panel-head', 'search', 'select-all', 'clear-selection', 'sort', 'hide-selected', 'unhide-selected', 'delete-selected', 'new-polygon', 'new-rect', 'empty', 'no-match', 'list', 'row', 'row-check', 'name', 'editing', 'toggle', 'edit', 'draft', 'draft-title', 'draft-close', 'draft-name', 'bottom', 'top', 'draft-vertices', 'height-invalid', 'rejected', 'save', 'cancel'])
      expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    // 見出し → コマンドバー → 一覧 → 埋め込みの欄の順。コマンドバーは 全選択・解除・並べ替え・(空き)・除去 ON・OFF・削除・多角形・追加 の順。
    const order = ['hide-volume-panel-head', 'class="command-bar"', 'hide-volume-select-all', 'hide-volume-clear-selection', 'hide-volume-sort', 'class="spacer"', 'hide-volume-hide-selected', 'hide-volume-unhide-selected', 'hide-volume-delete-selected', 'hide-volume-new-polygon', 'hide-volume-new-rect', 'class="volume-list"', 'data-testid="hide-volume-draft"'].map((t) => s.indexOf(t));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const cls of ['pc-hide-panel', 'cmd-btn cmd-select-all', 'cmd-btn cmd-clear-selection', 'cmd-btn cmd-sort', 'cmd-btn cmd-hide', 'cmd-btn cmd-unhide', 'cmd-btn cmd-delete', 'cmd-btn cmd-add', 'group-gap', 'volume-row', 'volume-row-top', 'row-check', 'poi-icon poi-icon-fallback', 'volume-info', 'volume-title-line', 'volume-name', 'editing-mark', 'volume-meta', 'row-actions', 'status-icon hide-toggle', 'status-icon edit', 'embed-header', 'menu-root', 'guide', 'save-row', 'save-btn cancel-btn'])
      expect(s, cls).toContain(cls);
    expect(s).toContain('[class.removing]="v.enabled"');
    expect(s).toContain('[class.selected]="checked().has(v.id)"');
    expect(s).toContain(`[class.title-sort-active]="sort() !== 'default'"`);
    expect(s).toContain(`[attr.aria-disabled]="!hide.canSave() || null"`);
    expect(s).toContain(`[attr.aria-disabled]="!hide.canStart() || null"`);
    // 行の削除・「すべて」のスイッチは持たない(mmview2 の右パネルに無い)。
    expect(s).not.toContain('hide-volume-all');
    expect(s).not.toContain('data-testid="hide-volume-delete"');
  });
  it('3. CSS の値は mmview2 の pc-hide-volume-panel.scss・poi-list-panel.scss・pc-hide-volume-op-body.scss と同じ', () => {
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
      '.save-row { display: flex; gap: 6px; padding-top: 6px; border-top: 1px solid var(--border); margin-top: -3px; }',
      '.save-btn.cancel-btn { background: var(--surface); color: var(--app-fg); border: 1px solid var(--border); }',
    ])
      expect(s, rule).toContain(rule);
  });
  it('4. Viewport・地図・提供の配線', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const shapes = this\.hide\.shapes\(\);[\s\S]*?c\?\.view\.setHideShapes\(shapes\);/);
    expect(vp).toContain('active: () => controller.planOn && controller.inputEnabled && hide.editing(),');
    expect(vp).toContain('hide.attachView(controller);');
    const map = read('app/floor-map.ts');
    expect(map).toContain('drawMapHide(ctx, hideLayout, this.#hide.selectedId());');
    expect(map).toContain('this.#hideInput.down(x, y, from)');
    expect(map).toContain("this.#hideInput.up() === 'click'");
    const config = read('app.config.ts');
    expect(config).toMatch(/hide\.follow\(instanceId === null \|\| opened === null \? null : \{ instanceId, siteId: opened\.id \}\)/);
    expect(config).toContain('if (volume.measuring()) untracked(() => hide.cancel(true));');
    expect(config).toContain("confirm.ask({ title: i18n.t('hideVolume.dialog.deleteTitle'), body: i18n.t('hideVolume.dialog.bulkDeleteMessage', { count }), confirmLabel: i18n.t('hideVolume.dialog.deleteConfirm') })");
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
    }
  });
});

describe('UT-6880 枠線の層の配線: viewport の effect と描く前の同期・副ペイン・view-engine・2D フロアマップの drawn.hides', () => {
  it('UT-6880 viewport は 1 つの effect で volumes・selectedId・draft を読み、untracked で update と requestRender を呼ぶ', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/effect\(\(\) => \{\s*const c = this\.controller\(\);\s*const volumes = this\.hide\.volumes\(\);\s*const selectedId = this\.hide\.selectedId\(\);\s*const d = this\.hide\.draft\(\);\s*untracked\(\(\) => \{\s*this\.#hideOutline\.update\([\s\S]*?\);\s*this\.#engine\?\.requestRender\(\);/);
    expect(vp).toContain('readonly #hideOutline = new HideVolumeLayer();');
    expect(vp).toContain('engine.scene.add(this.#hideOutline.group);');
    expect(vp).toContain('engine.beforeEachRender(() => this.#hideOutline.setView(hideClipPlanes(controller.view.crop, controller.view.depth), engine.width, engine.height))');
    expect(vp).toMatch(/ngOnDestroy\(\): void \{[\s\S]*?this\.#hideOutline\.dispose\(\);/);
    expect(vp).toMatch(/pane3dHost: Pane3dHost = \{[\s\S]*?hideOutline: \(\) =>/);
    expect(vp).toMatch(/installRendererProbe\(globalThis, \{[\s\S]*?hideVolume: \(\) =>[^\n]*this\.#hideOutline\.probe\(\)/);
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

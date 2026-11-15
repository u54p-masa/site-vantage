// 帯のクロップの塊と設定のポップオーバーの原文と辞書(詳細設計 §10.15.5・§10.15.6。単体試験仕様 test-unit/crop-modes.yml)。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { paneCropToggled } from '../../../src/renderer/app/view-toolbar.ts';
import { CROP_APPLY_KEYS, CROP_MODE_KEYS } from '../../../src/renderer/app/crop-popover.ts';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const dict = (lang: string): Record<string, unknown> => JSON.parse(read(`i18n/${lang}.json`)) as Record<string, unknown>;
const lookup = (d: unknown, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
const tag = (src: string, testid: string): string => new RegExp(`<button[^>]*${testid.replace(/[()]/g, '\\$&')}[^>]*>`).exec(src)![0];

describe('UT-7540 プライマリの帯: クロップの主ボタンと副ボタン(▾)の塊を視点の操作のすぐ左に置き、副ボタンは主ボタンが ON のときだけ押せ、色は主ボタンと同じ', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    const main = tag(vp, 'data-testid="view-crop"');
    const caret = tag(vp, 'data-testid="view-crop-settings"');
    expect(main).toContain('class="btn icon-toggle"');
    expect(main).toContain('[class.on]="crop.active()"');
    expect(main).toContain('[disabled]="!crop.canToggle()"');
    expect(caret).toContain('class="btn caret"');
    expect(caret).toContain('data-crop-toggle');
    expect(caret).toContain('aria-haspopup="dialog"');
    expect(caret).toContain('[class.on]="crop.active()"');
    expect(caret).toContain('[disabled]="!crop.active()"');
    expect(caret).toContain('[attr.aria-expanded]="cropOpen() && crop.active()"');
    expect(vp).toContain('@if (cropOpen() && crop.active()) {\n                <sv-crop-popover (closed)="cropOpen.set(false)" />');
    // 塊は .split で、主ボタンの右の角を丸めない(点群の塊と同じ作法。機能設計 §68.2)。
    expect(vp).toContain('<div class="split crop" role="group"');
    expect(vp).toContain('.crop .icon-toggle { border-top-right-radius: 0; border-bottom-right-radius: 0; }');
    // 出すのは点群の表示の間で平面図でないとき。
    expect(vp).toContain("protected readonly cropShown = computed(() => this.panoView.kind() === 'cloud' && !(this.volume.measuring() && this.volume.plan()));");
    const at = vp.indexOf('@if (cropShown()) {');
    expect(at).toBeGreaterThan(0);
    // 塊は視点の操作のボタン(data-testid="view-ops")より前。
    expect(vp.indexOf('data-testid="view-ops"')).toBeGreaterThan(at);
    expect(vp.indexOf('data-testid="view-ops"')).toBeGreaterThan(vp.indexOf('data-testid="view-crop-settings"'));
  });
});

describe('UT-7541 副ペインの帯: 同じ塊を置き、主ボタンはそのペインのクロップの入切で、入れるときはプライマリがクロップ中なら linked、でなければ own', () => {
  it('原文', () => {
    const tb = read('app/view-toolbar.ts');
    const main = tag(tb, "id('view-crop')");
    const caret = tag(tb, "id('view-crop-settings')");
    expect(main).toContain("[class.on]=\"s().crop !== 'off'\"");
    expect(main).toContain('(click)="toggleCrop()"');
    expect(caret).toContain("[disabled]=\"s().crop === 'off'\"");
    expect(caret).toContain('data-crop-toggle');
    expect(tb).toContain('<sv-crop-popover [prefix]="prefix()" [slot]="paneSlot()" [paneCrop]="s().crop"');
    expect(read('app/pane-3d.ts')).toContain('primaryCrop: this.#crop.active(),');
  });
  it.each([
    ['off', true, 'linked'],
    ['off', false, 'own'],
    ['own', true, 'off'],
    ['linked', false, 'off'],
  ] as const)('%s・プライマリ %s → %s', (crop, primary, want) => {
    expect(paneCropToggled(crop, primary)).toBe(want);
  });
});

describe('UT-7542 ポップオーバーはプライマリでクロップモードの 3 つのタイルと選んだモードの項目、副ペインで当て方の 2 つのタイルを出し、クロップ(独自)ではその下にプライマリと同じ項目を出し、外のクリックと Escape で閉じる', () => {
  it('原文', () => {
    const pop = read('app/crop-popover.ts');
    expect(pop).toContain("selector: 'sv-crop-popover'");
    expect(pop).toContain("'(document:pointerdown)': 'outside($event)', '(document:keydown.escape)': 'closed.emit()'");
    expect(pop).toContain("t.closest('[data-crop-toggle]') !== null");
    expect(pop).toContain("[attr.data-testid]=\"prefix() + 'crop-mode-' + m\"");
    expect(pop).toContain('(click)="t().setMode(m)"');
    // 読み書きの先: プライマリは CropService、副ペインはそのペインの口(同じテンプレート)。
    expect(pop).toContain('return slot === null ? this.crop : this.crop.paneTarget(slot);');
    expect(pop).toContain("@if (slot() === null || paneCrop() === 'own') {");
    // 当て方の見出しは出さず aria-label にだけ残し、2 列で横幅いっぱい。
    expect(pop).not.toContain('group-title');
    expect(pop).toContain(`<div class="grid apply" role="group" [attr.aria-label]="i18n.t('cropMode.apply')">`);
    expect(pop).toContain('.grid.apply { grid-template-columns: repeat(2, minmax(0, 1fr)); }');
    expect(pop).not.toContain('crop-own-note');
    expect(pop).not.toContain('crop-reset');
    expect(pop).toContain("[attr.data-testid]=\"prefix() + 'crop-apply-' + a\"");
    expect(pop).toContain('(click)="apply.emit(a)"');
    // モードの項目の並び: 矩形(クロップ領域表示・ギズモ・リセット)、フロア(階・高さ)、奥行き(ニア・ファー)。
    const order = ["'crop-apply-'", "'crop-mode-'", "'crop-edit'", "'crop-gizmo-toggle'", "'crop-floor'", "'crop-floor-failed'", "'crop-floor-height'", "'crop-depth-near'", "'crop-depth-far'", "'crop-linked-note'"].map((s) => pop.indexOf(s));
    expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]!))).toBe(true);
    expect(pop).toContain('(input)="t().previewFloorHeight(num($event))" (change)="t().commitFloorHeight()"');
    expect(pop).toContain('(input)="onDepth(\'near\', $event)" (change)="t().commitDepth()"');
    expect(pop).toContain('(input)="onDepth(\'far\', $event)" (change)="t().commitDepth()"');
    expect(pop).toContain('if (o !== undefined) this.t().setFloor(o.floor.floor);');
    expect(pop).toContain("const next = clampDepth(moved === 'near' ? { near: v, far: cur.far } : { near: cur.near, far: v }, moved);");
    // タイルは視点の操作のパネルと同じ 44 px の段。
    expect(pop).toContain('grid-auto-rows: 44px');
    expect(Object.keys(CROP_MODE_KEYS)).toEqual(['box', 'floor', 'depth']);
    expect(Object.keys(CROP_APPLY_KEYS)).toEqual(['own', 'linked']);
  });
});

describe('UT-7543 辞書: cropMode の鍵が ja と en にそろい、「カット」の名前は「奥行き」、断面の区画と階の切り取りの鍵は無い', () => {
  const KEYS = ['panelTitle', 'modeLabel', 'box', 'floor', 'depth', 'boxTitle', 'floorTitle', 'depthTitle', 'area', 'areaTitle', 'gizmo', 'gizmoTitle', 'floorSelect', 'height', 'floorsFailed', 'noFloors', 'near', 'far', 'unit', 'apply', 'applyOwn', 'applyLinked', 'linkedNote'];
  it('a. 足した鍵 b. 名前 c. 除いた鍵', () => {
    for (const lang of ['ja', 'en']) {
      const d = dict(lang);
      expect(Object.keys(d['cropMode'] as object).sort(), lang).toEqual([...KEYS].sort());
      for (const k of KEYS) expect(typeof lookup(d, `cropMode.${k}`) === 'string' && (lookup(d, `cropMode.${k}`) as string).length > 0, `${lang} ${k}`).toBe(true);
      for (const k of ['settings.crop', 'settings.cropTitle', 'view.cropping', 'layout.crop.own', 'layout.crop.linked']) expect(typeof lookup(d, k), `${lang} ${k}`).toBe('string');
      for (const k of ['settings.clipTitle', 'settings.cropReset', 'settings.cropEdit', 'settings.cropGizmo', 'settings.floorCut', 'settings.floor', 'settings.ceiling', 'settings.noCut', 'settings.customHeight', 'settings.ceilingValue', 'settings.floorsFailed', 'view.floorCut', 'view.ops.crop', 'rightToolbar.section.clip']) expect(lookup(d, k), `${lang} ${k}`).toBeUndefined();
    }
    const ja = dict('ja');
    expect([lookup(ja, 'cropMode.box'), lookup(ja, 'cropMode.floor'), lookup(ja, 'cropMode.depth')]).toEqual(['矩形', 'フロア', '奥行き']);
    expect([lookup(ja, 'cropMode.area'), lookup(ja, 'cropMode.near'), lookup(ja, 'cropMode.far')]).toEqual(['クロップ領域表示', 'ニア', 'ファー']);
    expect(lookup(dict('en'), 'cropMode.depth')).toBe('Depth');
  });
});

describe('UT-7544 視点の操作のパネルからクロップを除き、階の切り取りの部品と配線を除き、3D へはモードに応じた箱と奥行きを渡す', () => {
  it('原文', () => {
    const menu = read('app/view-ops-menu.ts');
    expect(menu).not.toMatch(/\| 'crop/);
    expect(existsSync(join(ROOT, 'app/clip-panel.ts'))).toBe(false);
    const vp = read('app/viewport.ts');
    expect(vp).not.toContain("id: 'view-crop'");
    expect(vp).not.toContain('setCeiling');
    expect(vp).toMatch(/const box = this\.#crop\.viewBox\(\);\s*\/\/[^\n]*\n\s*untracked\(\(\) => c\?\.setCrop\(box, this\.#crop\.mapLive\(\)\)\);/);
    expect(vp).toMatch(/const depth = this\.#crop\.depth\(\);\s*untracked\(\(\) => c\?\.setDepthCrop\(depth\)\);/);
    expect(read('app/floor-map.ts')).not.toContain('this.#crop.box()');
    const ctl = read('view/site-view-controller.ts');
    expect(ctl).not.toContain('setCeiling');
    // 奥行きのスラブは描く前ごとに視点から作り直す。
    expect(ctl).toMatch(/this\.crop\.prepareFrame\(\);\s*\/\/[^\n]*\n\s*this\.#syncDepth\(\);/);
    expect(ctl).toContain('const slab = range === null || cam === null ? null : depthSlab(cam, range);');
    // 副ペインはプライマリの奥行きを当てない。
    const pane = read('app/pane-3d.ts');
    // 副ペインは描く間だけそのペインのカメラのスラブ(無ければ切らない)へ差し替え、描き終えたらプライマリへ戻す。
    expect(pane).toContain('c.view.pushDepth(slab);');
    expect(pane).toContain('c.view.popDepth();');
    expect(pane).toContain('const slab = range === null ? null : depthSlab(cam, range);');
    for (const f of ['services/dollhouse.service.ts', 'app/status-line.ts', 'view/cloud-view.ts', 'view/lod-selector.ts']) expect(read(f), f).not.toMatch(/effectiveCeiling|setCeiling|nodeLowestZ|uCeiling/);
  });
});

describe('UT-7545 副ペインの当て方の名前は「クロップ(独自)」「プライマリ連動」で、副ペインの奥行きはそのペインのカメラで測り、プライマリ連動はプライマリのニアとファーを当てる', () => {
  it('a. 辞書 b. 原文', () => {
    const ja = dict('ja');
    const en = dict('en');
    expect([lookup(ja, 'cropMode.applyOwn'), lookup(ja, 'cropMode.applyLinked')]).toEqual(['クロップ(独自)', 'プライマリ連動']);
    expect([lookup(en, 'cropMode.applyOwn'), lookup(en, 'cropMode.applyLinked')]).toEqual(['Crop (own)', 'Follow primary']);
    for (const d of [ja, en]) {
      expect(lookup(d, 'layout.crop.own')).toContain(lookup(d, 'cropMode.applyOwn') as string);
      expect(lookup(d, 'layout.crop.linked')).toContain(lookup(d, 'cropMode.applyLinked') as string);
      expect(lookup(d, 'cropMode.ownNote')).toBeUndefined();
    }
    const pane = read('app/pane-3d.ts');
    expect(pane).toContain("if (mode === 'own') return this.#crop.paneDepth(this.slot());");
    expect(pane).toContain("if (mode === 'linked') return this.#crop.depth();");
    expect(pane).toContain('return this.#crop.paneViewBox(this.slot());');
    expect(pane).toContain('const editable = this.#crop.paneBoxEditable(this.slot());');
    expect(pane).toContain("if (this.setting().crop !== 'own' || !this.#crop.paneBoxEditable(this.slot())) return null;");
  });
});

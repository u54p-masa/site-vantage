// 描画の画面の部品と配線(詳細設計 §69.9・§69.10)。部品は TestBed なしでは起こさないので、原文(テンプレートの data-testid・配線の行)と辞書を見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', path), 'utf8');
type Dict = Record<string, unknown>;
const dict = (lang: string): Dict => JSON.parse(read(`i18n/${lang}.json`)) as Dict;
const at = (d: Dict, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Dict)[k] : undefined), d);
/** 辞書の葉のキーの列(a.b.c)。 */
const leaves = (d: unknown, prefix = ''): string[] =>
  d !== null && typeof d === 'object' ? Object.entries(d as Dict).flatMap(([k, v]) => leaves(v, prefix === '' ? k : `${prefix}.${k}`)) : [prefix];

describe('UT-7650 メニューの 2 項目(点群の表示のときだけ・アイコン付き)と、一覧の行の「描画を編集」(描画モデルで書ける行・表示中で読み込み済みのときだけ押せる)', () => {
  it('3D 表示のメニュー', () => {
    const menu = read('app/model3d/view-menu.ts');
    expect(menu).toContain("export type ViewMenuItem = 'load' | 'fromLibrary' | 'drawPolygon' | 'drawRect' | 'hideVolume' | 'mask' | 'savePreset';");
    expect(menu).toContain('readonly draw = input(false);');
    expect(menu).toMatch(/@if \(place\(\)\) \{[\s\S]*@if \(draw\(\)\) \{[\s\S]*data-testid="view-menu-draw-polygon"[\s\S]*data-testid="view-menu-draw-rect"/);
    expect(menu).toContain(`<sv-m3d-icon name="drawPolygon" /><span>{{ i18n.t('model3d.menu.drawPolygon') }}</span>`);
    expect(menu).toContain(`<sv-m3d-icon name="drawRect" /><span>{{ i18n.t('model3d.menu.drawRect') }}</span>`);
  });
  it('一覧の行と区画', () => {
    const row = read('app/model3d/model3d-row.ts');
    expect(row).toMatch(/@if \(writable\(\) && drawable\(\)\) \{\s*<button type="button" class="status-icon" data-testid="model3d-row-draw-edit"/);
    expect(row).toContain('<sv-m3d-icon name="drawEdit" />');
    expect(row).toContain("protected readonly drawable = computed(() => isDrawModelFile(attributeOf(this.row().working, FILE_NAME_ATTRIBUTE) ?? ''));");
    expect(row).toContain("protected readonly drawEditDisabled = computed(() => this.editDisabled() || !this.row().visible || this.row().load !== 'ready' || (this.#hide?.busySession() ?? false));");
    // 描画を編集は属性編集の左(右端から属性編集・描画を編集の順)。
    expect(row.indexOf('model3d-row-draw-edit')).toBeLessThan(row.indexOf('data-testid="model3d-row-edit"'));
    const panel = read('app/model3d/model3d-panel.ts');
    expect(panel).toContain('(drawEdit)="drawEdit(r)"');
    expect(panel).toContain('void this.#draw?.edit(r.id);');
  });
});

describe('UT-7651 操作パネルの部品(data-testid と描画のサービスへの渡し方)', () => {
  it('原文', () => {
    const p = read('app/model3d/draw-panel.ts');
    for (const id of ['model3d-draw-panel', 'model3d-draw-title', 'model3d-draw-close-panel', 'model3d-draw-guide', 'model3d-draw-height', 'model3d-draw-measures', 'model3d-draw-vertex-row', 'model3d-draw-vertex-delete', 'model3d-draw-reject', 'model3d-draw-close', 'model3d-draw-clear', 'model3d-draw-cancel', 'model3d-draw-save'])
      expect(p, id).toContain(`data-testid="${id}"`);
    expect(p).toContain(`[attr.data-testid]="'model3d-draw-' + o"`);
    expect(p).toContain(`[disabled]="draw.phase() !== 'empty'"`);
    expect(p).toContain('[disabled]="!s.closed || draw.saving()"');
    expect(p).toContain('(click)="draw.save()"');
    expect(p).toContain('(click)="draw.cancel()"');
    expect(p).toContain("i18n.t('model3dDraw.reject.' + r)");
    expect(p).toContain('(keydown)="$event.stopPropagation()"');
  });
});

describe('UT-7652 配線: 配置ダイアログの型 draw・viewport の描画の層とコントローラ・持ち手の列の先頭・提供とサイトの開閉', () => {
  it('配置ダイアログ', () => {
    const d = read('app/model3d/place-dialog.ts');
    expect(d).toContain("| { readonly type: 'draw'; readonly file: File; readonly position: Point3; readonly quaternion: Quaternion4; readonly title: string; readonly memo: string; readonly submitted?: () => void };");
    expect(d).toContain("@if (req.type !== 'edit' && req.type !== 'draw') {");
    expect(d).toContain("@if (req.type !== 'draw') {");
    expect(d).toContain("if (r.type === 'draw') return this.i18n.t('model3dDraw.save.dialogTitle');");
    expect(d).toContain("if (r.type === 'draw') return this.i18n.t('model3dDraw.save.submit');");
    expect(d).toContain("mmviewSourceType: r.type === 'local' ? 'upload' : r.type === 'draw' ? 'draw' : 'library',");
    expect(d).toContain("quaternion: r.type === 'draw' ? r.quaternion : { x: 0, y: 0, z: 0, w: 1 },");
    expect(d).toMatch(/if \(r\.type === 'draw'\) \{\s*r\.submitted\?\.\(\);\s*this\.closed\.emit\(\);\s*return;\s*\}/);
  });
  it('viewport', () => {
    const v = read('app/viewport.ts');
    expect(v).toContain(`[draw]="panoView.kind() === 'cloud'"`);
    expect(v).toContain('<sv-model3d-draw-panel />');
    expect(v).toContain('measureTool: () => this.measure.tool() !== null || this.#draw.active(),');
    expect(v).toContain("this.#draw.start(item === 'drawRect' ? 'rect' : 'polygon');");
    expect(v).toContain('this.#startDraw(engine, controller);');
    expect(v).toContain("this.#draw.openSave = (r) => this.placeRequest.set({ type: 'draw', ...r });");
    expect(v).toContain('controller.useDraw(draw), engine.beforeEachRender(() => draw.prepareFrame())');
    expect(v).toContain('fitPlaneAt(controller.view.drawnNodes(), query, hit.point).normal');
  });
  it('持ち手の列と提供', () => {
    const c = read('view/site-view-controller.ts');
    expect(c).toMatch(/useDraw\(draw: PointerClaim & \{ cursor\(\): string \}\): \(\) => void \{\s*this\.#draw = draw;\s*const claim = this\.#cursorAfter\(draw\);\s*this\.#claims\.unshift\(claim\);/);
    expect(c).toContain("const top = draw !== '' ? draw : this.#cropCursor !== '' ? this.#cropCursor : (this.#model3d?.cursor() ?? '');");
    const cfg = read('app.config.ts');
    expect(cfg).toMatch(/provide: Model3dDrawService,[\s\S]*hide: \(id\) => adapter\.layer\?\.setDrawHidden\(id\),[\s\S]*site\.openHandle\(\);\s*untracked\(\(\) => service\.siteChanged\(\)\);/);
  });
});

describe('UT-7653 辞書: ja と en に同じキーがあり、メニュー・行・保存の値を持ち、配置ダイアログの題と確定は mmview2 cad-draw と同じ値', () => {
  it('キー', () => {
    const ja = dict('ja');
    const en = dict('en');
    expect(leaves(ja['model3dDraw']).sort()).toEqual(leaves(en['model3dDraw']).sort());
    for (const d of [ja, en]) {
      for (const k of ['model3d.menu.drawPolygon', 'model3d.menu.drawRect', 'model3d.row.drawEdit', 'model3dDraw.titlePolygon', 'model3dDraw.titleRect', 'model3dDraw.titleEdit', 'model3dDraw.guide.polygon', 'model3dDraw.guide.rect', 'model3dDraw.guide.ready', 'model3dDraw.horizontal', 'model3dDraw.vertical', 'model3dDraw.height', 'model3dDraw.heightVertical', 'model3dDraw.measure.volume', 'model3dDraw.save.button', 'model3dDraw.save.memo'])
        expect(typeof at(d, k), k).toBe('string');
      for (const r of ['noPoint', 'noPlane', 'selfIntersect', 'limit', 'tooSmall', 'minVertices']) expect(typeof at(d, `model3dDraw.reject.${r}`), r).toBe('string');
      for (const k of ['polygon', 'rect']) expect(typeof at(d, `model3dDraw.shape.${k}`)).toBe('string');
      for (const k of ['horizontal', 'vertical']) {
        expect(typeof at(d, `model3dDraw.orientationName.${k}`)).toBe('string');
        expect(typeof at(d, `model3dDraw.orientationTitle.${k}`)).toBe('string');
      }
    }
    const mm = (lang: string): Dict => JSON.parse(readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'cad-draw', 'i18n', `${lang}.json`), 'utf8')) as Dict;
    for (const lang of ['ja', 'en']) {
      expect(at(dict(lang), 'model3dDraw.save.dialogTitle')).toBe(at(mm(lang), 'cadDraw.save.dialogTitle'));
      expect(at(dict(lang), 'model3dDraw.save.submit')).toBe(at(mm(lang), 'cadDraw.save.submit'));
    }
    expect(at(ja, 'model3d.menu.drawPolygon')).toBe('多角形を追加');
    expect(at(ja, 'model3d.menu.drawRect')).toBe('矩形を追加');
  });
});

// 箱の編集の入切の原文と辞書(詳細設計 §10.13。単体試験仕様 test-unit/crop-view.yml の UT-882、test-unit/map-crop.yml の UT-869)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-882 クロップの設定のポップオーバーの矩形にクロップ領域表示のスイッチを置き、Viewport が矩形のときだけ編集の状態を CropController へ渡し、辞書に文言がある', () => {
  it('1. スイッチはギズモの前にあり、読み書きの先(プライマリは CropService、副ペインはそのペインの口)の edit・canEdit を引く(2026-11-07 に断面の区画から移した)', () => {
    const panel = read('app/crop-popover.ts');
    const edit = /<input[^>]*'crop-edit'[^>]*\/>/.exec(panel)![0];
    const gizmo = /<input[^>]*'crop-gizmo-toggle'[^>]*\/>/.exec(panel)![0];
    expect(panel.indexOf(gizmo)).toBeGreaterThan(panel.indexOf(edit));
    expect(edit).toContain('role="switch"');
    expect(edit).toContain('[checked]="t().edit()"');
    expect(edit).toContain('[disabled]="!t().canEdit()"');
    expect(edit).toContain(`[title]="i18n.t('cropMode.areaTitle')"`);
    expect(edit).toContain(`[attr.aria-label]="i18n.t('cropMode.areaTitle')"`);
    expect(panel).toContain("{{ i18n.t('cropMode.area') }}");
    expect(panel).toContain('this.t().setEdit(input.checked);');
  });
  it('2. viewport の effect が boxEditable() を読んで setEditable へ渡す', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const edit = this\.#crop\.boxEditable\(\);\s*untracked\(\(\) => c\?\.crop\.setEditable\(edit\)\);/);
    expect(read('services/crop.service.ts')).toContain("readonly boxEditable = computed(() => this.mode() === 'box' && this.#edit());");
  });
  it('3. 辞書', () => {
    for (const lang of ['ja', 'en']) {
      const d = (JSON.parse(read(`i18n/${lang}.json`)) as { cropMode: Record<string, unknown>; settings: Record<string, unknown> });
      for (const k of ['area', 'areaTitle']) {
        expect(typeof d.cropMode[k], `${lang} ${k}`).toBe('string');
        expect((d.cropMode[k] as string).length, `${lang} ${k}`).toBeGreaterThan(0);
      }
      for (const k of ['cropEdit', 'cropEditTitle']) expect(d.settings[k], `${lang} ${k}`).toBeUndefined();
    }
  });
});

describe('UT-869 2D フロアマップは箱の編集が切れている間、箱の線と塗りだけを描き、取っ手を描かず、取っ手と内側の当たりを取らない', () => {
  const src = read('app/floor-map.ts');
  it('1. 描く effect が edit() を追う', () => {
    expect(src).toMatch(/this\.#crop\.mapBox\(\);\s*this\.#crop\.edit\(\);/);
  });
  it('2. 取っ手は編集のときだけ描き、口の handles は切ると空で corners は残す', () => {
    expect(src).toContain('const cropEdit = this.#crop.edit();');
    expect(src).toContain('if (cropLayout !== null && cropEdit) drawCropHandles(ctx, cropLayout, cropHover);');
    expect(src).toContain('corners: cropLayout.corners.map(([x, y]) => [x, y] as const), handles: cropEdit ? cropLayout.handles.map((h) => ({ id: h.id, x: h.x, y: h.y })) : []');
    // 箱の線と塗りは編集の入切に依らず描く。
    const fill = src.indexOf('ctx.globalAlpha = MAP_CROP_FILL_OPACITY;');
    expect(fill).toBeGreaterThan(-1);
    expect(src.slice(src.lastIndexOf('if (cropLayout !== null) {', fill), fill)).not.toContain('cropEdit');
  });
  it('3. 当たりは編集を切ると null', () => {
    expect(src).toContain("return layout === null || this.#crop.mapBox() === null || !this.#crop.edit() ? null : pickMapCrop(layout, x, y);");
  });
  it('4. ドラッグの途中で切ると押した時の箱へ戻す', () => {
    const move = src.slice(src.indexOf('#moveCrop(d: CropDrag'), src.indexOf('#cancelCropDrag(): void'));
    expect(move).toMatch(/if \(!this\.#crop\.edit\(\)\) \{\s*this\.#cancelCropDrag\(\);/);
    const up = src.slice(src.indexOf('protected up(e: PointerEvent)'));
    expect(up).toMatch(/if \(d !== null && !this\.#crop\.edit\(\)\) \{\s*this\.#cancelCropDrag\(\);/);
  });
});

describe('UT-884 Viewport はパノラマの表示へ入ったらクロップを切る(effect で panoView.kind() の pano を見て crop.setEnabled(false))', () => {
  it('原文', () => {
    const src = read('app/viewport.ts');
    const at = src.indexOf("if (this.panoView.kind() !== 'pano') return;");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, at + 200);
    expect(body).toContain('untracked(() => {');
    expect(body).toContain('if (this.crop.active()) this.crop.setEnabled(false);');
    // 点群の表示の印の押下(撮影位置へ動く)では切らない: kind が cloud のままなので effect は何もしない。
    expect(src.slice(at - 300, at)).toContain('effect(() => {');
  });
});

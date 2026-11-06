// スペースクリアの小区画と配線の原文と辞書(詳細設計 §62.8・§62.10・§62.11。単体試験仕様 test-unit/hide-volume.yml の UT-6864)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

const KEYS = [
  'title',
  'titleTitle',
  'all',
  'allTitle',
  'newPolygon',
  'newPolygonTitle',
  'newRect',
  'newRectTitle',
  'empty',
  'toggleTitle',
  'edit',
  'editTitle',
  'delete',
  'deleteTitle',
  'vertices',
  'defaultName',
  'guideDraw',
  'guideEdit',
  'name',
  'bottom',
  'top',
  'save',
  'cancel',
  'deleteConfirmTitle',
  'deleteConfirmBody',
  'deleteConfirmOk',
  'heightInvalid',
  'tooMany',
  'unit',
];

describe('UT-6864 小区画・配線の原文と辞書', () => {
  it('1. 断面の区画の階の切り取りの後に小区画を置く', () => {
    const panel = read('app/clip-panel.ts');
    expect(panel.indexOf('<sv-hide-volume-section />')).toBeGreaterThan(panel.indexOf('data-testid="floor-cut-height-value"'));
    expect(panel).toContain('imports: [HideVolumeSection]');
  });
  it('2. 小区画の要素', () => {
    const s = read('app/hide-volume-section.ts');
    for (const id of ['all', 'new-polygon', 'new-rect', 'row', 'name', 'toggle', 'edit', 'delete', 'empty', 'draft', 'draft-name', 'bottom', 'top', 'draft-vertices', 'save', 'cancel']) expect(s, id).toContain(`data-testid="hide-volume-${id}"`);
    expect(s).toContain('[disabled]="!hide.canSave()"');
    expect(s).toContain('[disabled]="!hide.canStart()"');
  });
  it('3. Viewport・地図・提供の配線', () => {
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
  });
  it('4. 辞書', () => {
    for (const lang of ['ja', 'en']) {
      const dict = JSON.parse(read(`i18n/${lang}.json`)) as { hideVolume: Record<string, unknown>; notice: Record<string, unknown> };
      for (const k of KEYS) {
        expect(typeof dict.hideVolume[k], `${lang} ${k}`).toBe('string');
        expect((dict.hideVolume[k] as string).length, `${lang} ${k}`).toBeGreaterThan(0);
      }
      expect(typeof dict.notice['hideVolumeSaveFailed']).toBe('string');
    }
  });
});

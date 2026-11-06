// スペースクリアの小区画と配線の原文と辞書(詳細設計 §62.8・§62.10・§62.11。単体試験仕様 test-unit/hide-volume.yml の UT-6864)。3D 表示の枠線の層の配線(詳細設計 §62.14.7・§62.14.8。UT-6880)。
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

describe('UT-6880 枠線の層の配線: viewport の effect と描く前の同期・副ペイン・view-engine・2D フロアマップの drawn.hides', () => {
  it('UT-6880 viewport は 1 つの effect で volumes・selectedId・draft を読み、untracked で update と requestRender を呼ぶ', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/effect\(\(\) => \{\s*const c = this\.controller\(\);\s*const volumes = this\.hide\.volumes\(\);\s*const selectedId = this\.hide\.selectedId\(\);\s*const d = this\.hide\.draft\(\);\s*untracked\(\(\) => \{\s*this\.#hideOutline\.update\([\s\S]*?\);\s*this\.#engine\?\.requestRender\(\);/);
    expect(vp).toContain('readonly #hideOutline = new HideVolumeLayer();');
    expect(vp).toContain('engine.scene.add(this.#hideOutline.group);');
    expect(vp).toContain('engine.beforeEachRender(() => this.#hideOutline.setView(hideClipPlanes(controller.view.crop, controller.view.ceiling), engine.width, engine.height))');
    expect(vp).toMatch(/ngOnDestroy\(\): void \{[\s\S]*?this\.#hideOutline\.dispose\(\);/);
    expect(vp).toMatch(/pane3dHost: Pane3dHost = \{[\s\S]*?hideOutline: \(\) =>/);
    expect(vp).toMatch(/installRendererProbe\(globalThis, \{[\s\S]*?hideVolume: \(\) =>[^\n]*this\.#hideOutline\.probe\(\)/);
  });
  it('UT-6880 pane-3d は only に群を足し、before に pushView、after に popView', () => {
    const pane = read('app/pane-3d.ts');
    expect(pane).toMatch(/hideOutline\(\): HideVolumeLayer \| null;/);
    expect(pane).toMatch(/const hideOutline = this\.host\(\)\.hideOutline\(\);\s*if \(hideOutline !== null\) only\.push\(hideOutline\.group\);/);
    expect(pane).toMatch(/before: \(scale\) => \{[\s\S]*?hideOutline\?\.pushView\(hideClipPlanes\(c\.view\.crop, c\.view\.ceiling\), w \* scale, h \* scale\);[\s\S]*?after: \(\) => \{\s*hideOutline\?\.popView\(\);/);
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

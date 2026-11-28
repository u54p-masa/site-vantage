// 移動のギズモに添える水平の回転の画面と配線の原文(詳細設計 §14.14.11・§62.17.4・§62.20.2)。部品のテンプレート・設定の窓・辞書・viewport の配線を原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL3D_SETTINGS, parseSettingsPatch } from '../../../src/shared/bridge-api.ts';
import { mergeModel3d } from '../../../src/renderer/services/settings.service.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src/renderer', p), 'utf8');
const MM_I18N = join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'public', 'i18n');

/** テンプレートの中の、移動の欄の後ろの水平の回転のブロック(見出しの行から次の @case の手前まで)。 */
function block(src: string, testid: string): string {
  const start = src.indexOf(`data-testid="${testid}"`);
  expect(start, testid).toBeGreaterThan(0);
  const end = src.indexOf('@case', start);
  return src.slice(start, end);
}

describe('UT-8703 水平の回転の入力は移動の欄の下に設定が ON のときだけ出し、回転量を回転の欄と共有して +Z / −Z だけを持つ', () => {
  it('1. 3D モデルの操作パネル', () => {
    const src = read('app/model3d/model3d-ops-panel.ts');
    // 移動の欄(@case ('move'))の中で、移動の ±X/Y/Z の後に置き、条件は設定の値だけ。
    const move = src.slice(src.indexOf("@case ('move')"), src.indexOf("@case ('rotate')"));
    expect(move.indexOf('model3d-move-')).toBeLessThan(move.indexOf('@if (moveWithRotate())'));
    expect(src).toContain('protected readonly moveWithRotate = computed(() => this.#settings.settings().model3d.gizmoMoveWithRotate);');
    const b = block(src, 'model3d-horizontal-rotate');
    expect(b).toContain("i18n.t('model3d.ops.horizontalRotate')");
    expect(b).toContain('<span class="coord-label">');
    expect(b).toContain('[value]="scene.rotateStepDeg()"');
    expect(b).toContain('(change)="setRotateStep($event)"');
    expect(b).toContain('(click)="scene.rotateStepDeg.set(preset)"');
    expect(b).toContain('class="axis-grid axis-grid-single"');
    expect(b).toContain(`data-testid="model3d-hrotate-z-plus" [attr.aria-disabled]="!canEdit() || null" (click)="rotate('z', 1)"`);
    expect(b).toContain(`data-testid="model3d-hrotate-z-minus" [attr.aria-disabled]="!canEdit() || null" (click)="rotate('z', -1)"`);
    expect(b).not.toMatch(/rotate\('[xy]'/);
    expect(src).toContain('.axis-grid.axis-grid-single { grid-template-columns: minmax(32px, 1fr); }');
    expect(src).toContain('class="row coord-row horizontal-rotate-heading" data-testid="model3d-horizontal-rotate"');
  });

  it('2. スペースクリアの操作パネル', () => {
    const src = read('app/hide-volume-ops-panel.ts');
    const move = src.slice(src.indexOf("@case ('move')"), src.indexOf("@case ('rotate')"));
    expect(move.indexOf('hide-volume-move-')).toBeLessThan(move.indexOf('@if (moveWithRotate())'));
    expect(src).toContain('protected readonly moveWithRotate = computed(() => this.#settings.settings().model3d.gizmoMoveWithRotate);');
    const b = block(src, 'hide-volume-horizontal-rotate');
    expect(b).toContain("i18n.t('model3d.ops.horizontalRotate')");
    expect(b).toContain('[value]="s.rotateStepDeg" (input)="setRotateStep($event)"');
    expect(b).toContain('(click)="hide.setRotateStep(preset)"');
    expect(b).toContain('class="axis-grid axis-grid-single"');
    expect(b).toContain(`data-testid="hide-volume-hrotate-z-plus" (click)="hide.nudgeRotate('z', 1)"`);
    expect(b).toContain(`data-testid="hide-volume-hrotate-z-minus" (click)="hide.nudgeRotate('z', -1)"`);
    expect(b).not.toMatch(/nudgeRotate\('[xy]'/);
    expect(src).toContain('.axis-grid.axis-grid-single { grid-template-columns: minmax(32px, 1fr); }');
  });
});

describe('UT-8704 設定「移動のギズモに水平の回転を出す」の既定・窓の行・辞書・配線', () => {
  it('1. 既定は ON で、settings:update は真偽だけを受け、写しへ重ねる', () => {
    expect(DEFAULT_MODEL3D_SETTINGS.gizmoMoveWithRotate).toBe(true);
    expect(parseSettingsPatch({ model3d: { gizmoMoveWithRotate: false } })).toEqual({ model3d: { gizmoMoveWithRotate: false } });
    expect(parseSettingsPatch({ model3d: { gizmoMoveWithRotate: 'off' } })).toBeNull();
    expect(mergeModel3d(DEFAULT_MODEL3D_SETTINGS, { gizmoMoveWithRotate: false }).gizmoMoveWithRotate).toBe(false);
    expect(mergeModel3d(DEFAULT_MODEL3D_SETTINGS, { simultaneous: true }).gizmoMoveWithRotate).toBe(true);
  });

  it('2. 3D モデルの設定の窓は「アンロックを同時変形する」の次の行にチェックボックスを置き、変えた時点で setModel3d する', () => {
    const src = read('app/model3d/model3d-settings.ts');
    const row = `<label class="line"><input type="checkbox" data-testid="model3d-settings-gizmo-move-rotate" [checked]="m.gizmoMoveWithRotate" (change)="patch({ gizmoMoveWithRotate: check($event) })" />{{ i18n.t('model3d.settings.gizmoMoveWithRotate') }}</label>`;
    expect(src).toContain(row);
    expect(src.indexOf('model3d-settings-simultaneous')).toBeLessThan(src.indexOf('model3d-settings-gizmo-move-rotate'));
    expect(src.indexOf('model3d-settings-gizmo-move-rotate')).toBeLessThan(src.indexOf('model3d-settings-cad'));
  });

  it('3. 辞書は ja / en にあり、mmview2 の同じ文言(cadFloat.horizontalRotate・settingsDialog.cadGizmoMoveWithRotate)と同じ値', () => {
    for (const lang of ['ja', 'en']) {
      const sv = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n', `${lang}.json`), 'utf8')) as { model3d: { ops: Record<string, string>; settings: Record<string, string> } };
      const mm = JSON.parse(readFileSync(join(MM_I18N, `${lang}.json`), 'utf8')) as { cadFloat: Record<string, string>; settingsDialog: Record<string, string> };
      expect(sv.model3d.ops['horizontalRotate'], lang).toBe(mm.cadFloat['horizontalRotate']);
      expect(sv.model3d.settings['gizmoMoveWithRotate'], lang).toBe(mm.settingsDialog['cadGizmoMoveWithRotate']);
    }
  });

  it('4. viewport は 3D モデルとスペースクリアのギズモの口へ同じ設定を渡し、設定が変われば描き直しを頼む', () => {
    const src = read('app/viewport.ts');
    expect(src).toContain('moveWithRotate: () => settings().gizmoMoveWithRotate,');
    expect(src).toContain('moveWithRotate: () => this.#settings.settings().model3d.gizmoMoveWithRotate,');
    expect(src).toMatch(/this\.#settings\.settings\(\)\.model3d\.gizmoMoveWithRotate;\s*untracked\(\(\) => this\.#scene\.requestRender\(\)\);/);
  });
});

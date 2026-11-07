// ギズモの表示の入切の原文と辞書(詳細設計 §10.14.4。単体試験仕様 test-unit/crop-gizmo.yml の UT-7440)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-7440 クロップの設定のポップオーバーの矩形に「座標軸の編集ギズモ表示」のスイッチをクロップ領域表示とリセットの間に置き、設定 cropGizmo を読み書きし、Viewport が CropController へ渡し、辞書に文言がある', () => {
  it('1. スイッチの位置と属性(2026-11-07 に断面の区画から移し、クロップ領域表示が ON のときだけ操作できる)', () => {
    const panel = read('app/crop-popover.ts');
    const edit = /<input[^>]*'crop-edit'[^>]*\/>/.exec(panel)![0];
    const gizmo = /<input[^>]*'crop-gizmo-toggle'[^>]*\/>/.exec(panel)![0];
    const reset = /<button[^>]*'crop-reset'[^>]*>/.exec(panel)![0];
    expect(panel.indexOf(gizmo)).toBeGreaterThan(panel.indexOf(edit));
    expect(panel.indexOf(reset)).toBeGreaterThan(panel.indexOf(gizmo));
    expect(gizmo).toContain('type="checkbox"');
    expect(gizmo).toContain('[checked]="settings.settings().cropGizmo"');
    expect(gizmo).toContain(`[title]="i18n.t('cropMode.gizmoTitle')"`);
    expect(gizmo).toContain(`[attr.aria-label]="i18n.t('cropMode.gizmoTitle')"`);
    expect(gizmo).toContain('[disabled]="!crop.edit()"');
    expect(gizmo).toContain('[attr.aria-disabled]="!crop.edit()"');
    expect(panel).toContain("{{ i18n.t('cropMode.gizmo') }}");
    expect(panel).toContain('void this.settings.patch({ cropGizmo: (e.target as HTMLInputElement).checked });');
  });
  it('2. viewport の effect が設定を読んで setGizmo へ渡す', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const gizmo = this\.#settings\.settings\(\)\.cropGizmo;\s*untracked\(\(\) => c\?\.crop\.setGizmo\(gizmo\)\);/);
  });
  it('3. 辞書', () => {
    for (const lang of ['ja', 'en']) {
      const d = JSON.parse(read(`i18n/${lang}.json`)) as { cropMode: Record<string, unknown>; settings: Record<string, unknown> };
      for (const k of ['gizmo', 'gizmoTitle']) {
        expect(typeof d.cropMode[k], `${lang} ${k}`).toBe('string');
        expect((d.cropMode[k] as string).length, `${lang} ${k}`).toBeGreaterThan(0);
      }
      for (const k of ['cropGizmo', 'cropGizmoTitle']) expect(d.settings[k], `${lang} ${k}`).toBeUndefined();
    }
    const ja = (JSON.parse(read('i18n/ja.json')) as { cropMode: Record<string, string> }).cropMode;
    expect(ja['gizmo']).toBe('座標軸の編集ギズモ表示');
    // 面の丸もギズモに含める(2026-11-07)。
    expect(ja['gizmoTitle']).toContain('XYZ の丸');
  });
});

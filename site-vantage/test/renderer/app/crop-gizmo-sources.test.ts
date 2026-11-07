// ギズモの表示の入切の原文と辞書(詳細設計 §10.14.4。単体試験仕様 test-unit/crop-gizmo.yml の UT-7440)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-7440 断面の区画に「ギズモを表示」のスイッチを箱の編集とリセットの間に置き、設定 cropGizmo を読み書きし、Viewport が CropController へ渡し、辞書に文言がある', () => {
  it('1. スイッチの位置と属性', () => {
    const panel = read('app/clip-panel.ts');
    const edit = /<input[^>]*data-testid="crop-edit"[^>]*\/>/.exec(panel)![0];
    const gizmo = /<input[^>]*data-testid="crop-gizmo-toggle"[^>]*\/>/.exec(panel)![0];
    const reset = /<button[^>]*data-testid="crop-reset"[^>]*>/.exec(panel)![0];
    expect(panel.indexOf(gizmo)).toBeGreaterThan(panel.indexOf(edit));
    expect(panel.indexOf(reset)).toBeGreaterThan(panel.indexOf(gizmo));
    expect(gizmo).toContain('type="checkbox"');
    expect(gizmo).toContain('[checked]="settings.settings().cropGizmo"');
    expect(gizmo).toContain(`[title]="i18n.t('settings.cropGizmoTitle')"`);
    expect(gizmo).toContain(`[attr.aria-label]="i18n.t('settings.cropGizmoTitle')"`);
    // クロップしていない間も変えられる(設定なので押せなくしない)。
    expect(gizmo).not.toContain('[disabled]');
    expect(panel).toContain("{{ i18n.t('settings.cropGizmo') }}");
    expect(panel).toContain('void this.settings.patch({ cropGizmo: (e.target as HTMLInputElement).checked });');
  });
  it('2. viewport の effect が設定を読んで setGizmo へ渡す', () => {
    const vp = read('app/viewport.ts');
    expect(vp).toMatch(/const gizmo = this\.#settings\.settings\(\)\.cropGizmo;\s*untracked\(\(\) => c\?\.crop\.setGizmo\(gizmo\)\);/);
  });
  it('3. 辞書', () => {
    for (const lang of ['ja', 'en']) {
      const settings = (JSON.parse(read(`i18n/${lang}.json`)) as { settings: Record<string, unknown> }).settings;
      for (const k of ['cropGizmo', 'cropGizmoTitle']) {
        expect(typeof settings[k], `${lang} ${k}`).toBe('string');
        expect((settings[k] as string).length, `${lang} ${k}`).toBeGreaterThan(0);
      }
    }
    const ja = (JSON.parse(read('i18n/ja.json')) as { settings: Record<string, string> }).settings;
    expect(ja['cropGizmo']).toBe('ギズモを表示');
    // 面の丸もギズモに含める(2026-11-07)。
    expect(ja['cropGizmoTitle']).toContain('XYZ の丸');
  });
});

// renderer/app/view-bar.ts のテンプレート(詳細設計 §1.13・§4.33。test-unit/app-cloud-view.yml の UT-808)。部品は vitest で作らず原文を照らす。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('UT-808 回り込みの行のスライダは −180〜180・刻み 1・初期 0 で、[OK(確定)] を持つ', () => {
  it('UT-808 1・2', () => {
    const src = readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/app/view-bar.ts'), 'utf8');
    const row = src.slice(src.indexOf('@if (view.orbitRow(); as row) {'), src.indexOf('styles:'));
    expect(row.length).toBeGreaterThan(0);
    const inputs = [...row.matchAll(/<input\b[^>]*>/g)].map((m) => m[0]);
    expect(inputs).toHaveLength(1);
    const input = inputs[0]!;
    for (const attr of ['type="range"', 'min="-180"', 'max="180"', 'step="1"', '[value]="row.angle"']) expect(input).toContain(attr);
    const buttons = [...row.matchAll(/<button\b[^>]*>[^<]*<\/button>/g)].map((m) => m[0]);
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toContain("i18n.t('cloud.view.ok')");
    // 行を開いたときの角度は 0(ViewController.orient が angle 0 の行を開く。UT-807)。
    expect(JSON.parse(readFileSync(join(process.cwd(), 'packages/bundle-editor-app/src/renderer/i18n/ja.json'), 'utf8')).cloud.view.ok).toBe('OK(確定)');
  });
});

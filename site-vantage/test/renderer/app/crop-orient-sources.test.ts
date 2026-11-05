// 向きのボタンの原文と辞書(詳細設計 §45.7。単体試験仕様 test-unit/crop-orient.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-5730 向きのボタンの原文と辞書: viewport が 4 つのボタンを orient へ配線し、オービットのボタンがクロップ中に無効で、辞書に 5 つの鍵がある', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of ["'view-orient-' + b", 'controller()?.orient(b)', '<sv-orient-icon [name]="b" />', 'orientButtons = ORIENT_BUTTONS', "[attr.aria-label]=\"i18n.t('view.orientLabel')\""]) expect(vp, s).toContain(s);
    expect(vp).toMatch(/data-testid="view-orbit"[^>]*\[disabled\]="[^"]*crop\.active\(\)"/);
    const icon = read('app/orient-icon.ts');
    for (const n of ['top:', 'bottom:', 'side:', 'bird:']) expect(icon, n).toContain(n);
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const view = (JSON.parse(read(`i18n/${lang}.json`)) as { view: Record<string, unknown> }).view;
      for (const k of ['orientLabel', 'orientTop', 'orientBottom', 'orientSide', 'orientBird']) expect(typeof view[k], `${lang} ${k}`).toBe('string');
    }
  });
});

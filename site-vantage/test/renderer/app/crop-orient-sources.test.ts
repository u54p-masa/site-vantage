// 向きのボタンの原文と辞書(詳細設計 §45.7。単体試験仕様 test-unit/crop-orient.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-5730 向きの選択肢の原文と辞書: viewport が視点の操作のパネルの 4 つの選択肢を orient へ配線し、オービットの選択肢がクロップ中も押せ、辞書に 5 つの鍵がある', () => {
  it('原文', () => {
    const vp = read('app/viewport.ts');
    for (const s of ['controller()?.orient(b)', 'orientOps(ORIENT_BUTTONS', "if (op.kind === 'orient') this.orientAt(op.orient);"]) expect(vp, s).toContain(s);
    const menu = read('app/view-ops-menu.ts');
    for (const s of ["id: 'view-orient-' + b", "orient: 'view.orientLabel'", "title: 'view.orientTop'", "title: 'view.orientBird'", 'on: null']) expect(menu, s).toContain(s);
    expect(read('app/view-ops-panel.ts')).toContain('<sv-orient-icon [name]="orientOf(it.icon)" />');
    // クロップ中もオービットの選択肢は押せ、押した見た目は種類だけを示す(2026-11-06)。向きはクロップ中の一人称で種類をオービットへ替える。
    expect(vp).not.toMatch(/id: 'view-orbit'[^}]*crop\.active\(\)/);
    expect(vp).toContain("if (this.crop.viewBox() !== null && !this.dollhouse.isOrbit()) this.dollhouse.setCamera('orbit');");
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

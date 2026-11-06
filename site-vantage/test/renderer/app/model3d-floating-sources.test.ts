// 操作パネルの切り離しの部品の原文と辞書(詳細設計 §62.4・§62.5。単体試験仕様 test-unit/model3d-floating.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

describe('UT-6853 区画と窓が同じ宿の中身を置き、切り離す・戻すで姿を保存し、窓は外枠に 1 つある', () => {
  it('原文', () => {
    const ops = read('app/model3d/model3d-ops-panel.ts');
    expect(ops).toMatch(/@if \(!floating\(\)\) \{\s*<button[^>]*data-testid="model3d-panel-float"/);
    expect(ops.indexOf('data-testid="model3d-panel-float"')).toBeLessThan(ops.indexOf('data-testid="model3d-ops-close"'));
    expect(ops).toContain("patch({ panels: { model3d: { dock: 'float' } } })");
    const panel = read('app/model3d/model3d-panel.ts');
    for (const s of ['data-testid="model3d-floating-note"', 'data-testid="model3d-panel-dock-here"', '<sv-model3d-ops-host [floating]="false" />', "patch({ panels: { model3d: { dock: 'embed' } } })", "panels.model3d.dock === 'float'"]) expect(panel, s).toContain(s);
    const win = read('app/model3d/model3d-floating.ts');
    for (const s of ['data-testid="model3d-floating"', 'data-testid="model3d-floating-head"', 'data-testid="model3d-panel-dock"', '<sv-model3d-ops-host [floating]="true" />', "document.querySelector('sv-viewport')", 'this.#scene.selected() !== null', 'this.#site.openHandle() !== null', "panels: { model3d: { x: Math.round(end.x), y: Math.round(end.y) } }"]) expect(win, s).toContain(s);
    expect(win).not.toContain('model3d-ops-close');
    const shell = read('app/app-shell.ts');
    expect(shell.match(/<sv-model3d-floating \/>/g)).toHaveLength(1);
    // 窓は右パネルの @if の外(区画の切り替え・右パネルの開閉に依らない)。
    expect(shell.indexOf('<sv-model3d-floating />')).toBeGreaterThan(shell.indexOf('<sv-right-toolbar'));
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const dock = (JSON.parse(read(`i18n/${lang}.json`)) as { model3d: { dock: Record<string, unknown> } }).model3d.dock;
      for (const k of ['undock', 'dock', 'title', 'note']) expect(typeof dock[k], `${lang} ${k}`).toBe('string');
    }
  });
});

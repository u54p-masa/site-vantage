// 操作パネルの切り離しの部品の原文と辞書(詳細設計 §64.4・§64.5。単体試験仕様 test-unit/model3d-floating.yml)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(process.cwd(), 'src', 'renderer');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');
const MM = join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'src', 'app', 'floating-panel');

describe('UT-6953 区画と窓が同じ宿の中身を置き、切り離す・戻すで姿を保存し、窓は外枠に 1 つある', () => {
  it('原文', () => {
    const ops = read('app/model3d/model3d-ops-panel.ts');
    // 埋め込みの見出し(題・ロック・表示・フローティング・閉じる)は窓の中では描かない
    expect(ops).toMatch(/@if \(!floating\(\)\) \{\s*<div class="head-row">/);
    expect(ops.indexOf('data-testid="model3d-panel-float"')).toBeLessThan(ops.indexOf('data-testid="model3d-ops-close"'));
    expect(ops).toContain("patch({ panels: { model3d: { dock: 'float' } } })");
    const panel = read('app/model3d/model3d-panel.ts');
    for (const s of ['data-testid="model3d-floating-note"', 'data-testid="model3d-panel-dock-here"', '<sv-model3d-ops-host [floating]="false" />', "patch({ panels: { model3d: { dock: 'embed' } } })", "panels.model3d.dock === 'float'"]) expect(panel, s).toContain(s);
    const win = read('app/model3d/model3d-floating.ts');
    for (const s of ['data-testid="model3d-floating"', 'data-testid="model3d-floating-head"', 'data-testid="model3d-panel-dock"', 'data-testid="model3d-floating-close"', '<sv-model3d-head-actions class="header-row" [row]="s" />', '<sv-model3d-ops-host [floating]="true" />', "document.querySelector('sv-viewport')", 'this.#site.openHandle() !== null', "panels: { model3d: { x: Math.round(end.x), y: Math.round(end.y) } }", 'panels: { model3d: { width } }']) expect(win, s).toContain(s);
    expect(win).not.toContain('model3d-ops-close');
    const shell = read('app/app-shell.ts');
    expect(shell.match(/<sv-model3d-floating \/>/g)).toHaveLength(1);
    // 窓は右パネルの @if の外(区画の切り替え・右パネルの開閉に依らない)。
    expect(shell.indexOf('<sv-model3d-floating />')).toBeGreaterThan(shell.indexOf('<sv-right-toolbar'));
  });
  it('辞書', () => {
    for (const lang of ['ja', 'en']) {
      const dock = (JSON.parse(read(`i18n/${lang}.json`)) as { model3d: { dock: Record<string, unknown> } }).model3d.dock;
      for (const k of ['undock', 'dock', 'move', 'title', 'note']) expect(typeof dock[k], `${lang} ${k}`).toBe('string');
      const mm = JSON.parse(readFileSync(join(process.cwd(), '..', '..', 'ng-apps', 'projects', 'mmview2', 'public', 'i18n', `${lang}.json`), 'utf8')) as { panel: Record<string, string> };
      expect(dock['undock']).toBe(mm.panel['popOut']);
      expect(dock['dock']).toBe(mm.panel['dockIn']);
      expect(dock['move']).toBe(mm.panel['moveHandle']);
    }
  });
});

describe('UT-6954 窓の見た目は mmview2 の 3D モデルの枠(floating-panel.scss の .cad-model-panel)と同じ値を持つ', () => {
  it('枠・移動ハンドル・ボタン・本体の CSS', () => {
    const win = read('app/model3d/model3d-floating.ts');
    const scss = readFileSync(join(MM, 'floating-panel.scss'), 'utf8');
    // 枠: 角丸 8 px・淡い影・ふちで伸縮
    for (const css of ['border-radius: 8px;', 'box-shadow: 0 2px 10px rgba(0, 0, 0, 0.18);', 'resize: both;']) {
      expect(win, css).toContain(css);
      expect(scss, css).toContain(css);
    }
    // 移動ハンドル(26 px・--surface・ホバーで accent)と題(13 px・太字にしない・--app-fg)
    expect(win).toContain('.drag-handle { position: absolute; top: 0; left: 0; right: 0; height: 26px; display: flex; align-items: center; gap: 5px;');
    expect(win).toContain('background: var(--surface); color: var(--muted); font-family: inherit; text-align: left; cursor: move; touch-action: none; }');
    expect(win).toContain('.drag-handle:hover { color: var(--accent); background: var(--surface-hover, var(--surface)); }');
    expect(win).toContain('font-size: 13px; font-weight: normal; color: var(--app-fg); }');
    expect(win).toContain('.drag-handle .drag-icon { flex: none; width: 14px; height: 14px; }');
    // 見出しのボタンは右端の 54px の手前に重ね、「埋め込む」は閉じるの左隣(28px)、閉じるは右端(4px、22 px、印 13 px)
    expect(win).toContain('.header-row { position: absolute; top: 2px; right: 54px; z-index: 1; }');
    expect(win).toContain('.dock-btn { right: 28px; width: 24px; height: 22px; }');
    expect(win).toContain('.close-btn { right: 4px; width: 22px; height: 22px; }');
    expect(win).toContain('.close-icon { width: 13px; height: 13px; }');
    expect(win).toContain('border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--muted); cursor: pointer; }');
    // 本体はハンドルの下(26 + 4 px)から縦にスクロール
    expect(win).toContain('overflow-x: hidden; overflow-y: auto; margin-top: 26px; padding-top: 4px; }');
    // 題はモデルの名前。移動の印は MM の drag-icon の d
    expect(win).toContain('<span class="drag-title">{{ s.working.title }}</span>');
    expect(win).toContain('[style.min-width.px]="minWidth"');
    expect(win).toContain('[style.min-height.px]="minHeight"');
  });
});

// 操作モードのショートカットの欄の部品(詳細設計 §14.14.7。単体試験仕様 test-unit/mask-8.yml の UT-9998)。
// 部品は TestBed なしで注入の文脈で作り、入力は signal の原始の口で入れる。テンプレートは起こさないので、結び付けと使う側の置き方は原文で見る。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DestroyRef, Injector, runInInjectionContext, type InputSignal } from '@angular/core';
import { SIGNAL } from '@angular/core/primitives/signals';
import { describe, expect, it, vi } from 'vitest';
import { MODE_SHORTCUT_ROW_STEP, MODE_SHORTCUT_WHEEL_INTERVAL_MS } from '../../../src/renderer/app/model3d/mode-shortcut-layout.ts';
import { MODE_SHORTCUTS_CSS, ModeShortcuts, ModeShortcutsMemory, type ModeShortcutItem } from '../../../src/renderer/app/mode-shortcuts.ts';
import { HIDE_OPS_PANEL_CSS } from '../../../src/renderer/app/hide-volume-ops-panel.ts';
import { I18nService } from '../../../src/renderer/services/i18n.service.ts';

const read = (p: string): string => readFileSync(join(process.cwd(), 'src', 'renderer', p), 'utf8');
const SRC = read('app/mode-shortcuts.ts');
const TPL = /template: `([\s\S]*?)`,\n  styles:/.exec(SRC)![1]!;

/** 入力の signal に値を入れる(親のテンプレートの結び付けの代わり)。 */
function setInput<T>(sig: InputSignal<T>, value: T): void {
  const node = (sig as unknown as Record<symbol, { applyValueToInputSignal(n: unknown, v: T): void }>)[SIGNAL]!;
  node.applyValueToInputSignal(node, value);
}

const item = (id: string, disabled = false, tip: string | null = null): ModeShortcutItem => ({ id, icon: 'move', labelKey: `k.${id}`, disabled, tip });
const FIVE = ['move', 'rotate', 'relocate', 'shape', 'attributes'].map((id) => item(id));

function make(items: readonly ModeShortcutItem[] = FIVE, active: string | null = null, memory: ModeShortcutsMemory | null = null) {
  const injector = Injector.create({
    providers: [
      { provide: I18nService, useValue: { t: (k: string) => k } satisfies Pick<I18nService, 't'> },
      { provide: DestroyRef, useValue: { onDestroy: () => () => {} } satisfies Pick<DestroyRef, 'onDestroy'> },
    ],
  });
  const c = runInInjectionContext(injector, () => new ModeShortcuts());
  setInput(c.items, items);
  setInput(c.active, active);
  setInput(c.memory, memory);
  setInput(c.testIdPrefix, 'x-mode');
  const picked: string[] = [];
  c.pick.subscribe((id) => picked.push(id));
  // 注入器の DestroyRef は注入器そのもの(破棄で部品の onDestroy が走る。宿の @if が欄を消したときの代わり)。
  return { c, picked, destroy: () => (injector as unknown as { destroy(): void }).destroy() };
}

const wheel = (deltaY: number, timeStamp: number) => {
  const e = { deltaY, timeStamp, preventDefault: vi.fn() };
  return e as unknown as WheelEvent & { preventDefault: ReturnType<typeof vi.fn> };
};

describe('UT-9998 sv-mode-shortcuts: ▲▼・すべて表示・ホイール・見せる行・押下を 1 か所に持ち、3D モデル・スペースクリア・パノラマのマスクの操作パネルが使う', () => {
  it('a. 行の数・列の数・見せる行は選んでいるモードの行へ送り、▲▼ は端より先へ送らない', () => {
    const { c } = make(FIVE, 'attributes');
    expect(c.perRow()).toBe(4);
    expect(c.rowCount()).toBe(2);
    expect(c.columns()).toBe(4);
    expect(c.row()).toBe(1);
    expect(c.visible(4)).toBe(true);
    expect(c.visible(0)).toBe(false);
    c.moveRow(1);
    expect(c.row()).toBe(1);
    c.moveRow(-1);
    expect(c.row()).toBe(0);
    c.moveRow(-1);
    expect(c.row()).toBe(0);
    // モードが替われば、その行へ送る。
    setInput(c.active, 'shape');
    expect(c.row()).toBe(0);
    setInput(c.active, 'attributes');
    expect(c.row()).toBe(1);
    // 押せる・押せないだけが替わっても(同じ位置・数)、送った行は動かさない。
    c.moveRow(-1);
    setInput(c.items, FIVE.map((m) => ({ ...m, disabled: true })));
    expect(c.row()).toBe(0);
    // すべて表示では全部が見える。
    c.expanded.set(true);
    expect(c.visible(0) && c.visible(4)).toBe(true);
    // 4 つ以下は 1 行で、列は数に合わせる。
    const { c: few } = make([item('a'), item('b'), item('c')]);
    expect(few.rowCount()).toBe(1);
    expect(few.columns()).toBe(3);
  });

  it('b. ホイールは 1 行表示で送れる向きのときだけ既定のスクロールを止めて 1 行送り、間隔の内は止めるだけ', () => {
    const { c } = make(FIVE, 'move');
    const up = wheel(-100, 1000);
    c.onWheel(up);
    expect(up.preventDefault).not.toHaveBeenCalled();
    const down = wheel(100, 1000);
    c.onWheel(down);
    expect(down.preventDefault).toHaveBeenCalled();
    expect(c.row()).toBe(1);
    const soon = wheel(-100, 1000 + MODE_SHORTCUT_WHEEL_INTERVAL_MS - 1);
    c.onWheel(soon);
    expect(soon.preventDefault).toHaveBeenCalled();
    expect(c.row()).toBe(1);
    c.onWheel(wheel(-100, 1000 + MODE_SHORTCUT_WHEEL_INTERVAL_MS));
    expect(c.row()).toBe(0);
    c.expanded.set(true);
    const open = wheel(100, 9000);
    c.onWheel(open);
    expect(open.preventDefault).not.toHaveBeenCalled();
  });

  it('c. 押せるボタンの押下だけを pick で返す', () => {
    const { c, picked } = make([item('move'), item('rotate', true, '理由')]);
    c.choose(item('rotate', true));
    c.choose(item('move'));
    expect(picked).toEqual(['move']);
  });

  it('d. 原文: data-testid の頭・押せない姿・ツールチップ・行の送り・見た目の値', () => {
    expect(SRC).toContain("selector: 'sv-mode-shortcuts'");
    expect(TPL).toContain(`[attr.data-testid]="testIdPrefix() + '-' + m.id"`);
    expect(TPL).toContain(`[attr.data-testid]="testIdPrefix() + '-prev'"`);
    expect(TPL).toContain(`[attr.data-testid]="testIdPrefix() + '-next'"`);
    expect(TPL).toContain(`[attr.data-testid]="testIdPrefix() + '-expand'"`);
    expect(TPL).toMatch(/class="reloc-btn mode-shortcut"[^>]*\[attr\.aria-pressed\]="active\(\) === m\.id" \[attr\.aria-disabled\]="m\.disabled \|\| null" \[svTooltip\]="m\.tip"[^>]*\(click\)="choose\(m\)"/);
    expect(TPL).toContain(`[svTooltip]="viewportTip()" [attr.title]="viewportTitle()" (wheel)="onWheel($event)"`);
    expect(TPL).toContain("'translateY(' + -row() * ROW_STEP + 'px)'");
    expect(MODE_SHORTCUT_ROW_STEP).toBe(48);
    const order = ['class="mode-shortcuts"', 'class="mode-shortcut-viewport"', 'class="mode-shortcut-grid"', 'class="mode-shortcut-nav"', 'class="mode-shortcut-expand"', 'class="mode-shortcut-divider"'].map((t) => TPL.indexOf(t));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
    expect(MODE_SHORTCUTS_CSS).toContain(':host { display: contents; }');
    expect(MODE_SHORTCUTS_CSS).toContain('.mode-shortcut-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; transition: transform 0.15s ease; }');
    expect(MODE_SHORTCUTS_CSS).toContain('.mode-shortcut-viewport { flex: 1; min-width: 0; height: 44px; overflow: hidden; }');
    expect(MODE_SHORTCUTS_CSS).toContain('.mode-shortcut-nav .icon-btn { width: 20px; height: 20px; }');
  });

  it('e. 3 つの操作パネルは部品を置き、▲▼・すべて表示・ホイールの作りを持たない(写しを 1 か所にした)', () => {
    const panels = [
      ['app/model3d/model3d-ops-panel.ts', 'model3d-mode'],
      ['app/hide-volume-ops-panel.ts', 'hide-volume-mode'],
      ['app/mask-pano-ops.ts', 'mask-pano-mode'],
    ] as const;
    for (const [file, prefix] of panels) {
      const src = read(file);
      expect(src, file).toContain('<sv-mode-shortcuts ');
      expect(src, file).toContain(`testIdPrefix="${prefix}"`);
      expect(src, file).toContain('(pick)=');
      expect(src, file).toContain('[panel]="hostEl" [memory]="shortcutMemory"');
      expect(src, file).toContain('protected readonly shortcutMemory = new ModeShortcutsMemory();');
      for (const gone of ['modeShortcutWheel', 'onShortcutWheel', 'moveShortcutRow', 'shortcutsExpanded', 'class="mode-shortcut-nav"', '.mode-shortcut-grid {']) expect(src, `${file}: ${gone}`).not.toContain(gone);
    }
    expect(HIDE_OPS_PANEL_CSS).not.toContain('.mode-shortcut');
  });

  it('f. 宿が覚え(ModeShortcutsMemory)を渡すと、部品を作り直してもすべて表示・1 行の数・送った行が残り、モードが替わっていればその行へ送る。覚えが無ければ既定へ戻る', () => {
    const memory = new ModeShortcutsMemory();
    const first = make(FIVE, 'move', memory);
    first.c.moveRow(1);
    first.c.expanded.set(true);
    first.c.perRow.set(3);
    expect(first.c.row()).toBe(0); // 1 行の数が替わったので選んでいるモードの行へ送り直す
    first.c.moveRow(1);
    expect(first.c.row()).toBe(1);
    first.destroy();
    // 作り直し(ロックと解除など): 源が同じなので送った行から始める。
    const again = make(FIVE, 'move', memory);
    expect(again.c.expanded()).toBe(true);
    expect(again.c.perRow()).toBe(3);
    expect(again.c.row()).toBe(1);
    again.destroy();
    // 隠れている間にモードが替わっていれば、その行へ送る。
    const moved = make(FIVE, 'attributes', memory);
    expect(moved.c.row()).toBe(1);
    moved.destroy();
    const back = make(FIVE, 'move', memory);
    expect(back.c.row()).toBe(0);
    // 覚えを渡さなければ、作り直すと既定(1 行・4 つ・選んでいるモードの行)へ戻る。
    const own = make(FIVE, 'move');
    own.c.moveRow(1);
    own.c.expanded.set(true);
    own.destroy();
    const fresh = make(FIVE, 'move');
    expect([fresh.c.expanded(), fresh.c.perRow(), fresh.c.row()]).toEqual([false, 4, 0]);
    // 包む要素の title は null なら属性ごと出さない(空の title="" を出さない)。
    expect(TPL).not.toContain("viewportTitle() ?? ''");
  });
});

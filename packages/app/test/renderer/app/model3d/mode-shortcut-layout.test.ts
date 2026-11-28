// 操作モードのショートカットの並べ方の純関数(詳細設計 §14.14.9。単体試験仕様 test-unit/model3d-ui.yml)。mmview2 の mode-shortcut-layout と同じ答え。
import { describe, expect, it } from 'vitest';
import {
  MODE_SHORTCUT_GAP,
  MODE_SHORTCUT_NAV_WIDTH,
  MODE_SHORTCUT_ROW_STEP,
  MODE_SHORTCUT_WHEEL_INTERVAL_MS,
  MODE_SHORTCUTS_MIN_PER_ROW,
  modeShortcutRowFor,
  modeShortcutVisible,
  modeShortcutWheel,
  modeShortcutsPerRow,
} from '../../../../src/renderer/app/model3d/mode-shortcut-layout.ts';

describe('UT-1591 ショートカットの並べ方', () => {
  it('a 定数と 1 行の数', () => {
    expect([MODE_SHORTCUT_ROW_STEP, MODE_SHORTCUTS_MIN_PER_ROW, MODE_SHORTCUT_NAV_WIDTH, MODE_SHORTCUT_GAP, MODE_SHORTCUT_WHEEL_INTERVAL_MS]).toEqual([48, 4, 24, 4, 250]);
    // 既定の幅の窓(280)の箱(268 − 24 の欄 = 244)にはちょうど 4 つ
    expect(modeShortcutsPerRow(244, true, 280)).toBe(4);
    expect(modeShortcutsPerRow(268, false, 280)).toBe(4);
    // 窓を 2 倍に広げると 8 つ、測れないときは今の幅を最小とみなして 4 つ
    expect(modeShortcutsPerRow(524, true, 560)).toBe(8);
    expect(modeShortcutsPerRow(524, true, null)).toBe(4);
    expect(modeShortcutsPerRow(10, true, 280)).toBe(4);
  });
  it('b 見せる行と見えるボタン', () => {
    expect(modeShortcutRowFor(5, 4, 0, 2)).toBe(1);
    expect(modeShortcutRowFor(null, 4, 3, 2)).toBe(1);
    expect(modeShortcutRowFor(-1, 4, null, 2)).toBe(0);
    expect(modeShortcutVisible(5, 4, 1, false)).toBe(true);
    expect(modeShortcutVisible(5, 4, 0, false)).toBe(false);
    expect(modeShortcutVisible(5, 4, 0, true)).toBe(true);
  });
  it('c ホイール', () => {
    const base = { expanded: false, deltaY: 100, row: 0, rowCount: 2, timeStamp: 1000, lastAt: 0 };
    expect(modeShortcutWheel(base)).toEqual({ kind: 'move', row: 1, at: 1000 });
    expect(modeShortcutWheel({ ...base, lastAt: 900 })).toEqual({ kind: 'block' });
    expect(modeShortcutWheel({ ...base, row: 1 })).toEqual({ kind: 'ignore' });
    expect(modeShortcutWheel({ ...base, deltaY: -100 })).toEqual({ kind: 'ignore' });
    expect(modeShortcutWheel({ ...base, expanded: true })).toEqual({ kind: 'ignore' });
    expect(modeShortcutWheel({ ...base, deltaY: 0 })).toEqual({ kind: 'ignore' });
  });
});

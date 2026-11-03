// 入力の割り当て(詳細設計 §1.5)。
import { describe, expect, it } from 'vitest';
import { dragKind, dragStartPx, focusKind, keyAccepted } from '../../../src/renderer/view/cloud-gesture.ts';

describe('cloud-gesture', () => {
  it('UT-259 ドラッグの割り当ては左が見回し、右と Shift + 左が平行移動で、中と Ctrl は割り当てない', () => {
    const table = [0, 1, 2].map((button) => [dragKind(button, {}), dragKind(button, { shift: true }), dragKind(button, { ctrl: true })]);
    expect(table).toEqual([
      ['look', 'pan', null],
      [null, null, null],
      ['pan', 'pan', null],
    ]);
    // 右は 3 px で始まる(2 px では始まらない)。
    expect(2 >= dragStartPx(2)).toBe(false);
    expect(3 >= dragStartPx(2)).toBe(true);
    // オービットの種類を返さない。
    for (const kind of table.flat()) expect([null, 'look', 'pan']).toContain(kind);
  });

  it('UT-260 入力欄・選択欄・スライダのフォーカスとダイアログの間は移動のキーを受けない', () => {
    const accepted = (element: Parameters<typeof focusKind>[0], active = true): boolean => keyAccepted({ active, alt: false, ctrl: false, focus: focusKind(element) });
    expect(accepted(null)).toBe(true);
    expect(accepted({ tagName: 'BUTTON' })).toBe(true);
    expect(accepted({ tagName: 'INPUT', type: 'text' })).toBe(false);
    expect(accepted({ tagName: 'TEXTAREA' })).toBe(false);
    expect(accepted({ tagName: 'DIV', isContentEditable: true })).toBe(false);
    expect(accepted({ tagName: 'SELECT' })).toBe(false);
    expect(accepted({ tagName: 'INPUT', type: 'range' })).toBe(false);
    // ダイアログが開いている間は active が偽。
    expect(accepted(null, false)).toBe(false);
  });

  it('左 = 見回し、右・Shift + 左 = 平行移動、中と Ctrl は割り当てない', () => {
    expect(dragKind(0, {})).toBe('look');
    expect(dragKind(0, { shift: true })).toBe('pan');
    expect(dragKind(2, {})).toBe('pan');
    expect(dragKind(1, {})).toBeNull();
    expect(dragKind(0, { ctrl: true })).toBeNull();
    expect(dragStartPx(2)).toBe(3);
    expect(dragStartPx(0)).toBe(0);
  });

  it('入力欄・選択欄・スライダのフォーカスと修飾キーの間はキーを受けない', () => {
    expect(focusKind({ tagName: 'input', type: 'range' })).toBe('slider');
    expect(focusKind({ tagName: 'INPUT', type: 'text' })).toBe('text');
    expect(focusKind({ tagName: 'SELECT' })).toBe('select');
    expect(focusKind({ tagName: 'BODY' })).toBe('none');
    expect(focusKind({ tagName: 'BUTTON' })).toBe('other');
    expect(focusKind(null)).toBe('none');
    const base = { active: true, alt: false, ctrl: false, focus: 'none' as const };
    expect(keyAccepted(base)).toBe(true);
    expect(keyAccepted({ ...base, active: false })).toBe(false);
    expect(keyAccepted({ ...base, focus: 'text' })).toBe(false);
    expect(keyAccepted({ ...base, ctrl: true })).toBe(false);
  });

  it('UT-1007 オービットでは左が回す、右・Shift + 左が平行移動で、一人称の割り当ては変わらない', () => {
    const table = (kind: 'firstPerson' | 'orbit') => [0, 1, 2].map((button) => [dragKind(button, {}, kind), dragKind(button, { shift: true }, kind), dragKind(button, { ctrl: true }, kind)]);
    expect(table('orbit')).toEqual([
      ['orbit', 'pan', null],
      [null, null, null],
      ['pan', 'pan', null],
    ]);
    expect(table('firstPerson')).toEqual([
      ['look', 'pan', null],
      [null, null, null],
      ['pan', 'pan', null],
    ]);
    expect(table('firstPerson').flat()).not.toContain('orbit');
  });

  it('UT-1008 オービットの間は移動のキーを受けない', () => {
    const base = { active: true, alt: false, ctrl: false, focus: 'none' as const };
    expect(keyAccepted({ ...base, view: 'firstPerson' })).toBe(true);
    expect(keyAccepted({ ...base, view: 'orbit' })).toBe(false);
  });
});

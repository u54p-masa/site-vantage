// renderer/view/cloud-gesture.ts(詳細設計 §4.32.2。test-unit/app-cloud-camera.yml の UT-780・UT-792 と UT-781 の a)。
import { describe, expect, it } from 'vitest';
import { CLICK_PX } from '../../../src/renderer/edit/placement.ts';
import { dragKind, dragStartPx, focusKind, keyAccepted, type DragKind, type KeyContext } from '../../../src/renderer/view/cloud-gesture.ts';

const MODS = ['', 'S', 'C', 'A', 'SC', 'SA', 'CA', 'SCA'] as const;

describe('UT-780 視点の操作の種類は 48 通りで表のとおり(Ctrl が Shift に勝ち、Alt は見ない)', () => {
  it('UT-780 1〜3', () => {
    const actual = new Map<string, DragKind>();
    const expected = new Map<string, DragKind>();
    for (const button of [0, 1, 2]) {
      for (const m of MODS) {
        for (const control of ['firstPerson', 'orbit'] as const) {
          const key = `${button}/${m}/${control}`;
          actual.set(key, dragKind(button, { shift: m.includes('S'), ctrl: m.includes('C'), alt: m.includes('A') }, control));
          let want: DragKind;
          if (button === 2) want = 'pan';
          else if (button === 1) want = 'pointOrbit';
          else if (m.includes('C')) want = 'pointOrbit';
          else if (m.includes('S')) want = 'pan';
          else want = control === 'firstPerson' ? 'look' : 'targetOrbit';
          expected.set(key, want);
        }
      }
    }
    expect(actual.size).toBe(48);
    expect(actual).toEqual(expected);
    expect(new Set(actual.values())).toEqual(new Set(['look', 'pan', 'targetOrbit', 'pointOrbit']));
    // 表の要点を直に: 左の Ctrl を含む 4 通りは押した点のオービット、Ctrl が無く Shift を含む 2 通りは平行移動。
    expect(MODS.filter((m) => dragKind(0, { shift: m.includes('S'), ctrl: m.includes('C'), alt: m.includes('A') }, 'firstPerson') === 'pointOrbit')).toEqual(['C', 'SC', 'CA', 'SCA']);
    expect(MODS.filter((m) => dragKind(0, { shift: m.includes('S'), ctrl: m.includes('C'), alt: m.includes('A') }, 'firstPerson') === 'pan')).toEqual(['S', 'SA']);
  });
});

describe('UT-781 ドラッグの始めの閾値(a: dragStartPx)', () => {
  it('UT-781 a', () => {
    expect([dragStartPx(2, 'look'), dragStartPx(1, 'look'), dragStartPx(0, 'look'), dragStartPx(0, 'polygon'), dragStartPx(2, 'polygon')]).toEqual([3, 3, 0, CLICK_PX, 3]);
    expect(CLICK_PX).toBe(5);
  });
});

describe('UT-792 移動のキーと矢印キーを受けるのは、点群表示・一人称・行なし・Alt と Ctrl なし・入力欄と選択欄とスライダにフォーカスなし・bundle ありのときだけ', () => {
  it('UT-792 1', () => {
    const base: KeyContext = { cloud: true, control: 'firstPerson', orbitRow: false, alt: false, ctrl: false, focus: 'none', bundle: true };
    const rows: Record<string, KeyContext> = {
      base,
      pano: { ...base, cloud: false },
      orbit: { ...base, control: 'orbit' },
      row: { ...base, orbitRow: true },
      alt: { ...base, alt: true },
      ctrl: { ...base, ctrl: true },
      shift: base,
      text: { ...base, focus: focusKind({ tagName: 'INPUT', type: 'text' }) },
      select: { ...base, focus: focusKind({ tagName: 'SELECT' }) },
      slider: { ...base, focus: focusKind({ tagName: 'INPUT', type: 'range' }) },
      button: { ...base, focus: focusKind({ tagName: 'BUTTON' }) },
      noBundle: { ...base, bundle: false },
    };
    const accepted = new Set(Object.entries(rows).filter(([, c]) => keyAccepted(c)).map(([k]) => k));
    expect(accepted).toEqual(new Set(['base', 'shift', 'button']));
  });

  it('focusKind の残りの種類', () => {
    expect([focusKind(null), focusKind({ tagName: 'TEXTAREA' }), focusKind({ tagName: 'DIV', isContentEditable: true }), focusKind({ tagName: 'BODY' }), focusKind({ tagName: 'input' })]).toEqual(['none', 'text', 'text', 'none', 'text']);
  });
});

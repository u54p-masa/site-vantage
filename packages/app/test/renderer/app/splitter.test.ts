// 列の幅(詳細設計 §1.4・機能設計 §2.7)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MIN_CENTER_PX, MIN_VIEW_PX, SPLITTER_PX, dragColumnWidth, dragMapHeight, fitColumns, fitMapHeight, trackSplitDrag } from '../../../src/renderer/app/splitter.ts';

describe('列の幅', () => {
  const open = (left: number, right: number) => ({ left: { open: true, width: left }, right: { open: true, width: right } });

  it('十分な幅ならそのまま、狭ければ左 → 右の順に下限まで詰める', () => {
    expect(fitColumns(2000, open(280, 360))).toEqual({ left: 280, right: 360 });
    expect(fitColumns(280 + 360 + 2 * SPLITTER_PX + MIN_CENTER_PX - 30, open(280, 360))).toEqual({ left: 250, right: 360 });
    expect(fitColumns(100, open(280, 360))).toEqual({ left: 220, right: 280 });
  });

  it('閉じた列は 0 で、範囲の外の幅を丸める', () => {
    expect(fitColumns(2000, { left: { open: false, width: 280 }, right: { open: true, width: 9999 } })).toEqual({ left: 0, right: 560 });
  });

  it('ドラッグは上限と下限と中央の 320 px に挟む', () => {
    expect(dragColumnWidth('left', 9999, 3000, 360)).toBe(480);
    expect(dragColumnWidth('left', 1, 3000, 360)).toBe(220);
    expect(dragColumnWidth('right', 500, 1000, 280)).toBe(1000 - 280 - 2 * SPLITTER_PX - MIN_CENTER_PX);
    expect(dragColumnWidth('right', 400, 1000, 0)).toBe(400);
  });
});

describe('UT-304 パネルの幅は左 220〜480・右 280〜560 px で、中央 320 px を割るときは表示の幅だけを詰める', () => {
  it('ドラッグの幅は下限か上限に丸まる', () => {
    expect([219, 220, 480, 481].map((w) => dragColumnWidth('left', w, 3000, 360))).toEqual([220, 220, 480, 480]);
    expect([279, 280, 560, 561].map((w) => dragColumnWidth('right', w, 3000, 280))).toEqual([280, 280, 560, 560]);
  });

  it('丸めた値を離した時点で保存する', () => {
    const target = Object.assign(new EventTarget(), { setPointerCapture: vi.fn() });
    const save = vi.fn();
    let width = 280;
    trackSplitDrag({ button: 0, pointerId: 1, target, preventDefault: () => undefined } as unknown as PointerEvent, (ev) => (width = dragColumnWidth('left', ev.clientX, 3000, 360)), () => save(width));
    target.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 9999 }));
    expect(save).not.toHaveBeenCalled();
    target.dispatchEvent(new Event('pointerup'));
    expect(save).toHaveBeenCalledExactlyOnceWith(480);
    // 部品の口が離した時点の幅を保存する(テンプレートは TestBed なしでは起こさないので原文で見る)。
    expect(readFileSync(join(process.cwd(), 'src/renderer/app/app-shell.ts'), 'utf8')).toContain('this.#settings.patch({ panels: { [side]: { width } } })');
  });

  it('幅 960 px で左 480・右 560 を保存していても中央が 320 px 以上で、保存した幅は変えない', () => {
    const saved = { left: { open: true, width: 480 }, right: { open: true, width: 560 } };
    const shown = fitColumns(960, saved);
    expect(960 - shown.left - shown.right - 2 * SPLITTER_PX).toBeGreaterThanOrEqual(MIN_CENTER_PX);
    expect(saved).toEqual({ left: { open: true, width: 480 }, right: { open: true, width: 560 } });
  });
});

describe('UT-2992 地図の区画の高さは 120 px 以上で 3D 表示に 160 px を残し、保存した高さは変えずに表示だけを縮める', () => {
  it('a・b・c', () => {
    expect(MIN_VIEW_PX).toBe(160);
    expect([320, 60, 2000].map((h) => fitMapHeight(800, h))).toEqual([320, 120, 635]);
    expect(fitMapHeight(300, 320)).toBe(135);
    expect(dragMapHeight(700, 800)).toBe(635);
  });
});

// renderer/app/color-swatch-picker.ts(詳細設計 §4.41。test-unit/app-blur-settings.yml の UT-912)。
// 枠は描かずに、印・開く向き・1 つだけ開く規則を口で、見本・その他の色・既定に戻すの配線を原文で、書いて閉じる動きを書き込み先(PanoBlurSettings)で見る。
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import {
  closeColorPicker,
  colorPickerOpen,
  markedSwatches,
  opensUp,
  openColorPicker,
  PICKER_HEIGHT,
} from '../../../src/renderer/app/color-swatch-picker.ts';
import { PanoBlurSettings } from '../../../src/renderer/app/pano-blur-settings.ts';
import { colorInputValue, fillPickerSwatches } from '../../../src/renderer/edit/blur-settings.ts';
import { t, v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

const swatches = fillPickerSwatches((k) => t(k));

describe('UT-912 色を選ぶ枠は今の色に印を付け、見本・その他の色(change)・既定に戻すで書いて閉じ、向きの入力と収まりで上下を決め、1 つだけ開く', () => {
  const src = source('color-swatch-picker.ts');

  it('UT-912 1. 印の位置・その他の色の初期値・平均の見本の字', () => {
    // c の省いた状態は解決した値(#808080)で印を付ける。
    expect([markedSwatches(swatches, '#1f2a44'), markedSwatches(swatches, 'average'), markedSwatches(swatches, '#808080')]).toEqual([[9], [1], [0]]);
    expect(['#1f2a44', 'average', '#808080'].map(colorInputValue)).toEqual(['#1f2a44', '#808080', '#808080']);
    expect(tagWith(src, '[attr.data-testid]="testId() + \'-swatch-\' + i"')).toContain('[class.current]="s.value === current()"');
    expect(src).toMatch(/@if \(s\.value === 'average'\) \{\s*<span>\{\{ averageMark\(\) \}\}<\/span>/);
    expect(swatches[1]!.value).toBe('average');
    expect(t('edit.fillAverageMark')).toBe('平均');
    for (const host of ['pano-blur-settings.ts', 'mask-attributes.ts', 'export-dialog.ts']) {
      expect(source(host)).toContain(`[averageMark]="i18n.t('edit.fillAverageMark')"`);
    }
  });

  it('UT-912 2. 見本・その他の色の change・既定に戻すで書いて閉じ、その他の色の input では書かない', () => {
    expect(tagWith(src, '[attr.data-testid]="testId() + \'-swatch-\' + i"')).toContain('(click)="picked.emit(s.value)"');
    const color = tagWith(src, 'type="color"');
    expect(color).toContain('(change)="picked.emit($any($event.target).value.toLowerCase())"');
    expect(color).not.toContain('(input)');
    expect(tagWith(src, '[attr.data-testid]="testId() + \'-other\'"')).toContain('(click)="other()"');
    expect(tagWith(src, '[attr.data-testid]="testId() + \'-reset\'"')).toContain('(click)="reset.emit()"');
    // 書き込み先(道具の行)が選んだ値を書いて閉じる。
    const w = world(v0());
    const c = w.create(() => new PanoBlurSettings()) as unknown as { pick(color: string | null): void; togglePicker(a: unknown): void };
    const open = (): void => c.togglePicker(null);
    open();
    c.pick(swatches[2]!.value);
    expect([w.value().export.panorama?.fillColor, colorPickerOpen(c)]).toEqual(['#000000', false]);
    open();
    c.pick('#ABC123'.toLowerCase());
    expect([w.value().export.panorama?.fillColor, colorPickerOpen(c), w.setValues.length]).toEqual(['#abc123', false, 2]);
    open();
    c.pick(null);
    expect([w.value().export.panorama?.fillColor, colorPickerOpen(c), w.setValues.length]).toEqual([undefined, false, 3]);
  });

  it('UT-912 3. 向き上で収まれば上、収まらなければ下、向き下は下。別の見本から開くと前の枠は閉じる', () => {
    expect([opensUp('up', PICKER_HEIGHT + 100), opensUp('up', 10), opensUp('down', PICKER_HEIGHT + 100)]).toEqual([true, false, false]);
    const a = {};
    const b = {};
    openColorPicker(a);
    openColorPicker(b);
    expect([colorPickerOpen(a), colorPickerOpen(b)]).toEqual([false, true]);
    closeColorPicker(a);
    expect(colorPickerOpen(b)).toBe(true);
    closeColorPicker(b);
    expect(colorPickerOpen(b)).toBe(false);
  });
});

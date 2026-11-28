// edit/blur-settings.ts の㊙の模様の見本(詳細設計 §4.16。test-unit/app-floors.yml の UT-1960)。
import { describe, expect, it } from 'vitest';
import { colorInputValue, FILL_SECRET_VALUE, fillColorText, fillPickerSwatches, panoFillPickerSwatches } from '../../../src/renderer/edit/blur-settings.ts';

describe('UT-1960 ㊙の模様はパノラマの見本にだけあり、点群の見本には無い', () => {
  const t = (key: string): string => key;
  it('UT-1960 見本と表示', () => {
    expect(fillPickerSwatches(t).map((s) => s.value)).not.toContain(FILL_SECRET_VALUE);
    expect(panoFillPickerSwatches(t).map((s) => s.value)).toEqual([...fillPickerSwatches(t).map((s) => s.value), 'secret']);
    expect(fillColorText('secret', t)).toBe('edit.fillSecret');
    expect(colorInputValue('secret')).toBe('#808080');
  });
});

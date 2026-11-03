// 上面図の色の選択(詳細設計 §2.34.5・§4.75.9。test-unit/nvd-top-view.yml の UT-2072)。
import { describe, expect, it } from 'vitest';
import { TOP_VIEW_COLOR_STORAGE_KEY, TopViewColorService } from '../../../src/renderer/services/top-view-color.service.ts';

function memory(initial: string | null = null) {
  let value = initial;
  const writes: (string | null)[] = [];
  return {
    writes,
    storage: {
      getItem: (key: string) => (key === TOP_VIEW_COLOR_STORAGE_KEY ? value : null),
      setItem: (_: string, text: string) => {
        value = text;
        writes.push(text);
      },
      removeItem: () => {
        value = null;
        writes.push(null);
      },
    },
  };
}

describe('UT-2072 TopViewColorService は既定が白黒で、選択を覚え、読めない・書けないときはメモリの値で続ける', () => {
  it('UT-2072 a. 既定は白黒で、切り替えると覚えて次の起動で読め、戻すとキーを消す', () => {
    const m = memory();
    const s = new TopViewColorService({ storage: m.storage });
    expect(s.mode()).toBe('gray');
    expect(m.writes).toEqual([]);
    s.toggle();
    expect(s.mode()).toBe('color');
    expect(new TopViewColorService({ storage: m.storage }).mode()).toBe('color');
    s.toggle();
    expect(s.mode()).toBe('gray');
    expect(m.writes).toEqual(['color', null]);
    expect(new TopViewColorService({ storage: m.storage }).mode()).toBe('gray');
  });
  it('UT-2072 b. 知らない値は白黒', () => {
    expect(new TopViewColorService({ storage: memory('red').storage }).mode()).toBe('gray');
  });
  it('UT-2072 c. 読めない・書けない', () => {
    const thrower = () => {
      throw new Error('使えない');
    };
    expect(new TopViewColorService({ storage: { getItem: thrower, setItem: thrower, removeItem: thrower } }).mode()).toBe('gray');
    const s = new TopViewColorService({ storage: { getItem: () => null, setItem: thrower, removeItem: thrower } });
    s.toggle();
    expect(s.mode()).toBe('color');
    s.toggle();
    expect(s.mode()).toBe('gray');
  });
});

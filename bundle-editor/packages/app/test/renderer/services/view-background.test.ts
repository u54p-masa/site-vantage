// 背景色の値と覚え方(詳細設計 §2.29・§4.69。test-unit/app-view-background.yml の UT-1760〜UT-1763)。
import '@angular/compiler';
import { describe, expect, it } from 'vitest';
import { ViewBackgroundService } from '../../../src/renderer/services/view-background.service.ts';
import { BACKGROUND_DEFAULTS, BACKGROUND_STORAGE_KEY, backgroundSwatches, CLOUD_BACKGROUND_DEFAULT, colorNumber, MAP_BACKGROUND_DEFAULT, parseStoredBackgrounds, PANO_CLEAR_COLOR, storedBackgroundsText } from '../../../src/renderer/services/view-background.ts';

function memory(initial: string | null = null) {
  const calls: string[] = [];
  let text = initial;
  const storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = {
    getItem: (k) => {
      calls.push(`get:${k}`);
      return text;
    },
    setItem: (k, v) => {
      calls.push(`set:${k}:${v}`);
      text = v;
    },
    removeItem: (k) => {
      calls.push(`remove:${k}`);
      text = null;
    },
  };
  return { storage, calls, text: () => text };
}

describe('UT-1760 既定の色・見本・換算は決めた値で、既定は置き換える前の描画の色と同じ', () => {
  it('UT-1760 1. 既定とパノラマのクリアの色', () => {
    expect([CLOUD_BACKGROUND_DEFAULT, MAP_BACKGROUND_DEFAULT, PANO_CLEAR_COLOR, BACKGROUND_STORAGE_KEY]).toEqual(['#202124', '#16171a', 0x202124, 'bundle-editor:view-background']);
    expect(BACKGROUND_DEFAULTS).toEqual({ cloud: '#202124', map: '#16171a' });
  });

  it('UT-1760 2. 見本は既定・黒・濃い灰・灰・白の 5 色', () => {
    expect(backgroundSwatches('#202124', (k) => k)).toEqual([
      { value: '#202124', label: 'background.default' },
      { value: '#000000', label: 'background.black' },
      { value: '#404040', label: 'background.darkGray' },
      { value: '#808080', label: 'background.gray' },
      { value: '#ffffff', label: 'background.white' },
    ]);
    expect(backgroundSwatches('#16171a', (k) => k)[0]!.value).toBe('#16171a');
  });

  it('UT-1760 3. 色の数値', () => {
    expect(['#000000', '#202124', '#ffffff', '#16171a'].map(colorNumber)).toEqual([0, 0x202124, 0xffffff, 0x16171a]);
  });
});

describe('UT-1761 覚えた文字列は壊れていれば既定へ戻り、形に合わない項はその項だけ既定へ戻る', () => {
  const defaults = { cloud: '#202124', map: '#16171a' };
  it.each([
    ['無い', null],
    ['JSON でない', '{broken'],
    ['空', ''],
    ['null', 'null'],
    ['数', '3'],
    ['文字列', '"#ffffff"'],
    ['版が無い', '{"cloud":"#ffffff"}'],
    ['版が違う', '{"version":2,"cloud":"#ffffff","map":"#000000"}'],
    ['配列', '[1]'],
  ])('UT-1761 1. %s', (_name, text) => {
    expect(parseStoredBackgrounds(text)).toEqual(defaults);
  });

  it.each([
    ['両方', '{"version":1,"cloud":"#FFFFFF","map":"#000000"}', { cloud: '#ffffff', map: '#000000' }],
    ['点群だけ', '{"version":1,"cloud":"#404040"}', { cloud: '#404040', map: '#16171a' }],
    ['地図だけ', '{"version":1,"map":"#808080"}', { cloud: '#202124', map: '#808080' }],
    ['点群が色でない', '{"version":1,"cloud":"red","map":"#808080"}', { cloud: '#202124', map: '#808080' }],
    ['地図が短い', '{"version":1,"cloud":"#404040","map":"#fff"}', { cloud: '#404040', map: '#16171a' }],
    ['地図が数', '{"version":1,"cloud":"#404040","map":255}', { cloud: '#404040', map: '#16171a' }],
  ])('UT-1761 2. %s', (_name, text, expected) => {
    expect(parseStoredBackgrounds(text)).toEqual(expected);
  });

  it('UT-1761 3. 書く形は既定と同じ項を省き、両方既定なら null で、読み直すと同じ値', () => {
    expect(storedBackgroundsText(defaults)).toBeNull();
    expect(storedBackgroundsText({ cloud: '#ffffff', map: '#16171a' })).toBe('{"version":1,"cloud":"#ffffff"}');
    expect(storedBackgroundsText({ cloud: '#202124', map: '#000000' })).toBe('{"version":1,"map":"#000000"}');
    const both = { cloud: '#ffffff', map: '#000000' };
    expect(storedBackgroundsText(both)).toBe('{"version":1,"cloud":"#ffffff","map":"#000000"}');
    expect(parseStoredBackgrounds(storedBackgroundsText(both))).toEqual(both);
  });
});

describe('UT-1762 ViewBackgroundService は点群と地図を別々に持ち、選ぶたびに覚え、既定へ戻すとキーを消す', () => {
  it('UT-1762 1. 何も覚えていなければ既定で、読むのは起動の 1 回だけ', () => {
    const m = memory();
    const s = new ViewBackgroundService({ storage: m.storage });
    expect([s.cloud(), s.map()]).toEqual(['#202124', '#16171a']);
    expect(m.calls).toEqual(['get:bundle-editor:view-background']);
  });

  it('UT-1762 2. 選ぶ・同じ値・正規化できない値・既定へ戻す', () => {
    const m = memory();
    const s = new ViewBackgroundService({ storage: m.storage });
    m.calls.length = 0;
    s.setCloud('#FFFFFF');
    expect([s.cloud(), s.map()]).toEqual(['#ffffff', '#16171a']);
    s.setCloud('#ffffff');
    s.setCloud('white');
    s.setMap('#000000');
    expect([s.cloud(), s.map()]).toEqual(['#ffffff', '#000000']);
    s.setCloud(null);
    s.setMap(null);
    expect([s.cloud(), s.map()]).toEqual(['#202124', '#16171a']);
    expect(m.calls).toEqual([
      'set:bundle-editor:view-background:{"version":1,"cloud":"#ffffff"}',
      'set:bundle-editor:view-background:{"version":1,"cloud":"#ffffff","map":"#000000"}',
      'set:bundle-editor:view-background:{"version":1,"map":"#000000"}',
      'remove:bundle-editor:view-background',
    ]);
    expect(m.text()).toBeNull();
  });

  it('UT-1762 3. 次の起動は覚えた色から始まる', () => {
    const m = memory();
    new ViewBackgroundService({ storage: m.storage }).setMap('#808080');
    const next = new ViewBackgroundService({ storage: m.storage });
    expect([next.cloud(), next.map()]).toEqual(['#202124', '#808080']);
  });
});

describe('UT-1763 ViewBackgroundService は壊れた値・読めない置き場では既定で始まり、書けなくても選んだ色で続ける', () => {
  const thrower = (): never => {
    throw new Error('denied');
  };

  it('UT-1763 1. 壊れた値', () => {
    const s = new ViewBackgroundService({ storage: memory('{broken').storage });
    expect([s.cloud(), s.map()]).toEqual(['#202124', '#16171a']);
  });

  it('UT-1763 2. getItem が投げる', () => {
    const s = new ViewBackgroundService({ storage: { getItem: thrower, setItem: thrower, removeItem: thrower } });
    expect([s.cloud(), s.map()]).toEqual(['#202124', '#16171a']);
  });

  it('UT-1763 3. setItem・removeItem が投げても値は変わり、例外を外へ出さない', () => {
    const s = new ViewBackgroundService({ storage: { getItem: () => null, setItem: thrower, removeItem: thrower } });
    s.setCloud('#ffffff');
    expect(s.cloud()).toBe('#ffffff');
    s.setCloud(null);
    expect(s.cloud()).toBe('#202124');
  });
});

// renderer/app/pano-blur-settings.ts と edit-toolbar.ts の置き方(詳細設計 §4.41・§2.19。test-unit/app-blur-settings.yml の UT-910・UT-911)。
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLUR_SLIDER_MIN_VIEW_WIDTH } from '../../../src/renderer/edit/blur-settings.ts';
import { PanoBlurSettings } from '../../../src/renderer/app/pano-blur-settings.ts';
import { v0 } from '../edit/fixtures.ts';
import { inputOf, source, tagWith, world } from './component-world.ts';

/** 部品の保護された口(試験から呼ぶ)。 */
interface Exposed {
  write(patch: object): void;
  commitStrength(input: HTMLInputElement): void;
  settings(): { method: string; strengthDeg: number | null; fillColor: string };
  strength(): number;
  draft: { (): string | null; set(v: string | null): void };
  fillText(): string;
  ro(): boolean;
  wide(): boolean;
  observeView(view: HTMLElement): void;
}

const make = (value = v0()) => {
  const w = world(value);
  const c = w.create(() => new PanoBlurSettings()) as unknown as Exposed;
  return { w, c };
};

afterEach(() => vi.unstubAllGlobals());

describe('UT-910 道具の行の方式は押した時点で書き、スライダーは input で表示だけを追って change で書き、数値は Enter・blur で書いて不正なら戻し、fill は強さの代わりに色を出す', () => {
  const src = source('pano-blur-settings.ts');

  it('UT-910 1. 方式のボタンは押した時点で 1 回書き、aria-pressed は選んでいる 1 つだけ真', () => {
    const { w, c } = make();
    c.write({ method: 'mosaic' });
    expect(w.setValues).toHaveLength(1);
    expect(tagWith(src, "[attr.data-testid]=\"'blur-method-' + m\"")).toContain('[attr.aria-pressed]="settings().method === m"');
    expect(tagWith(src, "[attr.data-testid]=\"'blur-method-' + m\"")).toContain('(click)="write({ method: m })"');
    expect(['gaussian', 'mosaic', 'fill'].map((m) => String(c.settings().method === m))).toEqual(['false', 'true', 'false']);
  });

  it('UT-910 2. スライダーの input は表示だけ、change で 1 回書く', () => {
    const { w, c } = make();
    const range = tagWith(src, 'data-testid="blur-strength-range"');
    expect(range).toContain('(input)="draft.set($any($event.target).value)"');
    expect(range).toContain('(change)="commitStrength($any($event.target))"');
    expect(tagWith(src, 'data-testid="blur-strength-input"')).toContain('[value]="draft() ?? strength()"');
    c.draft.set('2.3');
    expect([w.setValues.length, c.draft() ?? c.strength()]).toEqual([0, '2.3']);
    c.commitStrength(inputOf('2.3'));
    expect(w.setValues).toHaveLength(1);
    expect(w.value().export.panorama?.strengthDeg).toBe(2.3);
    expect(c.draft()).toBeNull();
  });

  it('UT-910 3. 数値は Enter・blur で確定し、0.1 に丸め、範囲の外は書かずに表示を戻す', () => {
    const { w, c } = make();
    const number = tagWith(src, 'data-testid="blur-strength-input"');
    expect(number).toContain('(keydown.enter)="$any($event.target).blur()"');
    expect(number).toContain('(blur)="commitStrength($any($event.target))"');
    c.commitStrength(inputOf('1.26'));
    expect(w.value().export.panorama?.strengthDeg).toBe(1.3);
    const bad = inputOf('9');
    c.commitStrength(bad);
    expect([w.setValues.length, bad.value]).toEqual([1, '1.3']);
  });

  it('UT-910 4・5. fill は強さの欄を出さずに色の値を出し、どの書き込みも履歴に入れない', () => {
    // fill の枝(@if (settings().method === 'fill'))の中に強さの欄が無い。
    const fillBranch = src.slice(src.indexOf("@if (settings().method === 'fill') {"), src.indexOf('} @else {'));
    expect(fillBranch).toContain('data-testid="blur-fill-color"');
    expect(fillBranch).not.toContain('blur-strength-range');
    expect(fillBranch).not.toContain('blur-strength-input');
    const texts = [undefined, '#1f2a44', 'average'].map((fillColor) => {
      const value = v0();
      const { c } = make({ ...value, export: { ...value.export, panorama: fillColor === undefined ? { method: 'fill' } : { method: 'fill', fillColor } } });
      return c.fillText();
    });
    expect(texts).toEqual(['#808080', '#1f2a44', '平均色']);
    const { w, c } = make();
    c.write({ method: 'mosaic' });
    c.commitStrength(inputOf('2'));
    expect([w.setValues.length, w.edit.canUndo()]).toEqual([2, false]);
  });
});

describe('UT-911 道具の行の設定はパノラマ表示だけに置き、プレビューの ON・OFF によらず出し、書き出し中は押せず、ビューの幅がしきい値を下回ればスライダーだけを隠す', () => {
  it('UT-911 1. パノラマ表示の枝にだけ置き、プレビューの条件の外', () => {
    const toolbar = source('edit-toolbar.ts');
    const cloud = toolbar.slice(toolbar.indexOf("@if (nav.mode() === 'cloud') {"), toolbar.indexOf('} @else {', toolbar.indexOf("@if (nav.mode() === 'cloud') {")));
    const pano = toolbar.slice(toolbar.indexOf('} @else {', toolbar.indexOf("@if (nav.mode() === 'cloud') {")), toolbar.indexOf('styles:'));
    expect(cloud).not.toContain('<be-pano-blur-settings');
    expect(pano.match(/<be-pano-blur-settings \/>/g)).toHaveLength(1);
    expect(pano).not.toMatch(/@if \(edit\.preview\(\)/);
  });

  it('UT-911 2. 書き出し中は方式・強さ・色の要素がどれも disabled', () => {
    const { w, c } = make();
    w.edit.readOnly.set(true);
    expect(c.ro()).toBe(true);
    const src = source('pano-blur-settings.ts');
    for (const attr of ["[attr.data-testid]=\"'blur-method-' + m\"", 'data-testid="blur-strength-range"', 'data-testid="blur-strength-input"', 'data-testid="blur-fill-color"']) {
      expect(tagWith(src, attr)).toContain('[disabled]="ro()"');
    }
    c.write({ method: 'mosaic' });
    expect(w.setValues).toHaveLength(0);
  });

  it('UT-911 3. しきい値 − 1 でスライダーを隠し、ちょうど・+ 1 では出す', () => {
    let callback: (() => void) | null = null;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          callback = cb;
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    const { c } = make();
    const view = { clientWidth: 0 } as HTMLElement;
    c.observeView(view);
    const at = (width: number): boolean => {
      (view as { clientWidth: number }).clientWidth = width;
      (callback as unknown as () => void)();
      return c.wide();
    };
    expect([at(BLUR_SLIDER_MIN_VIEW_WIDTH - 1), at(BLUR_SLIDER_MIN_VIEW_WIDTH), at(BLUR_SLIDER_MIN_VIEW_WIDTH + 1)]).toEqual([false, true, true]);
    // 数値の入力は幅の条件の外(@if (wide()) の中はスライダーだけ)。
    const src = source('pano-blur-settings.ts');
    const wideBlock = src.slice(src.indexOf('@if (wide()) {'), src.indexOf('}', src.indexOf('@if (wide()) {')));
    expect(wideBlock).toContain('blur-strength-range');
    expect(wideBlock).not.toContain('blur-strength-input');
  });
});

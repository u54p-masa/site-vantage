// renderer/app/pano-blur-settings.ts と edit-toolbar.ts の置き方(詳細設計 §4.41・§2.19。test-unit/app-blur-settings.yml の UT-910・UT-911、mask2d-process.yml の UT-1662)。
import '@angular/compiler';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLUR_SLIDER_MIN_VIEW_WIDTH } from '../../../src/renderer/edit/blur-settings.ts';
import { PanoBlurSettings } from '../../../src/renderer/app/pano-blur-settings.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

/** 部品の保護された口(試験から呼ぶ)。 */
interface Exposed {
  write(patch: object): void;
  settings(): { method: string; strengthDeg: number | null; fillColor: string };
  strength(): number;
  parse(text: string): number | null;
  fillText(): string;
  ro(): boolean;
  wide(): boolean;
  observeView(view: HTMLElement): void;
}

/** select は選ぶマスク(省けば 2D マスク M)。null なら選ばない。 */
const make = (value = v0(), select: string | null = 'M') => {
  const w = world(value);
  const c = w.create(() => new PanoBlurSettings()) as unknown as Exposed;
  if (select !== null) w.edit.select(select);
  return { w, c };
};

const src0 = (): string => source('pano-blur-settings.ts');

afterEach(() => vi.unstubAllGlobals());

describe('UT-910 道具の行の方式は押した時点で書き、強さは be-strength-input の確定で書き、fill は強さの代わりに色を出す', () => {
  const src = source('pano-blur-settings.ts');

  it('UT-910 1. 方式のボタンは押した時点で 1 回書き、aria-pressed は選んでいる 1 つだけ真', () => {
    const { w, c } = make();
    c.write({ method: 'mosaic' });
    expect(w.setValues).toHaveLength(1);
    expect(tagWith(src, "[attr.data-testid]=\"'blur-method-' + m\"")).toContain('[attr.aria-pressed]="settings().method === m"');
    expect(tagWith(src, "[attr.data-testid]=\"'blur-method-' + m\"")).toContain('(click)="write({ method: m })"');
    expect(['gaussian', 'mosaic', 'fill'].map((m) => String(c.settings().method === m))).toEqual(['false', 'true', 'false']);
  });

  it('UT-910 2. 強さは be-strength-input(スライダーと度の数値)で受け、確定した値を 1 回書く', () => {
    const { w, c } = make();
    const strength = tagWith(src, 'testId="blur-strength"');
    expect(strength).toContain('(committed)="write({ strengthDeg: $event })"');
    expect(strength).toContain('[parse]="parse"');
    expect(strength).toContain('[value]="strength()"');
    expect(strength).toContain('unit="°"');
    c.write({ strengthDeg: 2.3 });
    expect(w.setValues).toHaveLength(1);
    expect(w.value().masks2d[0]?.panorama.strengthDeg).toBe(2.3);
    expect(c.strength()).toBe(2.3);
  });

  it('UT-910 3. 入力の読み方は 0.1 に丸め、範囲の外と数でない値は拒む(parseStrengthDeg)', () => {
    const { c } = make();
    expect(['1.26', '9', 'x', '0.1', '5'].map((text) => c.parse(text))).toEqual([1.3, null, null, 0.1, 5]);
  });

  it('UT-910 4・5. fill は強さの欄を出さずに色の値を出し、どの書き込みも履歴に入る', () => {
    // fill の枝(@if (settings().method === 'fill'))の中に強さの欄が無い。
    const fillBranch = src.slice(src.indexOf("@if (settings().method === 'fill') {"), src.indexOf("} @else if (settings().method !== 'none') {"));
    expect(fillBranch).toContain('data-testid="blur-fill-color"');
    expect(fillBranch).not.toContain('blur-strength');
    const texts = [undefined, '#1f2a44', 'average'].map((fillColor) => {
      const value = v0();
      const panorama = fillColor === undefined ? { method: 'fill' as const } : { method: 'fill' as const, fillColor };
      const { c } = make({ ...value, masks2d: [{ ...value.masks2d[0]!, panorama }] });
      return c.fillText();
    });
    expect(texts).toEqual(['#808080', '#1f2a44', '平均色']);
    const { w, c } = make();
    c.write({ method: 'mosaic' });
    c.write({ strengthDeg: 2 });
    expect([w.setValues.length, w.edit.canUndo()]).toEqual([2, true]);
  });
});

describe('UT-1662 道具の行は選択中の 3D ボリューム・2D マスクの処理を変え、何も選んでいなければ固定の既定を押せない形で見せる', () => {
  it('UT-1662 1. 2D マスクを選ぶとその値を出し、書くとそのマスクだけが変わり export は同じ参照で、取り消すと戻る', () => {
    const { w, c } = make();
    const exportBefore = w.value().export;
    expect(c.settings()).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    c.write({ method: 'fill' });
    c.write({ fillColor: '#ABCDEF' });
    expect(w.value().masks2d[0]?.panorama).toEqual({ method: 'fill', strengthDeg: 1, fillColor: '#abcdef' });
    expect(w.value().volumes).toEqual(v0().volumes);
    expect(w.value().export).toBe(exportBefore);
    expect(w.edit.undo()).toBe(true);
    expect(w.edit.undo()).toBe(true);
    expect(w.value().masks2d[0]?.panorama).toEqual(v0().masks2d[0]?.panorama);
  });

  it('UT-1662 2. 3D ボリュームを選ぶとそのボリュームの値を出して書き、ほかは変えない', () => {
    const { w, c } = make(v0(), 'A');
    c.write({ method: 'mosaic' });
    c.write({ strengthDeg: 2.5 });
    expect(w.value().volumes[0]?.panorama).toMatchObject({ method: 'mosaic', strengthDeg: 2.5 });
    expect(c.strength()).toBe(2.5);
    expect(w.value().volumes[1]).toEqual(v0().volumes[1]);
    expect(w.value().masks2d).toEqual(v0().masks2d);
  });

  it('UT-1662 3. 何も選んでいなければ押せず、値は固定の既定で、export に値があっても見ず、書いても何も変わらない', () => {
    const value = v0();
    const { w, c } = make({ ...value, export: { ...value.export, panorama: { method: 'fill', fillColor: '#000000' } } }, null);
    expect(c.ro()).toBe(true);
    expect(c.settings()).toEqual({ method: 'gaussian', strengthDeg: 1, fillColor: '#808080' });
    c.write({ method: 'mosaic' });
    expect(w.setValues).toHaveLength(0);
  });

  it('UT-1662 4. 無しのボリュームは押されたボタンが無く、強さも色も出さない。選択を外すと書かなくなる', () => {
    const value = v0();
    const { w, c } = make({ ...value, volumes: [{ ...value.volumes[0]!, panorama: { method: 'none' } }, value.volumes[1]!] }, 'A');
    expect(c.settings().method).toBe('none');
    expect(src0()).toContain("} @else if (settings().method !== 'none') {");
    expect(c.ro()).toBe(false);
    w.edit.select(null);
    expect(c.ro()).toBe(true);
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
    for (const attr of ["[attr.data-testid]=\"'blur-method-' + m\"", 'testId="blur-strength"', 'data-testid="blur-fill-color"']) {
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
    // 幅はスライダーだけを隠す(be-strength-input の slider。数値の入力は残る。UT-1110)。
    expect(tagWith(source('pano-blur-settings.ts'), 'testId="blur-strength"')).toContain('[slider]="wide()"');
  });
});

// renderer/app/strength-input.ts の共通の強さの入力(詳細設計 §4.49.2。test-unit/per-volume-settings.yml の UT-1110)。
// テンプレートは描かず、クラスの口と原文の配線を照らす(component-world.ts と同じやり方)。
import '@angular/compiler';
import { ɵSIGNAL as SIGNAL, type InputSignal } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { StrengthInput } from '../../../src/renderer/app/strength-input.ts';
import { parseStrengthCm, parseStrengthDeg } from '../../../src/renderer/edit/blur-settings.ts';
import { v0 } from '../edit/fixtures.ts';
import { inputOf, source, tagWith, world } from './component-world.ts';

function setInput<T>(input: InputSignal<T>, value: T): void {
  const node = (input as unknown as Record<symbol, { applyValueToInputSignal(node: unknown, value: T): void }>)[SIGNAL]!;
  node.applyValueToInputSignal(node, value);
}

const make = (value: number, parse: (text: string) => number | null) => {
  const c = world(v0()).create(() => new StrengthInput());
  setInput(c.value, value);
  setInput(c.parse, parse);
  const emitted: number[] = [];
  c.committed.subscribe((n) => emitted.push(n));
  return { c, emitted };
};

describe('UT-1110 be-strength-input はスライダーを離した時点・数値の Enter と blur で確定し、parse が拒む値は渡さずに表示を元の値へ戻す', () => {
  const src = source('strength-input.ts');

  it('UT-1110 1. 配線: スライダーの input は表示だけ(draft)、change で確定。数値は Enter で blur、blur で確定。どちらも draft ?? value を出す', () => {
    const range = tagWith(src, "[attr.data-testid]=\"testId() + '-range'\"");
    expect(range).toContain('(input)="draft.set($any($event.target).value)"');
    expect(range).toContain('(change)="commit($any($event.target))"');
    expect(range).toContain('[value]="draft() ?? value()"');
    expect(range).toContain('[disabled]="disabled()"');
    const number = tagWith(src, "[attr.data-testid]=\"testId() + '-input'\"");
    expect(number).toContain('(keydown.enter)="$any($event.target).blur()"');
    expect(number).toContain('(blur)="commit($any($event.target))"');
    expect(number).toContain('[value]="draft() ?? value()"');
    expect(number).toContain('[disabled]="disabled()"');
    // スライダーだけを @if (slider()) の中に置く(数値の入力は残る)。
    const sliderBlock = src.slice(src.indexOf('@if (slider()) {'), src.indexOf('}', src.indexOf('@if (slider()) {')));
    expect(sliderBlock).toContain("testId() + '-range'");
    expect(sliderBlock).not.toContain("testId() + '-input'");
  });

  it('UT-1110 2. 度: 1.26 は 1.3 を渡し、9・x・0.05 は渡さずに表示を 1.0 へ戻し、確定で draft を消す', () => {
    const { c, emitted } = make(1.0, parseStrengthDeg);
    c.draft.set('2.4');
    expect(emitted).toEqual([]);
    const a = inputOf('1.26');
    c.commit(a);
    expect([c.draft(), a.value]).toEqual([null, '1.3']);
    const rejected = ['9', 'x', '0.05'].map((text) => {
      const input = inputOf(text);
      c.commit(input);
      return input.value;
    });
    expect(rejected).toEqual(['1', '1', '1']);
    expect(emitted).toEqual([1.3]);
  });

  it('UT-1110 3. cm: 12 は 12、12.6 は 13 を渡し、31・0 は渡さずに表示を 5 へ戻す', () => {
    const { c, emitted } = make(5, parseStrengthCm);
    const shown = ['12', '12.6', '31', '0'].map((text) => {
      const input = inputOf(text);
      c.commit(input);
      return input.value;
    });
    expect(shown).toEqual(['12', '13', '5', '5']);
    expect(emitted).toEqual([12, 13]);
  });
});

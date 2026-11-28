// renderer/app/dataset-color-picker.ts(詳細設計 §4.37・§4.41。test-unit/app-dataset-style.yml の UT-845・UT-846)。
// DatasetColorPicker は ColorSwatchPicker の包みなので、枠(ColorSwatchPicker)と包みを root の範囲の環境の Injector で作り、
// 枠の出口を包みへテンプレートと同じ形でつなぐ(テンプレートは描かない。つなぎ方は原文で照らす)。
// DatasetStyleService は呼び出しを記録する偽物、事象は stopPropagation・preventDefault を記録する偽物で、受け手を直接呼ぶ。
import '@angular/compiler';
import { ElementRef, signal, ɵSIGNAL as SIGNAL, type InputSignal } from '@angular/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorSwatchPicker, markedSwatches } from '../../../src/renderer/app/color-swatch-picker.ts';
import { DATASET_SWATCHES, DatasetColorPicker } from '../../../src/renderer/app/dataset-color-picker.ts';
import { DatasetStyleService } from '../../../src/renderer/services/dataset-style.service.ts';
import { v0 } from '../edit/fixtures.ts';
import { source, tagWith, world } from './component-world.ts';

const K = ['#56b4e9', '#d55e00', '#009e73', '#ffaabb', '#0072b2', '#f0e442', '#cc79a7', '#e69f00', '#44bb99', '#dddddd'];

/** signal の入力に値を入れる(テンプレートが入れるのと同じ口)。 */
function setInput<T>(input: InputSignal<T>, value: T): void {
  const node = (input as unknown as Record<symbol, { applyValueToInputSignal(node: unknown, value: T): void }>)[SIGNAL]!;
  node.applyValueToInputSignal(node, value);
}

/** 要素の偽物(contains だけ。中の要素の集合で答える)。 */
const element = (inside: object[] = []) => {
  const el = { contains: (n: unknown) => n === el || inside.includes(n as object) };
  return el as unknown as HTMLElement & { contains(n: unknown): boolean };
};

/** 事象の偽物(stopPropagation・preventDefault を記録する)。 */
const event = <T extends object>(props: T) => {
  const calls: string[] = [];
  return { e: { ...props, stopPropagation: () => void calls.push('stopPropagation'), preventDefault: () => void calls.push('preventDefault') }, calls };
};

function setup(current: string) {
  const listeners: { type: string; fn: (e: PointerEvent) => void; capture: unknown }[] = [];
  vi.stubGlobal('document', {
    addEventListener: (type: string, fn: (e: PointerEvent) => void, capture: unknown) => void listeners.push({ type, fn, capture }),
    removeEventListener: () => undefined,
  });
  const calls: (readonly [string, ...unknown[]])[] = [];
  const style: Pick<DatasetStyleService, 'colors' | 'setColor' | 'resetColor'> = {
    colors: signal(new Map([[0, K[0]!], [1, current], [2, K[2]!]])),
    setColor: (position, color) => void calls.push(['setColor', position, color]),
    resetColor: (position) => void calls.push(['resetColor', position]),
  };
  const w = world(v0());
  const inner = { swatch: {} };
  const host = element([inner.swatch]);
  const anchor = element();
  const providers = [
    { provide: DatasetStyleService, useValue: style },
    { provide: ElementRef, useValue: new ElementRef(host) },
  ];
  const wrapper = w.create(() => new DatasetColorPicker(), providers);
  setInput(wrapper.position, 1);
  setInput(wrapper.anchor, anchor);
  const box = w.create(() => new ColorSwatchPicker(), providers);
  setInput(box.anchor, anchor);
  // テンプレートと同じつなぎ方: 枠の picked → pick、reset → reset、closed → 包みの closed。
  const exposed = wrapper as unknown as { pick(color: string): void; reset(): void; current(): string };
  box.picked.subscribe((v) => exposed.pick(v));
  box.reset.subscribe(() => exposed.reset());
  box.closed.subscribe(() => wrapper.closed.emit());
  let closed = 0;
  wrapper.closed.subscribe(() => void closed++);
  const pointerdown = listeners.find((l) => l.type === 'pointerdown')!;
  return { wrapper: exposed, box: box as unknown as { keydown(e: KeyboardEvent): void }, calls, inner, pointerdown, closed: () => closed };
}

afterEach(() => vi.unstubAllGlobals());

describe('UT-845 色を選ぶ枠は Esc を枠で受けて伝播を止めて何も変えずに閉じ、枠の外の押下は止めずに通して閉じる', () => {
  const src = source('dataset-color-picker.ts');

  it('UT-845 包みは枠の出口を受けて閉じる(原文)', () => {
    const tag = tagWith(src, '<be-color-swatch-picker');
    expect(tag).toContain('(picked)="pick($event)"');
    expect(tag).toContain('(reset)="reset()"');
    expect(tag).toContain('(closed)="closed.emit()"');
    expect(tag).toContain('testId="dataset-color"');
    expect(tag).toContain('direction="down"');
  });

  it('UT-845 1〜4. a Esc・b 他のキー・c 枠の外の押下・d 枠の中の押下', () => {
    const s = setup(K[3]!);
    expect(s.pointerdown.capture).toBe(true);
    const a = event({ key: 'Escape' });
    s.box.keydown(a.e as unknown as KeyboardEvent);
    expect([a.calls.filter((c) => c === 'stopPropagation').length, s.closed(), s.calls]).toEqual([1, 1, []]);

    const t = setup(K[3]!);
    const b = event({ key: 'a' });
    t.box.keydown(b.e as unknown as KeyboardEvent);
    expect([b.calls, t.closed()]).toEqual([[], 0]);
    const c = event({ target: {} });
    t.pointerdown.fn(c.e as unknown as PointerEvent);
    expect([c.calls, t.closed(), t.calls]).toEqual([[], 1, []]);

    const u = setup(K[3]!);
    const d = event({ target: u.inner.swatch });
    u.pointerdown.fn(d.e as unknown as PointerEvent);
    expect(u.closed()).toBe(0);
  });
});

describe('UT-846 色を選ぶ枠は見本で setColor、その他の色は change でだけ setColor、既定に戻すで resetColor して閉じ、今の色の見本に印を付ける', () => {
  it('UT-846 1. 印と隠した input の値', () => {
    const a = setup(K[3]!);
    expect([markedSwatches(DATASET_SWATCHES, a.wrapper.current()), a.wrapper.current()]).toEqual([[3], K[3]]);
    const b = setup('#123456');
    expect([markedSwatches(DATASET_SWATCHES, b.wrapper.current()), b.wrapper.current()]).toEqual([[], '#123456']);
    expect(tagWith(source('dataset-color-picker.ts'), '<be-color-swatch-picker')).toContain('[otherValue]="current()"');
    expect(DATASET_SWATCHES.map((x) => x.value)).toEqual(K);
  });

  it('UT-846 2〜4. c 見本・d その他の色・e 既定に戻す', () => {
    const c = setup(K[3]!);
    c.wrapper.pick(DATASET_SWATCHES[6]!.value);
    expect([c.calls, c.closed()]).toEqual([[['setColor', 1, K[6]]], 1]);
    // d: その他の色は input type=color の change でだけ選ぶ(input の事象は受けない)。
    const color = tagWith(source('color-swatch-picker.ts'), 'type="color"');
    expect(color).toContain('(change)="picked.emit($any($event.target).value.toLowerCase())"');
    expect(color).not.toContain('(input)');
    const d = setup(K[3]!);
    expect([d.calls, d.closed()]).toEqual([[], 0]);
    d.wrapper.pick('#abc123');
    expect([d.calls, d.closed()]).toEqual([[['setColor', 1, '#abc123']], 1]);
    const e = setup(K[3]!);
    e.wrapper.reset();
    expect([e.calls, e.closed()]).toEqual([[['resetColor', 1]], 1]);
  });
});

// 文字が 1 行に収まらないときだけ、収まるまで文字の大きさを下げるディレクティブ(詳細設計 §14.14.7)。mmview2 `floating-panel/fit-text.ts` の写し。
// 上限は fitTextMax、下限は fitTextMin(px)。要素の幅が変わったとき(窓の伸縮)と描画のたび(文言の切替)に測り直す。
import { Directive, ElementRef, afterEveryRender, inject, input } from '@angular/core';

@Directive({ selector: '[svFitText]' })
export class FitTextDirective {
  readonly fitTextMax = input(10);
  readonly fitTextMin = input(7);

  readonly #el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  #lastText = '';
  #lastWidth = -1;

  constructor() {
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => this.#fit(true));
    observer?.observe(this.#el);
    afterEveryRender(() => this.#fit(false));
  }

  #fit(force: boolean): void {
    const text = this.#el.textContent ?? '';
    const width = this.#el.clientWidth;
    if (!force && text === this.#lastText && width === this.#lastWidth) return;
    this.#lastText = text;
    this.#lastWidth = width;
    let size = this.fitTextMax();
    this.#el.style.fontSize = `${size}px`;
    while (size > this.fitTextMin() && this.#el.scrollWidth > this.#el.clientWidth) {
      size -= 0.5;
      this.#el.style.fontSize = `${size}px`;
    }
  }
}

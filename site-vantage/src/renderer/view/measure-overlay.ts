// 計測の描画の列を SVG とラベルの要素へ書くだけの DOM の層(詳細設計 §13.8)。要素は鍵ごとに使い回す。
// 層は pointer-events: none で、ラベルに聞き手を付けない(ラベルの上で始めたドラッグも視点の操作にするため)。クリックの当たりは labelAt が書いた矩形で答える。
import type { DrawItem, Px } from './measure-draw.ts';
import type { MeasureWriter } from './measure-controller.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

const pathData = (points: readonly Px[], closed: boolean): string => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ') + (closed ? ' Z' : '');

export class MeasureOverlay implements MeasureWriter {
  readonly #root: HTMLElement;
  readonly #svg: SVGSVGElement;
  readonly #shapes = new Map<string, SVGElement>();
  readonly #labels = new Map<string, HTMLElement>();
  /** 最後に書いたラベル(書いた順)。 */
  #labelOrder: { readonly id: string; readonly el: HTMLElement }[] = [];

  constructor(root: HTMLElement) {
    this.#root = root;
    this.#svg = document.createElementNS(SVG_NS, 'svg');
    this.#svg.classList.add('measure-svg');
    root.append(this.#svg);
  }

  render(items: readonly DrawItem[]): void {
    const seenShapes = new Set<string>();
    const seenLabels = new Set<string>();
    const order: { id: string; el: HTMLElement }[] = [];
    for (const item of items) {
      if (item.type === 'label') {
        seenLabels.add(item.key);
        let el = this.#labels.get(item.key);
        if (el === undefined) {
          el = document.createElement('div');
          this.#labels.set(item.key, el);
        }
        el.className = `measure-label ${item.color} ${item.anchor}`;
        el.dataset['testid'] = 'measure-label';
        el.dataset['id'] = item.id;
        if (el.textContent !== item.text) el.textContent = item.text;
        el.style.left = `${item.x.toFixed(1)}px`;
        el.style.top = `${item.y.toFixed(1)}px`;
        // 書いた順に並べ直す(後のものが上)。
        this.#root.append(el);
        order.push({ id: item.id, el });
        continue;
      }
      seenShapes.add(item.key);
      const tag = item.type === 'marker' || item.type === 'candidate' ? 'circle' : 'path';
      let el = this.#shapes.get(item.key);
      if (el === undefined || el.tagName !== tag) {
        el?.remove();
        el = document.createElementNS(SVG_NS, tag);
        this.#shapes.set(item.key, el);
      }
      switch (item.type) {
        case 'path':
          el.setAttribute('d', pathData(item.points, item.closed));
          el.setAttribute('class', `m-line ${item.color}${item.dash ? ' dash' : ''}${item.thin ? ' thin' : ''}`);
          break;
        case 'fill':
          el.setAttribute('d', pathData(item.points, true));
          el.setAttribute('class', `m-fill ${item.color}`);
          break;
        case 'marker':
          el.setAttribute('cx', item.x.toFixed(1));
          el.setAttribute('cy', item.y.toFixed(1));
          el.setAttribute('r', String(item.size / 2));
          el.setAttribute('class', `m-marker ${item.color}${item.index < 0 ? ' center' : ''}`);
          break;
        case 'candidate':
          el.setAttribute('cx', item.x.toFixed(1));
          el.setAttribute('cy', item.y.toFixed(1));
          el.setAttribute('r', '7');
          el.setAttribute('class', 'm-candidate');
          break;
      }
      this.#svg.append(el);
    }
    for (const [key, el] of this.#shapes) {
      if (seenShapes.has(key)) continue;
      el.remove();
      this.#shapes.delete(key);
    }
    for (const [key, el] of this.#labels) {
      if (seenLabels.has(key)) continue;
      el.remove();
      this.#labels.delete(key);
    }
    this.#labelOrder = order;
  }

  labelAt(x: number, y: number): string | null {
    const origin = this.#root.getBoundingClientRect();
    for (let i = this.#labelOrder.length - 1; i >= 0; i--) {
      const { id, el } = this.#labelOrder[i]!;
      const r = el.getBoundingClientRect();
      const lx = x + origin.left;
      const ly = y + origin.top;
      if (lx >= r.left && lx <= r.right && ly >= r.top && ly <= r.bottom) return id;
    }
    return null;
  }

  dispose(): void {
    this.#svg.remove();
    for (const el of this.#labels.values()) el.remove();
    this.#labels.clear();
    this.#shapes.clear();
  }
}

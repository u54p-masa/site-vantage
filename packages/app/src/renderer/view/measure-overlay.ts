// 計測の描画の列を SVG とラベルの要素へ書くだけの DOM の層(詳細設計 §13.8)。要素は鍵ごとに使い回す。
// 層は pointer-events: none で、ラベルに聞き手を付けない(ラベルの上で始めたドラッグも視点の操作にするため)。クリックの当たりは labelAt が書いた矩形で答える。
import type { DrawItem, Px } from './measure-draw.ts';
import type { MeasureWriter } from './measure-controller.ts';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** ホバーの道具のボタン(機能設計 §12.18.3)。 */
export type MeasureToolAction = 'color' | 'hide' | 'remove';

/** ホバーの道具の受け手と、ボタンのツールチップ。leave は道具から離れた(描き直して出し直すか決める)。 */
export interface MeasureOverlayActions {
  run(action: MeasureToolAction, id: string): void;
  title(action: MeasureToolAction): string;
  leave(): void;
}

/** ボタンの線画(16 × 16)。色はスポイト、非表示は目に斜線、削除はごみ箱。 */
export const MEASURE_TOOL_ICONS: Readonly<Record<MeasureToolAction, string>> = {
  color: 'M11 2l3 3-2 2-3-3zM9 4l-6 6v3h3l6-6',
  hide: 'M1 8s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5zM8 6a2 2 0 1 0 0 4a2 2 0 1 0 0-4M2 14L14 2',
  remove: 'M3 4h10M6 4V2h4v2M4 4l1 10h6l1-10',
};

const pathData = (points: readonly Px[], closed: boolean): string => points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ') + (closed ? ' Z' : '');

export class MeasureOverlay implements MeasureWriter {
  readonly #root: HTMLElement;
  readonly #svg: SVGSVGElement;
  readonly #shapes = new Map<string, SVGElement>();
  readonly #labels = new Map<string, HTMLElement>();
  /** 最後に書いたラベル(書いた順)。 */
  #labelOrder: { readonly id: string; readonly el: HTMLElement }[] = [];
  readonly #actions: MeasureOverlayActions | null;
  /** ホバーの道具の要素と、それを出している計測・カーソルが上にいるか。 */
  #tools: HTMLElement | null = null;
  #toolsId: string | null = null;
  #toolsHovered = false;

  constructor(root: HTMLElement, actions: MeasureOverlayActions | null = null) {
    this.#root = root;
    this.#actions = actions;
    this.#svg = document.createElementNS(SVG_NS, 'svg');
    this.#svg.classList.add('measure-svg');
    root.append(this.#svg);
  }

  render(items: readonly DrawItem[]): void {
    const seenShapes = new Set<string>();
    const seenLabels = new Set<string>();
    const order: { id: string; el: HTMLElement }[] = [];
    let tools: Extract<DrawItem, { type: 'tools' }> | null = null;
    for (const item of items) {
      if (item.type === 'tools') {
        tools = item;
        continue;
      }
      if (item.type === 'label') {
        seenLabels.add(item.key);
        let el = this.#labels.get(item.key);
        if (el === undefined) {
          el = document.createElement('div');
          this.#labels.set(item.key, el);
        }
        el.className = `measure-label ${item.color} ${item.anchor}${item.main === true ? ' main' : ''}`;
        el.dataset['testid'] = item.anchor === 'cursor' ? 'measure-cursor' : 'measure-label';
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
      const tint = item.type === 'path' || item.type === 'fill' || item.type === 'marker' ? item.tint : undefined;
      (el as SVGElement).style.stroke = tint !== undefined && item.type === 'path' ? tint : '';
      (el as SVGElement).style.fill = tint !== undefined && item.type !== 'path' ? tint : '';
      (el as SVGElement).style.fillOpacity = tint !== undefined && item.type === 'fill' ? '0.15' : '';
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
    this.#placeTools(tools);
  }

  /** ホバーの道具を主な値のラベルの右端に重ねて出す。カーソルが道具の上にいる間は、ラベルから離れても消さない。 */
  #placeTools(item: Extract<DrawItem, { type: 'tools' }> | null): void {
    const actions = this.#actions;
    if (actions === null) return;
    if (item === null) {
      if (!this.#toolsHovered) this.#removeTools();
      return;
    }
    let el = this.#tools;
    if (el === null) {
      el = document.createElement('div');
      el.className = 'measure-tools';
      el.dataset['testid'] = 'measure-hover-tools';
      for (const action of ['color', 'hide', 'remove'] as const) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset['testid'] = `measure-hover-${action}`;
        b.dataset['action'] = action;
        b.title = actions.title(action);
        b.setAttribute('aria-label', b.title);
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', MEASURE_TOOL_ICONS[action]);
        svg.append(path);
        b.append(svg);
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = this.#toolsId;
          // 押した後は道具を消す(非表示・削除で計測が消える。色は次のホバーで出し直す)。
          this.#toolsHovered = false;
          this.#removeTools();
          if (id !== null) actions.run(action, id);
        });
        el.append(b);
      }
      el.addEventListener('pointerenter', () => {
        this.#toolsHovered = true;
      });
      el.addEventListener('pointerleave', () => {
        this.#toolsHovered = false;
        this.#removeTools();
        actions.leave();
      });
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      this.#tools = el;
    }
    this.#toolsId = item.id;
    el.dataset['id'] = item.id;
    // 主な値のラベルの右端から 2 px だけ重ねる(ラベルから道具へ動かす間に隙間を通らない)。
    const label = this.#labelOrder.find((l) => l.id === item.id && l.el.classList.contains('main'))?.el ?? null;
    const origin = this.#root.getBoundingClientRect();
    const r = label?.getBoundingClientRect() ?? null;
    const left = r === null ? item.x : r.right - origin.left - 2;
    const top = r === null ? item.y : r.top - origin.top + r.height / 2;
    el.style.left = `${left.toFixed(1)}px`;
    el.style.top = `${top.toFixed(1)}px`;
    this.#root.append(el);
  }

  #removeTools(): void {
    this.#tools?.remove();
    this.#tools = null;
    this.#toolsId = null;
  }

  /** 出しているホバーの道具の計測(試験の口)。 */
  get toolsId(): string | null {
    return this.#tools === null ? null : this.#toolsId;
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
    this.#removeTools();
  }
}

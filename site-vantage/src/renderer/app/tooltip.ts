// ツールチップの部品(詳細設計 §62.10.2、機能設計 §62.3.2)。見た目と出し方は lib の LibTooltip(ng-apps/projects/lib/src/lib/tooltip/tooltip.ts)の写し。
// ポインタ(マウス・ペン)で指してから 1000 ms 待って出し、離れてから 100 ms の猶予の後に消す(吹き出しへ移れば消さない)。押下・Escape・文が空になる・破棄で消す。
// 吹き出しは文書に 1 つで、ApplicationRef に付けた部品を document.body へ置き、position: fixed で置く。配置は純関数 placeSvTooltip。
// 出し方の状態は Angular に依存しない SvTooltipCore に置き、指令 SvTooltip は入力とホストのイベントを渡すだけにする(単体試験で DOM と effect なしに確かめるため)。
// lib の LibTooltip を import しないのは、SiteVantage が @angular/cdk を持たないため(Overlay の配置を自前の純関数で持つ)。タッチの長押しは持たない。
import { ApplicationRef, ChangeDetectionStrategy, Component, type ComponentRef, Directive, ElementRef, EnvironmentInjector, type OnDestroy, createComponent, effect, inject, input } from '@angular/core';

/** 指してから出すまでの待ち(ms。lib の TOOLTIP_HOVER_DELAY_MS)。 */
export const SV_TOOLTIP_DELAY_MS = 1000;
/** 離れてから消すまでの猶予(ms。lib の TOOLTIP_HIDE_GRACE_MS)。 */
export const SV_TOOLTIP_HIDE_GRACE_MS = 100;
/** 引き金と吹き出しの間(px)と、画面の端からの余白(px)。lib の GAP・VIEWPORT_MARGIN。 */
export const SV_TOOLTIP_GAP_PX = 6;
export const SV_TOOLTIP_MARGIN_PX = 8;
/** 吹き出しが塞ぐとみなす操作要素(lib の TOOLTIP_CONTROL_SELECTOR と同じ)。 */
export const SV_TOOLTIP_CONTROL_SELECTOR = 'button, a[href], input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';

export type SvTooltipPosition = 'below' | 'above' | 'left' | 'right';

/** 向きごとの候補の順(先頭が第一候補。lib の TOOLTIP_POSITIONS と同じ)。 */
export const SV_TOOLTIP_POSITIONS: Readonly<Record<SvTooltipPosition, readonly SvTooltipPosition[]>> = {
  below: ['below', 'above', 'right', 'left'],
  above: ['above', 'below', 'right', 'left'],
  left: ['left', 'right', 'below', 'above'],
  right: ['right', 'left', 'below', 'above'],
};

export interface SvTooltipBox {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** 1 つの向きの吹き出しの箱(引き金の箱から間隔 6 px。中央をそろえる)。 */
function candidateBox(trigger: SvTooltipBox, size: Size, p: SvTooltipPosition): SvTooltipBox {
  const cx = trigger.left + trigger.width / 2;
  const cy = trigger.top + trigger.height / 2;
  switch (p) {
    case 'below':
      return { left: cx - size.width / 2, top: trigger.top + trigger.height + SV_TOOLTIP_GAP_PX, width: size.width, height: size.height };
    case 'above':
      return { left: cx - size.width / 2, top: trigger.top - SV_TOOLTIP_GAP_PX - size.height, width: size.width, height: size.height };
    case 'left':
      return { left: trigger.left - SV_TOOLTIP_GAP_PX - size.width, top: cy - size.height / 2, width: size.width, height: size.height };
    default:
      return { left: trigger.left + trigger.width + SV_TOOLTIP_GAP_PX, top: cy - size.height / 2, width: size.width, height: size.height };
  }
}

/** 吹き出しの箱の 6 点(横 0.1・0.5・0.9 × 縦 0.25・0.75)のどれかが操作要素の箱に入るか(lib の LibTooltip の coversOtherControl と同じ点の取り方)。 */
export function svTooltipCovers(b: SvTooltipBox, controls: readonly { left: number; top: number; right: number; bottom: number }[]): boolean {
  if (b.width === 0 || b.height === 0) return false;
  for (const fx of [0.1, 0.5, 0.9]) {
    for (const fy of [0.25, 0.75]) {
      const x = b.left + b.width * fx;
      const y = b.top + b.height * fy;
      if (controls.some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) return true;
    }
  }
  return false;
}

/**
 * 吹き出しの置き場(純関数。lib の LibTooltip の置き方の写し)。向きの候補の順に、画面の端から 8 px の内に収まり、blocked(箱)が偽の最初の候補を採る。
 * 無ければ収まる最初の候補(CDK の既定の選び方)。それも無ければ、余白の内に見える面積が最も大きい候補(同じなら先の候補)を端の内へ押し戻す
 * (CDK の FlexibleConnectedPositionStrategy の best fit と withPush。吹き出しが余白の内より大きい軸は、端からはみ出すときだけ余白の位置へ寄せる)。
 */
export function placeSvTooltip(trigger: SvTooltipBox, bubble: Size, viewport: Size, position: SvTooltipPosition, blocked: (box: SvTooltipBox) => boolean): SvTooltipBox {
  const m = SV_TOOLTIP_MARGIN_PX;
  const fits = (b: SvTooltipBox): boolean => b.left >= m && b.top >= m && b.left + b.width <= viewport.width - m && b.top + b.height <= viewport.height - m;
  const boxes = SV_TOOLTIP_POSITIONS[position].map((p) => candidateBox(trigger, bubble, p));
  const fitting = boxes.filter(fits);
  const open = fitting.find((b) => !blocked(b));
  if (open !== undefined) return open;
  if (fitting[0] !== undefined) return fitting[0];
  const visible = (b: SvTooltipBox): number => {
    const w = Math.min(b.left + b.width, viewport.width - m) - Math.max(b.left, m);
    const h = Math.min(b.top + b.height, viewport.height - m) - Math.max(b.top, m);
    return Math.max(0, w) * Math.max(0, h);
  };
  let best = boxes[0]!;
  for (const b of boxes) if (visible(b) > visible(best)) best = b;
  const push = (v: number, size: number, limit: number): number => {
    if (size <= limit - 2 * m) return Math.max(m, Math.min(v, limit - m - size));
    return v < m ? m : v;
  };
  return { ...best, left: push(best.left, best.width, viewport.width), top: push(best.top, best.height, viewport.height) };
}

/** 吹き出しの面(文書に 1 つ)。実物は SvTooltipBubble を document.body へ置き、試験は偽物を渡す。 */
export interface SvTooltipSurface {
  /** 文を当てて出し(出ていればそのまま)、大きさを返す。 */
  show(text: string): Size;
  moveTo(left: number, top: number): void;
  hide(): void;
  /** 吹き出しのポインタの出入りの受け手を替える(null で外す)。 */
  listen(enter: (() => void) | null, leave: (() => void) | null): void;
}

/** 引き金の側の環境(画面の大きさ・塞いではいけない操作要素の箱・文書の keydown)。 */
export interface SvTooltipEnv {
  viewport(): Size;
  /** 引き金以外の操作要素の箱。 */
  controls(): readonly { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }[];
  /** 文書の keydown を捕捉の段で受け、外す関数を返す。 */
  onKeydown(fn: (e: { readonly key: string }) => void): () => void;
}

/** 引き金の要素(箱を読むだけ)。 */
export interface SvTooltipHost {
  getBoundingClientRect(): { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
}

/** 引き金の要素 → 付いた指令の状態(svTooltipTextOf が引く。破棄で外す)。 */
const registry = new WeakMap<object, SvTooltipCore>();

/** 要素に付いた指令の今の文(付いていなければ空)。試験の読み口。 */
export function svTooltipTextOf(el: object | null | undefined): string {
  if (el === null || el === undefined) return '';
  return registry.get(el)?.text ?? '';
}

/** いま吹き出しを出している引き金(文書に 1 つ)。 */
let owner: SvTooltipCore | null = null;

/** 1 つの引き金の出し方の状態(Angular に依存しない)。 */
export class SvTooltipCore {
  #text = '';
  #position: SvTooltipPosition = 'below';
  #showTimer: ReturnType<typeof setTimeout> | null = null;
  #hideTimer: ReturnType<typeof setTimeout> | null = null;
  #hovered = false;
  #bubbleHovered = false;
  #offKey: (() => void) | null = null;
  readonly #host: SvTooltipHost;
  readonly #surface: () => SvTooltipSurface;
  readonly #env: SvTooltipEnv;

  constructor(host: SvTooltipHost, surface: () => SvTooltipSurface, env: SvTooltipEnv) {
    this.#host = host;
    this.#surface = surface;
    this.#env = env;
    registry.set(host, this);
  }

  /** 消して、要素との結び付きを外す(指令の破棄)。 */
  dispose(): void {
    this.hide();
    if (registry.get(this.#host) === this) registry.delete(this.#host);
  }

  /** 出す文を替える(空なら消す。出ていれば文を替えて置き直す)。 */
  setText(text: string | null | undefined): void {
    this.#text = text ?? '';
    if (this.#text === '') this.hide();
    else if (this.shown()) this.#render();
  }

  setPosition(p: SvTooltipPosition): void {
    this.#position = p;
  }

  get text(): string {
    return this.#text;
  }

  shown(): boolean {
    return owner === this;
  }

  /** pointerenter(タッチは捨てる)。 */
  enter(pointerType: string): void {
    if (pointerType === 'touch') return;
    this.#hovered = true;
    this.#clear('hide');
    if (this.shown() || this.#showTimer !== null) return;
    this.#showTimer = setTimeout(() => {
      this.#showTimer = null;
      if (this.#hovered) this.#show();
    }, SV_TOOLTIP_DELAY_MS);
  }

  /** pointerleave(タッチは捨てる)。 */
  leave(pointerType: string): void {
    if (pointerType === 'touch') return;
    this.#hovered = false;
    this.#clear('show');
    this.#scheduleHide();
  }

  /** 消す(押下・Escape・文が空・破棄)。 */
  hide(): void {
    this.#clear('show');
    this.#clear('hide');
    if (!this.shown()) return;
    owner = null;
    this.#bubbleHovered = false;
    this.#offKey?.();
    this.#offKey = null;
    const surface = this.#surface();
    surface.listen(null, null);
    surface.hide();
  }

  #scheduleHide(): void {
    if (!this.shown()) return;
    this.#clear('hide');
    this.#hideTimer = setTimeout(() => {
      this.#hideTimer = null;
      if (!this.#hovered && !this.#bubbleHovered) this.hide();
    }, SV_TOOLTIP_HIDE_GRACE_MS);
  }

  #show(): void {
    if (this.#text === '') return;
    owner?.hide();
    owner = this;
    this.#surface().listen(
      () => {
        this.#bubbleHovered = true;
      },
      () => {
        this.#bubbleHovered = false;
        this.#scheduleHide();
      },
    );
    this.#offKey = this.#env.onKeydown((e) => {
      if (e.key === 'Escape') this.hide();
    });
    this.#render();
  }

  #render(): void {
    const surface = this.#surface();
    const size = surface.show(this.#text);
    const t = this.#host.getBoundingClientRect();
    const rects = this.#env.controls();
    const blocked = (b: SvTooltipBox): boolean => svTooltipCovers(b, rects);
    const box = placeSvTooltip({ left: t.left, top: t.top, width: t.width, height: t.height }, size, this.#env.viewport(), this.#position, blocked);
    surface.moveTo(box.left, box.top);
  }

  #clear(which: 'show' | 'hide'): void {
    const t = which === 'show' ? this.#showTimer : this.#hideTimer;
    if (t !== null) clearTimeout(t);
    if (which === 'show') this.#showTimer = null;
    else this.#hideTimer = null;
  }
}

/** 吹き出し(見た目だけ。支援技術には出さない)。値は lib の LibTooltipBubble の styles の写し。 */
@Component({
  selector: 'sv-tooltip-bubble',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', class: 'sv-tooltip-bubble' },
  template: `{{ text() }}`,
  styles: `
    :host {
      position: fixed;
      left: 0;
      top: 0;
      z-index: 10000;
      box-sizing: border-box;
      display: block;
      max-width: min(320px, calc(100vw - 16px));
      padding: 4px 8px;
      border-radius: 4px;
      background: rgba(31, 35, 40, 0.92);
      color: #fff;
      font-size: 11px;
      font-weight: 400;
      line-height: 1.4;
      white-space: normal;
      overflow-wrap: anywhere;
      animation: sv-tooltip-reveal 0.12s both;
    }
    @keyframes sv-tooltip-reveal {
      from {
        opacity: 0;
      }
      to {
        opacity: 1;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      :host {
        animation: none;
      }
    }
  `,
})
export class SvTooltipBubble {
  readonly text = input<string>('');
}

/** 文書に 1 つの実物の面(SvTooltipBubble を ApplicationRef に付けて document.body へ置く)。 */
class BodySurface implements SvTooltipSurface {
  readonly #ref: ComponentRef<SvTooltipBubble>;
  #enter: (() => void) | null = null;
  #leave: (() => void) | null = null;

  constructor(appRef: ApplicationRef, injector: EnvironmentInjector) {
    this.#ref = createComponent(SvTooltipBubble, { environmentInjector: injector });
    appRef.attachView(this.#ref.hostView);
    const el = this.#el;
    el.addEventListener('pointerenter', () => this.#enter?.());
    el.addEventListener('pointerleave', () => this.#leave?.());
  }

  get #el(): HTMLElement {
    return this.#ref.location.nativeElement as HTMLElement;
  }

  show(text: string): Size {
    const el = this.#el;
    if (el.parentNode !== document.body) document.body.appendChild(el);
    this.#ref.setInput('text', text);
    this.#ref.changeDetectorRef.detectChanges();
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height };
  }

  moveTo(left: number, top: number): void {
    this.#el.style.left = `${left}px`;
    this.#el.style.top = `${top}px`;
  }

  hide(): void {
    this.#el.remove();
  }

  listen(enter: (() => void) | null, leave: (() => void) | null): void {
    this.#enter = enter;
    this.#leave = leave;
  }
}

let bodySurface: BodySurface | null = null;

@Directive({
  selector: '[svTooltip]',
  host: {
    '(pointerenter)': 'core.enter($event.pointerType)',
    '(pointerleave)': 'core.leave($event.pointerType)',
    '(pointerdown)': 'core.hide()',
  },
})
export class SvTooltip implements OnDestroy {
  /** 出す文(訳した後)。null・空なら出さない。 */
  readonly svTooltip = input<string | null | undefined>('');
  readonly svTooltipPosition = input<SvTooltipPosition>('below');
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly core: SvTooltipCore;

  constructor() {
    const appRef = inject(ApplicationRef);
    const injector = inject(EnvironmentInjector);
    const host = this.#host;
    this.core = new SvTooltipCore(host, () => (bodySurface ??= new BodySurface(appRef, injector)), {
      viewport: () => ({ width: window.innerWidth, height: window.innerHeight }),
      controls: () =>
        [...document.querySelectorAll(SV_TOOLTIP_CONTROL_SELECTOR)]
          .filter((c) => c !== host && !host.contains(c) && !c.contains(host))
          .map((c) => c.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0),
      onKeydown: (fn) => {
        document.addEventListener('keydown', fn, true);
        return () => document.removeEventListener('keydown', fn, true);
      },
    });
    effect(() => {
      this.core.setPosition(this.svTooltipPosition());
      this.core.setText(this.svTooltip());
    });
  }

  ngOnDestroy(): void {
    this.core.dispose();
  }
}

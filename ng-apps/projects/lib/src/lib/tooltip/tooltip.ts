import { FocusMonitor, FocusOrigin } from '@angular/cdk/a11y';
import {
  ConnectedPosition,
  FlexibleConnectedPositionStrategy,
  OverlayRef,
  ViewportMargin,
  createFlexibleConnectedPositionStrategy,
  createOverlayRef,
  createRepositionScrollStrategy,
} from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import {
  ChangeDetectionStrategy,
  Component,
  ComponentRef,
  DOCUMENT,
  Directive,
  ElementRef,
  InjectionToken,
  Injector,
  OnDestroy,
  effect,
  inject,
  input,
  numberAttribute,
} from '@angular/core';

/**
 * ポインタ(マウス・ペン)で指してから出すまでの待ちの既定(ms)。通りすがりのポインタで点滅させない。
 * 移植元(`matTooltipShowDelay`)でリボン以外の置き場所が使っていた値で、リボンだけは
 * `RIBBON_TOOLTIP_DELAY_MS` を `libTooltipShowDelay` で渡す(app-shell 詳細設計 §1.20.11)。
 */
export const TOOLTIP_HOVER_DELAY_MS = 1000;

/**
 * ポインタが引き金(または吹き出し)から離れてから消すまでの猶予(ms)。引き金と吹き出しの間の隙間を
 * ポインタが渡るあいだ消さないためのもので、吹き出しへ入れば消えない(WCAG 2.2 1.4.13 の「ホバーできる」)。
 */
export const TOOLTIP_HIDE_GRACE_MS = 100;

/** タッチの長押しとみなすまでの時間(ms)。これより短いタップでは出さない。 */
export const TOOLTIP_LONG_PRESS_MS = 500;

/** 長押しで出した吹き出しを自動で消すまでの時間(ms)。次のタップでも消える。 */
export const TOOLTIP_TOUCH_HIDE_MS = 4000;

/** 長押しの判定を取り消す指の移動量(px。スクロールやドラッグを長押しと取り違えない)。 */
export const TOOLTIP_TOUCH_SLOP_PX = 10;

/**
 * 吹き出しの下にあると「塞いでいる」とみなす操作要素。吹き出しは向きの候補のうち、当の要素以外のこれらに
 * 重ならない向きを先に選ぶ(隣の操作を塞がない。REQ-143 の〔隣の操作〕)。
 */
export const TOOLTIP_CONTROL_SELECTOR =
  'button, a[href], input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';

/**
 * 「隣の操作」として数えない外部の UI の選択子(その要素か子孫なら数えない)。アプリの中に埋め込んだ他社の UI
 * (mmview2 では IVION のビュー。`tabindex="0"` を持つので操作要素の選択子に当たる)の上には、吹き出しを置いて
 * よい —— そこを避けると、どの向きも「塞ぐ」扱いになって既定の置き方に落ちる(2026-09-24 の E2E で見つかった)。
 * 既定は null(外部の UI を持たない)。
 */
export const LIB_TOOLTIP_FOREIGN_SELECTOR = new InjectionToken<string | null>('LIB_TOOLTIP_FOREIGN_SELECTOR', {
  providedIn: 'root',
  factory: () => null,
});

/** 吹き出しを出す向き。置けないときは反対側、次に直交する向きへ逃がす(画面端では押し戻す)。 */
export type TooltipPosition = 'below' | 'above' | 'left' | 'right';

/** 吹き出しを出している理由。1つでも残っていれば出したまま保つ(1.4.13 の「維持される」)。 */
type TooltipSource = 'hover' | 'focus' | 'touch';

const GAP = 6;
/** ビューポートの端からの余白(px)。置き方の判定と CDK の押し戻しで同じ値を使う。 */
const VIEWPORT_MARGIN = 8;
/** 吹き出しの最大幅の上限(px。吹き出しの CSS の `min(320px, …)` と同じ値)。 */
const BUBBLE_MAX_WIDTH = 320;

/**
 * 吹き出しの置き場(辺ごとの余白と最大幅)。境界(`libTooltipBoundary`)が無ければ余白は一律 8px で、最大幅は CSS のまま(null)。
 * 向きの判定(`fitsViewport`)・CDK の押し戻し(`withViewportMargin`)・吹き出しの最大幅の 3 つが同じ置き場を見る。
 */
interface TooltipPlacement {
  readonly margin: { readonly top: number; readonly bottom: number; readonly start: number; readonly end: number };
  readonly maxWidth: number | null;
}

const BELOW: ConnectedPosition = { originX: 'center', originY: 'bottom', overlayX: 'center', overlayY: 'top', offsetY: GAP };
const ABOVE: ConnectedPosition = { originX: 'center', originY: 'top', overlayX: 'center', overlayY: 'bottom', offsetY: -GAP };
const LEFT: ConnectedPosition = { originX: 'start', originY: 'center', overlayX: 'end', overlayY: 'center', offsetX: -GAP };
const RIGHT: ConnectedPosition = { originX: 'end', originY: 'center', overlayX: 'start', overlayY: 'center', offsetX: GAP };

/** 向きごとの候補の並び(先頭が第一候補)。 */
export const TOOLTIP_POSITIONS: Readonly<Record<TooltipPosition, readonly ConnectedPosition[]>> = {
  below: [BELOW, ABOVE, RIGHT, LEFT],
  above: [ABOVE, BELOW, RIGHT, LEFT],
  left: [LEFT, RIGHT, BELOW, ABOVE],
  right: [RIGHT, LEFT, BELOW, ABOVE],
};

/** 境界が無いときの置き場(ビューポートの端から一律 8px。最大幅は CSS のまま)。 */
function defaultPlacement(): TooltipPlacement {
  const m = VIEWPORT_MARGIN;
  return { margin: { top: m, bottom: m, start: m, end: m }, maxWidth: null };
}

/** 引き金の要素 → その要素に付いた `LibTooltip`(`libTooltipTextOf` が引く。破棄で外す)。 */
const registry = new WeakMap<Element, LibTooltip>();

/**
 * 要素に付いた `LibTooltip` がいま受けている文言(付いていない・空なら空文字)。**試験と診断のための読み口**で、
 * 吹き出しを出さずに「どの文言を出す設定か」を読む(`title` 属性を読んでいた試験の置き換え先)。
 * 吹き出しが実際に出るかどうかは読めない(それは `LibTooltip` の振る舞いの試験の持ち場)。
 */
export function libTooltipTextOf(element: Element | null | undefined): string {
  if (!element) return '';
  return registry.get(element)?.libTooltip() ?? '';
}

/**
 * 吹き出しの中身(`LibTooltip` が overlay へ描く)。**見た目だけの要素**であり、`aria-hidden="true"` で
 * 支援技術のツリーから外す —— 名前と説明は引き金の側の `aria-label` / `aria-describedby` が担う
 * (吹き出しを説明に結び付けると、同じ文言が名前・説明と二重に読まれる)。
 */
@Component({
  selector: 'lib-tooltip-bubble',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', class: 'lib-tooltip-bubble', '[class.lib-tooltip-multiline]': 'multiline()', '[style.max-width.px]': 'maxWidth()' },
  template: `{{ text() }}`,
  styles: `
    :host {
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
      animation: lib-tooltip-reveal 0.12s both;
    }
    /* 複数行(libTooltipMultiline): 文言の改行で行を分け、長い行は今のとおり折り返す。app-shell 詳細設計 §1.20.2 */
    :host(.lib-tooltip-multiline) {
      white-space: pre-line;
    }
    @keyframes lib-tooltip-reveal {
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
export class LibTooltipBubble {
  readonly text = input<string>('');
  /** 真なら文言の改行で行を分ける(`white-space: pre-line`)。引き金の `libTooltipMultiline` から渡る */
  readonly multiline = input(false);
  /** 最大幅(px)。null なら CSS の上限のまま。引き金の `libTooltipBoundary` の置き場の幅から渡る */
  readonly maxWidth = input<number | null>(null);
}

/**
 * アプリのツールチップ(`[libTooltip]`)。ブラウザ標準の `title` と `data-tooltip` + CSS の吹き出しに代わる。
 *
 * - **出すきっかけ**: ポインタ(マウス・ペン)で指して `libTooltipShowDelay`(既定 `TOOLTIP_HOVER_DELAY_MS`)待つ / **キーボード由来の**
 *   フォーカス(即時。マウスのクリックやプログラムでのフォーカスでは出さない) / タッチの長押し
 *   (`TOOLTIP_LONG_PRESS_MS`。短いタップでは出さない —— 無効なボタンをタップしても出ない)。
 * - **WCAG 2.2 1.4.13**: Esc で消せる(引き金を動かさずに。消したあとは、指し直すかフォーカスし直すまで出さない) /
 *   吹き出しへポインタを移しても消えない / きっかけが続くあいだ出したまま保つ。
 * - **描画**: CDK Overlay で引き金の位置へ合わせ、body 直下(popover が使えるブラウザでは top layer)へ描く。
 *   祖先の `overflow: hidden` や重ね合わせ文脈に切り取られず、画面端では反対側へ逃がす・押し戻す。
 * - **支援技術**: 吹き出しは `aria-hidden` の見た目だけで、名前・説明に何も足さない(`LibTooltipBubble`)。
 * - **入力は翻訳済みの文字列に限る**(`lib` は transloco に依存しない。キーを受けて中で訳す形にすると、
 *   言語の切替に追随するかどうかが呼び出し側の検査から見えなくなる)。空文字・null のあいだは何も出さない。
 */
@Directive({
  selector: '[libTooltip]',
  host: {
    '(pointerenter)': 'onHostPointerEnter($event)',
    '(pointerleave)': 'onHostPointerLeave($event)',
    '(pointerdown)': 'onHostPointerDown($event)',
    '(pointermove)': 'onHostPointerMove($event)',
    '(pointerup)': 'cancelLongPress()',
    '(pointercancel)': 'cancelLongPress()',
    '(contextmenu)': 'onHostContextMenu($event)',
  },
})
export class LibTooltip implements OnDestroy {
  /** 出す文言(翻訳済み)。空文字・null・undefined のあいだは出さない。 */
  readonly libTooltip = input<string | null | undefined>('');

  /**
   * 真なら吹き出しの `white-space` を `pre-line` にし、文言の改行で行を分ける(既定は偽で今のまま)。文言は真偽によらず
   * 翻訳済みの文字列 1 つで受ける(app-shell 詳細設計 §1.20.2)。
   */
  readonly libTooltipMultiline = input(false);

  /** 出す向きの第一候補(置けなければ反対側へ逃がす)。 */
  readonly libTooltipPosition = input<TooltipPosition>('below');

  /**
   * 置き場の境界(既定は null で今のまま)。要素を渡すと、吹き出しをその要素の矩形とビューポートの重なりの内側(端から 8px)に置く。
   * 向きの判定・押し戻しの範囲・最大幅が同じ範囲を見る。範囲は出すときと文言を差し替えて置き直すときに測り、出しているあいだの
   * 大きさの変化は追わない。文書に無い要素・幅か高さが 0 の要素は無いものとみなす(app-shell 詳細設計 §1.20.2)。
   */
  readonly libTooltipBoundary = input<Element | null>(null);

  /**
   * ポインタで指してから出すまでの待ち(ms。既定 `TOOLTIP_HOVER_DELAY_MS`)。ポインタにだけ効き、キーボード由来の
   * フォーカスの即時とタッチの長押しの時間は変えない。属性の文字列も数へ直し、非数・負の値は既定に落とす(0 は即時)。
   * `pointerenter` で待ちを始めるときに読むので、待ちの途中で変えても次に指したときから効く。
   */
  readonly libTooltipShowDelay = input(TOOLTIP_HOVER_DELAY_MS, {
    transform: (value: unknown) => {
      const delay = numberAttribute(value, TOOLTIP_HOVER_DELAY_MS);
      return delay >= 0 ? delay : TOOLTIP_HOVER_DELAY_MS;
    },
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly document = inject(DOCUMENT);
  private readonly focusMonitor = inject(FocusMonitor);
  private readonly foreignSelector = inject(LIB_TOOLTIP_FOREIGN_SELECTOR);

  private overlayRef: OverlayRef | null = null;
  private positionStrategy: FlexibleConnectedPositionStrategy | null = null;
  private bubbleRef: ComponentRef<LibTooltipBubble> | null = null;
  /** 今の置き場(`applyPlacement()` が測って据える)。 */
  private placement: TooltipPlacement = defaultPlacement();

  private readonly sources = new Set<TooltipSource>();
  /** ポインタが引き金の上にある。 */
  private hostHovered = false;
  /** ポインタが吹き出しの上にある。 */
  private bubbleHovered = false;
  /** Esc で消した。指し直す・フォーカスし直す・長押しし直すまで出さない。 */
  private dismissed = false;
  /** 長押しで出した直後の `click` を1回だけ握り潰す(長押しを押下と取り違えない)。 */
  private suppressNextClick = false;

  private showTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private longPressTimer: ReturnType<typeof setTimeout> | null = null;
  private touchHideTimer: ReturnType<typeof setTimeout> | null = null;
  private touchStart: { x: number; y: number } | null = null;

  private readonly onDocumentKeydown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.isShown()) return;
    // 伝播は止めない —— 同じ Esc でモーダルダイアログが閉じる(REQ-140)など、Esc を受ける既存の口の
    // 振る舞いを吹き出しのために変えない(吹き出しが出ているかどうかで Esc の効き方が変わらない)
    this.dismiss();
  };

  private readonly onDocumentPointerDown = () => {
    // 長押しで出した吹き出しは、次のタップ(どこでも)で消す
    if (this.sources.has('touch')) this.removeSource('touch');
  };

  private readonly onHostClickCapture = (event: MouseEvent) => {
    if (!this.suppressNextClick) return;
    this.suppressNextClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  private readonly onBubblePointerEnter = () => {
    // 猶予のタイマーは止めない —— 満了時に「引き金の上にも吹き出しの上にもいない」ことを確かめる
    // 1か所(`scheduleHoverEnd()`)で判定をそろえる
    this.bubbleHovered = true;
  };

  /**
   * 吹き出しの上で押された(マウス・ペンの主ボタン)。吹き出しを消し、その点の下の要素へ押下を通す ——
   * 吹き出しはポインタを載せても消えない(1.4.13)ので、隣の操作に重なって出たときに、その操作を押せなくしない
   * (REQ-143 の〔隣の操作〕)。押して離した点が同じ要素の上なら、その要素の `click()` を呼ぶ。
   */
  private readonly onBubblePointerDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch' || event.button !== 0) return;
    event.preventDefault();
    this.dismiss();
    // 押した点の下が操作要素の中の意匠(svg / path など)でも、その操作要素まで上って押下を通す
    const under = this.elementAt(event.clientX, event.clientY);
    const beneath = under?.closest(TOOLTIP_CONTROL_SELECTOR) ?? under;
    if (!(beneath instanceof HTMLElement)) return;
    const onUp = (up: PointerEvent) => {
      this.document.removeEventListener('pointerup', onUp, true);
      const target = this.elementAt(up.clientX, up.clientY);
      if (target && (target === beneath || beneath.contains(target))) {
        beneath.focus({ preventScroll: true });
        beneath.click();
      }
    };
    this.document.addEventListener('pointerup', onUp, true);
  };

  private readonly onBubblePointerLeave = () => {
    this.bubbleHovered = false;
    this.scheduleHoverEnd();
  };

  constructor() {
    registry.set(this.host.nativeElement, this);
    this.focusMonitor
      .monitor(this.host, true)
      .subscribe((origin: FocusOrigin) => this.onFocusChange(origin));
    // 長押しの直後の click は、テンプレートの (click) より先に止める(捕捉相で登録する)
    this.host.nativeElement.addEventListener('click', this.onHostClickCapture, true);

    effect(() => {
      const text = this.text();
      if (!text) {
        this.hide();
        return;
      }
      if (!this.isShown()) {
        // きっかけが続いているあいだに文言が入った(例: フォーカス中のボタンが無効になり理由が付いた)
        this.show();
        return;
      }
      this.applyPlacement();
      this.bubbleRef?.setInput('text', text);
      this.bubbleRef?.setInput('multiline', this.libTooltipMultiline());
      // 大きさが変わるので向きから当て直す(前の向きのずらしを持ち越さない)
      this.positionStrategy?.withPositions([...TOOLTIP_POSITIONS[this.libTooltipPosition()]]);
      this.overlayRef?.updatePosition();
      this.placeAwayFromOtherControls();
    });
  }

  /** 吹き出しを出しているか(試験と呼び出し側の確認用)。 */
  isShown(): boolean {
    return this.overlayRef?.hasAttached() ?? false;
  }

  /** 吹き出しの要素(出していなければ null。試験用)。 */
  bubbleElement(): HTMLElement | null {
    return this.isShown() ? (this.bubbleRef?.location.nativeElement ?? null) : null;
  }

  ngOnDestroy(): void {
    if (registry.get(this.host.nativeElement) === this) registry.delete(this.host.nativeElement);
    this.clearTimer('show');
    this.clearTimer('hide');
    this.clearTimer('touchHide');
    this.cancelLongPress();
    this.focusMonitor.stopMonitoring(this.host);
    this.host.nativeElement.removeEventListener('click', this.onHostClickCapture, true);
    this.hide();
    this.overlayRef?.dispose();
    this.overlayRef = null;
    this.positionStrategy = null;
    this.bubbleRef = null;
  }

  protected onHostPointerEnter(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    this.hostHovered = true;
    this.dismissed = false;
    this.clearTimer('hide');
    if (this.sources.has('hover') || this.showTimer) return;
    this.showTimer = setTimeout(() => {
      this.showTimer = null;
      if (this.hostHovered) this.addSource('hover');
    }, this.libTooltipShowDelay());
  }

  protected onHostPointerLeave(event: PointerEvent): void {
    if (event.pointerType === 'touch') {
      this.cancelLongPress();
      return;
    }
    this.hostHovered = false;
    this.clearTimer('show');
    this.scheduleHoverEnd();
  }

  protected onHostPointerDown(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return;
    this.cancelLongPress();
    this.suppressNextClick = false;
    this.touchStart = { x: event.clientX, y: event.clientY };
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      this.touchStart = null;
      // 出す文言が無いときは何もしない(吹き出しが出ない長押しで押下まで止めない)
      if (!this.text()) return;
      this.dismissed = false;
      this.suppressNextClick = true;
      this.addSource('touch');
      this.clearTimer('touchHide');
      this.touchHideTimer = setTimeout(() => {
        this.touchHideTimer = null;
        this.removeSource('touch');
      }, TOOLTIP_TOUCH_HIDE_MS);
    }, TOOLTIP_LONG_PRESS_MS);
  }

  protected onHostPointerMove(event: PointerEvent): void {
    if (event.pointerType !== 'touch' || !this.touchStart) return;
    const dx = event.clientX - this.touchStart.x;
    const dy = event.clientY - this.touchStart.y;
    if (Math.hypot(dx, dy) > TOOLTIP_TOUCH_SLOP_PX) this.cancelLongPress();
  }

  protected cancelLongPress(): void {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
    this.touchStart = null;
  }

  protected onHostContextMenu(event: Event): void {
    // 長押しで出したときは、端末の長押しメニューを出さない
    if (this.sources.has('touch') || this.longPressTimer) event.preventDefault();
  }

  private onFocusChange(origin: FocusOrigin): void {
    if (origin === 'keyboard') {
      this.dismissed = false;
      this.addSource('focus');
    } else if (origin === null) {
      this.removeSource('focus');
    }
  }

  private text(): string {
    return this.libTooltip() ?? '';
  }

  private scheduleHoverEnd(): void {
    if (!this.sources.has('hover')) return;
    this.clearTimer('hide');
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (!this.hostHovered && !this.bubbleHovered) this.removeSource('hover');
    }, TOOLTIP_HIDE_GRACE_MS);
  }

  private addSource(source: TooltipSource): void {
    this.sources.add(source);
    this.show();
  }

  private removeSource(source: TooltipSource): void {
    this.sources.delete(source);
    if (source === 'touch') this.clearTimer('touchHide');
    if (this.sources.size === 0) this.hide();
  }

  private dismiss(): void {
    this.dismissed = true;
    this.sources.clear();
    this.clearTimer('show');
    this.clearTimer('hide');
    this.clearTimer('touchHide');
    this.hide();
  }

  private show(): void {
    const text = this.text();
    if (!text || this.dismissed || this.sources.size === 0 || this.isShown()) return;
    const overlayRef = this.ensureOverlay();
    this.positionStrategy?.withPositions([...TOOLTIP_POSITIONS[this.libTooltipPosition()]]);
    this.bubbleRef = overlayRef.attach(new ComponentPortal(LibTooltipBubble, null, this.injector));
    this.bubbleRef.setInput('text', text);
    this.bubbleRef.setInput('multiline', this.libTooltipMultiline());
    this.applyPlacement();
    this.bubbleRef.changeDetectorRef.detectChanges();
    overlayRef.updatePosition();
    this.placeAwayFromOtherControls();
    // 文書への購読は出しているあいだだけ持つ(引き金の数だけ常時の購読を作らない)
    this.document.addEventListener('keydown', this.onDocumentKeydown, true);
    this.document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
  }

  private hide(): void {
    this.bubbleHovered = false;
    this.document.removeEventListener('keydown', this.onDocumentKeydown, true);
    this.document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
    if (this.overlayRef?.hasAttached()) this.overlayRef.detach();
    this.bubbleRef = null;
  }

  private ensureOverlay(): OverlayRef {
    if (this.overlayRef) return this.overlayRef;
    const positionStrategy = createFlexibleConnectedPositionStrategy(this.injector, this.host)
      .withPositions([...TOOLTIP_POSITIONS[this.libTooltipPosition()]])
      .withFlexibleDimensions(false)
      .withViewportMargin(VIEWPORT_MARGIN)
      // CDK の押し戻しは使わない(`placeAwayFromOtherControls` の注記)。一度でも押し戻すと、後で止めても
      // 「押し戻した」の印が残って押し戻し続けるので、初めから止める
      .withPush(false);
    const overlayRef = createOverlayRef(this.injector, {
      positionStrategy,
      scrollStrategy: createRepositionScrollStrategy(this.injector),
      panelClass: 'lib-tooltip-pane',
    });
    this.positionStrategy = positionStrategy;
    overlayRef.overlayElement.addEventListener('pointerenter', this.onBubblePointerEnter);
    overlayRef.overlayElement.addEventListener('pointerleave', this.onBubblePointerLeave);
    overlayRef.overlayElement.addEventListener('pointerdown', this.onBubblePointerDown);
    this.overlayRef = overlayRef;
    return overlayRef;
  }

  /**
   * 向きの候補を順に当て、当の要素以外の操作要素に重ならない最初の向きに置く(隣の操作を塞がない)。
   * どの向きでも重なるときは、置き場に収まる最初の向き(無ければ第一候補)に置く
   * (重なった吹き出しの上の押下は `onBubblePointerDown` が下の要素へ通す)。
   *
   * **CDK の押し戻し(`withPush`)を使わない。** CDK 22 の押し戻しと収まりの判定は、辺ごとの余白で狭めた範囲を
   * 「左上が 0 で幅が狭めた幅」として扱う(始端・上端の余白を位置として見ない)ので、境界の始端の余白が大きいと、
   * 収まっている吹き出しまで「右へはみ出す」とみなして境界の左の外へ押し出す(2026-11-17 の FT-114。
   * app-shell 詳細設計 §1.20.4)。押し戻しは `pushIntoPlacement` が置き場の 4 辺で自前に行う。
   */
  private placeAwayFromOtherControls(): void {
    const strategy = this.positionStrategy;
    const overlayRef = this.overlayRef;
    if (!strategy || !overlayRef || typeof this.document.elementsFromPoint !== 'function') return;
    const candidates = [...TOOLTIP_POSITIONS[this.libTooltipPosition()]];
    // 押し戻しの前の矩形で「収まるか」を判定する —— 押し戻しが効くと、はみ出す向きも収まったように見えて
    // 最初の候補が採られてしまう(2026-09-24 の E2E の退行)
    let firstFitting: ConnectedPosition | null = null;
    for (const position of candidates) {
      strategy.withPositions([position]);
      overlayRef.updatePosition();
      if (!this.fitsViewport(overlayRef)) continue;
      if (!this.coversOtherControl(overlayRef)) return;
      firstFitting ??= position;
    }
    const position = firstFitting ?? candidates[0];
    strategy.withPositions([position]);
    overlayRef.updatePosition();
    if (!firstFitting) this.pushIntoPlacement(position);
  }

  /**
   * 当てた向きの吹き出しを、置き場の 4 辺の内側へずらす(CDK の押し戻しの代わり)。範囲より大きい向きは始端・上端にそろえる。
   * ずらしは向きのオフセットに足して当て直す(CDK は位置を決めたあとにオフセットを `transform` で足す)。
   */
  private pushIntoPlacement(position: ConnectedPosition): void {
    const strategy = this.positionStrategy;
    const overlayRef = this.overlayRef;
    if (!strategy || !overlayRef) return;
    const rect = overlayRef.overlayElement.getBoundingClientRect();
    const { width, height } = this.viewportSize();
    const { margin } = this.placement;
    const shift = (low: number, high: number, min: number, max: number): number =>
      low < min || high - low > max - min ? min - low : high > max ? max - high : 0;
    const dx = shift(rect.left, rect.right, margin.start, width - margin.end);
    const dy = shift(rect.top, rect.bottom, margin.top, height - margin.bottom);
    if (dx === 0 && dy === 0) return;
    strategy.withPositions([{ ...position, offsetX: (position.offsetX ?? 0) + dx, offsetY: (position.offsetY ?? 0) + dy }]);
    overlayRef.updatePosition();
  }

  /** 吹き出しの矩形が、押し戻しなしで置き場に収まっているか(既定はビューポートの余白 8px の内側)。 */
  private fitsViewport(overlayRef: OverlayRef): boolean {
    const rect = overlayRef.overlayElement.getBoundingClientRect();
    const { width, height } = this.viewportSize();
    const { margin } = this.placement;
    return (
      rect.left >= margin.start &&
      rect.top >= margin.top &&
      rect.right <= width - margin.end &&
      rect.bottom <= height - margin.bottom
    );
  }

  private viewportSize(): { width: number; height: number } {
    const view = this.document.defaultView;
    return {
      width: view?.innerWidth ?? this.document.documentElement.clientWidth,
      height: view?.innerHeight ?? this.document.documentElement.clientHeight,
    };
  }

  /**
   * 置き場を測る。境界の要素の矩形とビューポートの重なりから端の余白を引いた範囲で、境界が無い・文書に無い・幅か高さが 0 なら既定
   * (app-shell 詳細設計 §1.20.2)。最大幅は今の上限(320px とビューポートの幅から余白を引いた値)と範囲の幅の小さいほう。
   */
  private measurePlacement(): TooltipPlacement {
    const boundary = this.libTooltipBoundary();
    if (!boundary || !boundary.isConnected) return defaultPlacement();
    const rect = boundary.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return defaultPlacement();
    const { width, height } = this.viewportSize();
    const m = VIEWPORT_MARGIN;
    const margin = {
      top: Math.max(rect.top, 0) + m,
      bottom: height - Math.min(rect.bottom, height) + m,
      start: Math.max(rect.left, 0) + m,
      end: width - Math.min(rect.right, width) + m,
    };
    const rangeWidth = width - margin.start - margin.end;
    return { margin, maxWidth: Math.max(0, Math.min(BUBBLE_MAX_WIDTH, width - 2 * m, rangeWidth)) };
  }

  /** 置き場を測り直し、CDK の押し戻しの範囲と吹き出しの最大幅へ据える(出すときと文言を差し替えて置き直すとき)。 */
  private applyPlacement(): void {
    this.placement = this.measurePlacement();
    const margin: ViewportMargin = this.placement.maxWidth === null ? VIEWPORT_MARGIN : { ...this.placement.margin };
    this.positionStrategy?.withViewportMargin(margin);
    this.bubbleRef?.setInput('maxWidth', this.placement.maxWidth);
  }

  /** 吹き出しの矩形の6点のいずれかで、下にある最前面の要素が当の要素以外の操作要素か。 */
  private coversOtherControl(overlayRef: OverlayRef): boolean {
    const rect = overlayRef.overlayElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return false;
    const host = this.host.nativeElement;
    for (const fx of [0.1, 0.5, 0.9]) {
      for (const fy of [0.25, 0.75]) {
        const under = this.document
          .elementsFromPoint(rect.left + rect.width * fx, rect.top + rect.height * fy)
          .find((element) => !overlayRef.hostElement.contains(element));
        const control = under?.closest(TOOLTIP_CONTROL_SELECTOR);
        if (!control || control === host || host.contains(control) || control.contains(host)) continue;
        if (this.foreignSelector && control.closest(this.foreignSelector)) continue;
        return true;
      }
    }
    return false;
  }

  /** 点の下の最前面の要素(吹き出しを除く)。`elementFromPoint` が無い環境では null。 */
  private elementAt(x: number, y: number): Element | null {
    if (typeof this.document.elementsFromPoint !== 'function') return null;
    const host = this.overlayRef?.hostElement;
    return this.document.elementsFromPoint(x, y).find((element) => !host?.contains(element)) ?? null;
  }

  private clearTimer(kind: 'show' | 'hide' | 'touchHide'): void {
    const key = kind === 'show' ? 'showTimer' : kind === 'hide' ? 'hideTimer' : 'touchHideTimer';
    const timer = this[key];
    if (timer) clearTimeout(timer);
    this[key] = null;
  }
}

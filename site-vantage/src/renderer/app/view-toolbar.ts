// プライマリ以外の 3D 表示のペインの上部の帯(詳細設計 §58.16、機能設計 §58.14)。プライマリの帯(viewport.ts の .tools)と同じアイコン・同じ並び・同じ無効の条件・同じ見た目。
// **プライマリの帯とこの帯は、どちらかを直すときは両方を同時に直す**(片方だけ直さない。原文の試験 UT-6537 が並びをそろえて見る)。
// 状態は入力で受け、操作は出力で返す(ペインの部品が PaneView と設定へ写す)。testid はプライマリと同じ名前の前に prefix(pane-<位置>-)を付ける。右端に閉じるボタンを置く。
import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import type { PaneCrop, PaneSource, PaneViewLock } from '../../shared/bridge-api.ts';
import type { PaneDisplay, PaneDisplayPatch } from '../../shared/pane-display.ts';
import { DisplayPopover } from './display-popover.ts';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import { ORIENT_BUTTONS, type OrientButton } from '../view/cloud-preset.ts';
import { I18nService } from '../services/i18n.service.ts';
import { OrientIcon } from './orient-icon.ts';
import { ViewLockIcon } from './view-lock-icon.ts';

/** 帯の状態。 */
export interface ViewToolbarState {
  readonly source: PaneSource;
  /** パノラマへ入れるか(表示するパノラマがある)。 */
  readonly canPano: boolean;
  /** ロケーションマーカーの入切を出すか(パノラマがある)と、入っているか。 */
  readonly hasPanos: boolean;
  readonly markers: boolean;
  readonly dollhouse: boolean;
  /** オービット(押した見た目)と、押せないか。 */
  readonly orbit: boolean;
  readonly orbitDisabled: boolean;
  readonly projection: CloudProjection;
  /** そのペインのクロップの当て方(選んでいる 1 つを押した見た目にする)。 */
  readonly crop: PaneCrop;
  /** そのペインの表示設定(帯の「⋯」のパネルに出す。ロケーションマーカーの遮蔽は帯のアイコンボタン)。 */
  readonly display: PaneDisplay;
  readonly viewLock: PaneViewLock;
  /** 視点がある(サイトを開いている)。 */
  readonly ready: boolean;
  /** 閉じるボタンを出すか。 */
  readonly closable: boolean;
}

/** 帯のボタンで選べるクロップの当て方(off を除く)。 */
type CropOn = Exclude<PaneCrop, 'off'>;

export type ViewToolbarAction =
  | { readonly kind: 'source'; readonly source: PaneSource }
  | { readonly kind: 'markers' }
  | { readonly kind: 'dollhouse' }
  | { readonly kind: 'orbit' }
  | { readonly kind: 'projection' }
  | { readonly kind: 'crop'; readonly crop: PaneCrop }
  | { readonly kind: 'display'; readonly patch: PaneDisplayPatch }
  | { readonly kind: 'occlusion' }
  | { readonly kind: 'orient'; readonly button: OrientButton }
  | { readonly kind: 'lock'; readonly lock: Exclude<PaneViewLock, 'none'> }
  | { readonly kind: 'fit' }
  | { readonly kind: 'close' };

@Component({
  selector: 'sv-view-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OrientIcon, ViewLockIcon, DisplayPopover],
  template: `
    <div class="tools">
      <div class="lead">
        <!-- 点群 / パノラマの切り替え(アイコン)と、ロケーションマーカー・点群の表示の道具・クロップの当て方・表示設定の「⋯」の 1 つの組(プライマリと同じ並び。機能設計 §58.14。2026-11-07)。 -->
        <div class="modes" role="group" [attr.aria-label]="i18n.t('panoView.kindLabel')">
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-kind-cloud')" [class.on]="s().source === 'cloud'" [attr.aria-pressed]="s().source === 'cloud'" [title]="i18n.t('panoView.cloud')" [attr.aria-label]="i18n.t('panoView.cloud')" (click)="emit({ kind: 'source', source: 'cloud' })"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h.01M8.5 3h.01M12.5 5.5h.01M5.5 8.5h.01M10 8h.01M13 11.5h.01M4 12.5h.01M8 13h.01" stroke-width="2.2" /></svg></button>
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-kind-pano')" [class.on]="s().source === 'pano'" [attr.aria-pressed]="s().source === 'pano'" [disabled]="s().source !== 'pano' && !s().canPano" [title]="i18n.t('panoView.title')" [attr.aria-label]="i18n.t('panoView.pano')" (click)="emit({ kind: 'source', source: 'pano' })"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 3.8c4.3 1.7 8.5 1.7 12.8 0v8.4c-4.3-1.7-8.5-1.7-12.8 0z" /><path d="M4 10.2l2.4-2.6 1.7 1.6 1.5-1.2 2.4 2.1" /></svg></button>
        </div>
        <div class="modes cloud-tools" [attr.data-testid]="id('view-cloud-tools')" role="group" [attr.aria-label]="i18n.t('view.cloudToolsLabel')">
        @if (s().hasPanos) {
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('pano-markers-toggle')" [class.on]="s().markers" [attr.aria-pressed]="s().markers" [title]="i18n.t(s().markers ? 'panoView.markersOnTitle' : 'panoView.markersOffTitle')" [attr.aria-label]="i18n.t('panoView.markers')" (click)="emit({ kind: 'markers' })">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <ellipse cx="8" cy="12" rx="6.3" ry="2.3" />
              <path d="M6.6 4.2h2.8l.6 1h1.5a.8.8 0 0 1 .8.8v3.4a.8.8 0 0 1-.8.8H4.5a.8.8 0 0 1-.8-.8V6a.8.8 0 0 1 .8-.8H6z" />
              <circle cx="8" cy="7.6" r="1.3" />
              @if (!s().markers) {
                <path class="slash" d="M2.5 2.5l11 11" />
              }
            </svg>
          </button>
          <!-- 遮蔽されたロケーションマーカーを非表示(機能設計 §20.5.12。2026-11-07 ユーザー指示で表示設定のパネルから帯のアイコンボタンにした)。壁の後ろに隠れた印。 -->
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('pano-markers-occlusion')" [class.on]="s().display.markerOcclusion" [attr.aria-pressed]="s().display.markerOcclusion" [disabled]="!s().markers" [title]="i18n.t('settings.markerOcclusionTitle')" [attr.aria-label]="i18n.t('settings.markerOcclusion')" (click)="emit({ kind: 'occlusion' })">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M1.5 2.5h5.5v11H1.5z" />
              <path d="M7 12.2c.6 1.2 2.7 2.1 5.3 2.1 1 0 1.9-.1 2.7-.4" />
              <path d="M9.4 5.2h.6l.6 1h1.5a.8.8 0 0 1 .8.8v3.4a.8.8 0 0 1-.8.8H9.4" />
            </svg>
          </button>
        }
          @if (s().source === 'cloud') {
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-dollhouse-toggle')" [class.on]="s().dollhouse" [attr.aria-pressed]="s().dollhouse" [disabled]="!s().ready || s().viewLock !== 'none'" [title]="i18n.t('view.dollhouse')" [attr.aria-label]="i18n.t('view.dollhouse')" (click)="emit({ kind: 'dollhouse' })">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 10l6 3 6-3-6-3z" />
              <path d="M2 10V5l6-3v5M8 2l6 3v5" />
              <path d="M5 8.5v3" />
            </svg>
          </button>
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-orbit')" [class.on]="s().orbit" [attr.aria-pressed]="s().orbit" [disabled]="!s().ready || s().viewLock !== 'none' || s().orbitDisabled" [title]="i18n.t('view.orbit')" [attr.aria-label]="i18n.t('view.orbit')" (click)="emit({ kind: 'orbit' })">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <ellipse cx="8" cy="8" rx="6.6" ry="2.9" transform="rotate(-20 8 8)" />
              <circle class="dot" cx="8" cy="8" r="1.3" />
              <circle class="dot" cx="13.6" cy="5.6" r="1.2" />
            </svg>
          </button>
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-projection')" [class.on]="s().projection === 'ortho'" [attr.aria-pressed]="s().projection === 'ortho'" [disabled]="!s().ready" [title]="i18n.t('view.projectionTitle')" [attr.aria-label]="i18n.t('view.projectionTitle')" (click)="emit({ kind: 'projection' })">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2 5.5h8.5V14H2z" />
              <path d="M2 5.5 5.5 2H14v8.5L10.5 14M10.5 5.5 14 2" />
            </svg>
          </button>
            <!-- クロップの当て方(機能設計 §58.14・§58.13)。プライマリの入切のボタンの代わりに独立・連動の 2 つのトグルで選び、押している方をもう一度押すとクロップなし(2026-11-07 ユーザー指示。「なし」のボタンは置かない)。 -->
          @for (c of cropModes; track c) {
            <button type="button" class="btn icon-toggle crop-mode" [attr.data-testid]="id('view-crop-' + c)" [class.on]="s().crop === c" [attr.aria-pressed]="s().crop === c" [disabled]="!s().ready" [title]="i18n.t('layout.crop.' + c)" [attr.aria-label]="i18n.t('layout.crop.' + c)" (click)="emit({ kind: 'crop', crop: s().crop === c ? 'off' : c })">
              <!-- 切り抜きの枠と、独立 = 中の小さな箱・連動 = 中の鎖(2026-11-07 ユーザー指示でアイコンにした)。 -->
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5v10h10" /><path d="M1.5 4.5h10v10" /><path [attr.d]="cropIcons[c]" /></svg>
            </button>
          }
            <button type="button" class="btn icon-btn" [attr.data-testid]="id('view-display-menu')" data-display-toggle [class.on]="displayOpen()" [attr.aria-expanded]="displayOpen()" [title]="i18n.t('view.displayMenu')" [attr.aria-label]="i18n.t('view.displayMenu')" (click)="displayOpen.set(!displayOpen())">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2.2" /></svg>
            </button>
          }
          @if (displayOpen() && s().source === 'cloud') {
            <sv-display-popover [prefix]="prefix()" [display]="s().display" (displayChange)="emit({ kind: 'display', patch: $event })" (closed)="displayOpen.set(false)" />
          }
        </div>
      </div>
      @if (s().source === 'cloud') {
        <div class="modes orient" role="group" [attr.aria-label]="i18n.t('view.orientLabel')">
          @for (b of orientButtons; track b) {
            <button type="button" class="btn orient-btn" [attr.data-testid]="id('view-orient-' + b)" [disabled]="!s().ready || s().viewLock !== 'none'" [title]="i18n.t(orientKey[b])" [attr.aria-label]="i18n.t(orientKey[b])" (click)="emit({ kind: 'orient', button: b })"><sv-orient-icon [name]="b" /></button>
          }
        </div>
        <div class="modes view-lock" [attr.data-testid]="id('view-lock')" role="group" [attr.aria-label]="i18n.t('view.lockLabel')">
          @for (b of lockButtons; track b) {
            <button type="button" class="btn icon-toggle lock-btn" [attr.data-testid]="id('view-lock-' + b)" [class.on]="s().viewLock === b" [attr.aria-pressed]="s().viewLock === b" [disabled]="!s().ready" [title]="i18n.t(lockKey[b])" [attr.aria-label]="i18n.t(lockKey[b])" (click)="emit({ kind: 'lock', lock: b })"><sv-view-lock-icon [name]="b" /></button>
          }
        </div>
      }
      @if (s().source === 'cloud') {
        <button type="button" class="btn icon-btn" [attr.data-testid]="id('view-fit')" [title]="i18n.t('view.fit')" [attr.aria-label]="i18n.t('view.fit')" (click)="emit({ kind: 'fit' })">
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5" />
            <path d="M6 6h4v4H6z" />
          </svg>
        </button>
      }
      @if (s().closable) {
        <button type="button" class="btn icon-btn close-btn" [attr.data-testid]="'pane-close-' + slot()" [title]="i18n.t('layout.closePane')" [attr.aria-label]="i18n.t('layout.closePane')" (click)="emit({ kind: 'close' })">
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      }
    </div>
  `,
  styles: `
    .tools { position: absolute; top: 8px; left: 48px; right: 8px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 8px; pointer-events: none; z-index: 1; }
    .tools > * { pointer-events: auto; }
    .lead { display: flex; gap: 8px; margin-right: auto; pointer-events: none; }
    .lead > * { pointer-events: auto; }
    .modes { display: flex; }
    .cloud-tools { position: relative; }
    .modes .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .modes .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .modes .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .orient .btn:not(:first-child), .cloud-tools .btn:not(:first-child), .crop-modes .btn:not(:first-child), .view-lock .btn:not(:first-child) { margin-left: -1px; }
    .orient .btn:not(:first-child):not(:last-child), .cloud-tools .btn:not(:first-child):not(:last-child), .crop-modes .btn:not(:first-child):not(:last-child), .view-lock .btn:not(:first-child):not(:last-child) { border-radius: 0; }
    .icon-toggle svg .dot { fill: currentColor; stroke: none; }
    .orient-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 5px; }
    .icon-toggle.lock-btn { padding: 0 5px; }
    .icon-toggle, .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    /* 帯のボタンはペインのメニュー(.menu-btn)と同じ 32 × 30 px。文字のボタンが無くなって組の高さが絵柄の 18 px に縮まないよう固定する(2026-11-07)。 */
    .tools .btn { box-sizing: border-box; height: 30px; min-width: 32px; }
    .icon-toggle svg, .icon-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .icon-toggle:not(.on) { opacity: 0.75; }
    .icon-toggle.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .tools .btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    .close-btn { margin-left: 0; }
  `,
})
export class ViewToolbar {
  /** 帯に置くクロップの当て方(off は置かず、押している方をもう一度押して off にする)。 */
  protected readonly cropModes: readonly CropOn[] = ['own', 'linked'];
  /** クロップの当て方の絵柄(枠に重ねる部分)。 */
  protected readonly cropIcons: Readonly<Record<CropOn, string>> = { own: 'M6.5 6.5h3v3h-3z', linked: 'M6 9.5h1.5a1.5 1.5 0 0 0 0-3H7M10 6.5H8.5a1.5 1.5 0 0 0 0 3H9M7 8h2' };
  protected readonly displayOpen = signal(false);
  protected readonly i18n = inject(I18nService);
  /** testid の前置き(pane-<位置>-)。 */
  readonly prefix = input.required<string>();
  readonly slot = input.required<string>();
  readonly s = input.required<ViewToolbarState>({ alias: 'state' });
  readonly action = output<ViewToolbarAction>();
  protected readonly orientButtons = ORIENT_BUTTONS;
  protected readonly orientKey: Readonly<Record<OrientButton, string>> = { top: 'view.orientTop', bottom: 'view.orientBottom', side: 'view.orientSide', bird: 'view.orientBird' };
  protected readonly lockButtons = ['top', 'bottom', 'side'] as const;
  protected readonly lockKey: Readonly<Record<'top' | 'bottom' | 'side', string>> = { top: 'view.lockTop', bottom: 'view.lockBottom', side: 'view.lockSide' };

  protected id(name: string): string {
    return this.prefix() + name;
  }

  protected emit(a: ViewToolbarAction): void {
    this.action.emit(a);
  }
}

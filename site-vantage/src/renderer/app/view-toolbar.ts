// プライマリ以外の 3D 表示のペインの上部の帯(詳細設計 §58.16、機能設計 §58.14)。プライマリの帯(viewport.ts の .tools)と同じアイコン・同じ並び・同じ無効の条件・同じ見た目。
// **プライマリの帯とこの帯は、どちらかを直すときは両方を同時に直す**(片方だけ直さない。原文の試験 UT-6537 が並びをそろえて見る)。
// 状態は入力で受け、操作は出力で返す(ペインの部品が PaneView と設定へ写す)。testid はプライマリと同じ名前の前に prefix(pane-<位置>-)を付ける。右端に閉じるボタンを置く。
import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import type { PaneCrop, PaneSource, PaneViewLock } from '../../shared/bridge-api.ts';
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
  readonly viewLock: PaneViewLock;
  /** 視点がある(サイトを開いている)。 */
  readonly ready: boolean;
  /** 閉じるボタンを出すか。 */
  readonly closable: boolean;
}

export type ViewToolbarAction =
  | { readonly kind: 'source'; readonly source: PaneSource }
  | { readonly kind: 'markers' }
  | { readonly kind: 'dollhouse' }
  | { readonly kind: 'orbit' }
  | { readonly kind: 'projection' }
  | { readonly kind: 'crop'; readonly crop: PaneCrop }
  | { readonly kind: 'orient'; readonly button: OrientButton }
  | { readonly kind: 'lock'; readonly lock: Exclude<PaneViewLock, 'none'> }
  | { readonly kind: 'fit' }
  | { readonly kind: 'close' };

@Component({
  selector: 'sv-view-toolbar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OrientIcon, ViewLockIcon],
  template: `
    <div class="tools">
      <div class="lead">
        <div class="modes" role="group" [attr.aria-label]="i18n.t('panoView.kindLabel')">
          <button type="button" class="btn" [attr.data-testid]="id('view-kind-cloud')" [class.on]="s().source === 'cloud'" [attr.aria-pressed]="s().source === 'cloud'" (click)="emit({ kind: 'source', source: 'cloud' })">{{ i18n.t('panoView.cloud') }}</button>
          <button type="button" class="btn" [attr.data-testid]="id('view-kind-pano')" [class.on]="s().source === 'pano'" [attr.aria-pressed]="s().source === 'pano'" [disabled]="s().source !== 'pano' && !s().canPano" [title]="i18n.t('panoView.title')" (click)="emit({ kind: 'source', source: 'pano' })">{{ i18n.t('panoView.pano') }}</button>
        </div>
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
        }
      </div>
      @if (s().source === 'cloud') {
        <div class="modes cloud-tools" [attr.data-testid]="id('view-cloud-tools')" role="group" [attr.aria-label]="i18n.t('view.cloudToolsLabel')">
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
        </div>
        <!-- クロップの当て方(機能設計 §58.14・§58.13)。プライマリの入切のボタンの代わりに 3 つから選ぶ(2026-11-07)。 -->
        <div class="modes crop-modes" [attr.data-testid]="id('view-crop-modes')" role="group" [attr.aria-label]="i18n.t('view.cropModeLabel')">
          @for (c of cropModes; track c) {
            <button type="button" class="btn crop-mode" [attr.data-testid]="id('view-crop-' + c)" [class.on]="s().crop === c" [attr.aria-pressed]="s().crop === c" [disabled]="!s().ready" [title]="i18n.t('layout.crop.' + c)" [attr.aria-label]="i18n.t('layout.crop.' + c)" (click)="emit({ kind: 'crop', crop: c })">{{ i18n.t('view.cropMode.' + c) }}</button>
          }
        </div>
      }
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
    .tools { position: absolute; top: 8px; left: 40px; right: 8px; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 8px; pointer-events: none; z-index: 1; }
    .tools > * { pointer-events: auto; }
    .lead { display: flex; gap: 8px; margin-right: auto; pointer-events: none; }
    .lead > * { pointer-events: auto; }
    .modes { display: flex; }
    .modes .btn:first-child { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .modes .btn:last-child { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .modes .btn.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .orient .btn:not(:first-child), .cloud-tools .btn:not(:first-child), .crop-modes .btn:not(:first-child), .view-lock .btn:not(:first-child) { margin-left: -1px; }
    .orient .btn:not(:first-child):not(:last-child), .cloud-tools .btn:not(:first-child):not(:last-child), .crop-modes .btn:not(:first-child):not(:last-child), .view-lock .btn:not(:first-child):not(:last-child) { border-radius: 0; }
    .icon-toggle svg .dot { fill: currentColor; stroke: none; }
    .orient-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 5px; }
    .icon-toggle.lock-btn { padding: 0 5px; }
    .icon-toggle, .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    .icon-toggle svg, .icon-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .icon-toggle:not(.on) { opacity: 0.75; }
    .icon-toggle.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .tools .btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    .close-btn { margin-left: 0; }
  `,
})
export class ViewToolbar {
  protected readonly cropModes: readonly PaneCrop[] = ['off', 'own', 'linked'];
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

// プライマリ以外の 3D 表示のペインの上部の帯(詳細設計 §58.16、機能設計 §58.14)。プライマリの帯(viewport.ts の .tools)と同じアイコン・同じ並び・同じ無効の条件・同じ見た目。
// **プライマリの帯とこの帯は、どちらかを直すときは両方を同時に直す**(片方だけ直さない。原文の試験 UT-6537 が並びをそろえて見る)。
// 状態は入力で受け、操作は出力で返す(ペインの部品が PaneView と設定へ写す)。testid はプライマリと同じ名前の前に prefix(pane-<位置>-)を付ける。右端に閉じるボタンを置く。
import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import type { PaneCrop, PaneSource, PaneViewLock } from '../../shared/bridge-api.ts';
import type { PaneDisplay, PaneDisplayPatch } from '../../shared/pane-display.ts';
import { DisplayPopover } from './display-popover.ts';
import { PanoAdjustPopover } from './pano-adjust-popover.ts';
import { CropPopover } from './crop-popover.ts';
import type { PaneSlot } from '../../shared/center-layout.ts';
import type { CloudProjection } from '../../shared/cloud-display.ts';
import type { OrientButton } from '../view/cloud-preset.ts';
import { CloudOverlapService } from '../services/cloud-overlap.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ViewOpsMenu, parseViewOp, viewOpsPairs, type ViewOpsContent } from './view-ops-menu.ts';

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
  /** そのペインのクロップの当て方(off 以外で帯のクロップの主ボタンを押した見た目にする)。 */
  readonly crop: PaneCrop;
  /** プライマリがクロップ中か(主ボタンで入れるときの当て方を決める。機能設計 §9.14.6)。 */
  readonly primaryCrop: boolean;
  /** そのペインの表示設定(帯の点群の副ボタン ▾ のパネルに出す。ロケーションマーカーの遮蔽は帯のアイコンボタン)。 */
  readonly display: PaneDisplay;
  readonly viewLock: PaneViewLock;
  /** 視点がある(サイトを開いている)。 */
  readonly ready: boolean;
  /** 閉じるボタンを出すか。 */
  readonly closable: boolean;
}

/** 帯のクロップの主ボタンを押した後の当て方(切っていれば入れ、入っていれば切る。入れるときはプライマリがクロップ中なら linked、でなければ own)。 */
export function paneCropToggled(crop: PaneCrop, primaryCrop: boolean): PaneCrop {
  if (crop !== 'off') return 'off';
  return primaryCrop ? 'linked' : 'own';
}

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
  imports: [ViewOpsMenu, DisplayPopover, PanoAdjustPopover, CropPopover],
  template: `
    <div class="tools">
      <div class="lead">
        <!-- パノラマ / 点群の切り替え(アイコン。パノラマが先。2026-11-07 ユーザー指示)とそれぞれの設定の副ボタン(▾)、ロケーションマーカーの組(プライマリと同じ並び。機能設計 §58.14・§68.2。2026-11-07)。 -->
        <div class="modes kind" role="group" [attr.aria-label]="i18n.t('panoView.kindLabel')">
          <div class="split">
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-kind-pano')" [class.on]="s().source === 'pano'" [attr.aria-pressed]="s().source === 'pano'" [disabled]="s().source !== 'pano' && !s().canPano" [title]="i18n.t('panoView.title')" [attr.aria-label]="i18n.t('panoView.pano')" (click)="emit({ kind: 'source', source: 'pano' })"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.6 3.8c4.3 1.7 8.5 1.7 12.8 0v8.4c-4.3-1.7-8.5-1.7-12.8 0z" /><path d="M4 10.2l2.4-2.6 1.7 1.6 1.5-1.2 2.4 2.1" /></svg></button>
            <!-- 画質調整の副ボタン(値はアプリ全体で 1 組。プライマリと同じパネル)。主ボタンが ON(パノラマの表示)のときだけ押せ、色も主ボタンと同じ(2026-11-07 ユーザー指示)。 -->
            <button type="button" class="btn caret" [attr.data-testid]="id('view-kind-pano-settings')" data-pano-adjust-toggle aria-haspopup="dialog" [class.on]="s().source === 'pano'" [class.open]="panoAdjustOpen() && s().source === 'pano'" [attr.aria-expanded]="panoAdjustOpen() && s().source === 'pano'" [disabled]="s().source !== 'pano'" [title]="i18n.t('panoAdjust.panelTitle')" [attr.aria-label]="i18n.t('panoAdjust.panelTitle')" (click)="panoAdjustOpen.set(!panoAdjustOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
            @if (panoAdjustOpen() && s().source === 'pano') {
              <sv-pano-adjust-popover [prefix]="prefix()" (closed)="panoAdjustOpen.set(false)" />
            }
          </div>
          <div class="split">
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-kind-cloud')" [class.on]="s().source === 'cloud'" [attr.aria-pressed]="s().source === 'cloud'" [title]="i18n.t('panoView.cloud')" [attr.aria-label]="i18n.t('panoView.cloud')" (click)="emit({ kind: 'source', source: 'cloud' })"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 4.5h.01M8.5 3h.01M12.5 5.5h.01M5.5 8.5h.01M10 8h.01M13 11.5h.01M4 12.5h.01M8 13h.01" stroke-width="2.2" /></svg></button>
            <!-- 表示設定の副ボタン。ドールハウス表示の入切はこのパネルのエッジの強調の上の行(プライマリと同じ。2026-11-07 ユーザー指示)。点群の表示の間だけ押せる。 -->
            <button type="button" class="btn caret" [attr.data-testid]="id('view-kind-cloud-settings')" data-display-toggle aria-haspopup="dialog" [class.on]="s().source === 'cloud'" [class.open]="displayOpen() && s().source === 'cloud'" [attr.aria-expanded]="displayOpen() && s().source === 'cloud'" [disabled]="s().source !== 'cloud'" [title]="i18n.t('view.displayMenu')" [attr.aria-label]="i18n.t('view.displayMenu')" (click)="displayOpen.set(!displayOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
            @if (displayOpen() && s().source === 'cloud') {
              <sv-display-popover [prefix]="prefix()" [display]="s().display" [dollhouse]="dollhouseRow()" [overlap]="overlap.row()" (displayChange)="emit({ kind: 'display', patch: $event })" (dollhouseChange)="onDollhouse($event)" (overlapChange)="overlap.setEnabled($event)" (closed)="displayOpen.set(false)" />
            }
          </div>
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
        </div>
      </div>
      <!-- クロップの入切と設定の副ボタン(プライマリと同じ塊。機能設計 §9.14.1・§9.14.6)。主ボタンはこのペインのクロップの入切で、▾ のパネルで当て方(自分の箱・プライマリと同じ箱)を選ぶ。 -->
      @if (s().source === 'cloud') {
        <div class="split crop" role="group" [attr.aria-label]="i18n.t('settings.crop')">
          <button type="button" class="btn icon-toggle" [attr.data-testid]="id('view-crop')" [class.on]="s().crop !== 'off'" [attr.aria-pressed]="s().crop !== 'off'" [disabled]="!s().ready" [title]="i18n.t('settings.cropTitle')" [attr.aria-label]="i18n.t('settings.crop')" (click)="toggleCrop()"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 1.5v10h10" /><path d="M1.5 4.5h10v10" /></svg></button>
          <button type="button" class="btn caret" [attr.data-testid]="id('view-crop-settings')" data-crop-toggle aria-haspopup="dialog" [class.on]="s().crop !== 'off'" [class.open]="cropOpen() && s().crop !== 'off'" [attr.aria-expanded]="cropOpen() && s().crop !== 'off'" [disabled]="s().crop === 'off'" [title]="i18n.t('cropMode.panelTitle')" [attr.aria-label]="i18n.t('cropMode.panelTitle')" (click)="cropOpen.set(!cropOpen())"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5 2.5-2.5" /></svg></button>
          @if (cropOpen() && s().crop !== 'off') {
            <sv-crop-popover [prefix]="prefix()" [slot]="paneSlot()" [paneCrop]="s().crop" (apply)="emit({ kind: 'crop', crop: $event })" (closed)="cropOpen.set(false)" />
          }
        </div>
      }
      <!-- 視点の操作(プライマリと同じボタンとパネル。機能設計 §58.15)。 -->
      @if (s().source === 'cloud') {
        <sv-view-ops-menu [prefix]="prefix()" [lock]="s().viewLock" [ops]="viewOps()" (chosen)="viewOp($event)" />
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
    /* 主ボタンと設定の副ボタン(▾)の組(プライマリと同じ。機能設計 §68.2)。 */
    /* パノラマと点群の 2 つの塊を 1 つのグループボタンにつなぐ(隙間なし・枠を 1 px 重ね・外側の角だけ丸める。2026-11-07 ユーザー指示)。 */
    .kind { gap: 0; }
    .kind .split + .split { margin-left: -1px; }
    .kind .split:first-child .caret { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .kind .split:last-child .icon-toggle { border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .split { position: relative; display: flex; }
    .split .caret { margin-left: -1px; border-top-left-radius: 0; border-bottom-left-radius: 0; }
    .crop .icon-toggle { border-top-right-radius: 0; border-bottom-right-radius: 0; }
    .cloud-tools .btn:not(:first-child) { margin-left: -1px; }
    .cloud-tools .btn:not(:first-child):not(:last-child) { border-radius: 0; }
    .icon-toggle, .icon-btn { display: inline-flex; align-items: center; justify-content: center; padding: 0 6px; }
    /* 帯のボタンはペインのメニュー(.menu-btn)と同じ 32 × 30 px。文字のボタンが無くなって組の高さが絵柄の 18 px に縮まないよう固定する(2026-11-07)。 */
    .tools .btn { box-sizing: border-box; height: 30px; min-width: 32px; }
    .tools .caret { display: inline-flex; align-items: center; justify-content: center; min-width: 16px; width: 16px; padding: 0; }
    .caret svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .caret:not(.on) { opacity: 0.75; }
    .caret.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .caret.on.open { filter: brightness(0.88); }
    .icon-toggle svg, .icon-btn svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .icon-toggle:not(.on) { opacity: 0.75; }
    .icon-toggle.on { color: var(--on-emphasis); background: var(--accent); border-color: var(--accent); }
    .tools .btn.on:hover:not([aria-disabled='true']) { background: var(--accent); }
    .close-btn { margin-left: 0; }
  `,
})
export class ViewToolbar {
  /** クロップの設定のパネルの開閉(機能設計 §9.14.1)。 */
  protected readonly cropOpen = signal(false);
  protected readonly displayOpen = signal(false);
  /** 画質調整のパネルの開閉(機能設計 §68.2)。 */
  protected readonly panoAdjustOpen = signal(false);

  /** 開いているポップオーバー(表示設定・画質調整)を閉じる。ペインが canvas の押下を止めて外クリックの受けへ届かないときに呼ぶ(詳細設計 §68.10)。 */
  closePopovers(): void {
    this.displayOpen.set(false);
    this.panoAdjustOpen.set(false);
  }
  /** パノラマの主ボタン(と副ボタン)が押せないか。 */
  protected readonly panoDisabled = computed(() => this.s().source !== 'pano' && !this.s().canPano);
  protected readonly i18n = inject(I18nService);
  /** 重なりの整理(アプリ全体で 1 つの設定なので、ペインの状態でなくサービスの行をそのまま渡す。詳細設計 §74.5.2)。 */
  protected readonly overlap = inject(CloudOverlapService);
  /** testid の前置き(pane-<位置>-)。 */
  readonly prefix = input.required<string>();
  readonly slot = input.required<string>();
  readonly s = input.required<ViewToolbarState>({ alias: 'state' });
  readonly action = output<ViewToolbarAction>();
  /** 「視点の操作」のパネルの中身(プライマリと同じ形: カメラの段と、向きと鍵の組。押せる条件は今までの帯のボタンと同じ。詳細設計 §58.17.5)。 */
  protected readonly viewOps = computed<ViewOpsContent>(() => {
    const s = this.s();
    const lock = s.viewLock;
    return {
      camera: [
        { id: 'view-orbit', label: 'view.orbit', title: 'view.orbit', icon: 'orbit', on: s.orbit, disabled: !s.ready || lock !== 'none' || s.orbitDisabled },
        { id: 'view-projection', label: 'view.ops.ortho', title: 'view.projectionTitle', icon: 'projection', on: s.projection === 'ortho', disabled: !s.ready },
      ],
      pairs: viewOpsPairs(lock, !s.ready || lock !== 'none', !s.ready),
    };
  });
  /** 表示設定のパネルのドールハウス表示の行(このペインの view.dollhouse。固定の間は押せない)。 */
  protected readonly dollhouseRow = computed(() => ({ on: this.s().dollhouse, disabled: !this.s().ready || this.s().viewLock !== 'none' }));

  constructor() {
    // このペインのクロップを切ったら設定のパネルも閉じる(詳細設計 §10.15.5)。
    effect(() => {
      if (this.s().crop === 'off') untracked(() => this.cropOpen.set(false));
    });
  }

  protected id(name: string): string {
    return this.prefix() + name;
  }

  /** パネルの選択肢を押した(今までの帯のボタンと同じ操作を出す)。 */
  protected viewOp(id: string): void {
    const op = parseViewOp(id);
    if (op.kind === 'orient') this.emit({ kind: 'orient', button: op.orient });
    else if (op.kind === 'lock') this.emit({ kind: 'lock', lock: op.lock });
    else if (id === 'view-orbit') this.emit({ kind: 'orbit' });
    else if (id === 'view-projection') this.emit({ kind: 'projection' });
  }

  /** ポップオーバーへ渡すペインの位置。 */
  protected paneSlot(): PaneSlot {
    return this.slot() as PaneSlot;
  }

  /** 帯のクロップの主ボタン: 切っていれば入れ(プライマリがクロップ中なら linked、でなければ own)、入っていれば切る(機能設計 §9.14.6)。 */
  protected toggleCrop(): void {
    this.emit({ kind: 'crop', crop: paneCropToggled(this.s().crop, this.s().primaryCrop) });
  }

  /** 表示設定のパネルのドールハウス表示の行(今と違うときだけ入切の操作を出す)。 */
  protected onDollhouse(on: boolean): void {
    if (on !== this.s().dollhouse) this.emit({ kind: 'dollhouse' });
  }

  protected emit(a: ViewToolbarAction): void {
    this.action.emit(a);
  }
}

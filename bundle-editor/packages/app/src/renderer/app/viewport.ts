// 中央のビュー(機能設計 §2.9〜§2.12)。three.js のビューと、その上の文言(状態・段・点群の設定・マーカーの吹き出し)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { AppInfoService } from '../services/app-info.service.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { CLOUD_DEPTH, CLOUD_MIN_NODE_PIXELS, CLOUD_RANGE, CloudSettings, POINT_TRANSPARENCY, budgetLabel, parseQualityValue } from '../services/cloud-settings.service.ts';
import { StrengthInput } from './strength-input.ts';
import { BackgroundColorButton } from './background-color-button.ts';
import { CLOUD_BACKGROUND_DEFAULT } from '../services/view-background.ts';
import { CloudOverlapService } from '../services/cloud-overlap.service.ts';
import { ViewBackgroundService } from '../services/view-background.service.ts';
import { DatasetStyleService } from '../services/dataset-style.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { FloorService } from '../services/floor.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { ViewController } from '../view/view-controller.ts';
import { ViewEngine } from '../view/view-engine.ts';
import { NumberLabelLayer } from '../view/number-label-layer.ts';
import { normalizeVolume } from '@bundle-editor/core/geometry';
import { formatDeg, formatZoom } from '../view/equirect-plane.ts';
import { CLOUD_PREVIEW_SINK, PREVIEW_SINK } from '../app.config.ts';
import type { DragValueLabel } from '../edit/edit-look.ts';
import { findMask } from '../edit/mask-ops.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { OverlayService } from '../services/overlay.service.ts';
import { PreviewService } from '../services/preview.service.ts';
import { CloudPreviewService } from '../services/cloud-preview.service.ts';
import type { HighlightRequest, HighlightResponse } from '../view/highlight-core.ts';
import { EditToolbar } from './edit-toolbar.ts';
import { CloudViewService } from '../services/cloud-view.service.ts';
import { BarIcon } from './bar-icon.ts';
import { ViewBar } from './view-bar.ts';
import { EditViewRef } from './edit-view-ref.ts';
import { BusyClock } from './busy-clock.ts';

@Component({
  selector: 'be-viewport',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BarIcon, EditToolbar, ViewBar, StrengthInput, BackgroundColorButton],
  template: `
    <canvas #canvas data-testid="view-canvas"></canvas>
    <!-- 点群表示のパノラマの番号(ビューの上の canvas 2D。ポインタは下の canvas が受ける。詳細設計 §4.37)。 -->
    <canvas #labels class="labels" data-testid="number-labels"></canvas>
    <!-- ビューの上端の行(詳細設計 §1.31)。bundle を開く前も表示の切り替えは押せない形で出す(機能設計 §2.7)。 -->
    <be-view-bar>
      @if (session.summary() !== null && nav.mode() === 'pano') {
        <!-- パノラマ表示の中の見せ方の切り替えとパノラマの名前(機能設計 §2.28.1)。 -->
        <div class="pano-head" data-testid="pano-view-switch">
          <span class="seg">
            <button data-testid="pano-view-normal" [class.active]="nav.panoView() === 'normal'" (click)="nav.setPanoView('normal')">{{ i18n.t('view.panoViewNormal') }}</button>
            <button data-testid="pano-view-equirect" [class.active]="nav.panoView() === 'equirect'" (click)="nav.setPanoView('equirect')">{{ i18n.t('view.panoViewEquirect') }}</button>
          </span>
        </div>
      }
      <!-- 上端の行の一番右の歯車と、縦に並べた点群の表示設定(機能設計 §2.6.1)。描いている点数は画面に出さず、試験のために testid だけ残す。 -->
      <div class="display" beViewEnd>
        @if (session.summary() !== null && nav.mode() === 'pano' && panoName(); as n) {
          <span class="pano-name" data-testid="pano-name">{{ n }}</span>
        }
        @if (session.summary() !== null && nav.mode() === 'cloud') {
          <span hidden data-testid="cloud-counts">{{ i18n.t('cloud.counts', { drawn: settings.drawn().toLocaleString(), budget: settings.budget().toLocaleString() }) }}</span>
          <button type="button" class="display-toggle" data-testid="cloud-display-toggle" [class.on]="displaySettingsOpen()" [attr.aria-expanded]="displaySettingsOpen()" [title]="i18n.t('cloud.displaySettings')" [attr.aria-label]="i18n.t('cloud.displaySettings')" (click)="displaySettingsOpen.set(!displaySettingsOpen())"><be-bar-icon name="settings" /></button>
          @if (displaySettingsOpen()) {
            <div class="display-panel" data-testid="cloud-display-panel">
                <label>{{ i18n.t('cloud.color') }}
                  <select data-testid="cloud-color-mode" (change)="setColorMode($event)">
                    @for (m of settings.pointColorModes; track m) {
                      <option [value]="m" [selected]="m === settings.colorMode()">{{ i18n.t(m === 'rgb' ? 'cloud.colorRgb' : 'cloud.colorDataset') }}</option>
                    }
                  </select>
                </label>
                <label class="check"><input type="checkbox" data-testid="cloud-edl" [checked]="settings.edl()" (change)="setEdl($event)" />{{ i18n.t('cloud.edl') }}</label>
                <label class="check"><input type="checkbox" data-testid="cloud-overlap-winner" [checked]="overlap.enabled()" (change)="setOverlap($event)" />{{ i18n.t('cloud.overlapWinner') }}</label>
                @if (overlap.progress(); as p) {
                  <small data-testid="cloud-overlap-progress">{{ i18n.t('cloud.overlapProgress', { current: p.done + 1, total: p.total }) }}</small>
                }
                <label>{{ i18n.t('cloud.pointSize') }}
                  <select data-testid="cloud-point-size-mode" (change)="setSizeMode($event)">
                    @for (m of settings.pointSizeModes; track m) {
                      <option [value]="m" [selected]="m === settings.sizeMode()">{{ i18n.t(m === 'fixed' ? 'cloud.sizeFixed' : 'cloud.sizeAttenuated') }}</option>
                    }
                  </select>
                  @if (settings.sizeMode() === 'fixed') {
                    <select data-testid="cloud-point-size" [value]="settings.pointSize()" (change)="setPointSize($event)">
                      @for (s of settings.pointSizeOptions; track s) {
                        <option [value]="s" [selected]="s === settings.pointSize()">{{ i18n.t('cloud.pointSizeOption', { size: s }) }}</option>
                      }
                    </select>
                  }
                </label>
                <label>{{ i18n.t('cloud.pointTransparency') }}
                  <be-strength-input testId="cloud-point-transparency" [value]="settings.pointTransparency()" [min]="transparency.min" [max]="transparency.max" [step]="transparency.step" [parse]="parseTransparency" (committed)="settings.setPointTransparency($event)" />
                </label>
                <label>{{ i18n.t('cloud.markerOcclusion') }}
                  <select data-testid="cloud-marker-occlusion" (change)="setMarkerOcclusion($event)">
                    @for (m of settings.markerOcclusionModes; track m) {
                      <option [value]="m" [selected]="m === settings.markerOcclusion()">{{ i18n.t(m === 'occluded' ? 'cloud.markerOccluded' : 'cloud.markerUnoccluded') }}</option>
                    }
                  </select>
                </label>
                <span class="background">{{ i18n.t('background.label') }}
                  <be-background-color-button testId="cloud-background" [color]="background.cloud()" [defaultColor]="cloudBackgroundDefault" (changed)="background.setCloud($event)" />
                </span>
                <label>{{ i18n.t('cloud.quality') }}
                  <select data-testid="cloud-quality-preset" (change)="setQualityPreset($event)">
                    @for (p of settings.qualityPresetIds; track p) {
                      <option [value]="p" [selected]="p === settings.qualityPreset()">{{ i18n.t('cloud.qualityPreset.' + p) }}</option>
                    }
                    @if (settings.qualityPreset() === 'custom') {
                      <option value="custom" disabled selected>{{ i18n.t('cloud.qualityPreset.custom') }}</option>
                    }
                  </select>
                </label>
                <label>{{ i18n.t('cloud.budget') }}
                  <select data-testid="cloud-budget" (change)="setBudget($event)">
                    @for (b of settings.budgetOptions; track b) {
                      <option [value]="b" [selected]="b === settings.budget()">{{ i18n.t(budgetLabel(b).key, { count: budgetLabel(b).count }) }}</option>
                    }
                  </select>
                </label>
                <button data-testid="cloud-quality-more" [attr.aria-expanded]="qualityOpen()" (click)="qualityOpen.set(!qualityOpen())">{{ i18n.t('cloud.qualityMore') }}</button>
                @if (qualityOpen()) {
                  <div class="quality" data-testid="cloud-quality-panel">
                    <label><span class="name">{{ i18n.t('cloud.qualityRange') }}</span>
                      <be-strength-input testId="cloud-quality-range" [value]="settings.range()" [min]="qualityRange.min" [max]="qualityRange.max" [step]="qualityRange.step" [parse]="parseRange" (committed)="settings.setRange($event)" />
                    </label>
                    <label><span class="name">{{ i18n.t('cloud.qualityDepth') }}</span>
                      <be-strength-input testId="cloud-quality-depth" [value]="settings.maxDepth()" [min]="qualityDepth.min" [max]="qualityDepth.max" [step]="qualityDepth.step" [parse]="parseDepth" (committed)="settings.setMaxDepth($event)" />
                    </label>
                    <label><span class="name">{{ i18n.t('cloud.qualityMinNode') }}</span>
                      <be-strength-input testId="cloud-quality-min-node" [value]="settings.minNodePixels()" [min]="qualityMinNode.min" [max]="qualityMinNode.max" [step]="qualityMinNode.step" [parse]="parseMinNode" (committed)="settings.setMinNodePixels($event)" />
                    </label>
                  </div>
                }
            </div>
          }
        }
      </div>
      <div class="below" beViewBelow>
        @if (session.summary() !== null) {
          @if (preview.busy()) {
            <!-- 上端の中央(左上の見せ方の切り替えとパノラマの名前の行の下)に強調色の地で、回る印と経過の秒数を添える(詳細設計 §4.22)。 -->
            <div class="badge" data-testid="preview-busy"><span class="spin" aria-hidden="true"></span>{{ i18n.t('edit.previewBusy', { seconds: busyClock.seconds() }) }}</div>
          }
          @if (overlap.enabled() && nav.mode() === 'cloud' && overlap.progress(); as p) {
            <!-- 重なりの整理の数えの途中(機能設計 §2.32.6)。ON の間だけ出す。 -->
            <div class="badge" data-testid="cloud-overlap-busy"><span class="spin" aria-hidden="true"></span>{{ i18n.t('cloud.overlapBusy', { current: p.done + 1, total: p.total }) }}</div>
          }
          @if (cloudPreview.busy() && nav.mode() === 'cloud') {
            <!-- 点群のプレビューを作っている間(パノラマのプレビューの札と同じ形。詳細設計 §4.52)。 -->
            <div class="badge" data-testid="cloud-preview-busy"><span class="spin" aria-hidden="true"></span>{{ i18n.t('edit.cloudPreviewBusy', { seconds: cloudBusyClock.seconds() }) }}</div>
          }
        }
        @if (planeView(); as p) {
          <div class="plane-readout" data-testid="plane-readout">{{ p.readout }}</div>
        }
      </div>
    </be-view-bar>
    @if (session.summary() !== null) {
      <be-edit-toolbar />
    }
    @if (message(); as m) {
      <div class="message" data-testid="view-message">
        <span>{{ m }}</span>
        @if (session.summary() === null && appInfo.text(); as v) {
          <span class="app-version" data-testid="view-app-version">{{ v }}</span>
        }
      </div>
    }
    @if (valueLabel(); as v) {
      <div class="value-label" data-testid="edit-value-label" [style.left.px]="v.x" [style.top.px]="v.y">{{ i18n.t(v.key, v.params) }}</div>
    }
    @if (hoverLabel(); as h) {
      <div class="hover" [style.left.px]="h.x + 12" [style.top.px]="h.y - 8">{{ h.text }}</div>
    }
    @if (planeView(); as p) {
      <!-- 正距円筒の表示の目盛(上の縁に経度、左の縁に緯度)と左下の読み値(機能設計 §2.28.2)。 -->
      @for (t of p.lon; track $index) {
        <span class="tick tick-lon" data-testid="plane-tick-lon" [style.left.px]="t.x" [style.top.px]="p.top">{{ t.text }}</span>
      }
      @for (t of p.lat; track $index) {
        <span class="tick tick-lat" data-testid="plane-tick-lat" [style.left.px]="p.left" [style.top.px]="t.y">{{ t.text }}</span>
      }
    }
    @if (session.summary() !== null && nav.mode() === 'pano') {
      <!-- 解像度の段は画面に出さず、試験のために testid だけ残す。 -->
      <div class="corner" style="display: none" data-testid="view-corner">
        <span data-testid="view-level">{{ levelText() }}</span>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; background: #111214; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .labels { position: absolute; left: 0; top: 0; pointer-events: none; }
    .message { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; padding: 24px; text-align: center;
      flex-direction: column; gap: 6px; color: var(--text); pointer-events: none; font-size: 15px; text-shadow: 0 1px 2px #000; }
    .app-version { color: var(--muted); font-size: 11px; }
    .corner { position: absolute; right: 8px; bottom: 8px; display: flex; gap: 10px; align-items: center; padding: 4px 8px;
      background: rgba(30, 31, 34, 0.8); border-radius: 4px; flex-wrap: wrap; justify-content: flex-end; row-gap: 4px; max-width: calc(100% - 16px); }
    /* 歯車は上端の行の一番右。パネルはその下に重ね、項目を縦に並べる。ビューより高ければ中で巻く。 */
    .display { position: relative; display: flex; min-width: 0; }
    .display-toggle { pointer-events: auto; display: inline-flex; padding: 7px 8px; background: rgba(30, 31, 34, 0.85); border-radius: 4px; }
    .display-toggle.on { background: var(--accent); color: #fff; }
    .display-panel { pointer-events: auto; position: absolute; right: 0; top: calc(100% + 4px); display: flex; flex-direction: column; gap: 8px; width: max-content; min-width: 260px;
      max-height: calc(100vh - 140px); overflow-y: auto; padding: 10px 12px; background: rgba(30, 31, 34, 0.95); border-radius: 4px; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); white-space: nowrap; }
    .display-panel label, .display-panel .background { display: flex; gap: 12px; align-items: center; justify-content: space-between; }
    .display-panel label.check { justify-content: flex-start; gap: 6px; }
    .display-panel > button { align-self: flex-start; }
    .quality { display: flex; flex-direction: column; gap: 6px; }
    /* パノラマ表示の右下の段。狭いビューでは折り返し、ビューの左へはみ出さない(道具の行はこの上へ積む。EditToolbar の toolbarLayout)。 */
    .corner > * { white-space: nowrap; }
    /* 札と読み値は上端の行の下へ流す(機能設計 §2.21・§2.28.2)。 */
    .below { position: relative; z-index: 2; align-self: stretch; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; pointer-events: none; }
    .badge { align-self: center; max-width: 100%; display: flex; gap: 8px; align-items: center;
      padding: 4px 12px; background: var(--accent); color: #fff; border-radius: 4px; font-weight: 600; white-space: nowrap; pointer-events: none;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); }
    .spin { width: 12px; height: 12px; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: be-spin 0.8s linear infinite; }
    @keyframes be-spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
    .value-label { position: absolute; padding: 1px 6px; background: #ffffff; color: #333333; border-radius: 3px; font-size: 12px;
      pointer-events: none; white-space: nowrap; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
    .hover { position: absolute; padding: 2px 6px; background: rgba(30, 31, 34, 0.9); border-radius: 3px; pointer-events: none; white-space: nowrap; }
    /* 切り替えの右の残りの幅に入り、足りなければ中で名前を折り返す(丸ごと次の行へ落とさない)。 */
    .pano-head { flex: 1 1 0; min-width: min-content; display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; padding-top: 3px; }
    .pano-head .seg { pointer-events: auto; display: inline-flex; background: rgba(30, 31, 34, 0.85); border-radius: 12px; padding: 2px; }
    .pano-head .seg button { border-radius: 10px; padding: 2px 12px; white-space: nowrap; }
    .pano-head .seg button.active { background: var(--accent); color: #fff; }
    /* 名前は上端の行の右上に出し、長くて入らないビューでは名前の中で折り返す。 */
    .pano-name { pointer-events: auto; padding: 2px 8px; background: rgba(30, 31, 34, 0.8); border-radius: 3px; overflow-wrap: anywhere; }
    .tick { position: absolute; font-size: 11px; color: var(--muted); pointer-events: none; white-space: nowrap; text-shadow: 0 1px 2px #000; }
    .tick-lon { transform: translate(-50%, -100%); padding-bottom: 2px; }
    .tick-lat { transform: translate(-100%, -50%); padding-right: 4px; }
    .plane-readout { padding: 2px 8px; background: rgba(30, 31, 34, 0.8); border-radius: 3px;
      pointer-events: none; white-space: nowrap; font-size: 12px; }
  `,
})
export class Viewport implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly nav = inject(NavigationService);
  protected readonly session = inject(BundleSession);
  protected readonly settings = inject(CloudSettings);
  protected readonly transparency = POINT_TRANSPARENCY;
  protected readonly parseTransparency = (text: string): number | null => parseQualityValue(text, POINT_TRANSPARENCY);
  /** 点群表示の背景色(詳細設計 §4.69)。 */
  protected readonly background = inject(ViewBackgroundService);
  protected readonly overlap = inject(CloudOverlapService);
  protected readonly cloudBackgroundDefault = CLOUD_BACKGROUND_DEFAULT;
  /** 上限の選び口の表示(詳細設計 §5.14)。 */
  protected readonly budgetLabel = budgetLabel;
  /** 点群の品質の調整の欄を開いているか(保存しない。詳細設計 §4.63)。 */
  protected readonly qualityOpen = signal(false);
  /** 歯車の表示設定のパネルを開いているか(機能設計 §2.6.1。既定は閉じる)。 */
  protected readonly displaySettingsOpen = signal(false);
  protected readonly qualityRange = CLOUD_RANGE;
  protected readonly qualityDepth = CLOUD_DEPTH;
  protected readonly qualityMinNode = CLOUD_MIN_NODE_PIXELS;
  protected readonly parseRange = (text: string): number | null => parseQualityValue(text, CLOUD_RANGE);
  protected readonly parseDepth = (text: string): number | null => parseQualityValue(text, CLOUD_DEPTH);
  protected readonly parseMinNode = (text: string): number | null => parseQualityValue(text, CLOUD_MIN_NODE_PIXELS);
  readonly #floors = inject(FloorService);
  readonly #cloudView = inject(CloudViewService);
  readonly #style = inject(DatasetStyleService);
  protected readonly appInfo = inject(AppInfoService);
  readonly #errors = inject(ErrorMessageService);
  readonly #edit = inject(EditStore);
  readonly #overlay = inject(OverlayService);
  protected readonly preview = inject(PreviewService);
  /** プレビューを作っている間の経過の秒数(札に出す)。 */
  protected readonly busyClock = new BusyClock();
  protected readonly cloudPreview = inject(CloudPreviewService);
  /** 点群のプレビューを作っている間の経過の秒数(札に出す)。 */
  protected readonly cloudBusyClock = new BusyClock();
  readonly #cloudSink = inject(CLOUD_PREVIEW_SINK);
  readonly #ref = inject(EditViewRef);
  readonly #sink = inject(PREVIEW_SINK);
  #worker: Worker | null = null;
  #workerId = 0;
  readonly #pending = new Map<number, (flags: Uint8Array) => void>();
  #lastHighlight = 0;
  #highlightTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly labelsRef = viewChild.required<ElementRef<HTMLCanvasElement>>('labels');
  #engine: ViewEngine | null = null;
  #controller: ViewController | null = null;
  /** ドラッグ中の値の札(機能設計 §2.19。ViewController が中身と位置を渡す)。 */
  protected readonly valueLabel = signal<(DragValueLabel & { readonly x: number; readonly y: number }) | null>(null);

  protected readonly message = computed(() => {
    const notice = this.session.notice();
    if (this.session.summary() === null) {
      if (notice?.kind === 'readerExited') return this.i18n.t('view.readerExited');
      if (this.session.opening()) return this.i18n.t('view.opening');
      if (notice?.kind === 'openFailed') return this.#errors.error(notice.error);
      return this.i18n.t('view.openPrompt');
    }
    if (notice?.kind === 'openFailed') return this.#errors.error(notice.error);
    const error = this.nav.panoError();
    if (error !== null && this.nav.mode() === 'pano') return this.i18n.t('view.panoFailed', { reason: this.#errors.error(error) });
    // 重ね表示の core のエラーはビューにその旨を出す(詳細設計 §5.22・機能設計 §4.24)。地点を移る・点群表示へ切り替えると OverlayService が消す。
    const overlayError = this.#overlay.error();
    if (overlayError !== null && this.nav.mode() === 'pano') return this.i18n.t('edit.overlayFailed', { message: this.#errors.error(overlayError) });
    // プレビューの core のエラーも同じ行に出す(詳細設計 §5.24 の 4)。OFF・地点の移動・bundle を閉じると PreviewService が消す。
    const previewError = this.preview.error();
    if (previewError !== null && this.nav.mode() === 'pano') return this.i18n.t('edit.previewFailed', { message: this.#errors.error(previewError) });
    // 点群のプレビューの core のエラー(詳細設計 §5.43)。OFF・bundle を閉じると CloudPreviewService が消す。
    const cloudPreviewError = this.cloudPreview.error();
    if (cloudPreviewError !== null && this.nav.mode() === 'cloud') return this.i18n.t('edit.cloudPreviewFailed', { message: this.#errors.error(cloudPreviewError) });
    if (this.nav.current() === null && this.nav.mode() === 'pano') return this.i18n.t('view.noPanorama');
    if (this.nav.mode() === 'cloud' && this.settings.unavailable() !== null) return this.i18n.t('cloud.workDirUnavailable');
    // 点群を持つデータセットをすべて消している(詳細設計 §5.39)。
    if (this.nav.mode() === 'cloud' && this.#style.cloudsAllHidden()) return this.i18n.t('cloud.noVisibleDataset');
    return null;
  });

  protected readonly levelText = computed(() => {
    const l = this.nav.level();
    if (l === null) return '';
    return this.i18n.t('view.level', { size: l.size, level: l.level + 1, count: l.count });
  });

  /** 今のパノラマの名前(見せ方の切り替えの右。機能設計 §2.28.1)。 */
  protected readonly panoName = computed(() => {
    const summary = this.session.summary();
    const key = this.nav.current();
    const p = summary === null || key === null ? undefined : summary.panoramas.find((x) => x.key === key);
    if (summary === null || p === undefined) return null;
    return this.i18n.t('view.panoName', { name: p.name, dataset: summary.datasets[p.dataset]?.displayName ?? '' });
  });

  /**
   * 正距円筒の表示の目盛と読み値(NavigationService の読み値を描くだけ。詳細設計 §2.18)。目盛は縁がビューの端に寄ったら内側へ出す
   * (経度は上の縁の下、緯度は左の縁の右)。
   */
  protected readonly planeView = computed(() => {
    const r = this.nav.planeReadout();
    if (r === null || this.nav.mode() !== 'pano') return null;
    const zoom = formatZoom(r.zoom);
    const readout = r.cursor === null ? this.i18n.t('view.planeZoom', { zoom }) : this.i18n.t('view.planeCursor', { lon: formatDeg(r.cursor[1], 1), lat: formatDeg(r.cursor[0], 1), zoom });
    const top = Math.max(16, r.ticks.top);
    const left = Math.max(40, r.ticks.left);
    return {
      top,
      left,
      lon: r.ticks.lon.map((t) => ({ x: t.x, text: formatDeg(t.value) })),
      lat: r.ticks.lat.map((t) => ({ y: t.y, text: formatDeg(t.value) })),
      readout,
    };
  });

  protected readonly hoverLabel = computed(() => {
    const h = this.nav.hover();
    const summary = this.session.summary();
    if (h === null || summary === null) return null;
    const p = summary.panoramas.find((x) => x.key === h.key);
    if (p === undefined) return null;
    const ds = summary.datasets[p.dataset];
    return { x: h.x, y: h.y, text: this.i18n.t('view.markerLabel', { dataset: ds?.displayName ?? '', name: p.name }) };
  });

  constructor() {
    afterNextRender(() => {
      this.#engine = new ViewEngine(this.canvasRef().nativeElement);
      this.#controller = new ViewController(this.#engine, {
        session: this.session,
        nav: this.nav,
        settings: this.settings,
        floors: this.#floors,
        addWarning: (code, params) => this.session.addWarning({ code, params }),
        cloudView: this.#cloudView,
        style: this.#style,
        background: this.background,
        overlap: this.overlap,
      }, { numberLabels: new NumberLabelLayer(this.labelsRef().nativeElement) });
      this.nav.attach(this.#controller);
      this.#controller.setSummary(untracked(() => this.session.summary()));
      this.#controller.attachEdit({ edit: this.#edit, overlay: this.#overlay, preview: this.preview, cloudPreview: this.cloudPreview, hoverId: () => this.#ref.hoverId(), valueLabel: (label) => this.valueLabel.set(label) });
      this.#ref.controller = this.#controller;
      this.#sink.sink = this.#controller.previewSink();
      this.#cloudSink.sink = this.#controller.cloudPreviewSink();
      // ビューができる前に ON にされていたら、ここで当てる。
      this.cloudPreview.refresh();
    });
    // プレビューを作っている間だけ経過の秒数を数える(詳細設計 §4.22)。
    effect(() => {
      const busy = this.preview.busy();
      untracked(() => this.busyClock.set(busy));
    });
    effect(() => {
      const busy = this.cloudPreview.busy();
      untracked(() => this.cloudBusyClock.set(busy));
    });
    // 編集の層を描き直す(値・選択・下書き・重ね表示・表示・プレビュー・カーソルを載せたマスク)。
    effect(() => {
      this.#edit.value();
      this.#edit.selection();
      this.#edit.drag();
      this.#edit.placing();
      this.#edit.preview();
      this.#overlay.layer();
      this.nav.current();
      this.nav.mode();
      this.nav.moving();
      this.#ref.hoverId();
      untracked(() => this.#controller?.refreshEdit());
    });
    // 点の強調(選択中のボリュームの中の点。ドラッグの間は 200 ms おき)。点群のプレビューの間は止める(詳細設計 §5.43)。
    effect(() => {
      const on = this.#edit.highlight() && this.nav.mode() === 'cloud' && !this.cloudPreview.enabled();
      const value = this.#edit.value();
      const sel = this.#edit.selection();
      const drag = this.#edit.drag();
      this.settings.drawn();
      this.#style.hiddenClouds();
      untracked(() => this.#scheduleHighlight(on, value, sel?.id ?? null, drag));
    });
    effect(() => {
      const summary = this.session.summary();
      untracked(() => this.#controller?.setSummary(summary));
    });
    effect(() => {
      this.settings.budget();
      this.settings.range();
      this.settings.maxDepth();
      this.settings.minNodePixels();
      untracked(() => this.#controller?.refreshCloudSettings());
    });
    // 点の色の選び方は共有の uniform を書き換えるだけ(選び直さない。詳細設計 §5.41)。
    effect(() => {
      this.settings.colorMode();
      untracked(() => this.#controller?.refreshCloudColor());
    });
    // 点の大きさは共有の uniform を書き換えるだけ(選び直さない。詳細設計 §5.14)。
    effect(() => {
      this.settings.sizeMode();
      this.settings.pointSize();
      untracked(() => this.#controller?.refreshPointSize());
    });
    effect(() => {
      this.settings.pointTransparency();
      untracked(() => this.#controller?.refreshPointOpacity());
    });
    // エッジの強調は点群の根を渡し直すだけ(選び直さない。詳細設計 §5.38)。
    effect(() => {
      this.settings.edl();
      untracked(() => this.#controller?.refreshEdl());
    });
    // 重なりの整理の ON / OFF(§5.56)。
    effect(() => {
      this.overlap.enabled();
      untracked(() => this.#controller?.refreshOverlap());
    });
    // マーカーの遮蔽は点群表示のマーカーを出し直すだけ(選び直さない。詳細設計 §5.51)。
    effect(() => {
      this.settings.markerOcclusion();
      untracked(() => this.#controller?.refreshMarkerOcclusion());
    });
    // 背景色はクリアの色を替えて描き直すだけ(選び直さない。詳細設計 §5.52)。
    effect(() => {
      this.background.cloud();
      untracked(() => this.#controller?.refreshCloudBackground());
    });
    // データセットの色と「#」の変化で、マーカーの色と番号を替える(§5.33)。
    effect(() => {
      this.#style.colors();
      this.#style.numbered();
      untracked(() => this.#controller?.refreshStyle());
    });
    // 点群を消しているデータセットの変化で、点群を隠して選び直す(§5.39)。
    effect(() => {
      this.#style.hiddenClouds();
      untracked(() => this.#controller?.refreshCloudVisibility());
    });
    // フロアセレクタの選択の階が変わったら、マーカーを替える(点群は階で絞らない。§4.60)。
    effect(() => {
      this.#floors.selectedFloors();
      untracked(() => this.#controller?.refreshFloor());
    });
  }

  #scheduleHighlight(on: boolean, value: ReturnType<EditStore['value']>, id: string | null, drag: ReturnType<EditStore['drag']>): void {
    const found = value === null || id === null ? null : findMask(value, id);
    if (!on || found?.kind !== 'volume') {
      this.#controller?.refreshHighlight(null);
      return;
    }
    const volume = drag !== null && drag.id === id ? drag.current : found.mask;
    const run = (): void => {
      this.#lastHighlight = Date.now();
      let prism: HighlightRequest['prism'];
      try {
        prism = normalizeVolume(volume as typeof found.mask);
      } catch {
        return;
      }
      this.#controller?.refreshHighlight((positions, min, rotation, translation) => this.#askWorker({ positions, min, transform: { rotation: rotation as never, translation: translation as never }, prism }));
    };
    if (this.#highlightTimer !== null) clearTimeout(this.#highlightTimer);
    const wait = drag !== null ? Math.max(0, 200 - (Date.now() - this.#lastHighlight)) : 0;
    this.#highlightTimer = setTimeout(run, wait);
  }

  #askWorker(request: Omit<HighlightRequest, 'id' | 'generation'>): Promise<Uint8Array> {
    this.#worker ??= this.#createWorker();
    const id = ++this.#workerId;
    return new Promise((resolve) => {
      this.#pending.set(id, resolve);
      this.#worker?.postMessage({ ...request, id, generation: id } satisfies HighlightRequest, [request.positions.buffer]);
    });
  }

  #createWorker(): Worker {
    const worker = new Worker(new URL('../view/highlight.worker.ts', import.meta.url), { type: 'module' });
    worker.addEventListener('message', (event: MessageEvent<HighlightResponse>) => {
      const resolve = this.#pending.get(event.data.id);
      this.#pending.delete(event.data.id);
      resolve?.(event.data.flags);
    });
    return worker;
  }

  protected setColorMode(event: Event): void {
    this.settings.setColorMode((event.target as HTMLSelectElement).value);
  }

  protected setOverlap(event: Event): void {
    this.overlap.setEnabled((event.target as HTMLInputElement).checked);
  }

  protected setEdl(event: Event): void {
    this.settings.setEdl((event.target as HTMLInputElement).checked);
  }

  protected setMarkerOcclusion(event: Event): void {
    this.settings.setMarkerOcclusion((event.target as HTMLSelectElement).value);
  }

  protected setSizeMode(event: Event): void {
    this.settings.setSizeMode((event.target as HTMLSelectElement).value);
  }

  protected setPointSize(event: Event): void {
    this.settings.setPointSize(Number((event.target as HTMLSelectElement).value));
  }

  protected setQualityPreset(event: Event): void {
    this.settings.setPreset((event.target as HTMLSelectElement).value);
  }

  protected setBudget(event: Event): void {
    this.settings.setBudget(Number((event.target as HTMLSelectElement).value));
  }

  ngOnDestroy(): void {
    this.busyClock.dispose();
    this.cloudBusyClock.dispose();
    this.#cloudSink.sink = null;
    this.#worker?.terminate();
    this.#ref.controller = null;
    this.#sink.sink = null;
    this.nav.attach(null);
    this.#controller?.dispose();
    this.#engine?.dispose();
  }
}

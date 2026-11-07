// パノラマの画質調整のパネルの中身(詳細設計 §68.9、機能設計 §68.2)。mmview2 の pano-adjust-panel.ts / .html / .scss の写しで、
// 中身は上から、モードの切替(role="switch")・プリセット 4 つ(2 × 2)・つまみ 8 本(値は小数 2 桁)・「調整前を見る」(押している間だけ)・「リセット」。
// モードが切りの間はプリセットとつまみと 2 つのボタンは操作できない(何も効かないため)。ボタンの無効は aria-disabled、つまみはネイティブの disabled。
// 文言(panoAdjust.*)と配色のトークンは移植元と同じ。移植元との差: 枠(FloatingPanel)は持たず、帯の副ボタンから開くポップオーバー(pano-adjust-popover.ts)の中に置く。
// 説明は libTooltip の代わりに title で出す。状態は PanoAdjustService(設定に覚える)。
import { ChangeDetectionStrategy, Component, computed, inject, input, type OnDestroy } from '@angular/core';
import { PRESET_KINDS, SLIDERS, sliderMax, sliderMin, sliderPosition, sliderStep, sliderValue, type PanoAdjustSliderDef, type PresetKind } from '../../shared/pano-adjust.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PanoAdjustService } from '../services/pano-adjust.service.ts';

@Component({
  selector: 'sv-pano-adjust-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="pa-body" data-testid="pano-adjust-body">
      <!-- モードの切替 -->
      <div class="pa-mode" [class.is-on]="svc.modeOn()">
        <div class="pa-mode-text">
          <div class="pa-mode-label" [attr.id]="prefix() + 'pa-mode-label'">{{ i18n.t('panoAdjust.mode.label') }}</div>
          <div class="pa-mode-hint">{{ i18n.t(svc.modeOn() ? 'panoAdjust.mode.hintOn' : 'panoAdjust.mode.hintOff') }}</div>
        </div>
        <button
          type="button"
          class="pa-switch"
          role="switch"
          data-testid="pano-adjust-mode"
          [attr.aria-labelledby]="prefix() + 'pa-mode-label'"
          [attr.aria-checked]="svc.modeOn()"
          [title]="i18n.t(svc.modeOn() ? 'panoAdjust.mode.tooltipOn' : 'panoAdjust.mode.tooltipOff')"
          (click)="toggleMode()"
        >
          <span class="pa-switch-knob" aria-hidden="true"></span>
          <span class="pa-switch-text">{{ i18n.t(svc.modeOn() ? 'panoAdjust.mode.on' : 'panoAdjust.mode.off') }}</span>
        </button>
      </div>

      @if (svc.message(); as message) {
        <div class="pa-note" role="status" data-testid="pano-adjust-message">{{ i18n.t('panoAdjust.message.' + message) }}</div>
      }

      <!-- プリセット(2 × 2) -->
      <div class="pa-section" [class.is-dim]="!svc.modeOn()">
        <div class="pa-heading">{{ i18n.t('panoAdjust.preset.heading') }}</div>
        <div class="pa-preset-grid">
          @for (kind of presets; track kind) {
            <button
              type="button"
              class="pa-btn pa-preset"
              [attr.data-testid]="'pano-adjust-preset-' + kind"
              [class.is-active]="svc.activePreset() === kind"
              [attr.aria-pressed]="svc.activePreset() === kind"
              [attr.data-preset]="kind"
              [attr.aria-disabled]="!svc.modeOn() || null"
              (click)="preset(kind)"
            >
              {{ i18n.t('panoAdjust.preset.' + kind) }}
            </button>
          }
        </div>
      </div>

      <!-- つまみ(8 本) -->
      <div class="pa-section" [class.is-dim]="!svc.modeOn()">
        <div class="pa-heading">{{ i18n.t('panoAdjust.slidersHeading') }}</div>
        @for (s of sliders; track s.key) {
          <div class="pa-slider-row">
            <div class="pa-slider-head">
              <label class="pa-slider-label" [attr.for]="prefix() + 'pa-slider-' + s.key" [title]="i18n.t('panoAdjust.slider.' + s.key + '.hint')">{{ i18n.t('panoAdjust.slider.' + s.key + '.label') }}</label>
              <span class="pa-slider-value" [attr.data-testid]="'pano-adjust-value-' + s.key">{{ value(s).toFixed(2) }}</span>
            </div>
            <input
              type="range"
              class="pa-slider"
              [id]="prefix() + 'pa-slider-' + s.key"
              [attr.data-testid]="'pano-adjust-slider-' + s.key"
              [attr.data-key]="s.key"
              [min]="sliderMin(s)"
              [max]="sliderMax(s)"
              [step]="sliderStep(s)"
              [value]="position(s)"
              [disabled]="!svc.modeOn()"
              (input)="onInput(s, $event)"
            />
          </div>
        }
      </div>

      <!-- ボタン -->
      <div class="pa-actions">
        <button
          type="button"
          class="pa-btn pa-hold"
          data-testid="pano-adjust-compare"
          [class.is-active]="svc.previewNeutral()"
          [attr.aria-pressed]="svc.previewNeutral()"
          [attr.aria-disabled]="!svc.modeOn() || null"
          [title]="i18n.t('panoAdjust.compare.tooltip')"
          (pointerdown)="holdStart($event)"
          (pointerup)="holdEnd()"
          (pointercancel)="holdEnd()"
          (lostpointercapture)="holdEnd()"
          (pointerleave)="holdEnd()"
          (keydown)="onHoldKeyDown($event)"
          (keyup)="onHoldKeyUp($event)"
          (blur)="holdEnd()"
          (contextmenu)="$event.preventDefault()"
        >
          {{ i18n.t(svc.previewNeutral() ? 'panoAdjust.compare.showing' : 'panoAdjust.compare.hold') }}
        </button>
        <button type="button" class="pa-btn pa-reset" data-testid="pano-adjust-reset" [attr.aria-disabled]="resetDisabled() || null" (click)="reset()">
          {{ i18n.t('panoAdjust.reset') }}
        </button>
      </div>
    </div>
  `,
  styles: `
    /* 配色はアプリのテーマのトークンだけで組む(移植元の pano-adjust-panel.scss と同じ値)。 */
    .pa-body { display: flex; flex-direction: column; gap: 10px; padding: 8px 10px 10px; color: var(--app-fg); font-size: 12px; }
    .pa-mode { display: flex; align-items: center; gap: 8px; padding: 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); }
    .pa-mode.is-on { border-color: var(--accent); background: var(--active-bg); }
    .pa-mode-text { flex: 1; min-width: 0; }
    .pa-mode-label { font-weight: 600; }
    .pa-mode-hint { margin-top: 2px; color: var(--muted); font-size: 11px; line-height: 1.35; }
    .pa-switch { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: flex-end; width: 56px; height: 26px; padding: 0 8px; border: 1px solid var(--control-border); border-radius: 13px; background: var(--panel-bg); color: var(--muted); font-size: 11px; font-weight: 600; cursor: pointer; }
    .pa-switch-knob { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--control-border); transition: left 0.12s ease; }
    .pa-switch[aria-checked='true'] { justify-content: flex-start; border-color: var(--accent-emphasis); background: var(--accent-emphasis); color: var(--on-emphasis); }
    .pa-switch[aria-checked='true'] .pa-switch-knob { left: calc(100% - 21px); background: var(--on-emphasis); }
    .pa-note { padding: 6px 8px; border: 1px solid var(--state-warning); border-radius: 6px; color: var(--state-warning-text); font-size: 11px; }
    .pa-section { display: flex; flex-direction: column; gap: 6px; }
    .pa-section.is-dim { opacity: 0.55; }
    .pa-heading { color: var(--muted); font-size: 11px; font-weight: 600; }
    .pa-preset-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .pa-btn { min-height: 26px; padding: 3px 8px; border: 1px solid var(--control-border); border-radius: 6px; background: var(--panel-bg); color: var(--app-fg); font-size: 12px; line-height: 1.3; cursor: pointer; }
    .pa-btn:hover:not([aria-disabled='true']):not(.is-active) { background: var(--hover-bg); }
    .pa-btn.is-active { border-color: var(--accent); background: var(--active-bg); color: var(--accent); }
    .pa-btn[aria-disabled='true'] { cursor: default; color: var(--muted); }
    .pa-btn:focus-visible, .pa-switch:focus-visible, .pa-slider:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); }
    .pa-hold { touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .pa-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .pa-slider-row { display: flex; flex-direction: column; gap: 2px; }
    .pa-slider-head { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
    .pa-slider-label { min-width: 0; line-height: 1.3; }
    .pa-slider-value { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; }
    .pa-slider { width: 100%; height: 16px; margin: 0; accent-color: var(--accent); background: transparent; cursor: pointer; }
  `,
})
export class PanoAdjustPanel implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(PanoAdjustService);
  protected readonly presets = PRESET_KINDS;
  protected readonly sliders = SLIDERS;
  protected readonly sliderMin = sliderMin;
  protected readonly sliderMax = sliderMax;
  protected readonly sliderStep = sliderStep;
  /** id の前置き(副ペインは pane-<位置>-。プライマリと副ペインのパネルが同時に在っても label の for が重ならないように)。 */
  readonly prefix = input('');

  /** 「リセット」を押せないか(モードが切り、または値がすべて既定値)。 */
  protected readonly resetDisabled = computed(() => !this.svc.modeOn() || this.svc.isNeutral());

  protected toggleMode(): void {
    this.svc.setMode(!this.svc.modeOn());
  }

  protected preset(kind: PresetKind): void {
    if (!this.svc.modeOn()) return;
    this.svc.applyPreset(kind);
  }

  /** 値からつまみの位置。 */
  protected position(s: PanoAdjustSliderDef): number {
    return sliderPosition(s, this.svc.values()[s.key]);
  }

  /** 画面に出す値(2 桁にするのはテンプレート)。 */
  protected value(s: PanoAdjustSliderDef): number {
    return this.svc.values()[s.key];
  }

  /** つまみの位置から値へ戻して当てる。 */
  protected onInput(s: PanoAdjustSliderDef, event: Event): void {
    const raw = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(raw)) this.svc.setValue(s.key, sliderValue(s, raw));
  }

  /** 「調整前を見る」: 押している間だけ無調整に戻す(マウス・ペン・タッチ・キーボード)。 */
  protected holdStart(event?: Event): void {
    if (!this.svc.modeOn()) return;
    if (typeof PointerEvent !== 'undefined' && event instanceof PointerEvent) {
      // タッチの長押しで文脈メニュー・選択が出ないよう既定の動作を止め、離したことを確実に受ける
      event.preventDefault();
      (event.currentTarget as Element | null)?.setPointerCapture?.(event.pointerId);
    }
    this.svc.setPreviewNeutral(true);
  }

  protected holdEnd(): void {
    this.svc.setPreviewNeutral(false);
  }

  /** キーボードで押し続ける(Space / Enter)。キーの自動の繰り返しは無視する。 */
  protected onHoldKeyDown(event: KeyboardEvent): void {
    if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
      event.preventDefault();
      this.holdStart();
    }
  }

  protected onHoldKeyUp(event: KeyboardEvent): void {
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault();
      this.holdEnd();
    }
  }

  protected reset(): void {
    if (this.resetDisabled()) return;
    this.svc.reset();
  }

  /** 押している途中でパネルが消えても、調整前の表示のまま残さない。 */
  ngOnDestroy(): void {
    this.svc.setPreviewNeutral(false);
  }
}

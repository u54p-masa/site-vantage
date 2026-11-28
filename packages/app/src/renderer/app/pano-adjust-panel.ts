// パノラマの画質調整のパネルの中身(詳細設計 §68.9、機能設計 §68.2)。mmview2 の pano-adjust-panel.ts / .html / .scss を元に、2026-11-07 のユーザー指示で作り直した平らな作り(囲いと説明を持たない)。
// 中身は上から、題「画像の調整」と調整の ON / OFF のスイッチ(role="switch")・知らせ・(ON のときだけ)プリセット 4 つ(横 1 列のアイコン + 文字のタイル)と「詳細設定」の開閉・(開いているときだけ)つまみ 8 本(値は小数 2 桁)と「リセット」。
// 移植元の「調整前を見る」は持たない(調整を OFF にすれば元の見え方になるため)。詳細設定の開閉は PanoAdjustService の signal に持ち、パネルを閉じても覚える(設定には保存しない)。
// タイルの意匠は 3D モデルの操作パネルのショートカット(.mode-shortcut-grid)・視点の操作のパネル(view-ops-menu.ts)と同じ。文字は収まらなければ svFitText で小さくする。説明は libTooltip の代わりに title で出す。
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { PRESET_KINDS, SLIDERS, sliderMax, sliderMin, sliderPosition, sliderStep, sliderValue, type PanoAdjustSliderDef, type PresetKind } from '../../shared/pano-adjust.ts';
import { I18nService } from '../services/i18n.service.ts';
import { PanoAdjustService } from '../services/pano-adjust.service.ts';
import { FitTextDirective } from './model3d/fit-text.ts';

@Component({
  selector: 'sv-pano-adjust-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FitTextDirective],
  template: `
    <div class="pa-body" data-testid="pano-adjust-body">
      <!-- 題と調整の ON / OFF -->
      <div class="pa-mode">
        <div class="pa-title" [attr.id]="prefix() + 'pa-mode-label'">{{ i18n.t('panoAdjust.mode.label') }}</div>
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

      @if (svc.modeOn()) {
        <!-- プリセット(横 1 列。アイコンの下に文字) -->
        <div class="pa-preset-grid" role="group" data-testid="pano-adjust-presets" [attr.aria-labelledby]="prefix() + 'pa-mode-label'">
          @for (kind of presets; track kind) {
            <button
              type="button"
              class="pa-preset"
              [attr.data-testid]="'pano-adjust-preset-' + kind"
              [class.active]="svc.activePreset() === kind"
              [attr.aria-pressed]="svc.activePreset() === kind"
              [attr.data-preset]="kind"
              (click)="preset(kind)"
            >
              <svg viewBox="0 0 18 18" aria-hidden="true">
                @switch (kind) {
                  @case ('brightness') {
                    <!-- 太陽 -->
                    <circle cx="9" cy="9" r="3" /><path d="M9 1.8v2M9 14.2v2M1.8 9h2M14.2 9h2M3.9 3.9l1.4 1.4M12.7 12.7l1.4 1.4M3.9 14.1l1.4-1.4M12.7 5.3l1.4-1.4" />
                  }
                  @case ('text') {
                    <!-- 文字 A -->
                    <path d="M4 15L9 3l5 12M5.8 10.8h6.4" />
                  }
                  @case ('overexposed') {
                    <!-- 太陽 + 影 -->
                    <circle cx="7" cy="7" r="2.6" /><path d="M7 1.6v1.4M7 11v1.4M1.6 7h1.4M11 7h1.4M3.2 3.2l1 1M9.8 9.8l1 1M3.2 10.8l1-1M9.8 4.2l1-1" /><path d="M10.4 16.4a5.6 5.6 0 0 0 6-6 4.6 4.6 0 0 1-6 6z" />
                  }
                  @case ('clean') {
                    <!-- 点の散り -->
                    <circle class="dot" cx="3.6" cy="4.4" r="1" /><circle class="dot" cx="9.6" cy="3" r="1" /><circle class="dot" cx="14.4" cy="5.6" r="1" /><circle class="dot" cx="6" cy="9.2" r="1" /><circle class="dot" cx="12" cy="9.6" r="1" /><circle class="dot" cx="3.4" cy="13.6" r="1" /><circle class="dot" cx="8.8" cy="14.4" r="1" /><circle class="dot" cx="14.6" cy="13.4" r="1" />
                  }
                }
              </svg>
              <span svFitText>{{ i18n.t('panoAdjust.preset.' + kind) }}</span>
            </button>
          }
        </div>

        <!-- 詳細設定(つまみ 8 本とリセット)の開閉 -->
        <button type="button" class="pa-advanced-toggle" data-testid="pano-adjust-advanced" [attr.aria-expanded]="svc.advancedOpen()" [attr.aria-controls]="prefix() + 'pa-advanced'" (click)="toggleAdvanced()">
          <span class="pa-advanced-mark" aria-hidden="true">{{ svc.advancedOpen() ? '▾' : '▸' }}</span>{{ i18n.t('panoAdjust.advanced') }}
        </button>
        @if (svc.advancedOpen()) {
          <div class="pa-advanced" [attr.id]="prefix() + 'pa-advanced'" data-testid="pano-adjust-advanced-body">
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
                  (input)="onInput(s, $event)"
                />
              </div>
            }
            <button type="button" class="pa-btn pa-reset" data-testid="pano-adjust-reset" [attr.aria-disabled]="resetDisabled() || null" (click)="reset()">
              {{ i18n.t('panoAdjust.reset') }}
            </button>
          </div>
        }
      }
    </div>
  `,
  styles: `
    /* 配色はアプリのテーマのトークンだけで組む。囲い(枠線のある区画)は持たず、題と行だけの平らな作り(2026-11-07 ユーザー指示)。 */
    .pa-body { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px 10px; color: var(--app-fg); font-size: 12px; }
    .pa-mode { display: flex; align-items: center; gap: 8px; }
    .pa-title { flex: 1; min-width: 0; font-weight: 600; }
    .pa-switch { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: flex-end; width: 56px; height: 26px; padding: 0 8px; border: 1px solid var(--control-border); border-radius: 13px; background: var(--panel-bg); color: var(--muted); font-size: 11px; font-weight: 600; cursor: pointer; }
    .pa-switch-knob { position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: var(--control-border); transition: left 0.12s ease; }
    .pa-switch[aria-checked='true'] { justify-content: flex-start; border-color: var(--accent-emphasis); background: var(--accent-emphasis); color: var(--on-emphasis); }
    .pa-switch[aria-checked='true'] .pa-switch-knob { left: calc(100% - 21px); background: var(--on-emphasis); }
    .pa-note { padding: 6px 8px; border: 1px solid var(--state-warning); border-radius: 6px; color: var(--state-warning-text); font-size: 11px; }
    /* プリセット: 3D モデルの操作パネルの .mode-shortcut-grid・視点の操作のパネルと同じ 44 px の段・4 px の隙間・18 px のアイコン・10 px の文字。 */
    .pa-preset-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); grid-auto-rows: 44px; gap: 4px; }
    .pa-preset { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .pa-preset:hover:not(.active) { border-color: var(--accent); }
    .pa-preset:active { transform: scale(0.96); }
    .pa-preset.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .pa-preset svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .pa-preset svg .dot { fill: currentColor; stroke: none; }
    .pa-preset span { max-width: 100%; white-space: nowrap; overflow: hidden; font-size: 10px; line-height: 1.15; color: var(--muted); }
    .pa-preset.active span { color: var(--app-fg); }
    .pa-advanced-toggle { align-self: flex-start; display: inline-flex; align-items: center; gap: 4px; padding: 2px 0; border: 0; background: none; color: var(--app-fg); font-size: 12px; font-weight: 600; cursor: pointer; }
    .pa-advanced-toggle:hover { color: var(--accent); }
    .pa-advanced-mark { width: 10px; color: var(--muted); font-size: 10px; }
    .pa-advanced { display: flex; flex-direction: column; gap: 6px; }
    .pa-btn { min-height: 26px; padding: 3px 8px; border: 1px solid var(--control-border); border-radius: 6px; background: var(--panel-bg); color: var(--app-fg); font-size: 12px; line-height: 1.3; cursor: pointer; }
    .pa-btn:hover:not([aria-disabled='true']) { background: var(--hover-bg); }
    .pa-btn[aria-disabled='true'] { cursor: default; color: var(--muted); }
    .pa-preset:focus-visible, .pa-btn:focus-visible, .pa-switch:focus-visible, .pa-slider:focus-visible, .pa-advanced-toggle:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .pa-slider-row { display: flex; flex-direction: column; gap: 2px; }
    .pa-slider-head { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; }
    .pa-slider-label { min-width: 0; line-height: 1.3; }
    .pa-slider-value { flex: none; color: var(--muted); font-variant-numeric: tabular-nums; }
    .pa-slider { width: 100%; height: 16px; margin: 0; accent-color: var(--accent); background: transparent; cursor: pointer; }
  `,
})
export class PanoAdjustPanel {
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

  /** 「詳細設定」を開く / 閉じる(パネルを閉じても覚える)。 */
  protected toggleAdvanced(): void {
    this.svc.advancedOpen.set(!this.svc.advancedOpen());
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

  protected reset(): void {
    if (this.resetDisabled()) return;
    this.svc.reset();
  }
}

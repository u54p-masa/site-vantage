// 表示設定のパネル(機能設計 §2.6・§21.11・§47.2、詳細設計 §22.9・§47.6)。値は入力 display・shared で受け、変更は displayChange・sharedChange で返す(2026-11-07 にペインごとの表示設定にした。右パネルの「表示」の区画は primary-display-panel.ts、帯の「⋯」は display-popover.ts が包む)。bundle-editor の点群表示の表示設定と同じ項目・並び
// (点の色・エッジの強調・点の大きさ・点の透明度・背景色・表示クオリティ・上限・その他の設定)と、末尾にロケーションマーカーの遮蔽(詳細設計 §21.4.16)。
// 変えた時点で表示に効かせて保存する。2026-11-05 に「表示の設定」の区画(settings-panel.ts)から分けた。
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { BACKGROUND_PRESETS, DEFAULT_BACKGROUND, SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import {
  CLOUD_DEPTH,
  CLOUD_MIN_NODE_PIXELS,
  CLOUD_QUALITY_PRESET_IDS,
  CLOUD_RANGE,
  POINT_COLOR_MODES,
  POINT_TRANSPARENCY,
  type CloudQualitySettings,
  type QualityValueRange,
  budgetPatch,
  isPointColorMode,
  parseQualityValue,
  presetPatch,
  qualityValuePatch,
} from '../../shared/cloud-display.ts';
import { I18nService } from '../services/i18n.service.ts';
import type { PaneDisplay, PaneDisplayPatch, SharedDisplay } from '../../shared/pane-display.ts';

type QualityKey = 'range' | 'maxDepth' | 'minNodePixels';

@Component({
  selector: 'sv-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.displayTitle') }}</div>
    <div class="body">
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointColor') }}</span>
        <select data-testid="point-color-mode" (change)="onColorMode($event)">
          @for (m of colorModes; track m) {
            <option [value]="m" [selected]="m === colorMode()">{{ i18n.t(m === 'rgb' ? 'settings.pointColorRgb' : 'settings.pointColorDataset') }}</option>
          }
        </select>
      </label>
      <label class="field check">
        <span class="name"></span>
        <input type="checkbox" data-testid="cloud-edl" [checked]="edl()" (change)="onEdl($event)" />
        <span>{{ i18n.t('settings.edl') }}</span>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointSize') }}</span>
        <select data-testid="point-size-mode" (change)="onSizeMode($event)">
          <option value="fixed" [selected]="sizeMode() === 'fixed'">{{ i18n.t('settings.pointSizeFixed') }}</option>
          <option value="attenuated" [selected]="sizeMode() === 'attenuated'">{{ i18n.t('settings.pointSizeAttenuated') }}</option>
        </select>
      </label>
      <label class="field">
        <span class="name"></span>
        @if (sizeMode() === 'fixed') {
          <input type="range" data-testid="point-size" [attr.aria-label]="i18n.t('settings.pointSize')" [min]="limits.pointSize.min" [max]="limits.pointSize.max" step="1" [value]="size()" (input)="onSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.pointSizeValue', { size: size() }) }}</span>
        } @else {
          <input type="range" data-testid="point-size" [attr.aria-label]="i18n.t('settings.pointSize')" [min]="limits.attenuatedPointSize.min" [max]="limits.attenuatedPointSize.max" [step]="limits.attenuatedPointSize.step" [value]="attenuatedSize()" (input)="onAttenuatedSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.attenuatedValue', { size: attenuatedSize().toFixed(2) }) }}</span>
        }
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointTransparency') }}</span>
        <input type="range" data-testid="point-transparency" [min]="transparency.min" [max]="transparency.max" [step]="transparency.step" [value]="pointTransparency()" (change)="onTransparency($any($event.target).value)" />
        <input type="number" class="num" data-testid="point-transparency-input" [min]="transparency.min" [max]="transparency.max" [step]="transparency.step" [value]="pointTransparency()" (change)="onTransparency($any($event.target).value, $event)" />
      </label>
      <div class="field">
        <span class="name">{{ i18n.t('settings.background') }}</span>
        <input type="color" data-testid="background-color" [value]="background()" (change)="onBackground($event)" />
        @for (p of presets; track p.color) {
          <button type="button" class="swatch" [attr.data-testid]="'background-preset-' + p.key" [class.on]="background() === p.color" [attr.aria-pressed]="background() === p.color" [style.background]="p.color" [title]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" [attr.aria-label]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" (click)="setBackground(p.color)"></button>
        }
        <button type="button" class="btn btn-sm" data-testid="background-reset" [disabled]="background() === defaultBackground" (click)="setBackground(defaultBackground)">{{ i18n.t('settings.backgroundReset') }}</button>
      </div>
      <label class="field">
        <span class="name">{{ i18n.t('settings.quality') }}</span>
        <select data-testid="cloud-quality-preset" (change)="onPreset($event)">
          @for (p of presetIds; track p) {
            <option [value]="p" [selected]="p === quality().preset">{{ i18n.t('settings.qualityPreset.' + p) }}</option>
          }
          @if (quality().preset === 'custom') {
            <option value="custom" disabled selected>{{ i18n.t('settings.qualityPreset.custom') }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name" [title]="i18n.t('settings.sharedNote')">{{ i18n.t('settings.budget') }}<span class="shared">{{ i18n.t('settings.sharedMark') }}</span></span>
        <select data-testid="point-budget" (change)="onBudget($event)">
          @for (b of limits.pointBudget.options; track b) {
            <option [value]="b" [selected]="b === budget()">{{ budgetLabel(b) }}</option>
          }
        </select>
      </label>
      <div class="field">
        <span class="name"></span>
        <button type="button" class="btn btn-sm" data-testid="cloud-quality-more" [attr.aria-expanded]="moreOpen()" (click)="moreOpen.set(!moreOpen())">{{ i18n.t('settings.qualityMore') }}</button>
      </div>
      @if (moreOpen()) {
        <div class="more" data-testid="cloud-quality-panel">
          @for (q of qualityRows; track q.key) {
            <label class="field">
              <span class="name wide">{{ i18n.t(q.label) }}</span>
              <input type="range" [attr.data-testid]="q.testId" [min]="q.range.min" [max]="q.range.max" [step]="q.range.step" [value]="quality()[q.key]" (change)="onQuality(q.key, $any($event.target).value, $event)" />
              <input type="number" class="num" [attr.data-testid]="q.testId + '-input'" [min]="q.range.min" [max]="q.range.max" [step]="q.range.step" [value]="quality()[q.key]" (change)="onQuality(q.key, $any($event.target).value, $event)" />
            </label>
          }
        </div>
      }
      <!-- ロケーションマーカーの遮蔽(site-vantage-marker-occlusion。区画の末尾の別のブロック) -->
      <label class="field check" [title]="i18n.t('settings.markerOcclusionTitle')">
        <input type="checkbox" data-testid="marker-occlusion" [checked]="occlusion()" (change)="onOcclusion($event)" />
        <span>{{ i18n.t('settings.markerOcclusion') }}<span class="shared">{{ i18n.t('settings.sharedMark') }}</span></span>
      </label>
      <div class="note">{{ i18n.t('settings.sharedMark') }} {{ i18n.t('settings.sharedNote') }}</div>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    .name.wide { width: 120px; }
    .more { padding-left: 8px; }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    input.num { flex: none; width: 56px; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .value { flex: none; width: 36px; text-align: right; }
    .value.wide { width: 64px; }
    input[type='color'] { width: 28px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
    .swatch { flex: none; width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .field.check input { flex: none; }
    .swatch.on { outline: 2px solid var(--accent); outline-offset: 1px; }
    .shared { margin-left: 2px; color: var(--faint); }
    .note { margin-top: 4px; font-size: 11px; color: var(--faint); }
  `,
})
export class DisplayPanel {
  protected readonly i18n = inject(I18nService);
  /** 表示設定(プライマリは AppSettings の値、副ペインはそのペインの display)。 */
  readonly display = input.required<PaneDisplay>();
  /** 全ペイン共通の項目(上限・印の遮蔽)。 */
  readonly shared = input.required<SharedDisplay>();
  readonly displayChange = output<PaneDisplayPatch>();
  readonly sharedChange = output<Partial<SharedDisplay>>();
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly colorModes = POINT_COLOR_MODES;
  protected readonly transparency = POINT_TRANSPARENCY;
  protected readonly presetIds = CLOUD_QUALITY_PRESET_IDS;
  protected readonly qualityRows: readonly { readonly key: QualityKey; readonly label: string; readonly testId: string; readonly range: QualityValueRange }[] = [
    { key: 'range', label: 'settings.qualityRange', testId: 'cloud-quality-range', range: CLOUD_RANGE },
    { key: 'maxDepth', label: 'settings.qualityDepth', testId: 'cloud-quality-depth', range: CLOUD_DEPTH },
    { key: 'minNodePixels', label: 'settings.qualityMinNode', testId: 'cloud-quality-min-node', range: CLOUD_MIN_NODE_PIXELS },
  ];
  /** その他の設定を開いているか(保存しない)。 */
  protected readonly moreOpen = signal(false);
  protected readonly colorMode = computed(() => this.display().pointColorMode);
  protected readonly edl = computed(() => this.display().edl);
  protected readonly pointTransparency = computed(() => this.display().pointTransparency);
  protected readonly quality = computed<CloudQualitySettings>(() => this.display().cloudQuality);
  protected readonly budget = computed(() => this.shared().pointBudget);
  protected readonly size = computed(() => this.display().pointSize);
  protected readonly sizeMode = computed(() => this.display().pointSizeMode);
  protected readonly attenuatedSize = computed(() => this.display().attenuatedPointSize);
  protected readonly background = computed(() => this.display().background);
  protected readonly defaultBackground = DEFAULT_BACKGROUND;
  protected readonly occlusion = computed(() => this.shared().markerOcclusion);
  /** 背景色のプリセット(詳細設計 §12.14)。 */
  protected readonly presets = BACKGROUND_PRESETS.map((color, i) => ({ color, key: (['black', 'dark', 'gray', 'white'] as const)[i]!, label: (['settings.backgroundBlack', 'settings.backgroundDark', 'settings.backgroundGray', 'settings.backgroundWhite'] as const)[i]! }));

  protected budgetLabel(points: number): string {
    if (this.i18n.language() === 'en') return this.i18n.t('settings.budgetMillion', { count: points / 1_000_000 });
    return points >= 100_000_000 ? this.i18n.t('settings.budgetOku', { count: points / 100_000_000 }) : this.i18n.t('settings.budgetMillion', { count: (points / 10_000).toLocaleString('ja') });
  }

  protected onColorMode(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    if (isPointColorMode(v)) this.#emit({ pointColorMode: v });
  }

  protected onEdl(e: Event): void {
    this.#emit({ edl: (e.target as HTMLInputElement).checked });
  }

  /** 透明度の確定(範囲の端と刻みへ丸め、数でなければ今の値へ戻す)。 */
  protected onTransparency(text: string, e?: Event): void {
    const v = parseQualityValue(String(text), POINT_TRANSPARENCY);
    if (v === null || v === this.pointTransparency()) {
      if (e !== undefined) (e.target as HTMLInputElement).value = String(this.pointTransparency());
      return;
    }
    if (e !== undefined) (e.target as HTMLInputElement).value = String(v);
    this.#emit({ pointTransparency: v });
  }

  protected onPreset(e: Event): void {
    const p = presetPatch((e.target as HTMLSelectElement).value);
    if (p !== null) this.#emit(p);
  }

  protected onBudget(e: Event): void {
    this.#emit(budgetPatch(this.budget(), Number((e.target as HTMLSelectElement).value)));
  }

  /** 範囲・詳細度・最小ノードサイズの確定(今と同じ・数でなければ送らずに表示を今の値へ戻す)。 */
  protected onQuality(key: QualityKey, text: string, e: Event): void {
    const range = this.qualityRows.find((q) => q.key === key)!.range;
    const v = parseQualityValue(String(text), range);
    const patch = v === null ? null : qualityValuePatch(this.quality(), key, v);
    (e.target as HTMLInputElement).value = String(v ?? this.quality()[key]);
    if (patch !== null) this.#emit(patch);
  }

  protected onSize(e: Event): void {
    this.#emit({ pointSize: Number((e.target as HTMLInputElement).value) });
  }

  protected onSizeMode(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    if (v === 'fixed' || v === 'attenuated') this.#emit({ pointSizeMode: v });
  }

  protected onAttenuatedSize(e: Event): void {
    this.#emit({ attenuatedPointSize: Math.round(Number((e.target as HTMLInputElement).value) * 100) / 100 });
  }

  protected onBackground(e: Event): void {
    this.setBackground((e.target as HTMLInputElement).value.toLowerCase());
  }

  protected onOcclusion(e: Event): void {
    this.#emit({ markerOcclusion: (e.target as HTMLInputElement).checked });
  }

  protected setBackground(color: string): void {
    if (color !== this.background()) this.#emit({ background: color });
  }

  /** 変更を、ペインごとの項目(displayChange)と全ペイン共通の項目(sharedChange)に分けて出す。 */
  #emit(p: PaneDisplayPatch & Partial<SharedDisplay>): void {
    const { pointBudget, markerOcclusion, ...rest } = p;
    if (Object.keys(rest).length > 0) this.displayChange.emit(rest);
    const shared: { -readonly [K in keyof SharedDisplay]?: SharedDisplay[K] } = {};
    if (pointBudget !== undefined) shared.pointBudget = pointBudget;
    if (markerOcclusion !== undefined) shared.markerOcclusion = markerOcclusion;
    if (Object.keys(shared).length > 0) this.sharedChange.emit(shared);
  }
}

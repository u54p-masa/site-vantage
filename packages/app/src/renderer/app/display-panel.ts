// 表示設定のパネル(機能設計 §2.6・§21.11・§47.2、詳細設計 §22.9・§47.6)。値は入力 display で受け、変更は displayChange で返す(2026-11-07 にペインごとの表示設定にした。帯の「⋯」は display-popover.ts が包む。右パネルの「表示」の区画(primary-display-panel.ts)は 2026-11-07 に除いた)。
// 並び(2026-11-07 ユーザー指示): 「点群品質の設定」→ 表示クオリティのプリセット 4 つ(3D モデルの操作パネルのショートカット model3d-ops-panel.ts の .mode-shortcut-grid と同じ格子のボタン。アイコンの下に文字)→
// 「詳細設定」で開閉する範囲・詳細度・最小ノードサイズ・上限 → 「点群表示の設定」→ 点群表示のプリセット 3 つ(カラー・データセット・X-Ray。pane-display.ts の DISPLAY_PRESETS)→ 「詳細設定」で開閉する点の色・透明度・点の大きさの方式・点の大きさ →
// プリセットと別の項目(ドールハウス表示・重なりの整理・エッジの強調・背景色。ドールハウスは入力 dollhouse、重なりの整理は入力 overlap を渡したときだけ出す。§74.5.2)。上限もペインごと(全ペイン共通の項目は無い)。ロケーションマーカーの遮蔽はこのパネルでなく帯のアイコンボタン(§20.5.12)。2026-11-05 に「表示の設定」の区画(settings-panel.ts)から分けた。
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { BACKGROUND_PRESETS, DEFAULT_BACKGROUND, SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import {
  CLOUD_DEPTH,
  CLOUD_MIN_NODE_PIXELS,
  CLOUD_QUALITY_PRESET_IDS,
  CLOUD_RANGE,
  POINT_COLOR_MODES,
  POINT_TRANSPARENCY,
  type CloudQualityPreset,
  type CloudQualitySettings,
  type PointColorMode,
  type QualityValueRange,
  budgetPatch,
  isPointColorMode,
  parseQualityValue,
  presetPatch,
  qualityValuePatch,
} from '../../shared/cloud-display.ts';
import type { OverlapRow } from '../services/cloud-overlap.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { DISPLAY_PRESET_IDS, type DisplayPresetId, type PaneDisplay, type PaneDisplayPatch, POINT_BUDGET_OPTIONS, displayPresetPatch, matchingDisplayPreset } from '../../shared/pane-display.ts';

type QualityKey = 'range' | 'maxDepth' | 'minNodePixels';

/** 表示設定のパネルのドールハウス表示の行(機能設計 §11.3)。 */
export interface DollhouseRow {
  readonly on: boolean;
  readonly disabled: boolean;
}

@Component({
  selector: 'sv-display-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.displayTitle') }}</div>
    <div class="body">
      <!-- 点群品質の設定: プリセット(格子のボタン)と「詳細設定」で開く個別の項目(範囲・詳細度・最小ノードサイズ・上限)。 -->
      <div class="group-title">{{ i18n.t('settings.qualityTitle') }}</div>
      <div class="shortcut-grid cols-4" role="group" data-testid="cloud-quality-presets" [attr.aria-label]="i18n.t('settings.qualityTitle')">
        @for (p of presetIds; track p) {
          <button type="button" class="shortcut" [class.active]="quality().preset === p" [attr.aria-pressed]="quality().preset === p" [attr.data-testid]="'cloud-quality-preset-' + p" (click)="onPreset(p)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="qualityIcons[p]" /></svg>
            <span>{{ i18n.t('settings.qualityPreset.' + p) }}</span>
          </button>
        }
      </div>
      <button type="button" class="more-toggle" data-testid="cloud-quality-more" [attr.aria-expanded]="qualityOpen()" (click)="qualityOpen.set(!qualityOpen())">
        <span class="chev" [class.open]="qualityOpen()"></span>{{ i18n.t('settings.advanced') }}
        @if (quality().preset === 'custom') {
          <span class="custom" data-testid="cloud-quality-custom">({{ i18n.t('settings.qualityPreset.custom') }})</span>
        }
      </button>
      @if (qualityOpen()) {
        <div class="more" data-testid="cloud-quality-panel">
          @for (q of qualityRows; track q.key) {
            <label class="field">
              <span class="name wide">{{ i18n.t(q.label) }}</span>
              <input type="range" [attr.data-testid]="q.testId" [min]="q.range.min" [max]="q.range.max" [step]="q.range.step" [value]="quality()[q.key]" (change)="onQuality(q.key, $any($event.target).value, $event)" />
              <input type="number" class="num" [attr.data-testid]="q.testId + '-input'" [min]="q.range.min" [max]="q.range.max" [step]="q.range.step" [value]="quality()[q.key]" (change)="onQuality(q.key, $any($event.target).value, $event)" />
            </label>
          }
          <label class="field">
            <span class="name wide">{{ i18n.t('settings.budget') }}</span>
            <select data-testid="point-budget" (change)="onBudget($event)">
              @for (b of budgetOptions; track b) {
                <option [value]="b" [selected]="b === budget()">{{ budgetLabel(b) }}</option>
              }
            </select>
          </label>
        </div>
      }
      <hr class="divider" />
      <!-- 点群表示の設定: プリセット(カラー・データセット・X-Ray)と「詳細設定」で開く個別の項目(点の色・透明度・点の大きさの方式・点の大きさ)。 -->
      <div class="group-title">{{ i18n.t('settings.displayPresetTitle') }}</div>
      <div class="shortcut-grid cols-3" role="group" data-testid="display-presets" [attr.aria-label]="i18n.t('settings.displayPresetTitle')">
        @for (p of displayPresetIds; track p) {
          <button type="button" class="shortcut" [class.active]="displayPreset() === p" [attr.aria-pressed]="displayPreset() === p" [attr.data-testid]="'display-preset-' + p" (click)="onDisplayPreset(p)">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path [attr.d]="displayIcons[p]" /></svg>
            <span>{{ i18n.t('settings.displayPreset.' + p) }}</span>
          </button>
        }
      </div>
      <button type="button" class="more-toggle" data-testid="display-more" [attr.aria-expanded]="displayOpen()" (click)="displayOpen.set(!displayOpen())">
        <span class="chev" [class.open]="displayOpen()"></span>{{ i18n.t('settings.advanced') }}
      </button>
      @if (displayOpen()) {
        <div class="more" data-testid="display-detail-panel">
          <label class="field">
            <span class="name">{{ i18n.t('settings.pointColor') }}</span>
            <select data-testid="point-color-mode" (change)="onColorMode($event)">
              @for (m of colorModes; track m) {
                <option [value]="m" [selected]="m === colorMode()">{{ i18n.t(colorModeLabels[m]) }}</option>
              }
            </select>
          </label>
          <label class="field">
            <span class="name">{{ i18n.t('settings.pointTransparency') }}</span>
            <input type="range" data-testid="point-transparency" [min]="transparency.min" [max]="transparency.max" [step]="transparency.step" [value]="pointTransparency()" (change)="onTransparency($any($event.target).value)" />
            <input type="number" class="num" data-testid="point-transparency-input" [min]="transparency.min" [max]="transparency.max" [step]="transparency.step" [value]="pointTransparency()" (change)="onTransparency($any($event.target).value, $event)" />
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
        </div>
      }
      <hr class="divider" />
      <!-- プリセットと別の項目: ドールハウス表示・エッジの強調・背景色。ドールハウスはペインの表示設定(PaneDisplay)でなく視点の状態なので、値は入力 dollhouse で受け、変更は dollhouseChange で返す(機能設計 §11.3・§47.2。2026-11-07 ユーザー指示で帯のボタンから移した)。 -->
      @if (dollhouse(); as d) {
        <label class="field check">
          <input type="checkbox" data-testid="view-dollhouse-toggle" [checked]="d.on" [disabled]="d.disabled" (change)="onDollhouse($event)" />
          <span>{{ i18n.t('view.dollhouseDisplay') }}</span>
        </label>
      }
      <!-- 重なりの整理(アプリ全体で 1 つの設定。行は入力 overlap で受け、null(機能の口が偽のサイト・右パネル)なら出さない。進み具合はチェックの横で、<label> の外(文を押しても入切が替わらない)。詳細設計 §74.5.2)。 -->
      @if (overlap(); as o) {
        <div class="field check" [title]="i18n.t('settings.cloudOverlapTitle')">
          <label class="check-label">
            <input type="checkbox" data-testid="cloud-overlap" [checked]="o.on" (change)="onOverlap($event)" />
            <span>{{ i18n.t('settings.cloudOverlap') }}</span>
          </label>
          @if (o.status; as st) {
            <span data-testid="cloud-overlap-status">{{ overlapStatus(st) }}</span>
          }
        </div>
      }
      <label class="field check">
        <input type="checkbox" data-testid="cloud-edl" [checked]="edl()" (change)="onEdl($event)" />
        <span>{{ i18n.t('settings.edl') }}</span>
      </label>
      <div class="field">
        <span class="name">{{ i18n.t('settings.background') }}</span>
        <input type="color" data-testid="background-color" [value]="background()" (change)="onBackground($event)" />
        @for (p of presets; track p.color) {
          <button type="button" class="swatch" [attr.data-testid]="'background-preset-' + p.key" [class.on]="background() === p.color" [attr.aria-pressed]="background() === p.color" [style.background]="p.color" [title]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" [attr.aria-label]="i18n.t('settings.backgroundPreset', { name: i18n.t(p.label) })" (click)="setBackground(p.color)"></button>
        }
        <button type="button" class="btn btn-sm" data-testid="background-reset" [disabled]="background() === defaultBackground" (click)="setBackground(defaultBackground)">{{ i18n.t('settings.backgroundReset') }}</button>
      </div>
    </div>
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .group-title { margin: 2px 0 6px; font-weight: 600; color: var(--app-fg); }
    /* プリセットの格子(3D モデルの操作パネルの .mode-shortcut-grid と同じ 44 px の段・4 px の隙間) */
    .shortcut-grid { display: grid; grid-auto-rows: 44px; gap: 4px; margin-bottom: 4px; }
    .shortcut-grid.cols-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .shortcut-grid.cols-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .shortcut { min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; padding: 4px 1px 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--surface); color: var(--app-fg); cursor: pointer; transition: transform 0.05s ease, border-color 0.1s ease; }
    .shortcut:hover:not(.active) { border-color: var(--accent); }
    .shortcut:active { transform: scale(0.96); }
    .shortcut.active { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--surface)); }
    .shortcut svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.4; stroke-linecap: round; stroke-linejoin: round; }
    .shortcut span { max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 10px; line-height: 1.15; color: var(--muted); }
    .shortcut.active span { color: var(--app-fg); }
    .more-toggle { display: inline-flex; align-items: center; gap: 5px; margin: 0 0 6px; padding: 2px 4px; font-size: 12px; color: var(--muted); background: none; border: none; border-radius: 4px; cursor: pointer; }
    .more-toggle:hover { color: var(--app-fg); background: var(--surface); }
    .chev { width: 0; height: 0; border-left: 4px solid transparent; border-right: 4px solid transparent; border-top: 5px solid currentColor; transform: rotate(-90deg); transition: transform 0.1s ease; }
    .chev.open { transform: none; }
    .custom { color: var(--faint); }
    .divider { margin: 4px 0 8px; border: none; border-top: 1px solid var(--border); }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    .name.wide { width: 120px; }
    .more { padding-left: 8px; }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    input.num { flex: none; width: 56px; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .value { flex: none; width: 36px; text-align: right; }
    input[type='color'] { width: 28px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
    .swatch { flex: none; width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .field.check input { flex: none; }
    .check-label { display: flex; align-items: center; gap: 8px; }
    .swatch.on { outline: 2px solid var(--accent); outline-offset: 1px; }
  `,
})
export class DisplayPanel {
  protected readonly i18n = inject(I18nService);
  /** 表示設定(プライマリは AppSettings の値、副ペインはそのペインの display)。 */
  readonly display = input.required<PaneDisplay>();
  readonly displayChange = output<PaneDisplayPatch>();
  /** ドールハウス表示の行(押した見た目と押せないか)。null なら行を出さない(右パネルの「表示」の区画)。 */
  readonly dollhouse = input<DollhouseRow | null>(null);
  /** ドールハウス表示の入切(真 = ドールハウス)。 */
  readonly dollhouseChange = output<boolean>();
  /** 重なりの整理の行(CloudOverlapService.row)。null なら行を出さない(詳細設計 §74.5.2)。 */
  readonly overlap = input<OverlapRow | null>(null);
  /** 重なりの整理の入切。 */
  readonly overlapChange = output<boolean>();
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly colorModes = POINT_COLOR_MODES;
  protected readonly colorModeLabels: Readonly<Record<PointColorMode, string>> = { rgb: 'settings.pointColorRgb', dataset: 'settings.pointColorDataset', mono: 'settings.pointColorMono' };
  protected readonly transparency = POINT_TRANSPARENCY;
  protected readonly presetIds = CLOUD_QUALITY_PRESET_IDS;
  protected readonly displayPresetIds = DISPLAY_PRESET_IDS;
  protected readonly budgetOptions = POINT_BUDGET_OPTIONS;
  /** 表示クオリティのプリセットの絵柄: 速度 = 稲妻、バランス = 天秤、品質 = 宝石、アウトドア = 山と太陽。 */
  protected readonly qualityIcons: Readonly<Record<CloudQualityPreset, string>> = {
    highPerformance: 'M9 1.5 3.5 9h4l-1 5.5L12.5 7h-4z',
    balanced: 'M8 2.5v11M4.5 13.5h7M8 4.5 3 6M8 4.5l5 1.5M1.5 9.5 3 6l1.5 3.5a1.5 1.5 0 0 1-3 0M11.5 9.5 13 6l1.5 3.5a1.5 1.5 0 0 1-3 0',
    highQuality: 'M4 2.5h8l2.5 4L8 13.5 1.5 6.5zM1.5 6.5h13M5.5 6.5 8 13.5l2.5-7M4 2.5l1.5 4M12 2.5l-1.5 4',
    outdoor: 'M1.5 13.5l4.5-7 3 4.5 2-3 3.5 5.5zM13.5 4a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0',
  };
  /** 点群表示のプリセットの絵柄: カラー = パレット、データセット = 重なった層、X-Ray = 目。 */
  protected readonly displayIcons: Readonly<Record<DisplayPresetId, string>> = {
    color: 'M8 2a6 6 0 1 0 0 12c1.2 0 1.5-.8 1.2-1.5-.4-.9.2-1.5 1.1-1.5h1.2A2.5 2.5 0 0 0 14 8.5 6.3 6.3 0 0 0 8 2zM5 8h.01M7 5h.01M10.5 5.5h.01',
    dataset: 'M8 2.5 14 5.5 8 8.5 2 5.5zM2 8.5l6 3 6-3M2 11.5l6 3 6-3',
    xray: 'M2 8c1.5-3 3.5-4.5 6-4.5s4.5 1.5 6 4.5c-1.5 3-3.5 4.5-6 4.5S3.5 11 2 8zM8 8h.01M8 5.5v5',
  };
  protected readonly qualityRows: readonly { readonly key: QualityKey; readonly label: string; readonly testId: string; readonly range: QualityValueRange }[] = [
    { key: 'range', label: 'settings.qualityRange', testId: 'cloud-quality-range', range: CLOUD_RANGE },
    { key: 'maxDepth', label: 'settings.qualityDepth', testId: 'cloud-quality-depth', range: CLOUD_DEPTH },
    { key: 'minNodePixels', label: 'settings.qualityMinNode', testId: 'cloud-quality-min-node', range: CLOUD_MIN_NODE_PIXELS },
  ];
  /** 「詳細設定」を開いているか(2 つ。保存しない)。 */
  protected readonly qualityOpen = signal(false);
  protected readonly displayOpen = signal(false);
  protected readonly colorMode = computed(() => this.display().pointColorMode);
  protected readonly edl = computed(() => this.display().edl);
  protected readonly pointTransparency = computed(() => this.display().pointTransparency);
  protected readonly quality = computed<CloudQualitySettings>(() => this.display().cloudQuality);
  protected readonly budget = computed(() => this.display().pointBudget);
  protected readonly size = computed(() => this.display().pointSize);
  protected readonly sizeMode = computed(() => this.display().pointSizeMode);
  protected readonly attenuatedSize = computed(() => this.display().attenuatedPointSize);
  protected readonly background = computed(() => this.display().background);
  protected readonly defaultBackground = DEFAULT_BACKGROUND;
  /** 今の表示設定に一致する点群表示のプリセット(無ければ押した見た目のボタンは無い)。 */
  protected readonly displayPreset = computed(() => matchingDisplayPreset(this.display()));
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

  protected onDollhouse(e: Event): void {
    this.dollhouseChange.emit((e.target as HTMLInputElement).checked);
  }

  protected onOverlap(e: Event): void {
    this.overlapChange.emit((e.target as HTMLInputElement).checked);
  }

  /** 重なりの整理の進み具合と知らせの文(§74.5.2)。 */
  protected overlapStatus(st: NonNullable<OverlapRow['status']>): string {
    if (st.kind === 'counting') return this.i18n.t('settings.cloudOverlapCounting', { percent: st.percent });
    return this.i18n.t(st.kind === 'tooMany' ? 'settings.cloudOverlapTooMany' : 'settings.cloudOverlapStopped');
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

  /** 表示クオリティのプリセット(範囲・詳細度・上限をその値にする)。 */
  protected onPreset(id: string): void {
    const p = presetPatch(id);
    if (p !== null) this.#emit(p);
  }

  /** 点群表示のプリセット(点の色・透明度・点の大きさの方式と値をその値にする)。 */
  protected onDisplayPreset(id: string): void {
    const p = displayPresetPatch(id);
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

  protected setBackground(color: string): void {
    if (color !== this.background()) this.#emit({ background: color });
  }

  #emit(p: PaneDisplayPatch): void {
    this.displayChange.emit(p);
  }
}

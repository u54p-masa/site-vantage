// 表示の設定(機能設計 §2.6・§9.3・§11.5)。変えた時点で表示に効かせて保存する。クロップの入切と箱のリセット、ドールハウスの天井の高さ(階とスライダー)もここに置く。
// 推論の部品の項(機能設計 §14.5.7)は推論の部品が無い PC でも出し、押すと推論の部品のダイアログを出す。
// プレートの読み取りのグループの編集の入口(機能設計 §15.11.6)もここに置く。条件(§15.14)はプレートの読み取りの節の詳細の条件で変える。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { BIM_OBJECTS_DEFAULTS, BIM_OBJECTS_RANGES, type BimObjectConditionKey, objectConditionOk, objectConditionsPairOk } from '../../shared/bim-object-api.ts';
import { BACKGROUND_PRESETS, DEFAULT_BACKGROUND, SETTINGS_LIMITS } from '../../shared/bridge-api.ts';
import { AiStatusService } from '../services/ai-status.service.ts';
import { CropService } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { PlateGroupsService } from '../services/plate-groups.service.ts';
import { ceilingToSlider, floorOptions, matchFloor, sliderSteps, sliderToCeiling } from '../view/ceiling.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { InferenceDialog } from './inference-dialog.ts';

/** 割合の項目と点の数の項目(他は長さ)。 */
const OBJECT_PERCENT: ReadonlySet<BimObjectConditionKey> = new Set(['explainPipeRatio', 'nameRatio']);
const OBJECT_COUNT: ReadonlySet<BimObjectConditionKey> = new Set(['minClusterPoints', 'contactPoints']);

@Component({
  selector: 'sv-settings-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InferenceDialog],
  template: `
    <div class="panel-head">{{ i18n.t('settings.title') }}</div>
    <div class="body">
      <label class="field">
        <span class="name">{{ i18n.t('settings.budget') }}</span>
        <select data-testid="point-budget" (change)="onBudget($event)">
          @for (b of limits.pointBudget.options; track b) {
            <option [value]="b" [selected]="b === budget()">{{ budgetLabel(b) }}</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointSizeMode') }}</span>
        <select data-testid="point-size-mode" (change)="onSizeMode($event)">
          <option value="attenuated" [selected]="sizeMode() === 'attenuated'">{{ i18n.t('settings.pointSizeAttenuated') }}</option>
          <option value="fixed" [selected]="sizeMode() === 'fixed'">{{ i18n.t('settings.pointSizeFixed') }}</option>
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.pointSize') }}</span>
        @if (sizeMode() === 'fixed') {
          <input type="range" data-testid="point-size" [min]="limits.pointSize.min" [max]="limits.pointSize.max" step="1" [value]="size()" (input)="onSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.pointSizeValue', { size: size() }) }}</span>
        } @else {
          <input type="range" data-testid="point-size" [min]="limits.attenuatedPointSize.min" [max]="limits.attenuatedPointSize.max" [step]="limits.attenuatedPointSize.step" [value]="attenuatedSize()" (input)="onAttenuatedSize($event)" />
          <span class="value" data-testid="point-size-value">{{ i18n.t('settings.attenuatedValue', { size: attenuatedSize().toFixed(2) }) }}</span>
        }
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
        <span class="name">{{ i18n.t('settings.crop') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="crop-toggle" [title]="i18n.t('settings.cropTitle')" [attr.aria-label]="i18n.t('settings.cropTitle')" [checked]="crop.active()" [disabled]="!crop.canToggle()" (change)="onCrop($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <div class="field">
        <span class="name"></span>
        <button type="button" class="btn btn-sm" data-testid="crop-reset" [title]="i18n.t('settings.cropResetTitle')" [attr.aria-label]="i18n.t('settings.cropResetTitle')" [disabled]="!crop.canReset()" (click)="crop.reset()">{{ i18n.t('settings.cropReset') }}</button>
      </div>
      <div class="sub">{{ i18n.t('settings.floorCut') }}</div>
      <label class="field">
        <span class="name">{{ i18n.t('settings.floorCut') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="floor-cut-toggle" [title]="i18n.t('settings.floorCutTitle')" [attr.aria-label]="i18n.t('settings.floorCutTitle')" [checked]="dollhouse.cut()" [disabled]="!dollhouse.canToggle()" (change)="onCut($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('settings.floor') }}</span>
        <select data-testid="floor-cut-floor" [disabled]="!dollhouse.cut()" (change)="onFloor($event)">
          <option value="none" [selected]="floorValue() === 'none'">{{ i18n.t('settings.noCut') }}</option>
          @for (o of options(); track $index) {
            <option [value]="$index" [selected]="floorValue() === '' + $index">{{ o.label }}</option>
          }
          @if (floorValue() === 'custom') {
            <option value="custom" disabled selected>{{ i18n.t('settings.customHeight') }}</option>
          }
        </select>
      </label>
      @if (dollhouse.floorsState() === 'failed') {
        <div class="field"><span class="name"></span><span class="error" data-testid="floor-cut-floors-failed">{{ i18n.t('settings.floorsFailed') }}</span></div>
      }
      <label class="field">
        <span class="name">{{ i18n.t('settings.ceiling') }}</span>
        <input type="range" data-testid="floor-cut-height" min="0" [max]="steps()" step="1" [value]="sliderValue()" [disabled]="!dollhouse.cut() || box() === null" (input)="onSlide($event)" (change)="dollhouse.commitSlide()" />
        <span class="value wide" data-testid="floor-cut-height-value">{{ ceilingText() }}</span>
      </label>
      <label class="field check">
        <input type="checkbox" data-testid="show-pois" [checked]="showPois()" (change)="onShowPois($event)" />
        <span>{{ i18n.t('settings.showPois') }}</span>
      </label>
      <div class="field">
        <span class="name">{{ i18n.t('aiLabel.install.open') }}</span>
        <button type="button" class="btn btn-sm" data-testid="inference-open" (click)="ai.openDialog()">{{ i18n.t('aiLabel.install.openButton') }}</button>
      </div>
      <div class="field">
        <span class="name">{{ i18n.t('plates.settingsGroups') }}</span>
        <button type="button" class="btn btn-sm" data-testid="settings-plate-groups" (click)="plateGroups.open()">{{ i18n.t('plates.editGroups') }}</button>
      </div>
      <div class="sub">{{ i18n.t('bim.settings.title') }}</div>
      <label class="field">
        <span class="name">{{ i18n.t('bim.settings.wallThickness') }}</span>
        <select data-testid="bim-wall-thickness" (change)="onThickness('wallThickness', $event)">
          @for (mm of thicknessesMm; track mm) {
            <option [value]="mm" [selected]="mm === wallMm()">{{ mm }} mm</option>
          }
        </select>
      </label>
      <label class="field">
        <span class="name">{{ i18n.t('bim.settings.slabThickness') }}</span>
        <select data-testid="bim-slab-thickness" (change)="onThickness('slabThickness', $event)">
          @for (mm of thicknessesMm; track mm) {
            <option [value]="mm" [selected]="mm === slabMm()">{{ mm }} mm</option>
          }
        </select>
      </label>
      <div class="sub" data-testid="bim-objects-settings">{{ i18n.t('bim.settings.objects') }}</div>
      @for (k of objectKeys; track k) {
        <label class="field">
          <span class="name">{{ i18n.t('bim.settings.object.' + k) }}</span>
          <input
            class="num"
            type="number"
            [attr.data-testid]="'bim-object-' + k"
            [attr.min]="objectShown(k, ranges[k].min)"
            [attr.max]="objectShown(k, ranges[k].max)"
            [attr.step]="objectShown(k, ranges[k].step)"
            [value]="objectShown(k, objectValue(k))"
            (change)="onObject(k, $any($event.target))"
          />
          <span class="unit">{{ objectUnit(k) }}</span>
        </label>
        @if (objectError() === k) {
          <div class="error" data-testid="bim-object-range">{{ i18n.t('bim.settings.objectRange', { min: objectShown(k, ranges[k].min), max: objectShown(k, ranges[k].max), step: objectShown(k, ranges[k].step), unit: objectUnit(k) }) }}</div>
        }
      }
      @if (objectError() === 'pair') {
        <div class="error" data-testid="bim-object-pair">{{ i18n.t('bim.settings.objectPair') }}</div>
      }
    </div>
    <sv-inference-dialog />
  `,
  styles: `
    .body { padding: 8px; font-size: 12px; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    select { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    input { flex: 1; min-width: 0; accent-color: var(--accent); }
    .value { flex: none; width: 36px; text-align: right; }
    .value.wide { width: 64px; }
    .sub { margin: 12px 0 6px; font-weight: 600; }
    input[type='color'] { width: 28px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
    .swatch { flex: none; width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .swatch.on { outline: 2px solid var(--accent); outline-offset: 1px; }
    .error { flex: 1; color: var(--state-danger-text); }
    .num { width: 80px; padding: 2px 4px; text-align: right; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .unit { color: var(--muted); }
    .switch { position: relative; flex: none; width: 34px; height: 18px; }
    .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .switch input:disabled { cursor: default; }
    .track { position: absolute; inset: 0; pointer-events: none; background: var(--control-border); border-radius: 9px; transition: background-color 0.15s; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; background: var(--on-emphasis); border-radius: 50%; transition: transform 0.15s; }
    .switch input:checked + .track { background: var(--accent); }
    .switch input:checked + .track::after { transform: translateX(16px); }
    .switch input:disabled + .track { opacity: 0.5; }
    .switch input:focus-visible + .track { box-shadow: 0 0 0 2px var(--accent); }
    .check { gap: 6px; cursor: pointer; }
    .check input { flex: none; margin: 0; }
  `,
})
export class SettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  protected readonly crop = inject(CropService);
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly ai = inject(AiStatusService);
  protected readonly plateGroups = inject(PlateGroupsService);
  protected readonly limits = SETTINGS_LIMITS;
  protected readonly budget = computed(() => this.#settings.settings().pointBudget);
  protected readonly size = computed(() => this.#settings.settings().pointSize);
  protected readonly sizeMode = computed(() => this.#settings.settings().pointSizeMode);
  protected readonly attenuatedSize = computed(() => this.#settings.settings().attenuatedPointSize);
  protected readonly background = computed(() => this.#settings.settings().background);
  protected readonly defaultBackground = DEFAULT_BACKGROUND;
  /** 背景色のプリセット(詳細設計 §12.14)。 */
  protected readonly presets = BACKGROUND_PRESETS.map((color, i) => ({ color, key: (['black', 'dark', 'gray', 'white'] as const)[i]!, label: (['settings.backgroundBlack', 'settings.backgroundDark', 'settings.backgroundGray', 'settings.backgroundWhite'] as const)[i]! }));
  /** サイトの箱(スライダーの範囲)。 */
  protected readonly box = computed(() => this.dollhouse.siteBox());
  protected readonly options = computed(() => floorOptions(this.dollhouse.floors()));
  /** 今の高さ(ドールハウスの間でなくても値を出す。決めていなければ既定)。 */
  readonly #shown = computed<number | null>(() => {
    const c = this.dollhouse.ceiling();
    return c === undefined ? this.dollhouse.defaultHeight() : c;
  });
  /** 選択欄の値: none(切らない)・項目の番号・custom(どの階とも合わない)。 */
  protected readonly floorValue = computed(() => {
    const h = this.#shown();
    if (h === null) return 'none';
    const f = matchFloor(h, this.dollhouse.floors());
    const i = f === null ? -1 : this.options().findIndex((o) => o.floor === f);
    return i < 0 ? 'custom' : String(i);
  });
  protected readonly steps = computed(() => {
    const b = this.box();
    return b === null ? 1 : sliderSteps(b);
  });
  protected readonly sliderValue = computed(() => {
    const b = this.box();
    return b === null ? 1 : ceilingToSlider(this.#shown(), b);
  });
  protected readonly ceilingText = computed(() => {
    const h = this.#shown();
    return h === null ? this.i18n.t('settings.noCut') : this.i18n.t('settings.ceilingValue', { height: h.toFixed(1) });
  });
  protected readonly showPois = computed(() => this.#settings.settings().showPois);
  /** 部材の当てはめの既定の厚み(10〜1,000 mm の 10 mm 刻み。機能設計 §17.13)。 */
  protected readonly thicknessesMm = Array.from({ length: 100 }, (_, i) => (i + 1) * 10);
  protected readonly wallMm = computed(() => Math.round(this.#settings.settings().bim.wallThickness * 1000));
  protected readonly slabMm = computed(() => Math.round(this.#settings.settings().bim.slabThickness * 1000));

  /** オブジェクト化の条件(機能設計 §19.12。長さは cm、割合は %、点の数はそのまま出す)。 */
  protected readonly objectKeys = Object.keys(BIM_OBJECTS_DEFAULTS) as BimObjectConditionKey[];
  protected readonly ranges = BIM_OBJECTS_RANGES;
  protected readonly objectError = signal<BimObjectConditionKey | 'pair' | null>(null);

  protected objectValue(k: BimObjectConditionKey): number {
    return this.#settings.settings().bim.objects[k];
  }

  /** 表示の単位(長さは cm、割合は %、点はそのまま)。 */
  protected objectUnit(k: BimObjectConditionKey): string {
    return OBJECT_PERCENT.has(k) ? '%' : OBJECT_COUNT.has(k) ? this.i18n.t('bim.settings.pointsUnit') : 'cm';
  }

  protected objectShown(k: BimObjectConditionKey, v: number): number {
    return OBJECT_COUNT.has(k) ? v : Math.round(v * 100 * 1000) / 1000;
  }

  protected onObject(k: BimObjectConditionKey, input: HTMLInputElement): void {
    const shown = Number(input.value);
    const value = OBJECT_COUNT.has(k) ? shown : shown / 100;
    if (!objectConditionOk(k, value)) {
      this.objectError.set(k);
      input.value = String(this.objectShown(k, this.objectValue(k)));
      return;
    }
    const next = { ...this.#settings.settings().bim.objects, [k]: value };
    if (!objectConditionsPairOk(next)) {
      this.objectError.set('pair');
      input.value = String(this.objectShown(k, this.objectValue(k)));
      return;
    }
    this.objectError.set(null);
    void this.#settings.patch({ bim: { objects: { [k]: value } } });
  }

  protected onThickness(key: 'wallThickness' | 'slabThickness', e: Event): void {
    const mm = Number((e.target as HTMLSelectElement).value);
    void this.#settings.patch({ bim: { [key]: Math.round(mm) / 1000 } });
  }

  protected budgetLabel(points: number): string {
    if (this.i18n.language() === 'en') return this.i18n.t('settings.budgetMillion', { count: points / 1_000_000 });
    return points >= 100_000_000 ? this.i18n.t('settings.budgetOku', { count: points / 100_000_000 }) : this.i18n.t('settings.budgetMillion', { count: (points / 10_000).toLocaleString('ja') });
  }

  protected onBudget(e: Event): void {
    void this.#settings.patch({ pointBudget: Number((e.target as HTMLSelectElement).value) });
  }

  protected onSize(e: Event): void {
    void this.#settings.patch({ pointSize: Number((e.target as HTMLInputElement).value) });
  }

  protected onSizeMode(e: Event): void {
    const v = (e.target as HTMLSelectElement).value;
    if (v === 'fixed' || v === 'attenuated') void this.#settings.patch({ pointSizeMode: v });
  }

  protected onAttenuatedSize(e: Event): void {
    void this.#settings.patch({ attenuatedPointSize: Math.round(Number((e.target as HTMLInputElement).value) * 100) / 100 });
  }

  protected onBackground(e: Event): void {
    this.setBackground((e.target as HTMLInputElement).value.toLowerCase());
  }

  protected setBackground(color: string): void {
    if (color !== this.background()) void this.#settings.patch({ background: color });
  }

  protected onCut(e: Event): void {
    this.dollhouse.setCut((e.target as HTMLInputElement).checked);
  }

  protected onFloor(e: Event): void {
    const value = (e.target as HTMLSelectElement).value;
    if (value === 'none') this.dollhouse.selectFloor(null);
    else this.dollhouse.selectFloor(this.options()[Number(value)]?.floor ?? null);
  }

  protected onSlide(e: Event): void {
    const b = this.box();
    if (b !== null) this.dollhouse.slide(sliderToCeiling(Number((e.target as HTMLInputElement).value), b));
  }

  protected onCrop(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.crop.setEnabled(input.checked);
    // 入れられなかったとき(サイトの箱が無い)はスイッチを状態へ戻す。
    input.checked = this.crop.active();
  }

  protected onShowPois(e: Event): void {
    void this.#settings.patch({ showPois: (e.target as HTMLInputElement).checked });
  }
}

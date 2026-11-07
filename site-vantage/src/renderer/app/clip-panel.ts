// 右パネルの「断面」の区画(機能設計 §9.3・§9.12・§9.13・§11.5・§21.11、詳細設計 §22.9)。クロップの入切・箱の編集の入切・ギズモの表示と箱のリセット、階の切り取り(階とスライダー)。
// 2026-11-05 に「表示の設定」の区画(settings-panel.ts)から分けた。スペースクリアは 2026-11-07 に単独の区画(hide-volume-panel.ts)へ分けた。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { CropService } from '../services/crop.service.ts';
import { DollhouseService } from '../services/dollhouse.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { ceilingToSlider, floorOptions, matchFloor, sliderSteps, sliderToCeiling } from '../view/ceiling.ts';

@Component({
  selector: 'sv-clip-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('settings.clipTitle') }}</div>
    <div class="body">
      <label class="field">
        <span class="name">{{ i18n.t('settings.crop') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="crop-toggle" [title]="i18n.t('settings.cropTitle')" [attr.aria-label]="i18n.t('settings.cropTitle')" [checked]="crop.active()" [disabled]="!crop.canToggle()" (change)="onCrop($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <!-- 箱の編集の入切(機能設計 §9.12)。クロップ中だけ押せる。 -->
      <label class="field">
        <span class="name">{{ i18n.t('settings.cropEdit') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="crop-edit" [title]="i18n.t('settings.cropEditTitle')" [attr.aria-label]="i18n.t('settings.cropEditTitle')" [checked]="crop.edit()" [disabled]="!crop.canEdit()" (change)="onCropEdit($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <!-- XYZ 軸と回転のギズモの表示(機能設計 §9.13)。設定 cropGizmo で、既定は切。クロップしていない間も変えられる。 -->
      <label class="field">
        <span class="name">{{ i18n.t('settings.cropGizmo') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="crop-gizmo-toggle" [title]="i18n.t('settings.cropGizmoTitle')" [attr.aria-label]="i18n.t('settings.cropGizmoTitle')" [checked]="settings.settings().cropGizmo" (change)="onCropGizmo($event)" />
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
    </div>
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
    .error { flex: 1; color: var(--state-danger-text); }
    .switch { position: relative; flex: none; width: 34px; height: 18px; }
    .switch input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
    .switch input:disabled { cursor: default; }
    .track { position: absolute; inset: 0; pointer-events: none; background: var(--control-border); border-radius: 9px; transition: background-color 0.15s; }
    .track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; background: var(--on-emphasis); border-radius: 50%; transition: transform 0.15s; }
    .switch input:checked + .track { background: var(--accent); }
    .switch input:checked + .track::after { transform: translateX(16px); }
    .switch input:disabled + .track { opacity: 0.5; }
    .switch input:focus-visible + .track { box-shadow: 0 0 0 2px var(--accent); }
  `,
})
export class ClipPanel {
  protected readonly i18n = inject(I18nService);
  protected readonly crop = inject(CropService);
  protected readonly dollhouse = inject(DollhouseService);
  protected readonly settings = inject(SettingsService);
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

  protected onCropEdit(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.crop.setEdit(input.checked);
    input.checked = this.crop.edit();
  }

  protected onCropGizmo(e: Event): void {
    void this.settings.patch({ cropGizmo: (e.target as HTMLInputElement).checked });
  }
}

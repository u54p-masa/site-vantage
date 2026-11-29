// 属性編集のモードに足すマスクの処理の欄(詳細設計 §73.5.4、統合の手順 4 の設計 §5.5)。客の attributes(§62.28.2)として、操作パネルの名前の欄の下に置かれる。
// パノラマ(ぼかす / モザイク / べた塗り / なし)と点群(切り取り / ぼかす / モザイク / べた塗り)の方式のボタン、ぼかす・モザイクのときは強さのスライダーと値、
// べた塗りのときは色の見本・平均の色・任意の色(パノラマだけ ㊙ の模様も)。値は MaskService.draft で、変えるたびに setPanorama・setPointCloud で書く。
// 数値の欄は持たない(持ち込まない操作。統合の手順 4 の設計 §2.2)。強さの値はスライダーの横に文字で出す。
// 処理の欄の下に、直している区画が写るパノラマの一覧を出す(§73.13.4)。行を押すとそのパノラマへ移る。追加のセッション(まだ保存していない区画)は「保存すると数えます」。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { CloudProcess, VolumePanoramaMethod } from '../../shared/be-core.ts';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MaskPreviewService } from '../services/mask-preview.service.ts';
import { MaskService } from '../services/mask.service.ts';
import { PanoViewService } from '../services/pano-view.service.ts';
import { SiteService } from '../services/site.service.ts';
import { maskCountNotes, maskCountText, maskHitRows, type MaskHitRow } from './mask-count-ui.ts';
import { SvTooltip } from './tooltip.ts';
import {
  MASK_CLOUD_METHODS,
  MASK_FILL_AVERAGE,
  MASK_FILL_SECRET,
  MASK_PANORAMA_METHODS,
  MASK_STRENGTH_DEG_MIN,
  MASK_STRENGTH_DEG_STEP,
  MASK_SWATCH_NAMES,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
  clampStrengthCm,
  clampStrengthDeg,
  maskColorInputValue,
  maskHasStrength,
  maskSwatches,
} from './mask-ui.ts';

type Target = 'panorama' | 'pointCloud';

@Component({
  selector: 'sv-mask-attributes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SvTooltip],
  template: `
    @if (mask.draft(); as d) {
      <div class="mask-attributes" data-testid="mask-attributes">
        <!-- パノラマの処理 -->
        <div class="process" data-testid="mask-attr-panorama">
          <span class="label">{{ i18n.t('mask.attr.panorama') }}</span>
          <span class="methods" role="group" [attr.aria-label]="i18n.t('mask.attr.panorama')">
            @for (m of panoramaMethods; track m) {
              <button type="button" class="method" [attr.data-testid]="'mask-attr-panorama-' + m" [class.active]="d.panorama.method === m" [attr.aria-pressed]="d.panorama.method === m" (click)="setPanoramaMethod(m)">{{ i18n.t('mask.method.' + m) }}</button>
            }
          </span>
          @if (panoramaStrengthShown()) {
            <label class="strength">
              <span>{{ i18n.t('mask.attr.strength') }}</span>
              <input type="range" data-testid="mask-attr-panorama-strength" [min]="degMin" [max]="degMax" [step]="degStep" [value]="d.panorama.strengthDeg" (input)="setPanoramaStrength(numberOf($event))" />
              <span class="value" data-testid="mask-attr-panorama-strength-value">{{ i18n.t('mask.attr.deg', { value: degText(d.panorama.strengthDeg) }) }}</span>
            </label>
          }
          @if (panoramaColorShown()) {
            <div class="swatches" role="group" data-testid="mask-attr-panorama-colors" [attr.aria-label]="i18n.t('mask.attr.color')">
              @for (c of panoramaSwatches; track c) {
                <button type="button" class="swatch" [attr.data-testid]="'mask-attr-panorama-color-' + swatchName(c)" [class.average]="c === average" [class.secret]="c === secret" [class.active]="d.panorama.fillColor === c" [attr.aria-pressed]="d.panorama.fillColor === c" [style.background]="swatchBackground(c)" [title]="swatchLabel(c)" [attr.aria-label]="swatchLabel(c)" (click)="setPanoramaColor(c)"></button>
              }
              <input type="color" class="other" data-testid="mask-attr-panorama-color-other" [title]="i18n.t('mask.fill.other')" [attr.aria-label]="i18n.t('mask.fill.other')" [value]="colorInput(d.panorama.fillColor)" (change)="setPanoramaColor(textOf($event))" />
            </div>
          }
        </div>
        <!-- 点群の処理 -->
        <div class="process" data-testid="mask-attr-cloud">
          <span class="label">{{ i18n.t('mask.attr.pointCloud') }}</span>
          <span class="methods" role="group" [attr.aria-label]="i18n.t('mask.attr.pointCloud')">
            @for (m of cloudMethods; track m) {
              <button type="button" class="method" [attr.data-testid]="'mask-attr-cloud-' + m" [class.active]="d.pointCloud.method === m" [attr.aria-pressed]="d.pointCloud.method === m" (click)="setCloudMethod(m)">{{ i18n.t('mask.cloud.' + m) }}</button>
            }
          </span>
          @if (cloudStrengthShown()) {
            <label class="strength">
              <span>{{ i18n.t('mask.attr.strength') }}</span>
              <input type="range" data-testid="mask-attr-cloud-strength" [min]="cmMin" [max]="cmMax" step="1" [value]="d.pointCloud.strengthCm" (input)="setCloudStrength(numberOf($event))" />
              <span class="value" data-testid="mask-attr-cloud-strength-value">{{ i18n.t('mask.attr.cm', { value: d.pointCloud.strengthCm }) }}</span>
            </label>
          }
          @if (cloudColorShown()) {
            <div class="swatches" role="group" data-testid="mask-attr-cloud-colors" [attr.aria-label]="i18n.t('mask.attr.color')">
              @for (c of cloudSwatches; track c) {
                <button type="button" class="swatch" [attr.data-testid]="'mask-attr-cloud-color-' + swatchName(c)" [class.average]="c === average" [class.active]="d.pointCloud.fillColor === c" [attr.aria-pressed]="d.pointCloud.fillColor === c" [style.background]="swatchBackground(c)" [title]="swatchLabel(c)" [attr.aria-label]="swatchLabel(c)" (click)="setCloudColor(c)"></button>
              }
              <input type="color" class="other" data-testid="mask-attr-cloud-color-other" [title]="i18n.t('mask.fill.other')" [attr.aria-label]="i18n.t('mask.fill.other')" [value]="colorInput(d.pointCloud.fillColor)" (change)="setCloudColor(textOf($event))" />
            </div>
          }
        </div>
        <!-- 写るパノラマ(§73.13.4): 追加のセッションは保存の後で数える。編集のセッションは数と一覧(移れない行は押せない姿で、理由をツールチップに出す) -->
        <div class="hits" data-testid="mask-attr-panos">
          <span class="label">{{ i18n.t('mask.attr.hits.title') }}</span>
          @if (hitTarget() !== null) {
            <span class="hits-count" data-testid="mask-attr-panos-count">{{ hitCountText() }}</span>
            <ul class="hit-list">
              @for (h of hitRows(); track h.imageId) {
                <li>
                  <button type="button" class="hit" data-testid="mask-attr-pano" [attr.data-image-id]="h.imageId" [attr.aria-disabled]="!h.navigable || null" [svTooltip]="i18n.t(h.navigable ? 'mask.attr.hits.open' : 'mask.attr.hits.hidden')" (click)="openHit(h)">{{ h.label }}</button>
                </li>
              }
            </ul>
          } @else {
            <span class="hits-count" data-testid="mask-attr-panos-unsaved">{{ i18n.t('mask.attr.hits.unsaved') }}</span>
          }
        </div>
      </div>
    }
  `,
  styles: `
    .mask-attributes { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; font-size: 12px; }
    .process { display: flex; flex-direction: column; gap: 4px; }
    .label { color: var(--muted); }
    .methods { display: flex; flex-wrap: wrap; }
    .method { padding: 2px 8px; font-size: 12px; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 0; cursor: pointer; }
    .method + .method { margin-left: -1px; }
    .method:first-child { border-radius: 3px 0 0 3px; }
    .method:last-child { border-radius: 0 3px 3px 0; }
    .method.active { color: #fff; background: var(--accent); border-color: var(--accent); }
    .method:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
    .strength { display: flex; align-items: center; gap: 6px; }
    .strength input { flex: 1; min-width: 60px; }
    .value { flex: none; min-width: 44px; text-align: right; font-variant-numeric: tabular-nums; }
    .swatches { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
    .swatch { width: 18px; height: 18px; padding: 0; border: 1px solid var(--border); border-radius: 3px; cursor: pointer; }
    .swatch.active { box-shadow: 0 0 0 2px var(--accent); }
    .swatch.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); }
    .swatch.secret { background: repeating-linear-gradient(0deg, #ffffff 0 4px, #d00000 4px 5px), #ffffff; }
    .other { width: 26px; height: 20px; padding: 0; border: 1px solid var(--border); background: none; cursor: pointer; }
    .hits { display: flex; flex-direction: column; gap: 4px; }
    .hits-count { color: var(--muted); }
    .hit-list { list-style: none; margin: 0; padding: 0; max-height: 160px; overflow-y: auto; }
    .hit { display: block; width: 100%; padding: 2px 4px; font-size: 12px; text-align: left; color: var(--app-fg); background: none; border: none; border-radius: 3px; cursor: pointer; }
    .hit:hover:not([aria-disabled='true']) { color: var(--accent); background: var(--hover-bg); }
    .hit[aria-disabled='true'] { opacity: 0.5; cursor: default; }
    .hit:focus-visible { box-shadow: inset 0 0 0 2px var(--accent); outline: none; }
  `,
})
export class MaskAttributes {
  protected readonly i18n = inject(I18nService);
  protected readonly mask = inject(MaskService);
  readonly #preview = inject(MaskPreviewService);
  readonly #hide = inject(HideVolumeService);
  readonly #site = inject(SiteService);
  readonly #panoView = inject(PanoViewService);
  protected readonly panoramaMethods = MASK_PANORAMA_METHODS;
  protected readonly cloudMethods = MASK_CLOUD_METHODS;
  protected readonly panoramaSwatches = maskSwatches('panorama');
  protected readonly cloudSwatches = maskSwatches('pointCloud');
  protected readonly average = MASK_FILL_AVERAGE;
  protected readonly secret = MASK_FILL_SECRET;
  protected readonly degMin = MASK_STRENGTH_DEG_MIN;
  protected readonly degMax = STRENGTH_DEG_MAX;
  protected readonly degStep = MASK_STRENGTH_DEG_STEP;
  protected readonly cmMin = STRENGTH_CM_MIN;
  protected readonly cmMax = STRENGTH_CM_MAX;
  protected readonly panoramaStrengthShown = computed(() => this.#shown('panorama', 'strength'));
  protected readonly panoramaColorShown = computed(() => this.#shown('panorama', 'color'));
  protected readonly cloudStrengthShown = computed(() => this.#shown('pointCloud', 'strength'));
  protected readonly cloudColorShown = computed(() => this.#shown('pointCloud', 'color'));

  /** 一覧を出す区画の id(編集のセッションの区画。追加のセッションは保存の前なので null)。 */
  protected readonly hitTarget = computed(() => this.#hide.session()?.targetId ?? null);
  /** 数の文言(行と同じ。§73.13.3)。 */
  protected readonly hitCountText = computed(() => {
    const id = this.hitTarget();
    const count = id === null ? undefined : this.#preview.counts().get(id);
    const block = this.#preview.block();
    const failed = this.#preview.countFailed();
    return [maskCountText(count, block, failed), ...maskCountNotes(count, block, failed, this.mask.draft()?.panorama.method ?? 'gaussian')].map((t) => this.i18n.t(t.key, t.params)).join(' ');
  });
  /** 写るパノラマの行(§73.13.4)。移れるのは表示しているパノラマだけ。 */
  protected readonly hitRows = computed<MaskHitRow[]>(() => {
    const id = this.hitTarget();
    const found = id === null ? [] : (this.#preview.counts().get(id)?.found ?? []);
    const shown = new Set(this.#panoView.panos().map((p) => p.imageId));
    return maskHitRows(found, this.#site.datasets(), shown, (n) => this.i18n.t('mask.attr.hits.dataset', { id: n }));
  });

  /** 行を押す: そのパノラマへ移る(移れない行は捨てる)。 */
  protected openHit(row: MaskHitRow): void {
    if (!row.navigable) return;
    void this.#panoView.open(row.imageId);
  }

  /** 強さはぼかす・モザイク、色はべた塗りのときだけ(なし・切り取りはどちらも出さない)。 */
  #shown(target: Target, field: 'strength' | 'color'): boolean {
    const d = this.mask.draft();
    if (d === null) return false;
    const method = target === 'panorama' ? d.panorama.method : d.pointCloud.method;
    return field === 'strength' ? maskHasStrength(method) : method === 'fill';
  }

  protected setPanoramaMethod(method: VolumePanoramaMethod): void {
    this.mask.setPanorama({ method });
  }

  protected setPanoramaStrength(value: number): void {
    this.mask.setPanorama({ strengthDeg: clampStrengthDeg(value) });
  }

  protected setPanoramaColor(fillColor: string): void {
    this.mask.setPanorama({ fillColor });
  }

  protected setCloudMethod(method: CloudProcess): void {
    this.mask.setPointCloud({ method });
  }

  protected setCloudStrength(value: number): void {
    this.mask.setPointCloud({ strengthCm: clampStrengthCm(value) });
  }

  /** 点群の色(㊙ の模様は受けない。core が点群に許さない)。 */
  protected setCloudColor(fillColor: string): void {
    if (fillColor === MASK_FILL_SECRET) return;
    this.mask.setPointCloud({ fillColor });
  }

  protected numberOf(e: Event): number {
    return Number((e.target as HTMLInputElement).value);
  }

  protected textOf(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  /** 度の値の表示(0.1 刻みなので小数 1 桁。draft は core の既定で埋めてあるので undefined は来ない)。 */
  protected degText(value: number | undefined): string {
    return (value ?? clampStrengthDeg(Number.NaN)).toFixed(1);
  }

  protected swatchName(color: string): string {
    return MASK_SWATCH_NAMES[color] ?? color;
  }

  protected swatchLabel(color: string): string {
    return this.i18n.t(`mask.fill.swatch.${this.swatchName(color)}`);
  }

  /** 見本の背景(平均の色と模様は class の背景)。 */
  protected swatchBackground(color: string): string | null {
    return color === MASK_FILL_AVERAGE || color === MASK_FILL_SECRET ? null : color;
  }

  protected colorInput(fillColor: string | undefined): string {
    return maskColorInputValue(fillColor ?? '');
  }
}

// 選択中のマスクの属性(機能設計 §2.23・詳細設計 §4.49.3)。値の変更は確定した時点で 1 操作として履歴に入る。書き出し中は読むだけ。
// 3D ボリュームは、パノラマへの処理と点群への処理のそれぞれの方式(ドロップダウン)と、強さ(be-strength-input のスライダーと数値)か
// べた塗りの色(見本と値。押すと色を選ぶ枠)を並べる。値はそのボリュームの panorama・pointCloud で、EditStore.setAttrs で書く(履歴に入る)。
// 2D マスクは同じ部品でパノラマへの処理だけを出す(方式に「無し」は無い)。値はそのマスクの panorama で、EditStore.setMask2dPanorama で書く(履歴に入る)。
import { NgTemplateOutlet } from '@angular/common';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, output, signal } from '@angular/core';
import {
  EXPORT_DEFAULTS,
  resolveVolumePanorama,
  resolveVolumePointCloud,
  STRENGTH_CM_MAX,
  STRENGTH_CM_MIN,
  STRENGTH_DEG_MAX,
  type CloudProcess,
  type Mask2d,
  type Volume,
  type VolumePanoramaMethod,
  volumeOrientation,
} from '@bundle-editor/core/geometry';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import {
  attrSliderVisible,
  colorInputValue,
  fillColorText,
  fillPickerSwatches,
  panoFillPickerSwatches,
  parseStrengthCm,
  parseStrengthDeg,
  settingsEditable,
  STRENGTH_DEG_MIN,
  STRENGTH_DEG_STEP,
} from '../edit/blur-settings.ts';
import type { Mask2dPanoramaPatch, PanoramaPatch, PointCloudPatch } from '../edit/mask-ops.ts';
import { foundPanoramas, mask2dDisplayName, panoLabel, panoramasNote } from '../edit/mask-list.ts';
import { findMask, thicknessToAttrs } from '../edit/mask-ops.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { closeColorPicker, ColorSwatchPicker, colorPickerOpen, openColorPicker } from './color-swatch-picker.ts';
import { StrengthInput } from './strength-input.ts';

/** パノラマへの処理の選択肢(機能設計 §2.23)。 */
const PANORAMA_METHODS: readonly VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill', 'none'];
/** 2D マスクのパノラマへの処理の選択肢(機能設計 §2.23)。 */
const MASK2D_PANORAMA_METHODS: readonly VolumePanoramaMethod[] = ['gaussian', 'mosaic', 'fill'];
/** 点群への処理の選択肢(機能設計 §2.23)。 */
const CLOUD_PROCESSES: readonly CloudProcess[] = ['cut', 'blur', 'mosaic', 'fill'];

@Component({
  selector: 'be-mask-attributes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ColorSwatchPicker, NgTemplateOutlet, StrengthInput],
  template: `
    @if (selected(); as s) {
      @if (s.kind === 'volume') {
        <label>{{ i18n.t('maskAttr.name') }}
          <input data-testid="attr-name" [value]="s.mask.name" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitName($event, s.mask)" />
        </label>
        <div class="row" data-testid="attr-orientation">{{ i18n.t('maskAttr.orientation') }}: {{ orientationText(s.mask) }}</div>
        <div class="row">{{ i18n.t('maskAttr.shape') }}: {{ shapeText(s.mask) }}
          @if (s.mask.shape.type === 'rect') {
            <button data-testid="attr-to-polygon" [title]="i18n.t('maskAttr.toPolygonHint')" [disabled]="ro()" (click)="edit.toPolygon(s.mask.id)">{{ i18n.t('maskAttr.toPolygon') }}</button>
          }
        </div>
        @if (hasThickness(s.mask)) {
          <div class="field">
            <span>{{ i18n.t('maskAttr.thicknessFront') }}</span>
            <be-strength-input testId="attr-thickness-front" [value]="thickness(s.mask, 'front')" [min]="thicknessMin" [max]="thicknessMax" [step]="thicknessStep" [parse]="thicknessParse(s.mask, 'front')" [sliderWidth]="140" [disabled]="ro()" (committed)="setThickness($event, s.mask, 'front')" />
          </div>
          <div class="field">
            <span>{{ i18n.t('maskAttr.thicknessBack') }}</span>
            <be-strength-input testId="attr-thickness-back" [value]="thickness(s.mask, 'back')" [min]="thicknessMin" [max]="thicknessMax" [step]="thicknessStep" [parse]="thicknessParse(s.mask, 'back')" [sliderWidth]="140" [disabled]="ro()" (committed)="setThickness($event, s.mask, 'back')" />
          </div>
        } @else {
          <label>{{ i18n.t('maskAttr.zBottom') }}
            <input data-testid="attr-z-bottom" type="number" step="0.001" [value]="s.mask.zBottom" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitHeight($event, s.mask, 'zBottom')" />
          </label>
          <label>{{ i18n.t('maskAttr.zTop') }}
            <input data-testid="attr-z-top" type="number" step="0.001" [value]="s.mask.zTop" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitHeight($event, s.mask, 'zTop')" />
          </label>
        }
        <ng-container [ngTemplateOutlet]="panoProcess" [ngTemplateOutletContext]="{ $implicit: s.mask }" />
        @if (cloud(); as c) {
          <div class="field">
            <span>{{ i18n.t('maskAttr.pointCloud') }}</span>
            <div class="choices" role="group" data-testid="attr-point-cloud">
              @for (m of processes; track m) {
                <button type="button" [attr.data-testid]="'attr-point-cloud-' + m" [class.active]="c.method === m" [attr.aria-pressed]="c.method === m" [disabled]="ro()" (click)="setPointCloud(s.mask, { method: m })">{{ i18n.t('maskList.pointCloud.' + m) }}</button>
              }
            </div>
          </div>
          <div class="row value" data-testid="attr-point-cloud-value">
            @if (c.method === 'blur' || c.method === 'mosaic') {
              <be-strength-input
                testId="attr-cloud-strength"
                unit="cm"
                [value]="c.strengthCm"
                [min]="cmMin"
                [max]="cmMax"
                [step]="1"
                [parse]="parseCm"
                [slider]="wide()"
                [sliderWidth]="100"
                [disabled]="ro()"
                (committed)="setPointCloud(s.mask, { strengthCm: $event })"
              />
            } @else if (c.method === 'fill') {
              <button #cloudAnchor class="fill" data-testid="attr-cloud-fill-color" [title]="i18n.t('maskAttr.fillColorHint')" [disabled]="ro()" (click)="toggle(cloudOwner)">
                <span class="chip" [class.average]="c.fillColor === 'average'" [style.background]="c.fillColor === 'average' ? null : c.fillColor"></span>
                {{ fillText(c.fillColor) }}
              </button>
              @if (open(cloudOwner)) {
                <be-color-swatch-picker
                  testId="cloud-fill-color"
                  [anchor]="cloudAnchor"
                  [swatches]="swatches()"
                  [current]="c.fillColor"
                  [otherValue]="otherValue(c.fillColor)"
                  [otherLabel]="i18n.t('edit.fillOther')"
                  [resetLabel]="i18n.t('edit.fillReset')"
                  [averageMark]="i18n.t('edit.fillAverageMark')"
                  (picked)="pickPointCloud(s.mask, $event)"
                  (reset)="pickPointCloud(s.mask, null)"
                  (closed)="close(cloudOwner)"
                />
              }
            }
          </div>
        }
        <div class="label">{{ i18n.t('maskAttr.panoramas') }}</div>
        @if (note(); as n) {
          <div class="muted" data-testid="attr-panoramas-note">{{ n }}</div>
        } @else {
          @for (p of panoramas(); track p.key) {
            <button class="link" (click)="openPano.emit({ key: p.key, id: s.mask.id })">{{ p.label }}</button>
          } @empty {
            <div class="muted">{{ i18n.t('maskAttr.noPanoramas') }}</div>
          }
        }
      } @else {
        <label>{{ i18n.t('maskAttr.name') }}
          <input data-testid="attr-name" [value]="mask2dName()" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitMask2dName($event, s.mask)" />
        </label>
        <div class="row">{{ i18n.t('maskAttr.shape') }}: {{ s.mask.shape.type === 'rect' ? i18n.t('maskAttr.rect') : i18n.t('maskAttr.polygon', { count: s.mask.shape.points.length }) }}</div>
        <div class="row">{{ i18n.t('maskAttr.target') }}:
          <button class="link" (click)="openPano.emit({ key: targetKey() ?? '', id: s.mask.id })">{{ targetLabel() }}</button>
        </div>
        <ng-container [ngTemplateOutlet]="panoProcess" [ngTemplateOutletContext]="{ $implicit: s.mask }" />
      }
      <button data-testid="attr-remove" [disabled]="ro()" (click)="edit.remove(s.mask.id)">{{ i18n.t('maskAttr.remove') }}</button>
    } @else {
      <div class="muted" data-testid="attr-empty">{{ i18n.t('maskAttr.empty') }}</div>
    }
    <ng-template #panoProcess let-mask>
      @if (pano(); as p) {
        <div class="field">
          <span>{{ i18n.t('maskAttr.panorama') }}</span>
          <div class="choices" role="group" data-testid="attr-panorama">
            @for (m of panoramaChoices(); track m) {
              <button type="button" [attr.data-testid]="'attr-panorama-' + m" [class.active]="p.method === m" [attr.aria-pressed]="p.method === m" [disabled]="ro()" (click)="setPanorama(mask, { method: m })">{{ i18n.t('maskList.panorama.' + m) }}</button>
            }
          </div>
        </div>
        <div class="row value" data-testid="attr-panorama-value">
          @if (p.method === 'gaussian' || p.method === 'mosaic') {
            <be-strength-input
              testId="attr-pano-strength"
              unit="°"
              [value]="p.strengthDeg"
              [min]="degMin"
              [max]="degMax"
              [step]="degStep"
              [parse]="parseDeg"
              [slider]="wide()"
              [sliderWidth]="100"
              [disabled]="ro()"
              (committed)="setPanorama(mask, { strengthDeg: $event })"
            />
          } @else if (p.method === 'fill') {
            <button #panoAnchor class="fill" data-testid="attr-pano-fill-color" [title]="i18n.t('maskAttr.fillColorHint')" [disabled]="ro()" (click)="toggle(panoOwner)">
              <span class="chip" [class.average]="p.fillColor === 'average'" [style.background]="p.fillColor === 'average' ? null : p.fillColor"></span>
              {{ fillText(p.fillColor) }}
            </button>
            @if (open(panoOwner)) {
              <be-color-swatch-picker
                testId="pano-fill-color"
                [anchor]="panoAnchor"
                [swatches]="panoSwatches()"
                [current]="p.fillColor"
                [otherValue]="otherValue(p.fillColor)"
                [otherLabel]="i18n.t('edit.fillOther')"
                [resetLabel]="i18n.t('edit.fillReset')"
                [averageMark]="i18n.t('edit.fillAverageMark')"
                (picked)="pickPanorama(mask, $event)"
                (reset)="pickPanorama(mask, null)"
                (closed)="close(panoOwner)"
              />
            }
          }
        </div>
      }
    </ng-template>
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--line); overflow: auto; }
    label { display: flex; flex-direction: column; gap: 2px; color: var(--muted); }
    .row { display: flex; gap: 6px; align-items: center; }
    .field { display: flex; flex-direction: column; gap: 2px; color: var(--muted); }
    .choices { display: flex; flex-wrap: wrap; }
    .choices button + button { margin-left: -1px; }
    .choices button.active { background: var(--accent); color: #fff; }
    .value { min-height: 22px; }
    .label { color: var(--muted); }
    .muted { color: var(--muted); }
    .link { border: none; background: none; padding: 0; text-align: left; color: var(--accent); text-decoration: underline; }
    .fill { display: flex; gap: 6px; align-items: center; }
    .chip { display: inline-block; width: 16px; height: 16px; border: 1px solid var(--line); }
    .chip.average { background: repeating-linear-gradient(45deg, #d8d8d8 0 3px, #f4f4f4 3px 6px); }
  `,
})
export class MaskAttributes {
  protected readonly i18n = inject(I18nService);
  protected readonly edit = inject(EditStore);
  readonly #session = inject(BundleSession);
  readonly #hits = inject(HitCountService);
  readonly openPano = output<{ key: string; id: string }>();
  protected readonly processes = CLOUD_PROCESSES;
  protected readonly cmMin = STRENGTH_CM_MIN;
  protected readonly cmMax = STRENGTH_CM_MAX;
  protected readonly degMin = STRENGTH_DEG_MIN;
  protected readonly degMax = STRENGTH_DEG_MAX;
  protected readonly degStep = STRENGTH_DEG_STEP;
  protected readonly parseDeg = parseStrengthDeg;
  protected readonly parseCm = parseStrengthCm;
  /** 厚みのスライダの範囲(m)。範囲の外の値は数値の入力で入れられる。 */
  protected readonly thicknessMin = -0.5;
  protected readonly thicknessMax = 1.5;
  protected readonly thicknessStep = 0.01;
  /** 色を選ぶ枠の持ち主(パノラマと点群で 1 つずつ)。 */
  protected readonly panoOwner = {};
  protected readonly cloudOwner = {};
  protected readonly ro = computed(() => !settingsEditable(this.edit.readOnly()));
  /** 右の枠の幅が足りないときはスライダーを隠す。 */
  protected readonly wide = signal(true);
  protected readonly swatches = computed(() => fillPickerSwatches((k) => this.i18n.t(k)));
  protected readonly panoSwatches = computed(() => panoFillPickerSwatches((k) => this.i18n.t(k)));
  protected readonly selected = computed(() => {
    const value = this.edit.value();
    const sel = this.edit.selection();
    return value === null || sel === null ? null : findMask(value, sel.id);
  });
  protected readonly note = computed(() => panoramasNote(this.#hits.availability(), (k, p) => this.i18n.t(k, p)));
  protected readonly panoramas = computed(() => {
    const s = this.selected();
    const value = this.edit.value();
    const summary = this.#session.summary();
    if (s?.kind !== 'volume' || value === null || summary === null) return [];
    return foundPanoramas(s.mask, value, this.#hits.results(), summary).map((key) => {
      const hidden = summary.panoramas.find((p) => p.key === key)?.hidden === true;
      return { key, label: panoLabel(summary, key) + (hidden ? this.i18n.t('maskAttr.hiddenMark') : '') };
    });
  });
  /** 選択中のマスクのパノラマへの処理(既定値で埋めた値)。 */
  protected readonly pano = computed(() => {
    const s = this.selected();
    return s === null ? null : resolveVolumePanorama(s.mask.panorama);
  });
  /** パノラマへの処理の選択肢(2D マスクは「無し」を持たない)。 */
  protected readonly panoramaChoices = computed(() => (this.selected()?.kind === 'mask2d' ? MASK2D_PANORAMA_METHODS : PANORAMA_METHODS));
  /** 選択中のボリュームの点群への処理(既定値で埋めた値)。 */
  protected readonly cloud = computed(() => {
    const s = this.selected();
    return s?.kind === 'volume' ? resolveVolumePointCloud(s.mask.pointCloud) : null;
  });
  /** 選択中の 2D マスクの表示名(名前が無ければ一覧と同じ番号の名前)。 */
  protected readonly mask2dName = computed(() => {
    const s = this.selected();
    if (s?.kind !== 'mask2d') return '';
    return mask2dDisplayName(s.mask, this.edit.value()?.masks2d.findIndex((m) => m.id === s.mask.id) ?? 0, (k, p) => this.i18n.t(k, p));
  });
  protected readonly targetKey = computed(() => {
    const s = this.selected();
    const summary = this.#session.summary();
    return s?.kind !== 'mask2d' || summary === null ? null : panoKeyOfTarget(summary, s.mask.target);
  });
  protected readonly targetLabel = computed(() => {
    const key = this.targetKey();
    const summary = this.#session.summary();
    return key === null || summary === null ? '' : panoLabel(summary, key);
  });

  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  #observer: ResizeObserver | null = null;

  constructor() {
    afterNextRender(() => this.observeWidth(this.#host.nativeElement));
    inject(DestroyRef).onDestroy(() => {
      this.#observer?.disconnect();
      closeColorPicker(this.panoOwner);
      closeColorPicker(this.cloudOwner);
    });
  }

  /** 欄の幅を見て、しきい値を下回ればスライダーを隠す(blur-settings.ts の attrSliderVisible)。 */
  observeWidth(element: HTMLElement): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.#observer?.disconnect();
    this.#observer = new ResizeObserver(() => this.wide.set(attrSliderVisible(element.clientWidth)));
    this.#observer.observe(element);
  }

  /** パノラマへの処理を変える(1 操作として履歴に入る。変わらなければ何もしない)。 */
  protected setPanorama(mask: Volume | Mask2d, patch: PanoramaPatch): void {
    if (this.ro()) return;
    if (this.selected()?.kind === 'mask2d') this.edit.setMask2dPanorama(mask.id, patch as Mask2dPanoramaPatch);
    else this.edit.setAttrs(mask.id, { panorama: patch });
  }

  /** 点群への処理を変える(1 操作として履歴に入る。変わらなければ何もしない)。 */
  protected setPointCloud(volume: Volume, patch: PointCloudPatch): void {
    if (this.ro()) return;
    this.edit.setAttrs(volume.id, { pointCloud: patch });
  }

  protected fillText(fillColor: string): string {
    return fillColorText(fillColor, (k) => this.i18n.t(k));
  }

  protected otherValue(fillColor: string): string {
    return colorInputValue(fillColor);
  }

  protected open(owner: object): boolean {
    return colorPickerOpen(owner);
  }

  protected toggle(owner: object): void {
    if (colorPickerOpen(owner)) closeColorPicker(owner);
    else {
      // 開くのは 1 つだけ。
      closeColorPicker(owner === this.panoOwner ? this.cloudOwner : this.panoOwner);
      openColorPicker(owner);
    }
  }

  protected close(owner: object): void {
    closeColorPicker(owner);
  }

  /** パノラマのべた塗りの色を選んだ(null は既定に戻す = #808080)。選んだら閉じる。 */
  protected pickPanorama(mask: Volume | Mask2d, color: string | null): void {
    this.setPanorama(mask, { fillColor: color ?? EXPORT_DEFAULTS.panorama.fillColor });
    closeColorPicker(this.panoOwner);
  }

  /** 点群のべた塗りの色を選んだ(null は既定に戻す = #808080)。選んだら閉じる。 */
  protected pickPointCloud(volume: Volume, color: string | null): void {
    this.setPointCloud(volume, { fillColor: color ?? EXPORT_DEFAULTS.pointCloud.fillColor });
    closeColorPicker(this.cloudOwner);
  }

  protected shapeText(volume: Volume): string {
    return volume.shape.type === 'rect' ? this.i18n.t('maskAttr.rect') : this.i18n.t('maskAttr.polygon', { count: volume.shape.points.length });
  }

  protected blur(event: Event): void {
    (event.target as HTMLInputElement).blur();
  }

  /** 空の名前は確定せず元に戻す。 */
  protected commitName(event: Event, volume: Volume): void {
    const input = event.target as HTMLInputElement;
    if (input.value === volume.name) return;
    if (!this.edit.setAttrs(volume.id, { name: input.value })) input.value = volume.name;
  }

  /** 2D マスクの名前の確定: 表示名と同じなら何も書かない。空の名前は確定せず元に戻す。 */
  protected commitMask2dName(event: Event, mask: Mask2d): void {
    const input = event.target as HTMLInputElement;
    const shown = this.mask2dName();
    if (input.value === shown) return;
    if (!this.edit.setMask2dName(mask.id, input.value)) input.value = shown;
  }

  /** 向きの行の文言(水平 / 垂直 / 自由。読むだけ。詳細設計 §4.59・§4.71)。 */
  protected orientationText(volume: Volume): string {
    const o = volumeOrientation(volume);
    return this.i18n.t(o === 'free' ? 'maskAttr.orientationFree' : o === 'vertical' ? 'maskAttr.orientationVertical' : 'maskAttr.orientationHorizontal');
  }

  /** 高さの代わりに手前・奥の厚みを出すか(垂直・自由)。 */
  protected hasThickness(volume: Volume): boolean {
    return volumeOrientation(volume) !== 'horizontal';
  }

  /** 垂直・自由のボリュームの厚み(手前は zTop、奥は −zBottom。−0 は 0)。 */
  protected thickness(volume: Volume, which: 'front' | 'back'): number {
    const v = which === 'front' ? volume.zTop : -volume.zBottom;
    return v === 0 ? 0 : v;
  }

  /** 厚みの確定: thicknessToAttrs の値を setAttrs に渡し、手前 + 奥が 0.01 m に満たない値は受け付けず元に戻す。 */
  /** 厚みの入力の検査: 1 cm 単位に丸める。数でない値と、手前 + 奥が 0.01 m に満たない値は拒否する(入力の表示は元に戻る)。 */
  protected thicknessParse(volume: Volume, which: 'front' | 'back'): (text: string) => number | null {
    const other = this.thickness(volume, which === 'front' ? 'back' : 'front');
    return (text) => {
      const v = text.trim() === '' ? NaN : Math.round(Number(text) * 100) / 100;
      return Number.isFinite(v) && v + other >= 0.01 ? v : null;
    };
  }

  protected setThickness(value: number, volume: Volume, which: 'front' | 'back'): void {
    if (value !== this.thickness(volume, which)) this.edit.setAttrs(volume.id, thicknessToAttrs(which, value));
  }

  /** 上面 − 底面が 0.01 m に満たない値は受け付けず元に戻す。 */
  protected commitHeight(event: Event, volume: Volume, key: 'zBottom' | 'zTop'): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value);
    if (!Number.isFinite(value) || value === volume[key] || !this.edit.setAttrs(volume.id, { [key]: value })) input.value = String(volume[key]);
  }
}

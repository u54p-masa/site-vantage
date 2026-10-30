// 選択中のマスクの属性(機能設計 §2.23)。値の変更は確定した時点で 1 操作として履歴に入る。書き出し中は読むだけ。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import type { Volume } from '@bundle-editor/core/geometry';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import { foundPanoramas, panoLabel, panoramasNote } from '../edit/mask-list.ts';
import { findMask } from '../edit/mask-ops.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { EditStore } from '../services/edit-store.service.ts';
import { HitCountService } from '../services/hit-count.service.ts';
import { I18nService } from '../services/i18n.service.ts';

@Component({
  selector: 'be-mask-attributes',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (selected(); as s) {
      @if (s.kind === 'volume') {
        <label>{{ i18n.t('maskAttr.name') }}
          <input data-testid="attr-name" [value]="s.mask.name" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitName($event, s.mask)" />
        </label>
        <div class="row">{{ i18n.t('maskAttr.shape') }}: {{ shapeText(s.mask) }}
          @if (s.mask.shape.type === 'rect') {
            <button data-testid="attr-to-polygon" [title]="i18n.t('maskAttr.toPolygonHint')" [disabled]="ro()" (click)="edit.toPolygon(s.mask.id)">{{ i18n.t('maskAttr.toPolygon') }}</button>
          }
        </div>
        <label>{{ i18n.t('maskAttr.zBottom') }}
          <input data-testid="attr-z-bottom" type="number" step="0.001" [value]="s.mask.zBottom" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitHeight($event, s.mask, 'zBottom')" />
        </label>
        <label>{{ i18n.t('maskAttr.zTop') }}
          <input data-testid="attr-z-top" type="number" step="0.001" [value]="s.mask.zTop" [disabled]="ro()" (keydown.enter)="blur($event)" (blur)="commitHeight($event, s.mask, 'zTop')" />
        </label>
        <label>{{ i18n.t('maskAttr.pointCloud') }}
          <select data-testid="attr-point-cloud" [disabled]="ro()" (change)="edit.setAttrs(s.mask.id, { pointCloud: $any($event.target).value })">
            <option value="cut" [selected]="s.mask.pointCloud === 'cut'">{{ i18n.t('maskList.pointCloud.cut') }}</option>
            <option value="blurColor" [selected]="s.mask.pointCloud === 'blurColor'">{{ i18n.t('maskList.pointCloud.blurColor') }}</option>
          </select>
        </label>
        <label>{{ i18n.t('maskAttr.panorama') }}
          <select data-testid="attr-panorama" [disabled]="ro()" (change)="edit.setAttrs(s.mask.id, { panorama: $any($event.target).value })">
            <option value="blur" [selected]="s.mask.panorama === 'blur'">{{ i18n.t('maskList.panorama.blur') }}</option>
            <option value="none" [selected]="s.mask.panorama === 'none'">{{ i18n.t('maskList.panorama.none') }}</option>
          </select>
        </label>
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
        <div class="row">{{ i18n.t('maskAttr.shape') }}: {{ s.mask.shape.type === 'rect' ? i18n.t('maskAttr.rect') : i18n.t('maskAttr.polygon', { count: s.mask.shape.points.length }) }}</div>
        <div class="row">{{ i18n.t('maskAttr.target') }}:
          <button class="link" (click)="openPano.emit({ key: targetKey() ?? '', id: s.mask.id })">{{ targetLabel() }}</button>
        </div>
        <div class="row">{{ i18n.t('maskAttr.process') }}: {{ i18n.t('maskList.panorama.blur') }}</div>
      }
      <button data-testid="attr-remove" [disabled]="ro()" (click)="edit.remove(s.mask.id)">{{ i18n.t('maskAttr.remove') }}</button>
    } @else {
      <div class="muted" data-testid="attr-empty">{{ i18n.t('maskAttr.empty') }}</div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-top: 1px solid var(--line); overflow: auto; }
    label { display: flex; flex-direction: column; gap: 2px; color: var(--muted); }
    .row { display: flex; gap: 6px; align-items: center; }
    .label { color: var(--muted); }
    .muted { color: var(--muted); }
    .link { border: none; background: none; padding: 0; text-align: left; color: var(--accent); text-decoration: underline; }
  `,
})
export class MaskAttributes {
  protected readonly i18n = inject(I18nService);
  protected readonly edit = inject(EditStore);
  readonly #session = inject(BundleSession);
  readonly #hits = inject(HitCountService);
  readonly openPano = output<{ key: string; id: string }>();
  protected readonly ro = computed(() => this.edit.readOnly());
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

  /** 上面 − 底面が 0.01 m に満たない値は受け付けず元に戻す。 */
  protected commitHeight(event: Event, volume: Volume, key: 'zBottom' | 'zTop'): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value);
    if (!Number.isFinite(value) || value === volume[key] || !this.edit.setAttrs(volume.id, { [key]: value })) input.value = String(volume[key]);
  }
}

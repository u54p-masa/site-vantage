// 右パネルの断面の区画の「スペースクリア」の小区画(機能設計 §62.3、詳細設計 §62.10)。一覧(名前・頂点の数・入切・編集・削除)とすべての入切、描き始め、下書きの編集の欄。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { HideVolumeService } from '../services/hide-volume.service.ts';
import { I18nService } from '../services/i18n.service.ts';

@Component({
  selector: 'sv-hide-volume-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sub" [title]="i18n.t('hideVolume.titleTitle')">{{ i18n.t('hideVolume.title') }}</div>
    @if (hide.draft(); as d) {
      <div class="draft" data-testid="hide-volume-draft">
        <div class="guide">{{ i18n.t(d.editor.closed ? 'hideVolume.guideEdit' : 'hideVolume.guideDraw') }}</div>
        <label class="field">
          <span class="name">{{ i18n.t('hideVolume.name') }}</span>
          <input type="text" data-testid="hide-volume-draft-name" maxlength="100" [value]="d.name" (input)="hide.setName(value($event))" />
        </label>
        <label class="field">
          <span class="name">{{ i18n.t('hideVolume.bottom') }}</span>
          <input type="number" data-testid="hide-volume-bottom" step="0.01" [value]="d.bottom" (input)="hide.setBottom(num($event))" />
          <span class="unit">{{ i18n.t('hideVolume.unit') }}</span>
        </label>
        <label class="field">
          <span class="name">{{ i18n.t('hideVolume.top') }}</span>
          <input type="number" data-testid="hide-volume-top" step="0.01" [value]="d.top" (input)="hide.setTop(num($event))" />
          <span class="unit">{{ i18n.t('hideVolume.unit') }}</span>
        </label>
        <div class="count" data-testid="hide-volume-draft-vertices">{{ i18n.t('hideVolume.vertices', { count: d.editor.vertices.length }) }}</div>
        @if (!(d.top > d.bottom)) {
          <div class="error" data-testid="hide-volume-height-invalid">{{ i18n.t('hideVolume.heightInvalid') }}</div>
        }
        @if (rejectKey(); as k) {
          <div class="error" data-testid="hide-volume-rejected">{{ i18n.t(k) }}</div>
        }
        <div class="actions">
          <button type="button" class="btn btn-sm btn-primary" data-testid="hide-volume-save" [disabled]="!hide.canSave()" (click)="hide.save()">{{ i18n.t('hideVolume.save') }}</button>
          <button type="button" class="btn btn-sm" data-testid="hide-volume-cancel" (click)="hide.cancel()">{{ i18n.t('hideVolume.cancel') }}</button>
        </div>
      </div>
    } @else {
      <label class="field">
        <span class="name">{{ i18n.t('hideVolume.all') }}</span>
        <span class="switch">
          <input type="checkbox" role="switch" data-testid="hide-volume-all" [title]="i18n.t('hideVolume.allTitle')" [attr.aria-label]="i18n.t('hideVolume.allTitle')" [checked]="hide.allEnabled()" [disabled]="hide.volumes().length === 0" (change)="onAll($event)" />
          <span class="track" aria-hidden="true"></span>
        </span>
      </label>
      <div class="actions">
        <button type="button" class="btn btn-sm" data-testid="hide-volume-new-polygon" [title]="i18n.t('hideVolume.newPolygonTitle')" [disabled]="!hide.canStart()" (click)="hide.startPolygon()">{{ i18n.t('hideVolume.newPolygon') }}</button>
        <button type="button" class="btn btn-sm" data-testid="hide-volume-new-rect" [title]="i18n.t('hideVolume.newRectTitle')" [disabled]="!hide.canStart()" (click)="hide.startRect()">{{ i18n.t('hideVolume.newRect') }}</button>
      </div>
      @for (v of hide.volumes(); track v.id) {
        <div class="row" data-testid="hide-volume-row" [class.selected]="hide.selectedId() === v.id">
          <button type="button" class="pick" data-testid="hide-volume-name" [class.on]="v.enabled" (click)="hide.selectVolume(v.id)">{{ v.name }}</button>
          <span class="count">{{ i18n.t('hideVolume.vertices', { count: v.vertices.length }) }}</span>
          <span class="switch">
            <input type="checkbox" role="switch" data-testid="hide-volume-toggle" [title]="i18n.t('hideVolume.toggleTitle')" [attr.aria-label]="i18n.t('hideVolume.toggleTitle')" [checked]="v.enabled" (change)="onToggle(v.id, $event)" />
            <span class="track" aria-hidden="true"></span>
          </span>
          <button type="button" class="btn btn-sm" data-testid="hide-volume-edit" [title]="i18n.t('hideVolume.editTitle')" [disabled]="!hide.canStart()" (click)="hide.startEdit(v.id)">{{ i18n.t('hideVolume.edit') }}</button>
          <button type="button" class="btn btn-sm" data-testid="hide-volume-delete" [title]="i18n.t('hideVolume.deleteTitle')" (click)="hide.remove(v.id)">{{ i18n.t('hideVolume.delete') }}</button>
        </div>
      } @empty {
        <div class="empty" data-testid="hide-volume-empty">{{ i18n.t('hideVolume.empty') }}</div>
      }
    }
  `,
  styles: `
    :host { display: block; }
    .sub { margin: 12px 0 6px; font-weight: 600; }
    .field { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .name { flex: none; width: 90px; color: var(--muted); }
    input[type='text'], input[type='number'] { flex: 1; min-width: 0; padding: 3px 6px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; }
    .unit { flex: none; color: var(--muted); }
    .actions { display: flex; gap: 6px; margin-bottom: 8px; }
    .guide { margin-bottom: 8px; color: var(--muted); }
    .count { flex: none; color: var(--muted); font-size: 11px; }
    .draft .count { margin-bottom: 8px; }
    .error { margin-bottom: 8px; color: var(--state-danger-text); }
    .empty { color: var(--muted); }
    .row { display: flex; align-items: center; gap: 6px; padding: 3px 4px; border-radius: 4px; }
    .row.selected { background: var(--selected-bg, color-mix(in srgb, var(--accent) 18%, transparent)); }
    .pick { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; padding: 0; color: var(--app-fg); background: none; border: 0; cursor: pointer; font: inherit; }
    .pick.on { color: var(--accent); }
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
export class HideVolumeSection {
  protected readonly i18n = inject(I18nService);
  protected readonly hide = inject(HideVolumeService);
  /** 拒否の理由の文言のキー(頂点の上限だけ本機能の文言)。 */
  protected readonly rejectKey = computed(() => {
    const r = this.hide.rejected();
    return r === null ? null : r === 'tooMany' ? 'hideVolume.tooMany' : `volume.reject.${r}`;
  });

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected num(e: Event): number {
    const v = (e.target as HTMLInputElement).value;
    return v.trim() === '' ? Number.NaN : Number(v);
  }

  protected onAll(e: Event): void {
    const input = e.target as HTMLInputElement;
    this.hide.setAll(!this.hide.allEnabled());
    input.checked = this.hide.allEnabled();
  }

  protected onToggle(id: string, e: Event): void {
    this.hide.toggle(id, (e.target as HTMLInputElement).checked);
  }
}

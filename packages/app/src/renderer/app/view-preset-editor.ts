// ビュープリセットの保存・編集のパネルの中身(機能設計 §70.5、詳細設計 §70.9)。フローティングと右パネルの埋め込みのどちらの宿にも同じものを載せる。
// 中身の状態は ViewPresetService.session が持ち、この部品は描くだけ(入力の欄は session の値を写す)。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { ViewPresetState } from '../../shared/view-preset-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { ViewPresetService } from '../services/view-preset.service.ts';

/** 内訳の 1 行。 */
export interface SummaryRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

const f2 = (n: number): string => n.toFixed(2);
const f1 = (n: number): string => n.toFixed(1);

/** 保存する状態の内訳(機能設計 §70.5.2)。crop は saveCrop が偽なら「保存しない」。 */
export function summaryRows(state: ViewPresetState, saveCrop: boolean, t: (key: string, params?: Readonly<Record<string, string | number>>) => string): SummaryRow[] {
  const s = (k: string): string => t(`viewPreset.summary.${k}`);
  if (state.display === 'pano') {
    const p = state.pano;
    return [
      { key: 'display', label: s('display'), value: s('pano') },
      { key: 'position', label: s('position'), value: t('viewPreset.summary.image', { x: f2(p.position[0]), y: f2(p.position[1]), z: f2(p.position[2]) }) },
      { key: 'direction', label: s('direction'), value: t('viewPreset.summary.directionValue', { yaw: f1(p.yaw), pitch: f1(p.pitch) }) },
      { key: 'fov', label: s('fov'), value: t('viewPreset.summary.fovValue', { fov: f1(p.fov) }) },
    ];
  }
  const v = state.view;
  const crop = !saveCrop || state.crop === undefined ? s('cropSkip') : state.crop === null ? s('cropOff') : t('viewPreset.summary.cropOn', { w: f2(state.crop.size[0]), d: f2(state.crop.size[1]), h: f2(state.crop.size[2]) });
  return [
    { key: 'display', label: s('display'), value: s('cloud') },
    { key: 'position', label: s('position'), value: t('viewPreset.summary.camera', { x: f2(v.position[0]), y: f2(v.position[1]), z: f2(v.position[2]) }) },
    { key: 'direction', label: s('direction'), value: t('viewPreset.summary.directionValue', { yaw: f1(v.yaw), pitch: f1(v.pitch) }) },
    { key: 'fov', label: s('fov'), value: t('viewPreset.summary.fovValue', { fov: f1(v.fov) }) },
    { key: 'projection', label: s('projection'), value: s(v.projection) },
    { key: 'nav', label: s('nav'), value: s(v.nav) },
    { key: 'crop', label: s('crop'), value: crop },
  ];
}

@Component({
  selector: 'sv-view-preset-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (presets.session(); as s) {
      <div class="editor" data-testid="view-preset-editor" [attr.data-kind]="s.kind">
        <div class="body">
          <label class="field">
            <span class="label">{{ i18n.t('viewPreset.editor.name') }}</span>
            <input type="text" class="input" data-testid="view-preset-name" maxlength="100" [value]="s.name" [disabled]="s.saving" (input)="presets.setName($any($event.target).value)" />
          </label>
          <label class="field">
            <span class="label">{{ i18n.t('viewPreset.editor.memo') }}</span>
            <textarea class="input memo" data-testid="view-preset-memo" rows="3" maxlength="1000" [value]="s.memo" [disabled]="s.saving" (input)="presets.setMemo($any($event.target).value)"></textarea>
          </label>
          <div class="state-head">
            <span class="label">{{ i18n.t('viewPreset.editor.state') }}</span>
            @if (s.kind === 'create') {
              <button type="button" class="btn small" data-testid="view-preset-recapture" [disabled]="s.saving" (click)="presets.recapture()">{{ i18n.t('viewPreset.editor.recapture') }}</button>
            } @else if (s.reset) {
              <button type="button" class="btn small" data-testid="view-preset-undo-reset" [disabled]="s.saving" (click)="presets.undoReset()">{{ i18n.t('viewPreset.editor.undoReset') }}</button>
            } @else {
              <button type="button" class="btn small" data-testid="view-preset-reset" [disabled]="s.saving" (click)="presets.resetToCurrent()">{{ i18n.t('viewPreset.editor.reset') }}</button>
            }
          </div>
          @if (s.state === null) {
            <p class="warn" data-testid="view-preset-unreadable">{{ i18n.t('viewPreset.editor.unreadable') }}</p>
          } @else {
            <dl class="summary" data-testid="view-preset-summary">
              @for (r of rows(); track r.key) {
                <div class="summary-row" [attr.data-row]="r.key"><dt>{{ r.label }}</dt><dd data-testid="view-preset-summary-value">{{ r.value }}</dd></div>
              }
            </dl>
          }
          @if (s.reset && s.state !== null) {
            @if (s.kind === 'edit') {
              <p class="note" data-testid="view-preset-reset-note">{{ i18n.t('viewPreset.editor.resetNote') }}</p>
            }
            @if (s.state.display === 'cloud') {
              <label class="check"><input type="checkbox" data-testid="view-preset-save-crop" [checked]="s.saveCrop" [disabled]="s.saving" (change)="presets.setSaveCrop($any($event.target).checked)" />{{ i18n.t('viewPreset.editor.saveCrop') }}</label>
            }
            <div class="thumb-line">
              <label class="check"><input type="checkbox" data-testid="view-preset-save-thumb" [checked]="s.saveThumb" [disabled]="s.saving || s.capture === null" (change)="presets.setSaveThumb($any($event.target).checked)" />{{ i18n.t('viewPreset.editor.saveThumb') }}</label>
              @if (s.capture !== null) {
                <img class="preview" data-testid="view-preset-preview" [src]="s.capture" [alt]="i18n.t('viewPreset.editor.preview')" />
              }
            </div>
            @if (s.capture === null) {
              <p class="note" data-testid="view-preset-no-capture">{{ i18n.t('viewPreset.editor.noCapture') }}</p>
            }
          }
          <p class="note">{{ i18n.t('viewPreset.editor.note') }}</p>
          @if (s.error !== null) {
            <p class="warn" role="alert" data-testid="view-preset-editor-error">{{ i18n.t(s.error) }}</p>
          }
        </div>
        <div class="foot">
          <button type="button" class="btn" data-testid="view-preset-cancel" [disabled]="s.saving" (click)="presets.cancel()">{{ i18n.t('viewPreset.editor.cancel') }}</button>
          <button type="button" class="btn primary" data-testid="view-preset-save" [disabled]="!presets.canSave(s)" (click)="save()">{{ i18n.t('viewPreset.editor.save') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; flex: 1; min-height: 0; }
    .editor { display: flex; flex-direction: column; flex: 1; min-height: 0; font-size: 12px; }
    .body { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; padding: 8px; }
    .field { display: flex; flex-direction: column; gap: 3px; }
    .label { font-size: 12px; color: var(--muted); }
    .input { box-sizing: border-box; width: 100%; padding: 4px 6px; font: inherit; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; }
    .memo { resize: vertical; min-height: 48px; }
    .state-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .summary { margin: 0; display: flex; flex-direction: column; gap: 2px; }
    .summary-row { display: flex; gap: 8px; }
    .summary-row dt { flex: none; width: 64px; color: var(--muted); }
    .summary-row dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .check { display: flex; align-items: center; gap: 6px; }
    .thumb-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .preview { flex: none; width: 64px; height: 64px; border-radius: 4px; border: 1px solid var(--border); object-fit: cover; }
    .note { margin: 0; color: var(--muted); }
    .warn { margin: 0; color: var(--danger, #c62828); }
    .foot { flex: none; display: flex; justify-content: flex-end; gap: 6px; padding: 6px 8px; border-top: 1px solid var(--border); }
    .btn { padding: 4px 12px; font: inherit; color: var(--app-fg); background: var(--surface); border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
    .btn.small { padding: 2px 8px; }
    .btn.primary { color: #fff; background: var(--accent); border-color: var(--accent); }
    .btn:disabled { opacity: 0.5; cursor: default; }
  `,
})
export class ViewPresetEditor {
  protected readonly i18n = inject(I18nService);
  protected readonly presets = inject(ViewPresetService);
  protected readonly rows = computed(() => {
    const s = this.presets.session();
    return s === null || s.state === null ? [] : summaryRows(s.state, s.saveCrop, (k, p) => this.i18n.t(k, p));
  });

  protected save(): void {
    void this.presets.save();
  }
}

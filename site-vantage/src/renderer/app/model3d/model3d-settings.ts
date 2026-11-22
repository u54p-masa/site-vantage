// 3D モデルの設定の小さな窓(機能設計 §13.16.1)。「3D モデル」のタブの道具の行の設定のボタンで開き、変えた時点で効かせて保存する。
// 末尾に「CAD 変換の部品」の行と、そのダイアログを開くボタンを置く(詳細設計 §67.1.3)。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { CadStatusService } from '../../services/cad-status.service.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { SettingsService } from '../../services/settings.service.ts';

@Component({
  selector: 'sv-model3d-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    @let m = model3d();
    <div class="pop" data-testid="model3d-settings" (pointerdown)="$event.stopPropagation()">
      <label class="line"><input type="checkbox" data-testid="model3d-settings-autopreview" [checked]="m.autoPreview" (change)="patch({ autoPreview: check($event) })" />{{ i18n.t('model3d.settings.autoPreview') }}</label>
      <label class="line"><input type="checkbox" [checked]="m.selectionBox.visible" (change)="patch({ selectionBox: { visible: check($event) } })" />{{ i18n.t('model3d.settings.selectionBox') }}</label>
      <label class="line indent">
        <span>{{ i18n.t('model3d.settings.color') }}</span>
        <input type="color" [value]="m.selectionBox.color" (change)="patch({ selectionBox: { color: $any($event.target).value } })" />
      </label>
      <label class="line indent">
        <span>{{ i18n.t('model3d.settings.opacity') }}</span>
        <input type="range" min="0" max="100" step="5" [value]="m.selectionBox.opacity * 100" (change)="patch({ selectionBox: { opacity: $any($event.target).value / 100 } })" />
        <span>{{ (m.selectionBox.opacity * 100).toFixed(0) }}%</span>
      </label>
      <label class="line"><input type="checkbox" data-testid="model3d-settings-simultaneous" [checked]="m.simultaneous" (change)="patch({ simultaneous: check($event) })" />{{ i18n.t('model3d.settings.simultaneous') }}</label>
      <label class="line"><input type="checkbox" data-testid="model3d-settings-gizmo-move-rotate" [checked]="m.gizmoMoveWithRotate" (change)="patch({ gizmoMoveWithRotate: check($event) })" />{{ i18n.t('model3d.settings.gizmoMoveWithRotate') }}</label>
      <div class="line cad">
        <span>{{ i18n.t('cadConvert.settingsItem') }}</span>
        <button type="button" class="btn btn-sm" data-testid="model3d-settings-cad" (click)="openCad()">{{ i18n.t('cadConvert.manage') }}</button>
      </div>
      <div class="btn-row"><button type="button" class="btn btn-sm" (click)="closed.emit()">{{ i18n.t('notice.close') }}</button></div>
    </div>
  `,
  styles: `
    .pop { position: absolute; right: 8px; z-index: var(--z-menu); min-width: 220px; padding: 8px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .line { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .indent { padding-left: 20px; }
    .btn-row { display: flex; justify-content: flex-end; }
    .cad { justify-content: space-between; padding-top: 6px; border-top: 1px solid var(--border); }
  `,
})
export class Model3dSettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  readonly closed = output();
  readonly #cad = inject(CadStatusService);
  protected readonly model3d = computed(() => this.#settings.settings().model3d);

  /** 「CAD 変換の部品」のダイアログを開く(詳細設計 §67.8.3)。小さな窓は閉じる。 */
  protected openCad(): void {
    this.#cad.openDialog();
    this.closed.emit();
  }

  protected check(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }

  protected patch(patch: Parameters<SettingsService['setModel3d']>[0]): void {
    void this.#settings.setModel3d(patch);
  }
}

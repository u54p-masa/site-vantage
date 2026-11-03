// 3D モデルの設定の小さな窓(機能設計 §13.16.1)。「3D モデル」のタブの道具の行の設定のボタンで開き、変えた時点で効かせて保存する。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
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
      <div class="btn-row"><button type="button" class="btn btn-sm" (click)="closed.emit()">{{ i18n.t('notice.close') }}</button></div>
    </div>
  `,
  styles: `
    .pop { position: absolute; right: 8px; z-index: var(--z-menu); min-width: 220px; padding: 8px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .line { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .indent { padding-left: 20px; }
    .btn-row { display: flex; justify-content: flex-end; }
  `,
})
export class Model3dSettingsPanel {
  protected readonly i18n = inject(I18nService);
  readonly #settings = inject(SettingsService);
  readonly closed = output();
  protected readonly model3d = computed(() => this.#settings.settings().model3d);

  protected check(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }

  protected patch(patch: Parameters<SettingsService['setModel3d']>[0]): void {
    void this.#settings.setModel3d(patch);
  }
}

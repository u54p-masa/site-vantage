// インスタンスと計測の削除の確認(機能設計 §2.8・§12.4)。_base.scss の .modal で出し、Escape と枠の外の押下でキャンセルする。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { MeasureService } from '../services/measure.service.ts';

@Component({
  selector: 'sv-confirm-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (target(); as t) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        <h2 class="modal-title">{{ i18n.t('dialog.removeTitle') }}</h2>
        <p class="body">{{ i18n.t('dialog.removeBody', { name: t.name }) }}</p>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="dialog-remove" (click)="remove(t.id)">{{ i18n.t('dialog.remove') }}</button>
        </div>
      </div>
    } @else if (measureTarget(); as m) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        <h2 class="modal-title">{{ i18n.t('dialog.removeMeasureTitle') }}</h2>
        <p class="body">{{ i18n.t('dialog.removeMeasureBody', { name: m.name }) }}</p>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-danger" data-testid="dialog-remove" (click)="removeMeasure()">{{ i18n.t('dialog.remove') }}</button>
        </div>
      </div>
    }
  `,
  styles: `
    .body { margin: 0; font-size: 13px; }
  `,
})
export class ConfirmDialog {
  protected readonly i18n = inject(I18nService);
  readonly #instances = inject(InstanceService);
  readonly #measure = inject(MeasureService);
  protected readonly measureTarget = this.#measure.confirm;
  protected readonly target = computed(() => {
    const d = this.#instances.dialog();
    return d?.type === 'remove' ? d.instance : null;
  });

  protected close(): void {
    if (this.target() !== null) this.#instances.dialog.set(null);
    else if (this.measureTarget() !== null) this.#measure.cancelRemove();
  }

  protected removeMeasure(): void {
    void this.#measure.confirmRemove();
  }

  protected async remove(id: string): Promise<void> {
    await this.#instances.remove(id);
    this.#instances.dialog.set(null);
  }
}

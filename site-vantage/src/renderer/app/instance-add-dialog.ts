// インスタンスの追加(機能設計 §2.8)。追加の押下でメインが判定し、拒否の理由を入力欄の下に出してダイアログは閉じない。
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { ErrorKind } from '../../shared/result.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';

@Component({
  selector: 'sv-instance-add-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    @if (open()) {
      <div class="modal-backdrop" (pointerdown)="close()"></div>
      <div class="modal" role="dialog" aria-modal="true" data-testid="dialog">
        <h2 class="modal-title">{{ i18n.t('dialog.addTitle') }}</h2>
        <label class="form-field">{{ i18n.t('dialog.url') }}
          <input type="text" data-testid="dialog-url" [value]="url()" (input)="url.set(value($event))" />
          @if (error(); as e) {
            <span class="field-error" data-testid="dialog-error">{{ i18n.t('errors.' + e) }}</span>
          }
        </label>
        <label class="form-field">{{ i18n.t('dialog.name') }}
          <input type="text" data-testid="dialog-name" [value]="name()" (input)="name.set(value($event))" />
        </label>
        <div class="btn-row">
          <button type="button" class="btn" data-testid="dialog-cancel" (click)="close()">{{ i18n.t('dialog.cancel') }}</button>
          <button type="button" class="btn btn-primary" data-testid="dialog-add" (click)="add()">{{ i18n.t('dialog.add') }}</button>
        </div>
      </div>
    }
  `,
})
export class InstanceAddDialog {
  protected readonly i18n = inject(I18nService);
  readonly #instances = inject(InstanceService);
  protected readonly open = computed(() => this.#instances.dialog()?.type === 'add');
  protected readonly url = signal('');
  protected readonly name = signal('');
  protected readonly error = signal<ErrorKind | null>(null);

  protected value(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected close(): void {
    if (!this.open()) return;
    this.url.set('');
    this.name.set('');
    this.error.set(null);
    this.#instances.dialog.set(null);
  }

  protected async add(): Promise<void> {
    const result = await this.#instances.add(this.url(), this.name());
    if (result.ok) this.close();
    else this.error.set(result.error.kind);
  }
}

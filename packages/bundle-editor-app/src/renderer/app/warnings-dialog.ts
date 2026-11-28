// 警告の一覧のダイアログ(機能設計 §2.14)。
import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { BundleSession } from '../services/bundle-session.service.ts';
import { ErrorMessageService } from '../services/error-message.service.ts';
import { I18nService } from '../services/i18n.service.ts';

@Component({
  selector: 'be-warnings-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="backdrop" (click)="closed.emit()"></div>
    <div class="dialog" role="dialog" data-testid="warnings-dialog">
      <div class="head">
        <span>{{ i18n.t('status.warningsTitle') }}</span>
        <button (click)="closed.emit()">{{ i18n.t('app.close') }}</button>
      </div>
      <ul>
        @for (w of lines(); track $index) {
          <li>{{ w }}</li>
        }
      </ul>
    </div>
  `,
  styles: `
    :host { position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center; }
    .backdrop { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.5); }
    .dialog { position: relative; width: min(900px, 90vw); max-height: 80vh; display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; }
    .head { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-bottom: 1px solid var(--line); font-weight: 600; }
    ul { margin: 0; padding: 8px 12px 8px 28px; overflow: auto; }
    li { padding: 2px 0; word-break: break-all; }
  `,
})
export class WarningsDialog {
  protected readonly i18n = inject(I18nService);
  readonly #session = inject(BundleSession);
  readonly #errors = inject(ErrorMessageService);
  readonly closed = output<void>();
  protected readonly lines = computed(() => this.#session.warnings().map((w) => this.#errors.warning(w)));
}

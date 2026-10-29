// マスクの枠(機能設計 §2.6)。本タスクの範囲では空。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';

@Component({
  selector: 'be-mask-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<div class="title">{{ i18n.t('app.maskTitle') }}</div><div class="empty" data-testid="mask-empty">{{ i18n.t('app.maskEmpty') }}</div>`,
  styles: `
    :host { display: block; background: var(--panel); border-left: 1px solid var(--line); overflow: auto; }
    .title { padding: 8px 10px; color: var(--muted); font-weight: 600; }
    .empty { padding: 8px 10px; color: var(--muted); }
  `,
})
export class MaskPanel {
  protected readonly i18n = inject(I18nService);
}

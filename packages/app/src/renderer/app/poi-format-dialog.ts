// 形式を選ぶ小さなダイアログ(機能設計 §26.5、詳細設計 §26.6)。エクスポートと POIリンク書出しで使う。背景のクリックと Escape では閉じない。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { PoiToolsService } from '../services/poi-tools.service.ts';

@Component({
  selector: 'sv-poi-format-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="modal-backdrop"></div>
    <div class="modal" role="dialog" aria-modal="true" data-testid="poi-format-dialog">
      <p class="body">{{ tools.formatPrompt() }}</p>
      <div class="btn-row">
        <button type="button" class="btn" data-testid="poi-format-cancel" (click)="tools.answerFormat(null)">{{ i18n.t('dialog.cancel') }}</button>
        <button type="button" class="btn" data-testid="poi-format-csv" (click)="tools.answerFormat('csv')">CSV</button>
        <button type="button" class="btn btn-primary" data-testid="poi-format-xlsx" (click)="tools.answerFormat('xlsx')">XLSX</button>
      </div>
    </div>
  `,
  styles: `
    .modal { z-index: calc(var(--z-modal) + 2); }
    .modal-backdrop { z-index: calc(var(--z-modal) + 1); }
    .body { margin: 0 0 12px; font-size: 13px; }
  `,
})
export class PoiFormatDialog {
  protected readonly i18n = inject(I18nService);
  protected readonly tools = inject(PoiToolsService);
}

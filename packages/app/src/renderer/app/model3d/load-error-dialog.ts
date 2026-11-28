// 読み込みの失敗の詳細(機能設計 §13.24・§13.27 #27。移植元 MM `cad/cad-load-error-dialog.ts` の構成・文言・CSS)。行の詳細のボタンで開く。
// 形式の不正(解析の失敗)は案内を添え、保存先の失敗は種別ごとの文言を出す(パスと保存先の原文は出さない)。
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import type { SceneRow } from '../../services/model3d-scene.service.ts';
import { storageErrorKey } from '../../services/notice.service.ts';

@Component({
  selector: 'sv-load-error-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closed.emit()' },
  template: `
    <div class="modal-backdrop" (pointerdown)="closed.emit()"></div>
    <div class="modal" role="dialog" aria-modal="true" data-testid="model3d-load-error">
      <h3 class="modal-title">{{ i18n.t('model3d.load.errorTitle') }}</h3>
      <p class="model-name">{{ row().working.title }}</p>
      @if (formatHint()) {
        <p class="error-guide">{{ i18n.t('model3d.load.formatHint') }}</p>
      }
      <pre class="error-detail">{{ i18n.t(message()) }}</pre>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-testid="model3d-load-error-close" (click)="closed.emit()">{{ i18n.t('model3d.load.close') }}</button>
      </div>
    </div>
  `,
  styles: `
    .model-name { margin: 0 0 6px; font-size: 13px; font-weight: 600; color: var(--app-fg); }
    .error-guide { margin: 0 0 6px; font-size: 12px; color: var(--app-fg); }
    .error-detail { max-height: 200px; overflow: auto; padding: 8px; margin: 0; font-size: 11px; font-family: monospace; white-space: pre-wrap; word-break: break-word; color: #d1242f; background: rgba(209, 36, 47, 0.08); border: 1px solid rgba(209, 36, 47, 0.3); border-radius: 4px; }
  `,
})
export class LoadErrorDialog {
  protected readonly i18n = inject(I18nService);
  readonly row = input.required<SceneRow>();
  readonly closed = output();
  /** 解析の失敗(invalid)は形式の不正として案内を添える。 */
  protected readonly formatHint = computed(() => this.row().loadError === 'invalid');
  protected readonly message = computed(() => {
    const kind = this.row().loadError;
    if (kind === null || kind === 'invalid') return 'model3d.load.invalid';
    return storageErrorKey({ kind }) ?? 'model3d.errors.failed';
  });
}

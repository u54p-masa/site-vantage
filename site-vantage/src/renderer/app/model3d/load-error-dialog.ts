// 読み込みの失敗の詳細(機能設計 §13.24。移植元 MM `cad/cad-load-error-dialog.ts`)。行の詳細のボタンで開く。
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
      <h2 class="modal-title">{{ i18n.t('model3d.load.errorTitle') }}</h2>
      <p class="body">{{ row().working.title }}</p>
      <p class="body">{{ i18n.t(message()) }}</p>
      @if (formatHint()) {
        <p class="body muted">{{ i18n.t('model3d.load.formatHint') }}</p>
      }
      <div class="btn-row">
        <button type="button" class="btn" (click)="closed.emit()">{{ i18n.t('notice.close') }}</button>
      </div>
    </div>
  `,
  styles: `
    .body { margin: 0 0 6px; font-size: 13px; }
    .muted { color: var(--muted); }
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

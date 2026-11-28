// 読み込みの札(機能設計 §13.12.3・REQ-98。移植元 MM `cad/cad-load-feedback.ts`)。表示の読み込みのあいだ処理中の札と同じ位置に出す。
// 見出しは「CAD ファイル読込中」、モデル名を出し、一括の表示は 1 枚にまとめて「n / m 件」を出す。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../../services/i18n.service.ts';
import { Model3dBusyService } from '../../services/model3d-busy.service.ts';

@Component({
  selector: 'sv-load-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (busy.loadCard(); as c) {
      <div class="card" data-testid="model3d-loading">
        <div class="head">{{ i18n.t('model3d.load.badge') }}</div>
        <div class="text">{{ c.names.join('、') }}</div>
        @if (c.total > 1) {
          <div class="text">{{ i18n.t('model3d.load.progress', { done: c.done, total: c.total }) }}</div>
        }
      </div>
    }
  `,
  styles: `
    :host { display: contents; }
    .card { min-width: 240px; max-width: 420px; padding: 8px 12px; font-size: 12px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 4px 16px var(--shadow); pointer-events: none; }
    .head { font-weight: 600; margin-bottom: 4px; }
    .text { overflow: hidden; color: var(--muted); white-space: nowrap; text-overflow: ellipsis; }
  `,
})
export class LoadBadge {
  protected readonly i18n = inject(I18nService);
  protected readonly busy = inject(Model3dBusyService);
}

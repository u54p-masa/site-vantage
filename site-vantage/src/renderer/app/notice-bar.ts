// 上端の帯の知らせ(機能設計 §2.10・§13.24)。設定を読めない・GPU のメモリ不足・3D モデルの保存先の失敗などを、閉じる操作つきで出す。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { type Notice, NoticeService, noticeKey } from '../services/notice.service.ts';

@Component({
  selector: 'sv-notice-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (n of notices.appNotices(); track n.target + n.kind) {
      <div class="bar" data-testid="notice-bar">
        <span>{{ i18n.t(key(n), params(n)) }}</span>
        <button type="button" class="btn btn-sm" (click)="notices.clear(n.target)">{{ i18n.t('notice.close') }}</button>
      </div>
    }
  `,
  styles: `
    .bar { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 8px; font-size: 12px; color: var(--state-warning-text); background: var(--surface); border-bottom: 1px solid var(--border); }
  `,
})
export class NoticeBar {
  protected readonly i18n = inject(I18nService);
  protected readonly notices = inject(NoticeService);
  protected readonly key = noticeKey;

  protected params(n: Notice): Record<string, string | number> {
    return { count: n.count, ...n.params };
  }
}

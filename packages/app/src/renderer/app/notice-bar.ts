// 上端の帯の知らせ(機能設計 §2.10・§13.24)。設定を読めない・GPU のメモリ不足・3D モデルの保存先の失敗などを、閉じる操作つきで出す。
// 通信できない・回数の制限の失敗には再試行を、再認証で再開できる失敗にはログインを出す(詳細設計 §14.9.4)。
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { Model3dStorageService } from '../services/model3d-storage.service.ts';
import { type Notice, NoticeService, noticeKey } from '../services/notice.service.ts';

@Component({
  selector: 'sv-notice-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (n of notices.appNotices(); track n.target + n.kind) {
      <div class="bar" data-testid="notice-bar">
        <span class="text">{{ i18n.t(key(n), params(n)) }}</span>
        @switch (notices.action(n)) {
          @case ('retry') {
            <button type="button" class="btn btn-sm" data-testid="notice-retry" (click)="notices.retry(n.target)">{{ i18n.t('notice.retry') }}</button>
          }
          @case ('login') {
            <button type="button" class="btn btn-sm" data-testid="notice-login" (click)="login()">{{ i18n.t('notice.login') }}</button>
          }
        }
        <button type="button" class="btn btn-sm" (click)="notices.clear(n.target)">{{ i18n.t('notice.close') }}</button>
      </div>
    }
  `,
  styles: `
    .bar { display: flex; align-items: center; gap: 8px; padding: 3px 8px; font-size: 12px; color: var(--state-warning-text); background: var(--surface); border-bottom: 1px solid var(--border); }
    .text { flex: 1; min-width: 0; }
  `,
})
export class NoticeBar {
  protected readonly i18n = inject(I18nService);
  protected readonly notices = inject(NoticeService);
  readonly #storage = inject(Model3dStorageService);
  protected readonly key = noticeKey;

  protected params(n: Notice): Record<string, string | number> {
    return { count: n.count, ...n.params };
  }

  /** 保存先の認証を始める。使えるになれば待っていた操作が続き、帯は保存先の窓口が消す。 */
  protected login(): void {
    void this.#storage.startAuth();
  }
}

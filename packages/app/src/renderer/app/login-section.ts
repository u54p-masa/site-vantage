// ログインの節(機能設計 §2.4.2)。選択中のインスタンスがログイン済みでないときに、サイトとデータセットの節の代わりに出す。
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';

/** 残り秒を m:ss にする。 */
export function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

@Component({
  selector: 'sv-login-section',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel-head">{{ i18n.t('login.title') }}</div>
    <div class="login" data-testid="login-section">
      @switch (instances.auth()?.state) {
        @case ('loggedOut') {
          @if (instances.reason(); as r) {
            <div class="notice-box" data-testid="login-reason">{{ i18n.t('login.reason.' + r) }}</div>
          }
          <p>{{ i18n.t(site.sites().length > 0 && site.offline() === 'notLoggedIn' ? 'login.notLoggedInPins' : 'login.notLoggedIn') }}</p>
          <button type="button" class="btn btn-primary" data-testid="login-start" (click)="instances.login()">{{ i18n.t('login.start') }}</button>
          @if (!settings.encryptionAvailable()) {
            <div class="notice-box warn" data-testid="login-memory-only">{{ i18n.t('login.memoryOnly') }}</div>
          }
        }
        @case ('awaitingApproval') {
          <p data-testid="login-waiting">{{ i18n.t('login.waiting') }}</p>
          @if (remaining(); as r) {
            <p data-testid="login-remaining">{{ i18n.t('login.remaining', { time: r }) }}</p>
          }
          @if (instances.auth()?.confirmFailing) {
            <p class="warn-text" data-testid="login-confirm-failing">{{ i18n.t('login.confirmFailing') }}</p>
          }
          <div class="actions">
            <button type="button" class="btn" data-testid="login-reopen" (click)="instances.reopen()">{{ i18n.t('login.reopen') }}</button>
            <button type="button" class="btn" data-testid="login-cancel" (click)="instances.cancelLogin()">{{ i18n.t('login.cancel') }}</button>
          </div>
          <p class="hint">{{ i18n.t('login.waitingHint') }}</p>
        }
        @case ('exchanging') {
          <p data-testid="login-progress">{{ i18n.t('login.exchanging') }}</p>
        }
        @case ('restoring') {
          <p data-testid="login-progress">{{ i18n.t('login.restoring') }}</p>
        }
      }
      @if (instances.actionError(); as e) {
        <div class="notice-box" data-testid="login-action-error">{{ i18n.t('login.actionFailed', { reason: i18n.t('errors.' + e) }) }}</div>
      }
    </div>
  `,
  styles: `
    .login { padding: 8px; font-size: 12px; }
    p { margin: 4px 0 10px; }
    .notice-box { margin: 8px 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .hint { margin-top: 12px; color: var(--muted); }
    .warn-text { color: var(--state-warning-text); }
  `,
})
export class LoginSection {
  protected readonly i18n = inject(I18nService);
  protected readonly instances = inject(InstanceService);
  protected readonly settings = inject(SettingsService);
  protected readonly site = inject(SiteService);
  protected readonly remaining = computed(() => {
    const seconds = this.instances.auth()?.remainingSeconds;
    return seconds === undefined ? null : formatRemaining(seconds);
  });
}

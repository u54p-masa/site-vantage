// トップバー(機能設計 §2.3)。意匠は lib-app-header の値を写す(帯 26px・--surface の地・下端は内側の影・文字 12px)。部品は取り込まない(詳細設計 §4.3)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import type { OfflineReason } from '../../shared/bridge-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';

/** オフラインの印のツールチップ(理由と最後にオンラインだった時刻)。 */
export function offlineTooltipText(t: (key: string, params?: Readonly<Record<string, unknown>>) => string, reason: OfflineReason | null, lastOnlineAt: number | null): string {
  if (reason === null) return '';
  const last = lastOnlineAt === null ? t('offline.neverOnline') : t('offline.lastOnline', { time: new Date(lastOnlineAt).toLocaleString() });
  return `${t(`offline.reason.${reason}`)} ${last}`;
}

@Component({
  selector: 'sv-top-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointerDown($event)', '(document:keydown.escape)': 'menuOpen.set(false)' },
  template: `
    <span class="app-icon" aria-hidden="true">SV</span>
    <button type="button" class="icon-btn" data-testid="toggle-left" [title]="i18n.t('top.toggleLeft')" [attr.aria-label]="i18n.t('top.toggleLeft')" [attr.aria-pressed]="panels().left.open" (click)="togglePanel('left')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect x="2" y="3" width="4" height="10" fill="currentColor" /></svg>
    </button>
    <span class="title" data-testid="top-title">{{ title() }}</span>
    @if (instances.offlineReason(); as r) {
      <span class="offline-badge" data-testid="offline-badge" [title]="offlineTooltip()">{{ i18n.t(r === 'notLoggedIn' ? 'offline.badgeNotLoggedIn' : 'offline.badge') }}</span>
    }
    <button type="button" class="text-btn" data-testid="language" [title]="i18n.t('top.language')" (click)="toggleLanguage()">{{ i18n.t(i18n.language() === 'ja' ? 'top.langJa' : 'top.langEn') }}</button>
    <button type="button" class="icon-btn" data-testid="theme" [title]="i18n.t(theme.theme() === 'dark' ? 'top.themeToLight' : 'top.themeToDark')" [attr.aria-label]="i18n.t('top.theme')" (click)="theme.toggle()">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 10.5A6 6 0 0 1 5.5 3 6 6 0 1 0 13 10.5Z" fill="currentColor" /></svg>
    </button>
    @if (instances.selected()?.auth === 'loggedIn') {
      <div class="user-wrap">
        <button type="button" class="text-btn user" data-testid="user-menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">{{ instances.username() ?? i18n.t('top.loggedInUnknown') }} ▾</button>
        @if (menuOpen()) {
          <div class="menu">
            <button type="button" data-testid="logout" (click)="logout()">{{ i18n.t('top.logout') }}</button>
          </div>
        }
      </div>
    }
    <button type="button" class="icon-btn" data-testid="toggle-right" [title]="i18n.t('top.toggleRight')" [attr.aria-label]="i18n.t('top.toggleRight')" [attr.aria-pressed]="panels().right.open" (click)="togglePanel('right')">
      <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" fill="none" stroke="currentColor" /><rect x="10" y="3" width="4" height="10" fill="currentColor" /></svg>
    </button>
  `,
  styles: `
    :host { position: relative; z-index: var(--z-menu); display: flex; flex: none; align-items: center; column-gap: 8px; min-height: 26px; padding-inline: 4px;
      background: var(--surface); box-shadow: inset 0 -1px 0 var(--border); font-size: 12px; color: var(--app-fg); }
    .app-icon { flex: none; display: flex; align-items: center; justify-content: center; width: 18px; height: 18px; font-size: 9px; font-weight: 600; color: var(--on-emphasis); background: var(--accent-emphasis); }
    .title { flex: 1 1 auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-weight: 600; text-align: center; }
    button { padding: 0; color: var(--app-fg); background: transparent; border: none; cursor: pointer; white-space: nowrap; }
    button:hover { color: var(--accent); }
    .icon-btn { flex: none; display: flex; align-items: center; justify-content: center; width: 22px; height: 22px; }
    .icon-btn svg { width: 14px; height: 14px; }
    .text-btn { flex: none; }
    .offline-badge { flex: none; padding: 0 8px; font-size: 11px; line-height: 18px; color: var(--state-warning-text); background: var(--state-warning-bg, transparent); border: 1px solid var(--state-warning-text); border-radius: 4px; }
    .user-wrap { position: relative; flex: none; }
    .menu { position: absolute; right: 0; top: calc(100% + 2px); min-width: 120px; padding: 4px 0; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 4px; box-shadow: 0 8px 24px var(--shadow); }
    .menu button { display: block; width: 100%; padding: 5px 12px; text-align: left; }
    .menu button:hover { background: var(--hover-bg); }
  `,
})
export class TopBar {
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  protected readonly instances = inject(InstanceService);
  readonly #site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly menuOpen = signal(false);
  protected readonly panels = computed(() => this.#settings.settings().panels);
  protected readonly title = computed(() => {
    const instance = this.instances.selected()?.name;
    const site = this.#site.selectedSite()?.name;
    const where = [instance, site].filter((s) => s !== undefined).join(' / ');
    return where === '' ? this.i18n.t('app.name') : `${this.i18n.t('app.name')} — ${where}`;
  });

  /** 印のツールチップ: 理由と最後にオンラインだった時刻(詳細設計 §8.10.4)。 */
  protected readonly offlineTooltip = computed(() => offlineTooltipText((key, params) => this.i18n.t(key, params), this.instances.offlineReason(), this.instances.selected()?.lastOnlineAt ?? null));

  protected togglePanel(side: 'left' | 'right'): void {
    void this.#settings.patch({ panels: { [side]: { open: !this.panels()[side].open } } });
  }

  protected toggleLanguage(): void {
    const next = this.i18n.language() === 'ja' ? 'en' : 'ja';
    void this.#settings.patch({ language: next });
    void this.i18n.setLanguage(next);
  }

  protected logout(): void {
    this.menuOpen.set(false);
    void this.instances.logout();
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    if (this.menuOpen() && !(event.target instanceof Node && this.#host.contains(event.target))) this.menuOpen.set(false);
  }
}

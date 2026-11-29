// トップバー(機能設計 §2.3・§59)。右寄りにパネルの入切(左パネル・中央の下の段・右パネル。機能設計 §58.14.1。2026-11-06)を置く。左右は左右のツールバーと同じ設定を入切する。意匠は lib-app-header の値を写す(帯 26px・--surface の地・下端は内側の影・文字 12px)。部品は取り込まない(詳細設計 §4.3)。ユーザーメニューは mmview2 の #userMenuTpl の形と見た目を写す(詳細設計 §59.5)。
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal } from '@angular/core';
import type { Language, OfflineReason, Theme } from '../../shared/bridge-api.ts';
import { I18nService } from '../services/i18n.service.ts';
import { InstanceService } from '../services/instance.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { SiteService } from '../services/site.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { isBundleEntry } from '../services/bundle-entry.ts';
import { displayName, userOf, userSubline } from './user-name.ts';
import { setBottomVisible } from '../../shared/center-layout.ts';

/** オフラインの印のツールチップ(理由と最後にオンラインだった時刻)。 */
export function offlineTooltipText(t: (key: string, params?: Readonly<Record<string, unknown>>) => string, reason: OfflineReason | null, lastOnlineAt: number | null): string {
  if (reason === null) return '';
  const last = lastOnlineAt === null ? t('offline.neverOnline') : t('offline.lastOnline', { time: new Date(lastOnlineAt).toLocaleString() });
  return `${t(`offline.reason.${reason}`)} ${last}`;
}

/** ユーザーメニューの言語の一覧(言語名は翻訳しない。mmview2 と同じ)。 */
export const LANGUAGES: readonly { readonly id: Language; readonly label: string }[] = [
  { id: 'ja', label: '日本語' },
  { id: 'en', label: 'English' },
];

/** ユーザーメニューのテーマの一覧(mmview2 と同じ 2 つ。機能設計 §59.4)。 */
export const THEMES: readonly { readonly id: Theme; readonly labelKey: string }[] = [
  { id: 'light', labelKey: 'top.themeLight' },
  { id: 'dark', labelKey: 'top.themeDark' },
];

@Component({
  selector: 'sv-top-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointerDown($event)', '(document:keydown.escape)': 'closeMenu()' },
  template: `
    <span class="app-icon" aria-hidden="true">SV</span>
    <span class="title" data-testid="top-title">{{ title() }}</span>
    @if (instances.offlineReason(); as r) {
      <span class="offline-badge" data-testid="offline-badge" [title]="offlineTooltip()">{{ i18n.t(r === 'notLoggedIn' ? 'offline.badgeNotLoggedIn' : 'offline.badge') }}</span>
    }
    <!-- パネルの入切(左パネル・中央の下の段・右パネル。機能設計 §58.14.1・§2.3。2026-11-06 ユーザー指示)。押した見た目が表示中。 -->
    <div class="panel-toggles" data-testid="panel-toggles" role="group" [attr.aria-label]="i18n.t('top.panelToggles')">
      <button type="button" class="icon-btn panel-btn" data-testid="toggle-left-panel" [class.on]="leftOpen()" [attr.aria-pressed]="leftOpen()" [title]="i18n.t('top.toggleLeftPanel')" [attr.aria-label]="i18n.t('top.toggleLeftPanel')" (click)="toggleLeft()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect class="fill" x="1.5" y="2.5" width="4.5" height="11" rx="1.5" /></svg>
      </button>
      <button type="button" class="icon-btn panel-btn" data-testid="toggle-bottom-pane" [class.on]="bottomVisible()" [attr.aria-pressed]="bottomVisible()" [title]="i18n.t('top.toggleBottomPane')" [attr.aria-label]="i18n.t('top.toggleBottomPane')" (click)="toggleBottom()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect class="fill" x="1.5" y="9" width="13" height="4.5" rx="1.5" /></svg>
      </button>
      <button type="button" class="icon-btn panel-btn" data-testid="toggle-right-panel" [class.on]="rightOpen()" [attr.aria-pressed]="rightOpen()" [title]="i18n.t('top.toggleRightPanel')" [attr.aria-label]="i18n.t('top.toggleRightPanel')" (click)="toggleRight()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect class="fill" x="10" y="2.5" width="4.5" height="11" rx="1.5" /></svg>
      </button>
    </div>
    @if (!loggedIn()) {
      <button type="button" class="text-btn" data-testid="language" [title]="i18n.t('top.language')" (click)="toggleLanguage()">{{ i18n.t(i18n.language() === 'ja' ? 'top.langJa' : 'top.langEn') }}</button>
      <button type="button" class="icon-btn" data-testid="theme" [title]="i18n.t(theme.theme() === 'dark' ? 'top.themeToLight' : 'top.themeToDark')" [attr.aria-label]="i18n.t('top.theme')" (click)="theme.toggle()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13 10.5A6 6 0 0 1 5.5 3 6 6 0 1 0 13 10.5Z" fill="currentColor" /></svg>
      </button>
    } @else {
      <div class="user-wrap">
        <button type="button" class="text-btn user" data-testid="user-menu" [title]="label()" [attr.aria-label]="i18n.t('top.userMenu') + ': ' + label()" aria-haspopup="menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen() ? closeMenu() : menuOpen.set(true)"><span class="user-name">{{ label() }}</span><span class="caret" aria-hidden="true">▾</span></button>
        @if (menuOpen()) {
          <div class="user-menu" data-testid="user-menu-panel" role="menu">
            <div class="identity" data-testid="user-menu-identity">
              <div class="identity-name" [title]="label()">{{ label() }}</div>
              @if (subline(); as sub) {
                <div class="identity-sub" [title]="sub">{{ sub }}</div>
              }
            </div>
            <div class="user-menu-divider" data-testid="user-menu-divider"></div>
            <button type="button" class="user-menu-item" data-testid="user-menu-language" role="menuitem" [attr.aria-expanded]="langOpen()" (click)="langOpen.set(!langOpen())">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
                <circle cx="12" cy="12" r="10" />
                <path d="M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z" />
              </svg>
              <span>{{ i18n.t('top.menuLanguage') }}</span>
              <svg class="icon chevron" [class.open]="langOpen()" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
            @if (langOpen()) {
              <div class="user-menu-sub">
                @for (lang of languages; track lang.id) {
                  <button type="button" class="user-menu-item user-menu-subitem" [attr.data-testid]="'user-menu-language-' + lang.id" role="menuitemradio" [attr.aria-checked]="i18n.language() === lang.id" [class.selected]="i18n.language() === lang.id" (click)="selectLanguage(lang.id)">
                    <svg class="icon check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                      @if (i18n.language() === lang.id) {
                        <path d="M4.5 12.5l5 5 10-11" />
                      }
                    </svg>
                    <span>{{ lang.label }}</span>
                  </button>
                }
              </div>
            }
            <button type="button" class="user-menu-item" data-testid="user-menu-theme" role="menuitem" [attr.aria-expanded]="themeOpen()" (click)="themeOpen.set(!themeOpen())">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" /></svg>
              <span>{{ i18n.t('top.menuTheme') }}</span>
              <svg class="icon chevron" [class.open]="themeOpen()" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
            </button>
            @if (themeOpen()) {
              <div class="user-menu-sub">
                @for (t of themes; track t.id) {
                  <button type="button" class="user-menu-item user-menu-subitem" [attr.data-testid]="'user-menu-theme-' + t.id" role="menuitemradio" [attr.aria-checked]="theme.theme() === t.id" [class.selected]="theme.theme() === t.id" (click)="selectTheme(t.id)">
                    <svg class="icon check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
                      @if (theme.theme() === t.id) {
                        <path d="M4.5 12.5l5 5 10-11" />
                      }
                    </svg>
                    <span>{{ i18n.t(t.labelKey) }}</span>
                  </button>
                }
              </div>
            }
            <div class="user-menu-divider" data-testid="user-menu-divider"></div>
            <button type="button" class="user-menu-item" data-testid="logout" role="menuitem" (click)="logout()">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
              <span>{{ i18n.t('top.logout') }}</span>
            </button>
          </div>
        }
      </div>
    }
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
    .panel-toggles { flex: none; display: flex; gap: 2px; margin-right: 6px; }
    .panel-btn svg { width: 15px; height: 15px; fill: none; stroke: currentColor; stroke-width: 1.2; }
    .panel-btn svg .fill { fill: currentColor; stroke: none; opacity: 0.35; }
    .panel-btn.on svg .fill { opacity: 1; }
    .panel-btn:not(.on) { opacity: 0.7; }
    .text-btn { flex: none; }
    .offline-badge { flex: none; padding: 0 8px; font-size: 11px; line-height: 18px; color: var(--state-warning-text); background: var(--state-warning-bg, transparent); border: 1px solid var(--state-warning-text); border-radius: 4px; }
    .user-wrap { position: relative; flex: none; min-width: 0; }
    .user { display: flex; align-items: center; column-gap: 4px; max-width: 100%; }
    .user-name { display: block; max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .caret { flex: none; }
    .user-menu { position: absolute; top: 100%; right: 0; display: flex; flex-direction: column; min-width: 180px; max-width: 280px; padding: 4px; background: var(--panel-bg); border: 1px solid var(--border); border-radius: 6px; box-shadow: 0 4px 12px var(--shadow); }
    .identity { padding: 6px 10px; cursor: default; contain: inline-size; }
    .identity-name { overflow: hidden; font-size: 13px; font-weight: 600; line-height: 18px; text-overflow: ellipsis; white-space: nowrap; }
    .identity-sub { overflow: hidden; margin-top: 2px; font-size: 11px; line-height: 16px; color: var(--muted); text-overflow: ellipsis; white-space: nowrap; }
    .user-menu-item { display: flex; align-items: center; gap: 8px; padding: 7px 10px; font-size: 13px; text-align: left; border-radius: 4px; color: inherit; }
    .user-menu-item:hover { color: inherit; background: var(--hover-bg); }
    .user-menu-item .icon { flex: none; width: 16px; height: 16px; }
    .user-menu-item .chevron { width: 13px; height: 13px; margin-left: auto; transition: transform 0.15s; }
    .user-menu-item .chevron.open { transform: rotate(90deg); }
    .user-menu-sub { display: flex; flex-direction: column; }
    .user-menu-subitem { padding-left: 22px; }
    .user-menu-subitem .check { width: 14px; height: 14px; }
    .user-menu-subitem.selected { font-weight: 600; color: var(--accent); }
    .user-menu-divider { height: 1px; margin: 4px 6px; background: var(--border); }
  `,
})
export class TopBar {
  protected readonly i18n = inject(I18nService);
  protected readonly theme = inject(ThemeService);
  protected readonly instances = inject(InstanceService);
  readonly #site = inject(SiteService);
  readonly #settings = inject(SettingsService);
  readonly #host: HTMLElement = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly languages = LANGUAGES;
  protected readonly themes = THEMES;
  protected readonly menuOpen = signal(false);
  protected readonly langOpen = signal(false);
  protected readonly themeOpen = signal(false);
  /** ログイン済みの IVION のインスタンスか。bundle の行はログインを持たないので、ユーザーメニューでなく言語とテーマのボタンを出す(詳細設計 §72.7.2)。 */
  protected readonly loggedIn = computed(() => {
    const s = this.instances.selected();
    return s?.auth === 'loggedIn' && !isBundleEntry(s);
  });
  readonly #user = computed(() => userOf(this.instances.auth()));
  readonly #name = computed(() => displayName(this.#user(), this.i18n.language()));
  /** 名前のボタンとメニューの先頭の名前(機能設計 §59.3)。 */
  protected readonly label = computed(() => this.#name() ?? this.i18n.t('top.loggedInUnknown'));
  protected readonly subline = computed(() => userSubline(this.#user(), this.#name()));
  protected readonly title = computed(() => {
    const instance = this.instances.selected()?.name;
    const site = this.#site.selectedSite()?.name;
    const where = [instance, site].filter((s) => s !== undefined).join(' / ');
    return where === '' ? this.i18n.t('app.name') : `${this.i18n.t('app.name')} — ${where}`;
  });

  /** 印のツールチップ: 理由と最後にオンラインだった時刻(詳細設計 §8.10.4)。 */
  protected readonly offlineTooltip = computed(() => offlineTooltipText((key, params) => this.i18n.t(key, params), this.instances.offlineReason(), this.instances.selected()?.lastOnlineAt ?? null));

  protected readonly leftOpen = computed(() => this.#settings.settings().panels.left.open);
  protected readonly rightOpen = computed(() => this.#settings.settings().panels.right.open);
  protected readonly bottomVisible = computed(() => this.#settings.settings().center.bottomVisible);

  /** 左パネルの入切(左ツールバーの節のアイコンの畳みと同じ設定 panels.left.open。機能設計 §23.4)。 */
  protected toggleLeft(): void {
    void this.#settings.patch({ panels: { left: { open: !this.leftOpen() } } });
  }

  protected toggleRight(): void {
    void this.#settings.patch({ panels: { right: { open: !this.rightOpen() } } });
  }

  /** 中央の下の段の入切(下の段のレイアウトは残す。詳細設計 §58.16)。 */
  protected toggleBottom(): void {
    const center = this.#settings.settings().center;
    void this.#settings.patch({ center: setBottomVisible(center, !center.bottomVisible) });
  }

  protected toggleLanguage(): void {
    this.selectLanguage(this.i18n.language() === 'ja' ? 'en' : 'ja');
  }

  protected selectLanguage(next: Language): void {
    void this.#settings.patch({ language: next });
    void this.i18n.setLanguage(next);
    this.closeMenu();
  }

  protected selectTheme(next: Theme): void {
    this.theme.set(next);
    this.closeMenu();
  }

  protected closeMenu(): void {
    this.menuOpen.set(false);
    this.langOpen.set(false);
    this.themeOpen.set(false);
  }

  protected logout(): void {
    this.closeMenu();
    void this.instances.logout();
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    if (this.menuOpen() && !(event.target instanceof Node && this.#host.contains(event.target))) this.closeMenu();
  }
}

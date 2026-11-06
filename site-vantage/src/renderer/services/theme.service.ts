// テーマ(詳細設計 §1.4・機能設計 §2.11)。:root.dark の付け外しと 3D の背景への通知。切り替えるまでは OS の設定に追従する。
import { computed, signal } from '@angular/core';
import type { Theme } from '../../shared/bridge-api.ts';
import type { SettingsService } from './settings.service.ts';

export interface ThemeDeps {
  readonly settings: Pick<SettingsService, 'settings' | 'patch'>;
  /** :root の class。 */
  readonly classList: Pick<DOMTokenList, 'toggle'>;
  /** prefers-color-scheme: dark の問い合わせ。 */
  readonly media: Pick<MediaQueryList, 'matches' | 'addEventListener'>;
  /** トークンの値を読む(値を写さない)。 */
  readToken(name: string): string;
}

export class ThemeService {
  readonly #deps: ThemeDeps;
  readonly #osDark: ReturnType<typeof signal<boolean>>;
  readonly theme = computed<Theme>(() => this.#deps.settings.settings().theme ?? (this.#osDark() ? 'dark' : 'light'));
  /** 3D の背景の色(テーマの --app-bg)。 */
  readonly background = signal('');

  constructor(deps: ThemeDeps) {
    this.#deps = deps;
    this.#osDark = signal(deps.media.matches);
    deps.media.addEventListener('change', (e) => {
      this.#osDark.set((e as MediaQueryListEvent).matches);
      this.apply();
    });
  }

  /** 今のテーマを画面へ当てる。 */
  apply(): void {
    this.#deps.classList.toggle('dark', this.theme() === 'dark');
    this.background.set(this.#deps.readToken('--app-bg').trim());
  }

  /** 指定のテーマを保存して当てる(ユーザーメニュー。詳細設計 §59.5)。 */
  set(theme: Theme): void {
    void this.#deps.settings.patch({ theme });
    this.apply();
  }

  toggle(): void {
    this.set(this.theme() === 'dark' ? 'light' : 'dark');
  }
}

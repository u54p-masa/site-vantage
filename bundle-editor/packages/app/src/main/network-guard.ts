// 外への要求の遮断(詳細設計 §4.25)。app://bundle-editor/・blob:・data:(開発の条件では devtools: も)以外を取り消して数える。
import { APP_BASE_URL } from './app-protocol.ts';

export const RECENT_BLOCKED_LIMIT = 20;

export class NetworkGuard {
  readonly #allowDevtools: boolean;
  #count = 0;
  readonly #recent: string[] = [];

  constructor(options: { readonly allowDevtools?: boolean } = {}) {
    this.#allowDevtools = options.allowDevtools === true;
  }

  isAllowed(url: string): boolean {
    if (url.startsWith(APP_BASE_URL) || url.startsWith('blob:') || url.startsWith('data:')) return true;
    return this.#allowDevtools && url.startsWith('devtools:');
  }

  /** webRequest.onBeforeRequest の受け手。 */
  handle(details: { readonly url: string }, callback: (response: { cancel: boolean }) => void): void {
    if (this.isAllowed(details.url)) {
      callback({ cancel: false });
      return;
    }
    this.#count++;
    this.#recent.push(details.url);
    if (this.#recent.length > RECENT_BLOCKED_LIMIT) this.#recent.shift();
    callback({ cancel: true });
  }

  get blockedCount(): number {
    return this.#count;
  }

  get recentBlocked(): readonly string[] {
    return [...this.#recent];
  }
}

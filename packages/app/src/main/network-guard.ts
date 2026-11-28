// 外への要求の遮断(詳細設計 §4.3)。app://site-vantage/・blob:・data:(開発の条件では devtools: も)以外を取り消して数える。
import { IVION_CDN_ORIGIN } from './address-policy.ts';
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

/**
 * 通信専用セッションの通信先の判定(詳細設計 §5.9)。登録済みインスタンスのオリジンと、開いているサイトの署名付き URL のオリジンと、
 * IVION のフロントエンドの CDN(既定の POI のアイコンの置き場。IVION_CDN_ORIGIN。詳細設計 §49.9)だけを通す。
 * webRequest の受け手はリダイレクトの先にも呼ばれる。インスタンスのオリジン以外へ X-Authorization を渡さない。
 */
export class OriginAllowlist {
  #instances = new Set<string>();
  /** 持ち主(セッションの取り回し番号)ごとの署名付き URL のオリジン。表示と PIN のセッションが同じオリジンを持ちうる(詳細設計 §8.1)。 */
  readonly #signed = new Map<number, Set<string>>();
  #blocked = 0;

  /** インスタンスの URL の一覧を丸ごと置き換える(追加・削除・起動時)。 */
  setInstances(urls: readonly string[]): void {
    this.#instances = new Set(urls.map((u) => new URL(u).origin));
  }

  addSigned(owner: number, origin: string): void {
    const set = this.#signed.get(owner) ?? new Set<string>();
    set.add(origin);
    this.#signed.set(owner, set);
  }

  /** 持ち主の分だけを外す。他の持ち主が同じオリジンを持てば通り続ける。 */
  clearSigned(owner: number): void {
    this.#signed.delete(owner);
  }

  #hasSigned(origin: string): boolean {
    for (const set of this.#signed.values()) if (set.has(origin)) return true;
    return false;
  }

  /** 許可のオリジンの一覧(インスタンスと署名付き URL。昇順)。 */
  get origins(): string[] {
    return [...new Set([...this.#instances, ...[...this.#signed.values()].flatMap((s) => [...s])])].sort();
  }

  isAllowed(url: string): boolean {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return false;
    }
    return this.#instances.has(origin) || this.#hasSigned(origin) || origin === IVION_CDN_ORIGIN;
  }

  /** webRequest.onBeforeRequest の受け手。取り消した要求(リダイレクトの先を含む)を数える。 */
  handle(details: { readonly url: string }, callback: (response: { cancel: boolean }) => void): void {
    const allowed = this.isAllowed(details.url);
    if (!allowed) this.#blocked++;
    callback({ cancel: !allowed });
  }

  /** 取り消した要求の数(詳細設計 §5.9)。 */
  get blockedCount(): number {
    return this.#blocked;
  }

  /** webRequest.onBeforeSendHeaders の受け手。 */
  handleHeaders(details: { readonly url: string; readonly requestHeaders: Record<string, string> }, callback: (response: { requestHeaders: Record<string, string> }) => void): void {
    let isInstance = false;
    try {
      isInstance = this.#instances.has(new URL(details.url).origin);
    } catch {
      isInstance = false;
    }
    if (isInstance) {
      callback({ requestHeaders: details.requestHeaders });
      return;
    }
    const headers = Object.fromEntries(Object.entries(details.requestHeaders).filter(([k]) => k.toLowerCase() !== 'x-authorization'));
    callback({ requestHeaders: headers });
  }
}

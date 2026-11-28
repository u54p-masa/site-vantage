// mandate の状態機械(詳細設計 §5.1、機能設計 §4.2)。authorization_token と exchange_token はこのクラスの外へ出さない。
import { IvionError, type IvionClient, classifyFetchError, jsonPost, principalName, readJson, statusError } from './ivion-client.ts';
import { safeLog } from './safe-log.ts';

export const VALIDATE_INTERVAL_MS = 3_000;
export const DEFAULT_EXPIRATION_MS = 10 * 60 * 1000;
const SUPPLICANT = 'SiteVantage';

export interface AuthFlowDeps {
  readonly client: Pick<IvionClient, 'baseUrl' | 'plainFetch' | 'setView' | 'completeLogin'>;
  /** 既定のブラウザで開く(試験の口では控えるだけ)。 */
  readonly openExternal: (url: string) => void | Promise<void>;
  /** インスタンスがまだ登録されているか。 */
  readonly isRegistered: () => boolean;
  readonly now?: () => number;
  /** 取り消せる待ち。取り消されたら解決する。 */
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done(): void {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done);
  });

interface Waiting {
  readonly abort: AbortController;
  readonly approvalUrl: string;
}

export class AuthFlow {
  readonly #deps: AuthFlowDeps;
  readonly #now: () => number;
  readonly #sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  #waiting: Waiting | null = null;

  constructor(deps: AuthFlowDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
    this.#sleep = deps.sleep ?? defaultSleep;
  }

  get waiting(): boolean {
    return this.#waiting !== null;
  }

  /** mandate を取って承認画面を開き、待ちを始める(待ちの完了は待たない)。 */
  async start(): Promise<void> {
    if (this.#waiting !== null) return;
    const { client } = this.#deps;
    let body: { authorization_token?: unknown; exchange_token?: unknown; expiration?: unknown };
    try {
      const response = await client.plainFetch('/api/auth/mandate/request', { method: 'POST' });
      if (!response.ok) throw statusError(response.status);
      body = await readJson(response);
      if (typeof body.authorization_token !== 'string' || typeof body.exchange_token !== 'string' || body.authorization_token === '' || body.exchange_token === '') {
        throw new IvionError('invalid', { reason: 'response' });
      }
    } catch (error) {
      const classified = classifyFetchError(error);
      safeLog('authFailed', { kind: classified.kind });
      client.setView({ state: 'loggedOut', reason: 'failed' });
      throw classified;
    }
    const authorization = body.authorization_token as string;
    const exchange = body.exchange_token as string;
    const expiration = body.expiration;
    const startedAt = this.#now();
    // expiration は UNIX 秒の絶対時刻。読めない値と過去の値は開始から既定の時間とする(詳細設計 §5.1)。
    const expiresAt = typeof expiration === 'number' && Number.isFinite(expiration) ? expiration * 1000 : Number.NaN;
    const deadline = expiresAt > startedAt ? expiresAt : startedAt + DEFAULT_EXPIRATION_MS;
    // IVION の承認画面はインスタンスの直下 `{instance}/?mandate=…`(末尾の / の無い形はサーバの転送に頼る)。
    const approvalUrl = `${client.baseUrl}/?mandate=${encodeURIComponent(authorization)}&supplicant=${SUPPLICANT}`;
    const waiting: Waiting = { abort: new AbortController(), approvalUrl };
    this.#waiting = waiting;
    this.#publish(deadline, false);
    this.#open(approvalUrl);
    void this.#poll(waiting, authorization, exchange, deadline);
  }

  /** 同じ mandate の承認画面を開き直す。 */
  reopen(): void {
    if (this.#waiting === null) throw new IvionError('invalidArgument');
    this.#open(this.#waiting.approvalUrl);
  }

  /** アプリでの取り消し。 */
  cancel(): void {
    if (this.#waiting === null) throw new IvionError('invalidArgument');
    this.#stop();
    this.#deps.client.setView({ state: 'loggedOut', reason: 'cancelled' });
  }

  /** インスタンスの削除。知らせずにやめる。 */
  dispose(): void {
    this.#stop();
  }

  #stop(): void {
    this.#waiting?.abort.abort();
    this.#waiting = null;
  }

  /** 開くのはこの 1 か所だけで、URL の先頭が登録済みのインスタンスと一致することを確かめる。 */
  #open(url: string): void {
    if (!this.#deps.isRegistered() || !url.startsWith(`${this.#deps.client.baseUrl}/?`)) return;
    void Promise.resolve(this.#deps.openExternal(url)).catch(() => safeLog('authFailed'));
  }

  #publish(deadline: number, confirmFailing: boolean): void {
    const remainingSeconds = Math.max(0, Math.ceil((deadline - this.#now()) / 1000));
    this.#deps.client.setView({ state: 'awaitingApproval', remainingSeconds, ...(confirmFailing ? { confirmFailing } : {}) });
  }

  #finish(reason: 'denied' | 'expired' | 'failed'): void {
    this.#waiting = null;
    this.#deps.client.setView({ state: 'loggedOut', reason });
  }

  async #poll(waiting: Waiting, authorization: string, exchange: string, deadline: number): Promise<void> {
    const signal = waiting.abort.signal;
    for (;;) {
      await this.#sleep(VALIDATE_INTERVAL_MS, signal);
      if (signal.aborted) return;
      let confirmFailing = false;
      try {
        const response = await this.#deps.client.plainFetch(`/api/auth/mandate/validate?authorization_token=${encodeURIComponent(authorization)}`, { signal });
        if (signal.aborted) return;
        if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          // 4xx だけでは拒否と区別できないので期限切れとして扱う(詳細設計 §5.1)。
          await response.body?.cancel().catch(() => undefined);
          return this.#finish('expired');
        }
        if (!response.ok) {
          await response.body?.cancel().catch(() => undefined);
          confirmFailing = true;
        } else {
          const body = await readJson<{ authorized?: unknown; exchanged?: unknown; expired?: unknown; denied?: unknown; rejected?: unknown }>(response);
          if (signal.aborted) return;
          // 拒否は応答に拒否を表す値があるときだけ(ガイドの応答にこの項目は無く、ある場合にだけ効く)。
          if (body.denied === true || body.rejected === true) return this.#finish('denied');
          if (body.exchanged === true) return this.#finish('failed');
          if (body.expired === true) return this.#finish('expired');
          if (body.authorized === true) return await this.#exchange(waiting, exchange);
        }
      } catch {
        if (signal.aborted) return;
        confirmFailing = true;
      }
      if (this.#now() >= deadline) return this.#finish('expired');
      this.#publish(deadline, confirmFailing);
    }
  }

  async #exchange(waiting: Waiting, exchange: string): Promise<void> {
    const signal = waiting.abort.signal;
    const { client } = this.#deps;
    client.setView({ state: 'exchanging' });
    try {
      const response = await client.plainFetch('/api/auth/mandate/exchange', jsonPost({ exchange_token: exchange }, signal));
      if (!response.ok) throw statusError(response.status);
      const body = await readJson<{ access_token?: unknown; refresh_token?: unknown; principal?: unknown }>(response);
      if (signal.aborted) return;
      if (typeof body.access_token !== 'string' || typeof body.refresh_token !== 'string' || body.access_token === '' || body.refresh_token === '') {
        throw new IvionError('invalid', { reason: 'response' });
      }
      this.#waiting = null;
      const username = principalName(body.principal);
      client.completeLogin({ accessToken: body.access_token, refreshToken: body.refresh_token, ...(username === undefined ? {} : { username }) });
    } catch (error) {
      if (signal.aborted) return;
      safeLog('authFailed', { kind: classifyFetchError(error).kind });
      this.#finish('failed');
    }
  }
}

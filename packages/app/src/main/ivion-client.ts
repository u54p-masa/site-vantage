// IVION への通信とトークン(詳細設計 §4.2・§5.2、機能設計 §4.3)。1 インスタンス 1 個で、トークンを持つ唯一のクラス。
import type { AuthView, Connectivity, UserProfile } from '../shared/bridge-api.ts';
import type { ErrorKind, InvalidReason, ResultError } from '../shared/result.ts';
import { safeLog } from './safe-log.ts';

/** 時間切れ(機能設計 §2.10)。 */
export const API_TIMEOUT_MS = 30_000;
export const DATA_TIMEOUT_MS = 60_000;
/** アクセストークンの期限の何ミリ秒前に更新するか。 */
export const REFRESH_MARGIN_MS = 60_000;
/** refresh token の更新を通信障害の後に試し直すまでの時間(詳細設計 §5.2)。 */
export const UPDATE_RETRY_MS = 10 * 60 * 1000;
/** API の応答の上限(詳細設計 §4.4)。 */
export const MAX_API_RESPONSE_BYTES = 64 * 1024 * 1024;
/** オフラインの間に戻りを試す間隔(詳細設計 §8.10.2)。 */
export const ONLINE_RETRY_MS = 30_000;

/** 例外で運ぶ分類。message に URL・本文を入れない。 */
export class IvionError extends Error {
  readonly kind: ErrorKind;
  readonly status: number | undefined;
  readonly reason: InvalidReason | undefined;
  /** 数値だけの補足(cacheTooSmall の PIN の見積もりの合計)。 */
  readonly detail: number | undefined;
  /** インスタンスのオリジンへの要求が届かなかった(isUnreachable の判定。署名付き URL の先の失敗は偽。詳細設計 §8.10.1)。 */
  readonly fromInstance: boolean;
  /** 数の補足(bundle の空きの不足の needBytes・freeBytes。詳細設計 §72.5.1)。 */
  readonly stats: ResultError['stats'];
  constructor(kind: ErrorKind, detail: { readonly status?: number; readonly reason?: InvalidReason; readonly detail?: number; readonly fromInstance?: boolean; readonly stats?: ResultError['stats'] } = {}) {
    super(kind);
    this.name = 'IvionError';
    this.kind = kind;
    this.status = detail.status;
    this.reason = detail.reason;
    this.detail = detail.detail;
    this.fromInstance = detail.fromInstance === true;
    this.stats = detail.stats;
  }
  toResultError(): ResultError {
    return { kind: this.kind, ...(this.status === undefined ? {} : { status: this.status }), ...(this.reason === undefined ? {} : { reason: this.reason }), ...(this.detail === undefined ? {} : { detail: this.detail }), ...(this.stats === undefined ? {} : { stats: this.stats }) };
  }
}

/** fetch の例外を分類する。メッセージには URL が含まれうるので分類したら捨てる(詳細設計 §5.8)。 */
export function classifyFetchError(error: unknown, signal?: AbortSignal): IvionError {
  if (error instanceof IvionError) return error;
  if (signal?.aborted === true) return new IvionError('aborted');
  const message = error instanceof Error ? `${error.message} ${error.cause instanceof Error ? error.cause.message : ''}` : '';
  return new IvionError(message.includes('net::ERR_CERT') ? 'tls' : 'network');
}

/** HTTP の状態を分類する。401 は呼び手が先に扱う。 */
export function statusError(status: number): IvionError {
  if (status === 401 || status === 403) return new IvionError('forbidden', { status });
  if (status === 404) return new IvionError('notFound', { status });
  if (status === 429 || status >= 500) return new IvionError('server', { status });
  return new IvionError('invalid', { status, reason: 'response' });
}

/** JWT の項目(読めなければ null)。 */
export function jwtClaims(token: string): { readonly exp: number | null; readonly iat: number | null } {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { exp: null, iat: null };
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as { exp?: unknown; iat?: unknown };
    return { exp: typeof payload.exp === 'number' ? payload.exp : null, iat: typeof payload.iat === 'number' ? payload.iat : null };
  } catch {
    return { exp: null, iat: null };
  }
}

/** principal からユーザー名を取る(形は定まっていないので読めるものだけ)。 */
export function principalName(principal: unknown): string | undefined {
  if (typeof principal === 'string' && principal !== '') return principal;
  if (typeof principal !== 'object' || principal === null) return undefined;
  const o = principal as Record<string, unknown>;
  for (const k of ['username', 'name', 'email']) {
    const v = o[k];
    if (typeof v === 'string' && v !== '') return v;
  }
  return undefined;
}

/** GET /api/user の応答から利用者の情報を読む(詳細設計 §59.3)。空・文字列でない値は null。オブジェクトでなければ null。 */
export function parseUserProfile(body: unknown): UserProfile | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const o = body as Record<string, unknown>;
  const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
  return { username: text(o['username']), firstName: text(o['first_name']), lastName: text(o['last_name']), email: text(o['email']) };
}

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface RefreshTokenStore {
  load(instanceId: string): string | undefined;
  save(instanceId: string, refreshToken: string): void;
  remove(instanceId: string): void;
}

/** 試験の口が照合に使う秘密の種類(詳細設計 §3.4)。 */
export type SecretKind = 'accessToken' | 'refreshToken' | 'signedUrl';
/** 受け取った秘密を試験の口の控えへ渡す。試験の口が無効なら置かない。 */
export type SecretSink = (kind: SecretKind, value: string) => void;

export interface IvionClientDeps {
  readonly instanceId: string;
  /** 正規化済みのインスタンスの URL(末尾の / なし)。 */
  readonly baseUrl: string;
  /** 通信専用セッションの fetch。 */
  readonly fetch: FetchFn;
  readonly tokens: RefreshTokenStore;
  /** 状態が変わるたびに呼ぶ。 */
  readonly onChanged: (view: AuthView) => void;
  /** ログインの状態を失った(ログアウト・更新の拒否)。開いているサイトを閉じる。 */
  readonly onSessionLost: () => void;
  readonly now?: () => number;
  readonly onSecret?: SecretSink;
  /** 接続の状態(online・offline)が変わった(詳細設計 §8.10.1)。 */
  readonly onConnectivity?: () => void;
  /** 真ならログイン済みになった時点で GET /api/user を読む(詳細設計 §59.3)。 */
  readonly loadUser?: boolean;
}

export interface LoginTokens {
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly username?: string;
  /** 偽ならファイルへ書かない(試験の口だけが偽にする)。 */
  readonly persist?: boolean;
}

export class IvionClient {
  readonly baseUrl: string;
  readonly #deps: IvionClientDeps;
  readonly #now: () => number;
  #access: string | null = null;
  #refresh: string | null;
  #persist = true;
  #view: AuthView = { state: 'loggedOut' };
  #fresh: Promise<void> | null = null;
  /** ログアウト・削除で進む。更新の結果を捨てる判定に使う。 */
  #generation = 0;
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** update_refresh_token を拒否された refresh token は期限まで使い、試し直さない。 */
  #updateRejected = false;
  #updateTimer: ReturnType<typeof setTimeout> | null = null;
  #refreshCount = 0;
  #connectivity: Connectivity = 'online';
  #lastOnlineAt: number | null = null;
  #onlineTimer: ReturnType<typeof setInterval> | null = null;
  /** 読めた利用者の情報と、読み込みを始めた認証の世代(詳細設計 §59.3)。 */
  #user: UserProfile | null = null;
  #userFor: number | null = null;

  constructor(deps: IvionClientDeps) {
    this.#deps = deps;
    this.baseUrl = deps.baseUrl;
    this.#now = deps.now ?? Date.now;
    this.#refresh = deps.tokens.load(deps.instanceId) ?? null;
    this.#secret('refreshToken', this.#refresh);
  }

  #secret(kind: SecretKind, value: string | null | undefined): void {
    if (value !== null && value !== undefined && value !== '') this.#deps.onSecret?.(kind, value);
  }

  /** アクセストークンの更新に成功した回数。 */
  get refreshCount(): number {
    return this.#refreshCount;
  }

  /** アクセストークンの期限の時刻(ミリ秒)。持たない・読めないなら null。 */
  get accessExpiresAt(): number | null {
    const exp = this.#access === null ? null : jwtClaims(this.#access).exp;
    return exp === null ? null : exp * 1000;
  }

  get view(): AuthView {
    return this.#view;
  }

  /** 状態を置いて知らせる(AuthFlow も使う)。 */
  setView(view: AuthView): void {
    const user = this.#user;
    const merged: AuthView = view.state === 'loggedIn' && user !== null ? { ...view, user, ...(user.username === null ? {} : { username: user.username }) } : view;
    this.#view = merged;
    this.#deps.onChanged(merged);
    if (merged.state === 'loggedIn' && merged.refresh === 'fresh' && this.#deps.loadUser === true && this.#userFor !== this.#generation) {
      this.#userFor = this.#generation;
      void this.#loadUser(this.#generation);
    }
  }

  /** 利用者の情報を読み、読めたら知らせ直す。失敗はログインの状態を変えず、次の fresh で読み直す。 */
  async #loadUser(generation: number): Promise<void> {
    let user: UserProfile | null = null;
    try {
      const response = await this.authorizedFetch('/api/user');
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }
      user = parseUserProfile(await readJson(response));
      if (user === null) throw new IvionError('invalid', { reason: 'response' });
    } catch (error) {
      const classified = classifyFetchError(error);
      safeLog('userFailed', { kind: classified.kind, ...(classified.status === undefined ? {} : { status: classified.status }) });
      if (generation === this.#generation) this.#userFor = null;
      return;
    }
    if (generation !== this.#generation) return;
    this.#user = user;
    this.setView(this.#view);
  }

  /** credentials・cache・時間切れを付けて要求する。例外は分類して投げる。 */
  async rawFetch(url: string, init: RequestInit = {}, timeoutMs = API_TIMEOUT_MS): Promise<Response> {
    const callerSignal = init.signal ?? undefined;
    const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(callerSignal ? [callerSignal] : [])]);
    try {
      return await this.#deps.fetch(url, { ...init, credentials: 'omit', cache: 'no-store', signal });
    } catch (error) {
      throw classifyFetchError(error, callerSignal);
    }
  }

  /** インスタンスの URL の下へ、認証なしで要求する。 */
  plainFetch(path: string, init: RequestInit = {}): Promise<Response> {
    return this.#instanceFetch(`${this.baseUrl}${path}`, init);
  }

  /** インスタンスのオリジンへの要求。届けば online、届かなければ offline にする(詳細設計 §8.10.1)。deferReachable は届いた扱いを呼び手が後で行う(更新の拒否を先に当てるため)。 */
  async #instanceFetch(url: string, init: RequestInit, deferReachable = false): Promise<Response> {
    try {
      const response = await this.rawFetch(url, init);
      if (!deferReachable) this.#reachable();
      return response;
    } catch (error) {
      if (error instanceof IvionError && error.kind === 'network' && init.signal?.aborted !== true) {
        this.#unreachable();
        throw new IvionError('network', { fromInstance: true });
      }
      throw error;
    }
  }

  get connectivity(): Connectivity {
    return this.#connectivity;
  }

  /** 最後に応答を受けた時刻(ミリ秒)。 */
  get lastOnlineAt(): number | null {
    return this.#lastOnlineAt;
  }

  #reachable(): void {
    this.#lastOnlineAt = this.#now();
    if (this.#connectivity === 'online') return;
    this.#connectivity = 'online';
    this.#stopOnlineRetry();
    this.#deps.onConnectivity?.();
  }

  #unreachable(): void {
    if (this.#connectivity === 'offline') return;
    this.#connectivity = 'offline';
    if (this.#refresh !== null && this.#onlineTimer === null) {
      this.#onlineTimer = setInterval(() => void this.retryOnline().catch(() => undefined), ONLINE_RETRY_MS);
      this.#onlineTimer.unref?.();
    }
    this.#deps.onConnectivity?.();
  }

  #stopOnlineRetry(): void {
    if (this.#onlineTimer !== null) clearInterval(this.#onlineTimer);
    this.#onlineTimer = null;
  }

  /** オフラインの間の戻りの試し(アクセストークンの更新)。refresh token が無ければ試さない。 */
  async retryOnline(): Promise<void> {
    if (this.#connectivity !== 'offline' || this.#refresh === null) return;
    await this.ensureFresh();
  }

  /** ログインの完了(AuthFlow と試験の口)。 */
  completeLogin(tokens: LoginTokens): void {
    this.#generation++;
    this.#user = null;
    this.#userFor = null;
    this.#access = tokens.accessToken ?? null;
    this.#refresh = tokens.refreshToken ?? null;
    this.#persist = tokens.persist !== false;
    this.#updateRejected = false;
    this.#secret('accessToken', this.#access);
    this.#secret('refreshToken', this.#refresh);
    if (this.#refresh !== null && this.#persist) this.#deps.tokens.save(this.#deps.instanceId, this.#refresh);
    this.#scheduleRefresh();
    this.setView({ state: 'loggedIn', refresh: 'fresh', ...(tokens.username === undefined ? {} : { username: tokens.username }) });
  }

  /** 選択の時点の復元。保存のトークンがあれば更新を始める(完了を待たない)。 */
  restoreIfNeeded(): void {
    if (this.#view.state !== 'loggedOut' || this.#refresh === null) return;
    this.setView({ state: 'restoring' });
    void this.ensureFresh().catch(() => undefined);
  }

  /** auth:retry。更新待ちのときだけ受ける。 */
  async retryRefresh(): Promise<void> {
    if (this.#view.state !== 'loggedIn' || this.#view.refresh !== 'stalled') throw new IvionError('invalidArgument');
    await this.ensureFresh();
  }

  /** ログアウト: この PC のトークンを消す。 */
  logout(): void {
    this.#clearTokens();
    this.#deps.onSessionLost();
    this.setView({ state: 'loggedOut' });
  }

  /** インスタンスの削除。知らせずに捨てる。 */
  dispose(): void {
    this.#clearTokens();
    // 以後の要求を更新へ進めず forbidden で返す(onChanged は呼ばない)。
    this.#view = { state: 'loggedOut' };
  }

  #clearTokens(): void {
    this.#generation++;
    this.#user = null;
    this.#userFor = null;
    this.#access = null;
    this.#refresh = null;
    this.#fresh = null;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#clearUpdateTimer();
    this.#stopOnlineRetry();
    this.#deps.tokens.remove(this.#deps.instanceId);
  }

  /** 認証付きの要求(詳細設計 §5.2)。path はインスタンスの下のパス。 */
  authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
    return this.#authorized(`${this.baseUrl}${path}`, init);
  }

  /** インスタンスと同じオリジンの絶対 URL への認証付きの要求(詳細設計 §9.3.1)。別のオリジンは invalidArgument。401 の扱いは authorizedFetch と同じ。 */
  authorizedFetchUrl(url: string, init: RequestInit = {}): Promise<Response> {
    let origin: string;
    try {
      origin = new URL(url).origin;
    } catch {
      return Promise.reject(new IvionError('invalidArgument'));
    }
    if (origin !== new URL(this.baseUrl).origin) return Promise.reject(new IvionError('invalidArgument'));
    return this.#authorized(url, init);
  }

  async #authorized(url: string, init: RequestInit): Promise<Response> {
    if (this.#view.state !== 'loggedIn' && this.#view.state !== 'restoring') throw new IvionError('forbidden');
    if (this.#access === null || this.#expiringSoon(this.#access)) await this.#freshFor(init.signal);
    const used = this.#access;
    if (used === null) throw new IvionError('forbidden');
    const first = await this.#withToken(url, init, used);
    if (first.status !== 401) return first;
    await first.body?.cancel().catch(() => undefined);
    if (this.#access === used) await this.#freshFor(init.signal);
    if (this.#access === null) throw new IvionError('forbidden');
    const second = await this.#withToken(url, init, this.#access);
    if (second.status === 401) {
      await second.body?.cancel().catch(() => undefined);
      throw new IvionError('forbidden', { status: 401 });
    }
    return second;
  }

  /** 更新を待つ。待っている間に要求が取り消されていたら、更新の失敗の種別でなく aborted で返す。 */
  async #freshFor(signal: AbortSignal | null | undefined): Promise<void> {
    try {
      await this.ensureFresh();
    } catch (error) {
      if (signal?.aborted === true) throw new IvionError('aborted');
      throw error;
    }
  }

  #withToken(url: string, init: RequestInit, token: string): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('X-Authorization', `Bearer ${token}`);
    return this.#instanceFetch(url, { ...init, headers });
  }

  #expiringSoon(token: string): boolean {
    const { exp } = jwtClaims(token);
    // exp を読めないトークンは期限不明として 401 に任せる。
    return exp !== null && exp * 1000 - this.#now() < REFRESH_MARGIN_MS;
  }

  /** 更新は 1 インスタンスにつき同時に 1 本。 */
  ensureFresh(): Promise<void> {
    this.#fresh ??= this.#doRefresh().finally(() => {
      this.#fresh = null;
    });
    return this.#fresh;
  }

  async #doRefresh(): Promise<void> {
    const generation = this.#generation;
    const refreshToken = this.#refresh;
    if (refreshToken === null) {
      this.#reject();
      throw new IvionError('aborted');
    }
    if (this.#view.state === 'loggedIn') this.setView({ ...this.#view, refresh: 'refreshing' });
    let response: Response;
    let body: { access_token?: unknown; principal?: unknown };
    try {
      // 拒否なら未ログインへ戻してから届いた扱いにする(online を挟んでから notLoggedIn へ変わらないように)。
      response = await this.#instanceFetch(`${this.baseUrl}/api/auth/refresh_access_token`, jsonPost({ refresh_token: refreshToken }), true);
      if (generation !== this.#generation) {
        this.#reachable();
        throw new IvionError('aborted');
      }
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        this.#reject();
        this.#reachable();
        throw new IvionError('aborted');
      }
      this.#reachable();
      if (!response.ok) throw statusError(response.status);
      body = await readJson(response);
      if (typeof body.access_token !== 'string' || body.access_token === '') throw new IvionError('invalid', { reason: 'response' });
    } catch (error) {
      const classified = classifyFetchError(error);
      // 世代が変わった・拒否で落ちた後は状態を触らない。
      if (generation === this.#generation && classified.kind !== 'aborted') {
        safeLog('refreshFailed', { kind: classified.kind, ...(classified.status === undefined ? {} : { status: classified.status }) });
        const username = this.#view.username;
        this.setView({ state: 'loggedIn', refresh: 'stalled', ...(username === undefined ? {} : { username }) });
      }
      throw classified;
    }
    if (generation !== this.#generation) throw new IvionError('aborted');
    this.#access = body.access_token as string;
    this.#refreshCount++;
    this.#secret('accessToken', this.#access);
    this.#scheduleRefresh();
    const username = principalName(body.principal) ?? this.#view.username;
    this.setView({ state: 'loggedIn', refresh: 'fresh', ...(username === undefined ? {} : { username }) });
    void this.#updateRefreshToken(refreshToken, generation);
  }

  /** 拒否: トークンを消して未ログインへ戻す。 */
  #reject(): void {
    this.#clearTokens();
    this.#deps.onSessionLost();
    this.setView({ state: 'loggedOut', reason: 'refreshRejected' });
  }

  #scheduleRefresh(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#access === null || this.#refresh === null) return;
    const { exp } = jwtClaims(this.#access);
    if (exp === null) return;
    const wait = Math.max(0, exp * 1000 - this.#now() - REFRESH_MARGIN_MS);
    // setTimeout の上限を超える値は 1 ms に丸められるので抑える。
    this.#timer = setTimeout(() => void this.ensureFresh().catch(() => undefined), Math.min(wait, 2 ** 31 - 1));
    this.#timer.unref?.();
  }

  /** refresh token の更新を試すか(詳細設計 §5.2)。 */
  #shouldUpdate(token: string): boolean {
    if (this.#updateRejected) return false;
    const { exp, iat } = jwtClaims(token);
    if (exp === null || iat === null) return true;
    return exp * 1000 - this.#now() <= ((exp - iat) * 1000) / 2;
  }

  #clearUpdateTimer(): void {
    if (this.#updateTimer !== null) clearTimeout(this.#updateTimer);
    this.#updateTimer = null;
  }

  /** どの失敗でも今の refresh token を使い続ける。拒否は二度と試さず、通信障害は 10 分後と次の更新の成功の後に試す(詳細設計 §5.2)。 */
  async #updateRefreshToken(token: string, generation: number): Promise<void> {
    if (!this.#shouldUpdate(token)) return;
    this.#clearUpdateTimer();
    const retryLater = (): void => {
      if (generation !== this.#generation) return;
      this.#updateTimer = setTimeout(() => void this.#updateRefreshToken(token, generation), UPDATE_RETRY_MS);
      this.#updateTimer.unref?.();
    };
    try {
      const response = await this.plainFetch('/api/auth/update_refresh_token', jsonPost({ refresh_token: token }));
      if (generation !== this.#generation) return;
      if (response.status === 400 || response.status === 401 || response.status === 403) {
        await response.body?.cancel().catch(() => undefined);
        this.#updateRejected = true;
        return;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return retryLater();
      }
      const body = await readJson<{ refresh_token?: unknown }>(response);
      if (generation !== this.#generation) return;
      if (typeof body.refresh_token !== 'string' || body.refresh_token === '') return retryLater();
      this.#refresh = body.refresh_token;
      this.#secret('refreshToken', body.refresh_token);
      if (this.#persist) this.#deps.tokens.save(this.#deps.instanceId, body.refresh_token);
    } catch {
      retryLater();
    }
  }
}

/** JSON の本文の POST。 */
export function jsonPost(body: unknown, signal?: AbortSignal): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), ...(signal === undefined ? {} : { signal }) };
}

/** 本文を maxBytes まで読む。Content-Length の有無によらず、超えたら受信を切って invalid。 */
export async function readTextLimited(response: Response, maxBytes: number, reason: InvalidReason): Promise<string> {
  return new TextDecoder().decode(await readBytesLimited(response, maxBytes, reason));
}

/** 本文を受けたままのバイト列で maxBytes まで読む。 */
export async function readBytesLimited(response: Response, maxBytes: number, reason: InvalidReason): Promise<Uint8Array> {
  if (Number(response.headers.get('content-length') ?? Number.NaN) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new IvionError('invalid', { reason });
  }
  const reader = response.body?.getReader();
  if (reader === undefined) return new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new IvionError('invalid', { reason });
    }
    chunks.push(value);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** JSON の応答。読めなければ invalid。 */
export async function readJson<T extends object>(response: Response): Promise<T> {
  let value: unknown;
  try {
    value = await response.json();
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new IvionError('aborted');
    throw new IvionError('invalid', { reason: 'response' });
  }
  if (typeof value !== 'object' || value === null) throw new IvionError('invalid', { reason: 'response' });
  return value as T;
}

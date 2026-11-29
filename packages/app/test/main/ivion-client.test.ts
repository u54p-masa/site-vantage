// ivion-client.ts(詳細設計 §5.2・§3.3)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IvionClient, IvionError, UPDATE_RETRY_MS, classifyFetchError, jwtClaims, principalName, readBytesLimited, statusError, type FetchFn } from '../../src/main/ivion-client.ts';
import type { AuthView } from '../../src/shared/bridge-api.ts';
import { CHANNELS } from '../../src/shared/bridge-api.ts';
import { ID_A, ID_B, URL_A, URL_B, harness } from './auth-harness.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch, json, jwt, type Call, type Route } from './ivion-fake.ts';

const tmp = useTmp();
const NOW = 1_000_000_000_000;
const inSec = (s: number): string => jwt({ exp: NOW / 1000 + s });

function make(fetch: FetchFn, stored?: string) {
  const views: AuthView[] = [];
  const saved = new Map<string, string>(stored === undefined ? [] : [['i', stored]]);
  const lost = vi.fn();
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: 'https://x.example/iv',
    fetch,
    tokens: { load: (id) => saved.get(id), save: (id, t) => void saved.set(id, t), remove: (id) => void saved.delete(id) },
    onChanged: (v) => views.push(v),
    onSessionLost: lost,
    now: () => NOW,
  });
  return { client, views, saved, lost };
}
const header = (init: RequestInit): string | null => new Headers(init.headers).get('X-Authorization');
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('分類', () => {
  it('fetch の例外', () => {
    expect(classifyFetchError(new Error('net::ERR_CERT_DATE_INVALID https://x/?sig=s')).kind).toBe('tls');
    expect(classifyFetchError(new TypeError('failed', { cause: new Error('net::ERR_CERT_AUTHORITY_INVALID') })).kind).toBe('tls');
    const e = classifyFetchError(new Error('net::ERR_FAILED https://x/?sig=s'));
    expect(e.kind).toBe('network');
    expect(e.message).toBe('network');
    const a = new AbortController();
    a.abort();
    expect(classifyFetchError(new Error('x'), a.signal).kind).toBe('aborted');
    const known = new IvionError('notFound');
    expect(classifyFetchError(known)).toBe(known);
  });
  it('HTTP の状態', () => {
    expect([401, 403, 404, 429, 500, 418].map((s) => statusError(s).kind)).toEqual(['forbidden', 'forbidden', 'notFound', 'server', 'server', 'invalid']);
    expect(statusError(503).toResultError()).toEqual({ kind: 'server', status: 503 });
  });
  it('UT-9325 stats は toResultError に載り、無ければ項目を置かない', () => {
    expect(new IvionError('noSpace', { stats: { needBytes: 10, freeBytes: 3 } }).toResultError()).toEqual({ kind: 'noSpace', stats: { needBytes: 10, freeBytes: 3 } });
    expect('stats' in new IvionError('noSpace').toResultError()).toBe(false);
  });
  it('JWT と principal', () => {
    expect(jwtClaims(jwt({ exp: 5, iat: 1 }))).toEqual({ exp: 5, iat: 1 });
    expect(jwtClaims('nope')).toEqual({ exp: null, iat: null });
    expect(principalName('u')).toBe('u');
    expect(principalName({ username: 'a', name: 'b' })).toBe('a');
    expect(principalName({ email: 'e' })).toBe('e');
    expect(principalName({})).toBeUndefined();
    expect(principalName(null)).toBeUndefined();
  });
});

describe('authorizedFetch', () => {
  it('未ログインは forbidden で、通信しない', async () => {
    const f = fakeFetch({});
    await expect(make(f.fetch).client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(f.calls).toEqual([]);
  });

  it('有効なトークンを X-Authorization に付け、credentials と cache を指定する', async () => {
    const f = fakeFetch({ '/api/sites': () => json([]) });
    const { client } = make(f.fetch);
    const token = inSec(3600);
    client.completeLogin({ accessToken: token, refreshToken: 'r' });
    await client.authorizedFetch('/api/sites');
    expect(f.calls[0]!.url).toBe('https://x.example/iv/api/sites');
    expect(header(f.calls[0]!.init)).toBe(`Bearer ${token}`);
    expect(f.calls[0]!.init).toMatchObject({ credentials: 'omit', cache: 'no-store' });
    expect(f.calls[0]!.init.signal).toBeInstanceOf(AbortSignal);
  });

  it('期限まで 60 秒未満なら先に更新する', async () => {
    const fresh = inSec(3600);
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: fresh }), update_refresh_token: () => new Response('', { status: 400 }), '/api/sites': () => json([]) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(30), refreshToken: 'r' });
    await client.authorizedFetch('/api/sites');
    const sites = f.calls.find((c) => c.url.endsWith('/api/sites'))!;
    expect(header(sites.init)).toBe(`Bearer ${fresh}`);
  });

  it('exp を読めないトークンは 401 に任せ、更新して 1 回だけやり直す', async () => {
    let n = 0;
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: inSec(3600) }), update_refresh_token: () => new Response('', { status: 400 }), '/api/sites': () => (n++ === 0 ? new Response('', { status: 401 }) : json([])) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    expect((await client.authorizedFetch('/api/sites')).status).toBe(200);
    expect(n).toBe(2);
  });

  it('2 回目の 401 は forbidden で、状態は保つ', async () => {
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'x' }), update_refresh_token: () => new Response('', { status: 400 }), '/api/sites': () => new Response('', { status: 401 }) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'forbidden', status: 401 });
    expect(client.view.state).toBe('loggedIn');
  });

  it('同時の更新は 1 本にまとめる', async () => {
    let refreshes = 0;
    const f = fakeFetch({
      refresh_access_token: async () => {
        refreshes++;
        await new Promise((r) => setTimeout(r, 1));
        return json({ access_token: inSec(3600) });
      },
      update_refresh_token: () => new Response('', { status: 400 }),
      '/api/': () => json([]),
    });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    await Promise.all([client.authorizedFetch('/api/a'), client.authorizedFetch('/api/b')]);
    expect(refreshes).toBe(1);
  });

  it('時間切れは network', async () => {
    const f: FetchFn = (_u, init) =>
      new Promise((_r, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('timeout')));
      });
    const { client } = make(f);
    await expect(client.rawFetch('https://x.example/a', {}, 1)).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('更新の結果', () => {
  it.each([400, 401, 403])('%i は拒否: トークンを消して未ログインへ、サイトを閉じ、待ちは aborted', async (status) => {
    const f = fakeFetch({ refresh_access_token: () => new Response('', { status }) });
    const { client, saved, lost, views } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'aborted' });
    expect(saved.size).toBe(0);
    expect(lost).toHaveBeenCalledOnce();
    expect(views.at(-1)).toEqual({ state: 'loggedOut', reason: 'refreshRejected' });
  });

  it('通信の失敗・5xx・形の違いは更新待ちで、トークンを消さず、次の要求か再試行でやり直す', async () => {
    const answers: (() => Response)[] = [
      () => {
        throw new Error('net::ERR_FAILED');
      },
      () => new Response('', { status: 503 }),
      () => json({}),
      () => json({ access_token: inSec(3600) }),
    ];
    const f = fakeFetch({ refresh_access_token: () => answers.shift()!(), update_refresh_token: () => new Response('', { status: 400 }), '/api/sites': () => json([]) });
    const { client, saved, views } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    expect(client.view).toMatchObject({ state: 'loggedIn', refresh: 'stalled' });
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'server' });
    await expect(client.retryRefresh()).rejects.toMatchObject({ kind: 'invalid' });
    expect(saved.get('i')).toBe('r');
    await client.retryRefresh();
    expect(client.view).toMatchObject({ state: 'loggedIn', refresh: 'fresh' });
    expect(views.some((v) => v.refresh === 'refreshing')).toBe(true);
    await expect(client.retryRefresh()).rejects.toMatchObject({ kind: 'invalidArgument' });
  });

  it('ログアウトで世代が進むと結果を捨てる', async () => {
    let release!: (r: Response) => void;
    const f = fakeFetch({ refresh_access_token: () => new Promise<Response>((r) => (release = r)) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const pending = client.ensureFresh();
    await flush();
    client.logout();
    release(json({ access_token: inSec(3600) }));
    await expect(pending).rejects.toMatchObject({ kind: 'aborted' });
    expect(client.view).toEqual({ state: 'loggedOut' });
  });

  it('期限の 60 秒前にタイマーで更新する', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'opaque' }), update_refresh_token: () => new Response('', { status: 400 }) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(120), refreshToken: 'r' });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(f.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(f.calls[0]!.url).toContain('refresh_access_token');
  });
});

describe('復元', () => {
  it('保存のトークンがあれば restoring から更新する。成功で loggedIn', async () => {
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: inSec(3600), principal: { username: 'u' } }), update_refresh_token: () => new Response('', { status: 400 }) });
    const { client, views } = make(f.fetch, 'stored');
    client.restoreIfNeeded();
    expect(client.view).toEqual({ state: 'restoring' });
    await flush();
    expect(views.at(-1)).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'u' });
    expect(JSON.parse(f.calls[0]!.init.body as string)).toEqual({ refresh_token: 'stored' });
  });
  it('通信の失敗は更新待ちで入り、拒否は未ログイン', async () => {
    const a = make(fakeFetch({ refresh_access_token: () => new Response('', { status: 500 }) }).fetch, 's');
    a.client.restoreIfNeeded();
    await flush();
    expect(a.client.view).toEqual({ state: 'loggedIn', refresh: 'stalled' });
    const b = make(fakeFetch({ refresh_access_token: () => new Response('', { status: 401 }) }).fetch, 's');
    b.client.restoreIfNeeded();
    await flush();
    expect(b.client.view).toEqual({ state: 'loggedOut', reason: 'refreshRejected' });
  });
  it('保存のトークンが無ければ何もしない', () => {
    const f = fakeFetch({});
    const { client } = make(f.fetch);
    client.restoreIfNeeded();
    expect(client.view).toEqual({ state: 'loggedOut' });
    expect(f.calls).toEqual([]);
  });
});

describe('update_refresh_token', () => {
  const half = (remaining: number, total: number): string => jwt({ exp: NOW / 1000 + remaining, iat: NOW / 1000 + remaining - total });
  const setup = (refresh: string, update: () => Response) => {
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'opaque' }), update_refresh_token: update });
    const m = make(f.fetch);
    m.client.completeLogin({ accessToken: 'opaque', refreshToken: refresh });
    const updates = () => f.calls.filter((c) => c.url.includes('update_refresh_token')).length;
    return { ...m, updates };
  };

  it('残りが半分より多ければ試さず、半分以下なら試して置き換えて保存する', async () => {
    const a = setup(half(900, 1000), () => json({ refresh_token: 'new' }));
    await a.client.ensureFresh();
    await flush();
    expect(a.updates()).toBe(0);
    const b = setup(half(100, 1000), () => json({ refresh_token: 'new' }));
    await b.client.ensureFresh();
    await flush();
    expect(b.updates()).toBe(1);
    expect(b.saved.get('i')).toBe('new');
  });

  it('読めない refresh token は毎回試す。拒否は二度と試さず、今のトークンを使い続ける', async () => {
    const a = setup('opaque-r', () => new Response('', { status: 403 }));
    await a.client.ensureFresh();
    await flush();
    await a.client.ensureFresh();
    await flush();
    expect(a.updates()).toBe(1);
    expect(a.saved.get('i')).toBe('opaque-r');
    expect(a.client.view.state).toBe('loggedIn');
  });

  it('通信の失敗は 10 分後に試す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const a = setup('opaque-r', () => new Response('', { status: 500 }));
    await a.client.ensureFresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(a.updates()).toBe(1);
    await vi.advanceTimersByTimeAsync(UPDATE_RETRY_MS);
    expect(a.updates()).toBe(2);
    expect(a.saved.get('i')).toBe('opaque-r');
  });
});

describe('completeLogin とログアウト', () => {
  it('persist が偽ならファイルへ書かない', () => {
    const { client, saved } = make(fakeFetch({}).fetch);
    client.completeLogin({ accessToken: 'a', refreshToken: 'r', persist: false });
    expect(saved.size).toBe(0);
    expect(client.view).toEqual({ state: 'loggedIn', refresh: 'fresh' });
  });
  it('ログアウトはトークンを消し、サイトを閉じる', () => {
    const { client, saved, lost } = make(fakeFetch({}).fetch);
    client.completeLogin({ accessToken: 'a', refreshToken: 'r', username: 'u' });
    client.logout();
    expect(saved.size).toBe(0);
    expect(lost).toHaveBeenCalledOnce();
    expect(client.view).toEqual({ state: 'loggedOut' });
  });
  it('状態の知らせにトークンを載せない', () => {
    const { client, views } = make(fakeFetch({}).fetch);
    client.completeLogin({ accessToken: 'SECRET-A', refreshToken: 'SECRET-R' });
    expect(JSON.stringify(views)).not.toContain('SECRET');
  });
});

// 以下は単体試験仕様 main-ivion.yml のケース(詳細設計 §5.2)。
const fakeTimers = (): void => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
/** タイマーを進めずに、走っている非同期の処理を片付ける。 */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};
const HOUR = 3600;
const rejected = (): Response => new Response('', { status: 400 });
const status = (s: number) => (): Response => new Response('', { status: s });
const timeout = (): never => {
  throw new DOMException('timed out', 'TimeoutError');
};
const netFail = (): never => {
  throw new TypeError('fetch failed', { cause: new Error('net::ERR_FAILED') });
};
/** 実物の fetch と同じく、切れた signal では拒否する。 */
const honorAbort = (call: Call, respond: () => Response): Response => {
  if (call.init.signal?.aborted === true) throw new DOMException('aborted', 'AbortError');
  return respond();
};
const refreshes = (calls: readonly Call[]): Call[] => calls.filter((c) => c.url.includes('refresh_access_token'));
const updates = (calls: readonly Call[]): Call[] => calls.filter((c) => c.url.includes('update_refresh_token'));
const hold = () => {
  let release!: (r: Response) => void;
  const promise = new Promise<Response>((r) => (release = r));
  return { promise, release: (r: Response) => release(r) };
};

describe('authorizedFetch の順序', () => {
  it('UT-1 認証付きの要求は X-Authorization と決めた fetch の設定で出る', async () => {
    fakeTimers();
    const f = fakeFetch({ '/api/sites': () => json([]) });
    const { client } = make(f.fetch);
    const token = inSec(HOUR);
    client.completeLogin({ accessToken: token, refreshToken: 'r' });
    await client.authorizedFetch('/api/sites');
    expect(f.calls).toHaveLength(1);
    expect(header(f.calls[0]!.init)).toBe(`Bearer ${token}`);
    expect(f.calls[0]!.init.credentials).toBe('omit');
    expect(f.calls[0]!.init.cache).toBe('no-store');
    expect(f.calls[0]!.init.redirect).not.toBe('error');
    expect(refreshes(f.calls)).toEqual([]);
  });

  it.each([
    ['a. 60 秒', 60, false],
    ['b. 59 秒', 59, true],
    ['c. 0 秒', 0, true],
  ] as const)('UT-2 exp までの残りが %s', async (_n, remaining, refreshed) => {
    fakeTimers();
    const fresh = inSec(HOUR);
    const old = inSec(remaining);
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: fresh }), update_refresh_token: rejected, '/api/sites': () => json([]) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: old, refreshToken: 'r' });
    await client.authorizedFetch('/api/sites');
    expect(refreshes(f.calls)).toHaveLength(refreshed ? 1 : 0);
    const site = f.calls.find((c) => c.url.endsWith('/api/sites'))!;
    expect(header(site.init)).toBe(`Bearer ${refreshed ? fresh : old}`);
    if (refreshed) expect(f.calls.findIndex((c) => c.url.includes('refresh_access_token'))).toBeLessThan(f.calls.indexOf(site));
  });

  it('UT-3 アクセストークンが無ければ更新してから要求し、refresh token も無ければ通信せず forbidden', async () => {
    fakeTimers();
    const fresh = inSec(HOUR);
    const a = fakeFetch({ refresh_access_token: () => json({ access_token: fresh }), update_refresh_token: rejected, '/api/sites': () => json([]) });
    const { client } = make(a.fetch);
    client.completeLogin({ refreshToken: 'r' });
    expect((await client.authorizedFetch('/api/sites')).status).toBe(200);
    expect(a.calls[0]!.url).toContain('refresh_access_token');
    expect(header(a.calls.find((c) => c.url.endsWith('/api/sites'))!.init)).toBe(`Bearer ${fresh}`);
    const b = fakeFetch({});
    await expect(make(b.fetch).client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(b.calls).toEqual([]);
  });

  it.each(['a', 'b'] as const)('UT-4 exp を読めないトークンは期限不明として 401 に任せる(%s)', async (kase) => {
    const fresh = 'opaque-new';
    let first = true;
    const f = fakeFetch({
      refresh_access_token: () => json({ access_token: fresh }),
      update_refresh_token: rejected,
      '/api/sites': () => {
        const wasFirst = first;
        first = false;
        return kase === 'b' && wasFirst ? status(401)() : json([]);
      },
    });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    expect((await client.authorizedFetch('/api/sites')).status).toBe(200);
    expect(f.calls[0]!.url).toContain('/api/sites');
    expect(refreshes(f.calls)).toHaveLength(kase === 'a' ? 0 : 1);
  });

  it('UT-5 401 で控えと今のトークンが同じなら更新して 1 回だけ再要求する', async () => {
    const answers = [status(401), () => json([])];
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'new' }), update_refresh_token: rejected, '/api/sites': () => answers.shift()!() });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'old', refreshToken: 'r' });
    const response = await client.authorizedFetch('/api/sites');
    expect(response.ok).toBe(true);
    expect(refreshes(f.calls)).toHaveLength(1);
    const sites = f.calls.filter((c) => c.url.endsWith('/api/sites'));
    expect(sites.map((c) => header(c.init))).toEqual(['Bearer old', 'Bearer new']);
  });

  it('UT-6 401 の時点で別の要求が更新を済ませていれば更新せず今のトークンで再要求する', async () => {
    const a = hold();
    let aFirst = true;
    let bFirst = true;
    const f = fakeFetch({
      refresh_access_token: () => json({ access_token: 'new' }),
      update_refresh_token: rejected,
      '/api/a': () => {
        if (aFirst) {
          aFirst = false;
          return a.promise;
        }
        return json([]);
      },
      '/api/b': () => {
        if (bFirst) {
          bFirst = false;
          return status(401)();
        }
        return json([]);
      },
    });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'old', refreshToken: 'r' });
    const requestA = client.authorizedFetch('/api/a');
    await settle();
    await client.authorizedFetch('/api/b');
    a.release(status(401)());
    expect((await requestA).status).toBe(200);
    expect(refreshes(f.calls)).toHaveLength(1);
    expect(f.calls.filter((c) => c.url.endsWith('/api/a')).map((c) => header(c.init))).toEqual(['Bearer old', 'Bearer new']);
  });

  it('UT-7 再要求でも 401 なら forbidden で、3 回目の要求を出さない', async () => {
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'new' }), update_refresh_token: rejected, '/api/sites': status(401) });
    const { client, saved } = make(f.fetch);
    client.completeLogin({ accessToken: 'old', refreshToken: 'r' });
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(f.calls.filter((c) => c.url.endsWith('/api/sites'))).toHaveLength(2);
    expect(refreshes(f.calls)).toHaveLength(1);
    expect(saved.get('i')).toBe('r');
  });
});

describe('ensureFresh', () => {
  it('UT-8 同時に更新が要っても refresh の要求は 1 本にまとまる', async () => {
    fakeTimers();
    const gate = hold();
    const fresh = inSec(HOUR);
    const f = fakeFetch({ refresh_access_token: () => gate.promise, update_refresh_token: rejected, '/api/': () => json([]) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const all = Promise.all(['a', 'b', 'c', 'd', 'e'].map((n) => client.authorizedFetch(`/api/${n}`)));
    await settle();
    expect(refreshes(f.calls)).toHaveLength(1);
    gate.release(json({ access_token: fresh }));
    await all;
    const api = f.calls.filter((c) => /\/api\/[a-e]$/.test(c.url));
    expect(api).toHaveLength(5);
    for (const c of api) expect(header(c.init)).toBe(`Bearer ${fresh}`);
    const other = fakeFetch({ refresh_access_token: () => json({ access_token: fresh }), update_refresh_token: rejected });
    const second = make(other.fetch);
    second.client.completeLogin({ accessToken: inSec(10), refreshToken: 'r2' });
    await second.client.ensureFresh();
    expect(refreshes(other.calls)).toHaveLength(1);
    expect(refreshes(f.calls)).toHaveLength(1);
  });

  it.each([400, 401, 403])('UT-9 更新の %i は拒否で、refresh token を消して loggedOut(refreshRejected) にする', async (code) => {
    const gate = hold();
    const f = fakeFetch({ refresh_access_token: () => gate.promise, '/api/': () => json([]) });
    const { client, saved, views, lost } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const waits = ['a', 'b', 'c'].map((n) => client.authorizedFetch(`/api/${n}`));
    await settle();
    gate.release(new Response('', { status: code }));
    const results = await Promise.allSettled(waits);
    for (const r of results) expect(r).toMatchObject({ status: 'rejected', reason: { kind: 'aborted' } });
    expect(saved.has('i')).toBe(false);
    expect(views.filter((v) => v.state === 'loggedOut')).toEqual([{ state: 'loggedOut', reason: 'refreshRejected' }]);
    expect(lost).toHaveBeenCalledOnce();
  });

  describe('UT-10 更新の障害(各場合)はログインの状態を保って stalled にし、次の要求で回復できる', () => {
    it.each<[string, Route, string]>([
      ['a. fetch の拒否', netFail, 'network'],
      ['b. 時間切れ', timeout, 'network'],
      ['c. 429', status(429), 'server'],
      ['d. 500', status(500), 'server'],
      ['e. 503', status(503), 'server'],
      ['f. access_token の無い 200', () => json({}), 'invalid'],
    ])('UT-10 更新の障害(%s)はログインの状態を保って stalled にし、次の要求で回復できる', async (_n, failure, kind) => {
      fakeTimers();
      let first = true;
      const f = fakeFetch({
        refresh_access_token: (c) => {
          if (first) {
            first = false;
            return failure(c);
          }
          return json({ access_token: inSec(HOUR) });
        },
        update_refresh_token: rejected,
        '/api/sites': () => json([]),
      });
      const { client, saved, views } = make(f.fetch);
      client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
      await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind });
      expect(saved.get('i')).toBe('r');
      expect(views.at(-1)).toEqual({ state: 'loggedIn', refresh: 'stalled' });
      expect(views.at(-1)).not.toHaveProperty('reason');
      expect((await client.authorizedFetch('/api/sites')).status).toBe(200);
      expect(client.view).toEqual({ state: 'loggedIn', refresh: 'fresh' });
    });
  });

  it.each(['a. auth:logout', 'b. インスタンスの削除'] as const)('UT-11 更新の途中で %s すると更新の結果を捨てる(認証の世代)', async (kase) => {
    const gate = hold();
    const f = fakeFetch({ refresh_access_token: () => gate.promise, update_refresh_token: rejected, '/api/sites': () => json([]) });
    const { client, saved, views } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const waiting = client.authorizedFetch('/api/sites');
    await settle();
    if (kase.startsWith('a')) client.logout();
    else client.dispose();
    const count = views.length;
    gate.release(json({ access_token: 'LATE', refresh_token: 'LATE' }));
    await expect(waiting).rejects.toBeDefined();
    await settle();
    expect(saved.has('i')).toBe(false);
    expect(views.slice(count).some((v) => v.state === 'loggedIn')).toBe(false);
    const calls = f.calls.length;
    await expect(client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'forbidden' });
    expect(f.calls).toHaveLength(calls);
  });

  it('UT-12 ログアウトの後のログインで得たトークンを古い更新の結果が上書きしない', async () => {
    const gate = hold();
    const f = fakeFetch({ refresh_access_token: () => gate.promise, update_refresh_token: rejected, '/api/sites': () => json([]) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const waiting = client.authorizedFetch('/api/sites');
    await settle();
    client.logout();
    client.completeLogin({ accessToken: 'after-login', refreshToken: 'r2' });
    gate.release(json({ access_token: 'stale' }));
    await waiting.catch(() => undefined);
    await settle();
    await client.authorizedFetch('/api/sites');
    expect(header(f.calls.filter((c) => c.url.endsWith('/api/sites')).at(-1)!.init)).toBe('Bearer after-login');
  });

  it('UT-22 更新の API は認証なしで、本文に refresh_token を持つ', async () => {
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'x' }), update_refresh_token: rejected });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'o', refreshToken: 'r' });
    await client.ensureFresh();
    const call = refreshes(f.calls)[0]!;
    expect(call.init.method).toBe('POST');
    expect(new URL(call.url).pathname).toBe('/iv/api/auth/refresh_access_token');
    expect(JSON.parse(call.init.body as string)).toEqual({ refresh_token: 'r' });
    expect(header(call.init)).toBeNull();
  });

  describe('UT-W2 更新の実行中の Promise は 各場合 でも片付き、次の更新が走る', () => {
    it.each<[string, Route]>([
      ['a. 成功', () => json({ access_token: 'x' })],
      ['b. 通信の失敗', netFail],
    ])('UT-W2 更新の実行中の Promise は %s でも片付き、次の更新が走る', async (_n, answer) => {
      fakeTimers();
      const f = fakeFetch({ refresh_access_token: answer, update_refresh_token: rejected });
      const { client } = make(f.fetch);
      client.completeLogin({ accessToken: 'o', refreshToken: 'r' });
      await client.ensureFresh().catch(() => undefined);
      await client.ensureFresh().catch(() => undefined);
      expect(refreshes(f.calls)).toHaveLength(2);
    });
  });
});

describe('応答の分類と一覧', () => {
  const opened = (routes: Readonly<Record<string, Route>>) => {
    fakeTimers();
    const m = harness(tmp(), routes);
    m.b.setTokensForTest(URL_A, { accessToken: 'opaque', refreshToken: 'r' });
    m.b.instancesSelect(ID_A);
    return m;
  };

  describe('UT-13 応答 各場合 を種別へ分類し、status の他を持たず、やり直さない', () => {
    it.each<[string, Route, Record<string, unknown>]>([
      ['403', status(403), { kind: 'forbidden', status: 403 }],
      ['404', status(404), { kind: 'notFound', status: 404 }],
      ['429', status(429), { kind: 'server', status: 429 }],
      ['500', status(500), { kind: 'server', status: 500 }],
      ['503', status(503), { kind: 'server', status: 503 }],
      ['ERR_CERT_AUTHORITY_INVALID', () => { throw new TypeError('fetch failed', { cause: new Error('net::ERR_CERT_AUTHORITY_INVALID https://x/?sig=s') }); }, { kind: 'tls' }],
      ['ERR_CERT_DATE_INVALID', () => { throw new Error('net::ERR_CERT_DATE_INVALID'); }, { kind: 'tls' }],
      ['ERR_CONNECTION_REFUSED', () => { throw new Error('net::ERR_CONNECTION_REFUSED'); }, { kind: 'network' }],
    ])('UT-13 応答 %s を種別へ分類し、status の他を持たず、やり直さない', async (_n, route, error) => {
      const m = opened({ '/api/sites': route });
      // network(届かない)は sites:list ではオフラインの一覧になる(詳細設計 §8.10.4)。分類は connectivity の理由で見る。
      if (error['kind'] === 'network') expect(await m.call(CHANNELS.sitesList)).toEqual({ ok: true, value: { sites: [], offline: 'unreachable' } });
      else expect(await m.call(CHANNELS.sitesList)).toEqual({ ok: false, error });
      expect(m.calls.filter((c) => c.url.endsWith('/api/sites'))).toHaveLength(1);
    });
  });

  describe('UT-14 IVION の応答の形が契約に合わなければ invalid(各場合)', () => {
    it.each<[string, () => Response]>([
      ['a. JSON でない本文', () => new Response('not json', { status: 200 })],
      ['b. 配列でない値', () => json({ sites: [] })],
      ['c. 64 MiB を超える本文', () => {
        const big = new Uint8Array(64 * 1024 * 1024 + 2).fill(0x20);
        big[0] = 0x5b;
        big[big.length - 1] = 0x5d;
        return new Response(big, { status: 200 });
      }],
    ])('UT-14 IVION の応答の形が契約に合わなければ invalid(%s)', async (_n, route) => {
      const m = opened({ '/api/sites': route });
      expect(await m.call(CHANNELS.sitesList)).toMatchObject({ ok: false, error: { kind: 'invalid' } });
    });
  });

  it('UT-15 サイトの一覧は id・name・description だけを返す', async () => {
    const m = opened({ '/api/sites': () => json([{ id: 1, name: 'A', description: 'd', extra: 'x', owner: { a: 1 } }, { id: 2, name: 'B', description: 'e', storage_prefix: 'p' }]) });
    expect(await m.call(CHANNELS.sitesList)).toEqual({ ok: true, value: { sites: [{ id: 1, name: 'A', description: 'd' }, { id: 2, name: 'B', description: 'e' }] } });
    const empty = opened({ '/api/sites': () => json([]) });
    expect(await empty.call(CHANNELS.sitesList)).toEqual({ ok: true, value: { sites: [] } });
  });
});

describe('復元とログアウト', () => {
  describe('UT-18 選択した時点で restoring から更新を始める(各場合)', () => {
    it.each<[string, Route | null, unknown]>([
      ['a. 保存あり・更新が成功', () => json({ access_token: 'opaque' }), { state: 'loggedIn', refresh: 'fresh' }],
      ['b. 保存あり・更新が 401', status(401), { state: 'loggedOut', reason: 'refreshRejected' }],
      ['c. 保存あり・更新が fetch の拒否', netFail, { state: 'loggedIn', refresh: 'stalled' }],
      ['d. 保存なし', null, null],
    ])('UT-18 選択した時点で restoring から更新を始める(%s)', async (_n, answer, last) => {
      const m = harness(tmp(), { refresh_access_token: answer ?? (() => json({})), update_refresh_token: rejected }, answer === null ? {} : { [ID_A]: 'stored' });
      await settle();
      expect(m.calls).toEqual([]);
      const view = m.b.instancesSelect(ID_A);
      await settle();
      if (answer === null) {
        expect(view).toEqual({ state: 'loggedOut' });
        expect(m.calls).toEqual([]);
        expect(m.events).toEqual([]);
        return;
      }
      expect(m.events[0]).toEqual({ instanceId: ID_A, state: 'restoring' });
      expect(m.events.at(-1)).toEqual({ instanceId: ID_A, ...(last as object) });
      expect(m.saved.has(ID_A)).toBe(!_n.startsWith('b'));
    });
  });

  it('UT-19 ログアウトはこのインスタンスのトークンだけを消す', async () => {
    fakeTimers();
    const m = harness(tmp(), { '/api/sites': () => json([]) });
    // Backend の時計は Date.now。
    const wall = (s: number): string => jwt({ exp: Math.floor(Date.now() / 1000) + s });
    const tokenB = wall(2 * HOUR);
    m.b.setTokensForTest(URL_A, { accessToken: wall(HOUR), refreshToken: 'ra', persist: true });
    m.b.setTokensForTest(URL_B, { accessToken: tokenB, refreshToken: 'rb', persist: true });
    m.b.instancesSelect(ID_A);
    const close = vi.spyOn(m.b, 'siteClose');
    expect(vi.getTimerCount()).toBe(2);
    expect(await m.call(CHANNELS.authLogout)).toMatchObject({ ok: true });
    expect(m.saved.has(ID_A)).toBe(false);
    expect(m.events.at(-1)).toEqual({ instanceId: ID_A, state: 'loggedOut' });
    expect(close).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
    expect(m.saved.get(ID_B)).toBe('rb');
    expect(m.b.instancesSelect(ID_B)).toMatchObject({ state: 'loggedIn', refresh: 'fresh' });
    expect(await m.call(CHANNELS.sitesList)).toMatchObject({ ok: true });
    expect(header(m.calls.at(-1)!.init)).toBe(`Bearer ${tokenB}`);
  });
});

describe('update_refresh_token の条件と結果', () => {
  const issued = (remainingHours: number): string => jwt({ exp: NOW / 1000 + remainingHours * HOUR, iat: NOW / 1000 + (remainingHours - 100) * HOUR });
  const setup = (refresh: string, update: Route, refreshAnswer: Route = () => json({ access_token: 'opaque' })) => {
    const f = fakeFetch({ refresh_access_token: refreshAnswer, update_refresh_token: update });
    const m = make(f.fetch);
    m.client.completeLogin({ accessToken: 'opaque', refreshToken: refresh });
    return { ...m, calls: f.calls };
  };

  describe('UT-20 各場合', () => {
    it.each<[string, string, number]>([
      ['a. 残り 51 時間', issued(51), 0],
      ['b. 残り 50 時間', issued(50), 1],
      ['c. 残り 49 時間', issued(49), 1],
      ['d. JWT でない', 'opaque-r', 1],
      ['e. iat が無い', jwt({ exp: NOW / 1000 + 51 * HOUR }), 1],
    ])('UT-20 %s', async (_n, refresh, expected) => {
      fakeTimers();
      const m = setup(refresh, rejected);
      await m.client.ensureFresh();
      await settle();
      expect(updates(m.calls)).toHaveLength(expected);
    });
  });

  it('UT-20 更新が失敗した回は呼ばない', async () => {
    fakeTimers();
    const m = setup('opaque-r', rejected, status(500));
    await m.client.ensureFresh().catch(() => undefined);
    await settle();
    expect(updates(m.calls)).toEqual([]);
  });

  it('UT-21 a. 成功は置き換えて保存する', async () => {
    fakeTimers();
    const m = setup('opaque-r', () => json({ refresh_token: 'next' }));
    await m.client.ensureFresh();
    await settle();
    expect(m.saved.get('i')).toBe('next');
    await m.client.ensureFresh();
    await settle();
    expect(JSON.parse(refreshes(m.calls).at(-1)!.init.body as string)).toEqual({ refresh_token: 'next' });
  });

  it('UT-21 b. 保存が失敗してもメモリは新しい値で、状態は変わらない', async () => {
    fakeTimers();
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'opaque' }), update_refresh_token: () => json({ refresh_token: 'next' }) });
    const views: AuthView[] = [];
    let failing = false;
    const client = new IvionClient({
      instanceId: 'i',
      baseUrl: 'https://x.example/iv',
      fetch: f.fetch,
      tokens: {
        load: () => undefined,
        save: () => {
          if (failing) throw new Error('disk full');
        },
        remove: () => undefined,
      },
      onChanged: (v) => views.push(v),
      onSessionLost: () => undefined,
      now: () => NOW,
    });
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'opaque-r' });
    failing = true;
    await client.ensureFresh();
    await settle();
    const count = views.length;
    expect(client.view).toEqual({ state: 'loggedIn', refresh: 'fresh' });
    await client.ensureFresh();
    expect(views.length).toBeGreaterThan(count);
    expect(JSON.parse(refreshes(f.calls).at(-1)!.init.body as string)).toEqual({ refresh_token: 'next' });
  });

  it.each([400, 401, 403])('UT-21 c〜e. 拒否 %i は同じトークンで二度と試さず、ログインし直すと再び試す', async (code) => {
    fakeTimers();
    const m = setup('opaque-r', status(code));
    await m.client.ensureFresh();
    await settle();
    expect(updates(m.calls)).toHaveLength(1);
    await m.client.ensureFresh();
    await settle();
    await m.client.ensureFresh();
    await settle();
    expect(updates(m.calls)).toHaveLength(1);
    expect(m.client.view.state).toBe('loggedIn');
    expect(JSON.parse(refreshes(m.calls).at(-1)!.init.body as string)).toEqual({ refresh_token: 'opaque-r' });
    m.client.completeLogin({ accessToken: 'opaque', refreshToken: 'another' });
    await m.client.ensureFresh();
    await settle();
    expect(updates(m.calls)).toHaveLength(2);
    expect(JSON.parse(updates(m.calls).at(-1)!.init.body as string)).toEqual({ refresh_token: 'another' });
  });

  describe('UT-23 update_refresh_token の障害(各場合)は 10 分後と次の更新の成功の後に試す', () => {
    it.each<[string, Route]>([
      ['a. fetch の拒否', netFail],
      ['b. 時間切れ', timeout],
      ['c. 429', status(429)],
      ['d. 500', status(500)],
      ['e. refresh_token の無い 200', () => json({})],
    ])('UT-23 update_refresh_token の障害(%s)は 10 分後と次の更新の成功の後に試す', async (_n, answer) => {
      fakeTimers();
      const m = setup('opaque-r', answer);
      await m.client.ensureFresh();
      await settle();
      expect(updates(m.calls)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(UPDATE_RETRY_MS - 1000);
      await settle();
      expect(updates(m.calls)).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1000);
      await settle();
      expect(updates(m.calls)).toHaveLength(2);
      expect(m.saved.get('i')).toBe('opaque-r');
      await m.client.ensureFresh();
      await settle();
      expect(updates(m.calls)).toHaveLength(3);
      expect(JSON.parse(refreshes(m.calls).at(-1)!.init.body as string)).toEqual({ refresh_token: 'opaque-r' });
      await m.client.ensureFresh();
      await settle();
      expect(updates(m.calls).length).toBeGreaterThanOrEqual(4);
      m.client.dispose();
    });
  });

  it('UT-23 10 分の前のアクセストークンの更新の成功でも試す', async () => {
    fakeTimers();
    const m = setup('opaque-r', status(500));
    await m.client.ensureFresh();
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(updates(m.calls)).toHaveLength(1);
    await m.client.ensureFresh();
    await settle();
    expect(updates(m.calls)).toHaveLength(2);
    m.client.dispose();
  });
});

describe('タイマーと再試行', () => {
  it('UT-24 exp の 60 秒前のタイマーで要求が無くても更新する', async () => {
    fakeTimers();
    const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'opaque' }), update_refresh_token: rejected });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(600), refreshToken: 'r' });
    await vi.advanceTimersByTimeAsync(9 * 60_000 - 1000);
    expect(refreshes(f.calls)).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(refreshes(f.calls)).toHaveLength(1);
  });

  it('UT-25 auth:retry で stalled の更新をやり直す', async () => {
    fakeTimers();
    const answers: (() => Response)[] = [netFail, () => json({ access_token: inSec(HOUR) })];
    const f = fakeFetch({ refresh_access_token: () => answers.shift()!(), update_refresh_token: rejected });
    const { client, views } = make(f.fetch);
    client.completeLogin({ accessToken: 'o', refreshToken: 'r' });
    await client.ensureFresh().catch(() => undefined);
    expect(client.view).toMatchObject({ refresh: 'stalled' });
    const from = views.length;
    await client.retryRefresh();
    expect(views.slice(from).map((v) => v.refresh)).toEqual(['refreshing', 'fresh']);
    const count = refreshes(f.calls).length;
    await expect(client.retryRefresh()).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(refreshes(f.calls)).toHaveLength(count);
  });

  it('UT-26 API の時間切れは 30 秒で network', async () => {
    fakeTimers();
    // AbortSignal.timeout は偽のタイマーで進まないので、同じ長さで切れる signal に差し替える。
    const asked: number[] = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      asked.push(ms);
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
      return c.signal;
    });
    let seen: AbortSignal | undefined;
    const fetch: FetchFn = (_u, init) =>
      new Promise((_r, reject) => {
        seen = init.signal ?? undefined;
        seen?.addEventListener('abort', () => reject(seen!.reason));
      });
    const { client } = make(fetch);
    client.completeLogin({ accessToken: inSec(HOUR), refreshToken: 'r' });
    let settled: unknown = null;
    const request = client.authorizedFetch('/api/sites').catch((e: unknown) => (settled = e));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(settled).toBeNull();
    expect(seen?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await request;
    expect(asked).toEqual([30_000]);
    expect(seen?.aborted).toBe(true);
    expect(settled).toMatchObject({ kind: 'network' });
    client.dispose();
  });
});

describe('JWT と取り消し', () => {
  const expired = Buffer.from(JSON.stringify({ exp: NOW / 1000 - 10 })).toString('base64url');
  describe('UT-W1 各場合 のトークンは例外を投げず期限不明になり、要求の前に更新しない', () => {
    it.each<[string, string]>([
      ['区切りが 1 つ', `h.${expired}`],
      ['区切りが 3 つ', `h.${expired}.s.x`],
      ['区切りが無い', 'opaque'],
      ['payload が base64 でない', 'h.!!!.s'],
      ['payload が JSON でない', `h.${Buffer.from('not json').toString('base64url')}.s`],
      ['exp が文字列', `h.${Buffer.from(JSON.stringify({ exp: '1' })).toString('base64url')}.s`],
      ['exp が無い', `h.${Buffer.from('{}').toString('base64url')}.s`],
    ])('UT-W1 %s のトークンは例外を投げず期限不明になり、要求の前に更新しない', async (_n, token) => {
      fakeTimers();
      const f = fakeFetch({ refresh_access_token: () => json({ access_token: 'x' }), update_refresh_token: rejected, '/api/sites': () => json([]) });
      const { client } = make(f.fetch);
      client.completeLogin({ accessToken: token, refreshToken: 'r' });
      expect(() => jwtClaims(token)).not.toThrow();
      expect(jwtClaims(token).exp).toBeNull();
      expect((await client.authorizedFetch('/api/sites')).status).toBe(200);
      expect(refreshes(f.calls)).toEqual([]);
    });
  });

  it('UT-W3 a. 更新を待っている間の abort は aborted で、他の待ちの要求の更新を止めない', async () => {
    fakeTimers();
    const gate = hold();
    const f = fakeFetch({ refresh_access_token: () => gate.promise, update_refresh_token: rejected, '/api/': (c) => honorAbort(c, () => json([])) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const abort = new AbortController();
    const mine = client.authorizedFetch('/api/mine', { signal: abort.signal });
    const other = client.authorizedFetch('/api/other');
    await settle();
    abort.abort();
    gate.release(json({ access_token: inSec(HOUR) }));
    await expect(mine).rejects.toMatchObject({ kind: 'aborted' });
    expect((await other).status).toBe(200);
    expect(refreshes(f.calls)).toHaveLength(1);
  });

  it('UT-W3 a. 更新を待っている間に abort した要求は、その後で更新が失敗しても network に分類しない', async () => {
    fakeTimers();
    const gate = hold();
    const f = fakeFetch({ refresh_access_token: () => gate.promise, '/api/': () => json([]) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: inSec(10), refreshToken: 'r' });
    const abort = new AbortController();
    const mine = client.authorizedFetch('/api/mine', { signal: abort.signal });
    await settle();
    abort.abort();
    gate.release(status(500)());
    await expect(mine).rejects.toMatchObject({ kind: 'aborted' });
  });

  it('UT-W3 b. fetch の途中の abort は aborted', async () => {
    fakeTimers();
    const abort = new AbortController();
    const fetch: FetchFn = (_u, init) =>
      new Promise((_r, reject) => {
        init.signal?.addEventListener('abort', () => reject(new TypeError('fetch failed')));
      });
    const { client } = make(fetch);
    client.completeLogin({ accessToken: inSec(HOUR), refreshToken: 'r' });
    const request = client.authorizedFetch('/api/sites', { signal: abort.signal });
    await settle();
    abort.abort();
    await expect(request).rejects.toMatchObject({ kind: 'aborted' });
    client.dispose();
  });

  it('UT-W3 c. 401 の再要求の前の abort は aborted', async () => {
    fakeTimers();
    const abort = new AbortController();
    const f = fakeFetch({
      refresh_access_token: () => json({ access_token: 'new' }),
      update_refresh_token: rejected,
      '/api/sites': (c) =>
        honorAbort(c, () => {
          abort.abort();
          return status(401)();
        }),
    });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'old', refreshToken: 'r' });
    await expect(client.authorizedFetch('/api/sites', { signal: abort.signal })).rejects.toMatchObject({ kind: 'aborted' });
  });
});

// ---- 接続の状態(詳細設計 §8.10.1・§8.10.2) ----

/** 接続の状態の試験の IvionClient(時計とタイマーは偽物)。fail が真の間、インスタンスへの要求は届かない。 */
function reach(options: { refresh?: Route; stored?: boolean; login?: boolean } = {}) {
  let now = 5_000_000;
  const state = { fail: false, tls: false };
  const views: AuthView[] = [];
  const connectivity: string[] = [];
  const f = fakeFetch({
    refresh_access_token: options.refresh ?? (() => json({ access_token: 'opaque' })),
    update_refresh_token: () => new Response('', { status: 400 }),
    '/api/sites': () => json([]),
    'version.json': () => new Response('', { status: 500 }),
  });
  const fetch: FetchFn = (url, init) => {
    if (state.tls) return Promise.reject(new Error('net::ERR_CERT_DATE_INVALID'));
    if (state.fail) {
      f.calls.push({ url, init });
      return Promise.reject(new TypeError('fetch failed', { cause: new Error('net::ERR_CONNECTION_REFUSED') }));
    }
    return f.fetch(url, init);
  };
  const lost = vi.fn();
  const saved = new Map<string, string>(options.stored === true ? [['i', 'r']] : []);
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: 'https://x.example/iv',
    fetch,
    tokens: { load: (id) => saved.get(id), save: (id, t) => void saved.set(id, t), remove: (id) => void saved.delete(id) },
    onChanged: (v) => views.push(v),
    onSessionLost: lost,
    onConnectivity: () => connectivity.push(client.connectivity),
    now: () => now,
  });
  if (options.login !== false && options.stored !== true) client.completeLogin({ accessToken: 'opaque', refreshToken: 'r', persist: false });
  const refreshes = () => f.calls.filter((c) => c.url.includes('refresh_access_token')).length;
  return { client, state, views, connectivity, refreshes, f, advance: (ms: number) => (now += ms), now: () => now };
}

describe('UT-589 IvionClient は届かない失敗で offline、何らかの応答で online にし、AuthView を変えない', () => {
  it('a〜c. 届かない・500・tls', async () => {
    const m = reach();
    await m.client.authorizedFetch('/api/sites');
    const before = m.client.lastOnlineAt;
    expect(before).toBe(m.now());
    m.advance(1000);
    m.state.fail = true;
    await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    expect(m.client.connectivity).toBe('offline');
    expect(m.connectivity).toEqual(['offline']);
    expect(m.client.lastOnlineAt).toBe(before);
    expect(m.client.view).toMatchObject({ state: 'loggedIn', refresh: 'fresh' });
    // b. 500 でも応答があれば online。
    m.state.fail = false;
    m.advance(1000);
    expect((await m.client.plainFetch('/version.json')).status).toBe(500);
    expect(m.client.connectivity).toBe('online');
    expect(m.client.lastOnlineAt).toBe(m.now());
    expect(m.connectivity).toEqual(['offline', 'online']);
    // c. tls は接続の状態を変えない。
    m.state.tls = true;
    await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'tls' });
    expect(m.client.connectivity).toBe('online');
    expect(m.connectivity).toEqual(['offline', 'online']);
    expect(m.client.view).toMatchObject({ state: 'loggedIn', refresh: 'fresh' });
  });
  it('d. restoring で起動し、更新が届かなければ loggedIn の stalled で offline', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const m = reach({ stored: true });
    m.state.fail = true;
    m.client.restoreIfNeeded();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.client.view).toEqual({ state: 'loggedIn', refresh: 'stalled' });
    expect(m.client.connectivity).toBe('offline');
    expect(m.views.map((v) => v.state)).toEqual(['restoring', 'loggedIn']);
  });
});

describe('UT-590 offline の間は 30 秒ごとに更新を試し、拒否されたら loggedOut へ戻して試しを止める', () => {
  const goOffline = async (m: ReturnType<typeof reach>): Promise<void> => {
    m.state.fail = true;
    await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    m.state.fail = false;
  };
  it('a. 2 回目の試しが成功すると online に戻り、以後試さない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let n = 0;
    const m = reach({ refresh: () => (++n === 1 ? Promise.reject(new TypeError('fetch failed')) : json({ access_token: 'opaque' })) });
    await goOffline(m);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(n).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(n).toBe(1);
    expect(m.client.connectivity).toBe('offline');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(n).toBe(2);
    expect(m.client.connectivity).toBe('online');
    await vi.advanceTimersByTimeAsync(120_000);
    expect(n).toBe(2);
  });
  it('b. 2 回目の試しが拒否されると loggedOut で、以後 90 秒進めても試さない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let n = 0;
    const m = reach({ refresh: () => (++n === 1 ? Promise.reject(new TypeError('fetch failed')) : new Response('', { status: 401 })) });
    await goOffline(m);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(n).toBe(2);
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'refreshRejected' });
    await vi.advanceTimersByTimeAsync(90_000);
    expect(n).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('c. ログインの無いインスタンスは試さない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const m = reach({ login: false });
    m.state.fail = true;
    await expect(m.client.plainFetch('/version.json')).rejects.toMatchObject({ kind: 'network' });
    expect(m.client.connectivity).toBe('offline');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m.refreshes()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('UT-W217 戻りの試しのタイマーの重複と停止の分岐', () => {
  it('a. 届かない失敗を 3 回重ねても 30 秒で 1 回だけ試す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const m = reach({ refresh: () => Promise.reject(new TypeError('fetch failed')) });
    m.state.fail = true;
    for (let i = 0; i < 3; i++) await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    m.state.fail = false;
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(m.refreshes()).toBe(1);
  });
  it('b. 試しの最中の retryOnline は更新を重ねて送らない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let answer!: (r: Response) => void;
    const m = reach({ refresh: () => new Promise<Response>((r) => (answer = r)) });
    m.state.fail = true;
    await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    m.state.fail = false;
    await vi.advanceTimersByTimeAsync(30_000);
    const retried = m.client.retryOnline();
    await vi.advanceTimersByTimeAsync(0);
    expect(m.refreshes()).toBe(1);
    answer(json({ access_token: 'opaque' }));
    await retried;
    expect(m.client.connectivity).toBe('online');
  });
  it('c. offline の間にログアウトするとタイマーが止まり、以後試さない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const m = reach();
    m.state.fail = true;
    await expect(m.client.authorizedFetch('/api/sites')).rejects.toMatchObject({ kind: 'network' });
    m.state.fail = false;
    m.client.logout();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(m.refreshes()).toBe(0);
  });
});

// ---- POI(詳細設計 §9.1・§9.3.1)----

function poiClient(fetch: FetchFn) {
  const saved = new Map<string, string>([['i', 'r']]);
  const views: AuthView[] = [];
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: 'https://ivion.example',
    fetch,
    tokens: { load: (id) => saved.get(id), save: (id, t) => void saved.set(id, t), remove: (id) => void saved.delete(id) },
    onChanged: (v) => views.push(v),
    onSessionLost: () => undefined,
    now: () => NOW,
  });
  client.completeLogin({ accessToken: 'old', refreshToken: 'r' });
  return { client, saved, views };
}

describe('UT-616 同じオリジンの絶対 URL への認証付きの要求は 401 で更新して 1 回やり直す', () => {
  it('a. 1 回目 401・更新の後 200 は新しいトークンで 1 回だけやり直す', async () => {
    const answers = [() => new Response('', { status: 401 }), () => new Response('ok', { status: 200 })];
    const f = fakeFetch({ '/img/a.png': () => answers.shift()!(), refresh_access_token: () => json({ access_token: 'new' }), update_refresh_token: rejected });
    const { client } = poiClient(f.fetch);
    const response = await client.authorizedFetchUrl('https://ivion.example/img/a.png');
    expect(response.status).toBe(200);
    const icons = f.calls.filter((c) => c.url === 'https://ivion.example/img/a.png');
    expect(icons.map((c) => header(c.init))).toEqual(['Bearer old', 'Bearer new']);
    expect(refreshes(f.calls)).toHaveLength(1);
  });

  it('b. 別のオリジンは要求を出さずに失敗する', async () => {
    const f = fakeFetch({});
    const { client } = poiClient(f.fetch);
    for (const url of ['https://other.example/a.png', 'http://ivion.example/a.png', 'not a url']) await expect(client.authorizedFetchUrl(url)).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(f.calls).toHaveLength(0);
  });

  it('c. 更新が拒否されると authorizedFetch の 401 と同じ扱い(refresh token を消して loggedOut)', async () => {
    const outcome = async (call: (c: IvionClient) => Promise<Response>) => {
      const f = fakeFetch({ '/img/a.png': () => new Response('', { status: 401 }), '/api/sites': () => new Response('', { status: 401 }), refresh_access_token: () => new Response('', { status: 401 }) });
      const { client, saved, views } = poiClient(f.fetch);
      const error = await call(client).catch((e: unknown) => e);
      return { kind: (error as IvionError).kind, stored: saved.has('i'), state: client.view, last: views.at(-1) };
    };
    const byUrl = await outcome((c) => c.authorizedFetchUrl('https://ivion.example/img/a.png'));
    const byPath = await outcome((c) => c.authorizedFetch('/api/sites'));
    expect(byUrl).toEqual(byPath);
    expect(byUrl.stored).toBe(false);
    expect(byUrl.state).toEqual({ state: 'loggedOut', reason: 'refreshRejected' });
  });
});

describe('UT-W303 バイト列を上限まで読む関数の分割と取り消し', () => {
  const MIB = 1024 * 1024;
  const stream = (chunks: Uint8Array[]) => {
    const seen = { pulled: 0, cancelled: false };
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          const next = chunks.shift();
          if (next === undefined) c.close();
          else {
            seen.pulled++;
            c.enqueue(next);
          }
        },
        cancel() {
          seen.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { response: new Response(body), seen };
  };

  it('a. 3 つの塊の合計がちょうど 1 MiB は連結したバイト列', async () => {
    const parts = [new Uint8Array(MIB / 2).fill(1), new Uint8Array(MIB / 4).fill(2), new Uint8Array(MIB / 4).fill(3)];
    const { response } = stream([...parts]);
    const out = await readBytesLimited(response, MIB, 'icon');
    expect(out.length).toBe(MIB);
    expect([out[0], out[MIB / 2], out[MIB - 1]]).toEqual([1, 2, 3]);
  });

  it('b. 2 つ目で 1 MiB を超えると 3 つ目を読まずに取り消して invalid(icon)', async () => {
    const { response, seen } = stream([new Uint8Array(MIB / 2), new Uint8Array(MIB / 2 + 1), new Uint8Array(1)]);
    await expect(readBytesLimited(response, MIB, 'icon')).rejects.toMatchObject({ kind: 'invalid', reason: 'icon' });
    expect(seen.pulled).toBe(2);
    expect(seen.cancelled).toBe(true);
  });
});

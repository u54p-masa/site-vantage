// auth-flow.ts(詳細設計 §5.1、機能設計 §4.2)。
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthFlow, DEFAULT_EXPIRATION_MS, VALIDATE_INTERVAL_MS } from '../../src/main/auth-flow.ts';
import { IvionClient, type FetchFn } from '../../src/main/ivion-client.ts';
import { TokenStore, type SafeStorageLike } from '../../src/main/token-store.ts';
import { CHANNELS, type AuthView } from '../../src/shared/bridge-api.ts';
import { ID_A, ID_B, URL_A, harness } from './auth-harness.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch, json, type Route } from './ivion-fake.ts';

const tmp = useTmp();
const START_MS = 1_000_000;
/** 開始から seconds 秒後の expiration(UNIX 秒の絶対時刻)。 */
const expiresIn = (seconds: number): number => START_MS / 1000 + seconds;
const REQUEST = { authorization_token: 'a/b', exchange_token: 'ex', expiration: expiresIn(60) };

let now = 0;
function make(routes: Readonly<Record<string, Route>>, registered = true) {
  const f = fakeFetch(routes);
  const views: AuthView[] = [];
  const saved = new Map<string, string>();
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: 'https://x.example/iv',
    fetch: f.fetch as FetchFn,
    tokens: { load: () => undefined, save: (id, t) => void saved.set(id, t), remove: () => undefined },
    onChanged: (v) => views.push(v),
    onSessionLost: () => undefined,
    now: () => now,
  });
  const opened: string[] = [];
  const flow = new AuthFlow({ client, openExternal: (u) => void opened.push(u), isRegistered: () => registered, now: () => now });
  return { flow, client, views, opened, saved, calls: f.calls };
}
const tick = async (): Promise<void> => {
  now += VALIDATE_INTERVAL_MS;
  await vi.advanceTimersByTimeAsync(VALIDATE_INTERVAL_MS);
};

beforeEach(() => {
  now = START_MS;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const validate = (body: () => Response): Readonly<Record<string, Route>> => ({ 'mandate/request': () => json(REQUEST), 'mandate/validate': body });

describe('開始', () => {
  it('本文なしで mandate を取り、承認画面を開いて承認待ちになる', async () => {
    const m = make(validate(() => json({})));
    await m.flow.start();
    const req = m.calls[0]!;
    expect(req.init.method).toBe('POST');
    expect(req.init.body).toBeUndefined();
    expect(m.opened).toEqual(['https://x.example/iv/?mandate=a%2Fb&supplicant=SiteVantage']);
    expect(m.client.view).toEqual({ state: 'awaitingApproval', remainingSeconds: 60 });
    m.flow.dispose();
  });
  it('待ちの間の開始は新しい mandate を取らない', async () => {
    const m = make(validate(() => json({})));
    await m.flow.start();
    await m.flow.start();
    expect(m.calls.filter((c) => c.url.includes('mandate/request'))).toHaveLength(1);
    m.flow.dispose();
  });
  it('失敗は failed で未ログインへ戻し、種別を投げる', async () => {
    const a = make({ 'mandate/request': () => new Response('', { status: 500 }) });
    await expect(a.flow.start()).rejects.toMatchObject({ kind: 'server' });
    expect(a.client.view).toEqual({ state: 'loggedOut', reason: 'failed' });
    expect(a.opened).toEqual([]);
    const b = make({ 'mandate/request': () => json({ authorization_token: 'a' }) });
    await expect(b.flow.start()).rejects.toMatchObject({ kind: 'invalid' });
  });
  it('登録が消えていれば開かない', async () => {
    const m = make(validate(() => json({})), false);
    await m.flow.start();
    expect(m.opened).toEqual([]);
    m.flow.dispose();
  });
});

describe('確認の応答', () => {
  it('3 秒待ってから確認し、URL はエンコードする', async () => {
    const m = make(validate(() => json({})));
    await m.flow.start();
    expect(m.calls).toHaveLength(1);
    await tick();
    expect(m.calls[1]!.url).toBe('https://x.example/iv/api/auth/mandate/validate?authorization_token=a%2Fb');
    expect(m.client.view).toEqual({ state: 'awaitingApproval', remainingSeconds: 57 });
    m.flow.dispose();
  });

  it('authorized で交換し、ログイン済みになって保存する', async () => {
    const m = make({ ...validate(() => json({ authorized: true })), 'mandate/exchange': () => json({ access_token: 'A', refresh_token: 'R', principal: { username: 'u' } }) });
    await m.flow.start();
    await tick();
    expect(JSON.parse(m.calls.find((c) => c.url.includes('exchange'))!.init.body as string)).toEqual({ exchange_token: 'ex' });
    expect(m.views.some((v) => v.state === 'exchanging')).toBe(true);
    expect(m.client.view).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'u' });
    expect(m.saved.get('i')).toBe('R');
    expect(m.flow.waiting).toBe(false);
    expect(JSON.stringify(m.views)).not.toMatch(/a\/b|"ex"|"A"|"R"/);
  });

  it.each([
    ['denied の値', () => json({ denied: true }), 'denied'],
    ['rejected の値', () => json({ rejected: true }), 'denied'],
    ['expired', () => json({ expired: true }), 'expired'],
    ['4xx', () => new Response('', { status: 403 }), 'expired'],
    ['exchanged', () => json({ exchanged: true }), 'failed'],
  ] as const)('%s は未ログインへ', async (_n, body, reason) => {
    const m = make(validate(body));
    await m.flow.start();
    await tick();
    expect(m.client.view).toEqual({ state: 'loggedOut', reason });
    expect(m.flow.waiting).toBe(false);
  });

  it('交換の失敗は failed', async () => {
    for (const exchange of [() => new Response('', { status: 400 }), () => json({ access_token: 'A' })]) {
      const m = make({ ...validate(() => json({ authorized: true })), 'mandate/exchange': exchange });
      await m.flow.start();
      await tick();
      expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'failed' });
    }
  });

  it('通信の失敗・5xx は確認を続け、その旨を出し、戻れば消える', async () => {
    const answers: (() => Response)[] = [() => new Response('', { status: 503 }), () => { throw new Error('net::ERR_FAILED'); }, () => json({})];
    const m = make(validate(() => answers.shift()!()));
    await m.flow.start();
    await tick();
    expect(m.client.view).toMatchObject({ state: 'awaitingApproval', confirmFailing: true });
    await tick();
    expect(m.client.view).toMatchObject({ confirmFailing: true });
    await tick();
    expect(m.client.view).not.toHaveProperty('confirmFailing');
    m.flow.dispose();
  });

  it('3 つとも偽のまま期限を過ぎると expired', async () => {
    const m = make({ 'mandate/request': () => json({ ...REQUEST, expiration: expiresIn(5) }), 'mandate/validate': () => json({}) });
    await m.flow.start();
    await tick();
    expect(m.client.view.state).toBe('awaitingApproval');
    await tick();
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
  });

  it('expiration が読めなければ 10 分', async () => {
    const m = make({ 'mandate/request': () => json({ ...REQUEST, expiration: 'x' }), 'mandate/validate': () => json({}) });
    await m.flow.start();
    expect(m.client.view).toMatchObject({ remainingSeconds: DEFAULT_EXPIRATION_MS / 1000 });
    m.flow.dispose();
  });
});

describe('操作', () => {
  it('開き直しは同じ URL。待っていなければ invalidArgument', async () => {
    const m = make(validate(() => json({})));
    expect(() => m.flow.reopen()).toThrow('invalidArgument');
    expect(() => m.flow.cancel()).toThrow('invalidArgument');
    await m.flow.start();
    m.flow.reopen();
    expect(m.opened).toHaveLength(2);
    expect(m.opened[0]).toBe(m.opened[1]);
    m.flow.dispose();
  });

  it('取り消しは cancelled で、後に届いた応答を捨てる', async () => {
    let release!: (r: Response) => void;
    const m = make(validate(() => new Promise<Response>((r) => (release = r)) as never));
    await m.flow.start();
    await tick();
    m.flow.cancel();
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'cancelled' });
    release(json({ authorized: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'cancelled' });
    expect(m.calls.some((c) => c.url.includes('exchange'))).toBe(false);
    await tick();
    expect(m.calls.filter((c) => c.url.includes('validate'))).toHaveLength(1);
  });

  it('dispose は知らせずにやめる', async () => {
    const m = make(validate(() => json({})));
    await m.flow.start();
    const count = m.views.length;
    m.flow.dispose();
    await tick();
    expect(m.views).toHaveLength(count);
  });
});

// 以下は単体試験仕様 main-ivion.yml のケース(詳細設計 §5.1)。
const FALSE3 = { authorized: false, exchanged: false, expired: false };
const TOKENS = { access_token: 'A', refresh_token: 'R', principal: { username: 'u' } };
const status = (s: number) => (): Response => new Response('', { status: s });
const netFail = (): never => {
  throw new TypeError('fetch failed', { cause: new Error('net::ERR_FAILED') });
};
const count = (calls: readonly { url: string }[], part: string): number => calls.filter((c) => c.url.includes(part)).length;
const advance = async (ms: number): Promise<void> => {
  now += ms;
  await vi.advanceTimersByTimeAsync(ms);
};

function ivion(routes: Readonly<Record<string, Route>>, tokens?: TokenStore) {
  const f = fakeFetch(routes);
  const views: AuthView[] = [];
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: URL_A,
    fetch: f.fetch,
    tokens: tokens ?? { load: () => undefined, save: () => undefined, remove: () => undefined },
    onChanged: (v) => views.push(v),
    onSessionLost: () => undefined,
    now: () => now,
  });
  const opened: string[] = [];
  const flow = new AuthFlow({ client, openExternal: (u) => void opened.push(u), isRegistered: () => true, now: () => now });
  return { flow, client, views, opened, calls: f.calls };
}

describe('主経路と待ち', () => {
  it('UT-30 承認の主経路: mandate の取得 → ブラウザ → 待ち → exchange → loggedIn', async () => {
    const answers = [FALSE3, { ...FALSE3, authorized: true }];
    const m = ivion({ 'mandate/request': () => json({ authorization_token: 'a/b c', exchange_token: 'ex', expiration: expiresIn(600) }), 'mandate/validate': () => json(answers.shift() ?? FALSE3), 'mandate/exchange': () => json(TOKENS), '/api/sites': () => json([]) });
    await m.flow.start();
    await tick();
    await tick();
    expect(m.views[0]).toMatchObject({ state: 'awaitingApproval', remainingSeconds: expect.any(Number) });
    expect(m.views.map((v) => v.state)).toEqual(['awaitingApproval', 'awaitingApproval', 'exchanging', 'loggedIn']);
    expect(m.views.at(-1)).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'u' });
    expect(m.opened).toEqual([`${URL_A}/?mandate=${encodeURIComponent('a/b c')}&supplicant=SiteVantage`]);
    await m.client.authorizedFetch('/api/sites');
    expect(new Headers(m.calls.at(-1)!.init.headers).get('X-Authorization')).toBe('Bearer A');
    const validated = count(m.calls, 'mandate/validate');
    await tick();
    await tick();
    expect(count(m.calls, 'mandate/validate')).toBe(validated);
  });

  it('UT-31 validate は 3 秒待ってから呼び、通信の失敗と 5xx では confirmFailing で続ける', async () => {
    const answers = [netFail, status(500), () => json(FALSE3)];
    const m = ivion({ 'mandate/request': () => json(REQUEST), 'mandate/validate': () => answers.shift()!() });
    await m.flow.start();
    await advance(2999);
    expect(count(m.calls, 'mandate/validate')).toBe(0);
    await advance(1);
    expect(count(m.calls, 'mandate/validate')).toBe(1);
    expect(m.client.view).toMatchObject({ state: 'awaitingApproval', confirmFailing: true });
    await advance(3000);
    expect(count(m.calls, 'mandate/validate')).toBe(2);
    expect(m.client.view).toMatchObject({ state: 'awaitingApproval', confirmFailing: true });
    await advance(3000);
    expect(count(m.calls, 'mandate/validate')).toBe(3);
    expect(m.client.view.state).toBe('awaitingApproval');
    expect(m.client.view.confirmFailing ?? false).toBe(false);
    m.flow.dispose();
  });

  it('UT-32 auth:cancel は loggedOut(cancelled) にして、途中の応答を捨てる', async () => {
    let release!: (r: Response) => void;
    let requests = 0;
    const m = ivion({
      'mandate/request': () => {
        requests++;
        return json({ ...REQUEST, authorization_token: `tok${requests}` });
      },
      'mandate/validate': () => new Promise<Response>((r) => (release = r)),
      'mandate/exchange': () => json(TOKENS),
    });
    await m.flow.start();
    await tick();
    m.flow.cancel();
    expect(m.views.at(-1)).toEqual({ state: 'loggedOut', reason: 'cancelled' });
    release(json({ ...FALSE3, authorized: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(count(m.calls, 'mandate/exchange')).toBe(0);
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'cancelled' });
    await m.flow.start();
    expect(requests).toBe(2);
    expect(m.opened.at(-1)).toContain('tok2');
    m.flow.dispose();
  });

  describe('UT-33 各場合 は loggedOut(expired)', () => {
    it.each<[string, Route]>([
      ['a. expired が真', () => json({ ...FALSE3, expired: true })],
      ['b. 400', status(400)],
      ['c. 403', status(403)],
      ['d. 404', status(404)],
    ])('UT-33 %s は loggedOut(expired)', async (_n, route) => {
      const m = ivion({ 'mandate/request': () => json(REQUEST), 'mandate/validate': route });
      await m.flow.start();
      await tick();
      expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
    });
  });

  it('UT-33 e. expiration が開始の 60 秒後で偽のままなら期限の超過で expired', async () => {
    const m = ivion({ 'mandate/request': () => json({ ...REQUEST, expiration: expiresIn(60) }), 'mandate/validate': () => json(FALSE3) });
    await m.flow.start();
    for (let i = 0; i < 19; i++) await tick();
    await advance(2000);
    expect(m.client.view.state).toBe('awaitingApproval');
    await advance(1000);
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
  });

  it('UT-33 f. expiration が数値に読めず偽のままなら 10 分の前後で判定する', async () => {
    const m = ivion({ 'mandate/request': () => json({ ...REQUEST, expiration: 'soon' }), 'mandate/validate': () => json(FALSE3) });
    await m.flow.start();
    for (let i = 0; i < 199; i++) await tick();
    expect(m.client.view.state).toBe('awaitingApproval');
    await tick();
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
  });

  describe('UT-43 expiration は UNIX 秒の絶対時刻', () => {
    it('a. 開始の 300 秒後なら残りは 300 秒で、その時刻を過ぎると expired', async () => {
      const m = ivion({ 'mandate/request': () => json({ ...REQUEST, expiration: expiresIn(300) }), 'mandate/validate': () => json(FALSE3) });
      await m.flow.start();
      expect(m.client.view).toEqual({ state: 'awaitingApproval', remainingSeconds: 300 });
      for (let i = 0; i < 99; i++) await tick();
      expect(m.client.view).toEqual({ state: 'awaitingApproval', remainingSeconds: 3 });
      await tick();
      expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
    });
    it.each<[string, unknown]>([
      ['b. 過去の時刻', expiresIn(-1)],
      ['c. 開始と同じ時刻', expiresIn(0)],
      ['d. 相対の秒数に見える小さな値', 300],
      ['e. 0', 0],
      ['f. 負', -1],
      ['g. 文字列', '1893456000'],
      ['h. null', null],
    ])('%s は既定の 10 分', async (_n, expiration) => {
      const m = ivion({ 'mandate/request': () => json({ ...REQUEST, expiration }), 'mandate/validate': () => json(FALSE3) });
      await m.flow.start();
      expect(m.client.view).toEqual({ state: 'awaitingApproval', remainingSeconds: DEFAULT_EXPIRATION_MS / 1000 });
      m.flow.dispose();
    });
  });

  describe('UT-34 拒否は拒否を表す値があるときだけ(各場合)', () => {
    it.each<[string, Record<string, boolean>, boolean]>([
      ['a. denied が真', { denied: true }, true],
      ['b. rejected が真', { rejected: true }, true],
      ['c. denied が偽', { denied: false }, false],
      ['d. rejected が偽', { rejected: false }, false],
    ])('UT-34 拒否は拒否を表す値があるときだけ(%s)', async (_n, extra, denied) => {
      const m = ivion({ 'mandate/request': () => json(REQUEST), 'mandate/validate': () => json({ ...FALSE3, ...extra }), 'mandate/exchange': () => json(TOKENS) });
      await m.flow.start();
      await tick();
      expect(count(m.calls, 'mandate/exchange')).toBe(0);
      if (denied) expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'denied' });
      else expect(m.client.view.state).toBe('awaitingApproval');
      m.flow.dispose();
    });
  });

  describe('UT-35 各場合 は loggedOut(failed) でトークンを残さない', () => {
    it.each<[string, Route | null]>([
      ['a. exchange が 500', status(500)],
      ['b. exchange が fetch の拒否', netFail],
      ['c. access_token の無い 200', () => json({ refresh_token: 'R' })],
      ['d. validate の exchanged が真', null],
    ])('UT-35 %s は loggedOut(failed) でトークンを残さない', async (_n, exchange) => {
      const save = vi.fn();
      const f = fakeFetch({ 'mandate/request': () => json(REQUEST), 'mandate/validate': () => json({ ...FALSE3, ...(exchange === null ? { exchanged: true } : { authorized: true }) }), 'mandate/exchange': exchange ?? (() => json(TOKENS)) });
      const client = new IvionClient({ instanceId: 'i', baseUrl: URL_A, fetch: f.fetch, tokens: { load: () => undefined, save, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined, now: () => now });
      const complete = vi.spyOn(client, 'completeLogin');
      const flow = new AuthFlow({ client, openExternal: () => undefined, isRegistered: () => true, now: () => now });
      await flow.start();
      await tick();
      expect(client.view).toEqual({ state: 'loggedOut', reason: 'failed' });
      expect(complete).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      if (exchange === null) expect(count(f.calls, 'mandate/exchange')).toBe(0);
    });
  });

  it('UT-36 待ちの間の auth:start は拒み、auth:reopen は同じ URL を開く', async () => {
    const m = harness(tmp(), { 'mandate/request': () => json(REQUEST), 'mandate/validate': () => json(FALSE3) });
    m.b.instancesSelect(ID_A);
    expect(await m.call(CHANNELS.authReopen)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await m.call(CHANNELS.authCancel)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(m.opened).toEqual([]);
    expect(await m.call(CHANNELS.authStart)).toMatchObject({ ok: true });
    expect(await m.call(CHANNELS.authStart)).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(count(m.calls, 'mandate/request')).toBe(1);
    expect(await m.call(CHANNELS.authReopen)).toMatchObject({ ok: true });
    expect(m.opened).toHaveLength(2);
    expect(m.opened[1]).toBe(m.opened[0]);
    await m.call(CHANNELS.authCancel);
  });

  it('UT-37 a. 登録済みの URL は値をエンコードして開き、host と supplicant が変わらない', async () => {
    const token = 'x&evil=1#frag';
    const m = ivion({ 'mandate/request': () => json({ ...REQUEST, authorization_token: token }), 'mandate/validate': () => json(FALSE3) });
    await m.flow.start();
    const url = new URL(m.opened[0]!);
    expect(url.host).toBe('ivion.example');
    expect(url.hash).toBe('');
    expect(url.searchParams.get('mandate')).toBe(token);
    expect(url.searchParams.get('supplicant')).toBe('SiteVantage');
    expect(url.searchParams.has('evil')).toBe(false);
    m.flow.dispose();
  });

  it('UT-37 b. 登録一覧に無い URL は openExternal を呼ばない', async () => {
    const open = vi.fn();
    const f = fakeFetch({ 'mandate/request': () => json(REQUEST), 'mandate/validate': () => json(FALSE3) });
    const client = new IvionClient({ instanceId: 'i', baseUrl: URL_A, fetch: f.fetch, tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined, now: () => now });
    const flow = new AuthFlow({ client, openExternal: open, isRegistered: () => false, now: () => now });
    await flow.start();
    expect(open).not.toHaveBeenCalled();
    flow.dispose();
  });

  describe('UT-38 authorization_token と exchange_token は AuthFlow の外へ出ない(各場合)', () => {
    it.each<[string, Readonly<Record<string, Route>>]>([
      ['主経路', { 'mandate/validate': () => json({ ...FALSE3, authorized: true }), 'mandate/exchange': () => json(TOKENS) }],
      ['exchange の 500', { 'mandate/validate': () => json({ ...FALSE3, authorized: true }), 'mandate/exchange': status(500) }],
      ['exchange の形の違い', { 'mandate/validate': () => json({ ...FALSE3, authorized: true }), 'mandate/exchange': () => json({}) }],
      ['validate の失敗', { 'mandate/validate': netFail }],
      ['validate の 403', { 'mandate/validate': status(403) }],
      ['拒否', { 'mandate/validate': () => json({ denied: true }) }],
    ])('UT-38 authorization_token と exchange_token は AuthFlow の外へ出ない(%s)', async (_n, routes) => {
      const dir = tmp();
      const storage: SafeStorageLike = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const m = ivion({ 'mandate/request': () => json({ authorization_token: 'MARK-AUTH', exchange_token: 'MARK-EXCH', expiration: expiresIn(600) }), ...routes }, new TokenStore(dir, storage));
      await m.flow.start();
      await tick();
      m.flow.dispose();
      const files = readdirSync(dir).map((n) => readFileSync(join(dir, n), 'utf8'));
      const logged = [console.error as unknown as { mock: { calls: unknown[] } }, log, warn].map((s) => s.mock.calls);
      const outside = JSON.stringify([m.views, logged, files]);
      expect(outside).not.toContain('MARK-AUTH');
      expect(outside).not.toContain('MARK-EXCH');
      expect(m.opened[0]).toContain('MARK-AUTH');
      expect(m.opened.join()).not.toContain('MARK-EXCH');
    });
  });

  it('UT-39 待ちの間にインスタンスを消すと待ちを止める', async () => {
    const m = harness(tmp(), { 'mandate/request': () => json(REQUEST), 'mandate/validate': () => json({ ...FALSE3, authorized: true }), 'mandate/exchange': () => json(TOKENS) });
    m.b.instancesSelect(ID_A);
    await m.call(CHANNELS.authStart);
    m.b.instancesRemove(ID_A);
    await advance(10_000);
    expect(count(m.calls, 'mandate/validate')).toBe(0);
    expect(count(m.calls, 'mandate/exchange')).toBe(0);
  });

  it('UT-40 src/main で shell.openExternal を呼ぶのは 1 か所だけ', () => {
    const dir = join(process.cwd(), 'src/main');
    const hits = readdirSync(dir)
      .filter((n) => n.endsWith('.ts'))
      .flatMap((n) => readFileSync(join(dir, n), 'utf8').split('\n').filter((line) => line.includes('shell.openExternal')).map((line) => ({ n, line })));
    expect(hits).toHaveLength(1);
    expect(hits[0]!.n).toBe('main.ts');
    expect(hits[0]!.line).toMatch(/^\s*openExternal:/);
  });

  it('UT-41 待ちはインスタンスごとに持ち、選択を変えても続く', async () => {
    const answers = [FALSE3, { ...FALSE3, authorized: true }];
    const m = harness(tmp(), { 'mandate/request': () => json({ ...REQUEST, expiration: expiresIn(600) }), 'mandate/validate': () => json(answers.shift() ?? FALSE3), 'mandate/exchange': () => json(TOKENS) });
    m.b.instancesSelect(ID_A);
    await m.call(CHANNELS.authStart);
    m.b.instancesSelect(ID_B);
    await advance(3000);
    expect(count(m.calls, 'mandate/validate')).toBe(1);
    await advance(3000);
    expect(count(m.calls, 'mandate/validate')).toBe(2);
    expect(m.calls.every((c) => c.url.startsWith(URL_A))).toBe(true);
    expect(m.events.at(-1)).toEqual({ instanceId: ID_A, state: 'loggedIn', refresh: 'fresh', username: 'u' });
    expect((await m.b.instancesList()).selectedId).toBe(ID_B);
  });

  it('UT-42 拒否を区別できない応答は期限まで待ちを続ける', async () => {
    const m = ivion({ 'mandate/request': () => json({ ...REQUEST, expiration: expiresIn(30) }), 'mandate/validate': () => json(FALSE3) });
    await m.flow.start();
    for (let i = 0; i < 9; i++) {
      await tick();
      expect(m.client.view.state).toBe('awaitingApproval');
    }
    await tick();
    expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'expired' });
    expect(m.views.some((v) => v.reason === 'denied')).toBe(false);
  });

  it('UT-W5 validate の 200 の形が崩れても例外にせず待ちを続ける', async () => {
    const answers = [() => new Response('not json', { status: 200 }), () => json({ ...FALSE3, authorized: true })];
    const m = ivion({ 'mandate/request': () => json(REQUEST), 'mandate/validate': () => answers.shift()!(), 'mandate/exchange': () => json(TOKENS) });
    await m.flow.start();
    await tick();
    expect(m.client.view.state).toBe('awaitingApproval');
    expect(count(m.calls, 'mandate/exchange')).toBe(0);
    await tick();
    expect(count(m.calls, 'mandate/exchange')).toBe(1);
    expect(m.client.view.state).toBe('loggedIn');
  });

  describe('UT-W6 mandate の取得の失敗(各場合)は待ちへ入らない', () => {
    it.each<[string, Route]>([
      ['a. fetch の拒否', netFail],
      ['b. 500', status(500)],
      ['c. authorization_token の無い 200', () => json({ exchange_token: 'ex' })],
    ])('UT-W6 mandate の取得の失敗(%s)は待ちへ入らない', async (_n, route) => {
      const m = ivion({ 'mandate/request': route });
      await expect(m.flow.start()).rejects.toBeDefined();
      expect(m.opened).toEqual([]);
      expect(m.client.view).toEqual({ state: 'loggedOut', reason: 'failed' });
      expect(m.flow.waiting).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});

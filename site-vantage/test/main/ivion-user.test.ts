// 利用者の情報(詳細設計 §59.2・§59.3)。ivion-client.ts の parseUserProfile と /api/user の読み込み、bridge-api.ts の検証。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IvionClient, parseUserProfile, type FetchFn } from '../../src/main/ivion-client.ts';
import { type AuthView, isAuthChanged } from '../../src/shared/bridge-api.ts';
import { fakeFetch, json, type Route } from './ivion-fake.ts';

function make(fetch: FetchFn, options: { stored?: string; loadUser?: boolean } = {}) {
  const views: AuthView[] = [];
  const saved = new Map<string, string>(options.stored === undefined ? [] : [['i', options.stored]]);
  const client = new IvionClient({
    instanceId: 'i',
    baseUrl: 'https://x.example/iv',
    fetch,
    tokens: { load: (id) => saved.get(id), save: (id, t) => void saved.set(id, t), remove: (id) => void saved.delete(id) },
    onChanged: (v) => views.push(v),
    onSessionLost: () => undefined,
    ...(options.loadUser === undefined ? {} : { loadUser: options.loadUser }),
  });
  return { client, views };
}
const flush = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
const KKE_USER = { id: 3, username: 'umeda', password_expired: false, locked: false, provider: 'local', first_name: '正', last_name: '梅田', email: null, last_active: 1, oid: null, site_permissions: {}, groups: [1], primary_groups: [1], site_default_group_read: null, site_default_group_write: null };
const PROFILE = { username: 'umeda', firstName: '正', lastName: '梅田', email: null };

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

describe('UT-6600 parseUserProfile', () => {
  it('a 本物の形を読み、空白を除く b 空・文字列でない値は null c オブジェクトでなければ null', () => {
    expect(parseUserProfile({ ...KKE_USER, first_name: ' 正 ', email: 'u@example.jp' })).toEqual({ username: 'umeda', firstName: '正', lastName: '梅田', email: 'u@example.jp' });
    expect(parseUserProfile({ username: 'u', first_name: null, last_name: '   ', email: 3 })).toEqual({ username: 'u', firstName: null, lastName: null, email: null });
    for (const v of [null, 'x', [], 1]) expect(parseUserProfile(v)).toBeNull();
  });
});

describe('UT-6601 completeLogin の後の /api/user', () => {
  it('1 回読んで user を載せ username を上書きし、以後の更新の知らせでも保つ', async () => {
    const f = fakeFetch({ '/api/user': () => json(KKE_USER), refresh_access_token: () => json({ access_token: 'opaque2' }) });
    const { client, views } = make(f.fetch, { loadUser: true });
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r', username: 'anonymousUser' });
    expect(views[0]).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'anonymousUser' });
    await flush();
    expect(views.at(-1)).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'umeda', user: PROFILE });
    const users = f.calls.filter((c) => c.url === 'https://x.example/iv/api/user');
    expect(users).toHaveLength(1);
    expect(new Headers(users[0]!.init.headers).get('X-Authorization')).toBe('Bearer opaque');
    const before = views.length;
    await client.ensureFresh();
    await flush();
    const after = views.slice(before);
    expect(after.map((v) => v.refresh)).toEqual(['refreshing', 'fresh']);
    for (const v of after) expect(v).toMatchObject({ username: 'umeda', user: PROFILE });
    expect(f.calls.filter((c) => c.url.endsWith('/api/user'))).toHaveLength(1);
  });
});

describe('UT-6602 復元・失敗・ログアウト・loadUser なし', () => {
  it('a 復元の更新の後にも読む', async () => {
    const f = fakeFetch({ '/api/user': () => json(KKE_USER), refresh_access_token: () => json({ access_token: 'opaque', principal: 'anonymousUser' }) });
    const { client, views } = make(f.fetch, { stored: 'saved', loadUser: true });
    client.restoreIfNeeded();
    await flush();
    expect(f.calls.map((c) => c.url.replace('https://x.example/iv', ''))).toContain('/api/user');
    expect(views.at(-1)).toMatchObject({ state: 'loggedIn', username: 'umeda', user: PROFILE });
  });

  it('b 失敗ならログインの状態を変えず principal の名前のまま、次の fresh で読み直す', async () => {
    let fail = true;
    const user: Route = () => (fail ? new Response('', { status: 500 }) : json(KKE_USER));
    const f = fakeFetch({ '/api/user': user, refresh_access_token: () => json({ access_token: 'opaque2' }) });
    const { client, views } = make(f.fetch, { loadUser: true });
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r', username: 'anonymousUser' });
    await flush();
    expect(client.view).toEqual({ state: 'loggedIn', refresh: 'fresh', username: 'anonymousUser' });
    expect(views.every((v) => v.user === undefined)).toBe(true);
    fail = false;
    await client.ensureFresh();
    await flush();
    expect(f.calls.filter((c) => c.url.endsWith('/api/user'))).toHaveLength(2);
    expect(client.view).toMatchObject({ state: 'loggedIn', refresh: 'fresh', username: 'umeda', user: PROFILE });
  });

  it('c ログアウトで消え、次のログインで読み直す', async () => {
    const f = fakeFetch({ '/api/user': () => json(KKE_USER) });
    const { client, views } = make(f.fetch, { loadUser: true });
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    await flush();
    client.logout();
    expect(views.at(-1)).toEqual({ state: 'loggedOut' });
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    expect(views.at(-1)).toEqual({ state: 'loggedIn', refresh: 'fresh' });
    await flush();
    expect(f.calls.filter((c) => c.url.endsWith('/api/user'))).toHaveLength(2);
    expect(views.at(-1)).toMatchObject({ user: PROFILE });
  });

  it('d loadUser を渡さなければ読まない', async () => {
    const f = fakeFetch({ '/api/user': () => json(KKE_USER) });
    const { client } = make(f.fetch);
    client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
    await flush();
    expect(f.calls).toEqual([]);
  });
});

describe('UT-6603 isAuthChanged の user', () => {
  it('user が無いか 4 項目が文字列か null の形だけを受ける', () => {
    const base = { instanceId: 'i', state: 'loggedIn' };
    expect(isAuthChanged(base)).toBe(true);
    expect(isAuthChanged({ ...base, user: { username: 'u', firstName: null, lastName: null, email: null } })).toBe(true);
    expect(isAuthChanged({ ...base, user: { username: 1, firstName: null, lastName: null, email: null } })).toBe(false);
    expect(isAuthChanged({ ...base, user: null })).toBe(false);
  });
});

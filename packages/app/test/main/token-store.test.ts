// token-store.ts(詳細設計 §2.2、機能設計 §3.3)。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IvionClient } from '../../src/main/ivion-client.ts';
import { SETTINGS_FILE } from '../../src/main/settings-store.ts';
import { TOKENS_FILE, TokenStore, canEncrypt, type SafeStorageLike } from '../../src/main/token-store.ts';
import { MARK, loggedIn, makeBackend, secretRoutes, settle } from './backend-harness.ts';
import { bootMain, fakeSafeStorage } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch, json } from './ivion-fake.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const b64 = (s: string): string => Buffer.from(s).toString('base64');

/** TokenStore の保存が効かない環境でも、IvionClient のメモリの値で要求できるかを見る。 */
async function usesMemory(tokens: TokenStore) {
  const f = fakeFetch({ '/api/sites': () => json([]), refresh_access_token: () => json({ access_token: 'renewed' }) });
  const client = new IvionClient({ instanceId: 'i1', baseUrl: 'https://x.example', fetch: f.fetch, tokens, onChanged: () => undefined, onSessionLost: () => undefined });
  client.completeLogin({ accessToken: 'access', refreshToken: 'memory-refresh' });
  await client.authorizedFetch('/api/sites');
  expect(new Headers(f.calls[0]!.init.headers).get('X-Authorization')).toBe('Bearer access');
  await client.ensureFresh();
  expect(f.calls.find((c) => c.url.includes('refresh_access_token'))!.init.body).toContain('memory-refresh');
  client.dispose();
}

describe('canEncrypt', () => {
  it('basic_text を暗号化とみなさない', () => {
    expect(canEncrypt(fakeSafeStorage())).toBe(true);
    expect(canEncrypt(fakeSafeStorage({ isEncryptionAvailable: () => false }))).toBe(false);
    expect(canEncrypt(fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' }))).toBe(false);
    expect(canEncrypt(fakeSafeStorage({ getSelectedStorageBackend: () => 'gnome_libsecret' }))).toBe(true);
  });
});

describe('TokenStore', () => {
  it('UT-140 refresh token は encryptString の結果を base64 で tokens.json に置く', () => {
    const d = tmp();
    const storage = fakeSafeStorage();
    new TokenStore(d, storage).save('i1', MARK.refresh);
    const text = readFileSync(join(d, TOKENS_FILE), 'utf8');
    expect(JSON.parse(text)).toEqual({ version: 1, refreshTokens: { i1: storage.encryptString(MARK.refresh).toString('base64') } });
    expect(text).not.toContain(MARK.refresh);
    expect(new TokenStore(d, storage).load('i1')).toBe(MARK.refresh);
  });

  it('UT-141 tokens.json に refresh token 以外を書かず、settings.json にトークンの痕跡を置かない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const d = tmp();
    const m = makeBackend(d, { ...secretRoutes() });
    const v = m.b.instancesAdd('https://x.example', 'X');
    m.b.instancesSelect(v.id);
    await m.b.authStart();
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await m.b.instancesList()).instances[0]!.auth).toBe('loggedIn');
    await m.b.sitesList();
    const { handle } = await m.b.siteOpen(7);
    await settle(m.b.datasetOpen(handle, 1));
    expect(m.f.calls.some((c) => c.url.includes('signed/url'))).toBe(true);
    // キャッシュの置き場(詳細設計 §8.2.1)はフォルダで、トークンを含まない(UT-484 が中を見る)。
    const files = readdirSync(d).filter((f) => f !== 'cache');
    expect(files.sort()).toEqual([SETTINGS_FILE, TOKENS_FILE].sort());
    const all = files.map((f) => readFileSync(join(d, f), 'utf8')).join('\n');
    for (const mark of [MARK.access, MARK.mandateAuth, MARK.mandateExchange, MARK.signed]) expect(all).not.toContain(mark);
    expect(all).not.toContain(MARK.refresh);
    const stored = (JSON.parse(readFileSync(join(d, TOKENS_FILE), 'utf8')) as { refreshTokens: Record<string, string> }).refreshTokens;
    expect(Object.keys(stored)).toEqual([v.id]);
    const settings = readFileSync(join(d, SETTINGS_FILE), 'utf8');
    expect(settings).not.toContain(stored[v.id]!);
    expect(settings).not.toMatch(/token/i);
    m.b.siteClose();
    m.b.authLogout();
  });

  it('UT-142 復号できない項目だけを捨てて未ログインにする', () => {
    const d = tmp();
    const storage = fakeSafeStorage();
    writeFileSync(join(d, TOKENS_FILE), JSON.stringify({ version: 1, refreshTokens: { A: storage.encryptString('good').toString('base64'), B: b64('not-our-ciphertext'), C: '!!!not base64!!!' } }));
    const t = new TokenStore(d, storage);
    expect(t.load('A')).toBe('good');
    for (const id of ['B', 'C']) {
      expect(t.load(id), id).toBeUndefined();
      expect(t.has(id), id).toBe(false);
      const client = new IvionClient({ instanceId: id, baseUrl: 'https://x.example', fetch: async () => new Response(), tokens: t, onChanged: () => undefined, onSessionLost: () => undefined });
      client.restoreIfNeeded();
      expect(client.view).toEqual({ state: 'loggedOut' });
    }
    expect(new TokenStore(d, storage).has('A')).toBe(true);
    expect(new TokenStore(d, storage).has('B')).toBe(false);
  });

  it.each([
    ['isEncryptionAvailable が偽', { isEncryptionAvailable: () => false }],
    ['basic_text', { getSelectedStorageBackend: () => 'basic_text' as const }],
  ] as [string, Partial<SafeStorageLike>][])('UT-143 暗号化できない環境(%s)では作らず書かず、既存のファイルを読まず消す', async (_name, over) => {
    const d = tmp();
    writeFileSync(join(d, TOKENS_FILE), JSON.stringify({ version: 1, refreshTokens: { i1: b64('old') } }));
    const decryptString = vi.fn((_b: Buffer) => 'old');
    const t = new TokenStore(d, fakeSafeStorage({ decryptString, ...over }));
    expect(t.encryptionAvailable).toBe(false);
    expect(existsSync(join(d, TOKENS_FILE))).toBe(false);
    expect(t.load('i1')).toBeUndefined();
    t.save('i1', 'x');
    expect(existsSync(join(d, TOKENS_FILE))).toBe(false);
    expect(decryptString).not.toHaveBeenCalled();
    await usesMemory(t);
    expect(existsSync(join(d, TOKENS_FILE))).toBe(false);
  });

  it('forceNoEncryption でも暗号化できないものとして扱う', () => {
    expect(new TokenStore(tmp(), fakeSafeStorage(), { forceNoEncryption: true }).encryptionAvailable).toBe(false);
  });

  it.each([
    ['backend の口が無い', {}],
    ['gnome_libsecret', { getSelectedStorageBackend: () => 'gnome_libsecret' as const }],
    ['kwallet5', { getSelectedStorageBackend: () => 'kwallet5' as const }],
  ] as [string, Partial<SafeStorageLike>][])('UT-144 暗号化できる環境の判定(%s)', (_name, over) => {
    const d = tmp();
    const t = new TokenStore(d, fakeSafeStorage(over));
    expect(t.encryptionAvailable).toBe(true);
    t.save('i1', 'x');
    expect(existsSync(join(d, TOKENS_FILE))).toBe(true);
  });

  it.each([
    ['a. 有効で 1', { buildFlag: true, hooks: '1', value: '1' }, false],
    ['b. 無効で 1', { buildFlag: true, hooks: undefined, value: '1' }, true],
    ['c. 有効で 0', { buildFlag: true, hooks: '1', value: '0' }, true],
  ] as const)('UT-145 SITE_VANTAGE_TEST_NO_ENCRYPTION は差し込み口が有効なときだけ効く(%s)', async (_name, c, expected) => {
    if (c.hooks !== undefined) vi.stubEnv('SITE_VANTAGE_TEST_HOOKS', c.hooks);
    else vi.stubEnv('SITE_VANTAGE_TEST_HOOKS', undefined as unknown as string);
    vi.stubEnv('SITE_VANTAGE_TEST_NO_ENCRYPTION', c.value);
    const fake = await bootMain({ buildFlag: c.buildFlag, userData: tmp(), fetch: fakeFetch({}).fetch });
    const info = (await fake.invoke('settings:get')) as { value: { encryptionAvailable: boolean } };
    expect(info.value.encryptionAvailable).toBe(expected);
    delete (globalThis as Record<string, unknown>)['__siteVantageTest'];
  });

  it('UT-146 ログアウトと削除で保存のその項目だけを消す', () => {
    const d = tmp();
    const t = new TokenStore(d, fakeSafeStorage());
    t.save('A', 'a');
    t.save('B', 'b');
    t.remove('A');
    expect(Object.keys((JSON.parse(readFileSync(join(d, TOKENS_FILE), 'utf8')) as { refreshTokens: object }).refreshTokens)).toEqual(['B']);
    expect(new TokenStore(d, fakeSafeStorage()).load('B')).toBe('b');
    // ログアウトの経路でも同じ項目だけが消える。
    const m = makeBackend(tmp());
    const v = loggedIn(m);
    m.tokens.save(v.id, 'mine');
    m.tokens.save('other', 'theirs');
    m.b.authLogout();
    expect(m.tokens.has(v.id)).toBe(false);
    expect(m.tokens.load('other')).toBe('theirs');
  });

  it.each([
    ['a. 壊れた JSON', '{bad'],
    ['b. refreshTokens が配列', JSON.stringify({ version: 1, refreshTokens: ['x'] })],
    ['c. 値が数値の項目', JSON.stringify({ version: 1, refreshTokens: { i1: 1 } })],
  ])('UT-W42 tokens.json の version と形の分岐(%s)', (_name, text) => {
    const d = tmp();
    writeFileSync(join(d, TOKENS_FILE), text);
    const t = new TokenStore(d, fakeSafeStorage());
    expect(t.load('i1')).toBeUndefined();
    expect(t.has('i1')).toBe(false);
  });

  it('UT-W43 暗号化の失敗は平文へ退避しない', async () => {
    const d = tmp();
    const t = new TokenStore(d, fakeSafeStorage({ encryptString: () => { throw new Error('encrypt failed'); } }));
    expect(() => t.save('i1', MARK.refresh)).not.toThrow();
    expect(existsSync(join(d, TOKENS_FILE))).toBe(false);
    expect(t.has('i1')).toBe(false);
    await usesMemory(t);
    expect(existsSync(join(d, TOKENS_FILE))).toBe(false);
  });

  it('書き込みの失敗で操作を止めない', () => {
    const d = join(tmp(), 'none');
    expect(() => new TokenStore(d, fakeSafeStorage()).save('i1', 'x')).not.toThrow();
  });
});

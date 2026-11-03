// test-hooks.ts(詳細設計 §3.4)。配線は main.ts を実物のまま偽の electron の上で読み込んで確かめる。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_HOOKS_ENV, TEST_HOOKS_GLOBAL, createTestHooks, installTestHooks, readTestOptions, testHooksEnabled, type TestHooks } from '../../src/main/test-hooks.ts';
import { TOKENS_FILE } from '../../src/main/token-store.ts';
import { MARK } from './backend-harness.ts';
import { bootMain } from './fake-electron.ts';
import { useTmp } from './helpers.ts';
import { fakeFetch, json } from './ivion-fake.ts';

const tmp = useTmp();
const USER_DATA = 'SITE_VANTAGE_TEST_USER_DATA';
const NO_ENCRYPTION = 'SITE_VANTAGE_TEST_NO_ENCRYPTION';
const LOOPBACK = 'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP';
const hooksGlobal = () => (globalThis as unknown as Record<string, TestHooks | undefined>)[TEST_HOOKS_GLOBAL];
const unset = (name: string) => vi.stubEnv(name, undefined as unknown as string);

beforeEach(() => {
  for (const n of [TEST_HOOKS_ENV, USER_DATA, NO_ENCRYPTION, LOOPBACK]) unset(n);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  delete (globalThis as Record<string, unknown>)[TEST_HOOKS_GLOBAL];
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const mandate = { 'mandate/request': () => json({ authorization_token: 'a', exchange_token: 'e', expiration: Math.floor(Date.now() / 1000) + 600 }), 'mandate/validate': () => json({}) };
const settingsInfo = async (fake: Awaited<ReturnType<typeof bootMain>>) => ((await fake.invoke('settings:get')) as { value: { encryptionAvailable: boolean } }).value;

describe('testHooksEnabled', () => {
  it('UT-190 差し込み口は 3 条件がすべて成り立つときだけ有効', () => {
    for (const build of [true, false]) {
      for (const packaged of [true, false]) {
        for (const env of [{ [TEST_HOOKS_ENV]: '1' }, {}]) {
          const expected = build && !packaged && TEST_HOOKS_ENV in env;
          expect(testHooksEnabled(build, packaged, env), JSON.stringify([build, packaged, env])).toBe(expected);
        }
      }
    }
    for (const v of ['0', 'true', '', '1 ', ' 1']) expect(testHooksEnabled(true, false, { [TEST_HOOKS_ENV]: v }), v).toBe(false);
  });
});

describe('readTestOptions', () => {
  it('環境変数を読む', () => {
    expect(readTestOptions({})).toEqual({ userData: null, noEncryption: false, allowLoopbackHttp: false });
    expect(readTestOptions({ [USER_DATA]: '', [NO_ENCRYPTION]: '0', [LOOPBACK]: '0' })).toEqual({ userData: null, noEncryption: false, allowLoopbackHttp: false });
    expect(readTestOptions({ [USER_DATA]: '/d', [NO_ENCRYPTION]: '1', [LOOPBACK]: '1' })).toEqual({ userData: '/d', noEncryption: true, allowLoopbackHttp: true });
  });
});

describe('createTestHooks', () => {
  it('口を渡し、値を読み返さない', () => {
    const backend = { setTokensForTest: vi.fn() };
    const hooks = createTestHooks({ backend, guard: { blockedCount: 3 }, opened: ['u'] });
    expect(hooks.setTokens('https://x', { accessToken: 'a' })).toBeUndefined();
    expect(backend.setTokensForTest).toHaveBeenCalledWith('https://x', { accessToken: 'a' });
    expect(hooks.blocked()).toBe(3);
    expect(hooks.takeOpenedUrls()).toEqual(['u']);
    expect(hooks.takeOpenedUrls()).toEqual([]);
    const target = {};
    installTestHooks(target, hooks);
    expect((target as Record<string, unknown>)[TEST_HOOKS_GLOBAL]).toBe(hooks);
  });
});

describe('main.ts の差し込み口の配線', () => {
  it('UT-191 無効のときは口を何も置かず、既定のブラウザを開く', async () => {
    const f = fakeFetch(mandate);
    const fake = await bootMain({ buildFlag: false, userData: tmp(), fetch: f.fetch });
    expect(hooksGlobal()).toBeUndefined();
    const added = (await fake.invoke('instances:add', 'https://x.example')) as { value: { id: string } };
    await fake.invoke('instances:select', added.value.id);
    expect(await fake.invoke('auth:start')).toEqual({ ok: true, value: undefined });
    expect(fake.shell.openExternal).toHaveBeenCalledOnce();
    await fake.invoke('auth:cancel');
  });

  it.each([
    ['ビルドが偽', false, true],
    ['環境変数が無い', true, false],
  ])('UT-192 環境変数の口は差し込み口が無効なら効かない(%s)', async (_name, buildFlag, hooksEnv) => {
    if (hooksEnv) vi.stubEnv(TEST_HOOKS_ENV, '1');
    vi.stubEnv(USER_DATA, join(tmp(), 'custom'));
    vi.stubEnv(NO_ENCRYPTION, '1');
    vi.stubEnv(LOOPBACK, '1');
    const userData = tmp();
    const fake = await bootMain({ buildFlag, userData, fetch: fakeFetch({}).fetch });
    expect(fake.app.setPath).not.toHaveBeenCalled();
    expect(fake.app.getPath('userData')).toBe(userData);
    expect((await settingsInfo(fake)).encryptionAvailable).toBe(true);
    expect(await fake.invoke('instances:add', 'http://127.0.0.1:1234')).toEqual({ ok: false, error: { kind: 'notHttps' } });
    expect(hooksGlobal()).toBeUndefined();
  });

  it('UT-193 環境変数の口は差し込み口が有効で値がちょうど 1 のときに効く', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const custom = tmp();
    vi.stubEnv(USER_DATA, custom);
    vi.stubEnv(NO_ENCRYPTION, '1');
    vi.stubEnv(LOOPBACK, '1');
    const on = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect(on.app.setPath).toHaveBeenCalledWith('userData', custom);
    expect(on.app.getPath('userData')).toBe(custom);
    expect((await settingsInfo(on)).encryptionAvailable).toBe(false);
    expect(await on.invoke('instances:add', 'http://127.0.0.1:1234')).toMatchObject({ ok: true, value: { url: 'http://127.0.0.1:1234' } });
    expect(existsSync(join(custom, 'settings.json'))).toBe(true);

    vi.stubEnv(USER_DATA, tmp());
    vi.stubEnv(NO_ENCRYPTION, '0');
    vi.stubEnv(LOOPBACK, '0');
    const off = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    expect((await settingsInfo(off)).encryptionAvailable).toBe(true);
    expect(await off.invoke('instances:add', 'http://127.0.0.1:1234')).toEqual({ ok: false, error: { kind: 'notHttps' } });
  });

  it('UT-194 setTokens はインスタンスを足してメモリへ入れ、値を読み返す口を持たない', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const userData = tmp();
    const fake = await bootMain({ buildFlag: true, userData, fetch: fakeFetch({}).fetch });
    const hooks = hooksGlobal()!;
    const list = async () => ((await fake.invoke('instances:list')) as { value: { instances: { url: string; auth: string }[] } }).value.instances;
    const tokens = { accessToken: MARK.access, refreshToken: MARK.refresh };

    expect(hooks.setTokens('https://a.example', tokens)).toBeUndefined();
    expect(await list()).toMatchObject([{ url: 'https://a.example', auth: 'loggedIn' }]);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(false);

    expect(hooks.setTokens('https://a.example', tokens)).toBeUndefined();
    expect(await list()).toHaveLength(1);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(false);

    expect(hooks.setTokens('https://a.example', { ...tokens, persist: true })).toBeUndefined();
    expect(await list()).toHaveLength(1);
    expect(existsSync(join(userData, TOKENS_FILE))).toBe(true);
    expect(readFileSync(join(userData, TOKENS_FILE), 'utf8')).not.toContain(MARK.refresh);

    const returned = JSON.stringify([hooks.takeOpenedUrls(), hooks.blocked(), Object.keys(hooks)]);
    expect(returned).not.toContain(MARK.access);
    expect(returned).not.toContain(MARK.refresh);
    expect(Object.keys(hooks).sort()).toEqual(['blocked', 'setTokens', 'takeOpenedUrls']);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/MARK_/);
  });

  it('UT-195 takeOpenedUrls は既定のブラウザの代わりに控え、取り出すと空になる', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch(mandate).fetch });
    const added = (await fake.invoke('instances:add', 'https://x.example')) as { value: { id: string } };
    await fake.invoke('instances:select', added.value.id);
    await fake.invoke('auth:start');
    await fake.invoke('auth:reopen');
    expect(fake.shell.openExternal).not.toHaveBeenCalled();
    const hooks = hooksGlobal()!;
    expect(hooks.takeOpenedUrls()).toHaveLength(2);
    expect(hooks.takeOpenedUrls()).toEqual([]);
    await fake.invoke('auth:cancel');
  });

  it('UT-196 blocked は NetworkGuard の遮断の数を返す', async () => {
    vi.stubEnv(TEST_HOOKS_ENV, '1');
    const fake = await bootMain({ buildFlag: true, userData: tmp(), fetch: fakeFetch({}).fetch });
    const guardListener = fake.defaultListeners[0]!;
    const callback = vi.fn();
    guardListener({ url: 'https://outside.example/a' }, callback);
    guardListener({ url: 'https://outside.example/b' }, callback);
    guardListener({ url: 'app://site-vantage/x' }, callback);
    expect(callback.mock.calls.map((c) => c[0])).toEqual([{ cancel: true }, { cancel: true }, { cancel: false }]);
    expect(hooksGlobal()!.blocked()).toBe(2);
  });
});

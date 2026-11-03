// 試験の差し込み口(詳細設計 §3.4)。--test-hooks でビルドし、パッケージでなく、環境変数がちょうど 1 のときだけ置く。値を読み返す口を置かない。
import type { LoginTokens } from './ivion-client.ts';
import type { NetworkGuard } from './network-guard.ts';

export const TEST_HOOKS_ENV = 'SITE_VANTAGE_TEST_HOOKS';
export const TEST_HOOKS_GLOBAL = '__siteVantageTest';
export const TEST_USER_DATA_ENV = 'SITE_VANTAGE_TEST_USER_DATA';
export const TEST_NO_ENCRYPTION_ENV = 'SITE_VANTAGE_TEST_NO_ENCRYPTION';
export const TEST_ALLOW_LOOPBACK_HTTP_ENV = 'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP';

/** 3 つの条件がすべて成り立つときだけ真。 */
export function testHooksEnabled(buildFlag: boolean, isPackaged: boolean, env: NodeJS.ProcessEnv): boolean {
  return buildFlag && !isPackaged && env[TEST_HOOKS_ENV] === '1';
}

export interface TestOptions {
  readonly userData: string | null;
  readonly noEncryption: boolean;
  readonly allowLoopbackHttp: boolean;
}

export function readTestOptions(env: NodeJS.ProcessEnv): TestOptions {
  const userData = env[TEST_USER_DATA_ENV];
  return { userData: userData === undefined || userData === '' ? null : userData, noEncryption: env[TEST_NO_ENCRYPTION_ENV] === '1', allowLoopbackHttp: env[TEST_ALLOW_LOOPBACK_HTTP_ENV] === '1' };
}

export interface TestHooks {
  setTokens(url: string, tokens: Pick<LoginTokens, 'accessToken' | 'refreshToken' | 'persist'>): void;
  /** 開いた代わりに控えた URL を取り出す。 */
  takeOpenedUrls(): string[];
  blocked(): number;
}

export interface TestHookDeps {
  readonly backend: { setTokensForTest(url: string, tokens: LoginTokens): void };
  readonly guard: Pick<NetworkGuard, 'blockedCount'>;
  readonly opened: string[];
}

export function createTestHooks(deps: TestHookDeps): TestHooks {
  return {
    setTokens: (url, tokens) => deps.backend.setTokensForTest(url, tokens),
    takeOpenedUrls: () => deps.opened.splice(0),
    blocked: () => deps.guard.blockedCount,
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

// 試験用の口(詳細設計 §5.18)。app.isPackaged が偽で、かつ BUNDLE_EDITOR_TEST_HOOKS=1 のときだけ globalThis に置く。
import type { NetworkGuard } from './network-guard.ts';
import type { ReaderHost, ReaderInfo } from './reader-host.ts';

export const TEST_HOOKS_ENV = 'BUNDLE_EDITOR_TEST_HOOKS';
export const DEVTOOLS_ENV = 'BUNDLE_EDITOR_DEVTOOLS';
export const TEST_HOOKS_GLOBAL = '__bundleEditorTest';

/** 開発の条件(パッケージでなく、環境変数がちょうど 1)。 */
export function isEnabledByEnv(isPackaged: boolean, env: NodeJS.ProcessEnv, name: string): boolean {
  return !isPackaged && env[name] === '1';
}

export interface TestHooks {
  blocked(): { readonly count: number; readonly recent: readonly string[] };
  readers(): ReaderInfo[];
  currentReader(): number | null;
  killReader(): boolean;
}

export function createTestHooks(guard: NetworkGuard, host: ReaderHost): TestHooks {
  return {
    blocked: () => ({ count: guard.blockedCount, recent: guard.recentBlocked }),
    readers: () => host.info(),
    currentReader: () => host.current,
    killReader: () => host.killCurrent(),
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

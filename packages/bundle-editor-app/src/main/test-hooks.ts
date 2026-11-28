// 試験用の口(詳細設計 §5.18・§5.27)。app.isPackaged が偽で、かつ BUNDLE_EDITOR_TEST_HOOKS=1 のときだけ globalThis に置く。
import type { ExportHost } from './export-host.ts';
import type { NetworkGuard } from './network-guard.ts';
import type { ReaderHost, ReaderInfo } from './reader-host.ts';

export const TEST_HOOKS_ENV = 'BUNDLE_EDITOR_TEST_HOOKS';
export const DEVTOOLS_ENV = 'BUNDLE_EDITOR_DEVTOOLS';
export const TEST_HOOKS_GLOBAL = '__bundleEditorTest';
/** 一時作業領域を作る親フォルダ(試験用の口が有効のときだけ読む。詳細設計 §5.18)。 */
export const TEST_WORK_ROOT_ENV = 'BUNDLE_EDITOR_TEST_WORK_ROOT';

/** 開発の条件(パッケージでなく、環境変数がちょうど 1)。 */
export function isEnabledByEnv(isPackaged: boolean, env: NodeJS.ProcessEnv, name: string): boolean {
  return !isPackaged && env[name] === '1';
}

/** 一時作業領域の親フォルダ。試験用の口が有効で環境変数が空でなければその値、それ以外は既定(OS の一時フォルダ)。 */
export function workRootOf(testHooksEnabled: boolean, env: NodeJS.ProcessEnv, fallback: string): string {
  const value = testHooksEnabled ? env[TEST_WORK_ROOT_ENV] : undefined;
  return value === undefined || value === '' ? fallback : value;
}

export interface TestHooks {
  blocked(): { readonly count: number; readonly recent: readonly string[] };
  readers(): ReaderInfo[];
  currentReader(): number | null;
  killReader(): boolean;
  /** 書き出しの CLI の pid(書き出し中でなければ null)。 */
  exportPid(): number | null;
  /** 書き出しの CLI を kill する(書き出し中でなければ何もせず false)。 */
  killExport(): boolean;
  /** 今の読み取りプロセスのマスクのヘルパーの pid(読み取りプロセスに問い合わせる)。 */
  maskServicePid(): Promise<number | null>;
  /** 今の読み取りプロセスにマスクのヘルパーの kill を頼む。 */
  killMaskService(): boolean;
  /** 最後の result の行の最大 RSS(AC-31。読んでいなければ null)。 */
  lastExportMaxRss(): number | null;
}

/** 書き出しの口のうち試験用の口が使うもの(ExportHost が満たす)。 */
export type ExportHooksTarget = Pick<ExportHost, 'pid' | 'kill' | 'lastMaxRssBytes'>;

export function createTestHooks(guard: NetworkGuard, host: ReaderHost, exporter: ExportHooksTarget | null = null): TestHooks {
  return {
    blocked: () => ({ count: guard.blockedCount, recent: guard.recentBlocked }),
    readers: () => host.info(),
    currentReader: () => host.current,
    killReader: () => host.killCurrent(),
    exportPid: () => exporter?.pid ?? null,
    killExport: () => exporter?.kill() ?? false,
    maskServicePid: () => host.maskServicePid(),
    killMaskService: () => host.killMaskService(),
    lastExportMaxRss: () => exporter?.lastMaxRssBytes ?? null,
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

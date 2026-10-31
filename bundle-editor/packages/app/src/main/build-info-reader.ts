// 配布物から起こしたときだけ resources の出自の記録を読む(詳細設計 §3.19・§2.14)。
// ソースから起こしたとき(app.isPackaged が偽)は配布物の記録が無いので読まない。無い・読めない・形が違うときは null(表示は版だけになり、起動は止めない)。
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppInfo } from '../shared/bridge-api.ts';
import { BUILD_INFO_FILE, parseBuildInfo, type BuildInfo } from '../shared/build-info.ts';

export interface BuildInfoReaderDeps {
  /** app.isPackaged。 */
  readonly isPackaged: boolean;
  /** process.resourcesPath。 */
  readonly resourcesPath: string;
  /** ファイルを UTF-8 で読む(既定は readFileSync)。 */
  readonly readFile?: (path: string) => string;
}

const defaultReadFile = (p: string): string => readFileSync(p, 'utf8');

/** 出自の記録を読む。パッケージでなければ読まずに null。 */
export function readBuildInfo(deps: BuildInfoReaderDeps): BuildInfo | null {
  if (!deps.isPackaged) return null;
  try {
    return parseBuildInfo(JSON.parse((deps.readFile ?? defaultReadFile)(join(deps.resourcesPath, BUILD_INFO_FILE))));
  } catch {
    return null;
  }
}

/** appInfo の口が返す値(版は app.getVersion()、記録からは commit と builtAt だけ)。 */
export function createAppInfo(version: string, info: BuildInfo | null): AppInfo {
  return { version, build: info === null ? null : { commit: info.commit, builtAt: info.builtAt } };
}

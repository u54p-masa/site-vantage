// 組み立てのコマンドの引数と環境変数の読み方(詳細設計 §3.17)。入口 package-win.ts から切り出して試す。
import { PackageError } from './fetch.ts';

/** exe の大きさの上限(MiB)の環境変数。機能試験が上限を下げて「超えたら止まる」を確かめるための口。 */
export const MAX_MB_ENV = 'BUNDLE_EDITOR_PACKAGE_MAX_MB';
/** 上限の既定(MiB)。 */
export const DEFAULT_MAX_MB = 250;
const MIB = 1_048_576;

export interface PackageOptions {
  /** exe の大きさの上限(バイト)。 */
  readonly maxBytes: number;
  /** 作業フォルダを残すか(--keep-work)。 */
  readonly keepWork: boolean;
}

/** 引数は --keep-work だけを受け、上限は正の整数の MiB(既定 250)。外れたら何も始めずに止める。 */
export function parsePackageOptions(args: readonly string[], env: NodeJS.ProcessEnv): PackageOptions {
  let keepWork = false;
  for (const a of args) {
    if (a === '--keep-work') keepWork = true;
    else throw new PackageError(`受けない引数です: ${a}(受けるのは --keep-work だけです)`);
  }
  const raw = env[MAX_MB_ENV];
  let mb = DEFAULT_MAX_MB;
  if (raw !== undefined) {
    if (!/^\d+$/.test(raw) || Number(raw) <= 0) throw new PackageError(`${MAX_MB_ENV} は MiB の正の整数で指定してください: ${raw}`);
    mb = Number(raw);
  }
  return { maxBytes: mb * MIB, keepWork };
}

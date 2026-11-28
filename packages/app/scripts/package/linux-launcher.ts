// AppImage の起動の包みを展開済みフォルダの写しへ入れる(機能設計 §28.2、詳細設計 §29.4)。
// Electron の実行ファイル site-vantage を site-vantage-bin へ改名し、元の名前に包み(site-vantage-launcher.sh)を置く。
// AppRun は site-vantage を起こすので、包みが必ず間に入る。.deb には入れない(postinst のプロファイルが実行ファイルのパスに結び付くため)。
import { chmodSync, copyFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { PackageError } from './fetch.ts';

/** 展開済みフォルダの Electron の実行ファイル(electron-builder の executableName)。 */
export const LINUX_EXECUTABLE = 'site-vantage';
/** 改名した Electron の実行ファイル。 */
export const LAUNCHER_BIN = 'site-vantage-bin';

/** dir の site-vantage を site-vantage-bin へ改名し、script を site-vantage へ 0755 で写す。形が違えば何も変えずに止める。 */
export function installLauncher(dir: string, script: string): void {
  const exe = join(dir, LINUX_EXECUTABLE);
  const bin = join(dir, LAUNCHER_BIN);
  if (!existsSync(exe)) throw new PackageError(`${exe} がありません`);
  if (existsSync(bin)) throw new PackageError(`${bin} が既にあります(起動の包みを 2 度入れようとしています)`);
  if (!existsSync(script)) throw new PackageError(`起動の包み ${script} がありません`);
  renameSync(exe, bin);
  copyFileSync(script, exe);
  chmodSync(exe, 0o755);
}

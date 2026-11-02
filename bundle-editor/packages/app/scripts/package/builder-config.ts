// electron-builder の設定と、呼ぶ前に決める環境変数(詳細設計 §3.18)。設定ファイルを置かず、JS の API(build)へ渡す。
// 展開済みフォルダ(win-unpacked)までを作らせる(外側の exe は launcher.ts)。exe の版の情報・アイコンの書き換えと署名を外し(wine を要らなくする)、Electron は照合した zip のフォルダから取らせる。
import { join } from 'node:path';
import type { Configuration } from 'electron-builder';
import { workPaths } from './stage.ts';

export interface BuilderConfigInput {
  /** 作業フォルダ(.package/work)。 */
  readonly work: string;
  readonly electronVersion: string;
  /** 照合した Electron の zip の在るフォルダ(.package/cache/electron/v<版>)。 */
  readonly electronDist: string;
}

/** build に渡す設定と projectDir(projectDir は Configuration の外の引数なので、渡すときは分ける)。 */
export type BuilderConfig = Configuration & { readonly projectDir: string };

export function builderConfig(input: BuilderConfigInput): BuilderConfig {
  const p = workPaths(input.work);
  const resource = (from: string, to: string) => ({ from: join(p.resources, from), to, filter: ['**/*'] });
  return {
    projectDir: p.app,
    directories: { app: p.app, output: p.out },
    asar: false,
    win: { target: [{ target: 'dir', arch: ['x64'] }], signAndEditExecutable: false },
    forceCodeSigning: false,
    extraResources: [resource('cli', 'cli'), resource('node_modules', 'node_modules'), resource('node', 'node'), resource('build-info.json', 'build-info.json')],
    electronVersion: input.electronVersion,
    electronDist: input.electronDist,
    npmRebuild: false,
    nodeGypRebuild: false,
    buildDependenciesFromSource: false,
    executableName: 'bundle-editor',
    productName: 'bundle-editor',
    publish: null,
  };
}

/** 外す署名の環境変数(手元の署名の設定で署名を試みないため)。 */
export const SIGNING_ENV = ['CSC_LINK', 'WIN_CSC_LINK', 'CSC_KEY_PASSWORD', 'WIN_CSC_KEY_PASSWORD'] as const;

/** electron-builder を呼ぶときの環境変数(道具と Electron のキャッシュを .package/cache/ の下へ向け、署名の自動探索と署名の環境変数を外す)。 */
export function builderEnv(env: NodeJS.ProcessEnv, cacheRoot: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...env };
  for (const k of SIGNING_ENV) delete next[k];
  next['ELECTRON_BUILDER_CACHE'] = join(cacheRoot, 'electron-builder');
  next['ELECTRON_CACHE'] = join(cacheRoot, 'electron');
  next['CSC_IDENTITY_AUTO_DISCOVERY'] = 'false';
  return next;
}

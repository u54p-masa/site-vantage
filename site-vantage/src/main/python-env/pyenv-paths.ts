// Python の環境の共通の置き場(詳細設計 §66.2)。同梱の uv のパスと、導入先の木の中の Python の本体・uv のキャッシュの置き場を決める。
// 推論の部品(§15)と CAD 変換の部品(§67)が使う。ファイルを読み書きせず、在るかの確かめだけを注入で受ける。
import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** 同梱する uv の OS(組み立てる配布物の OS)。 */
export type PyenvPlatform = 'win32' | 'linux';

export interface UvPlaceInput {
  /** app.isPackaged。 */
  readonly packaged: boolean;
  /** process.resourcesPath(組み立てた配布物のとき)。 */
  readonly resourcesPath: string;
  /** site-vantage/(開発のビルドのアプリの根)。 */
  readonly appRoot: string;
  readonly platform: PyenvPlatform;
}

/** 同梱の uv のパス。組み立て済みは <resourcesPath>/uv/uv(.exe)、開発は <appRoot>/tools/uv/<platform>/uv(.exe)(scripts/fetch-uv.ts が置く)。 */
export function bundledUvPath(input: UvPlaceInput): string {
  const exe = input.platform === 'win32' ? 'uv.exe' : 'uv';
  return input.packaged ? join(input.resourcesPath, 'uv', exe) : join(input.appRoot, 'tools', 'uv', input.platform, exe);
}

/**
 * 流す uv。組み立て済みは同梱のパスを常に返す(無くても PATH に落ちない。無いことは導入の前の点検が noUv で捉える)。
 * 開発は同梱のファイルが在ればそのパス、無ければ PATH の uv('uv')。
 */
export function uvCommand(input: UvPlaceInput & { readonly exists?: (path: string) => boolean }): string {
  const path = bundledUvPath(input);
  if (input.packaged) return path;
  return (input.exists ?? existsSync)(path) ? path : 'uv';
}

/** 導入先の木の中の Python の本体(UV_PYTHON_INSTALL_DIR)と uv のキャッシュ(UV_CACHE_DIR)の置き場。 */
export function pythonEnvDirs(root: string): { readonly python: string; readonly uvCache: string } {
  return { python: join(root, 'python'), uvCache: join(root, 'uv-cache') };
}

/** venv の中の python(Windows は Scripts\python.exe、他は bin/python)。 */
export function venvPython(venv: string, platform: NodeJS.Platform): string {
  return platform === 'win32' ? join(venv, 'Scripts', 'python.exe') : join(venv, 'bin', 'python');
}

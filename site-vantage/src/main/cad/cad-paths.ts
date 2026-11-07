// CAD 変換の部品の導入先と同梱の置き場(詳細設計 §67.1.1・§67.2.1)。推論の部品の導入先(§15.5.1)とは別の木に置く。
// 版は inference-paths.ts の isInferenceVersion と同じ規則(^\d{1,4}\.\d{1,4}\.\d{1,4}$)だけを受け、他の文字列をパスに使わない。
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isInferenceVersion } from '../ai/inference-paths.ts';
import { pythonEnvDirs, venvPython } from '../python-env/pyenv-paths.ts';

/** 試験で導入先を替える環境変数(詳細設計 §67.9)。差し込み口が有効なときだけ効く。 */
export const TEST_CAD_ROOT_ENV = 'SITE_VANTAGE_TEST_CAD_ROOT';

/** 作りかけの版のフォルダに置く印のファイル(§67.2.1)。 */
export const CAD_INCOMPLETE_MARK = '.incomplete';

/** 同じ版の入れ直しで作る版のフォルダの接尾(§67.4.1)。 */
export const CAD_NEW_SUFFIX = '.new';

export const isCadVersion = isInferenceVersion;

/**
 * 導入先の置き場の既定。LOCALAPPDATA があればその下、Windows は <home>/AppData/Local の下、
 * 他(Ubuntu)は XDG_DATA_HOME(絶対パスのときだけ)か <home>/.local/share の下の SiteVantage/cad。
 */
export function platformCadRoot(options: { readonly platform: NodeJS.Platform; readonly env: NodeJS.ProcessEnv; readonly home: string }): string {
  const { env, home } = options;
  const local = env['LOCALAPPDATA'];
  if (local !== undefined && local !== '') return join(local, 'SiteVantage', 'cad');
  if (options.platform === 'win32') return join(home, 'AppData', 'Local', 'SiteVantage', 'cad');
  const xdg = env['XDG_DATA_HOME'];
  return join(xdg !== undefined && xdg.startsWith('/') ? xdg : join(home, '.local', 'share'), 'SiteVantage', 'cad');
}

/** 導入先の置き場。差し込み口が有効で SITE_VANTAGE_TEST_CAD_ROOT があればそれ、他は platformCadRoot の既定。 */
export function cadRoot(options: { readonly hooksEnabled: boolean; readonly env: NodeJS.ProcessEnv; readonly platform?: NodeJS.Platform; readonly home?: string }): string {
  const test = options.env[TEST_CAD_ROOT_ENV];
  if (options.hooksEnabled && test !== undefined && test !== '') return test;
  return platformCadRoot({ platform: options.platform ?? process.platform, env: options.env, home: options.home ?? homedir() });
}

export interface CadPaths {
  readonly root: string;
  readonly install: string;
  readonly job: string;
  readonly versions: string;
  readonly python: string;
  readonly uvCache: string;
  readonly work: string;
}

/** 導入先の木の各パス(§67.2.1)。python と uv-cache は §66 の pythonEnvDirs。 */
export function cadPaths(root: string): CadPaths {
  return {
    root,
    install: join(root, 'install.json'),
    job: join(root, 'job.json'),
    versions: join(root, 'versions'),
    ...pythonEnvDirs(root),
    work: join(root, 'work'),
  };
}

export interface CadVersionPaths {
  readonly dir: string;
  readonly venv: string;
  /** sv_cad を写す置き場(子の PYTHONPATH)。 */
  readonly app: string;
  readonly mark: string;
  /** 版の環境の python。 */
  readonly python: string;
}

/** versions/<版>(name は版か <版>.new)の下の各パス。形の合わない名前は null(パスにしない)。 */
export function cadVersionPaths(root: string, name: unknown, platform: NodeJS.Platform = process.platform): CadVersionPaths | null {
  if (!isCadVersionDirName(name)) return null;
  const dir = join(root, 'versions', name);
  const venv = join(dir, '.venv');
  return { dir, venv, app: join(dir, 'app'), mark: join(dir, CAD_INCOMPLETE_MARK), python: venvPython(venv, platform) };
}

/** 版のフォルダの名前(版か、入れ直しの <版>.new)。 */
export function isCadVersionDirName(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  return isCadVersion(v.endsWith(CAD_NEW_SUFFIX) ? v.slice(0, -CAD_NEW_SUFFIX.length) : v);
}

/** 同梱の置き場。組み立てたアプリは <resourcesPath>/cad、開発のときは <appRoot>/cad(site-vantage/cad)。 */
export function bundledCadDir(input: { readonly packaged: boolean; readonly resourcesPath: string; readonly appRoot: string }): string {
  return input.packaged ? join(input.resourcesPath, 'cad') : join(input.appRoot, 'cad');
}

const VERSION_LINE_RE = /^version\s*=\s*"([^"]*)"\s*$/m;

/** 同梱の pyproject.toml の version(CAD 変換の部品の版の正)。読めない・形が違えば null。 */
export function readBundledCadVersion(dir: string): string | null {
  let text: string;
  try {
    text = readFileSync(join(dir, 'pyproject.toml'), 'utf8');
  } catch {
    return null;
  }
  const version = VERSION_LINE_RE.exec(text)?.[1];
  return isCadVersion(version) ? version : null;
}

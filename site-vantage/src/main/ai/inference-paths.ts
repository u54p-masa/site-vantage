// 推論の部品の導入先の置き場と、版の文字列からのパス(詳細設計 §15.5.1・§15.1.1)。
// 版は ^\d{1,4}\.\d{1,4}\.\d{1,4}$ だけを受け、他の文字列をパスに使わない。
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pythonEnvDirs } from '../python-env/pyenv-paths.ts';

/** 試験で導入先の置き場を替える環境変数(詳細設計 §15.11)。差し込み口が有効なときだけ効く。 */
export const TEST_INFERENCE_ROOT_ENV = 'SITE_VANTAGE_TEST_INFERENCE_ROOT';

/** WSL2 の形の専用のディストリビューション(機能設計 §14.2.6)。 */
export const WSL_DISTRO = 'SiteVantage-Inference';

/** ディストリビューションの中の置き場(§15.4)。 */
export const WSL_HOME = '/home/sv';
export const WSL_INFERENCE_DIR = '/home/sv/inference';

/** 作りかけの版のフォルダに置く印のファイル(§15.5.1)。 */
export const INCOMPLETE_MARK = '.incomplete';

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

export const isInferenceVersion = (v: unknown): v is string => typeof v === 'string' && VERSION_RE.test(v);

/**
 * 導入先の置き場の既定(詳細設計 §15.5.1・§29.5)。LOCALAPPDATA があればその下、Windows は <home>/AppData/Local の下、
 * 他(Ubuntu)は XDG_DATA_HOME(絶対パスのときだけ)か <home>/.local/share の下の SiteVantage/inference。install.sh も同じ順で決める。
 */
export function platformInferenceRoot(options: { readonly platform: NodeJS.Platform; readonly env: NodeJS.ProcessEnv; readonly home: string }): string {
  const { env, home } = options;
  const local = env['LOCALAPPDATA'];
  if (local !== undefined && local !== '') return join(local, 'SiteVantage', 'inference');
  if (options.platform === 'win32') return join(home, 'AppData', 'Local', 'SiteVantage', 'inference');
  const xdg = env['XDG_DATA_HOME'];
  return join(xdg !== undefined && xdg.startsWith('/') ? xdg : join(home, '.local', 'share'), 'SiteVantage', 'inference');
}

/** 導入先の置き場。差し込み口が有効で環境変数があればそれ、他は platformInferenceRoot の既定。 */
export function inferenceRoot(options: { readonly hooksEnabled: boolean; readonly env: NodeJS.ProcessEnv }): string {
  const test = options.env[TEST_INFERENCE_ROOT_ENV];
  if (options.hooksEnabled && test !== undefined && test !== '') return test;
  return platformInferenceRoot({ platform: process.platform, env: options.env, home: homedir() });
}

export interface InferencePaths {
  readonly root: string;
  readonly install: string;
  readonly job: string;
  readonly runtime: string;
  readonly versions: string;
  readonly models: string;
  readonly wsl: string;
  readonly downloads: string;
  readonly uvCache: string;
  /** uv が取る Python の本体の置き場(詳細設計 §66.2)。 */
  readonly python: string;
}

export function inferencePaths(root: string): InferencePaths {
  return {
    root,
    install: join(root, 'install.json'),
    job: join(root, 'job.json'),
    runtime: join(root, 'runtime.json'),
    versions: join(root, 'versions'),
    models: join(root, 'models'),
    wsl: join(root, 'wsl'),
    downloads: join(root, 'downloads'),
    ...pythonEnvDirs(root),
  };
}

/** versions/<版>。形の合わない版は null(パスにしない)。 */
export function versionDir(root: string, version: unknown): string | null {
  return isInferenceVersion(version) ? join(root, 'versions', version) : null;
}

export type InferenceForm = 'native' | 'wsl';

/** 推論の部品の下位のコマンド(serve・probe・verify・fetch)の前に置く命令。 */
export interface SidecarCommand {
  readonly command: string;
  readonly args: readonly string[];
}

/**
 * `python -m sv_inference` に当たる命令。testCommand(SITE_VANTAGE_TEST_INFERENCE_COMMAND を確かめた配列)があればそれを使う。
 * native は版の環境の Python、wsl は wsl.exe 経由でディストリビューションの中の版の環境の Python。版の形が合わなければ null。
 */
export function sidecarCommand(options: {
  readonly root: string;
  readonly form: InferenceForm;
  readonly version: string;
  readonly platform: NodeJS.Platform;
  readonly system32: string;
  readonly testCommand: readonly string[] | null;
}): SidecarCommand | null {
  const { testCommand } = options;
  if (testCommand !== null && testCommand.length > 0) return { command: testCommand[0]!, args: testCommand.slice(1) };
  const dir = versionDir(options.root, options.version);
  if (dir === null) return null;
  if (options.form === 'wsl') {
    // 環境(PYTHONPATH・HF_HOME・オフライン)は中の bin/run が作り直す(§15.4)。wsl.exe は環境変数を渡さないため。
    return { command: join(options.system32, 'wsl.exe'), args: ['-d', WSL_DISTRO, '--cd', WSL_HOME, '--exec', `${WSL_INFERENCE_DIR}/bin/run`, options.version] };
  }
  const python = options.platform === 'win32' ? join(dir, '.venv', 'Scripts', 'python.exe') : join(dir, '.venv', 'bin', 'python');
  return { command: python, args: ['-m', 'sv_inference'] };
}

/** Windows のパスを WSL の既定の自動マウント(/mnt/<ドライブ>/)のパスへ写す。ドライブ文字の無いパスは null。 */
export function toWslPath(windowsPath: string): string | null {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(windowsPath);
  if (m === null) return null;
  return `/mnt/${m[1]!.toLowerCase()}/${m[2]!.replace(/\\/g, '/')}`;
}

/** native の推論の部品の子の PYTHONPATH(版の環境の src。§15.3.1)。main が組み立て、アプリの環境の値は使わない。版の形が合わなければ null。 */
export function sidecarPythonPath(root: string, version: string): string | null {
  const dir = versionDir(root, version);
  return dir === null ? null : join(dir, 'src');
}

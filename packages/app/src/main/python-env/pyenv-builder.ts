// Python の環境を作る共通の手順(詳細設計 §66.3)。uv venv で環境を作り、uv pip sync で lock を入れる。
// Python の本体とキャッシュは導入先の木の中に置き(UV_PYTHON_INSTALL_DIR・UV_CACHE_DIR)、PC の uv の設定と他の Python を拾わない。
// 子の起こし方・プロキシ・中止は持たず、注入の口 run に任せる(中止は run の reject で表し、包まずに通す)。
import { dirname } from 'node:path';
import { pythonEnvDirs, venvPython } from './pyenv-paths.ts';

/** uv venv に渡す Python の版。 */
export const PYENV_PYTHON = '3.12';

/** 子を流して終了コードを返す口。起こせなければ null を返すか reject する。env は足す分だけ(許した変数・プロキシは呼び手が合わせる)。 */
export type PyenvRun = (command: string, args: readonly string[], options: { readonly cwd: string; readonly env: Readonly<Record<string, string>> }) => Promise<number | null>;

export type CreateVenvResult = { readonly ok: true } | { readonly ok: false; readonly reason: 'envFailed' };

/** uv に足す環境変数(導入先 root の中に Python の本体とキャッシュを置き、uv の設定ファイルと PC の Python を使わない)。 */
export function uvEnv(root: string): Readonly<Record<string, string>> {
  const dirs = pythonEnvDirs(root);
  return {
    UV_PYTHON_INSTALL_DIR: dirs.python,
    UV_CACHE_DIR: dirs.uvCache,
    UV_NO_CONFIG: '1',
    UV_PYTHON_PREFERENCE: 'only-managed',
  };
}

export interface CreateVenvInput {
  /** 流す uv(pyenv-paths.ts の uvCommand)。 */
  readonly uv: string;
  /** 部品の導入先(python/ と uv-cache/ を置く木の根)。 */
  readonly root: string;
  /** 作る venv(既に在っても消さない。uv venv が作り直す)。 */
  readonly venv: string;
  /** uv pip sync に渡す lock(絶対パス)。 */
  readonly lock: string;
  readonly run: PyenvRun;
  /** venv の中の python の形を決める OS。既定は process.platform。 */
  readonly platform?: NodeJS.Platform;
  /** uv venv が済んだとき(進みの報告に使う)。 */
  readonly afterVenv?: () => void;
}

/** uv venv --python 3.12 <venv> → uv pip sync <lock> --python <venv の python>。置き場は環境変数だけで決め、--cache-dir を付けない。 */
export async function createVenv(input: CreateVenvInput): Promise<CreateVenvResult> {
  const options = { cwd: dirname(input.venv), env: uvEnv(input.root) };
  if ((await input.run(input.uv, ['venv', '--python', PYENV_PYTHON, input.venv], options)) !== 0) return { ok: false, reason: 'envFailed' };
  input.afterVenv?.();
  const python = venvPython(input.venv, input.platform ?? process.platform);
  if ((await input.run(input.uv, ['pip', 'sync', input.lock, '--python', python], options)) !== 0) return { ok: false, reason: 'envFailed' };
  return { ok: true };
}

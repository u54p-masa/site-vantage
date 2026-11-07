// 導入の前の点検(機能設計 §14.2.2、詳細設計 §15.1.1)。nvidia-smi・wsl.exe --status・uv --version・OS の版・メモリ・空きを読み、満たさない項目を理由のコードで返す。
// 命令の失敗と読めない出力は「満たさない」にし、例外を外へ出さない。段の判定は空きの量で行うので、ここでは GPU のメモリを見ない。
import { join } from 'node:path';
import type { AiCheckRow, AiInstallReason } from '../../shared/ai-api.ts';
import { type InferenceForm, WSL_DISTRO } from './inference-paths.ts';
import { checkUv } from '../python-env/pyenv-check.ts';

/** 計算能力の下限と、CUDA 12.6 に対応するドライバの版の下限(機能設計 §14.2.2)。 */
export const CHECK_MIN_CAPABILITY = 7.5;
export const CHECK_MIN_DRIVER = 560;
/** PC のメモリの総量の下限(16 GB)。 */
export const CHECK_MIN_MEMORY_BYTES = 16 * 1024 ** 3;
/** Windows 10 22H2 のビルド番号(これ以上を受ける。Windows 11 は 22000 以上)。 */
export const CHECK_MIN_WINDOWS_BUILD = 19045;

/** 子プロセスを起こし、標準出力を集めて終わりを待つ口。起こせなければ reject。 */
export type RunLike = (command: string, args: readonly string[], options?: { readonly env?: NodeJS.ProcessEnv }) => Promise<{ readonly status: number | null; readonly stdout: string }>;

export interface CheckDeps {
  readonly run: RunLike;
  readonly system32: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  /** os.release()(Windows は "10.0.<ビルド>")。 */
  readonly release: string;
  readonly totalMemBytes: () => number;
  /** 導入先のドライブの空きのバイト数。 */
  readonly freeDiskBytes: (path: string) => number | Promise<number>;
  /** 子の環境(wsl.exe に WSL_UTF8 を足して渡す)。 */
  readonly env?: NodeJS.ProcessEnv;
  /** 環境を作る uv(同梱 → PATH。詳細設計 §66)。native の形で uv --version を流す。 */
  readonly uv: string;
}

export interface CheckInput {
  readonly form: InferenceForm;
  /** 導入先(空きを測るドライブ)。 */
  readonly root: string;
  /** 環境と選んだモデルと一時ファイルの見積もりの和。 */
  readonly requiredDiskBytes: number;
  /** 導入する形(省けば gpu)。cpu では GPU とドライバの行を作らない(詳細設計 §17.7.12、機能設計 §16.2.2)。 */
  readonly variant?: 'gpu' | 'cpu';
}

export interface CheckResult {
  readonly ok: boolean;
  readonly rows: readonly AiCheckRow[];
  /** 空きが足りないときに画面へ出す要る量(noDisk)。 */
  readonly requiredDiskBytes: number;
  /** GPU を使う形で GPU とドライバの行だけが満たされないとき真(CPU のみの形の申し出)。他は省く。 */
  readonly cpuOffer?: true;
}

const row = (item: string, reason: AiInstallReason | null): AiCheckRow => (reason === null ? { item, ok: true } : { item, ok: false, reason });

async function safely<T>(fn: () => T | Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch {
    return null;
  }
}

function checkOs(deps: CheckDeps): AiInstallReason | null {
  if (deps.platform !== 'win32' || deps.arch !== 'x64') return 'unsupportedOs';
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(deps.release);
  if (m === null || Number(m[1]) < 10 || Number(m[3]) < CHECK_MIN_WINDOWS_BUILD) return 'unsupportedOs';
  return null;
}

/** nvidia-smi の CSV(名前, 計算能力, 総量 MiB, ドライバの版)を読む。読めない行は捨てる。 */
export function parseNvidiaSmi(stdout: string): { readonly capability: number; readonly driver: number }[] {
  const out: { capability: number; driver: number }[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const cols = line.split(',').map((c) => c.trim());
    if (cols.length !== 4) continue;
    const capability = /^\d{1,2}\.\d{1,2}$/.test(cols[1]!) ? Number(cols[1]) : Number.NaN;
    const driver = /^\d{2,4}(\.\d{1,4}){0,2}$/.test(cols[3]!) ? Number(cols[3]!.split('.')[0]) : Number.NaN;
    if (Number.isFinite(capability) && Number.isFinite(driver)) out.push({ capability, driver });
  }
  return out;
}

async function checkGpu(deps: CheckDeps): Promise<AiInstallReason | null> {
  const r = await safely(() => deps.run(join(deps.system32, 'nvidia-smi.exe'), ['--query-gpu=name,compute_cap,memory.total,driver_version', '--format=csv,noheader,nounits']));
  if (r === null || r.status !== 0) return 'noGpu';
  // 計算能力は小数で比べる(7.5 と 7.4)。
  const gpus = parseNvidiaSmi(r.stdout).filter((g) => g.capability >= CHECK_MIN_CAPABILITY - 1e-9);
  if (gpus.length === 0) return 'noGpu';
  return gpus.some((g) => g.driver >= CHECK_MIN_DRIVER) ? null : 'oldDriver';
}

async function checkWsl(deps: CheckDeps): Promise<AiInstallReason | null> {
  const r = await safely(() => deps.run(join(deps.system32, 'wsl.exe'), ['--status'], { env: { ...deps.env, WSL_UTF8: '1' } }));
  return r !== null && r.status === 0 ? null : 'noWsl';
}

/** 導入の前の点検。全部を見て、満たさない項目を行に出す。 */
export async function runInstallCheck(deps: CheckDeps, input: CheckInput): Promise<CheckResult> {
  const cpu = input.variant === 'cpu';
  const rows: AiCheckRow[] = [row('os', checkOs(deps))];
  if (!cpu) rows.push(row('gpu', await checkGpu(deps)));
  const mem = await safely(() => deps.totalMemBytes());
  rows.push(row('memory', mem !== null && Number.isFinite(mem) && mem >= CHECK_MIN_MEMORY_BYTES ? null : 'lowMemory'));
  const free = await safely(() => deps.freeDiskBytes(input.root));
  rows.push(row('disk', free !== null && Number.isFinite(free) && free >= input.requiredDiskBytes ? null : 'noDisk'));
  // native の形は同梱の uv で環境を作る(CPU のみの形でも要る)。WSL2 の形はディストリビューションの中の uv を使う。
  if (input.form === 'native') rows.push(row('uv', await checkUv({ uv: deps.uv, run: deps.run })));
  if (input.form === 'wsl') rows.push(row('wsl', await checkWsl(deps)));
  const failed = rows.filter((r) => !r.ok);
  const offer = !cpu && failed.length > 0 && failed.every((r) => r.item === 'gpu');
  return { ok: failed.length === 0, rows, requiredDiskBytes: input.requiredDiskBytes, ...(offer ? { cpuOffer: true as const } : {}) };
}

/** WSL2 の中で GPU が見えるか(機能設計 §14.2.2 の GPU の受け渡し)。ディストリビューションを作った後に見る。 */
export async function checkWslGpu(deps: Pick<CheckDeps, 'run' | 'system32' | 'env'>): Promise<AiCheckRow> {
  const r = await safely(() => deps.run(join(deps.system32, 'wsl.exe'), ['-d', WSL_DISTRO, '--exec', 'nvidia-smi', '-L'], { env: { ...deps.env, WSL_UTF8: '1' } }));
  return row('wslGpu', r !== null && r.status === 0 && /GPU \d+:/.test(r.stdout) ? null : 'wslNoGpu');
}

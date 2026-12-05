// E2E の子プロセスの探し方(詳細設計 §73.17.1)。書き出しの子(FT-5054 など)とマスクのヘルパーの子(FT-5062 など)を、コマンドラインの型で数える。
// Linux・macOS は今までどおり pgrep -f、Windows は PowerShell の Get-CimInstance Win32_Process(ProcessId・ParentProcessId・CommandLine)を JSON で読む。
// 親子の木でなくコマンドラインで探すのは、アプリを終えた後に親を失った子(残った子)も数えるため。
// Windows の枝は、まだ Windows の実機で流していない(UT-10009 で命令を差し替えて確かめただけ)。
import { execFileSync } from 'node:child_process';

/** プロセスの 1 行。 */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly command: string;
}

/** 正規表現の特別な文字を逃がす(探す型にパスをそのまま入れるため)。 */
export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Windows の PowerShell の命令(全部のプロセスの ProcessId・ParentProcessId・CommandLine を 1 行の JSON にする)。
 * PowerShell 5.1 は既定で OEM のコードページで書くので、日本語などのパスが化けないよう出力を UTF-8 にする。
 */
export const WIN32_PROCESS_COMMAND =
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';

/** PowerShell を待つ上限(ms。止まった PowerShell で試験を止めず、失敗にする)。 */
export const WIN32_PROCESS_TIMEOUT_MS = 30_000;

/** 命令を流して標準出力を返す(失敗は投げる)。試験は差し替える。 */
export type CommandRunner = (command: string, args: readonly string[]) => string;

const defaultRunner: CommandRunner = (command, args) =>
  execFileSync(command, [...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: WIN32_PROCESS_TIMEOUT_MS });

/**
 * ConvertTo-Json の出力 → プロセスの行。配列のほか、1 件だけのオブジェクトと、PowerShell 5.1 の `{"value":[…],"Count":n}` の包みも読む。
 * 頭の BOM は外す。JSON として読めなければ投げる(握りつぶさない)。ProcessId が整数でない行は捨て、CommandLine が null・無い
 * (権限で読めない・システムのプロセス)ときは空の文字、ParentProcessId が無いときは 0 にする。空の出力は 0 件。
 */
export function parseWin32Processes(json: string): ProcessRow[] {
  const text = json.replace(/^\uFEFF/, '').trim();
  if (text === '') return [];
  const parsed: unknown = JSON.parse(text);
  let list: unknown[];
  if (Array.isArray(parsed)) list = parsed;
  else if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { value?: unknown }).value)) list = (parsed as { value: unknown[] }).value;
  else list = [parsed];
  const rows: ProcessRow[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as { ProcessId?: unknown; ParentProcessId?: unknown; CommandLine?: unknown };
    if (!Number.isSafeInteger(r.ProcessId)) continue;
    rows.push({ pid: r.ProcessId as number, ppid: Number.isSafeInteger(r.ParentProcessId) ? (r.ParentProcessId as number) : 0, command: typeof r.CommandLine === 'string' ? r.CommandLine : '' });
  }
  return rows;
}

/** pgrep の出力(1 行に 1 つの pid)→ pid の列。 */
export const parsePgrep = (out: string): number[] =>
  out
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map(Number)
    .filter((n) => Number.isSafeInteger(n));

/**
 * Windows の全部のプロセス。Windows に動いているプロセスが無いことはないので、PowerShell の失敗(時間切れを含む)と 0 件は投げる
 * (空を返すと「子が残らない」の確かめが、確かめずに通ってしまうため)。
 * まだ Windows の実機で流していない(この枝は試験の差し替えの命令でだけ確かめた)。
 */
function win32Processes(run: CommandRunner): ProcessRow[] {
  const rows = parseWin32Processes(run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN32_PROCESS_COMMAND]));
  if (rows.length === 0) throw new Error('Win32_Process からプロセスを 1 つも読めなかった(PowerShell の問い合わせの失敗とみなす)');
  return rows;
}

/**
 * コマンドラインが型 pattern(正規表現の文字。pgrep -f と同じく部分一致)に合うプロセスの pid(この試験のプロセスを除く)。
 * Linux・macOS は pgrep -f(見つからないと終了の符号 1 で投げるので空)。Windows は Win32_Process のコマンドラインを、大文字と小文字を
 * 区別しない JavaScript の正規表現で見る(パスの大文字と小文字を区別しないため)。Windows の問い合わせの失敗は投げる。
 */
export function processesMatching(pattern: string, options: { readonly platform?: NodeJS.Platform; readonly run?: CommandRunner } = {}): number[] {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? defaultRunner;
  let pids: number[];
  if (platform === 'win32') {
    const re = new RegExp(pattern, 'i');
    pids = win32Processes(run)
      .filter((p) => re.test(p.command))
      .map((p) => p.pid);
  } else {
    try {
      pids = parsePgrep(run('pgrep', ['-f', pattern]));
    } catch {
      return [];
    }
  }
  return pids.filter((pid) => pid !== process.pid);
}

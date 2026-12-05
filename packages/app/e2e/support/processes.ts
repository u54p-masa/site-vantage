// E2E の子プロセスの探し方(詳細設計 §73.17.1)。書き出しの子(FT-5054 など)とマスクのヘルパーの子(FT-5062 など)を、コマンドラインの型で数える。
// Linux・macOS は今までどおり pgrep -f、Windows は PowerShell の Get-CimInstance Win32_Process(ProcessId・ParentProcessId・CommandLine)を JSON で読む。
// 親子の木でなくコマンドラインで探すのは、アプリを終えた後に親を失った子(残った子)も数えるため。
import { execFileSync } from 'node:child_process';

/** プロセスの 1 行。 */
export interface ProcessRow {
  readonly pid: number;
  readonly ppid: number;
  readonly command: string;
}

/** 正規表現の特別な文字を逃がす(探す型にパスをそのまま入れるため)。 */
export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Windows の PowerShell の命令(全部のプロセスの ProcessId・ParentProcessId・CommandLine を 1 行の JSON にする)。 */
export const WIN32_PROCESS_COMMAND = 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress';

/**
 * ConvertTo-Json の出力 → プロセスの行。1 件だけなら配列でなくオブジェクトで来る。空の出力は 0 件。
 * ProcessId が整数でない行は捨て、CommandLine が null(権限で読めない・システムのプロセス)は空の文字にする。
 */
export function parseWin32Processes(json: string): ProcessRow[] {
  const text = json.trim();
  if (text === '') return [];
  const parsed: unknown = JSON.parse(text);
  const list = Array.isArray(parsed) ? parsed : [parsed];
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

/** Windows の全部のプロセス(PowerShell が無い・失敗したら空)。 */
function win32Processes(): ProcessRow[] {
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN32_PROCESS_COMMAND], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return parseWin32Processes(out);
  } catch {
    return [];
  }
}

/**
 * コマンドラインが型 pattern(正規表現の文字。pgrep -f と同じく部分一致)に合うプロセスの pid(この試験のプロセスを除く)。
 * Linux・macOS は pgrep -f(見つからないと終了の符号 1 で投げるので空)、Windows は Win32_Process のコマンドラインを JavaScript の正規表現で見る。
 */
export function processesMatching(pattern: string, platform: NodeJS.Platform = process.platform): number[] {
  let pids: number[];
  if (platform === 'win32') {
    const re = new RegExp(pattern);
    pids = win32Processes()
      .filter((p) => re.test(p.command))
      .map((p) => p.pid);
  } else {
    try {
      pids = parsePgrep(execFileSync('pgrep', ['-f', pattern], { encoding: 'utf8' }));
    } catch {
      return [];
    }
  }
  return pids.filter((pid) => pid !== process.pid);
}

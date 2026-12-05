// E2E の子プロセスの探し方(e2e/support/processes.ts。詳細設計 §73.17.1。単体試験仕様 test-unit/mask-6.yml の UT-10009)。
// Windows の命令そのものはこの環境で流せないので、命令を差し替えて、読み方と失敗の扱いを確かめる。
import { describe, expect, it, vi } from 'vitest';
import { WIN32_PROCESS_COMMAND, escapeRe, parsePgrep, parseWin32Processes, processesMatching } from '../../e2e/support/processes.ts';

const CMD = 'C:\\Program Files\\nodejs\\node.exe C:\\cli\\main.js mask-service C:\\Users\\Dev\\a.bundle';

describe('UT-10009 E2E の部品 processes.ts: PowerShell の出力・pgrep の出力の読み方と、Windows の問い合わせの失敗の扱い', () => {
  it('UT-10009 a. parseWin32Processes: 配列・1 件のオブジェクト・5.1 の value の包み・BOM・null の CommandLine・整数でない ProcessId・読めない JSON', () => {
    const json = JSON.stringify([
      { ProcessId: 4, ParentProcessId: 0, CommandLine: null },
      { ProcessId: 1200, ParentProcessId: 900, CommandLine: CMD },
      { ProcessId: 'x', ParentProcessId: 1, CommandLine: 'bad' },
      { ProcessId: 1300 },
    ]);
    expect(parseWin32Processes(json)).toEqual([
      { pid: 4, ppid: 0, command: '' },
      { pid: 1200, ppid: 900, command: CMD },
      { pid: 1300, ppid: 0, command: '' },
    ]);
    expect(parseWin32Processes(JSON.stringify({ ProcessId: 7, ParentProcessId: 3, CommandLine: 'a' }))).toEqual([{ pid: 7, ppid: 3, command: 'a' }]);
    expect(parseWin32Processes(`\uFEFF${JSON.stringify({ value: [{ ProcessId: 8, ParentProcessId: 1, CommandLine: 'b' }], Count: 1 })}\r\n`)).toEqual([{ pid: 8, ppid: 1, command: 'b' }]);
    expect(parseWin32Processes('  \r\n')).toEqual([]);
    expect(() => parseWin32Processes('#< CLIXML')).toThrow(SyntaxError);
  });
  it('UT-10009 b. win32 の processesMatching: 命令と引数、大文字と小文字を区別しない型、失敗・空・読めない出力は投げる', () => {
    const run = vi.fn((_c: string, _a: readonly string[]) => JSON.stringify([{ ProcessId: 1200, ParentProcessId: 900, CommandLine: CMD }, { ProcessId: 5, ParentProcessId: 0, CommandLine: null }]));
    expect(processesMatching(`mask-service.*${escapeRe('c:\\users\\dev\\a.bundle')}`, { platform: 'win32', run })).toEqual([1200]);
    expect(run).toHaveBeenCalledWith('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN32_PROCESS_COMMAND]);
    expect(WIN32_PROCESS_COMMAND.startsWith('[Console]::OutputEncoding=[Text.Encoding]::UTF8;')).toBe(true);
    expect(processesMatching('no-such', { platform: 'win32', run })).toEqual([]);
    const failing = (): string => {
      throw new Error('spawnSync powershell.exe ETIMEDOUT');
    };
    expect(() => processesMatching('x', { platform: 'win32', run: failing })).toThrow('ETIMEDOUT');
    expect(() => processesMatching('x', { platform: 'win32', run: () => '' })).toThrow(/1 つも読めなかった/);
    expect(() => processesMatching('x', { platform: 'win32', run: () => '[]' })).toThrow(/1 つも読めなかった/);
    expect(() => processesMatching('x', { platform: 'win32', run: () => 'not json' })).toThrow(SyntaxError);
  });
  it('UT-10009 c. Windows のパスを escapeRe した型は、そのパスのコマンドラインだけに合う', () => {
    const path = 'C:\\Users\\dev\\AppData\\Local\\Temp\\ft (1)\\a.bundle';
    const re = new RegExp(`mask-service.*${escapeRe(path)}`);
    expect(re.test(`node.exe main.js mask-service ${path}`)).toBe(true);
    expect(re.test(`node.exe main.js mask-service C:\\Users\\dev\\other.bundle`)).toBe(false);
  });
  it('UT-10009 d. parsePgrep と、Linux の processesMatching(pgrep が見つからないと空。この試験のプロセスは数えない)', () => {
    expect(parsePgrep('12\n345\n\n')).toEqual([12, 345]);
    // platform を渡さない呼び出しは、この機械の OS の枝を実際に呼ぶ(Linux・macOS は pgrep、Windows は PowerShell。Windows ではここが実機での最初の確かめになる)。
    expect(processesMatching(`no-such-process-${'z'.repeat(20)}-${process.pid}`)).toEqual([]);
    expect(processesMatching('x', { platform: 'linux', run: () => `7\n${process.pid}\n` })).toEqual([7]);
    expect(
      processesMatching('x', {
        platform: 'linux',
        run: () => {
          throw new Error('exit 1');
        },
      }),
    ).toEqual([]);
  });
});

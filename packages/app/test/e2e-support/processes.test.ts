// E2E の子プロセスの探し方(e2e/support/processes.ts。詳細設計 §73.17.1。単体試験仕様 test-unit/mask-6.yml の UT-10009)。PowerShell の Win32_Process の JSON と pgrep の出力の読み方。
// Windows の命令そのものはこの環境で流せないので、読み方だけを確かめる。
import { describe, expect, it } from 'vitest';
import { escapeRe, parsePgrep, parseWin32Processes, processesMatching } from '../../e2e/support/processes.ts';

describe('UT-10009 E2E の部品 processes.ts: PowerShell の出力・pgrep の出力の読み方と、型の逃がし方', () => {
  it('UT-10009 a. parseWin32Processes: 配列・1 件のオブジェクト・空・null の CommandLine・整数でない ProcessId', () => {
    const json = JSON.stringify([
      { ProcessId: 4, ParentProcessId: 0, CommandLine: null },
      { ProcessId: 1200, ParentProcessId: 900, CommandLine: '"C:\\\\Program Files\\\\nodejs\\\\node.exe" C:\\\\cli\\\\main.js mask-service C:\\\\d\\\\a.bundle' },
      { ProcessId: 'x', ParentProcessId: 1, CommandLine: 'bad' },
      { ProcessId: 1300 },
    ]);
    expect(parseWin32Processes(json)).toEqual([
      { pid: 4, ppid: 0, command: '' },
      { pid: 1200, ppid: 900, command: '"C:\\\\Program Files\\\\nodejs\\\\node.exe" C:\\\\cli\\\\main.js mask-service C:\\\\d\\\\a.bundle' },
      { pid: 1300, ppid: 0, command: '' },
    ]);
    expect(parseWin32Processes(JSON.stringify({ ProcessId: 7, ParentProcessId: 3, CommandLine: 'a' }))).toEqual([{ pid: 7, ppid: 3, command: 'a' }]);
    expect(parseWin32Processes('  \r\n')).toEqual([]);
  });
  it('UT-10009 b. Windows のパスを escapeRe した型は、そのパスのコマンドラインだけに合う', () => {
    const path = 'C:\\Users\\dev\\AppData\\Local\\Temp\\ft (1)\\a.bundle';
    const re = new RegExp(`mask-service.*${escapeRe(path)}`);
    expect(re.test(`node.exe main.js mask-service ${path}`)).toBe(true);
    expect(re.test(`node.exe main.js mask-service C:\\Users\\dev\\other.bundle`)).toBe(false);
  });
  it('UT-10009 c. parsePgrep と、Linux での processesMatching(合うものが無ければ空。この試験のプロセスは数えない)', () => {
    expect(parsePgrep('12\n345\n\n')).toEqual([12, 345]);
    expect(processesMatching(`no-such-process-${'z'.repeat(20)}-${process.pid}`)).toEqual([]);
  });
});

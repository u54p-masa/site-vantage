// listen-check.ts(詳細設計 §15.1.1・§15.3.2)。PowerShell は偽の RunCommand、/proc は偽の ProcFs で確かめる。
import { describe, expect, it } from 'vitest';
import {
  type ListenCheckDeps, type ProcFs, type RunCommand, POWERSHELL, checkDirectListen, checkLinuxListen, judgeDirect, judgeMirrored, judgeNat, parsePowerShellRows,
  parseProcNetTcp, powershellListenArgs, readWindowsListeners,
} from '../../../src/main/ai/listen-check.ts';

const PID = 4321;
const PORT = 50123;

const row = (address: string, pid = PID, name: string | null = 'python') => ({ LocalAddress: address, LocalPort: PORT, OwningProcess: pid, ProcessName: name });

function fakeRun(stdout: string, code: number | null = 0): { run: RunCommand; calls: { command: string; args: readonly string[] }[] } {
  const calls: { command: string; args: readonly string[] }[] = [];
  return {
    calls,
    run: async (command, args) => {
      calls.push({ command, args });
      return { code, stdout };
    },
  };
}

const noProc: ProcFs = {
  readFile: async () => {
    throw new Error('no');
  },
  readdir: async () => [],
  readlink: async () => '',
};

const winDeps = (run: RunCommand): ListenCheckDeps => ({ platform: 'win32', run, procFs: noProc });

const TCP_HEAD = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode';
const tcpLine = (local: string, state: string, inode: string): string => `   0: ${local} 00000000:0000 ${state} 00000000:00000000 00:00000000 00000000  1000        0 ${inode} 1 0000000000000000 100 0 0 10 0`;
const portHex = PORT.toString(16).toUpperCase().padStart(4, '0');

function fakeProc(tcp: string[], tcp6: string[], fds: Record<string, string> = { '3': 'socket:[777]' }): ProcFs {
  return {
    readFile: async (path) => {
      if (path === '/proc/net/tcp') return [TCP_HEAD, ...tcp].join('\n');
      if (path === '/proc/net/tcp6') return [TCP_HEAD, ...tcp6].join('\n');
      throw new Error('no');
    },
    readdir: async (path) => {
      if (path === `/proc/${PID}/fd`) return Object.keys(fds);
      throw new Error('no');
    },
    readlink: async (path) => {
      const fd = path.split('/').pop() ?? '';
      const v = fds[fd];
      if (v === undefined) throw new Error('gone');
      return v;
    },
  };
}

describe('listen-check.ts', () => {
  it('UT-1647 Windows の待ち受けの確かめは子の 127.0.0.1 の 1 行だけを通す', async () => {
    const cases: [string, string, boolean][] = [
      ['a', JSON.stringify([row('127.0.0.1')]), true],
      ['b', JSON.stringify([row('127.0.0.1'), row('0.0.0.0')]), false],
      ['c', JSON.stringify([row('127.0.0.1'), row('::')]), false],
      ['d', JSON.stringify([row('127.0.0.1', 999)]), false],
      ['e', JSON.stringify([row('192.168.1.10')]), false],
      ['f', '[]', false],
      ['g', 'Get-NetTCPConnection : 何かの誤り', false],
    ];
    for (const [name, stdout, expected] of cases) {
      const f = fakeRun(stdout);
      expect(await checkDirectListen(PORT, PID, winDeps(f.run)), name).toBe(expected);
      expect(f.calls).toHaveLength(1);
      const call = f.calls[0]!;
      expect(call.command).toBe(POWERSHELL);
      expect(Array.isArray(call.args)).toBe(true);
      expect(call.args.join(' ')).toContain(`Get-NetTCPConnection -State Listen -LocalPort ${PORT}`);
      expect(call.args.join(' ')).not.toMatch(/netstat/i);
    }
    // 1 行だけのときに物で返る形も読む。
    expect(parsePowerShellRows(JSON.stringify(row('127.0.0.1')))).toEqual([{ address: '127.0.0.1', port: PORT, pid: PID, processName: 'python' }]);
  });

  it('UT-1648 Linux の待ち受けの確かめは /proc/net/tcp と tcp6 の LISTEN を読む', async () => {
    const lo = tcpLine(`0100007F:${portHex}`, '0A', '777');
    const cases: [string, ProcFs, boolean][] = [
      ['a', fakeProc([lo], []), true],
      ['b', fakeProc([lo, tcpLine(`00000000:${portHex}`, '0A', '778')], []), false],
      ['c', fakeProc([lo], [tcpLine(`${'0'.repeat(32)}:${portHex}`, '0A', '779')]), false],
      ['d', fakeProc([tcpLine(`0100007F:${portHex}`, '01', '777')], []), false],
      // 持ち主が子でない(inode が子の fd に無い)。
      ['owner', fakeProc([lo], [], { '3': 'socket:[1]', '4': 'pipe:[2]' }), false],
    ];
    for (const [name, fs, expected] of cases) expect(await checkLinuxListen(PORT, PID, fs), name).toBe(expected);
    expect(await checkDirectListen(PORT, PID, { platform: 'linux', run: fakeRun('').run, procFs: fakeProc([lo], []) })).toBe(true);
    // tcp6 の ::1 は IPv6 として読む(127.0.0.1 ではない)。
    expect(parseProcNetTcp([TCP_HEAD, tcpLine(`${'0'.repeat(24)}01000000:${portHex}`, '0A', '9')].join('\n'))?.[0]?.address).toBe('::1');
    expect(parseProcNetTcp([TCP_HEAD, tcpLine(`0000000000000000FFFF00000100007F:${portHex}`, '0A', '9')].join('\n'))?.[0]?.address).toBe('0:0:0:0:0:ffff:7f00:1');
  });

  it('UT-W911 読みの分岐(どれも通らない判定で、例外が外へ出ない)', async () => {
    // 空の出力・見出しだけ・列の欠けた行・PowerShell の失敗。
    for (const [stdout, code] of [['', 0], ['[{"LocalAddress":"127.0.0.1"}]', 0], ['[{"LocalAddress":"127.0.0.1","LocalPort":50123,"OwningProcess":"x"}]', 0], [JSON.stringify([row('127.0.0.1')]), 1], ['[1]', 0], ['"s"', 0]] as const) {
      expect(await checkDirectListen(PORT, PID, winDeps(fakeRun(stdout, code).run)), `${stdout} ${code}`).toBe(false);
    }
    const throwing: RunCommand = async () => {
      throw new Error('spawn');
    };
    expect(await readWindowsListeners(PORT, throwing)).toBeNull();
    // ProcessName の型違い。
    expect(parsePowerShellRows(JSON.stringify([{ ...row('127.0.0.1'), ProcessName: 3 }]))).toBeNull();
    expect(parsePowerShellRows(JSON.stringify([{ ...row('127.0.0.1'), ProcessName: null }]))?.[0]?.processName).toBeNull();
    // 他のポートの行は除く。
    expect(await readWindowsListeners(PORT, fakeRun(JSON.stringify([{ ...row('127.0.0.1'), LocalPort: 1 }])).run)).toEqual([]);
    expect(judgeDirect(null, PID)).toBe(false);
    // /proc を読めない・見出しだけ・列の欠けた行・空。
    expect(await checkLinuxListen(PORT, PID, noProc)).toBe(false);
    expect(await checkLinuxListen(PORT, PID, fakeProc([], []))).toBe(false);
    expect(parseProcNetTcp('')).toBeNull();
    expect(parseProcNetTcp(`${TCP_HEAD}\n   0: 0100007F:C3CB`)).toBeNull();
    expect(parseProcNetTcp(`${TCP_HEAD}\n${tcpLine('0100007F:C3', '0A', '1')}`)).toBeNull();
    expect(parseProcNetTcp(`${TCP_HEAD}\n${tcpLine('0100:C3CB', '0A', '1')}`)).toBeNull();
    // 子の fd を読めない。
    const fdGone = { ...fakeProc([tcpLine(`0100007F:${portHex}`, '0A', '777')], []), readdir: async () => { throw new Error('gone'); } };
    expect(await checkLinuxListen(PORT, PID, fdGone)).toBe(false);
    // Windows・Linux 以外は通さない。
    expect(await checkDirectListen(PORT, PID, { platform: 'darwin', run: fakeRun('[]').run, procFs: noProc })).toBe(false);
    expect(() => powershellListenArgs(0)).toThrow(RangeError);
    expect(() => powershellListenArgs(1.5)).toThrow(RangeError);
  });

  it('WSL2 の外の待ち受けの判定(NAT・ミラー)', () => {
    const r = (address: string, processName: string | null, pid = 77) => ({ address, port: PORT, pid, processName });
    expect(judgeNat([r('127.0.0.1', 'wslrelay'), r('::1', 'wslrelay')])).toBe('ok');
    expect(judgeNat([r('127.0.0.1', 'wslrelay'), r('0.0.0.0', 'wslrelay')])).toBe('bad');
    expect(judgeNat([])).toBe('pending');
    expect(judgeNat([r('127.0.0.1', 'wslrelay'), r('127.0.0.1', 'node')])).toBe('conflict');
    expect(judgeNat([r('127.0.0.1', null)])).toBe('conflict');
    expect(judgeMirrored([])).toBe('ok');
    expect(judgeMirrored([r('127.0.0.1', 'node')])).toBe('conflict');
  });
});

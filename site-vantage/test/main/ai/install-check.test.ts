// install-check.ts(機能設計 §14.2.2、詳細設計 §15.1.1)。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type CheckDeps, runInstallCheck } from '../../../src/main/ai/install-check.ts';

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

function deps(over: { cap?: string; mem?: number; free?: number; arch?: string; wsl?: boolean } = {}): CheckDeps & { calls: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] } {
  const calls: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = [];
  return {
    calls,
    run: async (command, args, options) => {
      calls.push({ command, args, env: options?.env });
      if (command.endsWith('nvidia-smi.exe')) return { status: 0, stdout: `NVIDIA GeForce RTX 2060, ${over.cap ?? '7.5'}, 6144, 560.94\n` };
      if (command.endsWith('wsl.exe')) {
        if (over.wsl === false) throw Object.assign(new Error('spawn wsl.exe ENOENT'), { code: 'ENOENT' });
        return { status: 0, stdout: '' };
      }
      return { status: 1, stdout: '' };
    },
    system32: 'C:\\Windows\\System32',
    platform: 'win32',
    arch: over.arch ?? 'x64',
    release: '10.0.19045',
    totalMemBytes: () => over.mem ?? 16 * GiB,
    freeDiskBytes: () => over.free ?? 10 * GiB,
  };
}

const REQUIRED = 10 * GiB;
const input = { form: 'wsl' as const, root: 'C:\\Users\\u\\AppData\\Local\\SiteVantage\\inference', requiredDiskBytes: REQUIRED };

describe('runInstallCheck', () => {
  it('UT-1686 導入の前の点検の閾値', async () => {
    const d = deps();
    const good = await runInstallCheck(d, input);
    expect(good).toEqual({ ok: true, rows: ['os', 'gpu', 'memory', 'disk', 'wsl'].map((item) => ({ item, ok: true })), requiredDiskBytes: REQUIRED });
    expect(d.calls[0]!.command).toBe(join('C:\\Windows\\System32', 'nvidia-smi.exe'));
    expect(d.calls[1]).toMatchObject({ args: ['--status'], env: { WSL_UTF8: '1' } });

    const failing: [Parameters<typeof deps>[0], string, string][] = [
      [{ cap: '7.4' }, 'gpu', 'noGpu'],
      [{ mem: 16 * GiB - MiB }, 'memory', 'lowMemory'],
      [{ free: REQUIRED - 1 }, 'disk', 'noDisk'],
      [{ arch: 'arm64' }, 'os', 'unsupportedOs'],
      [{ wsl: false }, 'wsl', 'noWsl'],
    ];
    for (const [over, item, reason] of failing) {
      const r = await runInstallCheck(deps(over), input);
      expect(r.ok, reason).toBe(false);
      expect(r.rows.filter((x) => !x.ok), reason).toEqual([{ item, ok: false, reason }]);
      // 空きが足りないときは要る量を返す。
      expect(r.requiredDiskBytes).toBe(REQUIRED);
    }
    expect((await runInstallCheck(deps({ free: REQUIRED }), input)).ok).toBe(true);
  });
});

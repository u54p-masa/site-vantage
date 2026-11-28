// install-check.ts(機能設計 §14.2.2、詳細設計 §15.1.1)。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseInstallRecord, readInstallRecord, writeInstallRecord } from '../../../src/main/ai/inference-record.ts';
import { type CheckDeps, runInstallCheck } from '../../../src/main/ai/install-check.ts';
import { parseManifest } from '../../../src/main/ai/manifest.ts';
import { useTmp } from '../helpers.ts';
import { manifestJson, recordValue } from './install-fixtures.ts';

const GiB = 1024 ** 3;
const UV = 'C:\\Program Files\\SiteVantage\\resources\\uv\\uv.exe';
const MiB = 1024 ** 2;

function deps(over: { cap?: string; mem?: number; free?: number; arch?: string; wsl?: boolean; uv?: boolean } = {}): CheckDeps & { calls: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] } {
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
      if (command === UV) return { status: over.uv === false ? 1 : 0, stdout: 'uv 0.13.7\n' };
      return { status: 1, stdout: '' };
    },
    system32: 'C:\\Windows\\System32',
    uv: UV,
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

describe('CPU のみの形(詳細設計 §17.7.12、機能設計 §16.2.2)', () => {
  const tmp = useTmp();
  const noGpu = (over: Parameters<typeof deps>[0] = {}) => {
    const d = deps(over);
    const run = d.run;
    return { ...d, run: (async (command, args, options) => (command.endsWith('nvidia-smi.exe') ? { status: 1, stdout: '' } : run(command, args, options))) as CheckDeps['run'] };
  };
  const native = { form: 'native' as const, root: 'C:\\inf', requiredDiskBytes: REQUIRED };

  it('UT-2064 点検は gpu の行だけが満たされないときに CPU のみの形を申し出て、記録と manifest に variant を持つ', async () => {
    // a. GPU が無く他は満たす。
    const a = await runInstallCheck(noGpu(), { ...native, variant: 'gpu' });
    expect(a).toMatchObject({ ok: false, cpuOffer: true });
    expect(a.rows.filter((r) => !r.ok)).toEqual([{ item: 'gpu', ok: false, reason: 'noGpu' }]);
    // b. GPU が無くメモリが 15 GB。c. GPU が無くディスクが足りない。d. 全部満たす。
    expect(await runInstallCheck(noGpu({ mem: 15 * GiB }), { ...native, variant: 'gpu' })).not.toHaveProperty('cpuOffer');
    expect(await runInstallCheck(noGpu({ free: REQUIRED - 1 }), { ...native, variant: 'gpu' })).not.toHaveProperty('cpuOffer');
    const d = await runInstallCheck(deps(), { ...native, variant: 'gpu' });
    expect(d.ok).toBe(true);
    expect(d).not.toHaveProperty('cpuOffer');
    // e. variant cpu で GPU が無い: gpu の行を作らずに通る。
    const e = await runInstallCheck(noGpu(), { ...native, variant: 'cpu' });
    expect(e).toEqual({ ok: true, rows: ['os', 'memory', 'disk', 'uv'].map((item) => ({ item, ok: true })), requiredDiskBytes: REQUIRED });
    // f. variant cpu の InstalledVersion を書いて読む。
    const root = tmp();
    const cpu = recordValue([], { current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'cpu' } });
    writeInstallRecord(root, cpu);
    const read = readInstallRecord(root);
    expect(read.state === 'ok' && read.record.current.variant).toBe('cpu');
    // g. variant の無い今までの記録は gpu と読む。
    writeFileSync(join(root, 'install.json'), JSON.stringify({ ...recordValue(), current: { version: '1.2.3', form: 'native', apiVersion: 1 }, previous: { version: '1.2.2', form: 'wsl', apiVersion: 1 } }));
    const legacy = readInstallRecord(root);
    expect(legacy.state === 'ok' && [legacy.record.current.variant, legacy.record.previous?.variant]).toEqual(['gpu', 'gpu']);
    expect(parseInstallRecord({ ...JSON.parse(JSON.stringify(recordValue())), current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'tpu' } })).toBeNull();
    // h. variant cpu の manifest.json を読む。
    const m = parseManifest(manifestJson({ variant: 'cpu', models: [], tiers: [], llama: null, open3d: '0.19.0' }));
    expect(m.ok && { variant: m.manifest.variant, models: m.manifest.models, tiers: m.manifest.tiers, llama: m.manifest.llama, open3d: m.manifest.open3d }).toEqual({ variant: 'cpu', models: [], tiers: [], llama: null, open3d: '0.19.0' });
    // 今までの manifest は gpu で、Open3D の版を持たない。cpu でモデル・段・llama を持つ形は受けない。
    const g = parseManifest(manifestJson());
    expect(g.ok && [g.manifest.variant, g.manifest.open3d]).toEqual(['gpu', null]);
    expect(parseManifest(manifestJson({ variant: 'cpu', tiers: [], llama: null })).ok).toBe(false);
    expect(parseManifest(manifestJson({ variant: 'cpu', models: [], tiers: [] })).ok).toBe(false);
    expect(parseManifest(manifestJson({ variant: 'tpu' })).ok).toBe(false);
  });
});

describe('UT-7106 導入の前の点検は native の形だけ行 disk の後に行 uv を足し、uv が動かなければ理由 noUv で通らない', () => {
  const native = { form: 'native' as const, root: 'C:\\inf', requiredDiskBytes: REQUIRED };
  it('a. native・成功 b. native・失敗 c. wsl の形', async () => {
    const a = deps();
    const ra = await runInstallCheck(a, native);
    expect(ra.ok).toBe(true);
    expect(ra.rows.map((r) => r.item)).toEqual(['os', 'gpu', 'memory', 'disk', 'uv']);
    expect(ra.rows.at(-1)).toEqual({ item: 'uv', ok: true });
    expect(a.calls.find((c) => c.command === UV)?.args).toEqual(['--version']);
    const rb = await runInstallCheck(deps({ uv: false }), native);
    expect(rb.ok).toBe(false);
    expect(rb.rows.filter((r) => !r.ok)).toEqual([{ item: 'uv', ok: false, reason: 'noUv' }]);
    expect(rb).not.toHaveProperty('cpuOffer');
    const c = deps({ uv: false });
    const rc = await runInstallCheck(c, input);
    expect(rc.ok).toBe(true);
    expect(rc.rows.some((r) => r.item === 'uv')).toBe(false);
    expect(c.calls.some((x) => x.command === UV)).toBe(false);
  });
});

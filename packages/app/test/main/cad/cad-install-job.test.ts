// cad-install-job.ts(詳細設計 §67.4)。導入・更新・取り除き・中止と未完の片付け。偽の spawn・実際の一時フォルダで試す(ネットに接続しない)。
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { CHILD_LINE_MAX, type ChildLike, type SpawnLike } from '../../../src/main/ai/install-job.ts';
import { CadInstallJobs, CadJobError, type CadJobDeps, killCadChild, runCadChild } from '../../../src/main/cad/cad-install-job.ts';
import { cadPaths, cadVersionPaths, readBundledCadVersion } from '../../../src/main/cad/cad-paths.ts';
import { readCadJob, readCadRecord } from '../../../src/main/cad/cad-record.ts';
import { type CreateVenvInput, createVenv } from '../../../src/main/python-env/pyenv-builder.ts';
import type { CadCheckRow, CadInstallProgress } from '../../../src/shared/cad-api.ts';
import { type ChildScript, type SpawnCall, fakeSpawn, jsonLine } from '../ai/fake-spawn.ts';
import { useTmp } from '../helpers.ts';
import { buildGlb, quadGlb } from './glb-fixtures.ts';

const mkdirHook = vi.hoisted(() => ({ fn: null as ((path: string) => void) | null }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    mkdirSync: (path: string, options?: unknown) => {
      mkdirHook.fn?.(path);
      return fs.mkdirSync(path, options as never);
    },
  };
});

const tmp = useTmp();
afterEach(() => {
  mkdirHook.fn = null;
  vi.restoreAllMocks();
});

const OK_ROWS: CadCheckRow[] = [{ item: 'os', ok: true }, { item: 'disk', ok: true }, { item: 'uv', ok: true }];
const RESULT = { event: 'result', python: '3.12.8', ocp: '8.0.1' };

/** 同梱の置き場(pyproject.toml・2 つの lock・src/sv_cad と、写さない __pycache__)。 */
function bundledDir(version: string): string {
  const dir = tmp();
  writeFileSync(join(dir, 'pyproject.toml'), `[project]\nname = "sv-cad"\nversion = "${version}"\n`);
  writeFileSync(join(dir, 'requirements-win.lock'), 'win\n');
  writeFileSync(join(dir, 'requirements-linux.lock'), 'linux\n');
  mkdirSync(join(dir, 'src', 'sv_cad', '__pycache__'), { recursive: true });
  writeFileSync(join(dir, 'src', 'sv_cad', '__main__.py'), 'print()\n');
  writeFileSync(join(dir, 'src', 'sv_cad', '__pycache__', 'x.pyc'), '');
  return dir;
}

/** 記録と版の環境を置く(導入済みの形)。 */
function installed(root: string, version: string, platform: NodeJS.Platform = 'linux'): void {
  const v = cadVersionPaths(root, version, platform)!;
  mkdirSync(dirname(v.python), { recursive: true });
  writeFileSync(v.python, '');
  writeFileSync(cadPaths(root).install, JSON.stringify({ version: 1, current: { version, pythonVersion: '3.12.1', ocpVersion: '7.9.3', installedAt: 't' }, verification: null }));
}

interface Setup {
  readonly platform?: NodeJS.Platform;
  readonly version?: string;
  readonly root?: string;
  readonly env?: NodeJS.ProcessEnv;
  /** 子の筋書きを差し替える(undefined なら既定)。 */
  readonly script?: (call: SpawnCall, kind: 'venv' | 'sync' | 'verify' | 'taskkill' | 'other') => ChildScript | undefined;
  readonly deps?: Partial<CadJobDeps>;
}

function setup(s: Setup = {}) {
  const platform = s.platform ?? 'linux';
  const root = s.root ?? join(tmp(), 'cad');
  const bundled = bundledDir(s.version ?? '0.1.0');
  const progress: CadInstallProgress[] = [];
  const killed: number[] = [];
  const kindOf = (call: SpawnCall): 'venv' | 'sync' | 'verify' | 'taskkill' | 'other' => {
    if (call.command.endsWith('taskkill.exe')) return 'taskkill';
    if (call.command === '/uv' && call.args[0] === 'venv') return 'venv';
    if (call.command === '/uv' && call.args[0] === 'pip') return 'sync';
    if (call.args.includes('verify')) return 'verify';
    return 'other';
  };
  const fake = fakeSpawn((call) => {
    const kind = kindOf(call);
    const custom = s.script?.(call, kind);
    if (custom !== undefined) return custom;
    if (kind === 'venv') {
      const python = cadVersionPaths(root, call.args[3]!.split(/[\\/]/).at(-2), platform)!.python;
      return { effect: () => void (mkdirSync(dirname(python), { recursive: true }), writeFileSync(python, '')) };
    }
    if (kind === 'verify') return { effect: () => void (mkdirSync(join(root, 'work', 'verify'), { recursive: true }), writeFileSync(join(root, 'work', 'verify', 'verify.glb'), quadGlb())), stdout: [jsonLine(RESULT)] };
    if (kind === 'taskkill') return { effect: () => fake.kill(Number(call.args[3])) };
    return {};
  });
  const jobs = new CadInstallJobs({
    root,
    bundledDir: bundled,
    bundledVersion: () => readBundledCadVersion(bundled),
    uv: '/uv',
    platform,
    system32: '/sys32',
    env: s.env ?? { PATH: '/bin' },
    spawn: fake.spawn,
    check: async () => OK_ROWS,
    onProgress: (p) => progress.push(p),
    killPid: (pid) => {
      killed.push(pid);
      fake.kill(pid);
    },
    now: () => new Date('2026-11-07T00:00:00.000Z'),
    ...s.deps,
  });
  const stages = (): string[] => progress.map((p) => p.stage).filter((st, i, a) => i === 0 || a[i - 1] !== st);
  return { root, bundled, jobs, fake, progress, killed, stages, kindOf };
}

const reasonOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'ok';
  } catch (error) {
    return error instanceof CadJobError ? error.reason : `throw:${String(error)}`;
  }
};

describe('UT-7130 導入のジョブは check → env → verify → record → cleanup の順で、進みを送る', () => {
  it.each(['win32', 'linux'] as const)('%s', async (platform) => {
    const venvInputs: CreateVenvInput[] = [];
    const t = setup({
      platform,
      deps: {
        createVenv: (input) => {
          venvInputs.push(input);
          return createVenv(input);
        },
      },
    });
    await t.jobs.run('install');
    expect(t.stages()).toEqual(['check', 'env', 'verify', 'record', 'cleanup']);
    const v = cadVersionPaths(t.root, '0.1.0', platform)!;
    expect(venvInputs).toHaveLength(1);
    expect(venvInputs[0]!.venv).toBe(v.venv);
    expect(venvInputs[0]!.lock).toBe(join(t.bundled, platform === 'win32' ? 'requirements-win.lock' : 'requirements-linux.lock'));
    expect(readFileSync(join(v.app, 'sv_cad', '__main__.py'), 'utf8')).toBe('print()\n');
    expect(existsSync(join(v.app, 'sv_cad', '__pycache__'))).toBe(false);
    const verify = t.fake.calls.find((c) => t.kindOf(c) === 'verify')!;
    expect(verify.command).toBe(v.python);
    expect(verify.args).toEqual(['-m', 'sv_cad', 'verify']);
    expect(verify.options.cwd).toBe(t.root);
    const record = readCadRecord(cadPaths(t.root).install, t.root, platform);
    expect(record.kind === 'ok' && record.record.current).toEqual({ version: '0.1.0', pythonVersion: '3.12.8', ocpVersion: '8.0.1', installedAt: '2026-11-07T00:00:00.000Z' });
    expect(record.kind === 'ok' && record.record.verification?.triangles).toBe(2);
    expect(existsSync(v.mark)).toBe(false);
    expect(existsSync(cadPaths(t.root).job)).toBe(false);
    expect(existsSync(join(t.root, 'work', 'verify'))).toBe(false);
  });
});

describe('UT-7131 job.json の created は版のフォルダを作る前に書き足し、python・uv-cache は入れない', () => {
  it('作る時点で created にあり、.incomplete がある', async () => {
    const t = setup();
    const seen: unknown[] = [];
    const versionDir = cadVersionPaths(t.root, '0.1.0', 'linux')!.dir;
    mkdirHook.fn = (path) => {
      if (path === versionDir) seen.push(readCadJob(cadPaths(t.root).job));
    };
    let marked = false;
    const t2 = setup({
      root: t.root,
      script: (_call, kind) => {
        if (kind === 'venv') marked = existsSync(join(versionDir, '.incomplete'));
        return undefined;
      },
    });
    await t2.jobs.run('install');
    expect(seen).toEqual([{ op: 'install', version: '0.1.0', startedAt: '2026-11-07T00:00:00.000Z', created: ['0.1.0'] }]);
    expect(JSON.stringify(seen)).not.toMatch(/python|uv-cache/);
    expect(marked).toBe(true);
  });
});

describe('UT-7132 点検の外れは何も作らずに止まり、env・verify の失敗は作った版を消して記録を変えない', () => {
  it('a 点検が noDisk', async () => {
    const rows: CadCheckRow[] = [OK_ROWS[0]!, { item: 'disk', ok: false, reason: 'noDisk' }, OK_ROWS[2]!];
    const t = setup({ deps: { check: async () => rows } });
    expect(await reasonOf(t.jobs.run('install'))).toBe('noDisk');
    expect(t.progress.some((p) => p.checks !== undefined && p.checks[1]!.reason === 'noDisk')).toBe(true);
    expect(existsSync(t.root)).toBe(false);
    expect(t.fake.calls).toHaveLength(0);
  });

  it('b createVenv が envFailed、c verify の子が error の行、d verify の GLB が empty', async () => {
    const cases: [string, Setup['script'], string][] = [
      ['b', (_c, k) => (k === 'sync' ? { code: 1 } : undefined), 'envFailed'],
      ['c', (_c, k) => (k === 'verify' ? { stdout: [jsonLine({ event: 'error', kind: 'env' })], code: 1 } : undefined), 'verifyFailed'],
      ['d', (_c, k) => undefined, 'verifyFailed'],
    ];
    for (const [name, script, reason] of cases) {
      let root = '';
      const t = setup({
        script:
          name === 'd'
            ? (c, k) =>
                k === 'verify'
                  ? { effect: () => void (mkdirSync(join(root, 'work', 'verify'), { recursive: true }), writeFileSync(join(root, 'work', 'verify', 'verify.glb'), buildGlb({ nodes: [{ name: 'empty' }], meshes: [] }))), stdout: [jsonLine(RESULT)] }
                  : undefined
            : script,
      });
      root = t.root;
      expect(await reasonOf(t.jobs.run('install')), name).toBe(reason);
      expect(t.progress.at(-1)!.failure).toBe(reason);
      expect(readdirSync(join(t.root, 'versions'))).toEqual([]);
      expect(existsSync(cadPaths(t.root).job)).toBe(false);
      expect(existsSync(cadPaths(t.root).install)).toBe(false);
    }
  });

  it('e 版 0.0.9 の記録がある update で envFailed', async () => {
    const root = join(tmp(), 'cad');
    mkdirSync(root);
    installed(root, '0.0.9');
    const before = readFileSync(cadPaths(root).install, 'utf8');
    const t = setup({ root, script: (_c, k) => (k === 'venv' ? { code: 1 } : undefined) });
    expect(await reasonOf(t.jobs.run('update'))).toBe('envFailed');
    expect(readdirSync(join(root, 'versions'))).toEqual(['0.0.9']);
    expect(readFileSync(cadPaths(root).install, 'utf8')).toBe(before);
  });
});

describe('UT-7133 子へ渡す環境: プロキシは uv にだけ写し、verify には写さない', () => {
  it('uv にはプロキシの 6 変数と UV_*、verify には UV_* と PYTHONPATH', async () => {
    const env = { PATH: '/bin', HTTPS_PROXY: 'h', HTTP_PROXY: 'p', NO_PROXY: 'n', https_proxy: 'h2', http_proxy: 'p2', no_proxy: 'n2', SECRET_TOKEN: 's' };
    const t = setup({ env });
    await t.jobs.run('install');
    const uvCalls = t.fake.calls.filter((c) => c.command === '/uv');
    expect(uvCalls.map((c) => c.args[0])).toEqual(['venv', 'pip']);
    for (const c of uvCalls) {
      for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy']) expect(c.options.env[k]).toBe(env[k as keyof typeof env]);
      expect(c.options.env['UV_PYTHON_INSTALL_DIR']).toBe(join(t.root, 'python'));
      expect(c.options.env['UV_CACHE_DIR']).toBe(join(t.root, 'uv-cache'));
      expect(c.options.env['SECRET_TOKEN']).toBeUndefined();
    }
    const verify = t.fake.calls.find((c) => t.kindOf(c) === 'verify')!;
    for (const k of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'SECRET_TOKEN']) expect(verify.options.env[k]).toBeUndefined();
    expect(verify.options.env).toMatchObject({ PATH: '/bin', UV_PYTHON_INSTALL_DIR: join(t.root, 'python'), UV_CACHE_DIR: join(t.root, 'uv-cache'), UV_NO_CONFIG: '1', UV_PYTHON_PREFERENCE: 'only-managed', PYTHONPATH: join(t.root, 'versions', '0.1.0', 'app'), PYTHONNOUSERSITE: '1' });
  });
});

describe('UT-7134 更新は新しい版を作ってから記録を切り替えて古い版を消し、同じ版の入れ直しは <版>.new から rename で入れ替える', () => {
  it('a update 0.0.9 → 0.1.0', async () => {
    const root = join(tmp(), 'cad');
    mkdirSync(root);
    installed(root, '0.0.9');
    mkdirSync(join(root, 'python'));
    mkdirSync(join(root, 'uv-cache'));
    let beforeRecord: string[] = [];
    const t = setup({
      root,
      deps: {
        onProgress: (p) => {
          if (p.stage === 'record' && beforeRecord.length === 0) beforeRecord = readdirSync(join(root, 'versions')).sort();
        },
      },
    });
    await t.jobs.run('update');
    expect(beforeRecord).toEqual(['0.0.9', '0.1.0']);
    expect(readdirSync(join(root, 'versions'))).toEqual(['0.1.0']);
    const r = readCadRecord(cadPaths(root).install, root, 'linux');
    expect(r.kind === 'ok' && r.record.current.version).toBe('0.1.0');
    expect(existsSync(join(root, 'python'))).toBe(true);
    expect(existsSync(join(root, 'uv-cache'))).toBe(true);
  });

  it('b 同じ版 0.1.0 の入れ直し', async () => {
    const root = join(tmp(), 'cad');
    mkdirSync(root);
    installed(root, '0.1.0');
    const seen: Record<string, string[]> = {};
    const t = setup({
      root,
      deps: {
        onProgress: (p) => {
          if (p.done === 0) seen[p.stage] ??= readdirSync(join(root, 'versions')).sort();
        },
      },
    });
    await t.jobs.run('install');
    expect(seen['verify']).toEqual(['0.1.0', '0.1.0.new']);
    expect(seen['cleanup']).toEqual(['0.1.0']);
    expect(readdirSync(join(root, 'versions'))).toEqual(['0.1.0']);
    expect(readFileSync(join(root, 'versions', '0.1.0', 'app', 'sv_cad', '__main__.py'), 'utf8')).toBe('print()\n');
    const r = readCadRecord(cadPaths(root).install, root, 'linux');
    expect(r.kind === 'ok' && r.record.current.pythonVersion).toBe('3.12.8');
  });
});

describe('UT-7135 取り除きは install.json を先に消してから木を消し、推論の部品の導入先に触れない', () => {
  function tree() {
    const parent = tmp();
    const root = join(parent, 'cad');
    mkdirSync(root);
    installed(root, '0.1.0');
    for (const d of ['python', 'uv-cache', 'work/x']) mkdirSync(join(root, d), { recursive: true });
    const inference = join(parent, 'inference');
    mkdirSync(inference);
    writeFileSync(join(inference, 'install.json'), '{}');
    return { root, inference, mtime: statSync(join(inference, 'install.json')).mtimeMs };
  }

  it('a remove', async () => {
    const { root, inference, mtime } = tree();
    const removed: string[] = [];
    const t = setup({
      root,
      deps: {
        rm: (p) => {
          removed.push(p);
          rmSync(p, { recursive: true, force: true });
        },
      },
    });
    await t.jobs.run('remove');
    const p = cadPaths(root);
    expect(removed.indexOf(p.install)).toBe(0);
    expect(removed.indexOf(p.versions)).toBeGreaterThan(0);
    expect(removed).toContain(p.job);
    expect(existsSync(root)).toBe(false);
    expect(readFileSync(join(inference, 'install.json'), 'utf8')).toBe('{}');
    expect(statSync(join(inference, 'install.json')).mtimeMs).toBe(mtime);
    expect(t.stages()).toEqual(['cleanup']);
  });

  it('b 知らないファイルは残す', async () => {
    const { root, inference } = tree();
    writeFileSync(join(root, 'notes.txt'), 'x');
    const t = setup({ root });
    await t.jobs.run('remove');
    expect(readdirSync(root)).toEqual(['notes.txt']);
    expect(existsSync(join(inference, 'install.json'))).toBe(true);
  });
});

describe('UT-7136 中止は子の木を終わらせて片付けてから返り、record の後は受けない', () => {
  it('a env の段の子の実行中に中止(win32)', async () => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((r) => (started = r));
    const t = setup({ platform: 'win32', script: (_c, k) => (k === 'sync' ? { hang: true, effect: () => started() } : undefined) });
    const job = reasonOf(t.jobs.run('install'));
    await running;
    await t.jobs.cancel();
    expect(existsSync(join(t.root, 'versions', '0.1.0'))).toBe(false);
    expect(existsSync(cadPaths(t.root).job)).toBe(false);
    const kill = t.fake.calls.find((c) => t.kindOf(c) === 'taskkill')!;
    const sync = t.fake.calls.find((c) => t.kindOf(c) === 'sync')!;
    expect(kill.command).toBe(join('/sys32', 'taskkill.exe'));
    expect(kill.args).toEqual(['/T', '/F', '/PID', String(sync.pid)]);
    expect(await job).toBe('cancelled');
  });

  it('b verify の段の子の実行中に中止(linux)', async () => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((r) => (started = r));
    const t = setup({ script: (_c, k) => (k === 'verify' ? { hang: true, effect: () => started() } : undefined) });
    const job = reasonOf(t.jobs.run('install'));
    await running;
    await t.jobs.cancel();
    const verify = t.fake.calls.find((c) => t.kindOf(c) === 'verify')!;
    expect(t.killed).toEqual([verify.pid]);
    expect(existsSync(join(t.root, 'versions', '0.1.0'))).toBe(false);
    expect(existsSync(cadPaths(t.root).job)).toBe(false);
    expect(await job).toBe('cancelled');
  });

  it('c record の段の後の中止は受けない、d ジョブが無いときは何もしない', async () => {
    let jobs: CadInstallJobs | null = null;
    const cancels: Promise<void>[] = [];
    const t = setup({
      deps: {
        onProgress: (p) => {
          if (p.stage === 'cleanup' && jobs !== null) cancels.push(jobs.cancel());
        },
      },
    });
    jobs = t.jobs;
    expect(await reasonOf(t.jobs.run('install'))).toBe('ok');
    await Promise.all(cancels);
    expect(cancels.length).toBeGreaterThan(0);
    expect(readCadRecord(cadPaths(t.root).install, t.root, 'linux').kind).toBe('ok');
    const calls = t.fake.calls.length;
    await t.jobs.cancel();
    expect(t.fake.calls).toHaveLength(calls);
  });
});

describe('UT-7137 未完の片付けは work・created・.incomplete を消し、remove のジョブは流し直す', () => {
  function leftover() {
    const root = join(tmp(), 'cad');
    mkdirSync(root);
    installed(root, '0.1.0');
    for (const w of ['a', 'b']) mkdirSync(join(root, 'work', w), { recursive: true });
    mkdirSync(join(root, 'versions', '0.2.0'), { recursive: true });
    writeFileSync(join(root, 'versions', '0.2.0', '.incomplete'), '');
    return root;
  }
  const job = (root: string, v: unknown) => writeFileSync(cadPaths(root).job, JSON.stringify(v));

  it('a job.json なし', () => {
    const root = leftover();
    setup({ root }).jobs.cleanupLeftover();
    expect(readdirSync(join(root, 'work'))).toEqual([]);
    expect(readdirSync(join(root, 'versions'))).toEqual(['0.1.0']);
  });

  it('b created が [0.1.0, 0.2.0]', () => {
    const root = leftover();
    job(root, { op: 'update', version: '0.2.0', startedAt: 't', created: ['0.1.0', '0.2.0'] });
    setup({ root }).jobs.cleanupLeftover();
    expect(readdirSync(join(root, 'work'))).toEqual([]);
    expect(readdirSync(join(root, 'versions'))).toEqual(['0.1.0']);
    expect(existsSync(cadPaths(root).job)).toBe(false);
  });

  it('c op が remove', () => {
    const root = leftover();
    job(root, { op: 'remove', version: '0.1.0', startedAt: 't', created: [] });
    setup({ root }).jobs.cleanupLeftover();
    expect(existsSync(root)).toBe(false);
  });

  it('d 0.2.0 の削除を 1 回失敗させる', () => {
    const root = leftover();
    job(root, { op: 'update', version: '0.2.0', startedAt: 't', created: ['0.1.0', '0.2.0'] });
    let failed = false;
    setup({
      root,
      deps: {
        rm: (p) => {
          if (p.endsWith('0.2.0') && !failed) {
            failed = true;
            throw new Error('EBUSY');
          }
          rmSync(p, { recursive: true, force: true });
        },
      },
    }).jobs.cleanupLeftover();
    expect(readdirSync(join(root, 'work'))).toEqual([]);
    expect(readdirSync(join(root, 'versions')).sort()).toEqual(['0.1.0', '0.2.0']);
    expect(existsSync(cadPaths(root).job)).toBe(true);
  });
});

describe('UT-W3028 導入のジョブの段・失敗・中止・片付けの分岐', () => {
  it('check の段の中止・verify の result の行が欠ける・同梱の版が無い・取り除きの削除の失敗・二重のジョブ', async () => {
    // check の段の中止(点検の間に中止を受けたら何も作らない)。
    let release: () => void = () => undefined;
    let checking: () => void = () => undefined;
    const inCheck = new Promise<void>((r) => (checking = r));
    const t1 = setup({
      deps: {
        check: () =>
          new Promise((resolve) => {
            checking();
            release = () => resolve(OK_ROWS);
          }),
      },
    });
    const job1 = reasonOf(t1.jobs.run('install'));
    await inCheck;
    expect(t1.jobs.job).toEqual({ op: 'install', stage: 'check' });
    const cancel1 = t1.jobs.cancel();
    release();
    await cancel1;
    expect(await job1).toBe('cancelled');
    expect(existsSync(t1.root)).toBe(false);
    // 二重のジョブは投げる。
    const t0 = setup({ script: (_c, k) => (k === 'sync' ? { hang: true } : undefined) });
    const running = reasonOf(t0.jobs.run('install'));
    await vi.waitFor(() => expect(t0.jobs.job?.stage).toBe('env'));
    expect(await reasonOf(t0.jobs.run('install'))).toMatch(/^throw:/);
    await t0.jobs.cancel();
    expect(await running).toBe('cancelled');

    // verify の子の result の行が欠ける・版が文字でない。
    for (const stdout of [[], [jsonLine({ event: 'result', python: 3, ocp: '8' })], [jsonLine({ event: 'result', python: '3.12', ocp: '' })]]) {
      const t = setup({ script: (_c, k) => (k === 'verify' ? { stdout } : undefined) });
      expect(await reasonOf(t.jobs.run('install'))).toBe('verifyFailed');
    }
    // verify の GLB が無い。
    const t2 = setup({ script: (_c, k) => (k === 'verify' ? { stdout: [jsonLine(RESULT)] } : undefined) });
    expect(await reasonOf(t2.jobs.run('install'))).toBe('verifyFailed');
    // 版の子を起こせない(spawn が投げる)。
    const t3 = setup({ script: (_c, k) => (k === 'venv' ? { throws: true } : undefined) });
    expect(await reasonOf(t3.jobs.run('install'))).toBe('envFailed');
    // 同梱の版が読めない。
    const t4 = setup({ deps: { bundledVersion: () => null } });
    expect(await reasonOf(t4.jobs.run('install'))).toBe('envFailed');
    // 取り除きの削除の失敗は job.json を残して次に回す。
    const root = join(tmp(), 'cad');
    mkdirSync(root);
    installed(root, '0.1.0');
    const t5 = setup({
      root,
      deps: {
        rm: (p) => {
          if (p.endsWith('versions')) throw new Error('EBUSY');
          rmSync(p, { recursive: true, force: true });
        },
      },
    });
    await t5.jobs.run('remove');
    expect(existsSync(cadPaths(root).install)).toBe(false);
    expect(existsSync(cadPaths(root).job)).toBe(true);
    // 導入先が無いときの取り除き。
    const t6 = setup();
    await t6.jobs.run('remove');
    expect(existsSync(t6.root)).toBe(false);
    // 既定の点検(OS の値)を通る口。
    const t7 = setup({ deps: { check: undefined, freeDiskBytes: () => 0, arch: 'x64' } });
    expect(await reasonOf(t7.jobs.run('install'))).toBe('noDisk');
  });
});

describe('UT-W3028 導入のジョブの分岐(子の出力の行・子の error の知らせ・pid の無い子・片付けの枝)', () => {
  /** error の知らせを出す子(実物の ChildLike の口だけ)。order で error と close の順を決める。 */
  function erroringSpawn(order: 'error-close' | 'close-error', pid: number | undefined = 99): SpawnLike {
    return () => {
      const emitter = new EventEmitter();
      const child: ChildLike = {
        pid,
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        once: (event: string, listener: (...a: never[]) => void) => emitter.once(event, listener as (...a: unknown[]) => void),
      };
      setTimeout(() => {
        for (const e of order === 'error-close' ? ['error', 'close'] : ['close', 'error']) emitter.emit(e, e === 'close' ? 0 : new Error('EACCES'));
      }, 0);
      return child;
    };
  }

  it('子の error の知らせは起こせなかった扱いで、前後の close・error を重ねて数えない', async () => {
    expect(await runCadChild(erroringSpawn('error-close'), 'x', [], { env: {} })).toEqual({ code: null, spawnFailed: true, error: null, result: null });
    expect(await runCadChild(erroringSpawn('close-error'), 'x', [], { env: {} })).toEqual({ code: 0, spawnFailed: false, error: null, result: null });
  });

  it('改行の無い最後の行・\\r\\n・ちょうど上限 +1 の行・進みの行・続く長すぎる行', async () => {
    const result = JSON.stringify({ event: 'result', python: '3.12.8', ocp: '8.0.1' });
    const long = 'x'.repeat(CHILD_LINE_MAX + 1);
    const t = setup({
      script: (_c, k) =>
        k === 'verify'
          ? {
              effect: () => void (mkdirSync(join(t.root, 'work', 'verify'), { recursive: true }), writeFileSync(join(t.root, 'work', 'verify', 'verify.glb'), quadGlb())),
              stdout: [jsonLine({ event: 'progress', done: 1, total: 2 }), `${long}\n`, 'y'.repeat(3000), 'y'.repeat(3000), 'tail\n', '\n', `${result}\r`],
            }
          : undefined,
    });
    expect(await reasonOf(t.jobs.run('install'))).toBe('ok');
  });

  it('pid の無い子の中止・ジョブの間の片付け・記録の無い片付けと取り除き', async () => {
    await killCadChild({ pid: undefined } as unknown as ChildLike, { platform: 'linux', system32: '/s', spawn: () => undefined as never });
    // 既定の SIGKILL(終わっている子は投げても外へ出さない)。
    await killCadChild({ pid: 2 ** 30 } as unknown as ChildLike, { platform: 'linux', system32: '/s', spawn: () => undefined as never });
    // ジョブの間は片付けない。
    const busy = setup({ script: (_c, k) => (k === 'sync' ? { hang: true } : undefined) });
    const run = reasonOf(busy.jobs.run('install'));
    await vi.waitFor(() => expect(busy.jobs.job?.stage).toBe('env'));
    mkdirSync(join(busy.root, 'work', 'keep'), { recursive: true });
    busy.jobs.cleanupLeftover();
    expect(existsSync(join(busy.root, 'work', 'keep'))).toBe(true);
    await busy.jobs.cancel();
    expect(await run).toBe('cancelled');
    // 記録が無いまま job.json の created を片付ける・読めない job.json。
    const root = join(tmp(), 'cad');
    mkdirSync(join(root, 'versions', '0.3.0'), { recursive: true });
    writeFileSync(cadPaths(root).job, JSON.stringify({ op: 'install', version: '0.3.0', startedAt: 't', created: ['0.3.0'] }));
    setup({ root }).jobs.cleanupLeftover();
    expect(readdirSync(join(root, 'versions'))).toEqual([]);
    writeFileSync(cadPaths(root).job, 'broken');
    setup({ root }).jobs.cleanupLeftover();
    expect(existsSync(cadPaths(root).job)).toBe(false);
    // 記録の壊れた導入先の取り除き。
    const broken = join(tmp(), 'cad');
    mkdirSync(broken);
    writeFileSync(cadPaths(broken).install, '{');
    await setup({ root: broken }).jobs.run('remove');
    expect(existsSync(broken)).toBe(false);
  });
});

describe('UT-7183 アプリの終了の口は走っている実行を中止の印にして子の木を終わらせ、run の終わりを待たず job.json を残し、以後は子を起こさない', () => {
  it('verify の段の子の実行中(linux)', async () => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((r) => (started = r));
    // 止めの合図を受けても終わらない子(run は終わらないまま)。
    const killed: number[] = [];
    const t = setup({ script: (_c, k) => (k === 'verify' ? { hang: true, effect: () => started() } : undefined), deps: { killPid: (pid) => void killed.push(pid) } });
    let settled = false;
    const job = reasonOf(t.jobs.run('install')).finally(() => (settled = true));
    await running;
    await t.jobs.shutdown();
    const verify = t.fake.calls.find((c) => t.kindOf(c) === 'verify')!;
    expect(killed).toEqual([verify.pid]);
    expect(settled).toBe(false);
    expect(existsSync(cadPaths(t.root).job)).toBe(true);
    // 子が終わってもジョブの片付けをせず(job.json と作りかけの版を残す)、次の段の子を起こさない。
    const calls = t.fake.calls.length;
    t.fake.kill(verify.pid);
    expect(await job).toBe('cancelled');
    expect(t.fake.calls).toHaveLength(calls);
    expect(existsSync(cadPaths(t.root).job)).toBe(true);
    expect(existsSync(join(t.root, 'versions', '0.1.0'))).toBe(true);
    expect(readCadRecord(cadPaths(t.root).install, t.root, 'linux').kind).toBe('none');
    // 以後のジョブは子を起こさない。
    expect(await reasonOf(t.jobs.run('install'))).toBe('cancelled');
    expect(t.fake.calls).toHaveLength(calls);
  });

  it('env の段の子の実行中(win32)は taskkill で木を終わらせる', async () => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((r) => (started = r));
    const t = setup({ platform: 'win32', script: (_c, k) => (k === 'sync' ? { hang: true, effect: () => started() } : undefined) });
    const job = reasonOf(t.jobs.run('install'));
    await running;
    await t.jobs.shutdown();
    const kill = t.fake.calls.find((c) => t.kindOf(c) === 'taskkill')!;
    const sync = t.fake.calls.find((c) => t.kindOf(c) === 'sync')!;
    expect(kill.args).toEqual(['/T', '/F', '/PID', String(sync.pid)]);
    expect(await job).toBe('cancelled');
    expect(existsSync(cadPaths(t.root).job)).toBe(true);
  });
});

describe('UT-W3036 終了の後に届いた導入・更新・取り除きの要求は子を起こさず cancelled で返る(導入のジョブの側)', () => {
  it('install・update・remove', async () => {
    const t = setup();
    installed(t.root, '0.0.9');
    await t.jobs.shutdown();
    for (const op of ['install', 'update', 'remove'] as const) expect(await reasonOf(t.jobs.run(op)), op).toBe('cancelled');
    expect(t.fake.calls).toHaveLength(0);
    expect(existsSync(cadPaths(t.root).job)).toBe(false);
    expect(readCadRecord(cadPaths(t.root).install, t.root, 'linux').kind).toBe('ok');
  });
});

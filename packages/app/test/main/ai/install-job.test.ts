// install-job.ts(詳細設計 §15.5.1・§15.5.3・§15.5.4、機能設計 §14.2.5)。導入先は一時フォルダ、子は偽の spawn。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_INSTALL_REASONS, type AiInstallProgress } from '../../../src/shared/ai-api.ts';
import type { CheckResult } from '../../../src/main/ai/install-check.ts';
import { CHILD_LINE_MAX, InstallJobs, type InstallJobDeps, VERIFY_ENV_REASONS, createLocalAdmin, hfRepoCacheDir, parseChildLine, selectPackageWith, verifyEnvReason } from '../../../src/main/ai/install-job.ts';
import { type InstallRecord, type JobRecord, ocrInstallState, parseInstallRecord, readJobRecord } from '../../../src/main/ai/inference-record.ts';
import { WSL_DISTRO } from '../../../src/main/ai/inference-paths.ts';
import { useTmp } from '../helpers.ts';
import { type ChildScript, type SpawnCall, fakeSpawn, jsonLine } from './fake-spawn.ts';
import { MODEL_IDS, installedModel, manifestJson, recordValue, rev } from './install-fixtures.ts';

const tmp = useTmp();
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const SYS = 'C:\\Windows\\System32';
const sys = (name: string): string => join(SYS, name);
const PKG: Record<string, string> = { 'pyproject.toml': 'p', 'requirements-win.lock': 'r', 'src/sv_inference/__main__.py': 'm', 'wsl/setup-root.sh': 'sr', 'wsl/setup-user.sh': 'su' };
const MARK = 'MARK-7f3a';
const TOKEN = `hf_${MARK}token`;
const LLAMA_WSL_URL = 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/llama-b12063-bin-ubuntu-cuda-x64.tar.gz';

/** 配布物の manifest(SAM・Qwen 2B・4B、段 1・2)。 */
function pkgManifest(version: string, files: Record<string, string> = PKG): Record<string, unknown> {
  const base = manifestJson();
  const llama = base['llama'] as { native: Record<string, unknown> };
  return manifestJson({
    version,
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hex(v)])),
    models: (base['models'] as unknown[]).slice(0, 3),
    tiers: (base['tiers'] as unknown[]).slice(0, 2),
    llama: { native: { ...llama.native, sha256: hex('llama-bin') }, wsl: { tag: 'b12063', url: LLAMA_WSL_URL, sha256: hex('llama-wsl') } },
    wslImage: { url: 'https://cloud-images.ubuntu.com/wsl/image.tar.gz', sha256: hex('wsl-image') },
  });
}

const subOf = (call: SpawnCall): string[] | null => {
  const i = call.args.indexOf('sv_inference');
  if (i >= 0) return call.args.slice(i + 1);
  // WSL2 の形は bin/run <版> <下位のコマンド>(詳細設計 §15.4)。
  const r = call.args.indexOf('/home/sv/inference/bin/run');
  return r < 0 ? null : call.args.slice(r + 2);
};
const argAfter = (call: SpawnCall, flag: string): string => call.args[call.args.indexOf(flag) + 1]!;
const SAMPLE = { event: 'result', precision: 'fp16', secondsPerFace: 1.5, peakGpuMiB: 4000, peakRamMiB: 9000 };
const BIM_SAMPLE = { event: 'result', ok: true, kind: 'bim', walls: 2, pipes: 1 };

interface Options {
  readonly version?: string;
  readonly record?: InstallRecord;
  /** tar が置く中身(manifest.json を除く)。 */
  readonly extracted?: Record<string, string>;
  readonly consent?: readonly string[] | null;
  readonly check?: CheckResult;
  readonly on?: (call: SpawnCall, h: Harness) => ChildScript | undefined;
  readonly deps?: Partial<InstallJobDeps>;
  /** 配布物の manifest(既定は pkgManifest)。 */
  readonly manifest?: (version: string) => Record<string, unknown>;
}

interface Harness {
  readonly jobs: InstallJobs;
  readonly root: string;
  readonly pkg: string;
  readonly progress: AiInstallProgress[];
  readonly calls: SpawnCall[];
  readonly log: string[];
  readonly running: () => number[];
  stages(): string[];
}

function harness(o: Options = {}): Harness {
  const base = tmp();
  const root = join(base, 'inference');
  const version = o.version ?? '1.2.3';
  const pkgDir = join(base, 'dl a&b');
  mkdirSync(pkgDir, { recursive: true });
  const pkg = join(pkgDir, `site-vantage-inference-${version}.zip`);
  writeFileSync(pkg, 'zip');
  if (o.record !== undefined) {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'install.json'), JSON.stringify(o.record));
  }
  const log: string[] = [];
  const progress: AiInstallProgress[] = [];
  let h: Harness;
  const fake = fakeSpawn((call) => {
    log.push(`spawn ${basename(call.command)} ${call.args.join(' ')}`);
    const over = o.on?.(call, h);
    if (over !== undefined) return over;
    const name = basename(call.command);
    if (name === 'tar.exe') {
      const dest = argAfter(call, '-C');
      if (basename(dest) === 'llama') return {};
      return {
        effect: () => {
          const files = o.extracted ?? PKG;
          for (const [k, v] of Object.entries(files)) {
            mkdirSync(dirname(join(dest, k)), { recursive: true });
            writeFileSync(join(dest, k), v);
          }
          writeFileSync(join(dest, 'manifest.json'), JSON.stringify(o.manifest?.(version) ?? pkgManifest(version)));
        },
      };
    }
    if (name === 'curl.exe') {
      const url = call.args.at(-1)!;
      return { effect: () => writeFileSync(argAfter(call, '--output'), url.includes('llama') ? 'llama-bin' : 'wsl-image') };
    }
    if (name === 'taskkill.exe') return { effect: () => fake.kill(Number(call.args.at(-1))) };
    const sub = subOf(call);
    if (sub !== null) {
      if (sub[0] === 'verify' && sub[1] === 'sample') return { stdout: [jsonLine(SAMPLE)] };
      if (sub[0] === 'verify' && sub[1] === 'bim') return { stdout: [jsonLine(BIM_SAMPLE)] };
      if (sub[0] === 'fetch') return { stdout: [jsonLine({ event: 'progress', done: 1, total: 1 }), jsonLine({ event: 'result' })] };
      return {};
    }
    if (name === 'wsl.exe' && call.args.includes('nvidia-smi')) return { stdout: ['GPU 0: RTX 2060 (UUID: GPU-1)\n'] };
    return {};
  });
  const jobs = createLocalAdmin({
    root,
    tokens: { get: () => TOKEN, set: () => undefined, clear: () => undefined, saved: true },
    spawn: fake.spawn,
    selectPackage: async () => pkg,
    stopInference: async () => void log.push('stop'),
    check: async () => o.check ?? { ok: true, rows: [{ item: 'os', ok: true }], requiredDiskBytes: 1 },
    platform: 'win32',
    system32: SYS,
    env: { PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', HF_TOKEN: TOKEN, SECRET: MARK },
    now: () => new Date('2026-11-03T01:02:03.000Z'),
    rm: (p) => {
      log.push(`rm ${p}`);
      rmSyncDefault(p);
    },
    ...o.deps,
  });
  const consent = o.consent === undefined ? [MODEL_IDS.sam, MODEL_IDS.q2, MODEL_IDS.q4] : o.consent;
  jobs.onProgress((p) => {
    progress.push(p);
    if (p.stage === 'consent' && consent !== null) queueMicrotask(() => void jobs.consent(consent.filter((id) => p.models!.some((m) => m.id === id)), true));
  });
  h = {
    jobs,
    root,
    pkg,
    progress,
    calls: fake.calls,
    log,
    running: fake.running,
    stages: () => progress.map((p) => p.stage).filter((s, i, a) => i === 0 || a[i - 1] !== s),
  };
  return h;
}

const rmSyncDefault = (p: string): void => rmSync(p, { recursive: true, force: true });

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, 'utf8'));
const recordOf = (h: Harness): InstallRecord => readJson(join(h.root, 'install.json')) as InstallRecord;
const isSidecar = (sub: string) => (c: SpawnCall) => subOf(c)?.[0] === sub;
const failureOf = (h: Harness) => h.progress.find((p) => p.failure !== undefined)?.failure;

describe('導入', () => {
  it('UT-1669 段の順に進み、最後に記録を書く', async () => {
    const h = harness({
      consent: [MODEL_IDS.sam, MODEL_IDS.q2],
      on: (call) => {
        if (subOf(call)?.[1] === 'sample') expect(existsSync(join(h.root, 'install.json'))).toBe(false);
        return undefined;
      },
    });
    await h.jobs.install('install');
    expect(h.stages()).toEqual(['select', 'extract', 'hash', 'check', 'env', 'verifyEnv', 'selectModels', 'consent', 'fetch', 'verifySample', 'record']);
    expect(recordOf(h)).toMatchObject({ version: 1, current: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'gpu' }, previous: null, distro: null });
    expect(existsSync(join(h.root, 'job.json'))).toBe(false);
    expect(existsSync(join(h.root, 'versions', '1.2.3', '.incomplete'))).toBe(false);
    expect(h.jobs.info()).toEqual({ installed: true, version: '1.2.3', tokenSaved: true, job: null, variant: 'gpu', bundledVersion: null });
    // 段 1(Qwen 2B)だけを確かめ、記録に残す。
    expect(recordOf(h).verification['1.2.3']!.tiers).toEqual({ '1': { precision: 'fp16', secondsPerFace: 1.5, peakGpuMiB: 4000, peakRamMiB: 9000 } });
  });

  it('UT-1664 job.json の created は作る前に書き足す', async () => {
    const seen: { kind: string; job: JobRecord }[] = [];
    const h = harness({
      on: (call, hh) => {
        const job = readJobRecord(hh.root);
        if (job.state !== 'ok') return undefined;
        if (basename(call.command) === 'tar.exe' && !call.args.at(-1)!.endsWith('llama')) seen.push({ kind: 'version', job: job.job });
        if (subOf(call)?.[0] === 'fetch') seen.push({ kind: argAfter(call, '--repo'), job: job.job });
        return undefined;
      },
    });
    await h.jobs.install('install');
    expect(seen.map((s) => s.kind)).toEqual(['version', 'facebook/sam3.1', 'Qwen/Qwen3-VL-2B-Instruct-GGUF', 'Qwen/Qwen3-VL-4B-Instruct-GGUF']);
    expect(seen[0]!.job).toMatchObject({ op: 'install', version: '1.2.3', form: 'native', startedAt: '2026-11-03T01:02:03.000Z' });
    expect(seen[0]!.job.created).toEqual([{ kind: 'version', version: '1.2.3' }]);
    expect(seen[1]!.job.created).toContainEqual({ kind: 'model', id: MODEL_IDS.sam, repo: 'facebook/sam3.1' });
    expect(seen[3]!.job.created).toContainEqual({ kind: 'model', id: MODEL_IDS.q4, repo: 'Qwen/Qwen3-VL-4B-Instruct-GGUF' });
  });

  it('UT-1667 展開の後のハッシュは余分・欠け・不一致を 1 つでも見つけたら packageHash', async () => {
    const variants: [string, Record<string, string>][] = [
      ['b', { ...PKG, 'extra.txt': 'x' }],
      ['c', Object.fromEntries(Object.entries(PKG).slice(1))],
      ['d', { ...PKG, 'pyproject.toml': 'P' }],
    ];
    for (const [name, extracted] of variants) {
      const h = harness({ extracted });
      await expect(h.jobs.install('install'), name).rejects.toMatchObject({ kind: 'inference', reason: 'packageHash' });
      expect(h.stages(), name).not.toContain('check');
      expect(existsSync(join(h.root, 'install.json')), name).toBe(false);
    }
    const a = harness();
    await a.jobs.install('install');
    expect(a.stages()).toContain('check');
  });

  it('UT-1668 展開は System32 の tar.exe に決まった引数で行う', async () => {
    const h = harness();
    await h.jobs.install('install');
    const tar = h.calls.find((c) => basename(c.command) === 'tar.exe')!;
    expect(h.pkg).toMatch(/ a&b/);
    expect(tar.command).toBe(sys('tar.exe'));
    expect(tar.args).toEqual(['-x', '-f', h.pkg, '-C', join(h.root, 'versions', '1.2.3')]);
    expect(tar.options.shell).toBe(false);
  });

  it('UT-1670 env の段は uv venv と uv pip sync を決まった引数で流す', async () => {
    const h = harness();
    await h.jobs.install('install');
    const dir = join(h.root, 'versions', '1.2.3');
    const uv = h.calls.filter((c) => c.command === 'uv');
    expect(uv.map((c) => c.args)).toEqual([
      ['venv', '--python', '3.12', join(dir, '.venv')],
      ['pip', 'sync', join(dir, 'requirements-win.lock'), '--python', join(dir, '.venv', 'Scripts', 'python.exe')],
    ]);
    expect(uv.every((c) => c.options.cwd === dir && c.options.shell === false)).toBe(true);
    // llama.native を curl.exe で取り、llama/ へ展開する。
    expect(h.calls.find((c) => basename(c.command) === 'curl.exe')!.command).toBe(sys('curl.exe'));
    expect(h.calls.some((c) => basename(c.command) === 'tar.exe' && argAfter(c, '-C') === join(dir, 'llama'))).toBe(true);
  });

  it('UT-1681 同意したモデルだけを取り、同意の日時を記録に残す', async () => {
    const h = harness({ consent: [MODEL_IDS.sam, MODEL_IDS.q2] });
    await h.jobs.install('install');
    expect(h.progress.find((p) => p.stage === 'consent')!.models!.map((m) => m.id)).toEqual([MODEL_IDS.sam, MODEL_IDS.q2, MODEL_IDS.q4]);
    expect(h.calls.filter(isSidecar('fetch'))).toHaveLength(2);
    const models = recordOf(h).models;
    expect(Object.keys(models)).toEqual([MODEL_IDS.sam, MODEL_IDS.q2]);
    for (const m of Object.values(models)) {
      expect(m).toEqual({ revision: expect.stringMatching(/^[0-9a-f]{40}$/), licenseName: expect.any(String), licenseUrl: expect.stringMatching(/^https:\/\//), consentAt: '2026-11-03T01:02:03.000Z' });
    }
  });

  it('UT-1680 fetch.py へ token を標準入力の 1 行目で渡して閉じ、403 は gated で止める', async () => {
    const a = harness({ consent: [MODEL_IDS.sam, MODEL_IDS.q2] });
    await a.jobs.install('install');
    const fetches = a.calls.filter(isSidecar('fetch'));
    expect(fetches.map((c) => subOf(c))).toEqual([
      ['fetch', '--repo', 'facebook/sam3.1', '--revision', '1'.repeat(40)],
      ['fetch', '--repo', 'Qwen/Qwen3-VL-2B-Instruct-GGUF', '--revision', '2'.repeat(40), '--include', 'Qwen3VL-2B-Instruct-Q8_0.gguf', '--include', 'mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf'],
    ]);
    for (const c of fetches) {
      expect(c.args.join(' ')).not.toContain(MARK);
      expect(c.stdin).toBe(`${TOKEN}\n`);
      expect(c.stdinEnded).toBe(true);
      expect(c.options.env['HF_TOKEN']).toBeUndefined();
      expect(JSON.stringify(c.options.env)).not.toContain(MARK);
      expect(c.options.env['HF_HOME']).toBe(join(a.root, 'models'));
    }
    const b = harness({ consent: [MODEL_IDS.sam, MODEL_IDS.q2], on: (c) => (subOf(c)?.[0] === 'fetch' && argAfter(c, '--repo') === 'facebook/sam3.1' ? { stdout: [jsonLine({ event: 'error', kind: 'gated' })], code: 3 } : undefined) });
    await expect(b.jobs.install('install')).rejects.toMatchObject({ reason: 'gated' });
    expect(b.calls.filter(isSidecar('fetch'))).toHaveLength(1);
    expect(failureOf(b)).toBe('gated');
    expect(existsSync(join(b.root, 'install.json'))).toBe(false);
  });

  it('UT-1679 子の進みは 4 KiB までの JSON の行だけを読み、画面へは種別だけを渡す', async () => {
    const pad = (done: number, size: number): string => {
      const head = JSON.stringify({ event: 'progress', done, total: 3, pad: '' });
      return `${JSON.stringify({ event: 'progress', done, total: 3, pad: 'x'.repeat(size - head.length) })}\n`;
    };
    expect(Buffer.byteLength(pad(2, CHILD_LINE_MAX))).toBe(CHILD_LINE_MAX + 1);
    const h = harness({
      consent: [MODEL_IDS.sam],
      on: (c) =>
        subOf(c)?.[0] === 'fetch'
          ? {
              stdout: [jsonLine({ event: 'progress', done: 1, total: 3 }), pad(2, CHILD_LINE_MAX), pad(3, CHILD_LINE_MAX + 1), `not json ${MARK}\n`, jsonLine({ event: 'error', kind: 'gated', path: `C:\\Users\\${MARK}\\x`, detail: MARK })],
              stderr: `Traceback ${MARK} ${c.command}`,
              code: 1,
            }
          : undefined,
    });
    await expect(h.jobs.install('install')).rejects.toMatchObject({ reason: 'gated' });
    const fetchProgress = h.progress.filter((p) => p.stage === 'fetch' && p.total === 3).map((p) => p.done);
    expect(fetchProgress).toEqual([1, 2]);
    const text = JSON.stringify(h.progress);
    expect(text).not.toContain(MARK);
    expect(text).not.toContain(h.root);
    expect(failureOf(h)).toBe('gated');
  });
});

describe('WSL2 と更新・戻し・取り除き', () => {
  const failEnv = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined);

  it('UT-1671 verifyEnv に通らなければ askWsl で時間切れなしに待ち、continueWsl で WSL2 の段へ進む', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
    const a = harness({ on: failEnv });
    const done = a.jobs.install('install');
    await vi.waitFor(() => expect(a.jobs.info().job?.stage).toBe('askWsl'), { interval: 1 });
    vi.advanceTimersByTime(24 * 3600 * 1000);
    await Promise.resolve();
    expect(a.jobs.info().job?.stage).toBe('askWsl');
    await a.jobs.install('continueWsl');
    await done;
    const stages = a.stages();
    expect(stages.slice(stages.indexOf('askWsl'))).toEqual(['askWsl', 'wslImage', 'wslImport', 'wslSetup', 'verifyEnv', 'selectModels', 'consent', 'fetch', 'verifySample', 'record']);
    expect(recordOf(a)).toMatchObject({ current: { form: 'wsl' }, distro: WSL_DISTRO });
    vi.useRealTimers();

    const b = harness({ on: failEnv });
    const p = b.jobs.install('install');
    await vi.waitFor(() => expect(b.jobs.info().job?.stage).toBe('askWsl'));
    await b.jobs.cancelInstall();
    await expect(p).rejects.toMatchObject({ kind: 'aborted', reason: 'cancelled' });
    expect(b.stages().slice(-2)).toEqual(['cleanup', 'askWsl']);
    expect(existsSync(join(b.root, 'install.json'))).toBe(false);
    expect(existsSync(join(b.root, 'versions', '1.2.3'))).toBe(false);
    expect(existsSync(join(b.root, 'job.json'))).toBe(false);
  });

  it('UT-1672 WSL2 のディストリビューションは決まった引数で作り、イメージのハッシュを確かめる', async () => {
    const answer = (h: { jobs: InstallJobs }) => vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('askWsl')).then(() => h.jobs.install('continueWsl'));
    const a = harness({ on: failEnv });
    const pa = a.jobs.install('install');
    await answer(a);
    await pa;
    const dir = join(a.root, 'versions', '1.2.3');
    const wslCalls = a.calls.filter((c) => (basename(c.command) === 'wsl.exe' && subOf(c) === null) || (basename(c.command) === 'curl.exe' && !c.args.at(-1)!.includes('llama')));
    expect(wslCalls.map((c) => [basename(c.command), ...c.args])).toEqual([
      ['wsl.exe', '--status'],
      ['curl.exe', '--fail', '--location', '--progress-bar', '--show-error', '--proto', '=https', '--output', join(a.root, 'downloads', 'wsl-image.tar.gz'), 'https://cloud-images.ubuntu.com/wsl/image.tar.gz'],
      ['wsl.exe', '--import', WSL_DISTRO, join(a.root, 'wsl'), join(a.root, 'downloads', 'wsl-image.tar.gz'), '--version', '2'],
      ['wsl.exe', '-d', WSL_DISTRO, '-u', 'root', '--exec', '/bin/bash', join(dir, 'wsl', 'setup-root.sh'), '1.2.3', dir],
      ['wsl.exe', '-d', WSL_DISTRO, '-u', 'sv', '--cd', '/home/sv', '--exec', '/bin/bash', join(dir, 'wsl', 'setup-user.sh'), '1.2.3', dir, LLAMA_WSL_URL, hex('llama-wsl')],
      ['wsl.exe', '-d', WSL_DISTRO, '--exec', 'nvidia-smi', '-L'],
    ]);
    expect(wslCalls.every((c) => c.options.shell === false && (basename(c.command) !== 'wsl.exe' || c.options.env['WSL_UTF8'] === '1'))).toBe(true);
    // WSL2 の形の確かめと取得は wsl.exe 経由。
    expect(a.calls.filter(isSidecar('fetch')).every((c) => basename(c.command) === 'wsl.exe')).toBe(true);

    const b = harness({ on: (c) => (basename(c.command) === 'curl.exe' && !c.args.at(-1)!.includes('llama') ? { effect: () => writeFileSync(argAfter(c, '--output'), 'tampered') } : failEnv(c)) });
    const pb = b.jobs.install('install');
    await answer(b);
    await expect(pb).rejects.toMatchObject({ reason: 'envFailed' });
    expect(b.calls.some((c) => c.args.includes('--import'))).toBe(false);
  });

  it('UT-1673 更新は新しい版を別に作り、足りないモデルだけを取り、記録の今と前を書き換える', async () => {
    const h = harness({ version: '1.3.0', record: recordValue(['sam', 'q2']) });
    const old = join(h.root, 'versions', '1.2.3');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'keep.txt'), 'old');
    const mtime = statSync(join(old, 'keep.txt')).mtimeMs;
    await h.jobs.install('update');
    expect(h.progress.find((p) => p.stage === 'consent')!.models!.map((m) => m.id)).toEqual([MODEL_IDS.q4]);
    expect(h.calls.filter(isSidecar('fetch')).map((c) => argAfter(c, '--repo'))).toEqual(['Qwen/Qwen3-VL-4B-Instruct-GGUF']);
    expect(readFileSync(join(old, 'keep.txt'), 'utf8')).toBe('old');
    expect(statSync(join(old, 'keep.txt')).mtimeMs).toBe(mtime);
    const r = recordOf(h);
    expect(r.current.version).toBe('1.3.0');
    expect(r.previous?.version).toBe('1.2.3');
    expect(Object.keys(r.models).sort()).toEqual([MODEL_IDS.q2, MODEL_IDS.q4, MODEL_IDS.sam].sort());
    expect(r.models[MODEL_IDS.sam]).toEqual(installedModel('sam'));
  });

  it('UT-1674 途中の段で失敗したら記録を書かず、未完の片付けを流す', async () => {
    const fails: [string, string, (c: SpawnCall) => ChildScript | undefined, CheckResult?][] = [
      ['extract', 'packageHash', (c) => (basename(c.command) === 'tar.exe' ? { code: 2 } : undefined)],
      ['check', 'noGpu', () => undefined, { ok: false, rows: [{ item: 'gpu', ok: false, reason: 'noGpu' }], requiredDiskBytes: 1 }],
      ['env', 'envFailed', (c) => (c.command === 'uv' ? { code: 1 } : undefined)],
      ['fetch', 'fetchFailed', (c) => (subOf(c)?.[0] === 'fetch' ? { code: 1 } : undefined)],
      ['verifySample', 'verifyFailed', (c) => (subOf(c)?.[1] === 'sample' ? { code: 1 } : undefined)],
    ];
    for (const op of ['install', 'update'] as const) {
      for (const [stage, reason, on, check] of fails) {
        const before = recordValue(['sam']);
        const h = harness({ version: '1.3.0', on, ...(check === undefined ? {} : { check }), ...(op === 'update' ? { record: before } : {}) });
        await expect(h.jobs.install(op), `${op} ${stage}`).rejects.toMatchObject({ kind: 'inference', reason });
        if (op === 'install') expect(existsSync(join(h.root, 'install.json'))).toBe(false);
        else expect(recordOf(h)).toEqual(before);
        expect(existsSync(join(h.root, 'versions', '1.3.0')), `${op} ${stage}`).toBe(false);
        expect(existsSync(join(h.root, 'job.json'))).toBe(false);
        expect(failureOf(h)).toBe(reason);
        expect(h.progress.at(-1)).toMatchObject({ stage, failure: reason });
      }
    }
  });

  it('UT-1675 戻しは今と前を入れ替え、verifyEnv に通らなければ入れ替えを戻す', async () => {
    const before = recordValue(['sam'], { current: { version: '1.3.0', form: 'native', apiVersion: 1, variant: 'gpu' }, previous: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'gpu' } });
    const a = harness({ record: before });
    await a.jobs.install('rollback');
    expect(recordOf(a)).toMatchObject({ current: { version: '1.2.3' }, previous: { version: '1.3.0' } });
    expect(a.calls.filter(isSidecar('verify'))[0]!.command).toBe(join(a.root, 'versions', '1.2.3', '.venv', 'Scripts', 'python.exe'));

    const b = harness({ record: before, on: (c) => (subOf(c)?.[1] === 'env' ? { code: 1 } : undefined) });
    await expect(b.jobs.install('rollback')).rejects.toMatchObject({ reason: 'verifyFailed' });
    expect(recordOf(b)).toEqual(before);
    expect(b.jobs.info().version).toBe('1.3.0');
  });

  it('UT-1676 取り除きは推論の部品を止めてから記録を先に消し、ラベルと token を残す', async () => {
    const user = tmp();
    writeFileSync(join(user, 'hf-token.json'), '{"version":1,"token":"x"}');
    mkdirSync(join(user, 'labels'));
    writeFileSync(join(user, 'labels', 'a.json'), '{}');
    const h = harness({
      record: recordValue(['sam'], { current: { version: '1.2.3', form: 'wsl', apiVersion: 1, variant: 'gpu' }, distro: WSL_DISTRO }),
      deps: {},
      on: (c) => (c.args.includes('--unregister') ? { effect: () => void h.log.push('job.json at unregister: ' + String(existsSync(join(h.root, 'job.json')))) } : undefined),
    });
    mkdirSync(join(h.root, 'versions', '1.2.3'), { recursive: true });
    mkdirSync(join(h.root, 'models', 'hub'), { recursive: true });
    mkdirSync(join(h.root, 'wsl'), { recursive: true });
    await h.jobs.install('remove');
    const steps = h.log.filter((l) => l === 'stop' || l.startsWith('rm ') || l.includes('--unregister') || l.startsWith('job.json'));
    expect(steps).toEqual([
      'stop',
      `rm ${join(h.root, 'install.json')}`,
      `rm ${join(h.root, 'versions')}`,
      `rm ${join(h.root, 'models')}`,
      `rm ${join(h.root, 'downloads')}`,
      `rm ${join(h.root, 'python')}`,
      `rm ${join(h.root, 'uv-cache')}`,
      `spawn wsl.exe --unregister ${WSL_DISTRO}`,
      'job.json at unregister: true',
      `rm ${join(h.root, 'wsl')}`,
      `rm ${join(h.root, 'job.json')}`,
    ]);
    expect(h.progress.some((p) => p.stage === 'cleanup')).toBe(true);
    expect(existsSync(join(h.root, 'install.json'))).toBe(false);
    expect(existsSync(join(h.root, 'job.json'))).toBe(false);
    expect(existsSync(join(user, 'hf-token.json'))).toBe(true);
    expect(existsSync(join(user, 'labels', 'a.json'))).toBe(true);
    expect(h.jobs.info()).toMatchObject({ installed: false, version: null });
  });
});

describe('中止・同時・片付け', () => {
  it('UT-1677 中止は子プロセスの木を終わらせて片付け、record の後は受けない', async () => {
    const a = harness({ on: (c, h) => (subOf(c)?.[0] === 'fetch' ? { hang: true, effect: () => queueMicrotask(() => void h.jobs.cancelInstall()) } : undefined) });
    await expect(a.jobs.install('install')).rejects.toMatchObject({ kind: 'aborted', reason: 'cancelled' });
    const fetchPid = a.calls.find(isSidecar('fetch'))!.pid;
    const kill = a.calls.find((c) => basename(c.command) === 'taskkill.exe')!;
    expect(kill.command).toBe(sys('taskkill.exe'));
    expect(kill.args).toEqual(['/T', '/F', '/PID', String(fetchPid)]);
    expect(failureOf(a)).toBe('cancelled');
    expect(a.running()).toEqual([]);
    expect(existsSync(join(a.root, 'versions', '1.2.3'))).toBe(false);

    const b = harness({ consent: null });
    b.jobs.onProgress((p) => {
      if (p.stage === 'consent') queueMicrotask(() => void b.jobs.cancelInstall());
    });
    await expect(b.jobs.install('install')).rejects.toMatchObject({ reason: 'cancelled' });
    expect(b.calls.some((c) => basename(c.command) === 'taskkill.exe')).toBe(false);
    expect(b.running()).toEqual([]);
    expect(b.stages()).toContain('cleanup');

    const c = harness();
    c.jobs.onProgress((p) => {
      if (p.stage === 'record') void c.jobs.cancelInstall();
    });
    await c.jobs.install('install');
    expect(failureOf(c)).toBeUndefined();
    expect(recordOf(c).current.version).toBe('1.2.3');
  });

  it('UT-1678 ジョブは同時に 1 つ', async () => {
    const h = harness({ consent: null });
    const p = h.jobs.install('install');
    await vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('consent'));
    const job = readFileSync(join(h.root, 'job.json'), 'utf8');
    for (const op of ['install', 'update', 'rollback', 'remove'] as const) await expect(h.jobs.install(op)).rejects.toMatchObject({ kind: 'busy' });
    expect(h.jobs.info().job).toEqual({ op: 'install', stage: 'consent' });
    expect(readFileSync(join(h.root, 'job.json'), 'utf8')).toBe(job);
    await h.jobs.consent([MODEL_IDS.sam], true);
    await p;
  });

  it('UT-1682 job.json が無いときの片付けは .incomplete の版のフォルダだけを消す', async () => {
    const h = harness();
    for (const v of ['1.3.0', '1.2.3']) mkdirSync(join(h.root, 'versions', v), { recursive: true });
    writeFileSync(join(h.root, 'versions', '1.3.0', '.incomplete'), '');
    mkdirSync(join(h.root, 'models', 'hub'), { recursive: true });
    mkdirSync(join(h.root, 'wsl'), { recursive: true });
    await h.jobs.cleanup();
    expect(existsSync(join(h.root, 'versions', '1.3.0'))).toBe(false);
    for (const p of [['versions', '1.2.3'], ['models', 'hub'], ['wsl']]) expect(existsSync(join(h.root, ...p))).toBe(true);
    expect(h.calls).toEqual([]);
  });

  it('UT-1683 job.json があるときの片付けは記録が指さない created を消し、消せないものを次に回す', async () => {
    const setup = (distro: InstallRecord['distro'], rm?: (p: string) => void) => {
      const h = harness({ record: recordValue(['sam'], { distro }), ...(rm === undefined ? {} : { deps: { rm } }) });
      for (const v of ['1.3.0', '1.2.3']) mkdirSync(join(h.root, 'versions', v), { recursive: true });
      mkdirSync(hfRepoCacheDir(join(h.root, 'models'), 'org/x'), { recursive: true });
      mkdirSync(hfRepoCacheDir(join(h.root, 'models'), 'facebook/sam3.1'), { recursive: true });
      const job: JobRecord = {
        op: 'install',
        version: '1.3.0',
        form: 'wsl',
        startedAt: '2026-11-03T00:00:00.000Z',
        created: [{ kind: 'version', version: '1.3.0' }, { kind: 'version', version: '1.2.3' }, { kind: 'distro' }, { kind: 'model', id: 'x', repo: 'org/x' }, { kind: 'model', id: MODEL_IDS.sam, repo: 'facebook/sam3.1' }],
      };
      writeFileSync(join(h.root, 'job.json'), JSON.stringify(job));
      return h;
    };
    const a = setup(null);
    await a.jobs.cleanup();
    expect(existsSync(join(a.root, 'versions', '1.3.0'))).toBe(false);
    expect(existsSync(hfRepoCacheDir(join(a.root, 'models'), 'org/x'))).toBe(false);
    expect(existsSync(hfRepoCacheDir(join(a.root, 'models'), 'facebook/sam3.1'))).toBe(true);
    expect(a.calls.map((c) => c.args)).toEqual([['--unregister', WSL_DISTRO]]);
    expect(existsSync(join(a.root, 'job.json'))).toBe(false);
    expect(existsSync(join(a.root, 'versions', '1.2.3'))).toBe(true);

    const b = setup(WSL_DISTRO);
    await b.jobs.cleanup();
    expect(b.calls).toEqual([]);
    expect(existsSync(join(b.root, 'versions', '1.2.3'))).toBe(true);

    let failing = true;
    const c = setup(WSL_DISTRO, (p) => {
      if (failing && p.endsWith('1.3.0')) throw new Error('EBUSY');
      rmSyncDefault(p);
    });
    await c.jobs.cleanup();
    expect(existsSync(join(c.root, 'versions', '1.3.0'))).toBe(true);
    expect((readJson(join(c.root, 'job.json')) as JobRecord).created).toEqual([{ kind: 'version', version: '1.3.0' }]);
    failing = false;
    await c.jobs.cleanup();
    expect(existsSync(join(c.root, 'versions', '1.3.0'))).toBe(false);
    expect(existsSync(join(c.root, 'job.json'))).toBe(false);
  });
});

describe('install-job の分岐', () => {
  it('UT-W922 段ごとの失敗と中止で、片付けが 1 回流れ、job.json と子が残らず、記録は失敗の前のまま', async () => {
    const failEnvNative = (c: SpawnCall): boolean => subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe';
    type Case = { readonly name: string; readonly on?: (c: SpawnCall, h: Harness) => ChildScript | undefined; readonly wsl?: boolean; readonly cancelAt?: string; readonly select?: null; readonly check?: CheckResult };
    const cases: Case[] = [
      { name: 'select', select: null },
      { name: 'extract-spawn', on: (c) => (basename(c.command) === 'tar.exe' ? { throws: true } : undefined) },
      { name: 'hash-manifest', on: (c) => (basename(c.command) === 'tar.exe' && !c.args.at(-1)!.endsWith('llama') ? { effect: () => writeFileSync(join(argAfter(c, '-C'), 'manifest.json'), '{') } : undefined) },
      { name: 'check', check: { ok: false, rows: [{ item: 'os', ok: false, reason: 'unsupportedOs' }], requiredDiskBytes: 1 } },
      { name: 'env-curl', on: (c) => (basename(c.command) === 'curl.exe' ? { code: 22 } : undefined) },
      { name: 'verifyEnv-update', on: (c) => (failEnvNative(c) ? { code: 1 } : undefined) },
      { name: 'askWsl-cancel', on: (c) => (failEnvNative(c) ? { code: 1 } : undefined), cancelAt: 'askWsl' },
      { name: 'wslImage', wsl: true, on: (c) => (failEnvNative(c) ? { code: 1 } : c.args[0] === '--status' ? { code: 1 } : undefined) },
      { name: 'wslImport', wsl: true, on: (c) => (failEnvNative(c) ? { code: 1 } : c.args.includes('--import') ? { code: 1 } : undefined) },
      { name: 'wslSetup', wsl: true, on: (c) => (failEnvNative(c) ? { code: 1 } : c.args.includes('nvidia-smi') ? { code: 1 } : undefined) },
      { name: 'verifyEnv-wsl', wsl: true, on: (c) => (subOf(c)?.[1] === 'env' ? { code: 1 } : undefined) },
      { name: 'selectModels-cancel', cancelAt: 'selectModels' },
      { name: 'consent-cancel', cancelAt: 'consent' },
      { name: 'fetch-hang-cancel', on: (c) => (subOf(c)?.[0] === 'fetch' ? { hang: true } : undefined), cancelAt: 'fetch' },
      { name: 'verifySample-result', on: (c) => (subOf(c)?.[1] === 'sample' ? { stdout: [jsonLine({ event: 'result', precision: 'fp16' })] } : undefined) },
    ];
    for (const k of cases) {
      const update = k.name === 'verifyEnv-update';
      const before = recordValue(['sam']);
      const h = harness({
        version: '1.3.0',
        consent: k.cancelAt === 'consent' || k.cancelAt === 'selectModels' ? null : undefined,
        ...(update ? { record: before } : {}),
        ...(k.on === undefined ? {} : { on: k.on }),
        ...(k.check === undefined ? {} : { check: k.check }),
        deps: k.select === null ? { selectPackage: async () => null } : {},
      });
      h.jobs.onProgress((p) => {
        if (k.cancelAt !== undefined && p.stage === k.cancelAt) queueMicrotask(() => void h.jobs.cancelInstall());
        if (k.wsl === true && p.stage === 'askWsl') queueMicrotask(() => void h.jobs.install('continueWsl'));
      });
      await expect(h.jobs.install(update ? 'update' : 'install'), k.name).rejects.toBeDefined();
      expect(h.progress.filter((p) => p.stage === 'cleanup' && p.done === 0), k.name).toHaveLength(1);
      expect(existsSync(join(h.root, 'job.json')), k.name).toBe(false);
      expect(h.running(), k.name).toEqual([]);
      if (update) expect(recordOf(h)).toEqual(before);
      else expect(existsSync(join(h.root, 'install.json')), k.name).toBe(false);
      expect(h.jobs.info().job, k.name).toBeNull();
    }
  });

  it('UT-W922 口の引数の確かめと子の行の読み', async () => {
    const h = harness();
    await expect(h.jobs.install('continueWsl')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(h.jobs.consent([MODEL_IDS.sam], true)).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(h.jobs.install('update')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(h.jobs.install('rollback')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await h.jobs.cancelInstall();
    // 同意の ID は求めたものに限り、重ならない。不同意は中止。
    const c = harness({ consent: null });
    const p = c.jobs.install('install');
    await vi.waitFor(() => expect(c.jobs.info().job?.stage).toBe('consent'));
    await expect(c.jobs.consent(['other'], true)).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(c.jobs.consent([MODEL_IDS.sam, MODEL_IDS.sam], true)).rejects.toMatchObject({ kind: 'invalidArgument' });
    await c.jobs.consent([MODEL_IDS.sam], false);
    await expect(p).rejects.toMatchObject({ reason: 'cancelled' });
    // 導入済みへの導入、戻す版が無い戻し。
    const d = harness({ record: recordValue() });
    await expect(d.jobs.install('install')).rejects.toMatchObject({ kind: 'invalidArgument' });
    await expect(d.jobs.install('rollback')).rejects.toMatchObject({ kind: 'invalidArgument' });
    // 名前の形の違う配布物・今の版と同じ版。
    const e = harness({ deps: { selectPackage: async () => '/x/other.zip' } });
    await expect(e.jobs.install('install')).rejects.toMatchObject({ reason: 'manifest' });
    const f = harness({ record: recordValue() });
    await expect(f.jobs.install('update')).rejects.toMatchObject({ reason: 'manifest' });
    // token の保存と消去で知らせる。
    const changes: number[] = [];
    const g = harness();
    const off = g.jobs.onChanged(() => changes.push(1));
    await g.jobs.tokenSet('hf_abcdefgh');
    await g.jobs.tokenClear();
    off();
    expect(changes).toHaveLength(2);
    expect(parseChildLine('{"event":"progress","done":2,"total":1}')).toBeNull();
    expect(parseChildLine('{"event":"error","kind":"a b"}')).toBeNull();
    expect(parseChildLine('[1]')).toBeNull();
    expect(parseChildLine('{"event":"other"}')).toBeNull();
    expect(parseChildLine('{"event":"result","x":1}')).toEqual({ event: 'result', value: { event: 'result', x: 1 } });
  });

  it('UT-W922 Windows 以外の中止と、既定の点検', async () => {
    const killed: number[] = [];
    let h!: Harness;
    h = harness({
      deps: {
        platform: 'linux',
        killPid: (pid) => {
          killed.push(pid);
          // 実物と同じく、終わらせた子は閉じる。
          for (const c of h.calls) if (c.pid === pid) h.log.push('killed');
          throw new Error('ESRCH');
        },
      },
      on: (c, hh) => (subOf(c)?.[0] === 'fetch' ? { code: 1, effect: () => queueMicrotask(() => void hh.jobs.cancelInstall()) } : undefined),
    });
    await expect(h.jobs.install('install')).rejects.toMatchObject({ reason: 'cancelled' });
    expect(killed).toEqual([h.calls.find(isSidecar('fetch'))!.pid]);
    expect(h.calls.some((c) => basename(c.command) === 'taskkill.exe')).toBe(false);
    // 既定の点検は OS の値を読む(この試験の PC は Windows でないので unsupportedOs)。
    const d = harness({ deps: { check: undefined as unknown as InstallJobDeps['check'] } });
    await expect(d.jobs.install('install')).rejects.toMatchObject({ reason: 'unsupportedOs' });
    expect(d.progress.find((p) => p.checks !== undefined)!.checks!.find((r) => r.item === 'os')).toEqual({ item: 'os', ok: false, reason: 'unsupportedOs' });
  });

  it('UT-W922 ファイルの選択の口', async () => {
    const dialog = { showOpenDialog: vi.fn() };
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] }).mockResolvedValueOnce({ canceled: false, filePaths: ['C:\\a.zip'] });
    const select = selectPackageWith(dialog as unknown as Parameters<typeof selectPackageWith>[0]);
    expect(await select()).toBeNull();
    expect(await select()).toBe('C:\\a.zip');
    expect(dialog.showOpenDialog.mock.calls[0]![0]).toMatchObject({ properties: ['openFile'] });
  });

  it('UT-W922 片付けは記録が壊れていれば消さず、ジョブの間は流さない', async () => {
    const h = harness();
    mkdirSync(h.root, { recursive: true });
    writeFileSync(join(h.root, 'install.json'), '{');
    mkdirSync(join(h.root, 'versions', '1.3.0'), { recursive: true });
    writeFileSync(join(h.root, 'versions', '1.3.0', '.incomplete'), '');
    writeFileSync(join(h.root, 'job.json'), JSON.stringify({ op: 'install', version: '1.3.0', form: 'native', startedAt: '2026-11-03T00:00:00.000Z', created: [{ kind: 'version', version: '1.3.0' }] }));
    await h.jobs.cleanup();
    expect(existsSync(join(h.root, 'versions', '1.3.0'))).toBe(true);
    expect(existsSync(join(h.root, 'job.json'))).toBe(true);
    // 壊れた job.json は消し、印の版は記録が壊れているので残す。
    writeFileSync(join(h.root, 'job.json'), '{');
    await h.jobs.cleanup();
    expect(existsSync(join(h.root, 'job.json'))).toBe(false);
    expect(existsSync(join(h.root, 'versions', '1.3.0'))).toBe(true);
    expect(h.jobs.info()).toMatchObject({ installed: true, version: null });
  });
});

describe('CPU のみの形(詳細設計 §17.7.12)', () => {
  const offer: CheckResult = { ok: false, rows: [{ item: 'os', ok: true }, { item: 'gpu', ok: false, reason: 'noGpu' }], requiredDiskBytes: 1, cpuOffer: true };
  const meshSample = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'mesh-sample' ? { stdout: [jsonLine({ event: 'result', seconds: 3.5, peakRamMiB: 2048 })] } : undefined);

  it('UT-2028 CPU のみの形の申し出で askCpu を待ち、continueCpu で続け、モデルの段を飛ばして verify mesh-sample で確かめる', async () => {
    // a. 点検が CPU のみの形を申し出る(askWsl と同じく時間切れなしに待つ)。
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
    const h = harness({ check: offer, on: meshSample });
    const done = h.jobs.install('install');
    await vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('askCpu'), { interval: 1 });
    vi.advanceTimersByTime(24 * 3600 * 1000);
    await Promise.resolve();
    expect(h.jobs.info().job?.stage).toBe('askCpu');
    // c. askCpu の間に continueWsl は受けない(段を変えない)。
    await expect(h.jobs.install('continueWsl')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(h.jobs.info().job?.stage).toBe('askCpu');
    // b. continueCpu で続ける。
    await h.jobs.install('continueCpu');
    await done;
    vi.useRealTimers();
    const stages = h.stages();
    expect(stages.slice(stages.indexOf('askCpu'))).toEqual(['askCpu', 'env', 'verifyEnv', 'verifySample', 'record']);
    for (const s of ['selectModels', 'consent', 'fetch'] as const) expect(stages).not.toContain(s);
    expect(h.calls.filter(isSidecar('verify')).map((c) => subOf(c)!.slice(0, 2))).toEqual([['verify', 'env'], ['verify', 'mesh-sample'], ['verify', 'bim']]);
    expect(h.calls.filter(isSidecar('fetch'))).toHaveLength(0);
    // GPU の配布物でも CPU のみの形の lock で版の環境を作り、版の環境の manifest.json の variant を cpu にする(UT-7957)。
    expect(h.calls.find((c) => c.args.includes('sync'))!.args).toContain(join(h.root, 'versions', '1.2.3', 'requirements-cpu-win.lock'));
    expect((readJson(join(h.root, 'versions', '1.2.3', 'manifest.json')) as Record<string, unknown>)['variant']).toBe('cpu');
    // llama.cpp を取らない。
    expect(h.calls.filter((c) => basename(c.command) === 'curl.exe')).toHaveLength(0);
    const record = recordOf(h);
    expect(record.current).toEqual({ version: '1.2.3', form: 'native', apiVersion: 1, variant: 'cpu' });
    expect(record.verification['1.2.3']).toEqual({ at: '2026-11-03T01:02:03.000Z', tiers: {}, meshSample: { seconds: 3.5, peakRamMiB: 2048 } });
    expect(h.jobs.info()).toMatchObject({ installed: true, variant: 'cpu', job: null });
  });

  it('UT-2028 askCpu でないときの continueCpu は continueWsl と同じく invalidArgument で段を変えない', async () => {
    const idle = harness();
    await expect(idle.jobs.install('continueCpu')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(idle.jobs.info().job).toBeNull();
    const failEnv = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined);
    const wsl = harness({ on: failEnv });
    const p = wsl.jobs.install('install');
    await vi.waitFor(() => expect(wsl.jobs.info().job?.stage).toBe('askWsl'));
    await expect(wsl.jobs.install('continueCpu')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(wsl.jobs.info().job?.stage).toBe('askWsl');
    await wsl.jobs.cancelInstall();
    await expect(p).rejects.toMatchObject({ kind: 'aborted' });
    // GPU の行のほかも満たさない点検は申し出ずに止める。
    const fail = harness({ check: { ok: false, rows: [{ item: 'gpu', ok: false, reason: 'noGpu' }, { item: 'memory', ok: false, reason: 'lowMemory' }], requiredDiskBytes: 1 } });
    await expect(fail.jobs.install('install')).rejects.toMatchObject({ kind: 'inference', reason: 'noGpu' });
    expect(fail.stages()).not.toContain('askCpu');
  });

  it('CPU のみの配布物(manifest の variant cpu)は申し出なしに cpu の lock で作り、モデルの段を飛ばす', async () => {
    const h = harness({
      on: (c) => {
        if (basename(c.command) === 'tar.exe' && basename(argAfter(c, '-C')) !== 'llama') {
          const dest = argAfter(c, '-C');
          const files = { ...PKG, 'requirements-cpu-win.lock': 'rc' };
          return {
            effect: () => {
              for (const [k, v] of Object.entries(files)) {
                mkdirSync(dirname(join(dest, k)), { recursive: true });
                writeFileSync(join(dest, k), v);
              }
              const m = manifestJson({ version: '1.2.3', variant: 'cpu', models: [], tiers: [], llama: null, open3d: '0.19.0', files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, hex(v)])) });
              writeFileSync(join(dest, 'manifest.json'), JSON.stringify(m));
            },
          };
        }
        return meshSample(c);
      },
    });
    await h.jobs.install('install');
    expect(h.stages()).toEqual(['select', 'extract', 'hash', 'check', 'env', 'verifyEnv', 'verifySample', 'record']);
    const sync = h.calls.find((c) => c.args.includes('sync'))!;
    expect(sync.args).toContain(join(h.root, 'versions', '1.2.3', 'requirements-cpu-win.lock'));
    expect(recordOf(h).current.variant).toBe('cpu');
  });
});

// ---- プレートの読み取りの OCR(詳細設計 §16.4.6) ----

const PKG_OCR: Record<string, string> = { ...PKG, 'ocr/requirements-win.lock': 'ow', 'ocr/requirements-linux.lock': 'ol', 'wsl/setup-ocr.sh': 'so' };
const OCR_IDS = ['pp-ocrv5-mobile-det', 'pp-ocrv5-server-rec', 'pp-lcnet-textline-ori'] as const;
const OCR_REPOS = ['PaddlePaddle/PP-OCRv5_mobile_det', 'PaddlePaddle/PP-OCRv5_server_rec', 'PaddlePaddle/PP-LCNet_x1_0_textline_ori'];

/** ocr の節を持つ配布物の manifest。 */
function ocrManifest(version: string): Record<string, unknown> {
  const base = pkgManifest(version, PKG_OCR);
  const rows = OCR_IDS.map((id, i) => ({ id, repo: OCR_REPOS[i], revision: rev(String.fromCharCode(97 + i)), licenseName: 'Apache-2.0', licenseUrl: `https://huggingface.co/${OCR_REPOS[i]}`, gated: false, quant: null, sizeBytes: 5_000_000, kind: 'ocr' }));
  return { ...base, models: [...(base['models'] as unknown[]), ...rows], ocr: { requirements: { native: 'ocr/requirements-win.lock', wsl: 'ocr/requirements-linux.lock' }, models: [...OCR_IDS] } };
}

const OCR_RESULT = { event: 'result', ok: true, kind: 'ocr', secondsPerImage: 0.8, peakRamMiB: 1100 };

describe('OCR の導入', () => {
  it('UT-1980 導入は OCR を選んだときだけ OCR の環境を作り、3 つのモデルを取って見本で確かめ、記録に書く', async () => {
    const ocrSample = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'ocr' ? { stdout: [jsonLine(OCR_RESULT)] } : undefined);
    // a. OCR を選ぶ
    const a = harness({ extracted: PKG_OCR, manifest: ocrManifest, consent: [MODEL_IDS.sam, MODEL_IDS.q2, ...OCR_IDS], on: ocrSample });
    await a.jobs.install('install');
    const offered = a.progress.find((p) => p.stage === 'consent')!.models!.map((m) => m.id);
    expect(offered).toEqual([MODEL_IDS.sam, MODEL_IDS.q2, MODEL_IDS.q4, ...OCR_IDS]);
    const dir = join(a.root, 'versions', '1.2.3');
    const uv = a.calls.filter((c) => c.command === 'uv');
    expect(uv.map((c) => c.args).slice(2)).toEqual([
      ['venv', '--python', '3.12', join(dir, 'ocr', '.venv')],
      ['pip', 'sync', join(dir, 'ocr/requirements-win.lock'), '--python', join(dir, 'ocr', '.venv', 'Scripts', 'python.exe')],
    ]);
    expect(uv.slice(2).every((c) => c.options.cwd === join(dir, 'ocr'))).toBe(true);
    const fetches = a.calls.filter(isSidecar('fetch')).map((c) => argAfter(c, '--repo'));
    expect(fetches).toEqual(['facebook/sam3.1', 'Qwen/Qwen3-VL-2B-Instruct-GGUF', ...OCR_REPOS]);
    const subs = a.calls.map(subOf).filter((x) => x !== null).map((x) => x!.slice(0, 2).join(' '));
    expect(subs.indexOf('verify ocr')).toBeGreaterThan(subs.lastIndexOf('verify sample'));
    expect(a.calls.find((c) => subOf(c)?.[1] === 'ocr')!.options.env['HF_HUB_OFFLINE']).toBe('1');
    expect(a.stages()).toEqual(['select', 'extract', 'hash', 'check', 'env', 'verifyEnv', 'selectModels', 'consent', 'env', 'fetch', 'verifySample', 'record']);
    const ra = recordOf(a);
    expect(ra.ocr).toEqual({ version: '1.2.3', models: [...OCR_IDS] });
    expect(Object.keys(ra.models)).toEqual([MODEL_IDS.sam, MODEL_IDS.q2, ...OCR_IDS]);
    expect(a.jobs.ocrState()).toEqual({ installed: true, version: '1.2.3' });
    // b. 選ばない
    const b = harness({ extracted: PKG_OCR, manifest: ocrManifest, consent: [MODEL_IDS.sam, MODEL_IDS.q2], on: ocrSample });
    await b.jobs.install('install');
    expect(b.calls.filter((c) => c.command === 'uv')).toHaveLength(2);
    expect(b.calls.some((c) => subOf(c)?.[1] === 'ocr')).toBe(false);
    expect(b.calls.filter(isSidecar('fetch')).map((c) => argAfter(c, '--repo'))).toEqual(['facebook/sam3.1', 'Qwen/Qwen3-VL-2B-Instruct-GGUF']);
    expect(recordOf(b).ocr).toBeNull();
    expect(b.jobs.ocrState()).toEqual({ installed: false, version: null });
    // c. 選んでモデルの取得の 2 つ目で失敗させる
    const c = harness({
      extracted: PKG_OCR,
      manifest: ocrManifest,
      consent: [...OCR_IDS],
      on: (call) => (subOf(call)?.[0] === 'fetch' && argAfter(call, '--repo') === OCR_REPOS[1] ? { code: 1 } : ocrSample(call)),
    });
    await expect(c.jobs.install('install')).rejects.toMatchObject({ kind: 'inference', reason: 'fetchFailed' });
    expect(existsSync(join(c.root, 'install.json'))).toBe(false);
    expect(c.jobs.ocrState()).toEqual({ installed: false, version: null });
    for (const repo of OCR_REPOS.slice(0, 2)) expect(c.log, repo).toContain(`rm ${hfRepoCacheDir(join(c.root, 'models'), repo)}`);
    expect(existsSync(join(c.root, 'versions', '1.2.3'))).toBe(false);
    expect(existsSync(join(c.root, 'job.json'))).toBe(false);
  });

  it('UT-1980 WSL2 の形は setup-ocr.sh で作り、OCR を選ばない更新は前の版の記録を残し、見本の形の違いは verifyFailed', async () => {
    const ocrSample = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'ocr' ? { stdout: [jsonLine(OCR_RESULT)] } : undefined);
    const before = { ...recordValue(['sam', 'q2'], { current: { version: '1.2.3', form: 'wsl', apiVersion: 1, variant: 'gpu' }, distro: WSL_DISTRO }), ocr: { version: '1.2.3', models: [...OCR_IDS] } };
    const ocrModelsInstalled = Object.fromEntries(OCR_IDS.map((id, i) => [id, { revision: rev(String.fromCharCode(97 + i)), licenseName: 'Apache-2.0', licenseUrl: `https://huggingface.co/${OCR_REPOS[i]}`, consentAt: '2026-11-01T00:00:00.000Z' }]));
    const withOcr: InstallRecord = { ...before, models: { ...before.models, ...ocrModelsInstalled } };
    const w = harness({ version: '1.3.0', record: withOcr, extracted: PKG_OCR, manifest: ocrManifest, consent: [...OCR_IDS], on: ocrSample, deps: { platform: 'linux' } });
    await w.jobs.install('update');
    const setup = w.calls.find((c) => c.args.some((x) => x.endsWith('setup-ocr.sh')))!;
    expect(setup.command).toBe(sys('wsl.exe'));
    expect(setup.args.slice(-2)).toEqual(['1.3.0', 'ocr/requirements-linux.lock']);
    expect(w.calls.filter(isSidecar('fetch'))).toHaveLength(0); // 同じ revision は取り直さない
    expect(recordOf(w).ocr).toEqual({ version: '1.3.0', models: [...OCR_IDS] });
    // 選ばない更新: 前の版の OCR の記録を残し、今の版では使えない
    const n = harness({ version: '1.3.0', record: withOcr, extracted: PKG_OCR, manifest: ocrManifest, consent: [], on: ocrSample });
    await n.jobs.install('update');
    expect(recordOf(n).ocr).toEqual({ version: '1.2.3', models: [...OCR_IDS] });
    expect(n.jobs.ocrState()).toEqual({ installed: false, version: null });
    // 見本の結果の形の違い
    const bad = harness({ extracted: PKG_OCR, manifest: ocrManifest, consent: [...OCR_IDS], on: (c) => (subOf(c)?.[1] === 'ocr' ? { stdout: [jsonLine({ event: 'result', ok: true })] } : undefined) });
    await expect(bad.jobs.install('install')).rejects.toMatchObject({ reason: 'verifyFailed' });
    expect(existsSync(join(bad.root, 'install.json'))).toBe(false);
  });

  it('UT-1980 記録の ocr の形と導入の状態', () => {
    const base = recordValue(['sam']);
    const ok = (ocr: unknown) => parseInstallRecord({ ...base, ocr });
    expect(ok(undefined)).not.toHaveProperty('ocr');
    expect(ok(null)!.ocr).toBeNull();
    expect(ok({ version: '1.2.3', models: [MODEL_IDS.sam] })!.ocr).toEqual({ version: '1.2.3', models: [MODEL_IDS.sam] });
    for (const bad of [{ version: 'x', models: ['a'] }, { version: '1.2.3', models: [] }, { version: '1.2.3', models: ['a', 'a'] }, { version: '1.2.3', models: ['../x'] }, { version: '1.2.3' }, 'x']) expect(ok(bad), JSON.stringify(bad)).toBeNull();
    expect(ocrInstallState({ state: 'missing' })).toEqual({ installed: false, version: null });
    expect(ocrInstallState({ state: 'ok', record: { ...base, ocr: { version: '1.2.3', models: [MODEL_IDS.sam] } } })).toEqual({ installed: true, version: '1.2.3' });
    expect(ocrInstallState({ state: 'ok', record: { ...base, ocr: { version: '1.2.3', models: ['missing-model'] } } })).toEqual({ installed: false, version: null });
    expect(ocrInstallState({ state: 'ok', record: { ...base, ocr: { version: '1.0.0', models: [MODEL_IDS.sam] } } })).toEqual({ installed: false, version: null });
  });
});

describe('部材の当てはめの見本(詳細設計 §18.7.11)', () => {
  const offer: CheckResult = { ok: false, rows: [{ item: 'os', ok: true }, { item: 'gpu', ok: false, reason: 'noGpu' }], requiredDiskBytes: 1, cpuOffer: true };
  const verifySubs = (h: Harness): string[] => h.calls.filter(isSidecar('verify')).map((c) => subOf(c)!.slice(0, 2).join(' '));

  it('UT-2256 a GPU を使う形は段ごとの verify sample の後に verify bim を 1 回流して次の段へ進む', async () => {
    const h = harness({});
    await h.jobs.install('install');
    const subs = verifySubs(h);
    expect(subs.filter((s) => s === 'verify bim')).toHaveLength(1);
    expect(subs.indexOf('verify bim')).toBeGreaterThan(subs.lastIndexOf('verify sample'));
    expect(subs.filter((s) => s === 'verify sample').length).toBeGreaterThan(0);
    expect(h.stages().at(-1)).toBe('record');
  });

  it('UT-2256 b verify bim の結果の行が失敗なら verifyFailed で止まる', async () => {
    for (const script of [{ code: 1 }, { stdout: [jsonLine({ event: 'result', ok: false })] }] as ChildScript[]) {
      const h = harness({ on: (c) => (subOf(c)?.[1] === 'bim' ? script : undefined) });
      await expect(h.jobs.install('install')).rejects.toMatchObject({ kind: 'inference', reason: 'verifyFailed' });
      expect(existsSync(join(h.root, 'install.json'))).toBe(false);
      expect(failureOf(h)).toBe('verifyFailed');
    }
  });

  it('UT-2256 c CPU のみの形は verify mesh-sample の後に verify bim を 1 回流す', async () => {
    const h = harness({ check: offer, on: (c) => (subOf(c)?.[1] === 'mesh-sample' ? { stdout: [jsonLine({ event: 'result', seconds: 3.5, peakRamMiB: 2048 })] } : undefined) });
    const done = h.jobs.install('install');
    await vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('askCpu'), { interval: 1 });
    await h.jobs.install('continueCpu');
    await done;
    expect(verifySubs(h)).toEqual(['verify env', 'verify mesh-sample', 'verify bim']);
    expect(h.stages().at(-1)).toBe('record');
  });

  it('UT-2256 d 段ごとの見本が失敗すれば verify bim を流さずに verifyFailed', async () => {
    const h = harness({ on: (c) => (subOf(c)?.[1] === 'sample' ? { code: 1 } : undefined) });
    await expect(h.jobs.install('install')).rejects.toMatchObject({ kind: 'inference', reason: 'verifyFailed' });
    expect(verifySubs(h)).not.toContain('verify bim');
  });
});

describe('同梱の配布物(詳細設計 §15.5.6)', () => {
  /** 一時フォルダの resources/inference に同梱の配布物を置く。 */
  const shipped = (version: string): { path: string; version: string } => {
    const dir = join(tmp(), 'resources', 'inference');
    mkdirSync(dir, { recursive: true });
    const path = join(dir, `site-vantage-inference-${version}.zip`);
    writeFileSync(path, 'zip');
    return { path, version };
  };
  const tarOf = (h: Harness): SpawnCall | undefined => h.calls.find((c) => basename(c.command) === 'tar.exe' && !c.args.at(-1)!.endsWith('llama'));

  it('UT-2806 同梱の版で導入する(ファイルの選択を出さない)', async () => {
    const b = shipped('0.2.0');
    const selectPackage = vi.fn(async () => null);
    const ops: (string | undefined)[] = [];
    const h = harness({ version: '0.2.0', deps: { bundled: () => b, selectPackage } });
    h.jobs.onChanged(() => ops.push(h.jobs.info().job?.op));
    await h.jobs.install('install', 'bundled');
    expect(selectPackage).not.toHaveBeenCalled();
    expect(argAfter(tarOf(h)!, '-f')).toBe(b.path);
    expect(h.stages()).toEqual(['select', 'extract', 'hash', 'check', 'env', 'verifyEnv', 'selectModels', 'consent', 'fetch', 'verifySample', 'record']);
    expect(recordOf(h).current).toEqual({ version: '0.2.0', form: 'native', apiVersion: 1, variant: 'gpu' });
    expect(ops.filter((o) => o !== undefined).every((o) => o === 'install')).toBe(true);
  });

  it('UT-2807 同梱の配布物が無いときの bundled は始めない', async () => {
    const h = harness({ deps: { bundled: () => null } });
    await expect(h.jobs.install('install', 'bundled')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(h.calls).toEqual([]);
    expect(existsSync(join(h.root, 'job.json'))).toBe(false);
    expect(existsSync(join(h.root, 'versions'))).toBe(false);
    expect(h.jobs.info().job).toBeNull();
  });

  it('UT-2808 同梱の版へ更新する', async () => {
    const b = shipped('1.3.0');
    const selectPackage = vi.fn(async () => null);
    const h = harness({ version: '1.3.0', record: recordValue(), deps: { bundled: () => b, selectPackage } });
    await h.jobs.install('update', 'bundled');
    expect(selectPackage).not.toHaveBeenCalled();
    expect(recordOf(h)).toMatchObject({ current: { version: '1.3.0' }, previous: { version: '1.2.3' } });
  });

  it('UT-2809 中身の合わない同梱の配布物は使わない', async () => {
    const b = shipped('0.2.0');
    const h = harness({ version: '0.2.0', extracted: { ...PKG, 'pyproject.toml': 'tampered' }, deps: { bundled: () => b } });
    await expect(h.jobs.install('install', 'bundled')).rejects.toMatchObject({ kind: 'inference', reason: 'packageHash' });
    expect(failureOf(h)).toBe('packageHash');
    expect(existsSync(join(h.root, 'install.json'))).toBe(false);
    expect(existsSync(join(h.root, 'versions', '0.2.0'))).toBe(false);
  });

  it('UT-2810 同梱の版より古い配布物を選ぶと訊いて待ち、continueOlder で続け、中止で止まる', async () => {
    const b = shipped('1.3.0');
    const a = harness({ deps: { bundled: () => b } });
    const seen: { jobJson: boolean; spawned: number }[] = [];
    a.jobs.onProgress((p) => {
      if (p.stage !== 'askOlder') return;
      seen.push({ jobJson: existsSync(join(a.root, 'job.json')), spawned: a.calls.length });
      queueMicrotask(() => void a.jobs.install('continueOlder'));
    });
    await a.jobs.install('install');
    expect(a.progress.find((p) => p.stage === 'askOlder')).toEqual({ stage: 'askOlder', done: 0, total: 1, versions: { picked: '1.2.3', bundled: '1.3.0' } });
    expect(seen).toEqual([{ jobJson: false, spawned: 0 }]);
    expect(a.stages().slice(0, 3)).toEqual(['select', 'askOlder', 'extract']);
    expect(recordOf(a).current.version).toBe('1.2.3');

    const c = harness({ deps: { bundled: () => b } });
    const p = c.jobs.install('install');
    await vi.waitFor(() => expect(c.jobs.info().job?.stage).toBe('askOlder'));
    await c.jobs.cancelInstall();
    await expect(p).rejects.toMatchObject({ kind: 'aborted', reason: 'cancelled' });
    expect(existsSync(join(c.root, 'job.json'))).toBe(false);
    expect(existsSync(join(c.root, 'versions', '1.2.3'))).toBe(false);
    expect(c.calls).toEqual([]);
  });

  it('UT-2811 同梱の版と同じか新しい配布物・同梱なしでは訊かない', async () => {
    for (const b of [shipped('1.2.3'), shipped('1.0.0'), null]) {
      const h = harness({ deps: { bundled: () => b } });
      await h.jobs.install('install');
      expect(h.stages()).not.toContain('askOlder');
      expect(recordOf(h).current.version).toBe('1.2.3');
    }
  });

  it('UT-2812 古さの問いを待っていない continueOlder は拒む', async () => {
    const h = harness();
    await expect(h.jobs.install('continueOlder')).rejects.toMatchObject({ kind: 'invalidArgument' });
    const failEnv = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined);
    const w = harness({ on: failEnv });
    const done = w.jobs.install('install');
    await vi.waitFor(() => expect(w.jobs.info().job?.stage).toBe('askWsl'));
    await expect(w.jobs.install('continueOlder')).rejects.toMatchObject({ kind: 'invalidArgument' });
    expect(w.jobs.info().job?.stage).toBe('askWsl');
    await w.jobs.install('continueWsl');
    await done;
    expect(recordOf(w).current.form).toBe('wsl');
  });

  it('UT-2813 同梱の版を状態に写す(呼ぶたびに見る)', () => {
    const b = shipped('0.2.0');
    let current: { path: string; version: string } | null = b;
    const h = harness({ deps: { bundled: () => current } });
    expect(h.jobs.info().bundledVersion).toBe('0.2.0');
    current = null;
    expect(h.jobs.info().bundledVersion).toBeNull();
    expect(harness().jobs.info().bundledVersion).toBeNull();
  });

  it('UT-W1500 源と同梱の有無と版の比べの分岐: bundled の依存が無ければ同梱なし、更新でも古ければ訊く', async () => {
    const b = shipped('1.9.0');
    const h = harness({ version: '1.5.0', record: recordValue(), deps: { bundled: () => b } });
    h.jobs.onProgress((p) => {
      if (p.stage === 'askOlder') queueMicrotask(() => void h.jobs.install('continueOlder'));
    });
    await h.jobs.install('update', 'file');
    expect(h.stages()).toContain('askOlder');
    expect(recordOf(h).current.version).toBe('1.5.0');
    const n = harness({ deps: { bundled: undefined } });
    await expect(n.jobs.install('install', 'bundled')).rejects.toMatchObject({ kind: 'invalidArgument' });
  });
});

describe('推論の部品の子の環境(詳細設計 §15.3.1・§15.5.3)', () => {
  const PROXY = { HTTPS_PROXY: 'http://proxy.example:8080', http_proxy: 'http://proxy.example:8080', NO_PROXY: 'localhost' };
  const envOf = (c: SpawnCall) => c.options.env;
  const hasProxy = (c: SpawnCall): boolean => envOf(c)['HTTPS_PROXY'] === PROXY.HTTPS_PROXY && envOf(c)['http_proxy'] === PROXY.http_proxy && envOf(c)['NO_PROXY'] === PROXY.NO_PROXY;
  const noProxy = (c: SpawnCall): boolean => ['HTTPS_PROXY', 'http_proxy', 'NO_PROXY', 'WSLENV'].every((k) => envOf(c)[k] === undefined);
  const appEnv = { PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', HF_TOKEN: TOKEN, SECRET: MARK, PYTHONPATH: 'C:\\evil', ...PROXY };

  it('UT-2842 native の verify・fetch の子に版の環境の src を PYTHONPATH で渡し、アプリの値を使わない', async () => {
    const h = harness({ deps: { env: appEnv } });
    await h.jobs.install('install');
    const sidecars = h.calls.filter((c) => subOf(c) !== null);
    expect(sidecars.length).toBeGreaterThan(3);
    for (const c of sidecars) expect(envOf(c)['PYTHONPATH'], subOf(c)!.join(' ')).toBe(join(h.root, 'versions', '1.2.3', 'src'));
  });

  it('UT-2843 プロキシの変数は取得する子にだけ渡し、wsl.exe には WSLENV で名前を足す', async () => {
    const failEnv = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined);
    const native = harness({ deps: { env: appEnv } });
    await native.jobs.install('install');
    const name = (c: SpawnCall) => basename(c.command);
    for (const c of native.calls) {
      const sub = subOf(c);
      const network = name(c) === 'uv' || name(c) === 'curl.exe' || sub?.[0] === 'fetch';
      expect(network ? hasProxy(c) : noProxy(c), `${name(c)} ${c.args.join(' ')}`).toBe(true);
    }
    expect(native.calls.some((c) => name(c) === 'tar.exe')).toBe(true);
    const w = harness({ on: failEnv, deps: { env: appEnv } });
    const p = w.jobs.install('install');
    await vi.waitFor(() => expect(w.jobs.info().job?.stage).toBe('askWsl'));
    await w.jobs.install('continueWsl');
    await p;
    const wsl = w.calls.filter((c) => name(c) === 'wsl.exe');
    const script = (c: SpawnCall) => c.args.find((a) => a.endsWith('.sh'));
    const fetchWsl = wsl.filter((c) => c.args.includes('fetch'));
    expect(fetchWsl.length).toBeGreaterThan(0);
    for (const c of wsl) {
      const network = script(c) !== undefined || c.args.includes('fetch');
      if (network) {
        expect(hasProxy(c), c.args.join(' ')).toBe(true);
        expect(envOf(c)['WSLENV']).toBe('HTTPS_PROXY/u:NO_PROXY/u:http_proxy/u');
      } else expect(noProxy(c), c.args.join(' ')).toBe(true);
    }
    expect(wsl.some((c) => c.args.includes('--import') && noProxy(c))).toBe(true);
    expect(fetchWsl.every((c) => c.args.includes('/home/sv/inference/bin/run'))).toBe(true);
    for (const c of [...native.calls, ...w.calls]) expect(JSON.stringify(envOf(c)), c.args.join(' ')).not.toContain(MARK);
  });
});

describe('Python の環境(詳細設計 §66)', () => {
  const U = 'C:\\Program Files\\SiteVantage\\resources\\uv\\uv.exe';
  const PROXY = { HTTPS_PROXY: 'http://proxy.example:8080' };
  const fourOf = (root: string) => ({ UV_PYTHON_INSTALL_DIR: join(root, 'python'), UV_CACHE_DIR: join(root, 'uv-cache'), UV_NO_CONFIG: '1', UV_PYTHON_PREFERENCE: 'only-managed' });
  const isUv = (c: SpawnCall) => c.command === U;

  it('UT-7109 導入のジョブの env の段は createVenv で版の環境を作り、4 つの値が付き --cache-dir が無く、venv の後に env の 1/3 を送る', async () => {
    const h = harness({ deps: { uvCommand: U, env: { PATH: 'C:\\bin', SystemRoot: 'C:\\Windows', ...PROXY } } });
    await h.jobs.install('install');
    const dir = join(h.root, 'versions', '1.2.3');
    const uv = h.calls.filter(isUv);
    expect(uv.map((c) => c.args)).toEqual([
      ['venv', '--python', '3.12', join(dir, '.venv')],
      ['pip', 'sync', join(dir, 'requirements-win.lock'), '--python', join(dir, '.venv', 'Scripts', 'python.exe')],
    ]);
    expect(h.calls.some((c) => c.command === 'uv')).toBe(false);
    for (const c of uv) {
      expect(c.options.cwd).toBe(dir);
      expect(c.options.env).toMatchObject({ ...fourOf(h.root), ...PROXY, PATH: 'C:\\bin' });
      expect(c.args).not.toContain('--cache-dir');
    }
    const env = h.progress.filter((p) => p.stage === 'env').map((p) => `${p.done}/${p.total}`);
    expect(env.slice(0, 3)).toEqual(['0/3', '1/3', '2/3']);
    expect(existsSync(join(h.root, 'install.json'))).toBe(true);
  });

  it('UT-7110 OCR の環境も createVenv で ocr/.venv に作り、4 つの値が付き --cache-dir が無い', async () => {
    const ocrSample = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'ocr' ? { stdout: [jsonLine(OCR_RESULT)] } : undefined);
    const h = harness({ extracted: PKG_OCR, manifest: ocrManifest, consent: [MODEL_IDS.sam, MODEL_IDS.q2, ...OCR_IDS], on: ocrSample, deps: { uvCommand: U } });
    await h.jobs.install('install');
    const dir = join(h.root, 'versions', '1.2.3');
    const ocr = h.calls.filter(isUv).slice(2);
    expect(ocr.map((c) => c.args)).toEqual([
      ['venv', '--python', '3.12', join(dir, 'ocr', '.venv')],
      ['pip', 'sync', join(dir, 'ocr', 'requirements-win.lock'), '--python', join(dir, 'ocr', '.venv', 'Scripts', 'python.exe')],
    ]);
    for (const c of ocr) {
      expect(c.options.cwd).toBe(join(dir, 'ocr'));
      expect(c.options.env).toMatchObject(fourOf(h.root));
    }
  });

  it('UT-7115 取り除きは python/・uv-cache/ も消し、更新は python/・uv-cache/・models/ を消さない', async () => {
    const a = harness({ record: recordValue(['sam']) });
    for (const d of ['versions/1.2.3', 'models/hub', 'downloads', 'python/cpython-3.12', 'uv-cache/wheels']) mkdirSync(join(a.root, d), { recursive: true });
    await a.jobs.install('remove');
    for (const d of ['versions', 'models', 'downloads', 'python', 'uv-cache', 'job.json']) expect(existsSync(join(a.root, d)), d).toBe(false);

    // b. 新しい版への更新は共有の python/・uv-cache/・models/ と前の版に触れない(今の実装の更新は古い版を消さない)。
    const b = harness({ version: '1.3.0', record: recordValue(['sam']) });
    for (const d of ['versions/1.2.3', 'models/hub', 'python/cpython-3.12', 'uv-cache/wheels']) mkdirSync(join(b.root, d), { recursive: true });
    await b.jobs.install('update');
    for (const d of ['versions/1.2.3', 'versions/1.3.0', 'python/cpython-3.12', 'uv-cache/wheels', 'models/hub']) expect(existsSync(join(b.root, d)), d).toBe(true);
    expect(b.log.filter((l) => l.startsWith('rm ') && /(python|uv-cache|models)$/.test(l))).toEqual([]);
  });

  it('UT-W3024 createVenv が envFailed を返すと env の段で止まり、llama.cpp の取得と記録へ進まない', async () => {
    const fails: [string, (c: SpawnCall) => boolean, boolean][] = [
      ['a', (c) => isUv(c) && c.args[0] === 'venv', false],
      ['b', (c) => isUv(c) && c.args[0] === 'pip', false],
      ['c', (c) => isUv(c) && c.args[0] === 'pip' && c.args[2]!.includes('ocr'), true],
    ];
    for (const [name, failing, ocr] of fails) {
      const h = harness({
        deps: { uvCommand: U },
        ...(ocr ? { extracted: PKG_OCR, manifest: ocrManifest, consent: [MODEL_IDS.sam, MODEL_IDS.q2, ...OCR_IDS] } : {}),
        on: (c) => (failing(c) ? { code: 1 } : undefined),
      });
      await expect(h.jobs.install('install'), name).rejects.toMatchObject({ reason: 'envFailed' });
      expect(existsSync(join(h.root, 'install.json')), name).toBe(false);
      if (!ocr) {
        expect(h.calls.some((c) => basename(c.command) === 'curl.exe'), name).toBe(false);
        expect(h.calls.some((c) => basename(c.command) === 'tar.exe' && basename(argAfter(c, '-C')) === 'llama'), name).toBe(false);
      }
    }
  });
});

describe('段の中の進みと導入のログ(詳細設計 §15.5.8)', () => {
  const failEnv = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined);
  const logOf = (h: Harness): string => {
    const dir = join(h.root, 'logs');
    return readdirSync(dir).map((n) => readFileSync(join(dir, n), 'utf8')).join('');
  };

  it('UT-7907 uv の標準エラーの行を env の段の細かい進みにし、段と done / total を保ち、原文とパスを載せない', async () => {
    const h = harness({
      on: (c) => {
        if (basename(c.command) !== 'uv') return undefined;
        if (c.args[0] === 'venv') return { stderr: `Downloading cpython-3.12.16-windows-x86_64-none (download) (20.5MiB)\r\n Downloaded cpython-3.12.16-windows-x86_64-none (download)\r\nUsing CPython 3.12.16\r\nCreating virtual environment at: ${c.args.at(-1)}\r\n` };
        return { stderr: `Resolved 3 packages in 116ms\nDownloading torch (2.4GiB)\nDownloading numpy (15.8MiB)\n Downloaded numpy\nwarning: C:\\Users\\${MARK}\\cache\n Downloaded torch\nPrepared 2 packages in 3s\nInstalled 3 packages in 29ms\n + numpy==2.2.6\n` };
      },
    });
    await h.jobs.install('install');
    const details = h.progress.filter((p) => p.detail !== undefined && p.detail.kind !== 'extract' && p.detail.kind !== 'fetchFile');
    expect(details.every((p) => p.stage === 'env')).toBe(true);
    expect(details.map((p) => [`${p.done}/${p.total}`, p.detail])).toEqual([
      ['0/3', { kind: 'python', name: 'cpython-3.12.16-windows-x86_64-none', sizeMiB: 20.5 }],
      ['0/3', { kind: 'venv' }],
      ['1/3', { kind: 'resolve', total: 3 }],
      ['1/3', { kind: 'download', name: 'torch', sizeMiB: 2457.6, done: 0, total: 1 }],
      ['1/3', { kind: 'download', name: 'numpy', sizeMiB: 15.8, done: 0, total: 2 }],
      ['1/3', { kind: 'download', name: 'torch', sizeMiB: 2457.6, done: 1, total: 2 }],
      ['1/3', { kind: 'download', name: 'torch', done: 2, total: 2 }],
      ['1/3', { kind: 'install', total: 2 }],
      ['1/3', { kind: 'installDone', done: 3, total: 3 }],
    ]);
    const text = JSON.stringify(h.progress);
    expect(text).not.toContain(MARK);
    expect(text).not.toContain(h.root);
    expect(existsSync(join(h.root, 'install.json'))).toBe(true);
  });

  it('UT-7908 curl.exe は --progress-bar で起こし、\\r 区切りの進みを fetchFile の percent にし、tar は展開、WSL2 のスクリプトは名前を出す', async () => {
    const h = harness({
      on: (c) =>
        basename(c.command) === 'curl.exe'
          ? { effect: () => writeFileSync(argAfter(c, '--output'), 'llama-bin'), stderr: '\r                                                            0.0%\r###                                                         5.2%\r##############################   50.0%\r############################################################ 100.0%\n' }
          : undefined,
    });
    await h.jobs.install('install');
    const curl = h.calls.find((c) => basename(c.command) === 'curl.exe')!;
    expect(curl.args).toContain('--progress-bar');
    expect(curl.args).toContain('--show-error');
    expect(curl.args).not.toContain('--silent');
    const fetches = h.progress.filter((p) => p.detail?.kind === 'fetchFile');
    expect(fetches.every((p) => p.stage === 'env' && p.done === 2 && p.total === 3)).toBe(true);
    const percents = fetches.map((p) => p.detail!.percent);
    expect(percents[0]).toBe(0);
    expect(percents.at(-1)).toBe(100);
    expect(percents).toEqual([...percents].sort((a, b) => a! - b!));
    expect(h.progress.filter((p) => p.detail?.kind === 'extract').map((p) => p.stage)).toEqual(['extract', 'env']);

    const w = harness({ on: failEnv });
    const done = w.jobs.install('install');
    await vi.waitFor(() => expect(w.jobs.info().job?.stage).toBe('askWsl'));
    await w.jobs.install('continueWsl');
    await done;
    expect(w.progress.filter((p) => p.detail?.kind === 'script').map((p) => [p.stage, p.detail!.name])).toEqual([
      ['wslSetup', 'setup-root.sh'],
      ['wslSetup', 'setup-user.sh'],
    ]);
  });

  it('UT-7910 ジョブごとに導入のログを書き(段・子・標準出力の他の行・標準エラー・終了コード・失敗)、token を書かず、ログの場所を返す', async () => {
    const h = harness({
      on: (c) => {
        if (basename(c.command) === 'uv' && c.args[0] === 'pip') return { stdout: [`plain ${MARK}\n`], stderr: 'error: 401 Unauthorized hf_abcdefghijklmnop\n', code: 1 };
        return undefined;
      },
    });
    await expect(h.jobs.install('install')).rejects.toMatchObject({ reason: 'envFailed' });
    const text = logOf(h);
    expect(text).toMatch(/^\S+ job install source=file$/m);
    expect(text).toMatch(/^\S+ stage select 0\/1$/m);
    expect(text).toMatch(/^\S+ stage env 1\/3$/m);
    expect(text).toMatch(/^\S+ spawn uv pip sync /m);
    expect(text).toMatch(new RegExp(`^\\S+ stdout plain ${MARK}$`, 'm'));
    expect(text).toMatch(/^\S+ stderr error: 401 Unauthorized hf_\*\*\*$/m);
    expect(text).toMatch(/^\S+ exit code=1$/m);
    expect(text).toMatch(/^\S+ fail stage=env reason=envFailed$/m);
    expect(text).toMatch(/^\S+ end $/m);
    expect(text).not.toContain('hf_abcdefghijklmnop');
    const path = h.jobs.installLogPath()!;
    expect(path.startsWith(join(h.root, 'logs'))).toBe(true);
    expect(readFileSync(path, 'utf8')).toContain('fail stage=env');

    // fetch の token は標準入力だけで渡し、ログに書かない。
    const g = harness({ consent: [MODEL_IDS.sam] });
    await g.jobs.install('install');
    expect(g.calls.some((c) => c.stdin.includes(TOKEN))).toBe(true);
    expect(logOf(g)).not.toContain(TOKEN);
    expect(logOf(g)).toMatch(/ spawn \S*python\S* .*sv_inference fetch /);

    // この起動でまだ書いていなければ logs/ の最も新しい物、無ければ null。
    const fresh = createLocalAdmin({ root: h.root, tokens: { get: () => null, set: () => undefined, clear: () => undefined, saved: false }, selectPackage: async () => null, stopInference: async () => undefined, platform: 'win32', system32: SYS });
    expect(fresh.installLogPath()).toBe(path);
    const empty = createLocalAdmin({ root: join(tmp(), 'none'), tokens: { get: () => null, set: () => undefined, clear: () => undefined, saved: false }, selectPackage: async () => null, stopInference: async () => undefined });
    expect(empty.installLogPath()).toBeNull();
  });
});

// ---- 確かめの理由と CUDA の実行時の部品(詳細設計 §15.5.9) ----

describe('確かめの理由と CUDA の実行時の部品(詳細設計 §15.5.9)', () => {
  const CUDART_NATIVE = 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/cudart-llama-bin-win-cuda-12.4-x64.zip';
  const CUDART_WSL = 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/cudart-llama-b12063-bin-ubuntu-cuda-12.8-x64.tar.gz';
  /** 本体と CUDA の実行時の部品を持つ manifest(偽の curl.exe は URL に cudart があれば cudart-bin か cudart-wsl を書く)。 */
  const withCudart = (version: string): Record<string, unknown> => {
    const m = pkgManifest(version);
    const l = m['llama'] as { native: Record<string, unknown>; wsl: Record<string, unknown> };
    return { ...m, llama: { native: { ...l.native, cudart: { url: CUDART_NATIVE, sha256: hex('cudart-bin') } }, wsl: { ...l.wsl, cudart: { url: CUDART_WSL, sha256: hex('cudart-wsl') } } } };
  };
  const curlCudart = (c: SpawnCall): ChildScript | undefined =>
    basename(c.command) === 'curl.exe' && c.args.at(-1)!.includes('cudart') ? { effect: () => writeFileSync(argAfter(c, '--output'), c.args.at(-1) === CUDART_WSL ? 'cudart-wsl' : 'cudart-bin') } : undefined;
  /** native の verify env だけを kind で落とす。 */
  const failEnvKind =
    (kind: string) =>
    (c: SpawnCall): ChildScript | undefined =>
      subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1, stdout: [jsonLine({ event: 'error', kind })] } : undefined;

  it('UT-7950 verify env の種別を理由へ写し、知らない種別と種別なしは verifyFailed', () => {
    expect(Object.entries(VERIFY_ENV_REASONS)).toEqual([
      ['torch', 'verifyTorch'],
      ['cuda', 'verifyCuda'],
      ['sam', 'verifySam'],
      ['llamaMissing', 'verifyLlamaMissing'],
      ['llamaTag', 'verifyLlamaTag'],
      ['llamaCuda', 'verifyLlamaCuda'],
      ['meshDeps', 'verifyOpen3d'],
    ]);
    for (const reason of Object.values(VERIFY_ENV_REASONS)) expect(AI_INSTALL_REASONS).toContain(reason);
    expect(verifyEnvReason('llamaCuda')).toBe('verifyLlamaCuda');
    // 子が理由のコードそのもの(manifest)を返せばそのまま、知らない種別(failed・llama・constructor)と null は verifyFailed。
    expect(verifyEnvReason('manifest')).toBe('manifest');
    expect(verifyEnvReason('failed')).toBe('verifyFailed');
    expect(verifyEnvReason('llama')).toBe('verifyFailed');
    expect(verifyEnvReason('constructor')).toBe('verifyFailed');
    expect(verifyEnvReason(null)).toBe('verifyFailed');
  });

  it('UT-7951 native の verifyEnv が通らなければ askWsl の進みに理由を付け、WSL2・更新・戻しの失敗も具体の理由で止まる', async () => {
    // a. 導入: askWsl の進みが failure を持ち、待つ。
    const a = harness({ on: failEnvKind('llamaCuda') });
    const pa = a.jobs.install('install');
    await vi.waitFor(() => expect(a.jobs.info().job?.stage).toBe('askWsl'));
    expect(a.progress.filter((p) => p.stage === 'askWsl')).toEqual([{ stage: 'askWsl', done: 0, total: 1, failure: 'verifyLlamaCuda' }]);
    await a.jobs.cancelInstall();
    await expect(pa).rejects.toMatchObject({ reason: 'cancelled' });
    // b. 種別の無い失敗は verifyFailed を付ける。
    const b = harness({ on: (c) => (subOf(c)?.[1] === 'env' && basename(c.command) !== 'wsl.exe' ? { code: 1 } : undefined) });
    const pb = b.jobs.install('install');
    await vi.waitFor(() => expect(b.jobs.info().job?.stage).toBe('askWsl'));
    expect(b.progress.find((p) => p.stage === 'askWsl')!.failure).toBe('verifyFailed');
    await b.jobs.cancelInstall();
    await expect(pb).rejects.toMatchObject({ reason: 'cancelled' });
    // c. WSL2 へ切り替えた後の verifyEnv の失敗は、その種別の理由で止まる。
    const c = harness({ on: (call) => (subOf(call)?.[1] === 'env' ? { code: 1, stdout: [jsonLine({ event: 'error', kind: basename(call.command) === 'wsl.exe' ? 'sam' : 'torch' })] } : undefined) });
    const pc = c.jobs.install('install');
    await vi.waitFor(() => expect(c.jobs.info().job?.stage).toBe('askWsl'));
    expect(c.progress.find((p) => p.stage === 'askWsl')!.failure).toBe('verifyTorch');
    await c.jobs.install('continueWsl');
    await expect(pc).rejects.toMatchObject({ kind: 'inference', reason: 'verifySam' });
    // d. 更新は訊かずにその理由で止まる。e. 戻しもその理由で止まり、入れ替えを戻す。
    const d = harness({ version: '1.3.0', record: recordValue(['sam']), on: failEnvKind('cuda') });
    await expect(d.jobs.install('update')).rejects.toMatchObject({ reason: 'verifyCuda' });
    expect(d.stages()).not.toContain('askWsl');
    const before = recordValue(['sam'], { current: { version: '1.3.0', form: 'native', apiVersion: 1, variant: 'gpu' }, previous: { version: '1.2.3', form: 'native', apiVersion: 1, variant: 'gpu' } });
    const e = harness({ record: before, on: failEnvKind('llamaTag') });
    await expect(e.jobs.install('rollback')).rejects.toMatchObject({ reason: 'verifyLlamaTag' });
    expect(recordOf(e)).toEqual(before);
  });

  it('UT-7953 env の段は本体の後に CUDA の実行時の部品を取り、SHA-256 を確かめて同じ llama/ へ展開する', async () => {
    const a = harness({ manifest: withCudart, on: curlCudart });
    await a.jobs.install('install');
    const dir = join(a.root, 'versions', '1.2.3');
    const curls = a.calls.filter((c) => basename(c.command) === 'curl.exe');
    expect(curls.map((c) => [argAfter(c, '--output'), c.args.at(-1)])).toEqual([
      [join(a.root, 'downloads', 'llama-b12063.zip'), 'https://github.com/ggml-org/llama.cpp/releases/download/b12063/llama-b12063-bin-win-cuda-x64.zip'],
      [join(a.root, 'downloads', 'cudart-b12063.zip'), CUDART_NATIVE],
    ]);
    const llamaTars = a.calls.filter((c) => basename(c.command) === 'tar.exe' && argAfter(c, '-C') === join(dir, 'llama'));
    expect(llamaTars.map((c) => c.args)).toEqual([
      ['-x', '-f', join(a.root, 'downloads', 'llama-b12063.zip'), '-C', join(dir, 'llama')],
      ['-x', '-f', join(a.root, 'downloads', 'cudart-b12063.zip'), '-C', join(dir, 'llama')],
    ]);
    expect(llamaTars[1]!.command).toBe(sys('tar.exe'));
    // 展開の後に取った zip を消し、env の段の進みは 0〜3 / 3 のまま(細かい進み detail 付きの送りは段の進みに数えない。§15.5.8)。
    expect(existsSync(join(a.root, 'downloads', 'cudart-b12063.zip'))).toBe(false);
    expect(a.progress.filter((p) => p.stage === 'env' && p.detail === undefined).map((p) => `${p.done}/${p.total}`)).toEqual(['0/3', '1/3', '2/3', '3/3']);
    // b. ハッシュが合わなければ envFailed で、展開しない。
    const b = harness({ manifest: withCudart, on: (c) => (basename(c.command) === 'curl.exe' && c.args.at(-1)!.includes('cudart') ? { effect: () => writeFileSync(argAfter(c, '--output'), 'tampered') } : undefined) });
    await expect(b.jobs.install('install')).rejects.toMatchObject({ reason: 'envFailed' });
    expect(b.calls.filter((c) => basename(c.command) === 'tar.exe' && basename(argAfter(c, '-C')) === 'llama')).toHaveLength(1);
    // c. cudart の無い manifest は本体だけを取る。
    const c = harness();
    await c.jobs.install('install');
    expect(c.calls.filter((x) => basename(x.command) === 'curl.exe')).toHaveLength(1);
  });

  it('UT-7954 setup-user.sh へ本体と CUDA の実行時の部品の 2 組を渡し、llama.wsl の無い配布物は組を渡さない', async () => {
    const answer = (h: Harness) => vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('askWsl')).then(() => h.jobs.install('continueWsl'));
    const setupUser = (h: Harness) => h.calls.find((c) => basename(c.command) === 'wsl.exe' && c.args.some((x) => x.endsWith('setup-user.sh')))!;
    const a = harness({ manifest: withCudart, on: (c) => curlCudart(c) ?? failEnvKind('llamaCuda')(c) });
    const pa = a.jobs.install('install');
    await answer(a);
    await pa;
    const dir = join(a.root, 'versions', '1.2.3');
    expect(setupUser(a).args.slice(-6)).toEqual(['1.2.3', dir, LLAMA_WSL_URL, hex('llama-wsl'), CUDART_WSL, hex('cudart-wsl')]);
    const noWsl = (v: string): Record<string, unknown> => {
      const m = pkgManifest(v);
      return { ...m, llama: { ...(m['llama'] as Record<string, unknown>), wsl: null } };
    };
    const b = harness({ manifest: noWsl, on: failEnvKind('llamaCuda') });
    const pb = b.jobs.install('install');
    await answer(b);
    await pb;
    expect(setupUser(b).args.slice(-2)).toEqual(['1.2.3', join(b.root, 'versions', '1.2.3')]);
  });
});

// ---- GPU の配布物を CPU のみの形で入れる(詳細設計 §17.7.12) ----

describe('GPU の配布物の CPU のみの形(詳細設計 §17.7.12)', () => {
  const offer: CheckResult = { ok: false, rows: [{ item: 'os', ok: true }, { item: 'gpu', ok: false, reason: 'noGpu' }], requiredDiskBytes: 1, cpuOffer: true };
  const PKG_ALL: Record<string, string> = { ...PKG, 'requirements-cpu-win.lock': 'rc', 'requirements-cpu-linux.lock': 'rcl' };
  const meshSample = (c: SpawnCall): ChildScript | undefined => (subOf(c)?.[1] === 'mesh-sample' ? { stdout: [jsonLine({ event: 'result', seconds: 3.5, peakRamMiB: 2048 })] } : undefined);
  const continueCpu = (h: Harness) => vi.waitFor(() => expect(h.jobs.info().job?.stage).toBe('askCpu')).then(() => h.jobs.install('continueCpu'));

  it('UT-7957 continueCpu の後は CPU のみの形の lock で作り、版の環境の manifest.json の variant を cpu にしてから verify env を流す', async () => {
    let variantAtVerify: unknown = null;
    const h = harness({
      check: offer,
      extracted: PKG_ALL,
      manifest: (v) => pkgManifest(v, PKG_ALL),
      on: (c, hh) => {
        if (subOf(c)?.[1] === 'env') variantAtVerify = (readJson(join(hh.root, 'versions', '1.2.3', 'manifest.json')) as Record<string, unknown>)['variant'];
        return meshSample(c);
      },
    });
    const done = h.jobs.install('install');
    await continueCpu(h);
    await done;
    const dir = join(h.root, 'versions', '1.2.3');
    const sync = h.calls.find((c) => c.args.includes('sync'))!;
    expect(sync.args).toContain(join(dir, 'requirements-cpu-win.lock'));
    expect(h.calls.some((c) => c.args.includes(join(dir, 'requirements-win.lock')))).toBe(false);
    expect(variantAtVerify).toBe('cpu');
    // 書き換えは variant だけで、他のキーと files は元のまま(files に manifest.json 自身は入らない)。
    const written = readJson(join(dir, 'manifest.json')) as Record<string, unknown>;
    expect({ ...written, variant: undefined }).toEqual({ ...pkgManifest('1.2.3', PKG_ALL), variant: undefined });
    expect(recordOf(h).current.variant).toBe('cpu');
  });

  it('UT-7958 CPU のみの形の verifyEnv が通らなければ askWsl を出さずにその理由で止まる', async () => {
    const h = harness({
      check: offer,
      extracted: PKG_ALL,
      manifest: (v) => pkgManifest(v, PKG_ALL),
      on: (c) => (subOf(c)?.[1] === 'env' ? { code: 1, stdout: [jsonLine({ event: 'error', kind: 'meshDeps' })] } : undefined),
    });
    const done = h.jobs.install('install');
    await continueCpu(h);
    await expect(done).rejects.toMatchObject({ kind: 'inference', reason: 'verifyOpen3d' });
    expect(h.stages()).not.toContain('askWsl');
    expect(h.progress.at(-1)).toMatchObject({ stage: 'verifyEnv', failure: 'verifyOpen3d' });
    expect(existsSync(join(h.root, 'install.json'))).toBe(false);
  });
});

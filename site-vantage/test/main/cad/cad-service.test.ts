// cad-service.ts(詳細設計 §67.2.4・§67.3)。状態・使用量・ジョブと変換の排他。偽の spawn と実際の一時フォルダで試す。
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CadService, type CadServiceDeps, treeBytes } from '../../../src/main/cad/cad-service.ts';
import { cadPaths, cadVersionPaths } from '../../../src/main/cad/cad-paths.ts';
import { CAD_EVENTS, type CadCheckRow, type CadStatus } from '../../../src/shared/cad-api.ts';
import { type ChildScript, type SpawnCall, fakeSpawn, jsonLine } from '../ai/fake-spawn.ts';
import { useTmp } from '../helpers.ts';
import { quadGlb } from './glb-fixtures.ts';

const tmp = useTmp();
const OK_ROWS: CadCheckRow[] = [{ item: 'os', ok: true }, { item: 'disk', ok: true }, { item: 'uv', ok: true }];
const BYTES = new Uint8Array([1, 2, 3]);

function bundledDir(version: string): string {
  const dir = tmp();
  writeFileSync(join(dir, 'pyproject.toml'), `[project]\nversion = "${version}"\n`);
  writeFileSync(join(dir, 'requirements-linux.lock'), '');
  mkdirSync(join(dir, 'src', 'sv_cad'), { recursive: true });
  writeFileSync(join(dir, 'src', 'sv_cad', '__main__.py'), '');
  return dir;
}

function installed(root: string, version: string): void {
  const v = cadVersionPaths(root, version, 'linux')!;
  mkdirSync(dirname(v.python), { recursive: true });
  writeFileSync(v.python, 'x'.repeat(10));
  writeFileSync(cadPaths(root).install, JSON.stringify({ version: 1, current: { version, pythonVersion: '3.12.1', ocpVersion: '8.0.1', installedAt: 't' }, verification: null }));
}

function setup(o: { bundled?: string; script?: (call: SpawnCall) => ChildScript | undefined; deps?: Partial<CadServiceDeps> } = {}) {
  const root = join(tmp(), 'cad');
  mkdirSync(root);
  const sent: [string, unknown][] = [];
  const fake = fakeSpawn((call) => {
    const custom = o.script?.(call);
    if (custom !== undefined) return custom;
    if (call.args[0] === 'venv') {
      const python = join(call.args[3]!, 'bin', 'python');
      return { effect: () => void (mkdirSync(dirname(python), { recursive: true }), writeFileSync(python, '')) };
    }
    if (call.args.includes('verify')) return { effect: () => void (mkdirSync(join(root, 'work', 'verify'), { recursive: true }), writeFileSync(join(root, 'work', 'verify', 'verify.glb'), quadGlb())), stdout: [jsonLine({ event: 'result', python: '3.12.8', ocp: '8.0.1.1.0' })] };
    if (call.args.includes('convert')) return { effect: () => writeFileSync(call.args[call.args.indexOf('--out') + 1]!, quadGlb()), stdout: [jsonLine({ event: 'result' })] };
    return {};
  });
  const service = new CadService({
    root,
    bundledDir: o.bundled ?? bundledDir('0.1.0'),
    uv: '/uv',
    platform: 'linux',
    env: { PATH: '/bin' },
    spawn: fake.spawn,
    check: async () => OK_ROWS,
    killPid: (pid) => fake.kill(pid),
    send: (channel, payload) => void sent.push([channel, payload]),
    ...o.deps,
  });
  const changed = (): CadStatus[] => sent.filter(([c]) => c === CAD_EVENTS.changed).map(([, p]) => p as CadStatus);
  const status = (): CadStatus => {
    const r = service.status();
    if (!r.ok) throw new Error('status');
    return r.value;
  };
  return { root, service, fake, sent, changed, status };
}

describe('UT-7150 CadStatus を記録・同梱の版・ジョブ・変換から求め、子を流さず、変わったら cad:changed を送る', () => {
  it('a〜f と g', async () => {
    const a = setup();
    expect(a.status()).toMatchObject({ installed: false, version: null, bundledVersion: '0.1.0', updateOffered: false, diskBytes: null, broken: null, job: null, converting: false });
    const b = setup();
    installed(b.root, '0.1.0');
    expect(b.status()).toMatchObject({ installed: true, version: '0.1.0', pythonVersion: '3.12.1', ocpVersion: '8.0.1', updateOffered: false, broken: null });
    const c = setup();
    installed(c.root, '0.0.9');
    expect(c.status()).toMatchObject({ installed: true, version: '0.0.9', updateOffered: true });
    const d = setup();
    writeFileSync(cadPaths(d.root).install, 'broken');
    expect(d.status()).toMatchObject({ installed: false, broken: 'recordBroken' });
    for (const t of [a, b, c, d]) expect(t.fake.calls).toHaveLength(0);
    // e. 導入の実行中(env)。
    const e = setup({ script: (call) => (call.args[0] === 'pip' ? { hang: true } : undefined) });
    const run = e.service.install('install');
    await vi.waitFor(() => expect(e.fake.running()).toHaveLength(1));
    expect(e.status().job).toEqual({ op: 'install', stage: 'env' });
    await e.service.installCancel();
    expect(await run).toEqual({ ok: false, error: { kind: 'cad', reason: 'cancelled' } });
    // f. 変換の実行中。
    const f = setup({ script: (call) => (call.args.includes('convert') ? { hang: true } : undefined) });
    installed(f.root, '0.1.0');
    const conv = f.service.convert('r1', 'step', BYTES);
    await vi.waitFor(() => expect(f.fake.running()).toHaveLength(1));
    expect(f.status().converting).toBe(true);
    await f.service.convertCancel('r1');
    expect(await conv).toEqual({ ok: false, error: { kind: 'cad', reason: 'cancelled' } });
    // g. install を流して終える。
    const g = setup();
    expect(await g.service.install('install')).toEqual({ ok: true, value: undefined });
    const jobs = g.changed().map((s) => s.job?.stage ?? null);
    expect(jobs).toEqual(expect.arrayContaining(['check', 'env', 'verify', 'record', 'cleanup']));
    const last = g.changed().at(-1)!;
    expect(last).toMatchObject({ installed: true, version: '0.1.0', ocpVersion: '8.0.1.1.0', updateOffered: false, job: null, broken: null });
    expect(JSON.stringify(g.sent)).not.toContain(g.root);
  });
});

describe('UT-7151 使用量は cad:status のたびと導入・取り除きの後に測り直す', () => {
  it('a・b・c', async () => {
    const t = setup();
    installed(t.root, '0.1.0');
    mkdirSync(join(t.root, 'python', 'lib'), { recursive: true });
    writeFileSync(join(t.root, 'python', 'lib', 'a'), 'x'.repeat(100));
    writeFileSync(join(t.root, 'python', 'b'), 'x'.repeat(50));
    mkdirSync(join(t.root, 'work', 'old'), { recursive: true });
    // a. 初回の cad:status は未完の片付け(work/ の残りを消す)の後の木の合計。
    const first = t.status().diskBytes!;
    expect(existsSync(join(t.root, 'work', 'old'))).toBe(false);
    expect(first).toBe(treeBytes(t.root));
    // b. ファイルを 1 つ足すとその分だけ増える。
    writeFileSync(join(t.root, 'python', 'c'), 'x'.repeat(30));
    expect(t.status().diskBytes!).toBe(first + 30);
    // c. update の後の木の合計。
    await t.service.install('update');
    expect(t.status().diskBytes).toBe(treeBytes(t.root));
  });

  it('初回の cad:status だけが未完の片付けを流す', () => {
    const t = setup();
    mkdirSync(join(t.root, 'work', 'a'), { recursive: true });
    t.status();
    expect(existsSync(join(t.root, 'work', 'a'))).toBe(false);
    mkdirSync(join(t.root, 'work', 'b'), { recursive: true });
    t.status();
    expect(existsSync(join(t.root, 'work', 'b'))).toBe(true);
  });
});

describe('UT-7152 ジョブと変換の排他: 他のジョブか変換が動いていれば busy、ジョブの間は変換を受けない', () => {
  it('a〜e', async () => {
    // a. install の実行中に install・remove。c. install の実行中に cad:convert。
    const a = setup({ script: (call) => (call.args[0] === 'pip' ? { hang: true } : undefined) });
    installed(a.root, '0.1.0');
    const run = a.service.install('install');
    await vi.waitFor(() => expect(a.fake.running()).toHaveLength(1));
    expect(await a.service.install('install')).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(await a.service.install('remove')).toEqual({ ok: false, error: { kind: 'busy' } });
    const calls = a.fake.calls.length;
    expect(await a.service.convert('r', 'step', BYTES)).toEqual({ ok: false, error: { kind: 'cad', reason: 'notInstalled' } });
    expect(a.fake.calls).toHaveLength(calls);
    await a.service.installCancel();
    await run;
    // b. 変換の実行中に install・update・remove。
    const b = setup({ script: (call) => (call.args.includes('convert') ? { hang: true } : undefined) });
    installed(b.root, '0.1.0');
    const conv = b.service.convert('r', 'step', BYTES);
    await vi.waitFor(() => expect(b.fake.running()).toHaveLength(1));
    for (const op of ['install', 'update', 'remove'] as const) expect(await b.service.install(op)).toEqual({ ok: false, error: { kind: 'busy' } });
    expect(b.service.hasRequest('r')).toBe(true);
    await b.service.convertCancel('r');
    await conv;
    // d. 未導入。e. recordBroken。
    const d = setup();
    expect(await d.service.convert('r', 'step', BYTES)).toEqual({ ok: false, error: { kind: 'cad', reason: 'notInstalled' } });
    const e = setup();
    writeFileSync(cadPaths(e.root).install, '{');
    expect(await e.service.convert('r', 'step', BYTES)).toEqual({ ok: false, error: { kind: 'cad', reason: 'notInstalled' } });
    expect(d.fake.calls.length + e.fake.calls.length).toBe(0);
  });
});

describe('UT-W3031 窓口と IPC の分岐', () => {
  it('使用量の測りの失敗・送り先の窓が閉じた・同梱の版が読めない・envBroken・変換の成功', async () => {
    const t = setup({
      deps: {
        measure: () => {
          throw new Error('EACCES');
        },
      },
    });
    installed(t.root, '0.1.0');
    expect(t.status().diskBytes).toBeNull();
    const noBundle = setup({ bundled: tmp() });
    installed(noBundle.root, '0.1.0');
    expect(noBundle.status()).toMatchObject({ bundledVersion: null, updateOffered: true });
    // 窓が閉じていれば送る口は何もしない(例外を出さない)。
    const closed = setup({ deps: { send: () => undefined } });
    expect((await closed.service.install('install')).ok).toBe(true);
    // 変換の成功と envBroken。
    const ok = setup();
    installed(ok.root, '0.1.0');
    ok.service.start();
    const r = await ok.service.convert('r', 'step', BYTES);
    expect(r.ok && r.value.meshes).toHaveLength(1);
    const broken = setup({ script: (call) => (call.args.includes('convert') ? { stdout: [jsonLine({ event: 'error', kind: 'env' })], code: 1 } : undefined) });
    installed(broken.root, '0.1.0');
    expect(await broken.service.convert('r', 'step', BYTES)).toEqual({ ok: false, error: { kind: 'cad', reason: 'envBroken' } });
    expect(broken.changed().at(-1)!.broken).toBe('envBroken');
    expect(broken.status().broken).toBe('envBroken');
    // 導入で envBroken が消える。
    await broken.service.install('install');
    expect(broken.status().broken).toBeNull();
    // 失敗の理由(envFailed)と取り除き。
    const fail = setup({ script: (call) => (call.args[0] === 'venv' ? { code: 1 } : undefined) });
    expect(await fail.service.install('install')).toEqual({ ok: false, error: { kind: 'cad', reason: 'envFailed' } });
    const rm = setup();
    installed(rm.root, '0.1.0');
    expect(await rm.service.install('remove')).toEqual({ ok: true, value: undefined });
    expect(rm.status().installed).toBe(false);
    // 既定の点検が使えない(check を省き uv が起こせない)。
    const nocheck = setup({ deps: { check: undefined, arch: 'x64', freeDiskBytes: () => 10 * 1024 ** 3 }, script: (call) => (call.command === '/uv' && call.args[0] === '--version' ? { throws: true } : undefined) });
    expect(await nocheck.service.install('install')).toEqual({ ok: false, error: { kind: 'cad', reason: 'noUv' } });
  });
});

describe('UT-W3031 窓口の分岐(ジョブの外の失敗・注入の口)', () => {
  it('導入先を作れない・job.json を書けない取り除き・randomId と sizeOf の注入', async () => {
    // 導入先の親がファイル → ジョブの外の失敗は envFailed。
    const parent = tmp();
    writeFileSync(join(parent, 'file'), '');
    const blocked = new CadService({ root: join(parent, 'file', 'cad'), bundledDir: bundledDir('0.1.0'), uv: '/uv', platform: 'linux', env: {}, check: async () => OK_ROWS, send: () => undefined });
    expect(await blocked.install('install')).toEqual({ ok: false, error: { kind: 'cad', reason: 'envFailed' } });
    // job.json の置き場がフォルダ → 取り除きのジョブの外の失敗は recordBroken。
    const t = setup();
    installed(t.root, '0.1.0');
    mkdirSync(join(cadPaths(t.root).job, 'x'), { recursive: true });
    expect(await t.service.install('remove')).toEqual({ ok: false, error: { kind: 'cad', reason: 'recordBroken' } });
    // 実行の ID と GLB の大きさの口を注入できる。
    const sized = setup({ deps: { randomId: () => 'fixed-run', sizeOf: () => 10 } });
    installed(sized.root, '0.1.0');
    const r = await sized.service.convert('r', 'step', BYTES);
    expect(r.ok).toBe(true);
    expect(sized.fake.calls.at(-1)!.options.cwd).toBe(join(sized.root, 'work', 'fixed-run'));
  });
});

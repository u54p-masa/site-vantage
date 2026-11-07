// cad-convert-run.ts(詳細設計 §67.5.1・§67.7)。変換 1 本の実行・終わり方の写し・取り消し・待ち行列。偽の spawn と実際の一時フォルダで試す。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CadConvertRunner, type CadConvertDeps, type CadConvertOutcome } from '../../../src/main/cad/cad-convert-run.ts';
import { cadVersionPaths } from '../../../src/main/cad/cad-paths.ts';
import { glbToOcct } from '../../../src/main/cad/glb-to-occt.ts';
import { CAD_LIMITS } from '../../../src/shared/cad-api.ts';
import { type ChildScript, type SpawnCall, fakeSpawn, jsonLine } from '../ai/fake-spawn.ts';
import { useTmp } from '../helpers.ts';
import { buildGlb, quadGlb } from './glb-fixtures.ts';

const writeHook = vi.hoisted(() => ({ fail: false }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => {
      if (writeHook.fail && String(args[0]).includes(`${join('work', '')}`)) throw new Error('ENOSPC');
      return fs.writeFileSync(...args);
    },
  };
});

const tmp = useTmp();
afterEach(() => {
  writeHook.fail = false;
  vi.useRealTimers();
});

const outOf = (call: SpawnCall): string => call.args[call.args.indexOf('--out') + 1]!;
const resultLine = jsonLine({ event: 'result', meshes: 1, triangles: 2 });
/** --out に GLB を書いて result の行と 0 で終わる。 */
const success = (glb: Uint8Array = quadGlb()) => (call: SpawnCall): ChildScript => ({ effect: () => writeFileSync(outOf(call), glb), stdout: [resultLine] });

function setup(script: (call: SpawnCall) => ChildScript, deps: Partial<CadConvertDeps> = {}) {
  const root = tmp();
  const v = cadVersionPaths(root, '0.1.0', 'linux')!;
  mkdirSync(dirname(v.python), { recursive: true });
  writeFileSync(v.python, '');
  const fake = fakeSpawn(script);
  const killed: number[] = [];
  let broken = 0;
  let n = 0;
  const runner = new CadConvertRunner({
    root,
    version: () => '0.1.0',
    onEnvBroken: () => void broken++,
    platform: 'linux',
    env: { PATH: '/bin', PYTHONHOME: '/ph', PYTHONPATH: '/outside', HTTPS_PROXY: 'h' },
    spawn: fake.spawn,
    killPid: (pid) => {
      killed.push(pid);
      fake.kill(pid);
    },
    randomId: () => `run-${++n}`,
    ...deps,
  });
  const work = (): string[] => (existsSync(join(root, 'work')) ? readdirSync(join(root, 'work')) : []);
  return { root, v, runner, fake, killed, work, broken: () => broken };
}

const BYTES = new Uint8Array([73, 83, 79]);

describe('UT-7138 変換は main が決めた名前で work/<UUID>/in.<形式> に書き、版の環境の python で sv_cad convert を流して GLB を読み、作業フォルダを消す', () => {
  it('step', async () => {
    let input: Buffer | null = null;
    const t = setup((call) => ({ effect: () => ((input = readFileSync(call.args[call.args.indexOf('--in') + 1]!)), writeFileSync(outOf(call), quadGlb())), stdout: [resultLine] }));
    const r = await t.runner.convert('req-1', 'step', BYTES);
    const call = t.fake.calls[0]!;
    const dir = join(t.root, 'work', 'run-1');
    expect(call.command).toBe(t.v.python);
    expect(call.args).toEqual(['-m', 'sv_cad', 'convert', '--in', join(dir, 'in.step'), '--out', join(dir, 'out.glb'), '--format', 'step', '--linear-deflection', '0.01', '--angular-deflection', '1.0']);
    expect(call.args.join(' ')).not.toContain('req-1');
    expect([...input!]).toEqual([...BYTES]);
    expect(r).toEqual({ ok: true, value: glbToOcct(quadGlb()) });
    expect(t.work()).toEqual([]);
  });
});

describe('UT-7139 面の割り方の引数と子の環境', () => {
  it('形式ごとの値と環境・cwd', async () => {
    const t = setup(success());
    for (const format of ['step', 'iges', 'brep'] as const) await t.runner.convert(`r-${format}`, format, BYTES);
    const flags = t.fake.calls.map((c) => [c.args[c.args.indexOf('--linear-deflection') + 1], c.args[c.args.indexOf('--angular-deflection') + 1]]);
    expect(flags).toEqual([['0.01', '1.0'], ['0.005', '0.5'], ['0.005', '0.5']]);
    for (const [i, c] of t.fake.calls.entries()) {
      expect(c.options.env).toEqual({ PATH: '/bin', PYTHONPATH: t.v.app, PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' });
      expect(c.options.cwd).toBe(join(t.root, 'work', `run-${i + 1}`));
    }
  });
});

describe('UT-7140 子の終わり方を理由へ写し、envBroken は状態に立て、どれも作業フォルダを消す', () => {
  it('a〜e', async () => {
    const cases: [ChildScript, string][] = [
      [{ stdout: [jsonLine({ event: 'error', kind: 'env' })], code: 1 }, 'envBroken'],
      [{ stdout: [jsonLine({ event: 'error', kind: 'read' })], code: 1 }, 'readFailed'],
      [{ stdout: [jsonLine({ event: 'error', kind: 'empty' })], code: 1 }, 'empty'],
      [{ stdout: [jsonLine({ event: 'error', kind: 'mesh' })], code: 1 }, 'meshFailed'],
      [{ stdout: [jsonLine({ event: 'error', kind: 'write' })], code: 1 }, 'writeFailed'],
      [{ stdout: ['Traceback\n'], code: 1 }, 'envBroken'],
      [{ throws: true }, 'spawnFailed'],
      [{ stderr: '/home/u/secret/path.step: bad\n', stdout: [jsonLine({ event: 'error', kind: 'read' })], code: 1 }, 'readFailed'],
      [{ code: 0 }, 'convertFailed'],
    ];
    for (const [script, reason] of cases) {
      const t = setup(() => script);
      const r = await t.runner.convert('req', 'step', BYTES);
      expect(r, reason).toEqual({ ok: false, reason });
      expect(JSON.stringify(r)).not.toMatch(/home|secret|Traceback/);
      expect(t.broken()).toBe(reason === 'envBroken' ? 1 : 0);
      expect(t.work()).toEqual([]);
    }
  });
});

describe('UT-7141 GLB が無い・上限を超える・読めないときは glbInvalid・empty にし、作業フォルダを消す', () => {
  it('a〜d', async () => {
    const a = setup(() => ({ stdout: [resultLine] }));
    expect(await a.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'glbInvalid' });
    // b は正しい GLB を書いても、大きさが上限を超えれば読まずに glbInvalid。
    const b = setup(success(), { sizeOf: () => CAD_LIMITS.maxBytes + 1 });
    expect(await b.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'glbInvalid' });
    const c = setup(success(new Uint8Array(32)));
    expect(await c.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'glbInvalid' });
    const d = setup(success(buildGlb({ nodes: [{ name: 'only' }], meshes: [] })));
    expect(await d.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'empty' });
    for (const t of [a, b, c, d]) {
      expect(t.broken()).toBe(0);
      expect(t.work()).toEqual([]);
    }
  });
});

describe('UT-7142 変換の取り消しは待ちから外すか子を終わらせ、cancelled を返して作業フォルダを消す', () => {
  it('a 子の実行中', async () => {
    const t = setup(() => ({ hang: true }));
    const r = t.runner.convert('req-1', 'step', BYTES);
    await vi.waitFor(() => expect(t.fake.running()).toHaveLength(1));
    let cancelled = false;
    await t.runner.cancel('req-1').then(() => (cancelled = true));
    expect(cancelled).toBe(true);
    expect(t.killed).toEqual([t.fake.calls[0]!.pid]);
    expect(await r).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.work()).toEqual([]);
  });

  it('b 子が 0 で終わった直後・GLB を読む前', async () => {
    let runner: CadConvertRunner | null = null;
    let cancel: Promise<void> | null = null;
    const t = setup(success(), {
      sizeOf: () => {
        cancel = runner!.cancel('req-1');
        return 10;
      },
    });
    runner = t.runner;
    expect(await t.runner.convert('req-1', 'step', BYTES)).toEqual({ ok: false, reason: 'cancelled' });
    await cancel;
    expect(t.work()).toEqual([]);
  });

  it('c 待ちの要求、d 知らない要求 ID', async () => {
    const t = setup(() => ({ hang: true }));
    const first = t.runner.convert('a', 'step', BYTES);
    const second = t.runner.convert('b', 'step', BYTES);
    const third = t.runner.convert('c', 'step', BYTES);
    await vi.waitFor(() => expect(t.fake.running()).toHaveLength(1));
    expect(t.runner.has('b')).toBe(true);
    await t.runner.cancel('b');
    expect(await second).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.runner.has('b')).toBe(false);
    expect(t.runner.has('c')).toBe(true);
    await t.runner.cancel('zzz');
    expect(t.fake.calls).toHaveLength(1);
    await t.runner.cancel('a');
    await vi.waitFor(() => expect(t.fake.calls).toHaveLength(2));
    await t.runner.cancel('c');
    expect(await first).toEqual({ ok: false, reason: 'cancelled' });
    expect(await third).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.work()).toEqual([]);
  });
});

describe('UT-7143 変換は 1 本ずつで、後の要求は待ち、時間切れは置かない', () => {
  it.each(['a', 'b', 'c'] as const)('1 本目が %s で終わる', async (how) => {
    let first = true;
    const t = setup((call) => {
      if (first) {
        first = false;
        return { hang: true };
      }
      return success()(call);
    });
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    const results: Promise<CadConvertOutcome>[] = [t.runner.convert('a', 'step', BYTES), t.runner.convert('b', 'iges', BYTES), t.runner.convert('c', 'brep', BYTES)];
    await vi.waitFor(() => expect(t.fake.calls).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
    expect(t.fake.calls).toHaveLength(1);
    expect(t.fake.running()).toHaveLength(1);
    vi.useRealTimers();
    const pid = t.fake.calls[0]!.pid;
    if (how === 'c') await t.runner.cancel('a');
    else t.fake.kill(pid);
    const r = await Promise.all(results);
    expect(t.fake.calls.map((c) => c.args[c.args.indexOf('--format') + 1])).toEqual(['step', 'iges', 'brep']);
    expect(r[0]!.ok).toBe(false);
    expect(r[1]!.ok && r[2]!.ok).toBe(true);
  });
});

describe('UT-W3029 変換の実行と待ち行列の分岐', () => {
  it('入力の書き込みの失敗・4 KiB を超える行・知らない kind・未導入・result があるのに 0 以外', async () => {
    writeHook.fail = true;
    const a = setup(success());
    expect(await a.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'convertFailed' });
    expect(a.fake.calls).toHaveLength(0);
    writeHook.fail = false;
    // 4 KiB を超える result の行は読まない(result の行なしで 0 → convertFailed)。
    const big = setup((call) => ({ effect: () => writeFileSync(outOf(call), quadGlb()), stdout: [jsonLine({ event: 'result', pad: 'x'.repeat(5000) })] }));
    expect(await big.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'convertFailed' });
    const unknown = setup(() => ({ stdout: [jsonLine({ event: 'error', kind: 'gpu' })], code: 1 }));
    expect(await unknown.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'convertFailed' });
    const nonzero = setup(() => ({ stdout: [resultLine], code: 3 }));
    expect(await nonzero.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'convertFailed' });
    const none = setup(success(), { version: () => null });
    expect(await none.runner.convert('r', 'step', BYTES)).toEqual({ ok: false, reason: 'notInstalled' });
    // 作業フォルダの削除の失敗は結果を変えない(次の起動の片付けで消す)。win32 の取り消しは taskkill。
    const win = setup((call) => (call.command.endsWith('taskkill.exe') ? {} : { hang: true }), { platform: 'win32', system32: '/sys32' });
    const r = win.runner.convert('w', 'step', BYTES);
    await vi.waitFor(() => expect(win.fake.calls).toHaveLength(1));
    const pid = win.fake.calls[0]!.pid;
    const cancel = win.runner.cancel('w');
    await vi.waitFor(() => expect(win.fake.calls).toHaveLength(2));
    expect(win.fake.calls[1]!.command).toBe(join('/sys32', 'taskkill.exe'));
    expect(win.fake.calls[1]!.args).toEqual(['/T', '/F', '/PID', String(pid)]);
    win.fake.kill(pid);
    await cancel;
    expect(await r).toEqual({ ok: false, reason: 'cancelled' });
    expect(win.runner.busy).toBe(false);
  });
});

describe('UT-7182 アプリの終了の口は待ち行列を cancelled で返し、実行中の子の木を終わらせ、以後の要求は子を起こさず cancelled を返す', () => {
  it('実行中と待ちがある', async () => {
    const t = setup(() => ({ hang: true }));
    const first = t.runner.convert('a', 'step', BYTES);
    const second = t.runner.convert('b', 'iges', BYTES);
    await vi.waitFor(() => expect(t.fake.running()).toHaveLength(1));
    await t.runner.shutdown();
    expect(t.killed).toEqual([t.fake.calls[0]!.pid]);
    expect(await second).toEqual({ ok: false, reason: 'cancelled' });
    expect(await first).toEqual({ ok: false, reason: 'cancelled' });
    // 待ちの要求の子は起こさない。以後の要求も子を起こさない。
    expect(await t.runner.convert('c', 'brep', BYTES)).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.fake.calls).toHaveLength(1);
    expect(t.runner.has('c')).toBe(false);
  });

  it('待つのは子の停止だけで、変換の終わり(作業フォルダの片付け)は待たない', async () => {
    // 止めの合図を受けても終わらない子(kill の完了は返るが子の close が来ない)。
    const killed: number[] = [];
    const t = setup(() => ({ hang: true }), { killPid: (pid) => void killed.push(pid) });
    const first = t.runner.convert('a', 'step', BYTES);
    await vi.waitFor(() => expect(t.fake.running()).toHaveLength(1));
    let settled = false;
    void first.then(() => (settled = true));
    await t.runner.shutdown();
    expect(killed).toEqual([t.fake.calls[0]!.pid]);
    expect(settled).toBe(false);
    t.fake.kill(t.fake.calls[0]!.pid);
    expect(await first).toEqual({ ok: false, reason: 'cancelled' });
  });
});

describe('UT-W3036 終了の後と最中(子の停止の完了待ち)に届いた変換の要求は子を起こさず cancelled を返す', () => {
  it('終了の後(実行も待ちも無いときは何もせずに返る)', async () => {
    const t = setup(success());
    await t.runner.shutdown();
    expect(t.killed).toEqual([]);
    expect(await t.runner.convert('a', 'step', BYTES)).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.fake.calls).toHaveLength(0);
    expect(t.runner.busy).toBe(false);
  });

  it('終了の最中(win32 の taskkill が終わる前)', async () => {
    const t = setup(() => ({ hang: true }), { platform: 'win32', system32: '/sys32' });
    const first = t.runner.convert('a', 'step', BYTES);
    await vi.waitFor(() => expect(t.fake.running()).toHaveLength(1));
    const down = t.runner.shutdown();
    await vi.waitFor(() => expect(t.fake.calls.some((c) => c.command.endsWith('taskkill.exe'))).toBe(true));
    expect(await t.runner.convert('b', 'iges', BYTES)).toEqual({ ok: false, reason: 'cancelled' });
    const taskkill = t.fake.calls.find((c) => c.command.endsWith('taskkill.exe'))!;
    expect(taskkill.args).toEqual(['/T', '/F', '/PID', String(t.fake.calls[0]!.pid)]);
    t.fake.kill(taskkill.pid);
    await down;
    t.fake.kill(t.fake.calls[0]!.pid);
    expect(await first).toEqual({ ok: false, reason: 'cancelled' });
    expect(t.fake.calls).toHaveLength(2);
  });
});

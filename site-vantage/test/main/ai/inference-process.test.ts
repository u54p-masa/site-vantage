// inference-process.ts(詳細設計 §15.3)。偽の spawn・偽の時計(vi.useFakeTimers)・偽の待ち受けの確かめ・偽の inference-client で回す。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pickDevice } from '../../../src/main/ai/ai-judge.ts';
import type { ClientResult, SegmentValue } from '../../../src/main/ai/inference-client.ts';
import { cleanupLeftover, isUnder, parseReadyLine } from '../../../src/main/ai/inference-process.ts';
import { useTmp } from '../helpers.ts';
import { READY, clientFail, healthValue, makeHarness, never, ok, type Harness } from './process-fakes.ts';

const tmp = useTmp();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const segBody = (requestId = 1) => ({ requestId, method: 'word' as const, text: 'chair', threshold: 0.5, faceSize: 1008, faces: [] });
const segOk = (requestId = 1): ClientResult<SegmentValue> => ok({ requestId, tier: 2, precision: 'bf16', faces: [] });

/** idle まで進める(既定の health は idle)。 */
async function toIdle(h: Harness, tier = 2): Promise<void> {
  const p = h.process.ensureReady(tier);
  await tick(0);
  await tick(1_000);
  expect(await p).toEqual({ ok: true });
  expect(h.process.state()).toBe('idle');
}

const taskkills = (h: Harness) => h.runs.filter((r) => r.command === 'taskkill.exe');

describe('inference-process.ts', () => {
  it('UT-1630 起動は stopped → starting → hello → loading → idle と進む', async () => {
    const h = makeHarness(tmp());
    let n = 0;
    h.script.health = async () => ok(healthValue(++n <= 2 ? 'loading' : 'idle'));
    expect(h.process.state()).toBe('stopped');
    let done: unknown;
    void h.process.ensureReady(2).then((r) => (done = r));
    await tick(0);
    const s = h.spawns[0]!;
    expect(s.command).toBe('python');
    expect(s.args).toEqual(['-m', 'sv_inference', 'serve', '--tier', '2']);
    expect(s.options.windowsHide).toBe(true);
    expect(s.options.shell).toBe(false);
    expect(s.child.written).toHaveLength(1);
    expect(s.child.written[0]).toMatch(/^[0-9a-f]{64}\n$/);
    expect(s.child.stdinEnded).toBe(false);
    expect(h.process.state()).toBe('loading');
    await tick(1_000);
    await tick(1_000);
    expect(done).toBeUndefined();
    await tick(1_000);
    expect(done).toEqual({ ok: true });
    expect(h.states).toEqual(['starting', 'hello', 'loading', 'idle']);
    expect(h.calls.filter((c) => c.op === 'health')).toHaveLength(3);
    expect(s.child.stdinEnded).toBe(false);
  });

  it('UT-1631 準備の行が 30 秒で届かない・形が違えば startFailed', async () => {
    // a. 29,999 ms で届く。
    {
      const h = makeHarness(tmp());
      h.ready.auto = false;
      void h.process.ensureReady(2);
      await tick(29_999);
      h.last().out(READY(50123, 4321));
      await tick(0);
      expect(h.process.state()).toBe('loading');
    }
    // b. 30,000 ms まで届かない。
    {
      const h = makeHarness(tmp());
      h.ready.auto = false;
      const p = h.process.ensureReady(2);
      await tick(30_000);
      expect(await p).toEqual({ ok: false, reason: 'startFailed' });
      expect(h.process.failure()).toBe('startFailed');
      expect(h.last().stdinEnded).toBe(true);
      expect(taskkills(h).map((r) => r.args)).toEqual([['/T', '/F', '/PID', String(h.last().pid)]]);
    }
    const pad = (body: string, total: number): string => body.slice(0, -1) + ' '.repeat(total - Buffer.byteLength(body)) + '}';
    const base = JSON.stringify({ sv: 'ready', api: 1, port: 50123, pid: 4321 });
    const lines: [string, string, boolean][] = [
      ['256 バイト', pad(base, 256), true],
      ['c 257 バイト', pad(base, 257), false],
      ['d JSON でない', 'ready 50123', false],
      ['e api 2', JSON.stringify({ sv: 'ready', api: 2, port: 50123, pid: 4321 }), false],
      ['f 1023', JSON.stringify({ sv: 'ready', api: 1, port: 1023, pid: 4321 }), false],
      ['f 65536', JSON.stringify({ sv: 'ready', api: 1, port: 65536, pid: 4321 }), false],
      ['f 小数', JSON.stringify({ sv: 'ready', api: 1, port: 50123.5, pid: 4321 }), false],
      ['g 0', JSON.stringify({ sv: 'ready', api: 1, port: 50123, pid: 0 }), false],
      ['g -1', JSON.stringify({ sv: 'ready', api: 1, port: 50123, pid: -1 }), false],
      ['g 文字列', JSON.stringify({ sv: 'ready', api: 1, port: 50123, pid: '4321' }), false],
      ['port 1024', JSON.stringify({ sv: 'ready', api: 1, port: 1024, pid: 4321 }), true],
      ['port 65535', JSON.stringify({ sv: 'ready', api: 1, port: 65535, pid: 4321 }), true],
    ];
    for (const [name, line, passes] of lines) {
      const h = makeHarness(tmp());
      const m = /"port":\s*(\d+)/.exec(line);
      h.ready.port = m ? Number(m[1]) : 50123;
      h.ready.line = () => `${line}\r\n`;
      const p = h.process.ensureReady(2);
      await tick(0);
      if (passes) {
        expect(h.process.state(), name).toBe('loading');
        expect(h.calls.some((c) => c.op === 'hello'), name).toBe(true);
      } else {
        expect(await p, name).toEqual({ ok: false, reason: 'startFailed' });
        expect(h.last().stdinEnded, name).toBe(true);
        expect(taskkills(h), name).toHaveLength(1);
        expect(h.calls.some((c) => c.op === 'hello'), name).toBe(false);
      }
    }
    expect(parseReadyLine(Buffer.from(JSON.stringify({ sv: 'ready', api: 1, port: 50123, pid: 4321, x: 1 })), 1)).toBeNull();
    expect(parseReadyLine(Buffer.from([0xff, 0xfe]), 1)).toBeNull();
    expect(parseReadyLine(Buffer.from('[1]'), 1)).toBeNull();
  });

  it('UT-1632 準備の行の後の標準出力と標準エラーは数えて捨てる', async () => {
    const h = makeHarness(tmp());
    const logs: unknown[] = [];
    for (const m of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    await toIdle(h);
    const c = h.last();
    c.out(`${READY(60000, 1)}MARKER-OUT-1\nMARKER-OUT-2\n`);
    c.err('MARKER-ERR-1\nMARKER-ERR-2\nMARKER-ERR-3\n');
    await tick(0);
    const snap = h.process.snapshot();
    expect(snap.port).toBe(50123);
    expect(snap.discardedLines).toBe(6);
    expect(JSON.stringify([snap, h.states, logs]).includes('MARKER')).toBe(false);
    // 次の要求も最初のポートへ送る。
    await h.process.segment(segBody());
    expect(h.calls.filter((x) => x.op === 'segment')[0]?.conn.port).toBe(50123);
  });

  it('UT-1633 hello の応答の署名・port・pid・challenge・形が合わなければ startFailed', async () => {
    type Mode = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';
    for (const mode of ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as Mode[]) {
      const h = makeHarness(tmp());
      h.script.hello = async (conn, challenge) => {
        if (mode === 'e') return clientFail('response');
        if (mode === 'g') return never();
        return ok({
          apiVersion: 1,
          port: mode === 'b' ? conn.port + 1 : conn.port,
          pid: mode === 'c' ? 1 : 4321,
          form: mode === 'f' ? 'wsl' : 'native',
          challenge: mode === 'd' ? 'cd'.repeat(16) : challenge,
          serverTime: Date.now(),
          offsetMs: 0,
        });
      };
      const p = h.process.ensureReady(2);
      await tick(0);
      if (mode === 'g') {
        await tick(4_999);
        expect(h.process.state()).toBe('hello');
        await tick(1);
      }
      if (mode === 'a') {
        expect(h.process.state()).toBe('loading');
        continue;
      }
      expect(await p, mode).toEqual({ ok: false, reason: 'startFailed' });
      expect(taskkills(h), mode).toHaveLength(1);
      await tick(10_000);
      expect(h.calls.some((c) => c.op === 'health'), mode).toBe(false);
    }
  });

  it('UT-1634 読み込みは 1 秒ごとの健康確認で待ち、5 分で打ち切る', async () => {
    for (const mode of ['a', 'b', 'c'] as const) {
      const h = makeHarness(tmp());
      let t0 = 0;
      let n = 0;
      h.script.hello = async (conn, challenge) => {
        t0 = Date.now();
        return ok({ apiVersion: 1, port: conn.port, pid: 4321, form: 'native', challenge, serverTime: t0, offsetMs: 0 });
      };
      h.script.health = async () => {
        n++;
        if (mode === 'c') return ok(healthValue(n === 3 ? 'failed' : 'loading'));
        if (mode === 'a' && Date.now() - t0 > 299_000) return ok(healthValue('idle'));
        return ok(healthValue('loading'));
      };
      const p = h.process.ensureReady(2);
      await tick(0);
      await tick(mode === 'c' ? 3_000 : 300_000);
      if (mode === 'a') {
        expect(await p).toEqual({ ok: true });
        expect(n).toBe(300);
      } else {
        expect(await p, mode).toEqual({ ok: false, reason: 'startFailed' });
        expect(taskkills(h)).toHaveLength(1);
      }
    }
  });

  it('UT-1635 待機のまま 10 分要求が無ければ止める', async () => {
    for (const mode of ['a', 'b', 'c'] as const) {
      const h = makeHarness(tmp());
      await toIdle(h);
      if (mode === 'c') {
        await tick(9 * 60_000);
        await h.process.segment(segBody());
        await tick(0);
        expect(h.process.state()).toBe('idle');
      }
      await tick(mode === 'b' ? 600_000 : 599_000);
      const shut = h.calls.filter((c) => c.op === 'shutdown');
      if (mode === 'b') {
        expect(h.process.state()).toBe('stopping');
        expect(shut).toHaveLength(1);
      } else {
        expect(h.process.state(), mode).toBe('idle');
        expect(shut).toHaveLength(0);
      }
    }
  });

  it('UT-1636 実行中は 5 秒ごとに健康確認し、2 回続けて応答が無ければ異常', async () => {
    const plans: Record<string, ('none' | 'ok')[]> = { a: ['none', 'ok'], b: ['none', 'none'], c: ['none', 'ok', 'none'] };
    for (const [mode, seq] of Object.entries(plans)) {
      const h = makeHarness(tmp());
      await toIdle(h);
      h.script.segment = () => never();
      let i = 0;
      h.script.health = async () => (seq[i++] === 'none' ? clientFail('timeout') : ok(healthValue('busy')));
      void h.process.segment(segBody());
      await tick(0);
      expect(h.process.state()).toBe('busy');
      await tick(4_999);
      expect(i).toBe(0);
      await tick(1);
      expect(i).toBe(1);
      await tick(5_000 * (seq.length - 1));
      expect(i).toBe(seq.length);
      if (mode === 'b') {
        expect(h.process.state()).toBe('failed');
        expect(h.process.failure()).toBe('inferenceDown');
        expect(taskkills(h)).toHaveLength(1);
      } else expect(h.process.state(), mode).toBe('busy');
    }
  });

  it('UT-1637 取り消しは 10 秒で cancelled が来なければ停止の順へ進む', async () => {
    for (const mode of ['a', 'b'] as const) {
      const h = makeHarness(tmp());
      await toIdle(h);
      const d = deferred<ClientResult<SegmentValue>>();
      h.script.segment = () => d.promise;
      h.script.health = async () => ok(healthValue('busy'));
      h.script.shutdown = () => never();
      void h.process.segment(segBody(7));
      await tick(0);
      h.process.cancel(7);
      expect(h.process.state()).toBe('cancelling');
      await tick(0);
      expect(h.calls.find((c) => c.op === 'cancel')?.arg).toBe(7);
      if (mode === 'a') {
        await tick(9_999);
        d.resolve(clientFail('cancelled'));
        await tick(0);
        expect(h.process.state()).toBe('idle');
        expect(h.states.slice(-3)).toEqual(['busy', 'cancelling', 'idle']);
      } else {
        await tick(9_999);
        expect(h.process.state()).toBe('cancelling');
        await tick(1);
        expect(h.process.state()).toBe('stopping');
        expect(h.calls.filter((c) => c.op === 'shutdown')).toHaveLength(1);
      }
    }
  });

  it('UT-1638 停止は shutdown・5 秒の待ち・プロセスの木の kill の順で、exit を見たら stopped', async () => {
    for (const mode of ['a', 'b', 'c'] as const) {
      const root = tmp();
      const h = makeHarness(root);
      await toIdle(h);
      expect(existsSync(join(root, 'runtime.json'))).toBe(true);
      const child = h.last();
      h.script.shutdown = async () => {
        if (mode === 'a') queueMicrotask(() => child.exit(0));
        return ok({});
      };
      const stopped = h.process.stop();
      await tick(0);
      if (mode === 'b') {
        await tick(4_999);
        child.exit(0);
      } else if (mode === 'c') {
        await tick(4_999);
        expect(taskkills(h)).toHaveLength(0);
        await tick(1);
        expect(taskkills(h).map((r) => r.args)).toEqual([['/T', '/F', '/PID', String(child.pid)]]);
        expect(h.process.state()).toBe('stopping');
        child.exit(1);
      }
      await tick(0);
      await stopped;
      expect(h.process.state(), mode).toBe('stopped');
      if (mode !== 'c') expect(taskkills(h), mode).toHaveLength(0);
      expect(existsSync(join(root, 'runtime.json')), mode).toBe(false);
    }
  });

  it('UT-1639 子の exit は stopping なら stopped、他の状態なら failed', async () => {
    const states = ['starting', 'hello', 'loading', 'idle', 'busy', 'cancelling', 'stopping'] as const;
    for (const target of states) {
      const h = makeHarness(tmp());
      if (target === 'starting') h.ready.auto = false;
      if (target === 'hello') h.script.hello = () => never();
      if (target === 'loading') h.script.health = async () => ok(healthValue('loading'));
      void h.process.ensureReady(2);
      await tick(0);
      if (target !== 'starting' && target !== 'hello' && target !== 'loading') await tick(1_000);
      if (target === 'busy' || target === 'cancelling') {
        h.script.segment = () => never();
        h.script.health = () => never();
        void h.process.segment(segBody(3));
        await tick(0);
        if (target === 'cancelling') h.process.cancel(3);
      }
      if (target === 'stopping') {
        h.script.shutdown = () => never();
        void h.process.stop();
      }
      await tick(0);
      expect(h.process.state()).toBe(target);
      h.last().exit(1);
      await tick(0);
      if (target === 'stopping') expect(h.process.state()).toBe('stopped');
      else {
        expect(h.process.state(), target).toBe('failed');
        expect(h.process.failure(), target).toBe(target === 'starting' || target === 'hello' || target === 'loading' ? 'startFailed' : 'inferenceDown');
        expect(h.last().stdinEnded, target).toBe(true);
      }
      expect(vi.getTimerCount(), target).toBe(0);
    }
  });

  it('UT-1640 failed と stopped は次の要求で起動し直す', async () => {
    const h = makeHarness(tmp());
    await toIdle(h);
    h.last().exit(1);
    await tick(0);
    expect(h.process.state()).toBe('failed');
    await toIdle(h);
    expect(h.spawns).toHaveLength(2);
    h.script.shutdown = async () => {
      queueMicrotask(() => h.last().exit(0));
      return ok({});
    };
    await h.process.stop();
    await tick(0);
    expect(h.process.state()).toBe('stopped');
    await toIdle(h);
    expect(h.spawns).toHaveLength(3);
    const keys = h.spawns.map((s) => s.child.written[0]!.trim());
    for (const k of keys) expect(Buffer.from(k, 'hex').byteLength).toBe(32);
    expect(new Set(keys).size).toBe(3);
  });

  it('UT-1641 子の環境は許した変数だけで作る', async () => {
    const appEnv = {
      SystemRoot: 'C:\\Windows', TEMP: 'C:\\t', TMP: 'C:\\t', PATH: 'C:\\Windows\\system32',
      HF_TOKEN: 'hf_SECRETTOKEN', AWS_SECRET_ACCESS_KEY: 'AWSSECRET', SV_MARKER: 'MARKERVALUE',
    };
    const h = makeHarness(tmp(), { env: appEnv });
    const device = pickDevice([
      { index: 0, name: 'A', totalMiB: 8192, freeMiB: 7000, capability: [8, 6] },
      { index: 1, name: 'B', totalMiB: 24576, freeMiB: 23000, capability: [8, 9] },
    ]);
    h.plan = { ...h.plan!, cudaDevice: device?.index ?? null };
    await toIdle(h);
    const env = h.spawns[0]!.options.env;
    const allowed = ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'HF_HOME', 'HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'HF_HUB_DISABLE_TELEMETRY', 'PYTHONUNBUFFERED', 'PYTHONPATH', 'CUDA_VISIBLE_DEVICES'];
    for (const k of Object.keys(env)) expect(allowed).toContain(k);
    expect(env['PATH']?.startsWith(h.plan.scriptsDir)).toBe(true);
    for (const k of ['HF_HUB_OFFLINE', 'TRANSFORMERS_OFFLINE', 'HF_HUB_DISABLE_TELEMETRY', 'PYTHONUNBUFFERED']) expect(env[k]).toBe('1');
    expect(env['CUDA_VISIBLE_DEVICES']).toBe('1');
    const text = JSON.stringify(env);
    for (const s of ['hf_SECRETTOKEN', 'AWSSECRET', 'MARKERVALUE']) expect(text.includes(s)).toBe(false);
  });

  it('UT-1642 鍵は起動ごとに作り、標準入力にだけ渡す', async () => {
    const logs: unknown[] = [];
    for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a));
    const h = makeHarness(tmp());
    await toIdle(h);
    h.last().exit(1);
    await tick(0);
    await toIdle(h);
    const keys = h.spawns.map((s) => Buffer.from(s.child.written[0]!.trim(), 'hex'));
    expect(keys[0]!.equals(keys[1]!)).toBe(false);
    const elsewhere = JSON.stringify([h.spawns.map((s) => [s.command, s.args, s.options.env, s.child.written.slice(1)]), h.states, h.process.snapshot(), logs, h.runs]);
    for (const k of keys) {
      for (const form of [k.toString('latin1'), k.toString('hex'), k.toString('base64')]) expect(elsewhere.includes(form)).toBe(false);
    }
    for (const s of h.spawns) expect(s.child.written).toHaveLength(1);
  });

  it('UT-1643 起動で runtime.json を書き、止めたら消す', async () => {
    const root = tmp();
    const h = makeHarness(root);
    await toIdle(h);
    const rec = JSON.parse(readFileSync(join(root, 'runtime.json'), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(rec).sort()).toEqual(['form', 'pid', 'startedAt', 'version']);
    expect(rec).toMatchObject({ pid: h.last().pid, form: 'native', version: '1.2.3', startedAt: new Date(1_700_000_000_000).toISOString() });
    const key = h.last().written[0]!.trim();
    const text = JSON.stringify(rec);
    expect(text.includes(key)).toBe(false);
    expect(text.includes('50123')).toBe(false);
    h.script.shutdown = async () => {
      queueMicrotask(() => h.last().exit(0));
      return ok({});
    };
    await h.process.stop();
    await tick(0);
    expect(existsSync(join(root, 'runtime.json'))).toBe(false);
  });

  it('UT-1644 残ったプロセスは導入先の版の環境の実行ファイルのときだけ終わらせる', async () => {
    const rec = (form: string) => ({ pid: 777, form, version: '1.2.3', startedAt: '2026-11-03T00:00:00.000Z' });
    const inVersion = (disk: string) => join(disk, 'versions', '1.2.3', '.venv', 'bin', 'python');
    const cases: [string, unknown, (disk: string) => string | null, 'kill' | 'leftover' | 'none'][] = [
      ['a', rec('native'), inVersion, 'kill'],
      ['b', rec('native'), () => '/usr/bin/python3', 'none'],
      ['c', rec('native'), () => null, 'none'],
      ['d', '{broken', inVersion, 'none'],
      ['e', rec('wsl'), () => null, 'leftover'],
    ];
    for (const [name, content, exe, expected] of cases) {
      const disk = tmp();
      const runtime = join(disk, 'runtime.json');
      writeFileSync(runtime, typeof content === 'string' ? content : JSON.stringify(content));
      const runs: { command: string; args: readonly string[] }[] = [];
      await cleanupLeftover({
        root: disk,
        platform: 'linux',
        run: async (command, args) => {
          runs.push({ command, args });
          return { code: 0, stdout: '' };
        },
        wslExe: 'wsl.exe',
        processPath: async () => exe(disk),
        killPid: (pid) => runs.push({ command: 'kill', args: [String(pid)] }),
      });
      if (expected === 'kill') expect(runs, name).toEqual([{ command: 'kill', args: ['777'] }]);
      else if (expected === 'leftover') expect(runs, name).toEqual([{ command: 'wsl.exe', args: ['-d', 'SiteVantage-Inference', '--exec', '/home/sv/inference/bin/stop-leftover'] }]);
      else expect(runs, name).toEqual([]);
      expect(existsSync(runtime), name).toBe(false);
    }
    // Windows は taskkill /T /F /PID で終わらせ、パスの大文字小文字を区別しない。
    const disk = tmp();
    writeFileSync(join(disk, 'runtime.json'), JSON.stringify({ pid: 777, form: 'native', version: '1.2.3', startedAt: '2026-11-03T00:00:00.000Z' }));
    const runs: { command: string; args: readonly string[] }[] = [];
    await cleanupLeftover({
      root: disk,
      platform: 'win32',
      run: async (command, args) => {
        runs.push({ command, args });
        return { code: 0, stdout: '' };
      },
      wslExe: 'wsl.exe',
      processPath: async () => join(disk, 'versions', '1.2.3', '.venv', 'Scripts', 'python.exe').toUpperCase(),
    });
    expect(runs).toEqual([{ command: 'taskkill.exe', args: ['/T', '/F', '/PID', '777'] }]);
    // runtime.json が無ければ何もしない。
    await cleanupLeftover({ root: tmp(), platform: 'win32', run: async () => { throw new Error('no'); }, wslExe: 'wsl.exe', processPath: async () => null });
    expect(isUnder('C:\\inf\\versions\\1.2.3\\x.exe', 'C:\\inf\\versions\\1.2.3', 'win32')).toBe(true);
    expect(isUnder('C:\\inf\\versions\\1.2.30\\x.exe', 'C:\\inf\\versions\\1.2.3', 'win32')).toBe(false);
    expect(isUnder('/a/b', '/a/b', 'linux')).toBe(false);
  });

  it('UT-1645 段の変更・記録の読み直し・導入のジョブは idle なら止め、busy なら実行の後に止める', async () => {
    // a. idle で段を変える。
    {
      const h = makeHarness(tmp());
      await toIdle(h);
      h.script.shutdown = () => never();
      void h.process.stopWhenIdle();
      expect(h.process.state()).toBe('stopping');
    }
    // b. busy で段を変え、切り出しを返させる。c. busy で導入のジョブを始める(止まるまでジョブの子を起こさない)。
    {
      const h = makeHarness(tmp());
      await toIdle(h);
      const d = deferred<ClientResult<SegmentValue>>();
      h.script.segment = () => d.promise;
      h.script.health = async () => ok(healthValue('busy'));
      h.script.shutdown = async () => {
        queueMicrotask(() => h.last().exit(0));
        return ok({});
      };
      void h.process.segment(segBody());
      await tick(0);
      let jobStarted = false;
      void h.process.stopWhenIdle().then(() => (jobStarted = true));
      await tick(20_000);
      expect(h.process.state()).toBe('busy');
      expect(jobStarted).toBe(false);
      d.resolve(segOk());
      await tick(0);
      expect(h.states).toContain('stopping');
      expect(h.process.state()).toBe('stopped');
      expect(jobStarted).toBe(true);
    }
    // 段が違う ensureReady は idle を止めて起動し直す。
    {
      const h = makeHarness(tmp());
      await toIdle(h, 2);
      h.script.shutdown = async () => {
        queueMicrotask(() => h.last().exit(0));
        return ok({});
      };
      const p = h.process.ensureReady(3);
      await tick(0);
      await tick(1_000);
      expect(await p).toEqual({ ok: true });
      expect(h.spawns.map((s) => s.args.at(-1))).toEqual(['2', '3']);
      expect(h.process.snapshot().tier).toBe(3);
    }
  });

  it('UT-W910 状態ごとの時計の張り替えの分岐', async () => {
    const h = makeHarness(tmp());
    h.ready.auto = false;
    let healthState: 'loading' | 'idle' = 'loading';
    h.script.health = async () => ok(healthValue(healthState));
    expect(vi.getTimerCount()).toBe(0);
    void h.process.ensureReady(2);
    await tick(0);
    expect(h.process.state()).toBe('starting');
    expect(vi.getTimerCount()).toBe(1);
    const helloGate = deferred<void>();
    h.script.hello = async (conn, challenge) => {
      await helloGate.promise;
      return ok({ apiVersion: 1, port: conn.port, pid: 4321, form: 'native', challenge, serverTime: Date.now(), offsetMs: 0 });
    };
    h.last().out(READY(50123, 4321));
    await tick(0);
    expect(h.process.state()).toBe('hello');
    expect(vi.getTimerCount()).toBe(1);
    helloGate.resolve();
    await tick(0);
    expect(h.process.state()).toBe('loading');
    expect(vi.getTimerCount()).toBe(1);
    healthState = 'idle';
    await tick(1_000);
    expect(h.process.state()).toBe('idle');
    expect(vi.getTimerCount()).toBe(1);
    h.script.segment = () => never();
    h.script.health = () => never();
    void h.process.segment(segBody(4));
    await tick(0);
    expect(h.process.state()).toBe('busy');
    expect(vi.getTimerCount()).toBe(1);
    h.process.cancel(4);
    await tick(0);
    expect(h.process.state()).toBe('cancelling');
    expect(vi.getTimerCount()).toBe(1);
    h.script.shutdown = () => never();
    await tick(10_000);
    expect(h.process.state()).toBe('stopping');
    expect(vi.getTimerCount()).toBe(1);
    h.last().exit(0);
    await tick(0);
    expect(h.process.state()).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
    // failed へ入れば 0。
    h.ready.auto = true;
    h.script.health = async () => ok(healthValue('idle'));
    void h.process.ensureReady(2);
    await tick(0);
    await tick(1_000);
    h.last().exit(1);
    await tick(0);
    expect(h.process.state()).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
    // idle 以外での segment・translate は送らない。
    expect(await h.process.segment(segBody())).toEqual({ ok: false, error: { kind: 'network', fatal: false } });
    expect(await h.process.translate('x')).toEqual({ ok: false, error: { kind: 'network', fatal: false } });
  });

  it('切り出しの応答の読み分け(fatal は異常、503 loading は読み込みへ戻る、訳も busy を経る)', async () => {
    const h = makeHarness(tmp());
    await toIdle(h);
    h.script.segment = async () => clientFail('loading');
    let n = 0;
    h.script.health = async () => ok(healthValue(++n < 2 ? 'loading' : 'idle'));
    await h.process.segment(segBody());
    expect(h.process.state()).toBe('loading');
    const p = h.process.ensureReady(2);
    await tick(2_000);
    expect(await p).toEqual({ ok: true });
    expect(await h.process.translate('消火器')).toEqual({ ok: true, value: { phrase: 'x' } });
    expect(h.states.slice(-2)).toEqual(['busy', 'idle']);
    h.script.segment = async () => clientFail('badRequest');
    await h.process.segment(segBody());
    expect(h.process.state()).toBe('failed');
    expect(h.process.failure()).toBe('inferenceResponse');
  });

  it('プレートの読み取りの要求: plate-detect と vlm は gpu で busy を経て、ocr は busy の間も並べて送り状態を変えない(詳細設計 §16.4.2)', async () => {
    const h = makeHarness(tmp());
    // 確かめの前は ocr も送らない。
    const rt = (reader: 'vlm' | 'ocr', requestId: number) => ({ requestId, reader, width: 1, height: 1, rgb: new Uint8Array(3), script: 'latin' as const, vertical: false });
    expect(await h.process.readText(rt('ocr', 1))).toEqual({ ok: false, error: { kind: 'network', fatal: false } });
    await toIdle(h);
    expect(await h.process.ensureShared(2)).toEqual({ ok: true });
    expect(await h.process.plateDetect({ requestId: 2, faceSize: 4, faces: [], groups: [], threshold: 0.5 })).toMatchObject({ ok: true });
    expect(h.states.slice(-2)).toEqual(['busy', 'idle']);
    // gpu の要求の間に ocr を送る。
    const gpu = deferred<ClientResult<never>>();
    const cpu = deferred<ClientResult<never>>();
    h.script.readText = (_c, req) => (req.reader === 'vlm' ? gpu.promise : cpu.promise);
    const v = h.process.readText(rt('vlm', 3));
    expect(h.process.state()).toBe('busy');
    // busy の間でも cpu の通り道の準備は待たない。段が違えば ensureReady と同じ(止めて起動し直す)。
    expect(await h.process.ensureShared(2)).toEqual({ ok: true });
    const o = h.process.readText(rt('ocr', 4));
    await tick(0);
    expect(h.calls.filter((c) => c.op === 'readText').map((c) => (c.arg as { requestId: number }).requestId)).toEqual([3, 4]);
    // cpu の通り道は 1 つずつ。
    expect(await h.process.readText(rt('ocr', 5))).toEqual({ ok: false, error: { kind: 'network', fatal: false } });
    // cpu の要求の取り消しは /v1/cancel だけを送り、状態を変えない。
    h.process.cancel(4);
    expect(h.calls.filter((c) => c.op === 'cancel').map((c) => c.arg)).toEqual([4]);
    expect(h.process.state()).toBe('busy');
    cpu.resolve(clientFail('cancelled'));
    expect(await o).toEqual({ ok: false, error: { kind: 'cancelled', fatal: false } });
    expect(h.process.state()).toBe('busy');
    gpu.resolve(clientFail('modelFailed'));
    await v;
    expect(h.process.state()).toBe('idle');
    // ocr の fatal な応答は異常。
    h.script.readText = async () => clientFail('response');
    await h.process.readText(rt('ocr', 6));
    expect(h.process.state()).toBe('failed');
    expect(h.process.failure()).toBe('inferenceResponse');
  });

  it('main の時間の上限で諦めた要求には /v1/cancel を送り、取り消しで送った後は送らない。SV_QWEN_TIMEOUT_SEC はアプリの環境に在るときだけ写す', async () => {
    const h = makeHarness(tmp());
    await toIdle(h);
    const cancels = () => h.calls.filter((c) => c.op === 'cancel').map((c) => c.arg);
    h.script.segment = async () => clientFail('timeout');
    await h.process.segment(segBody(11));
    h.script.plateDetect = async () => clientFail('timeout');
    await h.process.plateDetect({ requestId: 12, faceSize: 4, faces: [], groups: [], threshold: 0.5 });
    h.script.readText = async () => clientFail('timeout');
    const rt = (reader: 'vlm' | 'ocr', requestId: number) => ({ requestId, reader, width: 1, height: 1, rgb: new Uint8Array(3), script: 'latin' as const, vertical: false });
    await h.process.readText(rt('vlm', 13));
    await h.process.readText(rt('ocr', 14));
    // 時間切れでない失敗には送らない。
    h.script.readText = async () => clientFail('modelFailed');
    await h.process.readText(rt('ocr', 15));
    expect(cancels()).toEqual([11, 12, 13, 14]);
    // ocr を取り消してから時間切れが返っても 2 度送らない。
    const late = deferred<ClientResult<never>>();
    h.script.readText = () => late.promise;
    const o = h.process.readText(rt('ocr', 16));
    await tick(0);
    h.process.cancel(16);
    late.resolve(clientFail('timeout'));
    await o;
    expect(cancels()).toEqual([11, 12, 13, 14, 16]);
    const { childEnv } = await import('../../../src/main/ai/inference-process.ts');
    const plan = h.plan!;
    expect(childEnv(plan, { SV_QWEN_TIMEOUT_SEC: '120' })['SV_QWEN_TIMEOUT_SEC']).toBe('120');
    expect(childEnv(plan, { SV_QWEN_TIMEOUT_SEC: 'x; rm' })['SV_QWEN_TIMEOUT_SEC']).toBeUndefined();
    expect(childEnv(plan, {})['SV_QWEN_TIMEOUT_SEC']).toBeUndefined();
    expect(childEnv({ ...plan, form: 'wsl' }, { SV_QWEN_TIMEOUT_SEC: '120' })['SV_QWEN_TIMEOUT_SEC']).toBeUndefined();
  });

  it('UT-2840 native の子に版の環境の src を PYTHONPATH で渡し、アプリの値とプロキシを使わない', async () => {
    const { childEnv } = await import('../../../src/main/ai/inference-process.ts');
    const plan = { ...makeHarness(tmp()).plan!, root: '/r', version: '1.2.3', form: 'native' as const };
    const app = { PYTHONPATH: '/evil', HTTPS_PROXY: 'http://p:1', PATH: '/bin' };
    const env = childEnv(plan, app);
    expect(env['PYTHONPATH']).toBe(join('/r', 'versions', '1.2.3', 'src'));
    expect(env['HTTPS_PROXY']).toBeUndefined();
    const wsl = childEnv({ ...plan, form: 'wsl' }, app);
    expect(wsl['PYTHONPATH']).toBeUndefined();
    expect(wsl['WSLENV']).toBeUndefined();
  });
});

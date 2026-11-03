// wsl.ts と InferenceProcess の WSL2 の形(詳細設計 §15.4)。wsl.exe は偽の spawn・偽の RunCommand で試す。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListenRow } from '../../../src/main/ai/listen-check.ts';
import {
  checkListenCommand, networkingModeCommand, parseCheckListen, parseNetworkingMode, serveCommand, stopLeftoverCommand, waitOuterListen,
} from '../../../src/main/ai/wsl.ts';
import { useTmp } from '../helpers.ts';
import { type Harness, makeHarness, never, ok } from './process-fakes.ts';

const tmp = useTmp();
const PORT = 50123;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_700_000_000_000);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
const relay = (address: string): ListenRow => ({ address, port: PORT, pid: 88, processName: 'wslrelay' });
const other: ListenRow = { address: '127.0.0.1', port: PORT, pid: 99, processName: 'node' };

interface WslScript {
  mode?: { code: number | null; stdout: string } | 'throw';
  inner?: (port: number) => { code: number | null; stdout: string };
}

/** WSL2 の形の harness。既定は nat・中の待ち受けが正しい・外は wslrelay の 127.0.0.1 と ::1。 */
function wslHarness(script: WslScript = {}): Harness {
  const h = makeHarness(tmp());
  h.plan = { ...h.plan!, form: 'wsl', sidecar: null, wslExe: 'wsl.exe' };
  h.runResult = (command, args) => {
    if (args.includes('wslinfo')) {
      if (script.mode === 'throw') throw new Error('spawn');
      return script.mode ?? { code: 0, stdout: 'nat\n' };
    }
    if (args.some((a) => a.endsWith('/check-listen'))) {
      const port = Number(args[args.length - 1]);
      return script.inner ? script.inner(port) : { code: 0, stdout: `127.0.0.1:${port}\n` };
    }
    return { code: 0, stdout: '' };
  };
  h.listenWindows = async () => [relay('127.0.0.1'), relay('::1')];
  return h;
}

const leftovers = (h: Harness) => h.runs.filter((r) => r.args.some((a) => a.endsWith('/stop-leftover')));
const serves = (h: Harness) => h.spawns.filter((s) => s.args.some((a) => a.endsWith('/serve')));

describe('wsl.ts', () => {
  it('UT-1649 wsl.exe の引数は決まった文字列と検証した版・段・ポートだけ', async () => {
    const cmds = [networkingModeCommand(), serveCommand('1.2.3', 2), checkListenCommand(PORT), stopLeftoverCommand()];
    expect(cmds.map((c) => c?.args)).toEqual([
      ['-d', 'SiteVantage-Inference', '--exec', 'wslinfo', '--networking-mode'],
      ['-d', 'SiteVantage-Inference', '--cd', '/home/sv', '--exec', '/home/sv/inference/bin/serve', '1.2.3', '2'],
      ['-d', 'SiteVantage-Inference', '--exec', '/home/sv/inference/bin/check-listen', '50123'],
      ['-d', 'SiteVantage-Inference', '--exec', '/home/sv/inference/bin/stop-leftover'],
    ]);
    for (const c of cmds) {
      expect(c?.command).toBe('wsl.exe');
      expect(c?.env).toEqual({ WSL_UTF8: '1' });
      expect(c?.env).not.toHaveProperty('WSLENV');
    }
    // 起動の流れで使う 6 つ(形の判定・起動・中の待ち受け・外の待ち受け・hello・残りの片付け)。
    const h = wslHarness();
    await tick(0);
    void h.process.ensureReady(2);
    await tick(0);
    await tick(1_000);
    expect(h.process.state()).toBe('idle');
    h.script.shutdown = async () => {
      queueMicrotask(() => h.last().exit(0));
      return ok({});
    };
    await h.process.stop();
    await tick(0);
    const wslRuns = h.runs.filter((r) => r.command === 'wsl.exe');
    expect(wslRuns.map((r) => r.args)).toEqual([cmds[0]!.args, cmds[2]!.args, cmds[3]!.args]);
    for (const r of wslRuns) {
      expect(r.options?.env?.['WSL_UTF8']).toBe('1');
      expect(r.options?.env).not.toHaveProperty('WSLENV');
    }
    const s = serves(h)[0]!;
    expect([s.command, ...s.args]).toEqual(['wsl.exe', ...cmds[1]!.args]);
    expect(s.options.shell).toBe(false);
    expect(s.options.env['WSL_UTF8']).toBe('1');
    expect(s.options.env).not.toHaveProperty('WSLENV');
    expect(h.calls.some((c) => c.op === 'hello')).toBe(true);
  });

  it('UT-1650 版の形が合わなければ wsl.exe も Python も起こさない', async () => {
    const versions = ['1.2.3', '9999.0.0', '1.2', '1.2.3.4', '10000.0.0', '1.2.3;rm', '../1.2.3', '1.2.3\n', '１.２.３'];
    for (const form of ['native', 'wsl'] as const) {
      for (const v of versions) {
        const h = form === 'wsl' ? wslHarness() : makeHarness(tmp());
        h.plan = { ...h.plan!, version: v };
        const r = await (async () => {
          const p = h.process.ensureReady(2);
          await tick(0);
          return Promise.race([p, Promise.resolve('pending')]);
        })();
        const valid = v === '1.2.3' || v === '9999.0.0';
        expect(h.spawns.length > 0, `${form} ${JSON.stringify(v)}`).toBe(valid);
        if (!valid) {
          expect(r).toEqual({ ok: false, reason: 'startFailed' });
          expect(h.runs, v).toEqual([]);
        }
      }
    }
    expect(serveCommand('1.2', 2)).toBeNull();
    expect(serveCommand('1.2.3', 5)).toBeNull();
    expect(serveCommand('1.2.3', 0)).toBeNull();
    expect(checkListenCommand(80)).toBeNull();
  });

  it('UT-1651 ネットワークの形が nat・mirrored でなければ wslNetwork で起動を拒む', async () => {
    const outputs: [string, { code: number | null; stdout: string }, boolean][] = [
      ['nat', { code: 0, stdout: 'nat\r\n' }, true],
      ['mirrored', { code: 0, stdout: 'mirrored\n' }, true],
      ['virtioproxy', { code: 0, stdout: 'virtioproxy\n' }, false],
      ['空', { code: 0, stdout: '' }, false],
      ['NAT', { code: 0, stdout: 'NAT\n' }, false],
      ['終了コード 1', { code: 1, stdout: 'nat\n' }, false],
    ];
    for (const [name, mode, passes] of outputs) {
      const h = wslHarness({ mode });
      if (name === 'mirrored') h.listenWindows = async () => [];
      const p = h.process.ensureReady(2);
      await tick(0);
      if (passes) expect(serves(h), name).toHaveLength(1);
      else {
        expect(serves(h), name).toHaveLength(0);
        expect(await p, name).toEqual({ ok: false, reason: 'wslNetwork' });
      }
    }
    expect(parseNetworkingMode(null, 'nat')).toBeNull();
  });

  it('UT-1652 中の待ち受けは 127.0.0.1:<ポート> の 1 行だけを通す', async () => {
    const outs: [string, (p: number) => string, boolean][] = [
      ['a', (p) => `127.0.0.1:${p}\n`, true],
      ['b', (p) => `127.0.0.1:${p}\n0.0.0.0:${p}\n`, false],
      ['c', (p) => `[::]:${p}\n`, false],
      ['d', (p) => `127.0.0.1:${p + 1}\n`, false],
      ['e', () => '', false],
    ];
    for (const [name, out, passes] of outs) {
      const h = wslHarness({ inner: (p) => ({ code: 0, stdout: out(p) }) });
      let windowsRead = 0;
      h.listenWindows = async () => {
        windowsRead++;
        return [relay('127.0.0.1')];
      };
      const p = h.process.ensureReady(2);
      await tick(0);
      if (passes) expect(windowsRead, name).toBeGreaterThan(0);
      else {
        expect(await p, name).toEqual({ ok: false, reason: 'startFailed' });
        expect(windowsRead, name).toBe(0);
        expect(h.last().kills, name).toEqual(['SIGKILL']);
      }
    }
    expect(parseCheckListen(1, `127.0.0.1:${PORT}`, PORT)).toBe(false);
  });

  it('UT-1653 外の待ち受けは NAT なら wslrelay の 127.0.0.1・::1 だけ、ミラーなら無いこと', async () => {
    type Case = { name: string; mode: 'nat' | 'mirrored'; rows: (elapsed: number) => ListenRow[]; expect: 'hello' | 'fail' | 'conflict' };
    const cases: Case[] = [
      { name: 'a', mode: 'nat', rows: () => [relay('127.0.0.1'), relay('::1')], expect: 'hello' },
      { name: 'b', mode: 'nat', rows: () => [relay('127.0.0.1'), relay('0.0.0.0')], expect: 'fail' },
      { name: 'c', mode: 'nat', rows: (t) => (t >= 4_500 ? [relay('127.0.0.1'), relay('::1')] : []), expect: 'hello' },
      { name: 'd', mode: 'nat', rows: () => [], expect: 'fail' },
      { name: 'e', mode: 'mirrored', rows: () => [], expect: 'hello' },
      { name: 'f', mode: 'mirrored', rows: () => [other], expect: 'conflict' },
    ];
    for (const c of cases) {
      const h = wslHarness({ mode: { code: 0, stdout: `${c.mode}\n` } });
      h.script.hello = () => never();
      h.exitOnKill = true;
      let t0 = -1;
      const reads: number[] = [];
      h.listenWindows = async () => {
        if (t0 < 0) t0 = Date.now();
        reads.push(Date.now() - t0);
        return c.rows(Date.now() - t0);
      };
      const p = h.process.ensureReady(2);
      await tick(0);
      // hello には 5 秒の時計があるので、hello へ入ったところで止める。
      for (let t = 0; t < 6_000 && h.process.state() === 'starting'; t += 500) await tick(500);
      if (c.expect === 'hello') {
        expect(h.process.state(), c.name).toBe('hello');
        if (c.name === 'c') expect(reads).toEqual([0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500]);
      } else if (c.expect === 'fail') {
        expect(await p, c.name).toEqual({ ok: false, reason: 'startFailed' });
        if (c.name === 'd') expect(reads.at(-1)).toBe(5_000);
      } else {
        // 競合は段 2 からやり直す(3 回とも競合なので portConflict)。
        expect(await p, c.name).toEqual({ ok: false, reason: 'portConflict' });
        expect(serves(h)).toHaveLength(3);
      }
    }
  });

  it('UT-1654 ポートの競合は段 2 からやり直し、3 回で通らなければ portConflict', async () => {
    for (const mode of ['a', 'b'] as const) {
      const h = wslHarness();
      h.script.hello = () => never();
      let ports = 50000;
      h.ready.line = (port, pid) => `${JSON.stringify({ sv: 'ready', api: 1, port, pid })}\n`;
      h.listenWindows = async () => {
        const attempt = serves(h).length;
        return mode === 'a' && attempt === 3 ? [relay('127.0.0.1')] : [relay('127.0.0.1'), other];
      };
      // 起動のたびに別のポート。前の子は kill で終わる。
      const origSpawnCount = (): number => serves(h).length;
      const p = h.process.ensureReady(2);
      for (let i = 0; i < 10; i++) {
        await tick(0);
        const c = h.last();
        if (c.kills.length > 0 && !c.exited) c.exit(1);
        h.ready.port = ++ports;
      }
      await tick(0);
      expect(origSpawnCount(), mode).toBe(3);
      if (mode === 'a') expect(h.process.state()).toBe('hello');
      else expect(await p).toEqual({ ok: false, reason: 'portConflict' });
      // やり直しの前の子は kill され、残りの片付けが流れる。
      for (const s of serves(h).slice(0, 2)) expect(s.child.kills).toEqual(['SIGKILL']);
      expect(leftovers(h).length).toBeGreaterThanOrEqual(2);
    }
  });

  it('UT-1655 WSL2 の形の hello は form が wsl のものだけを受ける', async () => {
    for (const form of ['wsl', 'native'] as const) {
      const h = wslHarness();
      h.script.hello = async (conn, challenge) => ok({ apiVersion: 1, port: conn.port, pid: 4321, form, challenge, serverTime: Date.now(), offsetMs: 0 });
      h.script.health = () => never();
      const p = h.process.ensureReady(2);
      await tick(0);
      if (form === 'wsl') expect(h.process.state()).toBe('loading');
      else expect(await p).toEqual({ ok: false, reason: 'startFailed' });
    }
  });

  it('UT-1656 WSL2 の形の停止は wsl.exe を kill した後に必ず残りの片付けを流す', async () => {
    for (const mode of ['a', 'b', 'c'] as const) {
      const h = wslHarness();
      void h.process.ensureReady(2);
      await tick(0);
      await tick(1_000);
      expect(h.process.state()).toBe('idle');
      const child = h.last();
      h.script.shutdown = async () => {
        if (mode === 'a') queueMicrotask(() => child.exit(0));
        return ok({});
      };
      if (mode === 'c') {
        h.script.segment = async () => ({ ok: false, error: { kind: 'response', fatal: true } });
        await h.process.segment({ requestId: 1, method: 'word', text: 'x', threshold: 0.5, faceSize: 1008, faces: [] });
        expect(h.process.state()).toBe('failed');
        expect(child.kills).toEqual(['SIGKILL']);
      } else {
        void h.process.stop();
        await tick(0);
        if (mode === 'b') {
          await tick(4_999);
          expect(child.kills).toEqual([]);
          await tick(1);
          expect(child.kills).toEqual(['SIGKILL']);
        }
      }
      if (mode !== 'a') {
        expect(leftovers(h), mode).toHaveLength(0);
        child.exit(0);
      }
      await tick(0);
      expect(leftovers(h), mode).toHaveLength(1);
      expect(h.runs.filter((r) => r.command === 'taskkill.exe')).toHaveLength(0);
      if (mode !== 'c') expect(h.process.state()).toBe('stopped');
    }
  });

  it('UT-1657 鍵は wsl.exe の標準入力へ書き、引数と環境に載せない', async () => {
    const h = wslHarness();
    void h.process.ensureReady(2);
    await tick(0);
    await tick(1_000);
    h.script.shutdown = async () => {
      queueMicrotask(() => h.last().exit(0));
      return ok({});
    };
    await h.process.stop();
    await tick(0);
    const serve = serves(h)[0]!;
    const key = Buffer.from(serve.child.written[0]!.trim(), 'hex');
    expect(key.byteLength).toBe(32);
    expect(serve.child.written).toHaveLength(1);
    const elsewhere = JSON.stringify([serve.args, serve.options.env, h.runs]);
    for (const form of [key.toString('latin1'), key.toString('hex'), key.toString('base64')]) expect(elsewhere.includes(form)).toBe(false);
    // 標準入力を持つのは serve の wsl.exe だけ(他は RunCommand で流し、標準入力へ何も書かない)。
    expect(h.spawns).toHaveLength(1);
  });

  it('UT-W912 出力の読みとやり直しの分岐', async () => {
    // 形の判定の命令が起動できない。
    {
      const h = wslHarness({ mode: 'throw' });
      expect(await (async () => {
        const p = h.process.ensureReady(2);
        await tick(0);
        return p;
      })()).toEqual({ ok: false, reason: 'wslNetwork' });
      expect(h.spawns).toHaveLength(0);
    }
    // 中の待ち受けの命令の終了コードが 1。
    {
      const h = wslHarness({ inner: (p) => ({ code: 1, stdout: `127.0.0.1:${p}` }) });
      const p = h.process.ensureReady(2);
      await tick(0);
      expect(await p).toEqual({ ok: false, reason: 'startFailed' });
      h.last().exit(1);
      await tick(0);
      expect(leftovers(h)).toHaveLength(1);
    }
    // 外の待ち受けを読めない。
    {
      const h = wslHarness();
      h.listenWindows = async () => null;
      const p = h.process.ensureReady(2);
      await tick(0);
      expect(await p).toEqual({ ok: false, reason: 'startFailed' });
      expect(h.last().kills).toEqual(['SIGKILL']);
    }
    // serve の spawn が例外。
    {
      const h = wslHarness();
      h.spawnError = true;
      const p = h.process.ensureReady(2);
      await tick(0);
      expect(await p).toEqual({ ok: false, reason: 'startFailed' });
    }
    // 待つのをやめる口と、ミラーの 1 回だけの読み。
    const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
    expect(await waitOuterListen('nat', PORT, { read: async () => [], sleep, now: () => Date.now(), cancelled: () => true })).toBe('bad');
    let reads = 0;
    expect(await waitOuterListen('mirrored', PORT, { read: async () => (reads++, []), sleep, now: () => Date.now() })).toBe('ok');
    expect(reads).toBe(1);
  });
});

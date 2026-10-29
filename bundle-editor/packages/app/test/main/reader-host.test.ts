// main/reader-host.ts と before-quit(詳細設計 §4.20。test-unit/app-main.yml の UT-530・UT-531)。
import { EventEmitter } from 'node:events';
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderHost, type ReaderProcess } from '../../src/main/reader-host.ts';
import type { HostToReader } from '../../src/shared/protocol.ts';
import { removeWorkDirsOf } from '../../src/main/stale-work-dirs.ts';
import { bootMain, tick } from './boot.ts';
import { FakeUtility } from './fake-electron.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock('electron');
});

function setup(root?: string) {
  const forks: FakeUtility[] = [];
  const toRenderer: { generation: number; port: unknown }[] = [];
  const exited: number[] = [];
  // 作業領域の消去(実物の fs)の Promise を控え、試験は tick を数えずにその完了を待つ(負荷が高いと readdir と rm は 5 tick を超える)。
  const removals: Promise<void>[] = [];
  const host = new ReaderHost({
    fork: () => {
      const u = new FakeUtility('/x/dist/reader/reader.mjs');
      forks.push(u);
      return u as never;
    },
    createChannel: () => ({ port1: { side: 1 }, port2: { side: 2 } }),
    sendPortToRenderer: (generation, port) => toRenderer.push({ generation, port }),
    onUnexpectedExit: (g) => exited.push(g),
    removeWorkDirs: (pid) => {
      const removal = removeWorkDirsOf(root ?? tmpdir(), pid);
      removals.push(removal);
      return removal;
    },
  });
  const shutdowns = () => forks.map((f, i) => (f.messages.some((m) => (m.message as { t: string }).t === 'shutdown') ? i + 1 : 0)).filter(Boolean);
  return { host, forks, toRenderer, exited, shutdowns, removals };
}

describe('UT-530 ReaderHost は世代ごとに読み取りプロセスを起こして port を両端へ配り、commit は他を、discard はその世代を止める', () => {
  it('UT-530 a・b', async () => {
    const a = setup();
    expect([a.host.start(), a.host.start(), a.host.start()]).toEqual([1, 2, 3]);
    a.forks.forEach((f, i) => {
      expect(f.messages[0]).toEqual({ message: { t: 'init' }, transfer: [{ side: 1 }] });
      expect(a.toRenderer[i]).toEqual({ generation: i + 1, port: { side: 2 } });
    });
    void a.host.commit(2);
    expect(new Set(a.shutdowns())).toEqual(new Set([1, 3]));
    const b = setup();
    b.host.start();
    b.host.start();
    b.host.start();
    void b.host.discard(3);
    expect(b.shutdowns()).toEqual([3]);
  });

  it('UT-530 fork は reader/reader.mjs を指す(main.ts の配線)', async () => {
    const { fake, window } = await bootMain();
    const start = fake.ipcHandlers.get('be:reader:start')!;
    const win = window!;
    start({ sender: win.webContents, senderFrame: { url: 'app://bundle-editor/index.html' } });
    expect(fake.forks[0]!.modulePath).toMatch(/dist[\\/]reader[\\/]reader\.mjs$/);
    expect(win.webContents.posted[0]).toMatchObject({ channel: 'be:reader:port', message: { generation: 1 } });
  });
});

describe('UT-531 止めるときは shutdown を送って 5 秒まで待ち、過ぎたら kill して作業領域を消す。異常終了も消し、今の世代ならレンダラへ知らせる', () => {
  it('UT-531 a〜d', async () => {
    const root = await fsp.mkdtemp(join(tmpdir(), 'be-app-host-'));
    const mk = (pid: number) => fsp.mkdir(join(root, `bundle-editor-app-${pid}-x`));
    const exists = (pid: number) => fsp.stat(join(root, `bundle-editor-app-${pid}-x`)).then(() => true, () => false);
    try {
      // a: 世代 2 を止め、4,999 ms では kill せず 5,000 ms で kill して作業領域を消す。
      const a = setup(root);
      a.host.start();
      a.host.start();
      await mk(a.forks[1]!.pid);
      vi.useFakeTimers();
      const committing = a.host.commit(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(a.forks[1]!.killed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(a.forks[1]!.killed).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      a.forks[1]!.emit('exit', 0);
      await committing;
      expect(a.removals).toHaveLength(1);
      expect(await exists(a.forks[1]!.pid)).toBe(false);

      // b: 1,000 ms 後に exit すれば kill しない。
      const b = setup(root);
      b.host.start();
      b.host.start();
      vi.useFakeTimers();
      void b.host.commit(1);
      await vi.advanceTimersByTimeAsync(1_000);
      b.forks[1]!.emit('exit', 0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(b.forks[1]!.killed).not.toHaveBeenCalled();
      vi.useRealTimers();

      // c: 止める指示なしに今の世代 1 が exit する。
      const c = setup(root);
      c.host.start();
      await c.host.commit(1);
      await mk(c.forks[0]!.pid);
      c.forks[0]!.emit('exit', 1);
      expect(c.removals).toHaveLength(1);
      await Promise.all(c.removals);
      expect(await exists(c.forks[0]!.pid)).toBe(false);
      expect(c.exited).toEqual([1]);

      // d: 止める指示なしに今でない世代 2 が exit する。
      const d = setup(root);
      d.host.start();
      await d.host.commit(1);
      d.host.start();
      await mk(d.forks[1]!.pid);
      d.forks[1]!.emit('exit', 1);
      expect(d.removals).toHaveLength(1);
      await Promise.all(d.removals);
      expect(await exists(d.forks[1]!.pid)).toBe(false);
      expect(d.exited).toEqual([]);
    } finally {
      vi.useRealTimers();
      await fsp.rm(root, { recursive: true, force: true });
    }
  });

  it('UT-531 e before-quit は全世代の終了を待って app.quit を 1 回呼ぶ', async () => {
    const { fake, window } = await bootMain();
    const win = window!;
    const start = fake.ipcHandlers.get('be:reader:start')!;
    const sender = { sender: win.webContents, senderFrame: { url: 'app://bundle-editor/index.html' } };
    start(sender);
    start(sender);
    const event = { preventDefault: vi.fn() };
    fake.app.emit('before-quit', event);
    expect(event.preventDefault).toHaveBeenCalled();
    await tick();
    expect(fake.calls.filter((c) => c === 'quit')).toEqual([]);
    for (const f of fake.forks) f.emit('exit', 0);
    await tick();
    await tick();
    expect(fake.calls.filter((c) => c === 'quit')).toEqual(['quit']);
  });
});

/** ReaderProcess の実物の口だけを持つ偽物(pid を undefined にできる)。 */
class BareProcess extends EventEmitter implements ReaderProcess {
  readonly messages: HostToReader[] = [];
  readonly kill = vi.fn(() => true);
  throwOnPost = false;
  readonly pid: number | undefined;
  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
  }
  postMessage(message: HostToReader): void {
    if (this.throwOnPost) throw new Error('終わりかけ');
    this.messages.push(message);
  }
}

describe('UT-W144 ReaderHost の残りの枝: 作業領域の知らせ・知らない世代・今でない世代の discard・killCurrent・二重の stop・pid の無い子・止める指示の失敗・今の世代の discard', () => {
  it('UT-W144 a〜h', async () => {
    const procs: BareProcess[] = [];
    const pids: (number | undefined)[] = [];
    const removed: number[] = [];
    const exits: number[] = [];
    const timers: { fn: () => void; ms: number }[] = [];
    const cleared: unknown[] = [];
    const host = new ReaderHost({
      fork: () => {
        const p = new BareProcess(pids.shift());
        procs.push(p);
        return p;
      },
      createChannel: () => ({ port1: 1, port2: 2 }),
      sendPortToRenderer: () => undefined,
      onUnexpectedExit: (g) => exits.push(g),
      removeWorkDirs: async (pid) => void removed.push(pid),
      stopTimeoutMs: 100,
      setTimer: (fn, ms) => (timers.push({ fn, ms }), timers.length - 1),
      clearTimer: (t) => void cleared.push(t),
    });
    pids.push(501, undefined, 503);
    expect([host.start(), host.start(), host.start()]).toEqual([1, 2, 3]);
    // a: workDir だけを控え、他の知らせは無視する。
    procs[0]!.emit('message', { t: 'workDir', path: '/tmp/bundle-editor-app-501-x' });
    procs[2]!.emit('message', { t: 'other' });
    expect(host.info()).toEqual([
      { generation: 1, pid: 501, workDir: '/tmp/bundle-editor-app-501-x' },
      { generation: 2, pid: undefined, workDir: null },
      { generation: 3, pid: 503, workDir: null },
    ]);
    // b: 知らない世代の commit は何もしない。今が無いときの killCurrent は false。
    await host.commit(99);
    expect(host.current).toBeNull();
    expect(host.killCurrent()).toBe(false);
    expect(procs.map((p) => p.messages.filter((m) => m.t === 'shutdown').length)).toEqual([0, 0, 0]);
    // c: pid の無い世代 2 の異常終了は作業領域を消さない。
    procs[1]!.emit('exit', 1);
    await Promise.resolve();
    expect(removed).toEqual([]);
    expect(host.info().map((i) => i.generation)).toEqual([1, 3]);
    // d: 今の世代は 1。今でない世代 3 の discard は今を変えない。killCurrent は今の子を kill する。
    const committing = host.commit(1);
    expect(host.current).toBe(1);
    const discarding = host.discard(3);
    expect(host.current).toBe(1);
    // e: 同じ世代の stop は同じ Promise を返し、shutdown は 1 回。知らない世代の stop はすぐ済む。
    expect(host.stop(3)).toBe(host.stop(3));
    await host.stop(42);
    expect(procs[2]!.messages.filter((m) => m.t === 'shutdown')).toHaveLength(1);
    expect(timers.map((t) => t.ms)).toEqual([100]);
    procs[2]!.emit('exit', 0);
    await Promise.all([committing, discarding]);
    expect(cleared).toEqual([0]);
    expect(host.killCurrent()).toBe(true);
    expect(procs[0]!.kill).toHaveBeenCalledTimes(1);
    // f: pid の無い子が時間切れで kill されても、作業領域は消さない。g: shutdown を送れなくても待つ。
    pids.push(undefined);
    const g4 = host.start();
    procs[3]!.throwOnPost = true;
    const stopping = host.stop(g4);
    timers[1]!.fn();
    expect(procs[3]!.kill).toHaveBeenCalledTimes(1);
    procs[3]!.emit('exit', 0);
    await stopping;
    expect(removed).toEqual([]);
    expect(host.info().map((i) => i.generation)).toEqual([1]);
    // h: 今の世代の discard は今を空にする。
    const last = host.discard(1);
    expect(host.current).toBeNull();
    procs[0]!.emit('exit', 0);
    await last;
    expect(host.info()).toEqual([]);
    expect(exits).toEqual([]);
  });
});

// main/reader-host.ts と before-quit(詳細設計 §4.20。test-unit/app-main.yml の UT-530・UT-531)。
import { promises as fsp } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReaderHost } from '../../src/main/reader-host.ts';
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
  const host = new ReaderHost({
    fork: () => {
      const u = new FakeUtility('/x/dist/reader/reader.mjs');
      forks.push(u);
      return u as never;
    },
    createChannel: () => ({ port1: { side: 1 }, port2: { side: 2 } }),
    sendPortToRenderer: (generation, port) => toRenderer.push({ generation, port }),
    onUnexpectedExit: (g) => exited.push(g),
    removeWorkDirs: (pid) => removeWorkDirsOf(root ?? tmpdir(), pid),
  });
  const shutdowns = () => forks.map((f, i) => (f.messages.some((m) => (m.message as { t: string }).t === 'shutdown') ? i + 1 : 0)).filter(Boolean);
  return { host, forks, toRenderer, exited, shutdowns };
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
      void a.host.commit(1);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(a.forks[1]!.killed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(a.forks[1]!.killed).toHaveBeenCalledTimes(1);
      vi.useRealTimers();
      a.forks[1]!.emit('exit', 0);
      for (let i = 0; i < 5; i++) await tick();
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
      for (let i = 0; i < 5; i++) await tick();
      expect(await exists(c.forks[0]!.pid)).toBe(false);
      expect(c.exited).toEqual([1]);

      // d: 止める指示なしに今でない世代 2 が exit する。
      const d = setup(root);
      d.host.start();
      await d.host.commit(1);
      d.host.start();
      await mk(d.forks[1]!.pid);
      d.forks[1]!.emit('exit', 1);
      for (let i = 0; i < 5; i++) await tick();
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

// main/export-host.ts ExportHost(詳細設計 §3.15・§4.29・§5.26。test-unit/app-edit-process.yml の UT-573〜UT-575・UT-579・UT-W155)。
// child_process の spawn は偽物にする(子の pid は 700。標準入力の end・kill を記録し、標準出力・標準エラーへ塊を流し、close・error を外から起こす)。
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExportCleanupTarget } from '../../src/main/export-cleanup.ts';
import { EXPORT_ABORT_TIMEOUT_MS, ExportHost } from '../../src/main/export-host.ts';
import type { ChildLike, NodeLocation, SpawnOptionsLike } from '../../src/main/node-locator.ts';
import type { ExportEvent, ExportStartArgs } from '../../src/shared/bridge-api.ts';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

class FakeStream extends EventEmitter {
  setEncoding(): this {
    return this;
  }
}

class FakeChild extends EventEmitter implements ChildLike {
  pid: number | undefined = 700;
  ends = 0;
  readonly kills: (string | undefined)[] = [];
  readonly stdin = {
    write: () => true,
    end: () => {
      this.ends++;
    },
    on: () => this.stdin,
  };
  readonly stdout = new FakeStream();
  readonly stderr = new FakeStream();
  kill(signal?: NodeJS.Signals): boolean {
    this.kills.push(signal);
    return true;
  }
  /** 標準エラーへ 1 行 1 JSON を流す。 */
  line(value: unknown): void {
    this.stderr.emit('data', `${JSON.stringify(value)}\n`);
  }
}

const OK: NodeLocation = { status: { ok: true }, launch: { node: '/n/node', cliEntry: '/c/main.js' } };
const ARGS: ExportStartArgs = { input: '/d/in.bundle', project: '/d/in.mask.json', output: '/o/out.bundle', force: false };

function setup(location: NodeLocation = OK) {
  const children: FakeChild[] = [];
  const spawns: { command: string; args: readonly string[]; options: SpawnOptionsLike }[] = [];
  const log: (string | ExportEvent)[] = [];
  const events: ExportEvent[] = [];
  const cleanups: ExportCleanupTarget[] = [];
  const host = new ExportHost({
    locate: async () => location,
    spawn: (command, args, options) => {
      spawns.push({ command, args, options });
      const child = new FakeChild();
      children.push(child);
      return child;
    },
    send: (event) => {
      events.push(event);
      log.push(event);
    },
    cleanup: async (target) => {
      cleanups.push(target);
      log.push('cleanup');
    },
    tmpDir: tmpdir(),
  });
  const child = (): FakeChild => children.at(-1)!;
  const ends = (): ExportEvent[] => events.filter((e) => e.kind !== 'progress' && e.kind !== 'warning');
  return { host, children, spawns, log, events, cleanups, child, ends };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('UT-573 exportStart は Node と CLI の入口で export を --json --progress-json 付きで起こし、--force は確認したときだけ付け、書き出し中は busy、Node が使えなければ unavailable', () => {
  it('UT-573 a〜d', async () => {
    const saved = process.env['MALLOC_MMAP_THRESHOLD_'];
    delete process.env['MALLOC_MMAP_THRESHOLD_'];
    try {
      const a = setup();
      expect(await a.host.start(ARGS)).toBe('started');
      expect(a.spawns[0]!.command).toBe('/n/node');
      expect(a.spawns[0]!.args).toEqual(['/c/main.js', 'export', '/d/in.bundle', '--project', '/d/in.mask.json', '-o', '/o/out.bundle', '--json', '--progress-json']);
      const options = a.spawns[0]!.options;
      expect(options.shell).not.toBe(true);
      expect(options.windowsHide).toBe(true);
      expect(options.stdio).toEqual(['pipe', 'pipe', 'pipe']);
      expect(options.env).toEqual(process.env);
      expect(options.env).not.toHaveProperty('MALLOC_MMAP_THRESHOLD_');
      // c: 書き出し中にもう 1 度。
      expect(await a.host.start(ARGS)).toBe('busy');
      expect(a.spawns).toHaveLength(1);

      const b = setup();
      expect(await b.host.start({ ...ARGS, force: true })).toBe('started');
      expect(b.spawns[0]!.args).toEqual([...a.spawns[0]!.args, '--force']);

      const d = setup({ status: { ok: false, reason: 'tooOld' }, launch: null });
      expect(await d.host.start(ARGS)).toBe('unavailable');
      expect(d.spawns).toHaveLength(0);
    } finally {
      if (saved !== undefined) process.env['MALLOC_MMAP_THRESHOLD_'] = saved;
    }
  });
});

describe('UT-574 終わりは close で判定し、0 は done・2 は error の行の失敗(行が無ければ EXPORT_PROCESS_EXITED)・130 は aborted、ほかのコード・シグナル・起こせないは後片付けの後に EXPORT_PROCESS_EXITED', () => {
  const cases: [string, (c: FakeChild) => void][] = [
    ['a', (c) => c.emit('close', 0, null)],
    ['b', (c) => (c.line({ t: 'error', code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } }), c.emit('close', 2, null))],
    ['c', (c) => c.emit('close', 2, null)],
    ['d', (c) => c.emit('close', 130, null)],
    ['e', (c) => c.emit('close', 1, null)],
    ['f', (c) => c.emit('close', null, 'SIGKILL')],
    ['g', (c) => c.emit('error', new Error('ENOENT'))],
  ];
  const exited: ExportEvent = { kind: 'failed', code: 'EXPORT_PROCESS_EXITED', params: {} };
  const expected: Record<string, ExportEvent> = {
    a: { kind: 'done', output: '/o/out.bundle', report: '/o/out.report.json', elapsedMs: 1500 },
    b: { kind: 'failed', code: 'NVR_FORMAT', params: { entry: 'd0/pano/00000.nvr' } },
    c: exited,
    d: { kind: 'aborted' },
    e: exited,
    f: exited,
    g: exited,
  };

  it('UT-574 a〜g', async () => {
    const cleaned: string[] = [];
    for (const [label, finish] of cases) {
      const s = setup();
      expect(await s.host.start(ARGS)).toBe('started');
      const c = s.child();
      c.line({ t: 'renamed', kind: 'bundle', path: '/o/out.bundle' });
      c.line({ t: 'renamed', kind: 'report', path: '/o/out.report.json' });
      c.line({ t: 'result', maxRssBytes: 1, elapsedMs: 1500 });
      c.stdout.emit('data', JSON.stringify({ command: 'export', elapsedMs: 1500 }, null, 2));
      finish(c);
      await settle();
      expect(s.ends(), label).toEqual([expected[label]]);
      if (s.cleanups.length > 0) {
        cleaned.push(label);
        // 後片付けを終えてから failed を送る。
        expect(s.log.indexOf('cleanup')).toBeLessThan(s.log.findIndex((e) => typeof e === 'object' && e.kind === 'failed'));
      }
      expect(s.host.busy).toBe(false);
      expect(await s.host.start(ARGS)).toBe('started');
    }
    expect(cleaned).toEqual(['e', 'f', 'g']);
  });
});

describe('UT-575 中止は子の標準入力を閉じ、10 秒で終わらなければ kill して後片付けの後に aborted、中止の後の 0・2 はそのまま done・failed', () => {
  it('UT-575 a〜g', async () => {
    vi.useFakeTimers();
    const run = async (label: string, finish: (s: ReturnType<typeof setup>) => Promise<void>, aborts = 1) => {
      const s = setup();
      await s.host.start(ARGS);
      const c = s.child();
      for (let i = 0; i < aborts; i++) s.host.abort();
      expect(c.ends, label).toBe(1);
      expect(c.kills, label).toEqual([]);
      await finish(s);
      await settle();
      return s;
    };
    const a = await run('a', async (s) => {
      await vi.advanceTimersByTimeAsync(3000);
      s.child().emit('close', 130, null);
    });
    const b = await run('b', async (s) => {
      await vi.advanceTimersByTimeAsync(EXPORT_ABORT_TIMEOUT_MS - 1);
      expect(s.child().kills).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(s.child().kills).toHaveLength(1);
      expect(s.ends()).toEqual([]);
      s.child().emit('close', null, 'SIGKILL');
    });
    const c = await run('c', async (s) => {
      s.child().stdout.emit('data', JSON.stringify({ elapsedMs: 7 }));
      s.child().emit('close', 0, null);
    });
    const d = await run('d', async (s) => {
      s.child().line({ t: 'error', code: 'OUTPUT_EXISTS', params: { path: '/o/out.bundle' } });
      s.child().emit('close', 2, null);
    });
    const e = await run('e', async (s) => void s.child().emit('close', 3, null));
    const f = await run('f', async (s) => void s.child().emit('close', 130, null), 2);
    expect([a, b, c, d, e, f].map((s) => s.ends().map((x) => x.kind))).toEqual([['aborted'], ['aborted'], ['done'], ['failed'], ['aborted'], ['aborted']]);
    expect(d.ends()[0]).toMatchObject({ code: 'OUTPUT_EXISTS' });
    // b は後片付けを終えてから aborted。
    expect(b.log.indexOf('cleanup')).toBeLessThan(b.log.findIndex((x) => typeof x === 'object' && x.kind === 'aborted'));
    expect([a, b, c, d, e, f].map((s) => s.cleanups.length > 0)).toEqual([false, true, false, false, true, false]);
    // a・c・d・f の後は 10,000 ms のタイマーで何もしない。
    await vi.advanceTimersByTimeAsync(EXPORT_ABORT_TIMEOUT_MS * 2);
    for (const s of [a, c, d, f]) expect(s.child().kills).toEqual([]);
    // g: 書き出し中でないときの中止は何もしない。
    const g = setup();
    expect(() => g.host.abort()).not.toThrow();
  });
});

describe('UT-579 exit の後に届いた標準出力・標準エラーの残りも読んでから close で決め、塊に割れた行は 1 行に、JSON でない行は捨て、長い行も読む', () => {
  it('UT-579 a. exit の後の renamed と result', async () => {
    const s = setup();
    await s.host.start(ARGS);
    const c = s.child();
    c.emit('exit', 0, null);
    await settle();
    expect(s.events).toEqual([]);
    c.line({ t: 'renamed', kind: 'report', path: '/o/late.report.json' });
    c.line({ t: 'result', maxRssBytes: 1, elapsedMs: 2 });
    c.emit('close', 0, null);
    await settle();
    expect(s.ends()).toEqual([{ kind: 'done', output: '/o/out.bundle', report: '/o/late.report.json', elapsedMs: 2 }]);
  });

  it('UT-579 b. exit(2) の後の error の行', async () => {
    const s = setup();
    await s.host.start(ARGS);
    const c = s.child();
    c.emit('exit', 2, null);
    c.line({ t: 'error', code: 'OUTPUT_EXISTS', params: { path: '/o/out.bundle' } });
    c.emit('close', 2, null);
    await settle();
    expect(s.ends()).toEqual([{ kind: 'failed', code: 'OUTPUT_EXISTS', params: { path: '/o/out.bundle' } }]);
  });

  it('UT-579 c. 割れた行・JSON でない行・10 MB の行', async () => {
    const s = setup();
    await s.host.start(ARGS);
    const c = s.child();
    const renamed = `${JSON.stringify({ t: 'renamed', kind: 'bundle', path: '/o/split.bundle' })}\n`;
    c.stderr.emit('data', '(node:700) Warning: x\nnot json\n');
    c.stderr.emit('data', renamed.slice(0, 5));
    c.stderr.emit('data', renamed.slice(5, 20));
    c.stderr.emit('data', renamed.slice(20));
    const entry = 'e'.repeat(10 * 1024 * 1024);
    c.line({ t: 'progress', phase: 'write', done: 1, total: 1, entry });
    c.emit('close', 0, null);
    await settle();
    expect(s.ends()).toEqual([{ kind: 'done', output: '/o/split.bundle', report: '', elapsedMs: 0 }]);
    const progress = s.events.filter((e) => e.kind === 'progress');
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({ entry });
  });
});

describe('UT-W155 ExportHost の残りの枝: 中止中の 10 秒前の異常終了・進捗と警告の受け渡し・後片付けに渡す値・終わりの後の事象', () => {
  it('UT-W155 a. 中止の後 10 秒より前に 3 で close', async () => {
    vi.useFakeTimers();
    const s = setup();
    await s.host.start(ARGS);
    s.host.abort();
    s.child().emit('close', 3, null);
    await settle();
    expect(s.log.slice(-2)).toEqual(['cleanup', { kind: 'aborted' }]);
    await vi.advanceTimersByTimeAsync(EXPORT_ABORT_TIMEOUT_MS);
    expect(s.child().kills).toEqual([]);
  });

  it('UT-W155 b・c. 進捗は間引いて最後を done の前に、警告はそのまま', async () => {
    vi.useFakeTimers();
    const s = setup();
    await s.host.start(ARGS);
    for (let i = 1; i <= 10; i++) {
      s.child().line({ t: 'progress', phase: 'write', done: i, total: 10, entry: `e${i}` });
      await vi.advanceTimersByTimeAsync(30);
    }
    s.child().line({ t: 'warning', code: 'VOLUME_NOT_VISIBLE', params: { id: 'v1' } });
    s.child().line({ t: 'warning', code: 'MASK2D_NOT_VISIBLE', params: { id: 'm1' } });
    s.child().emit('close', 0, null);
    await settle();
    const progress = s.events.filter((e) => e.kind === 'progress');
    expect(progress.length).toBeLessThan(10);
    expect(progress.at(-1)).toMatchObject({ done: 10, entry: 'e10' });
    expect(s.events.findLastIndex((e) => e.kind === 'progress')).toBeLessThan(s.events.findIndex((e) => e.kind === 'done'));
    expect(s.events.filter((e) => e.kind === 'warning')).toEqual([
      { kind: 'warning', code: 'VOLUME_NOT_VISIBLE', params: { id: 'v1' } },
      { kind: 'warning', code: 'MASK2D_NOT_VISIBLE', params: { id: 'm1' } },
    ]);
  });

  it('UT-W155 d・e. 後片付けに渡す値は spawn の時点の pid、close の後の事象は 1 通だけ', async () => {
    const s = setup();
    await s.host.start(ARGS);
    const c = s.child();
    c.line({ t: 'renamed', kind: 'bundle', path: '/o/out.bundle' });
    s.host.kill();
    c.pid = undefined;
    c.emit('close', null, 'SIGKILL');
    await settle();
    expect(s.cleanups).toEqual([{ outputDir: '/o', tmpDir: tmpdir(), pid: 700, renamed: ['/o/out.bundle'] }]);
    c.emit('exit', 0, null);
    c.emit('close', 0, null);
    await settle();
    expect(s.ends()).toHaveLength(1);
  });
});

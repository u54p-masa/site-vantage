// worker プール(詳細設計 §4.9・§4.19・§3.2)。受け渡しは試験側で用意した worker(仕事の中身を持たない)と、
// 土台の試験用の仕事 exit で確かめる。本物の nvr の仕事でエラーの受け渡しも確かめる。roundtrip とマスクの export は本物の worker で通す。
import { createHash } from 'node:crypto';
import os from 'node:os';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Worker, WorkerOptions } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError, ERROR_CODES } from '../src/errors.ts';
import { defaultJobs, exportBundle, roundtrip, type ExportResult, type RoundtripResult } from '../src/pipeline/pipeline.ts';
import { InlinePool, resolveWorkerEntry, ThreadPool, WORKER_YOUNG_GENERATION_MB } from '../src/workers/pool.ts';
import type { ExitTask, NvrTask, PlyTask, Task, TaskResult } from '../src/workers/tasks.ts';
import { timeout } from './timeout.ts';
import {
  makeBundleM,
  makeMaskBundle,
  makeMaskProject,
  makeNvr,
  makeTempDir,
  maskProjectText,
  maskSetK,
  prismVolume,
  type MaskBundle,
  type TempDir,
} from './synth/index.ts';

/** Worker のコンストラクタに渡った options(UT-W48)。本物の Worker を継いで記録だけ足す。 */
const workerOptions = vi.hoisted(() => [] as (WorkerOptions | undefined)[]);
vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>();
  class RecordingWorker extends actual.Worker {
    constructor(filename: string | URL, options?: WorkerOptions) {
      workerOptions.push(options);
      super(filename, options);
    }
  }
  return { ...actual, Worker: RecordingWorker };
});

/**
 * 試験側で用意する worker。仕事 ply の entry で振る舞いを選ぶ。
 * echo: 受けたバイト列の長さと自分の threadId を返す / hash: NVR_HASH を運ぶ / throw: 捕まえない例外で落ちる / delay:<ms>: 遅らせて echo
 */
const FIXTURE_WORKER = `
import { parentPort, threadId } from 'node:worker_threads';
parentPort.on('message', ({ id, task }) => {
  const reply = () => parentPort.postMessage({ id, ok: true, result: { kind: 'ply', match: true, length: task.bytes.byteLength, threadId } });
  if (task.entry === 'echo') return reply();
  if (task.entry === 'hash') {
    return parentPort.postMessage({ id, ok: false, error: { code: 'NVR_HASH', params: { entry: 'ds/pano/00000.nvr', nested: { a: [1, 'b', null] } } } });
  }
  if (task.entry === 'throw') throw new Error('boom');
  if (task.entry.startsWith('delay:')) return setTimeout(reply, Number(task.entry.slice(6)));
});
`;

let dir: TempDir;
let fixtureUrl: string;
/** createWorker で作られた worker と、終了したか。 */
let created: { worker: Worker; exited: boolean }[];

beforeEach(async () => {
  dir = await makeTempDir('be-pool-');
  fixtureUrl = pathToFileURL(await dir.write('fixture-worker.mjs', FIXTURE_WORKER)).href;
  created = [];
  const original = ThreadPool.prototype.createWorker;
  vi.spyOn(ThreadPool.prototype, 'createWorker').mockImplementation(function (this: ThreadPool, entryUrl: string) {
    const worker = original.call(this, entryUrl);
    const record = { worker, exited: false };
    worker.once('exit', () => (record.exited = true));
    created.push(record);
    return worker;
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await dir.dispose();
});

const ply = (entry: string, bytes: Uint8Array = new Uint8Array(4)): PlyTask => ({ kind: 'ply', entry, bytes });

/** 拒否された例外を返す(解決したら落とす)。 */
async function rejectionOf(promise: Promise<unknown>): Promise<BundleEditorError> {
  const error = await promise.then(
    () => {
      throw new Error('拒否されなかった');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(BundleEditorError);
  return error as BundleEditorError;
}

const sha256 = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

describe('UT-W47 worker の入口は pool.ts 自身の拡張子に合わせて worker-entry.ts か worker-entry.js を選ぶ', () => {
  it('UT-W47 a. .ts は worker-entry.ts b. .js は worker-entry.js', () => {
    expect(resolveWorkerEntry('file:///x/src/workers/pool.ts')).toBe('file:///x/src/workers/worker-entry.ts');
    expect(resolveWorkerEntry('file:///x/dist/workers/pool.js')).toBe('file:///x/dist/workers/worker-entry.js');
  });
});

describe('UT-W48 worker は若い世代の上限を WORKER_YOUNG_GENERATION_MB(16)にして作る', () => {
  beforeEach(() => {
    workerOptions.length = 0;
  });

  it('UT-W48 1. WORKER_YOUNG_GENERATION_MB が 16', () => {
    expect(WORKER_YOUNG_GENERATION_MB).toBe(16);
  });

  it('UT-W48 2. a. createWorker を入口の URL で直接呼ぶと resourceLimits は { maxYoungGenerationSizeMb: 16 } だけ', async () => {
    const entryUrl = resolveWorkerEntry(pathToFileURL(join(process.cwd(), 'packages/core/src/workers/pool.ts')).href);
    const pool = new ThreadPool(1);
    const worker = pool.createWorker(entryUrl);
    try {
      expect(workerOptions).toHaveLength(1);
      expect(workerOptions[0]?.resourceLimits).toStrictEqual({ maxYoungGenerationSizeMb: 16 });
    } finally {
      await worker.terminate();
      await pool.close();
    }
  });

  it('UT-W48 2. b. ThreadPool(jobs 2)に仕事を 2 件渡すと記録は 2 件で、どれも resourceLimits は { maxYoungGenerationSizeMb: 16 } だけ', async () => {
    const pool = new ThreadPool(2, fixtureUrl);
    try {
      await Promise.all([pool.run(ply('delay:5')), pool.run(ply('delay:5'))]);
    } finally {
      await pool.close();
    }
    expect(workerOptions).toHaveLength(2);
    for (const options of workerOptions) expect(options?.resourceLimits).toStrictEqual({ maxYoungGenerationSizeMb: 16 });
  });
});

describe('UT-W46 worker は書き出しの最初の変換の時まで起動を遅らせる', () => {
  it('UT-W46 a. ThreadPool(jobs 2)を作っただけで閉じると生成 0 回', async () => {
    const pool = new ThreadPool(2, fixtureUrl);
    await pool.close();
    expect(created).toHaveLength(0);
  });

  it('UT-W46 最初の仕事で jobs 本を起動し、それ以上増やさない', async () => {
    const pool = new ThreadPool(2, fixtureUrl);
    try {
      await pool.run(ply('echo'));
      expect(created).toHaveLength(2);
      const results = await Promise.all(Array.from({ length: 6 }, () => pool.run(ply('delay:5'))));
      expect(created).toHaveLength(2);
      // 2 本とも使われる
      expect(new Set(results.map((r) => (r as unknown as { threadId: number }).threadId)).size).toBe(2);
    } finally {
      await pool.close();
    }
    expect(created.every((c) => c.exited)).toBe(true);
  });

  it('UT-W46 b. roundtrip(jobs 2)で open の間は 0 回、最初の transform の後は 2 回、それ以上増えない', async () => {
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    const duringOpen: number[] = [];
    let afterFirstTransform: number | null = null;
    await roundtrip({
      input,
      output: join(dir.path, 'out.bundle'),
      workDir: dir.path,
      jobs: 2,
      onProgress: (event) => {
        if (event.phase === 'open') duringOpen.push(created.length);
        if (event.phase === 'transform' && afterFirstTransform === null) afterFirstTransform = created.length;
      },
    });
    expect(duringOpen.length).toBeGreaterThan(0);
    expect(duringOpen.every((n) => n === 0)).toBe(true);
    expect(afterFirstTransform).toBe(2);
    expect(created).toHaveLength(2);
    expect(created.every((c) => c.exited)).toBe(true);
  });
});

describe('UT-186 補 jobs を省いたときの worker の数は availableParallelism − 1 と 4 の小さいほう、最小 1', () => {
  it('UT-186 補 a. 論理コア数 1・2・5・6・32 で 1・1・4・4・4', () => {
    const spy = vi.spyOn(os, 'availableParallelism');
    const got = [1, 2, 5, 6, 32].map((cores) => {
      spy.mockReturnValue(cores);
      return defaultJobs();
    });
    expect(got).toEqual([1, 1, 4, 4, 4]);
  });

  it('UT-186 補 b. roundtrip(jobs なし・論理コア数 32)で起動する worker は 4 本', async () => {
    vi.spyOn(os, 'availableParallelism').mockReturnValue(32);
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    await roundtrip({ input, output: join(dir.path, 'out.bundle'), workDir: dir.path });
    expect(created).toHaveLength(4);
    expect(created.every((c) => c.exited)).toBe(true);
  });
});

describe('UT-W45 worker の中の BundleEditorError は code と params で運んで作り直し、worker の異常終了は INTERNAL', () => {
  it('UT-W45 a. worker が運んだ code と params で BundleEditorError を作り直す', async () => {
    const pool = new ThreadPool(1, fixtureUrl);
    const error = await rejectionOf(pool.run(ply('hash')));
    expect(error.code).toBe('NVR_HASH');
    expect(error.params).toEqual({ entry: 'ds/pano/00000.nvr', nested: { a: [1, 'b', null] } });
    // 拒否の後も同じ worker で続けられる
    await expect(pool.run(ply('echo'))).resolves.toMatchObject({ kind: 'ply', match: true });
    await expect(pool.close()).resolves.toBeUndefined();
    expect(created).toHaveLength(1);
    expect(created.every((c) => c.exited)).toBe(true);
  });

  it('UT-W45 a. SHA-256 を壊した nvr の仕事は NVR_HASH で拒否され、params が worker の中で作ったものと等しい', async () => {
    const task: NvrTask = { kind: 'nvr', entry: 'ds-a/pano/00000.nvr', format: 'equirect', bytes: makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes };
    const inline = await rejectionOf(new InlinePool().run(task));
    const pool = new ThreadPool(1);
    const error = await rejectionOf(pool.run({ ...task, bytes: makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes }));
    expect(error.code).toBe('NVR_HASH');
    expect(error.params).toEqual(inline.params);
    await expect(pool.close()).resolves.toBeUndefined();
    expect(created.every((c) => c.exited)).toBe(true);
  });

  it('UT-W45 b. worker を process.exit(1) で終わらせる仕事は INTERNAL で拒否され、閉じると worker が残らない', async () => {
    const pool = new ThreadPool(1); // 本物の入口(worker-entry.ts)
    const exit: ExitTask = { kind: 'exit', code: 1 };
    const error = await rejectionOf(pool.run(exit));
    expect(error.code).toBe('INTERNAL');
    await expect(pool.close()).resolves.toBeUndefined();
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((c) => c.exited)).toBe(true);
  });

  it('UT-W45 捕まえない例外で落ちた worker の仕事は INTERNAL で拒否され、残りの仕事は代わりの worker で続く', async () => {
    const pool = new ThreadPool(1, fixtureUrl);
    try {
      const crashed = pool.run(ply('throw'));
      const next = pool.run(ply('echo'));
      const error = await rejectionOf(crashed);
      expect(error.code).toBe('INTERNAL');
      expect(error.params).toEqual({ message: 'boom' });
      await expect(next).resolves.toMatchObject({ kind: 'ply', match: true });
      expect(created).toHaveLength(2);
    } finally {
      await pool.close();
    }
    expect(created.every((c) => c.exited)).toBe(true);
  });
});

describe('ThreadPool と InlinePool の残りの枝', () => {
  it('jobs は 1 以上の整数でなければならない', () => {
    expect(() => new ThreadPool(0, fixtureUrl)).toThrow(RangeError);
    expect(() => new ThreadPool(1.5, fixtureUrl)).toThrow(RangeError);
  });

  it('渡したバイト列の所有権は worker へ移る', async () => {
    const pool = new ThreadPool(1, fixtureUrl);
    try {
      const bytes = new Uint8Array(16);
      const result = await pool.run(ply('echo', bytes), [bytes.buffer]);
      expect((result as unknown as { length: number }).length).toBe(16);
      expect(bytes.byteLength).toBe(0);
    } finally {
      await pool.close();
    }
  });

  it('送れない仕事は INTERNAL で拒否する', async () => {
    const pool = new ThreadPool(1, fixtureUrl);
    try {
      const bad = { kind: 'ply', entry: 'echo', bytes: new Uint8Array(1), fn: () => 1 } as unknown as Task;
      expect((await rejectionOf(pool.run(bad))).code).toBe('INTERNAL');
      await expect(pool.run(ply('echo'))).resolves.toMatchObject({ kind: 'ply' });
    } finally {
      await pool.close();
    }
  });

  it('閉じると待っている仕事と走っている仕事は INTERNAL で拒否し、閉じた後の仕事も拒否する。2 度閉じてよい', async () => {
    const pool = new ThreadPool(1, fixtureUrl);
    const running = pool.run(ply('delay:10000'));
    const queued = pool.run(ply('echo'));
    await pool.close();
    expect((await rejectionOf(running)).code).toBe('INTERNAL');
    expect((await rejectionOf(queued)).code).toBe('INTERNAL');
    expect((await rejectionOf(pool.run(ply('echo')))).code).toBe('INTERNAL');
    await expect(pool.close()).resolves.toBeUndefined();
    expect(created.every((c) => c.exited)).toBe(true);
  });

  it('InlinePool は差し替えた仕事の結果を返し、例外を BundleEditorError にそろえ、閉じた後は拒否する', async () => {
    const result: TaskResult = { kind: 'ply', match: true };
    const runner = vi.fn(async (task: Task): Promise<TaskResult> => {
      if (task.kind === 'ply' && task.entry === 'hash') throw new BundleEditorError('NVR_HASH', { entry: 'x' });
      if (task.kind === 'ply' && task.entry === 'boom') throw new Error('boom');
      return result;
    });
    const pool = new InlinePool(runner);
    expect(await pool.run(ply('echo'))).toBe(result);
    expect(await rejectionOf(pool.run(ply('hash')))).toMatchObject({ code: 'NVR_HASH', params: { entry: 'x' } });
    expect(await rejectionOf(pool.run(ply('boom')))).toMatchObject({ code: 'INTERNAL', params: { message: 'boom' } });
    await pool.close();
    await pool.close();
    expect((await rejectionOf(pool.run(ply('echo')))).code).toBe('INTERNAL');
    expect(runner).toHaveBeenCalledTimes(3);
  });

  it('InlinePool の既定は tasks.ts の runTask で、exit の仕事は INTERNAL で拒否する', async () => {
    const error = await rejectionOf(new InlinePool().run({ kind: 'exit', code: 1 }));
    expect(error.code).toBe('INTERNAL');
  });
});

describe('UT-155 ThreadPool で回した roundtrip は InlinePool と同じ結果と同じ出力になる', () => {
  const pick = (r: RoundtripResult) => ({ result: r.result, kinds: r.kinds, mismatches: r.mismatches, verify: r.verify });

  it('UT-155 合成 bundle M と語の上位ビットに値がある点の変種で、inline と jobs 2 の結果と出力が等しい', async () => {
    const variants = {
      m: makeBundleM(),
      highBit: makeBundleM({ cloud: { highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } } }),
    };
    for (const [name, bundle] of Object.entries(variants)) {
      const input = await dir.write(`${name}.bundle`, bundle.bytes);
      const a = await roundtrip({ input, output: join(dir.path, `${name}-a.bundle`), workDir: dir.path, pool: 'inline' });
      const b = await roundtrip({ input, output: join(dir.path, `${name}-b.bundle`), workDir: dir.path, jobs: 2 });
      expect(pick(b)).toEqual(pick(a));
      expect(await sha256(join(dir.path, `${name}-b.bundle`))).toBe(await sha256(join(dir.path, `${name}-a.bundle`)));
    }
  });
});

/**
 * 合成 bundle K とマスク一式に、d0・d1 の点を含む fill の柱 V4(fillColor average)と、d0・d1 の点と d0 の PLY の頂点を含む
 * blur の柱 V5・mosaic の柱 V6 を足したプロジェクトを置く(PLY の頂点は (9.8, 0.1, 0.3) が V1 で切られ、(12.25, 1.5, 3) を V5 が塗る)(出力は名前で分ける)。blur・mosaic を外すと UT-W91 の a(fill の柱だけを足したマスク一式)。
 */
async function placeMaskExport(made: MaskBundle, masks2dOnly = false, voxels = true): Promise<{ input: string; project: string }> {
  const { V1, V2, M1 } = maskSetK();
  const V4 = prismVolume('V4', [-1, 3], [-1, 9], [-0.5, 0.5], { pointCloud: 'fill', panorama: 'none' });
  const V5 = prismVolume('V5', [-1, 12.5], [-1, 9], [-0.5, 3.5], { pointCloud: 'blur', panorama: 'none' });
  const V6 = prismVolume('V6', [-1, 12.5], [-1, 9], [3.6, 4.5], { pointCloud: 'mosaic', panorama: 'none' });
  const value = makeMaskProject({
    source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' },
    export: { panorama: { fillColor: 'average' }, pointCloud: { strengthCm: 25 } },
    ...(masks2dOnly ? { masks2d: [M1] } : { volumes: voxels ? [V1, V2, V4, V5, V6] : [V1, V2, V4], masks2d: [M1] }),
  });
  return { input: await dir.write('in.bundle', made.bytes), project: await dir.write('p.mask.json', maskProjectText(value)) };
}

describe('UT-310 マスクの書き出しは ThreadPool の jobs 1・2 と InlinePool で同じ bundle とレポートになる', () => {
  const pick = (r: ExportResult) => ({ ...r.report, startedAt: '', elapsedMs: 0, output: { ...r.report.output, fileName: '' } });

  it('UT-310 1. a(inline)・b(jobs 1)・c(jobs 2)の出力の SHA-256 が一致し、レポートが時刻を除いて等しい', async () => {
    const { input, project } = await placeMaskExport(await makeMaskBundle());
    const out = (name: string): string => join(dir.path, `${name}.bundle`);
    const a = await exportBundle({ input, project, output: out('a'), workDir: dir.path, pool: 'inline' });
    const b = await exportBundle({ input, project, output: out('b'), workDir: dir.path, jobs: 1 });
    const c = await exportBundle({ input, project, output: out('c'), workDir: dir.path, jobs: 2 });
    expect(a.report.panoramas.length).toBeGreaterThan(0);
    expect(a.report.pointClouds.length).toBeGreaterThan(0);
    // blur・mosaic の柱が八分木の点と PLY の頂点を塗っている(集計と塗りの経路を通っている)。
    expect(a.report.volumes.filter((v) => v.id === 'V5' || v.id === 'V6').map((v) => v.paintedPoints > 0)).toEqual([true, true]);
    expect(a.report.volumes.find((v) => v.id === 'V5')?.paintedPlyVertices).toBe(1);
    expect(pick(b)).toEqual(pick(a));
    expect(pick(c)).toEqual(pick(a));
    const hash = await sha256(out('a'));
    expect([await sha256(out('b')), await sha256(out('c'))]).toEqual([hash, hash]);
  });

  it('UT-310 2. d(c で M1 の当たるタイルを壊した変種)は TILE_FORMAT で、params が inline の同じ変種と等しい', async () => {
    const made = await makeMaskBundle({
      datasets: (d) => [
        d[0]!,
        { ...d[1]!, panoramas: [d[1]!.panoramas[0]!, { ...d[1]!.panoramas[1]!, nvr: { entry: (k) => (k === 2 ? Buffer.alloc(64) : undefined) } }] },
      ],
    });
    const { input, project } = await placeMaskExport(made);
    const inline = await rejectionOf(exportBundle({ input, project, output: join(dir.path, 'i.bundle'), workDir: dir.path, pool: 'inline' }));
    const thread = await rejectionOf(exportBundle({ input, project, output: join(dir.path, 't.bundle'), workDir: dir.path, jobs: 2 }));
    expect(thread.code).toBe(ERROR_CODES.TILE_FORMAT);
    expect([thread.code, thread.params]).toEqual([inline.code, inline.params]);
  });
});

describe('UT-W91 プールは集計の前に 1 度だけ作り、続く書き出しのループが同じ worker を使う', () => {
  it('UT-W91 1. a(集計あり)・b(2D マスクだけ)とも jobs 2 で生成は 2 回、a は aggregate の 1 回目の時点で 2 回', async () => {
    const made = await makeMaskBundle();
    const a = await placeMaskExport(made, false, false);
    let atAggregate: number | null = null;
    await exportBundle({
      ...a,
      output: join(dir.path, 'a.bundle'),
      workDir: dir.path,
      jobs: 2,
      onProgress: (e) => {
        if (e.phase === 'aggregate' && atAggregate === null) atAggregate = created.length;
      },
    });
    expect([atAggregate, created.length]).toEqual([2, 2]);
    created = [];
    const b = await placeMaskExport(made, true);
    await exportBundle({ ...b, output: join(dir.path, 'b.bundle'), workDir: dir.path, jobs: 2 });
    expect(created.length).toBe(2);
  });
});

describe('UT-W324 ボクセルの色の表は SharedArrayBuffer の上に 1 つだけ作り、塗りの仕事へ写さずに同じものを渡す', () => {
  it('UT-W324 1・2. octreeNodeMask・plyMask の塗り方の表の buffer が SharedArrayBuffer で全部の仕事で同じ、出力が inline と一致する', async () => {
    const made = await makeMaskBundle();
    const value = makeMaskProject({
      source: { fileName: 'in.bundle', size: made.bytes.length, serial: '777' },
      // d0 の全ノードを囲み、d0 の PLY の頂点(サイト (9.8, 0.1, 0.3)・(12.25, 1.5, 3))を含む blur の柱。
      volumes: [prismVolume('B', [-2, 16], [-6, 12], [-6, 12], { pointCloud: 'blur', panorama: 'none' })],
      export: { pointCloud: { strengthCm: 30 } },
    });
    const input = await dir.write('in.bundle', made.bytes);
    const project = await dir.write('p.mask.json', maskProjectText(value));
    const pool = new ThreadPool(2);
    const buffers: ArrayBufferLike[] = [];
    let masked = 0;
    const run = pool.run.bind(pool);
    vi.spyOn(pool, 'run').mockImplementation((task, transfer) => {
      if (task.kind === 'octreeNodeMask' || task.kind === 'plyMask') {
        masked++;
        for (const paint of task.paints) if (paint?.kind === 'voxel') buffers.push(paint.table.keys.buffer, paint.table.colors.buffer);
      }
      return run(task, transfer);
    });
    try {
      await exportBundle({ input, project, output: join(dir.path, 't.bundle'), workDir: dir.path, pool });
    } finally {
      await pool.close();
    }
    expect(masked).toBeGreaterThan(2);
    expect(buffers).toHaveLength(masked * 2);
    expect(buffers.every((b) => b instanceof SharedArrayBuffer)).toBe(true);
    expect(new Set(buffers.filter((_, i) => i % 2 === 0)).size).toBe(1);
    expect(new Set(buffers.filter((_, i) => i % 2 === 1)).size).toBe(1);
    await exportBundle({ input, project, output: join(dir.path, 'i.bundle'), workDir: dir.path, pool: 'inline' });
    expect(await sha256(join(dir.path, 't.bundle'))).toBe(await sha256(join(dir.path, 'i.bundle')));
  }, timeout(30_000));
});

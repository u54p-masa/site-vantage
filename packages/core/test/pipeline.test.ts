// 書き出しの流れ(詳細設計 §2.7・§3.1・§3.2・§3.6・§4.8・§4.9・§5.1〜§5.5)。入力は合成 bundle を試験ごとの一時フォルダに置く。
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import yauzl from 'yauzl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BundleEditorError } from '../src/errors.ts';
import { exportBundle, peakRssBytes, roundtrip, WORK_DIR_PREFIX, type ExportOptions, type RoundtripOptions } from '../src/pipeline/pipeline.ts';
import type { ProgressEvent } from '../src/pipeline/progress.ts';
import { initProject, MaskProject } from '../src/project/mask-project.ts';
import { InlinePool, ThreadPool } from '../src/workers/pool.ts';
import { runTask, type Task, type TaskResult } from '../src/workers/tasks.ts';
import {
  bundleMOptions,
  makeBundle,
  makeBundleM,
  makeBundleV,
  makeNvr,
  makeTempDir,
  type MakeBundleOptions,
  type SynthBundle,
  type TempDir,
} from './synth/index.ts';

let dir: TempDir;
/** 入力のフォルダ・出力先のフォルダ・workDir。 */
let inDir: string;
let outDir: string;
let workDir: string;

beforeEach(async () => {
  dir = await makeTempDir('be-pipeline-');
  inDir = join(dir.path, 'in');
  outDir = join(dir.path, 'out');
  workDir = join(dir.path, 'work');
  await Promise.all([mkdir(inDir), mkdir(outDir), mkdir(workDir)]);
});

afterEach(async () => {
  vi.restoreAllMocks();
  await dir.dispose();
});

async function writeInput(bundle: SynthBundle, name = 'in.bundle'): Promise<string> {
  const path = join(inDir, name);
  await writeFile(path, bundle.bytes);
  return path;
}

const sha256 = async (path: string): Promise<string> => createHash('sha256').update(await readFile(path)).digest('hex');

interface RawEntry {
  readonly nameBytes: Buffer;
  readonly crc32: number;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly method: number;
  readonly raw: Buffer;
}

/** yauzl で全エントリの名前のバイト列・CRC・サイズ・圧縮済みのバイト列を読む。 */
async function readRaw(path: string): Promise<RawEntry[]> {
  const zip = await yauzl.openPromise(path, { lazyEntries: true, decodeStrings: false });
  const out: RawEntry[] = [];
  try {
    for await (const entry of zip.eachEntry()) {
      const stream = await zip.openReadStreamPromise(entry, entry.compressionMethod === 0 ? {} : { decompress: false });
      const chunks: Buffer[] = [];
      for await (const c of stream) chunks.push(c as Buffer);
      out.push({
        nameBytes: Buffer.from(entry.fileName as unknown as Buffer),
        crc32: entry.crc32,
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
        method: entry.compressionMethod,
        raw: Buffer.concat(chunks),
      });
    }
  } finally {
    zip.close();
  }
  return out;
}

const nameOf = (e: RawEntry): string => e.nameBytes.toString('utf8');

/** 後片付けの判定 C: 出力先のフォルダに出力の名前も .partial も無く、workDir の下に bundle-editor- で始まるものが無い。 */
async function expectCleanedUp(outputName?: string): Promise<void> {
  const outFiles = await readdir(outDir);
  if (outputName !== undefined) expect(outFiles).not.toContain(outputName);
  expect(outFiles.filter((f) => f.endsWith('.partial'))).toEqual([]);
  expect((await readdir(workDir)).filter((f) => f.startsWith(WORK_DIR_PREFIX))).toEqual([]);
}

/** 拒否された BundleEditorError を返す。 */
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

const nodeCount = (bundle: SynthBundle): number => bundle.datasets.reduce((n, d) => n + (d.potree?.nodes.length ?? 0), 0);

const baseRoundtrip = (input: string, extra: Partial<RoundtripOptions> = {}): RoundtripOptions => ({
  input,
  output: join(outDir, 'out.bundle'),
  workDir,
  pool: 'inline',
  ...extra,
});

describe('UT-135 roundtrip は合成 bundle M を元とすべて一致させ、種類ごとの件数と検証の結果を返す', () => {
  it('UT-135 件数・検証・出力のエントリが入力とバイト一致・後片付け', async () => {
    const bundle = makeBundleM();
    const input = await writeInput(bundle);
    const before = await sha256(input);
    const result = await roundtrip(baseRoundtrip(input));

    // 1. 種類ごとの件数
    const entries = bundle.entries.length;
    const nodes = nodeCount(bundle);
    expect(result.result).toBe('match');
    expect(result.kinds.nvr).toEqual({ total: 4, match: 4, mismatch: 0 });
    expect(result.kinds.octree).toEqual({ total: nodes, match: nodes, mismatch: 0 });
    expect(result.kinds.ply).toEqual({ total: 2, match: 2, mismatch: 0 });
    // 残り = エントリ数 − nvr 4 − 点群 3 × 2 − PLY 2
    expect(result.kinds.copied).toEqual({ total: entries - 4 - 6 - 2, match: entries - 12, mismatch: 0 });
    expect(result.mismatches).toEqual([]);
    expect(result.command).toBe('roundtrip');
    expect(result.recompress).toBe(false);
    expect(result.input).toEqual({ path: input, size: bundle.bytes.length, entries });
    expect(result.output.path).toBe(join(outDir, 'out.bundle'));
    expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    expect(result.maxRssBytes).toBeGreaterThan(0);

    // 2. 検証
    expect(result.verify).toEqual({ entries, match: entries, mismatch: 0, mismatches: [] });

    // 3. 出力の全エントリが入力と同じ(圧縮済みのバイト列までバイト一致)
    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    expect(b).toHaveLength(a.length);
    for (const [i, e] of a.entries()) {
      const o = b[i] as RawEntry;
      expect(o.nameBytes.equals(e.nameBytes)).toBe(true);
      expect([o.crc32, o.compressedSize, o.uncompressedSize, o.method]).toEqual([e.crc32, e.compressedSize, e.uncompressedSize, e.method]);
      expect(o.raw.equals(e.raw)).toBe(true);
    }
    expect(result.output.size).toBe((await readFile(join(outDir, 'out.bundle'))).length);

    // 4. 後片付けと入力の不変
    expect((await readdir(workDir)).filter((f) => f.startsWith(WORK_DIR_PREFIX))).toEqual([]);
    expect(await sha256(input)).toBe(before);
  });
});

describe('UT-136 roundtrip は合成 bundle V(cubemap・intensity・PLY なし)も元とすべて一致させる', () => {
  it('UT-136 result が match で、全エントリの圧縮済みのバイト列が入力と一致する', async () => {
    const bundle = makeBundleV();
    const input = await writeInput(bundle);
    const result = await roundtrip(baseRoundtrip(input));
    expect(result.result).toBe('match');
    expect(result.kinds.nvr).toEqual({ total: 2, match: 2, mismatch: 0 });
    expect(result.kinds.ply).toEqual({ total: 0, match: 0, mismatch: 0 });
    expect(result.kinds.octree.total).toBe(nodeCount(bundle));
    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    expect(b.map((e) => e.raw.toString('hex'))).toEqual(a.map((e) => e.raw.toString('hex')));
  });
});

describe('UT-137 output を省いた roundtrip は作業領域の中で書いて検証し、何も残さない', () => {
  it('UT-137 output.path は null・match・検証は全件一致、最中の作業領域に .partial があり、終了後は workDir が空', async () => {
    const input = await writeInput(makeBundleM());
    const snapshots: Promise<string[]>[] = [];
    const listPartials = async (): Promise<string[]> => {
      const found: string[] = [];
      for (const d of (await readdir(workDir)).filter((f) => f.startsWith(WORK_DIR_PREFIX))) {
        for (const f of await readdir(join(workDir, d))) if (f.endsWith('.partial')) found.push(f);
      }
      return found;
    };
    let first = true;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      // 最初の write の後に配られる仕事の中で一覧する(書き出しの最中)。
      if (!first) snapshots.push(listPartials());
      return runTask(task);
    });
    const result = await roundtrip({
      input,
      workDir,
      pool,
      onProgress: (event) => {
        if (event.phase === 'write') first = false;
      },
    });
    expect(result.output.path).toBeNull();
    expect(result.result).toBe('match');
    expect(result.verify.mismatch).toBe(0);
    expect(result.verify.match).toBe(result.verify.entries);
    expect(snapshots.length).toBeGreaterThan(0);
    const lists = await Promise.all(snapshots);
    expect(lists.some((l) => l.length === 1)).toBe(true);
    expect(await readdir(workDir)).toEqual([]);
    expect(await readdir(inDir)).toEqual(['in.bundle']);
  });
});

describe('UT-138 語の上位ビットに値がある点はノードの不一致として報告し、出力は最後まで書く', () => {
  it('UT-138 r1 の点 2 の上位語のビット 48 は { node: r1, byteOffset: 38 } で、octree.bin は deflate で書く', async () => {
    const bundle = makeBundleM({ cloud: { highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } } });
    const input = await writeInput(bundle);
    const result = await roundtrip(baseRoundtrip(input));
    expect(result.result).toBe('mismatch');
    for (const folder of ['ds-a', 'ds-b']) {
      expect(result.mismatches).toContainEqual({ kind: 'octree', entry: `${folder}/cloud/octree.bin`, location: { node: 'r1', byteOffset: 38 } });
    }
    expect(result.kinds.octree.mismatch).toBeGreaterThanOrEqual(1);
    expect([result.kinds.nvr.mismatch, result.kinds.ply.mismatch, result.kinds.copied.mismatch]).toEqual([0, 0, 0]);
    const out = await readRaw(join(outDir, 'out.bundle'));
    const octree = out.find((e) => nameOf(e) === 'ds-a/cloud/octree.bin') as RawEntry;
    expect(octree.method).toBe(8);
    expect(result.verify.mismatches.map((m) => m.entry)).toContain('ds-a/cloud/octree.bin');
  });
});

describe('UT-138 作り直した nvr・PLY・点数が元と違えば deflate で書き、不一致を記録する(仕事の結果を差し替える)', () => {
  it('UT-138 nvr・PLY の作り直しのバイト列と、点数の変わった metadata.json を deflate で書く', async () => {
    const input = await writeInput(makeBundleM());
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      const real = await runTask(task);
      if (task.kind === 'nvr' && task.entry === 'ds-a/pano/00000.nvr') {
        return { kind: 'nvr', match: false, entryCount: 160, rebuilt: new Uint8Array(Buffer.from('rebuilt-nvr')), location: { part: 'magic' } };
      }
      if (task.kind === 'ply' && task.entry === 'ds-b/pointcloud-pcs.ply') {
        return { kind: 'ply', match: false, rebuilt: Buffer.from('rebuilt-ply'), location: { part: 'header', byteOffset: 0 } };
      }
      // ds-a の r03 の点を 0 にする(位置の無い不一致)。metadata.json の points が減る。
      if (task.kind === 'octreeNode' && task.node === 'r03' && task.entry.startsWith('ds-a/')) {
        return { kind: 'octreeNode', node: task.node, match: false, location: null, compressed: new Uint8Array(0), pointCount: 0 };
      }
      return real;
    });
    const result = await roundtrip(baseRoundtrip(input, { pool }));
    expect(result.result).toBe('mismatch');
    expect(result.kinds.nvr).toEqual({ total: 4, match: 3, mismatch: 1 });
    expect(result.kinds.ply).toEqual({ total: 2, match: 1, mismatch: 1 });
    expect(result.mismatches).toContainEqual({ kind: 'nvr', entry: 'ds-a/pano/00000.nvr', location: { part: 'magic' } });
    expect(result.mismatches).toContainEqual({ kind: 'ply', entry: 'ds-b/pointcloud-pcs.ply', location: { part: 'header', byteOffset: 0 } });
    expect(result.mismatches.some((m) => m.entry === 'ds-a/cloud/metadata.json' && 'file' in m.location && m.location.file === 'metadata.json')).toBe(true);
    expect(result.mismatches.some((m) => 'node' in m.location)).toBe(false);

    const out = await readRaw(join(outDir, 'out.bundle'));
    const entry = (name: string): RawEntry => out.find((e) => nameOf(e) === name) as RawEntry;
    for (const name of ['ds-a/pano/00000.nvr', 'ds-b/pointcloud-pcs.ply', 'ds-a/cloud/metadata.json']) expect(entry(name).method).toBe(8);
    expect(inflateRawSync(entry('ds-a/pano/00000.nvr').raw).toString()).toBe('rebuilt-nvr');
    expect(inflateRawSync(entry('ds-b/pointcloud-pcs.ply').raw).toString()).toBe('rebuilt-ply');
    const original = makeBundleM().datasets[0]?.potree;
    const points = JSON.parse(inflateRawSync(entry('ds-a/cloud/metadata.json').raw).toString()) as { points: number };
    expect(points.points).toBe((original?.points as number) - (original?.node('r03').pointCount as number));
    // 書き直したエントリは段 5 の検証でも不一致になる
    expect(result.verify.mismatches.map((m) => m.entry)).toEqual(
      expect.arrayContaining(['ds-a/pano/00000.nvr', 'ds-b/pointcloud-pcs.ply', 'ds-a/cloud/metadata.json']),
    );
  });
});

describe('UT-139 ノードの間に隙間がある octree.bin は octree.bin・hierarchy.bin のファイルの不一致として報告する', () => {
  it('UT-139 隙間の始まり g の octree.bin と hierarchy.bin の不一致があり、ノードの不一致は無い', async () => {
    const bundle = makeBundleM({ cloud: { gapsBefore: { r1: 7 } } });
    const potree = bundle.datasets[0]?.potree;
    const g = (potree?.node('r1').offset as number) - 7;
    const input = await writeInput(bundle);
    const result = await roundtrip(baseRoundtrip(input));
    expect(result.result).toBe('mismatch');
    expect(result.mismatches).toContainEqual({ kind: 'octree', entry: 'ds-a/cloud/octree.bin', location: { file: 'octree.bin', byteOffset: g } });
    expect(
      result.mismatches.some((m) => m.entry === 'ds-a/cloud/hierarchy.bin' && 'file' in m.location && m.location.file === 'hierarchy.bin'),
    ).toBe(true);
    expect(result.mismatches.some((m) => 'node' in m.location)).toBe(false);
    // ファイルとしての不一致も八分木に数える
    expect(result.kinds.octree.mismatch).toBe(4);
    expect(result.kinds.octree.total).toBe(nodeCount(bundle) + 4);
  });
});

describe('UT-140 recompress は点群の octree.bin・hierarchy.bin を常に deflate で書き、検証はノードの解凍後の中身で比べる', () => {
  it('UT-140 a. recompress: true は match・octree.bin と hierarchy.bin は方式 8・他は一致・verify の mismatch 0', async () => {
    const input = await writeInput(makeBundleM());
    const result = await roundtrip(baseRoundtrip(input, { recompress: true }));
    expect(result.result).toBe('match');
    expect(result.recompress).toBe(true);
    expect(result.verify.mismatch).toBe(0);
    expect(result.verify.match).toBe(result.verify.entries);
    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    for (const [i, e] of a.entries()) {
      const o = b[i] as RawEntry;
      if (/cloud\/(octree|hierarchy)\.bin$/.test(nameOf(e))) {
        expect(o.method).toBe(8);
      } else {
        expect(o.raw.equals(e.raw)).toBe(true);
      }
    }
  });

  it('UT-140 b. recompress: false は octree.bin・hierarchy.bin も入力の圧縮済みのバイト列と一致する', async () => {
    const input = await writeInput(makeBundleM());
    const result = await roundtrip(baseRoundtrip(input, { recompress: false }));
    expect(result.result).toBe('match');
    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    const clouds = a.filter((e) => /cloud\/(octree|hierarchy)\.bin$/.test(nameOf(e)));
    expect(clouds).toHaveLength(4);
    for (const e of clouds) expect(b.find((o) => o.nameBytes.equals(e.nameBytes))?.raw.equals(e.raw)).toBe(true);
  });

  it('UT-140 recompress で出力の点群の中身が違えば verify の content の不一致になる', async () => {
    const bundle = makeBundleM({ cloud: { highBit: { node: 'r1', point: 2, word: 'high', bit: 48 } } });
    const input = await writeInput(bundle);
    const result = await roundtrip(baseRoundtrip(input, { recompress: true }));
    expect(result.result).toBe('mismatch');
    expect(result.verify.mismatches).toContainEqual({ index: expect.any(Number), entry: 'ds-a/cloud/octree.bin', reason: 'content' });
    expect(result.verify.match + result.verify.mismatch).toBe(result.verify.entries);
  });
});

/** 合成 bundle M の 1 つのエントリだけ書き方を変えた変種。 */
function bundleMWithEntry(name: string, change: Record<string, unknown>): SynthBundle {
  const options: MakeBundleOptions = {
    ...bundleMOptions(),
    entryOptions: (entry) => (entry.name === name ? { ...entry, ...change } : entry),
  };
  return makeBundle(options);
}

describe('UT-141 書き出しの途中の異常は該当のコードで止まり、出力も一時ファイルも作業領域も残さない', () => {
  const pano = (nvr: Buffer) => ({ panoramas: [{ name: '00000', nvr }, { name: '00001' }] });
  const variants: [string, () => SynthBundle, string, Record<string, unknown>][] = [
    ['a. nvr の SHA-256 の破損', () => makeBundleM(pano(makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes)), 'NVR_HASH', { entry: 'ds-a/pano/00000.nvr' }],
    ['b. ノードの範囲外', () => makeBundleM({ cloud: { outOfRange: 'r1' } }), 'POTREE_NODE', { entry: 'ds-a/cloud/octree.bin', node: 'r1' }],
    ['c. PLY が ascii', () => makeBundleM({ ply: { format: 'ascii 1.0' } }), 'PLY_FORMAT', { entry: 'ds-a/pointcloud-pcs.ply' }],
    ['d. パノラマの nvr のエントリの CRC の不一致', () => bundleMWithEntry('ds-a/pano/00001.nvr', { crc32Delta: 1 }), 'ZIP_CORRUPT', { entry: 'ds-a/pano/00001.nvr' }],
    ['e. bundle_<serial>.json が無い', () => makeBundle({ ...bundleMOptions(), bundleJson: 'absent' }), 'STRUCTURE_MISSING', { missing: 'bundle_<serial>.json' }],
    ['f. エントリ 159 件の nvr', () => makeBundleM(pano(makeNvr({ format: 'equirect', entryCount: 159 }).bytes)), 'NVR_TYPE', { entry: 'ds-a/pano/00000.nvr' }],
  ];
  for (const [label, make, code, params] of variants) {
    it(`UT-141 ${label} は ${code} で、後片付けの判定 C を満たし入力が変わらない`, async () => {
      const input = await writeInput(make());
      const before = await sha256(input);
      const error = await rejectionOf(roundtrip(baseRoundtrip(input)));
      expect(error.code).toBe(code);
      expect(error.params).toMatchObject(params);
      await expectCleanedUp('out.bundle');
      expect(await sha256(input)).toBe(before);
    });
  }
});

describe('UT-142 入力の bundle が無い・ファイルでないときは INPUT_NOT_FOUND で、何も作らない', () => {
  it('UT-142 a. 無いパス b. フォルダ を roundtrip・exportBundle・initProject に渡す', async () => {
    const bundlePath = await writeInput(makeBundleM());
    const project = join(inDir, 'p.mask.json');
    await initProject(bundlePath, project);
    const listing = async (): Promise<string[]> => (await readdir(dir.path, { recursive: true })).sort();
    const before = await listing();
    for (const input of [join(inDir, 'missing.bundle'), join(inDir, 'folder')]) {
      if (input.endsWith('folder')) await mkdir(input);
      const snapshot = await listing();
      // 呼び出しは 1 つずつ始めてすぐ待つ。3 つを先にまとめて始めると、前の呼び出しを待つ間に後ろの呼び出しが
      // 拒否し、受け手の無い拒否(unhandled rejection)として報告される(20261029-02 の不具合と対処)。
      const calls: (() => Promise<unknown>)[] = [
        () => roundtrip(baseRoundtrip(input)),
        () => exportBundle({ input, project, output: join(outDir, 'x.bundle'), workDir }),
        () => initProject(input, join(outDir, 'x.mask.json')),
      ];
      for (const call of calls) {
        const error = await rejectionOf(call());
        expect(error.code).toBe('INPUT_NOT_FOUND');
        expect(error.params).toEqual({ path: input });
      }
      expect(await listing()).toEqual(snapshot);
    }
    expect(before.length).toBeGreaterThan(0);
  });
});

describe('UT-143 signal の中断で ABORTED を投げ、後片付けを終えてから戻る', () => {
  it('UT-143 a. 開始前に abort', async () => {
    const input = await writeInput(makeBundleM());
    const controller = new AbortController();
    controller.abort();
    const error = await rejectionOf(roundtrip(baseRoundtrip(input, { signal: controller.signal })));
    expect(error.code).toBe('ABORTED');
    await expectCleanedUp('out.bundle');
  });

  it('UT-143 b. phase write の 3 回目で abort', async () => {
    const input = await writeInput(makeBundleM());
    const controller = new AbortController();
    let writes = 0;
    const onProgress = (e: ProgressEvent): void => {
      if (e.phase === 'write' && ++writes === 3) controller.abort();
    };
    const error = await rejectionOf(roundtrip(baseRoundtrip(input, { signal: controller.signal, onProgress })));
    expect(error.code).toBe('ABORTED');
    expect(writes).toBe(3);
    await expectCleanedUp('out.bundle');
  });

  it('UT-143 c. 点群のまとまりの octreeNode の結果待ちの間に abort', async () => {
    const input = await writeInput(makeBundleM());
    const controller = new AbortController();
    let octreeTasks = 0;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      if (task.kind === 'octreeNode') {
        octreeTasks++;
        // 結果を遅らせ、その間に中断する。
        setTimeout(() => controller.abort(), 5);
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      return runTask(task);
    });
    const error = await rejectionOf(roundtrip(baseRoundtrip(input, { signal: controller.signal, pool })));
    expect(error.code).toBe('ABORTED');
    expect(octreeTasks).toBeGreaterThan(0);
    await expectCleanedUp('out.bundle');
  });

  it('UT-143 e. phase verify の 1 回目で abort すると、出力先の名前のファイルを残さない', async () => {
    const input = await writeInput(makeBundleM());
    const controller = new AbortController();
    let verifies = 0;
    const onProgress = (e: ProgressEvent): void => {
      if (e.phase === 'verify' && e.done === 1 && ++verifies === 1) controller.abort();
    };
    const error = await rejectionOf(roundtrip(baseRoundtrip(input, { signal: controller.signal, onProgress })));
    expect(error.code).toBe('ABORTED');
    expect(verifies).toBe(1);
    await expectCleanedUp('out.bundle');
  });

  it('UT-143 d. exportBundle で phase write の 3 回目で abort', async () => {
    const input = await writeInput(makeBundleM());
    const { path: project } = await initProject(input, join(inDir, 'in.mask.json'));
    const controller = new AbortController();
    let writes = 0;
    const options: ExportOptions = {
      input,
      project,
      output: join(outDir, 'out.bundle'),
      workDir,
      signal: controller.signal,
      onProgress: (e) => {
        if (e.phase === 'write' && ++writes === 3) controller.abort();
      },
    };
    const error = await rejectionOf(exportBundle(options));
    expect(error.code).toBe('ABORTED');
    await expectCleanedUp('out.bundle');
  });
});

describe('UT-144 BundleEditorError 以外の例外は INTERNAL に包み、元の例外を cause に残す', () => {
  it('UT-144 onProgress が phase transform の 1 回目で TypeError を投げる', async () => {
    const input = await writeInput(makeBundleM());
    const thrown = new TypeError('x');
    const error = await rejectionOf(
      roundtrip(
        baseRoundtrip(input, {
          onProgress: (e) => {
            if (e.phase === 'transform') throw thrown;
          },
        }),
      ),
    );
    expect(error.code).toBe('INTERNAL');
    expect(error.cause).toBe(thrown);
    await expectCleanedUp('out.bundle');
  });

  it('UT-144 作業領域を作れない I/O の失敗も INTERNAL に包み、元の例外を cause に残す', async () => {
    const input = await writeInput(makeBundleM());
    // workDir を消したパスにすると作業領域を作れない(mkdtemp の ENOENT)。
    const error = await rejectionOf(roundtrip(baseRoundtrip(input, { workDir: join(dir.path, 'no-such') })));
    expect(error.code).toBe('INTERNAL');
    expect((error.cause as NodeJS.ErrnoException).code).toBe('ENOENT');
    await expectCleanedUp('out.bundle');
  });
});

describe('UT-145 export は空の計画で全エントリを写し、worker を起動しない', () => {
  it('UT-145 ThreadPool 既定で、出力は入力と一致・空のレポートを out.report.json に書き・警告 0・Worker 0 本', async () => {
    const bundle = makeBundleM();
    const input = await writeInput(bundle);
    const { path: project } = await initProject(input, join(inDir, 'in.mask.json'));
    const createWorker = vi.spyOn(ThreadPool.prototype, 'createWorker');
    const warnings: unknown[] = [];
    const result = await exportBundle({ input, project, output: join(outDir, 'out.bundle'), workDir, onWarning: (w) => warnings.push(w) });

    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    expect(b).toHaveLength(a.length);
    for (const [i, e] of a.entries()) {
      const o = b[i] as RawEntry;
      expect(o.nameBytes.equals(e.nameBytes)).toBe(true);
      expect(o.crc32).toBe(e.crc32);
      expect(o.raw.equals(e.raw)).toBe(true);
    }
    // 2. 結果は report・reportPath・maxRssBytes を持ち、reportPath は out.report.json で、そのファイルが在る。
    expect(Object.keys(result).sort()).toEqual(['maxRssBytes', 'report', 'reportPath']);
    expect(result.reportPath).toBe(join(outDir, 'out.report.json'));
    expect(JSON.parse(await readFile(result.reportPath, 'utf8'))).toEqual(result.report);
    expect(result.report.panoramas).toEqual([]);
    expect(result.report.pointClouds).toEqual([]);
    expect(result.report.volumes).toEqual([]);
    expect(result.report.warnings).toEqual([]);
    expect(result.report.output).toEqual({ fileName: 'out.bundle', size: (await readFile(join(outDir, 'out.bundle'))).length });
    expect(result.maxRssBytes).toBeGreaterThan(0);
    expect(warnings).toEqual([]);
    // 3. Worker は 1 本も作られない。後片付けの判定 C のうち workDir の分を満たす。
    expect(createWorker).not.toHaveBeenCalled();
    expect((await readdir(workDir)).filter((f) => f.startsWith(WORK_DIR_PREFIX))).toEqual([]);
  });
});

describe('UT-146 export の元 bundle の識別: serial の違いはエラー、名前・大きさの違いは警告、省いた bundle は隣から探す', () => {
  /** in/a.bundle と、source を書き換えた in/a.mask.json。 */
  async function setup(change: Record<string, unknown> = {}): Promise<{ input: string; project: string }> {
    const input = await writeInput(makeBundleM(), 'a.bundle');
    const project = join(inDir, 'a.mask.json');
    const data = { ...(await initProject(input, project, { force: true })).project.data };
    const text = JSON.stringify({ ...data, source: { ...data.source, ...change } }, null, 2) + '\n';
    await writeFile(project, text);
    return { input, project };
  }

  it('UT-146 a. source.serial が違えば PROJECT_SOURCE_MISMATCH で出力が無い', async () => {
    const { input, project } = await setup({ serial: '999' });
    const error = await rejectionOf(exportBundle({ input, project, output: join(outDir, 'out.bundle'), workDir }));
    expect(error.code).toBe('PROJECT_SOURCE_MISMATCH');
    expect(error.params).toEqual({ expected: '999', actual: '123' });
    await expectCleanedUp('out.bundle');
  });

  it('UT-146 b. fileName の違いは PROJECT_SOURCE_NAME_DIFFERS、c. size の違いは PROJECT_SOURCE_SIZE_DIFFERS で、出力は書かれる', async () => {
    for (const [change, code] of [
      [{ fileName: 'b.bundle' }, 'PROJECT_SOURCE_NAME_DIFFERS'],
      [{ size: 1 }, 'PROJECT_SOURCE_SIZE_DIFFERS'],
    ] as const) {
      const { input, project } = await setup(change);
      const warnings: { code: string }[] = [];
      const output = join(outDir, `${code}.bundle`);
      const result = await exportBundle({ input, project, output, workDir, onWarning: (w) => warnings.push(w) });
      expect(warnings.map((w) => w.code)).toEqual([code]);
      expect(result.report.warnings.map((w) => w.code)).toEqual([code]);
      expect(await readdir(outDir)).toContain(`${code}.bundle`);
    }
  });

  it('UT-146 d. input を省けば隣の a.bundle を使う', async () => {
    const { input, project } = await setup();
    const result = await exportBundle({ project, output: join(outDir, 'out.bundle'), workDir });
    expect(result.report.source).toMatchObject({ fileName: basename(input), size: (await readFile(input)).length });
    expect((await readRaw(join(outDir, 'out.bundle'))).length).toBe((await readRaw(input)).length);
  });

  it('UT-146 e. input を省き、source.fileName の bundle が隣に無ければ PROJECT_BUNDLE_NOT_FOUND', async () => {
    const { project } = await setup({ fileName: 'nothing.bundle' });
    const error = await rejectionOf(exportBundle({ project, output: join(outDir, 'out.bundle'), workDir }));
    expect(error.code).toBe('PROJECT_BUNDLE_NOT_FOUND');
    expect(error.params).toEqual({ path: join(inDir, 'nothing.bundle') });
    await expectCleanedUp('out.bundle');
  });
});

describe('UT-148 出力は出力先と同じフォルダの .partial に書いて改名し、force のときは既存を置き換える', () => {
  it('UT-148 a. 最中の out/ は .new.bundle.<pid>-<乱数>.partial だけで、終了後は new.bundle だけ', async () => {
    const input = await writeInput(makeBundleM());
    let during: Promise<string[]> | null = null;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      if (writes > 0) during ??= readdir(outDir);
      return runTask(task);
    });
    let writes = 0;
    await roundtrip(
      baseRoundtrip(input, {
        output: join(outDir, 'new.bundle'),
        pool,
        onProgress: (e) => {
          if (e.phase === 'write') writes++;
        },
      }),
    );
    expect(during).not.toBeNull();
    const listed = await (during as unknown as Promise<string[]>);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatch(new RegExp(`^\\.new\\.bundle\\.${process.pid}-[0-9a-f]+\\.partial$`));
    expect(await readdir(outDir)).toEqual(['new.bundle']);
  });

  it('UT-148 b. 既にある old.bundle へ force: true で書くと中身が新しい出力になり、.partial が残らない', async () => {
    const input = await writeInput(makeBundleM());
    await roundtrip(baseRoundtrip(input, { output: join(outDir, 'new.bundle') }));
    await writeFile(join(outDir, 'old.bundle'), 'old');
    await roundtrip(baseRoundtrip(input, { output: join(outDir, 'old.bundle'), force: true }));
    expect(await sha256(join(outDir, 'old.bundle'))).toBe(await sha256(join(outDir, 'new.bundle')));
    expect((await readdir(outDir)).filter((f) => f.endsWith('.partial'))).toEqual([]);
  });
});

describe('UT-149 最大 RSS は Linux では /proc/self/status の VmHWM から読み、起動した親から引き継いだ maxRSS を使わない。読めなければ maxRSS に戻る', () => {
  const source = (platform: NodeJS.Platform, readStatus: () => string) => ({ platform, readStatus: vi.fn(readStatus), maxRssKiB: vi.fn(() => 777) });

  it('UT-149 a〜d 読み口の代わりで、VmHWM の行があればその値、無い・読めない・Linux でなければ maxRSS', () => {
    const a = source('linux', () => 'Name:\tnode\nVmPeak:\t 9999999 kB\nVmHWM:\t  123456 kB\nVmRSS:\t 100 kB\n');
    expect(peakRssBytes(a)).toBe(123456 * 1024);
    expect(a.maxRssKiB).not.toHaveBeenCalled();
    const b = source('linux', () => 'Name:\tnode\nVmRSS:\t 100 kB\n');
    expect(peakRssBytes(b)).toBe(777 * 1024);
    const c = source('linux', () => {
      throw new Error('ENOENT');
    });
    expect(peakRssBytes(c)).toBe(777 * 1024);
    for (const platform of ['darwin', 'win32'] as const) {
      const d = source(platform, () => 'VmHWM:\t 1 kB\n');
      expect(peakRssBytes(d)).toBe(777 * 1024);
      expect(d.readStatus).not.toHaveBeenCalled();
    }
  });

  it.runIf(process.platform === 'linux')('UT-149 e roundtrip・exportBundle の maxRssBytes は呼ぶ前後の VmHWM の間で、差し替えた maxRSS にならない', async () => {
    const vmHwm = (): number => Number(/^VmHWM:\s+(\d+) kB$/m.exec(readFileSync('/proc/self/status', 'utf8'))?.[1]) * 1024;
    vi.spyOn(process, 'resourceUsage').mockReturnValue({ ...process.resourceUsage(), maxRSS: 1_000_000_000 });
    const input = await writeInput(makeBundleM());
    const before = vmHwm();
    const rt = await roundtrip(baseRoundtrip(input));
    const { path: project } = await initProject(input, join(inDir, 'in.mask.json'));
    const ex = await exportBundle({ input, project, output: join(outDir, 'ex.bundle'), workDir, pool: 'inline' });
    const after = vmHwm();
    for (const value of [rt.maxRssBytes, ex.maxRssBytes]) {
      expect(value).toBeGreaterThanOrEqual(before);
      expect(value).toBeLessThanOrEqual(after);
    }
  });
});

describe('UT-W44 未完了の仕事は jobs × 2 までに抑え、主スレッドは元の順に結果を待つ', () => {
  it('UT-W44 パノラマ 10 件・jobs 2 で、未完了の仕事は 4 件以下・出力の順は入力と同じ・match', async () => {
    const panoramas = Array.from({ length: 10 }, (_, i) => ({ name: String(i).padStart(5, '0') }));
    const bundle = makeBundle({ datasets: [{ folder: 'ds', panoramas }] });
    const input = await writeInput(bundle);
    let outstanding = 0;
    let maxOutstanding = 0;
    let received = 0;
    const pool = new InlinePool(async (task: Task): Promise<TaskResult> => {
      outstanding++;
      maxOutstanding = Math.max(maxOutstanding, outstanding);
      const k = received++;
      // 後に受け取った仕事ほど早く解決する(受け取った順と逆の順)。
      await new Promise((resolve) => setTimeout(resolve, 40 - 3 * (k % 10)));
      try {
        return await runTask(task);
      } finally {
        outstanding--;
      }
    });
    const result = await roundtrip(baseRoundtrip(input, { pool, jobs: 2 }));
    expect(received).toBe(10 + nodeCount(bundle) + 1);
    expect(maxOutstanding).toBeGreaterThan(1);
    expect(maxOutstanding).toBeLessThanOrEqual(4);
    expect(result.result).toBe('match');
    const [a, b] = await Promise.all([readRaw(input), readRaw(join(outDir, 'out.bundle'))]);
    expect(b.map(nameOf)).toEqual(a.map(nameOf));
  });
});

describe('UT-560 exportBundle の onCommitted は出力の bundle とレポートを改名した直後に kind と絶対パスで 1 度ずつ呼ばれ、改名の前に止まれば呼ばれない', () => {
  it('UT-560 1〜3', async () => {
    const input = await writeInput(makeBundleM());
    const { path: project } = await initProject(input, join(inDir, 'in.mask.json'));
    const cwd = process.cwd();
    process.chdir(outDir);
    try {
      const { existsSync, realpathSync } = await import('node:fs');
      const { reportPathFor } = await import('../src/mask/report.ts');
      const absolute = join(realpathSync(outDir), 'out.bundle');
      const events: { kind: string; path: string; exists: boolean }[] = [];
      await exportBundle({ input, project, output: 'out.bundle', workDir, onCommitted: (e) => events.push({ ...e, exists: existsSync(e.path) }) });
      expect(events).toEqual([
        { kind: 'bundle', path: absolute, exists: true },
        { kind: 'report', path: reportPathFor(absolute), exists: true },
      ]);
      const withEvents = await readFile(absolute);

      const controller = new AbortController();
      let writes = 0;
      const aborted: unknown[] = [];
      const error = await rejectionOf(
        exportBundle({
          input,
          project,
          output: 'out2.bundle',
          workDir,
          signal: controller.signal,
          onProgress: (e) => {
            if (e.phase === 'write' && ++writes === 1) controller.abort();
          },
          onCommitted: (e) => aborted.push(e),
        }),
      );
      expect(error.code).toBe('ABORTED');
      expect(aborted).toEqual([]);

      await exportBundle({ input, project, output: 'out3.bundle', workDir });
      expect((await readFile('out3.bundle')).equals(withEvents)).toBe(true);
    } finally {
      process.chdir(cwd);
    }
  });
});

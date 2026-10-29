// 点群のまとまり(詳細設計 §2.7・§5.2・§5.3・§5.4)。作業フォルダ cloud-<n>/ の寿命を onProgress の時点ごとに見る。
import { existsSync, readdirSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { awaitUnlessAborted, cloudDirName, processCloudGroup, withCloudEntry } from '../src/pipeline/cloud-group.ts';
import { roundtrip, WORK_DIR_PREFIX } from '../src/pipeline/pipeline.ts';
import { ProgressReporter } from '../src/pipeline/progress.ts';
import { BundleEditorError } from '../src/errors.ts';
import { InlinePool } from '../src/workers/pool.ts';
import { bundleMOptions, makeBundle, makeBundleM, makeTempDir, type SynthZipEntry, type TempDir } from './synth/index.ts';

let dir: TempDir;
let workDir: string;

beforeEach(async () => {
  dir = await makeTempDir('be-cloud-');
  workDir = join(dir.path, 'work');
  await mkdir(workDir);
});

afterEach(async () => {
  await dir.dispose();
});

/** workDir の下の作業領域の中の cloud-<n>/ の一覧(onProgress は同期なので同期で読む)。 */
function cloudDirs(): string[] {
  const roots = readdirSync(workDir).filter((f) => f.startsWith(WORK_DIR_PREFIX));
  return roots.flatMap((r) => readdirSync(join(workDir, r)).filter((f) => f.startsWith('cloud-'))).sort();
}

/** 2 データセットの点群のエントリを A.metadata・B.metadata・A.hierarchy・B.hierarchy・A.octree・B.octree の順に並べる。 */
function interleaveClouds(entries: readonly SynthZipEntry[]): SynthZipEntry[] {
  const name = (e: SynthZipEntry): string => String(e.name);
  const order = ['ds-a/cloud/metadata.json', 'ds-b/cloud/metadata.json', 'ds-a/cloud/hierarchy.bin', 'ds-b/cloud/hierarchy.bin', 'ds-a/cloud/octree.bin', 'ds-b/cloud/octree.bin'];
  const clouds = order.map((n) => entries.find((e) => name(e) === n) as SynthZipEntry);
  const first = entries.findIndex((e) => order.includes(name(e)));
  const rest = entries.filter((e) => !order.includes(name(e)));
  return [...rest.slice(0, first), ...clouds, ...rest.slice(first)];
}

describe('UT-W42 点群のまとまりが交差して並ぶと 2 つの作業フォルダが同時に残り、それぞれ 3 エントリを書き終えたら消える', () => {
  it('UT-W42 B.metadata から B.hierarchy の番までは cloud-0/ と cloud-1/ が同時にあり、A.octree・B.octree を書いた後に順に消える', async () => {
    const bundle = makeBundle({ ...bundleMOptions(), reorder: interleaveClouds });
    const input = await dir.write('in.bundle', bundle.bytes);
    const seen = new Map<string, string[]>();
    const result = await roundtrip({
      input,
      output: join(dir.path, 'out.bundle'),
      workDir,
      pool: 'inline',
      onProgress: (e) => {
        if (e.phase === 'write' && e.entry.includes('/cloud/')) seen.set(e.entry, cloudDirs());
      },
    });
    expect(result.result).toBe('match');
    expect([...seen.keys()]).toEqual(interleaveClouds(bundle.entries).filter((e) => String(e.name).includes('/cloud/')).map((e) => String(e.name)));
    for (const n of ['ds-a/cloud/metadata.json']) expect(seen.get(n)).toEqual(['cloud-0']);
    for (const n of ['ds-b/cloud/metadata.json', 'ds-a/cloud/hierarchy.bin', 'ds-b/cloud/hierarchy.bin']) {
      expect(seen.get(n)).toEqual(['cloud-0', 'cloud-1']);
    }
    expect(seen.get('ds-a/cloud/octree.bin')).toEqual(['cloud-1']);
    expect(seen.get('ds-b/cloud/octree.bin')).toEqual([]);
  });
});

describe('UT-W43 recompress のときはまとまりの作業フォルダを段 5 で比べ終えるまで残す', () => {
  it('UT-W43 verify の 1 回目の時点で cloud-0/ と cloud-1/ が在り、戻った後は作業領域ごと無い', async () => {
    const input = await dir.write('in.bundle', makeBundleM().bytes);
    let atFirstVerify: string[] | null = null;
    const result = await roundtrip({
      input,
      output: join(dir.path, 'out.bundle'),
      workDir,
      recompress: true,
      pool: 'inline',
      onProgress: (e) => {
        if (e.phase === 'verify' && atFirstVerify === null) atFirstVerify = cloudDirs();
      },
    });
    expect(result.result).toBe('match');
    expect(atFirstVerify).toEqual(['cloud-0', 'cloud-1']);
    expect(readdirSync(workDir)).toEqual([]);
  });
});

describe('UT-W42 processCloudGroup の残りの枝', () => {
  it('UT-W42 cloudDirName は cloud-<データセットの位置>', () => {
    expect(cloudDirName(0)).toBe('cloud-0');
    expect(cloudDirName(12)).toBe('cloud-12');
  });

  it('UT-W42 点群の無いデータセットは INTERNAL、hierarchy.bin の誤りはエントリ名を埋めた POTREE_FORMAT で cloud-<n>/ を残さない', async () => {
    const bundle = await Bundle.open(await dir.write('in.bundle', makeBundleM().bytes));
    try {
      const context = { bundle, workRoot: workDir, pool: new InlinePool(), window: 2, recompress: false, progress: new ProgressReporter() };
      await expect(processCloudGroup({ ...context, dataset: 5 })).rejects.toMatchObject({ code: 'INTERNAL' });
      const outcome = await processCloudGroup({ ...context, dataset: 0 });
      expect(existsSync(outcome.dir)).toBe(true);
      expect(outcome.same).toEqual({ metadata: true, hierarchy: true, octree: true });
      await outcome.release();
      await outcome.release();
      expect(existsSync(outcome.dir)).toBe(false);
    } finally {
      await bundle.close();
    }

    // firstChunkSize が hierarchy.bin を超えるのは Bundle.open では見ない(metadata.json の検査だけ)ので、まとまりで POTREE_FORMAT になる。
    const broken = await Bundle.open(await dir.write('fcs.bundle', makeBundleM({ cloud: { firstChunkSize: 22 * 50 } }).bytes));
    try {
      const error = await processCloudGroup({ bundle: broken, dataset: 0, workRoot: workDir, pool: new InlinePool(), window: 2, recompress: false, progress: new ProgressReporter() }).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: 'POTREE_FORMAT', params: { entry: 'ds-a/cloud/hierarchy.bin' } });
      expect(existsSync(join(workDir, 'cloud-0'))).toBe(false);
    } finally {
      await broken.close();
    }
  });

  it('UT-W42 withCloudEntry は空の entry だけを埋め、他の例外はそのまま返す', () => {
    const empty = new BundleEditorError('POTREE_NODE', { entry: '', node: 'r1' });
    const filled = withCloudEntry(empty, 'x/cloud/octree.bin') as BundleEditorError;
    expect(filled.params).toEqual({ entry: 'x/cloud/octree.bin', node: 'r1' });
    expect(filled.cause).toBe(empty);
    const named = new BundleEditorError('POTREE_NODE', { entry: 'y', node: 'r1' });
    expect(withCloudEntry(named, 'x')).toBe(named);
    const other = new Error('z');
    expect(withCloudEntry(other, 'x')).toBe(other);
  });

  it('UT-W42 awaitUnlessAborted は signal が無ければそのまま、中断済みなら ABORTED、待ち中の中断でも ABORTED', async () => {
    await expect(awaitUnlessAborted(Promise.resolve(1), undefined)).resolves.toBe(1);
    const aborted = new AbortController();
    aborted.abort();
    await expect(awaitUnlessAborted(Promise.resolve(1), aborted.signal)).rejects.toMatchObject({ code: 'ABORTED' });
    const later = new AbortController();
    const waiting = awaitUnlessAborted(new Promise<number>(() => undefined), later.signal);
    later.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'ABORTED' });
    const live = new AbortController();
    await expect(awaitUnlessAborted(Promise.reject(new Error('e')), live.signal)).rejects.toThrow('e');
    await expect(awaitUnlessAborted(Promise.resolve(2), live.signal)).resolves.toBe(2);
  });
});

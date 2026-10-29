// 点群のまとまり(詳細設計 §5.3)。cloud/ の 3 エントリを 1 つのまとまりとして、最初のエントリの番に
// octree.bin を作業領域の cloud-<データセットの位置>/ へ解凍し、ノードごとに仕事を配って詰め直す。
import { open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { Bundle } from '../bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { parseHierarchy, type HierarchyNode } from '../potree/hierarchy.ts';
import { decompressNode } from '../potree/node-codec.ts';
import type { PotreeCloud, RepackSource } from '../potree/potree-cloud.ts';
import type { WorkerPool } from '../workers/pool.ts';
import type { OctreeNodeTask, OctreeNodeTaskResult } from '../workers/tasks.ts';
import type { ZipReader } from '../zip/reader.ts';
import type { KindCount } from './pipeline.ts';
import { compareOctreeFile, firstDifferenceInFiles, type Mismatch } from './compare.ts';
import type { ProgressReporter } from './progress.ts';
import type { DeferredCloudCheck } from './verify.ts';

/** 作業領域の中のまとまりのフォルダ名。 */
export function cloudDirName(dataset: number): string {
  return `cloud-${dataset}`;
}

export interface CloudGroupContext {
  readonly bundle: Bundle;
  /** データセットの位置(DatasetInfo.position)。 */
  readonly dataset: number;
  /** 作業領域(この下に cloud-<n>/ を作る)。 */
  readonly workRoot: string;
  readonly pool: WorkerPool;
  /** 未完了の仕事の上限(jobs × 2)。 */
  readonly window: number;
  readonly recompress: boolean;
  readonly signal?: AbortSignal;
  readonly progress: ProgressReporter;
}

/** まとまりを処理した結果。3 エントリはそれぞれの番に、一致なら写し、違えば deflate で書く。 */
export interface CloudGroupOutcome {
  /** cloud-<n>/ のパス。 */
  readonly dir: string;
  readonly metadataText: string;
  readonly hierarchy: Buffer;
  /** 詰め直した octree.bin(作業領域の中)。 */
  readonly octreePath: string;
  readonly octreeSize: number;
  readonly octreeCrc32: number;
  /** 作業領域の解凍済みの元の octree.bin(recompress の検証で使う)。 */
  readonly originalOctreePath: string;
  /** 3 エントリのそれぞれが元と一致したか(一致なら写す)。 */
  readonly same: { readonly metadata: boolean; readonly hierarchy: boolean; readonly octree: boolean };
  /** ノードを単位に数えた件数(ファイルとしての不一致も同じ種類に数える)。 */
  readonly counts: KindCount;
  readonly mismatches: readonly Mismatch[];
  /** recompress の検証(段 5)で出力の点群をノードの解凍後の中身と pointCount で比べる検査。 */
  deferredCheck(): DeferredCloudCheck;
  /** cloud-<n>/ を消す。2 度呼んでもよい。 */
  release(): Promise<void>;
}

/** 詰め直した octree.bin の作業領域の中の名前(元を解凍したものは Bundle.openCloud が octree.bin に置く)。 */
const REPACKED_OCTREE = 'octree.repacked.bin';
/** recompress の検証で出力の octree.bin を解凍する名前。 */
const OUTPUT_OCTREE = 'octree.output.bin';

/**
 * 結果を待つ。signal が中断されたら待たずに ABORTED で拒否する(詳細設計 §5.5。worker の結果待ちで中断を見る)。
 * 待つのをやめた Promise の拒否は握りつぶす(後片付けへ進んだ後に未処理の拒否にしない)。
 */
export function awaitUnlessAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  promise.catch(() => undefined);
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.reject(new BundleEditorError(ERROR_CODES.ABORTED));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(new BundleEditorError(ERROR_CODES.ABORTED));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

/** POTREE_FORMAT・POTREE_NODE の空の entry をエントリ名で埋める(詳細設計 §4.5)。他の項目と cause は保つ。 */
export function withCloudEntry(error: unknown, entry: string): unknown {
  if (
    error instanceof BundleEditorError &&
    (error.code === ERROR_CODES.POTREE_FORMAT || error.code === ERROR_CODES.POTREE_NODE) &&
    error.params['entry'] === ''
  ) {
    return new BundleEditorError(error.code, { ...error.params, entry }, { cause: error });
  }
  return error;
}

/** まとまりを処理する(§5.3 の手順 1〜4)。 */
export async function processCloudGroup(context: CloudGroupContext): Promise<CloudGroupOutcome> {
  const { bundle, dataset, workRoot, pool, recompress, signal, progress } = context;
  const ds = bundle.datasets[dataset];
  if (ds === undefined || ds.cloud === null) {
    throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `点群の無いデータセット: ${dataset}` });
  }
  const entries = ds.cloud;
  const dir = join(workRoot, cloudDirName(dataset));
  const release = async (): Promise<void> => {
    await rm(dir, { recursive: true, force: true });
  };

  let cloud: PotreeCloud | null = null;
  try {
    // 手順 1・2: metadata.json と hierarchy.bin をメモリに読み、octree.bin を作業領域へ解凍して開く
    // (Bundle.openCloud が POTREE_FORMAT・POTREE_NODE にエントリ名を埋める)。
    cloud = (await bundle.openCloud(ds, workRoot)) as PotreeCloud;
    const potree = cloud;
    const octreeName = entries.octree.name;
    const attributes = potree.metadata.attributes;

    // 手順 2: 実ノードごとに octreeNode の仕事を、詰め直しの順(元の offset の昇順)に先読みの窓の中で配る。
    const order = [...potree.nodes].sort((a, b) => a.offset - b.offset || a.recordOffset - b.recordOffset);
    const results: Promise<OctreeNodeTaskResult>[] = [];
    let consumed = 0;
    const submit = (): void => {
      while (results.length < order.length && results.length - consumed < context.window) {
        const node = order[results.length] as HierarchyNode;
        const task: OctreeNodeTask = {
          kind: 'octreeNode',
          entry: octreeName,
          octreePath: potree.octreePath,
          node: node.name,
          offset: node.offset,
          size: node.size,
          pointCount: node.pointCount,
          attributes,
          recompress,
        };
        const result = pool.run(task) as Promise<OctreeNodeTaskResult>;
        result.catch(() => undefined);
        results.push(result);
      }
    };

    const mismatches: Mismatch[] = [];
    let matchedNodes = 0;
    let mismatchedNodes = 0;
    // 手順 3: 結果を元の offset の順に受けて詰め直す。ノードの解凍後の中身の比較結果を記録する。
    const repacked = await potree.repack(join(dir, REPACKED_OCTREE), async (node): Promise<RepackSource> => {
      submit();
      const pending = results[consumed];
      if (pending === undefined || order[consumed] !== node) {
        throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `詰め直しの順が仕事の順と違う: ${node.name}` });
      }
      const result = await awaitUnlessAborted(pending, signal);
      consumed++;
      submit();
      if (result.match) matchedNodes++;
      else {
        mismatchedNodes++;
        if (result.location !== null) mismatches.push({ kind: 'octree', entry: octreeName, location: result.location });
      }
      progress.advance('transform', octreeName);
      return result.compressed === null
        ? { kind: 'original' }
        : { kind: 'replaced', compressed: result.compressed, pointCount: result.pointCount };
    });
    await potree.close();

    // 手順 4: ファイルとして元と比べる。metadata.json は点数が変わらなければ元の文字列のまま(写す)。
    // recompress では hierarchy.bin・octree.bin を比べず、常に deflate で書く(検証は段 5 でノードごとに行う)。
    let fileMismatches = 0;
    const fileMismatch = (entry: string, location: ReturnType<typeof compareOctreeFile>): void => {
      if (location === null) return;
      fileMismatches++;
      mismatches.push({ kind: 'octree', entry, location });
    };
    const metadataSame = repacked.metadataText === potree.metadataText;
    if (!metadataSame) {
      const original = await bundle.reader.readBuffer(entries.metadata);
      fileMismatch(entries.metadata.name, compareOctreeFile('metadata.json', original, Buffer.from(repacked.metadataText, 'utf8')));
    }
    let hierarchySame = false;
    let octreeSame = false;
    if (!recompress) {
      const hierarchyLocation = compareOctreeFile('hierarchy.bin', potree.hierarchyBytes, repacked.hierarchy);
      hierarchySame = hierarchyLocation === null;
      fileMismatch(entries.hierarchy.name, hierarchyLocation);
      const octreeOffset = await firstDifferenceInFiles(potree.octreePath, repacked.octreePath);
      octreeSame = octreeOffset === null;
      if (octreeOffset !== null) fileMismatch(octreeName, { file: 'octree.bin', byteOffset: octreeOffset });
    }

    const originalOctreePath = potree.octreePath;
    const originalHierarchy = potree.hierarchyBytes;
    const firstChunkSize = potree.metadata.firstChunkSize;
    return {
      dir,
      metadataText: repacked.metadataText,
      hierarchy: repacked.hierarchy,
      octreePath: repacked.octreePath,
      octreeSize: repacked.octreeSize,
      octreeCrc32: repacked.octreeCrc32,
      originalOctreePath,
      same: { metadata: metadataSame, hierarchy: hierarchySame, octree: octreeSame },
      counts: {
        total: order.length + fileMismatches,
        match: matchedNodes,
        mismatch: mismatchedNodes + fileMismatches,
      },
      mismatches,
      deferredCheck: () => ({
        hierarchyEntry: entries.hierarchy.index,
        octreeEntry: entries.octree.index,
        check: (output) =>
          checkRecompressed(output, {
            hierarchyEntry: entries.hierarchy.index,
            octreeEntry: entries.octree.index,
            originalHierarchy,
            originalOctreePath,
            firstChunkSize,
            outputOctreePath: join(dir, OUTPUT_OCTREE),
            signal,
          }),
      }),
      release,
    };
  } catch (error) {
    await cloud?.close();
    await release();
    throw withCloudEntry(error, entries.octree.name);
  }
}

interface RecompressedCheckInput {
  readonly hierarchyEntry: number;
  readonly octreeEntry: number;
  readonly originalHierarchy: Buffer;
  readonly originalOctreePath: string;
  readonly firstChunkSize: number;
  readonly outputOctreePath: string;
  readonly signal: AbortSignal | undefined;
}

type CheckResult = Awaited<ReturnType<DeferredCloudCheck['check']>>;

/**
 * 出力の octree.bin を作業領域へ解凍し、出力の hierarchy.bin のノードごとに解凍後の中身と pointCount を元と比べる(詳細設計 §5.4 の手順 3)。
 * 出力の hierarchy.bin が読めない・ノードの集合が違えば content。
 */
async function checkRecompressed(output: ZipReader, input: RecompressedCheckInput): Promise<CheckResult> {
  const mismatch: CheckResult = { match: false, reason: 'content' };
  const original = parseHierarchy(input.originalHierarchy, input.firstChunkSize);
  let rebuilt: ReturnType<typeof parseHierarchy>;
  try {
    rebuilt = parseHierarchy(await output.readBuffer(input.hierarchyEntry), input.firstChunkSize);
  } catch {
    return mismatch;
  }
  if (rebuilt.nodes.length !== original.nodes.length) return mismatch;
  await output.extractToFile(input.octreeEntry, input.outputOctreePath);
  const originalFile = await open(input.originalOctreePath, 'r');
  try {
    const outputFile = await open(input.outputOctreePath, 'r');
    try {
      for (const [i, node] of original.nodes.entries()) {
        if (input.signal?.aborted) throw new BundleEditorError(ERROR_CODES.ABORTED);
        const other = rebuilt.nodes[i] as HierarchyNode;
        if (other.name !== node.name || other.pointCount !== node.pointCount) return mismatch;
        const a = decompressNode(await readRange(originalFile, node.offset, node.size), node.name);
        let b: Buffer;
        try {
          b = decompressNode(await readRange(outputFile, other.offset, other.size), other.name);
        } catch {
          return mismatch;
        }
        if (!a.equals(b)) return mismatch;
      }
    } finally {
      await outputFile.close();
    }
  } finally {
    await originalFile.close();
    await rm(input.outputOctreePath, { force: true });
  }
  return { match: true };
}

/** ファイルの position から size バイトを読む(終わりで足りなければ読めた分だけ)。 */
async function readRange(file: FileHandle, position: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let filled = 0;
  while (filled < size) {
    const { bytesRead } = await file.read(buffer, filled, size - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

// 点群のまとまり(詳細設計 §5.3)。cloud/ の 3 エントリを 1 つのまとまりとして、最初のエントリの番に
// octree.bin を作業領域の cloud-<データセットの位置>/ へ解凍し、ノードごとに仕事を配って詰め直す。
// export では平均色の集計(§5.10。zip から解凍しながら流し、作業領域へ書かない)と、候補ノードにだけマスクを当てるまとまり(§5.8)も持つ。
import { open, rm, type FileHandle } from 'node:fs/promises';
import { join } from 'node:path';
import type { Bundle } from '../bundle/bundle.ts';
import { BundleEditorError, ERROR_CODES, throwIfAborted } from '../errors.ts';
import { averageColor, GRAY_RGB, type ScaledColorSum } from '../mask/cloud-mask.ts';
import { aggregatePlys, isCollectVolume, type CloudPlan, type MaskPlan } from '../mask/plan.ts';
import { fillColorRgb } from '../mask/settings.ts';
import type {
  CloudMaskContext,
  CollectTarget,
  Rgb8,
  ReportNode,
  VolumeColors,
  VolumeCount,
  VolumePaint,
  VolumePaints,
  VoxelPartial,
} from '../mask/types.ts';
import { buildVoxelColorTable, VOXEL_LIMIT, VoxelSumTable } from '../mask/voxel.ts';
import { parseHierarchy, type HierarchyNode } from '../potree/hierarchy.ts';
import { decompressNode } from '../potree/node-codec.ts';
import { parsePotreeMetadata, type PotreeCloud, type RepackSource } from '../potree/potree-cloud.ts';
import type { WorkerPool } from '../workers/pool.ts';
import type {
  OctreeNodeCollectTask,
  OctreeNodeCollectTaskResult,
  OctreeNodeMaskTask,
  OctreeNodeMaskTaskResult,
  OctreeNodeTask,
  OctreeNodeTaskResult,
  PlyCollectTask,
  PlyCollectTaskResult,
} from '../workers/tasks.ts';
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

// ---- export: 色の集計(段 3。詳細設計 §5.10) ----

export interface AggregateColorsContext {
  readonly bundle: Bundle;
  /** マスクの計画(設定・全部のボリュームと格子・点群の候補・PLY)。 */
  readonly plan: Pick<MaskPlan, 'settings' | 'volumes' | 'grids' | 'clouds' | 'plys'>;
  /** worker プールを得る(集計が要るときだけ呼ぶ。続く書き出しのループも同じプールを使う)。 */
  readonly pool: () => WorkerPool;
  /** 未完了の仕事の上限(jobs × 2)。 */
  readonly window: number;
  readonly signal?: AbortSignal;
  readonly progress: ProgressReporter;
}

/** 集計の結果。どれも plan.volumes と同じ並び。 */
export interface AggregateColorsOutcome {
  /** 塗り方。cut は null、fill は 1 色(average なら平均色。点 0 なら灰色)、blur・mosaic はボクセルの色の表。octreeNodeMask・plyMask にそのまま渡す。 */
  readonly paints: VolumePaints;
  /** fill のボリュームに決めた色(レポートの volumes[].color)。ほかは null。 */
  readonly colors: VolumeColors;
  /** 集計で数えた中の点の数(全データセットの八分木の切り取りの前の点)。平均色の fill のボリューム以外は null。 */
  readonly points: readonly (number | null)[];
}

type ColorSumLike = { r: number; g: number; b: number; points: number };

/** 集計の途中の値(ボリュームごと。plan.volumes と同じ並び)。 */
interface CollectState {
  /** 平均色の fill のボリュームの、色の倍率ごとの和(ほかは null)。 */
  readonly averages: readonly (Map<1 | 256, ColorSumLike> | null)[];
  /** blur・mosaic のボリュームの和の表(ほかは null)。 */
  readonly tables: readonly (VoxelSumTable | null)[];
}

/**
 * 色の集計(§5.10)と、ボリュームごとの塗り方の決定(§4.17・§4.17.1)。
 * 集計の対象のボリューム(点群への処理が blur・mosaic と、fillColor が average の fill)が無ければ集計を行わず(プールも作らず、aggregate の進捗も出さない)、
 * 塗り方だけを決めて返す。集計はデータセットの並びに、集計の候補ノードを元の offset の昇順に並べ、octree.bin を解凍のストリームで頭から読んで
 * 候補ノードの範囲を取り出して octreeNodeCollect を配る(先読みの窓 window)。blur・mosaic のボリュームがあれば、そのデータセットの候補ノードに
 * 続けて PLY の plyCollect を配る。作業領域へは何も書かない。範囲が octree.bin を超えるノードは POTREE_NODE(entry は octree.bin のエントリ名)。
 * 全ボリュームの和の表の鍵の数の合計が VOXEL_LIMIT を超えたら、その鍵を足したボリュームを添えて VOXEL_LIMIT で止める。中断は区切りごとに見る。
 */
export async function aggregateCloudColors(context: AggregateColorsContext): Promise<AggregateColorsOutcome> {
  const { plan, progress } = context;
  const state: CollectState = {
    averages: plan.volumes.map((v) => (v.pointCloud.method === 'fill' && fillColorRgb(v.pointCloud.fillColor) === null ? new Map<1 | 256, ColorSumLike>() : null)),
    tables: plan.volumes.map((v, i) => (plan.grids[i] === null || plan.grids[i] === undefined || v.pointCloud.method === 'fill' ? null : new VoxelSumTable())),
  };
  const anyCollect = plan.volumes.some((v) => isCollectVolume(v));
  if (anyCollect) {
    // 集計する PLY の決め方は計画の aggregatePlys の 1 か所に置く(blur・mosaic の格子があるときだけ)。
    const plys = aggregatePlys(plan);
    const total = plan.clouds.reduce((n, c) => n + c.aggregate.length, 0) + plys.length;
    progress.begin('aggregate', total);
    // データセットごとに、octree.bin の候補ノード → そのデータセットの PLY の順(データセットの並び)。
    const datasets = [...new Set([...plan.clouds.map((c) => c.dataset), ...plys.map((p) => p.dataset)])].sort((x, y) => x - y);
    for (const dataset of datasets) {
      const cloud = plan.clouds.find((c) => c.dataset === dataset);
      if (cloud !== undefined && cloud.aggregate.length > 0) await collectDataset(context, cloud, state);
      for (const ply of plys) if (ply.dataset === dataset) await collectPlyEntry(context, ply, state);
    }
  }
  const paints: VolumePaint[] = [];
  const colors: (Rgb8 | null)[] = [];
  const points: (number | null)[] = [];
  plan.volumes.forEach((v, i) => {
    const average = state.averages[i] ?? null;
    const table = state.tables[i] ?? null;
    if (v.pointCloud.method === 'fill') {
      let rgb: Rgb8;
      if (average === null) {
        rgb = fillColorRgb(v.pointCloud.fillColor) ?? GRAY_RGB;
        points.push(null);
      } else {
        const scaled: ScaledColorSum[] = [...average.entries()].map(([colorScale, sum]) => ({ colorScale, sum }));
        rgb = averageColor(scaled);
        points.push(scaled.reduce((n, p) => n + p.sum.points, 0));
      }
      paints.push({ kind: 'color', rgb });
      colors.push(rgb);
      return;
    }
    colors.push(null);
    points.push(null);
    if (table === null) {
      paints.push(null);
      return;
    }
    // 和の表は色の表を作ったら捨てる(§4.17.1)。
    paints.push({ kind: 'voxel', grid: plan.grids[i] as NonNullable<MaskPlan['grids'][number]>, table: buildVoxelColorTable(table, plan.grids[i] as NonNullable<MaskPlan['grids'][number]>, v.pointCloud.method === 'blur' ? 'blur' : 'mosaic') });
    (state.tables as (VoxelSumTable | null)[])[i] = null;
  });
  return { paints, colors, points };
}

/** 集計の対象のボリュームの並び(plan.volumes の位置)と、その格子(平均色は null)。 */
function collectIndices(plan: AggregateColorsContext['plan'], state: CollectState, voxelOnly: boolean): number[] {
  const out: number[] = [];
  plan.volumes.forEach((_v, i) => {
    if (state.tables[i] !== null || (!voxelOnly && state.averages[i] !== null)) out.push(i);
  });
  return out;
}

/** worker の結果を和に足す。鍵の数の合計が上限を超えたら VOXEL_LIMIT(§4.17.1)。 */
function mergeCollected(
  plan: AggregateColorsContext['plan'],
  state: CollectState,
  indices: readonly number[],
  colorScale: 1 | 256 | null,
  sums: readonly (ColorSumLike | null)[] | null,
  voxels: readonly (VoxelPartial | null)[],
): void {
  indices.forEach((i, j) => {
    const sum = sums?.[j] ?? null;
    const average = state.averages[i] ?? null;
    if (sum !== null && average !== null && colorScale !== null) {
      const acc = average.get(colorScale) ?? { r: 0, g: 0, b: 0, points: 0 };
      acc.r += sum.r;
      acc.g += sum.g;
      acc.b += sum.b;
      acc.points += sum.points;
      average.set(colorScale, acc);
    }
    const partial = voxels[j] ?? null;
    const table = state.tables[i] ?? null;
    if (partial === null || table === null) return;
    table.addPartial(partial);
    const total = state.tables.reduce((n, t) => n + (t?.size ?? 0), 0);
    if (total > VOXEL_LIMIT) {
      const v = plan.volumes[i] as MaskPlan['volumes'][number];
      throw new BundleEditorError(ERROR_CODES.VOXEL_LIMIT, { id: v.id, name: v.name, limit: VOXEL_LIMIT, strengthCm: v.pointCloud.strengthCm });
    }
  });
}

/** PLY 1 つの集計(ボクセルのボリュームだけ。PLY は平均色に含めない。§4.17)。 */
async function collectPlyEntry(context: AggregateColorsContext, ply: MaskPlan['plys'][number], state: CollectState): Promise<void> {
  const { bundle, plan, signal, progress } = context;
  throwIfAborted(signal);
  const indices = collectIndices(plan, state, true);
  const ids = new Set(indices.map((i) => (plan.volumes[i] as MaskPlan['volumes'][number]).id));
  const volumes = ply.context.volumes.filter((v) => ids.has(v.id));
  const targets: CollectTarget[] = volumes.map((v) => ({ grid: plan.grids[plan.volumes.findIndex((p) => p.id === v.id)] ?? null }));
  const order = volumes.map((v) => plan.volumes.findIndex((p) => p.id === v.id));
  const ds = bundle.datasets[ply.dataset];
  const entry = ds?.ply;
  if (entry === null || entry === undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `PLY の無いデータセット: ${ply.dataset}` });
  const bytes = await bundle.reader.readBuffer(entry);
  const task: PlyCollectTask = { kind: 'plyCollect', entry: entry.name, bytes, context: { ...ply.context, volumes }, targets };
  const result = (await awaitUnlessAborted(context.pool().run(task, transferListOf(bytes)), signal)) as PlyCollectTaskResult;
  mergeCollected(plan, state, order, null, null, result.voxels);
  progress.advance('aggregate', entry.name);
  throwIfAborted(signal);
}

/** データセット 1 つの八分木の集計(§5.10 の手順 1〜4)。 */
async function collectDataset(context: AggregateColorsContext, cloud: CloudPlan, state: CollectState): Promise<void> {
  const { bundle, plan, signal, progress, window } = context;
  const ds = bundle.datasets[cloud.dataset];
  if (ds === undefined || ds.cloud === null) {
    throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `点群の無いデータセット: ${cloud.dataset}` });
  }
  const entries = ds.cloud;
  const octreeName = entries.octree.name;
  const attributes = parsePotreeMetadata((await bundle.reader.readBuffer(entries.metadata)).toString('utf8')).attributes;
  const indices = collectIndices(plan, state, false);
  const ids = new Set(indices.map((i) => (plan.volumes[i] as MaskPlan['volumes'][number]).id));
  const collectContext: CloudMaskContext = { ...cloud.context, volumes: cloud.context.volumes.filter((v) => ids.has(v.id)) };
  // collectContext.volumes の並び → plan.volumes の位置。
  const order = collectContext.volumes.map((v) => plan.volumes.findIndex((p) => p.id === v.id));
  const targets: CollectTarget[] = order.map((i) => ({ grid: state.tables[i] === null ? null : (plan.grids[i] ?? null) }));
  const colorScale = cloud.context.colorScale;
  const pool = context.pool();

  // 手順 1: 元の offset の昇順(同じ offset は記録の順。sort は安定)。
  const nodes = [...cloud.aggregate].sort((a, b) => a.offset - b.offset);
  const buffers: (Buffer | null)[] = nodes.map(() => null);
  const inFlight: Promise<OctreeNodeCollectTaskResult>[] = [];
  /** まだ取り出し終えていない最初のノード・まだ配っていない最初のノード。 */
  let firstOpen = 0;
  let nextDispatch = 0;
  /** ストリームで読み終えた位置。 */
  let position = 0;

  // 手順 4: 結果を配った順に受けて和に足し、進捗を進める。
  const consumeOldest = async (): Promise<void> => {
    const result = await awaitUnlessAborted(inFlight.shift() as Promise<OctreeNodeCollectTaskResult>, signal);
    mergeCollected(plan, state, order, colorScale, result.sums, result.voxels);
    progress.advance('aggregate', octreeName);
    throwIfAborted(signal);
  };
  // 手順 3: 取り出し終えたノードを順に配る(未完了が窓に達したら最も前の結果を待つ)。
  const dispatchReady = async (): Promise<void> => {
    while (nextDispatch < nodes.length) {
      const node = nodes[nextDispatch] as CloudPlan['aggregate'][number];
      if (node.offset + node.size > position) return;
      while (inFlight.length >= window) await consumeOldest();
      throwIfAborted(signal);
      const compressed = buffers[nextDispatch] ?? Buffer.alloc(0);
      buffers[nextDispatch] = null;
      const task: OctreeNodeCollectTask = {
        kind: 'octreeNodeCollect',
        entry: octreeName,
        node: node.name,
        pointCount: node.pointCount,
        attributes,
        context: collectContext,
        compressed,
        targets,
      };
      const result = pool.run(task, transferListOf(compressed)) as Promise<OctreeNodeCollectTaskResult>;
      result.catch(() => undefined);
      inFlight.push(result);
      nextDispatch++;
    }
  };

  try {
    const stream = await bundle.reader.openReadStream(entries.octree);
    try {
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        throwIfAborted(signal);
        const start = position;
        const end = start + chunk.length;
        // この塊と重なるノードへ写す(手前のノードは取り出し終えている)。
        for (let i = firstOpen; i < nodes.length; i++) {
          const node = nodes[i] as CloudPlan['aggregate'][number];
          if (node.offset >= end) break;
          const nodeEnd = node.offset + node.size;
          if (nodeEnd <= start) continue;
          const buffer = (buffers[i] ??= Buffer.alloc(node.size));
          const from = Math.max(start, node.offset);
          const to = Math.min(end, nodeEnd);
          chunk.copy(buffer, from - node.offset, from - start, to - start);
        }
        position = end;
        while (firstOpen < nodes.length) {
          const node = nodes[firstOpen] as CloudPlan['aggregate'][number];
          if (node.offset + node.size > position) break;
          firstOpen++;
        }
        await dispatchReady();
      }
    } finally {
      stream.destroy();
    }
    await dispatchReady();
    if (nextDispatch < nodes.length) {
      // 範囲が octree.bin を超える(§2.4)。
      throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: octreeName, node: (nodes[nextDispatch] as CloudPlan['aggregate'][number]).name });
    }
    while (inFlight.length > 0) await consumeOldest();
  } catch (error) {
    throw withCloudEntry(error, octreeName);
  }
}

// ---- export: マスクを当てる点群のまとまり(§5.8 の手順 4) ----

export interface MaskedCloudGroupContext {
  readonly bundle: Bundle;
  /** 候補ノードを持つデータセット 1 つの計画。 */
  readonly plan: CloudPlan;
  /** 塗り方(plan.context.volumes と同じ並び。aggregateCloudColors の paints)。 */
  readonly paints: VolumePaints;
  /** 作業領域(この下に cloud-<n>/ を作る)。 */
  readonly workRoot: string;
  readonly pool: WorkerPool;
  /** 未完了の仕事の上限(jobs × 2)。 */
  readonly window: number;
  readonly signal?: AbortSignal;
  readonly progress: ProgressReporter;
}

/**
 * マスクを当てたまとまりの結果。3 エントリの書き方は roundtrip と同じ形(same が真なら元を写し、偽なら deflate で書く)で、
 * pipeline.ts の writeCloudEntry にそのまま渡せる。
 */
export interface MaskedCloudGroupOutcome extends Pick<CloudGroupOutcome, 'dir' | 'metadataText' | 'hierarchy' | 'octreePath' | 'octreeSize' | 'same' | 'release'> {
  /** 変えたノード(元の offset の順。レポートの pointClouds[].nodes)。 */
  readonly nodes: readonly ReportNode[];
  /** ボリュームごとの数(plan.context.volumes と同じ並び。全候補ノードの和)。 */
  readonly counts: readonly VolumeCount[];
}

/**
 * 候補ノードにだけ octreeNodeMask を配り、他のノードは元の圧縮済みのバイト列のまま詰め直す(§5.8 の手順 4)。進捗 transform は候補ノードごとに進める。
 * 変えたノードが 0 なら 3 エントリとも写す(same が全部真)。あれば metadata.json は文字列が同じなら写し、hierarchy.bin・octree.bin は deflate で書く
 * (export では元とのバイト比較をしない)。metadata.json の points は詰め直しで実ノードの pointCount の合計から導き直し、hash は元のまま残る。
 */
export async function processMaskedCloudGroup(context: MaskedCloudGroupContext): Promise<MaskedCloudGroupOutcome> {
  const { bundle, plan, paints, workRoot, pool, signal, progress } = context;
  const ds = bundle.datasets[plan.dataset];
  if (ds === undefined || ds.cloud === null) {
    throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `点群の無いデータセット: ${plan.dataset}` });
  }
  const entries = ds.cloud;
  const dir = join(workRoot, cloudDirName(plan.dataset));
  const release = async (): Promise<void> => {
    await rm(dir, { recursive: true, force: true });
  };

  let cloud: PotreeCloud | null = null;
  try {
    cloud = (await bundle.openCloud(ds, workRoot)) as PotreeCloud;
    const potree = cloud;
    const octreeName = entries.octree.name;
    const attributes = potree.metadata.attributes;
    const candidateNames = new Set(plan.candidates.map((c) => c.name));
    const order = [...potree.nodes].sort((a, b) => a.offset - b.offset || a.recordOffset - b.recordOffset);
    const targets = order.filter((n) => candidateNames.has(n.name));

    const results: Promise<OctreeNodeMaskTaskResult>[] = [];
    let consumed = 0;
    const submit = (): void => {
      while (results.length < targets.length && results.length - consumed < context.window) {
        const node = targets[results.length] as HierarchyNode;
        const task: OctreeNodeMaskTask = {
          kind: 'octreeNodeMask',
          entry: octreeName,
          octreePath: potree.octreePath,
          node: node.name,
          offset: node.offset,
          size: node.size,
          pointCount: node.pointCount,
          attributes,
          context: plan.context,
          paints,
        };
        const result = pool.run(task) as Promise<OctreeNodeMaskTaskResult>;
        result.catch(() => undefined);
        results.push(result);
      }
    };

    const counts = plan.context.volumes.map(() => ({ inside: 0, removed: 0, painted: 0 }));
    const nodes: ReportNode[] = [];
    const repacked = await potree.repack(join(dir, REPACKED_OCTREE), async (node): Promise<RepackSource> => {
      if (!candidateNames.has(node.name)) return { kind: 'original' };
      submit();
      const pending = results[consumed];
      if (pending === undefined || targets[consumed] !== node) {
        throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `詰め直しの順が仕事の順と違う: ${node.name}` });
      }
      const result = await awaitUnlessAborted(pending, signal);
      consumed++;
      submit();
      progress.advance('transform', octreeName);
      let painted = 0;
      result.counts.forEach((c, v) => {
        const acc = counts[v] as { inside: number; removed: number; painted: number };
        acc.inside += c.inside;
        acc.removed += c.removed;
        acc.painted += c.painted;
        painted += c.painted;
      });
      if (result.compressed === null) return { kind: 'original' };
      nodes.push({ name: node.name, pointsBefore: node.pointCount, pointsAfter: result.pointCount, paintedPoints: painted, keptOne: result.keptOne });
      return { kind: 'replaced', compressed: result.compressed, pointCount: result.pointCount };
    });
    await potree.close();

    const changed = nodes.length > 0;
    return {
      dir,
      metadataText: repacked.metadataText,
      hierarchy: repacked.hierarchy,
      octreePath: repacked.octreePath,
      octreeSize: repacked.octreeSize,
      same: changed
        ? { metadata: repacked.metadataText === potree.metadataText, hierarchy: false, octree: false }
        : { metadata: true, hierarchy: true, octree: true },
      nodes,
      counts,
      release,
    };
  } catch (error) {
    await cloud?.close();
    await release();
    throw withCloudEntry(error, entries.octree.name);
  }
}

/** 所有権を移せるのは ArrayBuffer を丸ごと占めるバイト列だけ(Node の共有プールの切れ端は移さない)。 */
function transferListOf(bytes: Buffer): ArrayBuffer[] {
  const buffer = bytes.buffer;
  return bytes.byteLength > 0 && bytes.byteOffset === 0 && bytes.byteLength === buffer.byteLength && buffer instanceof ArrayBuffer ? [buffer] : [];
}

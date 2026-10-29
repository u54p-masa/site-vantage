// 書き出しの流れ(詳細設計 §4.8・§5.1〜§5.5)。roundtrip と export が共通に使う。
// 出力先の検査(§4.10)は書き出しの関数が自分で行う。作業領域を作った後の本体は 1 つの try/finally で包む。
import { createHash } from 'node:crypto';
import { createReadStream, promises as fsp } from 'node:fs';
import os, { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { Bundle } from '../bundle/bundle.ts';
import {
  BundleEditorError,
  ERROR_CODES,
  WARNING_CODES,
  throwIfAborted,
  toBundleEditorError,
  type BundleWarning,
  type WarningListener,
} from '../errors.ts';
import { parseHierarchy } from '../potree/hierarchy.ts';
import { parsePotreeMetadata } from '../potree/potree-cloud.ts';
import { resolveExportSettings } from '../mask/plan.ts';
import { reportPathFor, serializeReport } from '../mask/report.ts';
import type { ExportReport } from '../mask/types.ts';
import { MaskProject } from '../project/mask-project.ts';
import { InlinePool, ThreadPool, type WorkerPool } from '../workers/pool.ts';
import type { NvrTaskResult, PlyTaskResult, Task, TaskResult } from '../workers/tasks.ts';
import { ZipReader, type ZipEntry } from '../zip/reader.ts';
import { ZipWriter } from '../zip/writer.ts';
import { awaitUnlessAborted, processCloudGroup, withCloudEntry, type CloudGroupOutcome } from './cloud-group.ts';
import type { Mismatch } from './compare.ts';
import { checkOutput, tempSiblingPath } from './output-guard.ts';
import { planEntries, type EntryPlan } from './plan.ts';
import { ProgressReporter, type ProgressListener } from './progress.ts';
import { verifyOutput, type VerifyResult } from './verify.ts';

/** 作業領域の名前の先頭(--work-dir の下に 1 つ作る)。 */
export const WORK_DIR_PREFIX = 'bundle-editor-';

/** 既定の worker の数の上限(worker 1 本あたり RSS が約 75 MB 増えるため、既定の並列数で最大 RSS 1 GB 以下に抑える。機能設計 §4.2)。 */
export const DEFAULT_JOBS_MAX = 4;

/**
 * jobs を省いたときの worker の数(os.availableParallelism() − 1 と DEFAULT_JOBS_MAX の小さいほう、最小 1)。
 * 既定値を決めるのはここだけ(CLI は --jobs を省けば jobs を渡さない)。試験が vi.spyOn で差し替えられるよう os の既定の export を通して呼ぶ。
 */
export function defaultJobs(): number {
  return Math.max(1, Math.min(DEFAULT_JOBS_MAX, os.availableParallelism() - 1));
}

/** pool の指定。'thread'(既定)は ThreadPool、'inline' は試験用の InlinePool。WorkerPool を渡せばそれを使う(試験用)。 */
export type PoolOption = 'thread' | 'inline' | WorkerPool;

export interface WriteOptionsBase {
  /** 作業領域の置き場(既定は OS の一時フォルダ)。 */
  readonly workDir?: string;
  /** worker の数(既定は defaultJobs(): os.availableParallelism() − 1 と 4 の小さいほう、最小 1)。 */
  readonly jobs?: number;
  /** 出力先に既にあるファイルを置き換える。 */
  readonly force?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: ProgressListener;
  readonly onWarning?: WarningListener;
  readonly pool?: PoolOption;
}

export interface RoundtripOptions extends WriteOptionsBase {
  readonly input: string;
  /** 省けば作業領域の中に書いて検証後に消す。 */
  readonly output?: string | null;
  /** 中身が一致した八分木のノードも Brotli で圧縮し直し、点群の octree.bin・hierarchy.bin を常に deflate で書く。 */
  readonly recompress?: boolean;
}

export interface ExportOptions extends WriteOptionsBase {
  /** 省けばプロジェクトファイルの隣から、記録のファイル名の bundle を探す。 */
  readonly input?: string | null;
  /** プロジェクトファイルのパス。 */
  readonly project: string;
  readonly output: string;
}

export interface KindCount {
  readonly total: number;
  readonly match: number;
  readonly mismatch: number;
}

export interface FileSummary {
  readonly path: string;
  readonly size: number;
  readonly entries: number;
}

/** roundtrip の結果(詳細設計 §3.6 の --json と同じ形)。 */
export interface RoundtripResult {
  readonly command: 'roundtrip';
  readonly input: FileSummary;
  /** path は output を省いたとき null。 */
  readonly output: { readonly path: string | null; readonly size: number };
  readonly recompress: boolean;
  readonly result: 'match' | 'mismatch';
  readonly kinds: {
    readonly nvr: KindCount;
    readonly octree: KindCount;
    readonly ply: KindCount;
    readonly copied: KindCount;
  };
  readonly mismatches: readonly Mismatch[];
  readonly verify: VerifyResult;
  readonly elapsedMs: number;
  /** process.resourceUsage().maxRSS(KiB)をバイトへ換算したもの。 */
  readonly maxRssBytes: number;
}

/** export の結果(詳細設計 §3.1)。CLI の人向けの表示はこの 3 つから組み、--json は report だけを出す。 */
export interface ExportResult {
  /** 書き出しのレポート(§3.6。<名前>.report.json と同じ値)。 */
  readonly report: ExportReport;
  /** 書いたレポートのパス。 */
  readonly reportPath: string;
  /** process.resourceUsage().maxRSS(KiB)をバイトへ換算したもの。 */
  readonly maxRssBytes: number;
}

/** 読んで作り直して書き出し、元と比べる。不一致は例外ではなく結果の値で返す。 */
export async function roundtrip(options: RoundtripOptions): Promise<RoundtripResult> {
  try {
    return await runRoundtrip(options);
  } catch (error) {
    throw toBundleEditorError(error);
  }
}

/** プロジェクトファイルに従って書き出す(01 は計画が空なので全部写す)。 */
export async function exportBundle(options: ExportOptions): Promise<ExportResult> {
  try {
    return await runExport(options);
  } catch (error) {
    throw toBundleEditorError(error);
  }
}

async function runRoundtrip(options: RoundtripOptions): Promise<RoundtripResult> {
  const started = performance.now();
  const { signal } = options;
  const recompress = options.recompress === true;
  // §5.1 の手順 1・2(ファイルを 1 つも作らない段)。
  throwIfAborted(signal);
  await assertInputFile(options.input);
  const output = options.output ?? null;
  const resolved = output === null ? null : await checkOutput({ input: options.input, output, force: options.force === true });
  const progress = new ProgressReporter(options.onProgress);

  // 手順 3: 構造を読む。
  const bundle = await Bundle.open(options.input, options.onWarning === undefined ? {} : { onWarning: options.onWarning });
  try {
    reportOpened(progress, bundle);
    return await inWorkspace(options, bundle, resolved?.path ?? null, progress, async (session) => {
      // 手順 5: 仕分け。段 3・4: 書き出しのループ。
      const plans = planEntries(bundle, 'roundtrip');
      const written = await writeEntries(session, plans, recompress);
      const closed = await session.finish();

      // 段 5: 出力を開き直して元と比べる(recompress の点群はノードの解凍後の中身で比べる)。
      const outReader = await ZipReader.open(closed.path);
      let verify: VerifyResult;
      try {
        verify = await verifyOutput(bundle.reader, outReader, {
          deferredClouds: recompress ? written.groups.map((g) => g.deferredCheck()) : [],
          ...(signal === undefined ? {} : { signal }),
          progress,
        });
      } finally {
        await outReader.close();
      }
      for (const group of written.groups) await group.release();
      // 検証を終えてから出力先へ改名する(検証の途中の中断・失敗で出力先に何も残さない。詳細設計 §5.5)。
      // 不一致は例外ではなく結果なので、不一致でも改名して出力を残す。
      await session.commit();

      // 写したエントリの不一致は段 5 で見つかったもの(中身が食い違ったもの)を数える。
      const copiedMismatches: Mismatch[] = [];
      for (const m of verify.mismatches) {
        if (m.reason === 'extra' || m.byteOffset === undefined || plans[m.index]?.kind !== 'copy') continue;
        copiedMismatches.push({ kind: 'copied', entry: m.entry, location: { byteOffset: m.byteOffset } });
      }
      const copiedTotal = written.copied;
      const mismatches = [...written.mismatches, ...copiedMismatches];
      return {
        command: 'roundtrip',
        input: { path: options.input, size: bundle.reader.fileSize, entries: bundle.reader.entries.length },
        output: { path: output, size: closed.size },
        recompress,
        result: mismatches.length === 0 && verify.mismatch === 0 ? 'match' : 'mismatch',
        kinds: {
          nvr: written.nvr,
          octree: written.octree,
          ply: written.ply,
          copied: { total: copiedTotal, match: copiedTotal - copiedMismatches.length, mismatch: copiedMismatches.length },
        },
        mismatches,
        verify,
        elapsedMs: performance.now() - started,
        maxRssBytes: process.resourceUsage().maxRSS * 1024,
      };
    });
  } finally {
    await bundle.close();
  }
}

async function runExport(options: ExportOptions): Promise<ExportResult> {
  const started = performance.now();
  const startedAt = new Date().toISOString();
  throwIfAborted(options.signal);
  // §5.1 の手順 1: 入力の bundle(省けばプロジェクトファイルの隣の記録のファイル名)とプロジェクトファイル。
  const given = options.input ?? null;
  if (given !== null) await assertInputFile(given);
  const project = await MaskProject.load(options.project);
  const input = given ?? join(dirname(options.project), project.source.fileName);
  if (given === null && !(await isFile(input))) {
    throw new BundleEditorError(ERROR_CODES.PROJECT_BUNDLE_NOT_FOUND, { path: input });
  }
  // 手順 2: 出力先(入力・プロジェクトファイルと同じなら止める)。
  const resolved = await checkOutput({ input, output: options.output, project: options.project, force: options.force === true });
  const progress = new ProgressReporter(options.onProgress);

  // 手順 3: 構造を読み、元 bundle を識別する(serial の違いはエラー、ファイル名・大きさだけの違いは警告)。
  const warnings: BundleWarning[] = [];
  const warn = (warning: BundleWarning): void => {
    warnings.push(warning);
    options.onWarning?.(warning);
  };
  const bundle = await Bundle.open(input, { onWarning: warn });
  try {
    const source = project.source;
    if (source.serial !== bundle.site.serial) {
      throw new BundleEditorError(ERROR_CODES.PROJECT_SOURCE_MISMATCH, { expected: source.serial, actual: bundle.site.serial });
    }
    if (source.fileName !== basename(input)) {
      warn({ code: WARNING_CODES.PROJECT_SOURCE_NAME_DIFFERS, params: { expected: source.fileName, actual: basename(input) } });
    }
    if (source.size !== bundle.reader.fileSize) {
      warn({ code: WARNING_CODES.PROJECT_SOURCE_SIZE_DIFFERS, params: { expected: source.size, actual: bundle.reader.fileSize } });
    }
    reportOpened(progress, bundle);
    // TODO(C): マスクの計画(mask/plan.ts の planMask)・平均色の集計・マスクの仕事の配り方・レポートの書き先の検査(§4.18)と
    // 一時ファイル経由の改名(§5.8・§5.5)・書き終えた後の警告(§3.3)は未実装。今は計画が空のときの流れ(全部写して空のレポートを書く)だけ。
    const reportPath = reportPathFor(options.output);
    return await inWorkspace(options, bundle, resolved.path, progress, async (session) => {
      const plans = planEntries(bundle, 'export');
      await writeEntries(session, plans, false);
      const closed = await session.finish();
      await session.commit();
      const report: ExportReport = {
        version: 1,
        source: { fileName: basename(input), size: bundle.reader.fileSize, serial: bundle.site.serial },
        project: { fileName: basename(options.project), sha256: createHash('sha256').update(await fsp.readFile(options.project)).digest('hex') },
        output: { fileName: basename(options.output), size: closed.size },
        settings: resolveExportSettings(project.data.export),
        startedAt,
        elapsedMs: performance.now() - started,
        panoramas: [],
        pointClouds: [],
        volumes: [],
        warnings,
      };
      await fsp.writeFile(reportPath, serializeReport(report));
      return { report, reportPath, maxRssBytes: process.resourceUsage().maxRSS * 1024 };
    });
  } finally {
    await bundle.close();
  }
}

/** 段 open の進捗(構造を読み終えた 1 件。entry は bundle_<serial>.json)。 */
function reportOpened(progress: ProgressReporter, bundle: Bundle): void {
  progress.begin('open', 1);
  progress.advance('open', bundle.site.entry.name);
}

/** 入力の bundle が在るファイルか確かめる(無い・ファイルでなければ INPUT_NOT_FOUND)。 */
async function assertInputFile(path: string): Promise<void> {
  let isRegular = false;
  try {
    isRegular = (await fsp.stat(path)).isFile();
  } catch (error) {
    throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path }, { cause: error });
  }
  if (!isRegular) throw new BundleEditorError(ERROR_CODES.INPUT_NOT_FOUND, { path });
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await fsp.stat(path)).isFile();
  } catch {
    return false;
  }
}

/** 書き出しの 1 回分(作業領域・一時ファイルの書き手・worker プール)。 */
interface WriteSession {
  readonly bundle: Bundle;
  readonly work: string;
  readonly writer: ZipWriter;
  readonly window: number;
  readonly signal: AbortSignal | undefined;
  readonly progress: ProgressReporter;
  /** worker プール(最初の変換の時に作る。export で計画が空なら作らない)。 */
  pool(): WorkerPool;
  /** ZipWriter を閉じる。読み直すパス(一時ファイル)と大きさを返す。改名はしない(検証の前に出力先の名前を出さないため)。 */
  finish(): Promise<{ readonly path: string; readonly size: number }>;
  /** 出力先があれば一時ファイルを出力先へ改名する(finish の後、検証を終えてから呼ぶ)。 */
  commit(): Promise<void>;
}

/**
 * 作業領域を作り、出力の一時ファイルを ZipWriter で開いて body を行う(§5.1 の手順 4)。
 * 作業領域を作った後は 1 つの try/finally で包み、finally で worker を止め、ZipWriter を破棄し、作業領域を消す(§5.5)。
 * output が null(出力を省いた roundtrip)なら一時ファイルを作業領域の中に置く。
 */
async function inWorkspace<T>(
  options: WriteOptionsBase & { readonly input?: string | null },
  bundle: Bundle,
  output: string | null,
  progress: ProgressReporter,
  body: (session: WriteSession) => Promise<T>,
): Promise<T> {
  const work = await fsp.mkdtemp(join(options.workDir ?? tmpdir(), `${WORK_DIR_PREFIX}${process.pid}-`));
  let pool: WorkerPool | null = null;
  let writer: ZipWriter | null = null;
  let renamed = false;
  try {
    const tempPath = tempSiblingPath(output ?? join(work, basename(bundle.path)), '.partial');
    writer = await ZipWriter.create(tempPath, { comment: bundle.reader.comment });
    const opened = writer;
    const jobs = options.jobs ?? defaultJobs();
    return await body({
      bundle,
      work,
      writer: opened,
      window: jobs * 2,
      signal: options.signal,
      progress,
      pool: () => (pool ??= createPool(options.pool, jobs)),
      finish: async () => {
        const { size } = await opened.close();
        return { path: tempPath, size };
      },
      commit: async () => {
        if (output === null) return;
        await fsp.rename(tempPath, output);
        renamed = true;
      },
    });
  } finally {
    // 後片付けの失敗で元の例外を隠さない(作業領域の削除は最後に必ず試みる)。
    await (pool as WorkerPool | null)?.close().catch(() => undefined);
    if (!renamed) await (writer as ZipWriter | null)?.abort().catch(() => undefined);
    await fsp.rm(work, { recursive: true, force: true });
  }
}

function createPool(option: PoolOption | undefined, jobs: number): WorkerPool {
  if (option === 'inline') return new InlinePool();
  if (option === undefined || option === 'thread') return new ThreadPool(jobs);
  return option;
}

interface MutableCount {
  total: number;
  match: number;
  mismatch: number;
}

interface WrittenEntries {
  readonly nvr: KindCount;
  readonly octree: KindCount;
  readonly ply: KindCount;
  /** 写したエントリ(計画が copy のもの)の数。 */
  readonly copied: number;
  readonly mismatches: readonly Mismatch[];
  /** 処理した点群のまとまり(recompress の検証で使い、終わったら release する)。 */
  readonly groups: readonly CloudGroupOutcome[];
}

/** 先読みで配った仕事の結果を待つ形。 */
type TransformPlan = Extract<EntryPlan, { readonly kind: 'nvr' | 'ply' }>;

/**
 * 書き出しのループ(§5.2)。エントリを元の順に 1 つずつ書く。先読みの窓の中の nvr・PLY は解凍して読んだバイト列を仕事として先に配る。
 * 先読みは、まだ処理していない点群のまとまりの最初のエントリの手前で止める(まとまりのノードの仕事に窓を空けるため)。
 */
async function writeEntries(session: WriteSession, plans: readonly EntryPlan[], recompress: boolean): Promise<WrittenEntries> {
  const { bundle, writer, signal, progress } = session;
  const reader = bundle.reader;
  const nvr: MutableCount = { total: 0, match: 0, mismatch: 0 };
  const ply: MutableCount = { total: 0, match: 0, mismatch: 0 };
  const octree: MutableCount = { total: 0, match: 0, mismatch: 0 };
  let copied = 0;
  const mismatches: Mismatch[] = [];

  // 段の総数: transform は変換の単位(パノラマの nvr・八分木のノード・PLY)、write はエントリ数(§3.4)。
  progress.begin('transform', await countTransformUnits(bundle, plans));
  progress.begin('write', plans.length);

  /** 先読みで配った仕事(エントリの番号 → 結果)。結果を使うまで窓を占める。 */
  const pending = new Map<number, Promise<TaskResult>>();
  let next = 0;
  /** 処理したまとまり(データセットの位置 → 結果と書き終えたエントリの数)。 */
  const groups = new Map<number, { readonly outcome: CloudGroupOutcome; written: number }>();

  const submit = async (plan: TransformPlan): Promise<void> => {
    throwIfAborted(signal);
    const bytes = await reader.readBuffer(plan.entry);
    const task: Task =
      plan.kind === 'nvr'
        ? { kind: 'nvr', entry: plan.entry.name, format: datasetOf(bundle, plan.dataset).panoramaFormat, bytes }
        : { kind: 'ply', entry: plan.entry.name, bytes };
    const result = session.pool().run(task, transferListOf(bytes));
    result.catch(() => undefined);
    pending.set(plan.entry.index, result);
  };
  const prefetch = async (): Promise<void> => {
    while (next < plans.length && pending.size < session.window) {
      const plan = plans[next] as EntryPlan;
      if (plan.kind === 'cloud' && !groups.has(plan.dataset)) return;
      if (plan.kind === 'nvr' || plan.kind === 'ply') await submit(plan);
      next++;
    }
  };

  for (const plan of plans) {
    throwIfAborted(signal);
    await prefetch();
    const meta = plan.entry;
    switch (plan.kind) {
      case 'copy':
        await writer.copyEntry(meta, await reader.openRawStream(meta));
        copied++;
        break;
      case 'nvr':
      case 'ply': {
        if (!pending.has(meta.index)) await submit(plan);
        const result = (await awaitUnlessAborted(pending.get(meta.index) as Promise<TaskResult>, signal)) as NvrTaskResult | PlyTaskResult;
        pending.delete(meta.index);
        progress.advance('transform', meta.name);
        const count = plan.kind === 'nvr' ? nvr : ply;
        count.total++;
        if (result.match) {
          count.match++;
          await writer.copyEntry(meta, await reader.openRawStream(meta));
        } else {
          count.mismatch++;
          mismatches.push(
            result.kind === 'nvr'
              ? { kind: 'nvr', entry: meta.name, location: result.location }
              : { kind: 'ply', entry: meta.name, location: result.location },
          );
          await writer.addDeflated(meta, bufferOf(result.rebuilt));
        }
        break;
      }
      case 'cloud': {
        let group = groups.get(plan.dataset);
        if (group === undefined) {
          // まとまりの最初のエントリの番に §5.3 を行う(先読みはここで止めてあるので、窓はまとまりが使える)。
          const outcome = await processCloudGroup({
            bundle,
            dataset: plan.dataset,
            workRoot: session.work,
            pool: session.pool(),
            window: session.window,
            recompress,
            ...(signal === undefined ? {} : { signal }),
            progress,
          });
          group = { outcome, written: 0 };
          groups.set(plan.dataset, group);
          octree.total += outcome.counts.total;
          octree.match += outcome.counts.match;
          octree.mismatch += outcome.counts.mismatch;
          mismatches.push(...outcome.mismatches);
        }
        await writeCloudEntry(writer, reader, meta, plan.role, group.outcome);
        group.written++;
        // 3 エントリを書き終えたら作業フォルダを消す(recompress は段 5 で比べ終えるまで残す)。
        if (group.written === 3 && !recompress) await group.outcome.release();
        break;
      }
    }
    progress.advance('write', meta.name);
  }
  return { nvr, octree, ply, copied, mismatches, groups: [...groups.values()].map((g) => g.outcome) };
}

/** 点群のまとまりの 1 エントリを書く。一致なら元の圧縮済みのバイト列を写し、違えば deflate で書く。 */
async function writeCloudEntry(
  writer: ZipWriter,
  reader: ZipReader,
  meta: ZipEntry,
  role: Extract<EntryPlan, { readonly kind: 'cloud' }>['role'],
  outcome: CloudGroupOutcome,
): Promise<void> {
  if (outcome.same[role]) {
    await writer.copyEntry(meta, await reader.openRawStream(meta));
    return;
  }
  switch (role) {
    case 'metadata':
      await writer.addDeflated(meta, Buffer.from(outcome.metadataText, 'utf8'));
      return;
    case 'hierarchy':
      await writer.addDeflated(meta, outcome.hierarchy);
      return;
    case 'octree':
      // 詰め直した octree.bin は作業領域の一時ファイル。大きさが分かっているので ZIP64 の予約の判断に渡す。
      await writer.addDeflated(meta, createReadStream(outcome.octreePath), outcome.octreeSize);
      return;
  }
}

/** 変換の単位の数(パノラマの nvr・PLY と、点群のまとまりの実ノード)。実ノードは hierarchy.bin を解析して数える。 */
async function countTransformUnits(bundle: Bundle, plans: readonly EntryPlan[]): Promise<number> {
  let units = 0;
  const clouds = new Set<number>();
  for (const plan of plans) {
    if (plan.kind === 'nvr' || plan.kind === 'ply') units++;
    else if (plan.kind === 'cloud') clouds.add(plan.dataset);
  }
  for (const dataset of clouds) {
    const cloud = datasetOf(bundle, dataset).cloud;
    if (cloud === null) continue;
    const metadata = parsePotreeMetadata((await bundle.reader.readBuffer(cloud.metadata)).toString('utf8'));
    try {
      units += parseHierarchy(await bundle.reader.readBuffer(cloud.hierarchy), metadata.firstChunkSize).nodes.length;
    } catch (error) {
      throw withCloudEntry(error, cloud.hierarchy.name);
    }
  }
  return units;
}

function datasetOf(bundle: Bundle, position: number): Bundle['datasets'][number] {
  const ds = bundle.datasets[position];
  if (ds === undefined) throw new BundleEditorError(ERROR_CODES.INTERNAL, { message: `データセットの位置が範囲外: ${position}` });
  return ds;
}

/** 受け取ったバイト列を写さずに Buffer として見る。 */
function bufferOf(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** 所有権を移せるのは ArrayBuffer を丸ごと占めるバイト列だけ(Node の共有プールの切れ端は移さない)。 */
function transferListOf(bytes: Buffer): ArrayBuffer[] {
  const buffer = bytes.buffer;
  return bytes.byteOffset === 0 && bytes.byteLength === buffer.byteLength && buffer instanceof ArrayBuffer ? [buffer] : [];
}

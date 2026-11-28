// 書き出しの流れ(詳細設計 §4.8・§5.1〜§5.5・§5.8)。roundtrip と export が共通に使う。
// 出力先の検査(§4.10)は書き出しの関数が自分で行う。作業領域を作った後の本体は 1 つの try/finally で包む。
import { createHash } from 'node:crypto';
import { createReadStream, promises as fsp, readFileSync } from 'node:fs';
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
import { planMask, type CloudPlan, type MaskPlan, type PanoramaPlan, type PlyPlan } from '../mask/plan.ts';
import {
  buildReport,
  maskWarnings,
  reportPathFor,
  serializeReport,
  type CloudResult,
  type MaskResults,
  type PanoramaResult,
  type PlyResult,
} from '../mask/report.ts';
import { loadSharp } from '../mask/tile-blur.ts';
import type { ExportReport, VolumeColors, VolumePaints } from '../mask/types.ts';
import { MaskProject } from '../project/mask-project.ts';
import { InlinePool, ThreadPool, type WorkerPool } from '../workers/pool.ts';
import type { NvrMaskTaskResult, NvrTaskResult, PlyMaskTaskResult, PlyTaskResult, Task, TaskResult } from '../workers/tasks.ts';
import { ZipReader, type ZipEntry } from '../zip/reader.ts';
import { ZipWriter } from '../zip/writer.ts';
import {
  aggregateCloudColors,
  awaitUnlessAborted,
  processCloudGroup,
  processMaskedCloudGroup,
  withCloudEntry,
  type CloudGroupOutcome,
  type MaskedCloudGroupOutcome,
} from './cloud-group.ts';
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
  /**
   * 出力の bundle・レポートを一時ファイルから改名した直後に呼ぶ(任意。詳細設計 §3.12。CLI の --progress-json の renamed の行の出どころ)。
   * 呼ぶのは改名の後なので、読み手は知らされたパスを中止・異常終了の後片付けで消せる。
   */
  readonly onCommitted?: (event: CommittedEvent) => void;
}

/** 改名した出力 1 つ。 */
export interface CommittedEvent {
  readonly kind: 'bundle' | 'report';
  readonly path: string;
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
  /** 最大 RSS のバイト数(peakRssBytes。詳細設計 §3.6)。 */
  readonly maxRssBytes: number;
}

/** export の結果(詳細設計 §3.1)。CLI の人向けの表示はこの 3 つから組み、--json は report だけを出す。 */
export interface ExportResult {
  /** 書き出しのレポート(§3.6。<名前>.report.json と同じ値)。 */
  readonly report: ExportReport;
  /** 書いたレポートのパス。 */
  readonly reportPath: string;
  /** 最大 RSS のバイト数(peakRssBytes。詳細設計 §3.6)。 */
  readonly maxRssBytes: number;
}

/** peakRssBytes が読む口(試験で差し替える)。 */
export interface PeakRssSource {
  readonly platform: NodeJS.Platform;
  /** /proc/self/status の中身。 */
  readonly readStatus: () => string;
  /** process.resourceUsage().maxRSS(KiB)。 */
  readonly maxRssKiB: () => number;
}

const processPeakRssSource: PeakRssSource = {
  platform: process.platform,
  readStatus: () => readFileSync('/proc/self/status', 'utf8'),
  maxRssKiB: () => process.resourceUsage().maxRSS,
};

/**
 * 最大 RSS のバイト数(詳細設計 §3.6)。Linux では /proc/self/status の VmHWM(今のアドレス空間の最大常駐量)を読む。
 * Linux の maxRSS(ru_maxrss)は exec をまたいで、起動した親(fork して exec した元)の最大常駐量まで引き継ぐため使わない。
 * Linux でない・読めない・VmHWM の行が無いときは maxRSS に戻る。
 */
export function peakRssBytes(source: PeakRssSource = processPeakRssSource): number {
  if (source.platform === 'linux') {
    try {
      const match = /^VmHWM:\s+(\d+)\s+kB$/m.exec(source.readStatus());
      if (match !== null) return Number(match[1]) * 1024;
    } catch {
      // 読めなければ maxRSS に戻る。
    }
  }
  return source.maxRssKiB() * 1024;
}

/** 読んで作り直して書き出し、元と比べる。不一致は例外ではなく結果の値で返す。 */
export async function roundtrip(options: RoundtripOptions): Promise<RoundtripResult> {
  try {
    return await runRoundtrip(options);
  } catch (error) {
    throw toBundleEditorError(error);
  }
}

/** プロジェクトファイルに従ってマスクを当てて書き出し、レポートを書く(詳細設計 §5.8)。 */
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
        maxRssBytes: peakRssBytes(),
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
  // 手順 2: 出力先(入力・プロジェクトファイルと同じなら止める)、続けてレポートの書き先を同じ判定に掛ける(§4.18)。
  const force = options.force === true;
  const resolved = await checkOutput({ input, output: options.output, project: options.project, force });
  const reportPath = (await checkOutput({ input, output: reportPathFor(options.output), project: options.project, force })).path;
  const progress = new ProgressReporter(options.onProgress);

  // 手順 3: 構造を読み、元 bundle を識別する(serial の違いはエラー、ファイル名・大きさだけの違いは警告)。
  const warnings: BundleWarning[] = [];
  const warn = (warning: BundleWarning): void => {
    warnings.push(warning);
    options.onWarning?.(warning);
  };
  // 版 1 のプロジェクトを読み替えたら知らせる(§5.8 の手順 1・§2.6)。
  if (project.migration !== null) warn({ code: WARNING_CODES.PROJECT_LEGACY_MIGRATED, params: { volumes: project.migration.volumes, masks2d: project.migration.masks2d } });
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
    // §5.8 の手順 2: 計画(誤りはすべて作業領域を作る前に出る)。ボリュームも 2D マスクも無ければ空の計画で、全部写す。
    const plan = await planMask(bundle, project.data, warn);
    const projectSha256 = createHash('sha256').update(await fsp.readFile(options.project)).digest('hex');
    // sharp は主スレッドでもプールより前に読み込む(ネイティブの共有ライブラリを worker より先に載せる。§4.16)。
    if (plan.panoramas.length > 0) await loadSharp();

    let reportTemp: string | null = null;
    try {
      return await inWorkspace(options, bundle, resolved.path, progress, async (session) => {
        // 手順 3: 色の集計(要らなければプールを作らず、塗り方だけを決める。ボクセルが上限を超えたらここで止まる。§5.10)。
        const { paints, colors, points } = await aggregateCloudColors({
          bundle,
          plan,
          pool: session.pool,
          window: session.window,
          ...(session.signal === undefined ? {} : { signal: session.signal }),
          progress,
        });
        // 手順 4: 書き出しのループ。
        const results = { ...(await writeMaskEntries(session, plan, paints, colors)), points };
        // 手順 5: 閉じ、書き終えた後の警告を出し、レポートを一時ファイルに書いて fsync する。
        const closed = await session.finish();
        for (const warning of maskWarnings(plan, results)) warn(warning);
        // 注記はレポートにだけ載せ、onWarning を通さない(§4.75.3)。CLI は完了の表示の末尾、アプリは完了の行で知らせる。
        if (bundle.kind === 'nvd') warnings.push({ code: WARNING_CODES.NVD_TOP_IMAGES_COPIED, params: {} });
        const report = buildReport({
          source: { fileName: basename(input), size: bundle.reader.fileSize, serial: bundle.site.serial },
          project: { fileName: basename(options.project), sha256: projectSha256 },
          output: { fileName: basename(options.output), size: closed.size },
          startedAt,
          elapsedMs: performance.now() - started,
          plan,
          results,
          warnings,
        });
        reportTemp = tempSiblingPath(reportPath, '.partial');
        await writeSynced(reportTemp, serializeReport(report));
        // 手順 6: bundle を改名し、続けてレポートを改名する。レポートの改名に失敗したら改名した bundle を消す(§5.5)。
        await session.commit();
        options.onCommitted?.({ kind: 'bundle', path: resolved.path });
        try {
          await fsp.rename(reportTemp, reportPath);
        } catch (error) {
          await fsp.rm(resolved.path, { force: true }).catch(() => undefined);
          throw error;
        }
        reportTemp = null;
        options.onCommitted?.({ kind: 'report', path: reportPath });
        return { report, reportPath, maxRssBytes: peakRssBytes() };
      });
    } finally {
      if (reportTemp !== null) await fsp.rm(reportTemp, { force: true }).catch(() => undefined);
    }
  } finally {
    await bundle.close();
  }
}

/** 中身を書いて fsync してから閉じる(出力先の名前は完成して fsync した一時ファイルの改名でしか現れない。§2.7)。 */
async function writeSynced(path: string, text: string): Promise<void> {
  const handle = await fsp.open(path, 'wx');
  try {
    await handle.writeFile(text, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/** 書き終えた結果のバイト列の代わりに置く空のバイト列(変えたことの印は残す)。 */
const RELEASED_BYTES = new Uint8Array(0);

/** 先読みで配ったマスクの仕事(パノラマの nvrMask・PLY の plyMask)。 */
type MaskTransformPlan = Extract<EntryPlan, { readonly kind: 'nvr' | 'ply' }>;

/**
 * マスクを当てる書き出しのループ(§5.8 の手順 4)。エントリを元の順に 1 つずつ書く。nvr は nvrMask、点群のまとまりは候補ノードにだけ octreeNodeMask
 * (cloud-group.ts の processMaskedCloudGroup)、PLY は plyMask を配り、変えなかったエントリは元の圧縮済みのバイト列を写す。
 * 先読みは roundtrip の writeEntries と同じく、まだ処理していない点群のまとまりの最初のエントリの手前で止める。
 */
async function writeMaskEntries(session: WriteSession, plan: MaskPlan, paints: VolumePaints, colors: VolumeColors): Promise<MaskResults> {
  const { bundle, writer, signal, progress } = session;
  const reader = bundle.reader;
  const plans = planEntries(bundle, 'export', plan);
  const panoramaOf = new Map(plan.panoramas.map((p) => [p.entryIndex, p] as const));
  const plyOf = new Map(plan.plys.map((p) => [p.entryIndex, p] as const));
  const cloudOf = new Map(plan.clouds.map((c) => [c.dataset, c] as const));

  // 段の総数: transform は開くパノラマ・候補ノード・処理する PLY の数、write はエントリ数(§3.4)。
  progress.begin('transform', plan.panoramas.length + plan.clouds.reduce((n, c) => n + c.candidates.length, 0) + plan.plys.length);
  progress.begin('write', plans.length);

  const panoramas: PanoramaResult[] = [];
  const clouds: CloudResult[] = [];
  const plys: PlyResult[] = [];
  const pending = new Map<number, Promise<TaskResult>>();
  let next = 0;
  const groups = new Map<number, { readonly outcome: MaskedCloudGroupOutcome; written: number }>();

  const submit = async (entryPlan: MaskTransformPlan): Promise<void> => {
    throwIfAborted(signal);
    const index = entryPlan.entry.index;
    const bytes = await reader.readBuffer(entryPlan.entry);
    let task: Task;
    if (entryPlan.kind === 'nvr') {
      task = { kind: 'nvrMask', job: (panoramaOf.get(index) as PanoramaPlan).job, bytes };
    } else {
      task = { kind: 'plyMask', entry: entryPlan.entry.name, bytes, context: (plyOf.get(index) as PlyPlan).context, paints };
    }
    const result = session.pool().run(task, transferListOf(bytes));
    result.catch(() => undefined);
    pending.set(index, result);
  };
  const prefetch = async (): Promise<void> => {
    while (next < plans.length && pending.size < session.window) {
      const p = plans[next] as EntryPlan;
      if (p.kind === 'cloud' && !groups.has(p.dataset)) return;
      if (p.kind === 'nvr' || p.kind === 'ply') await submit(p);
      next++;
    }
  };

  for (const entryPlan of plans) {
    throwIfAborted(signal);
    await prefetch();
    const meta = entryPlan.entry;
    switch (entryPlan.kind) {
      case 'copy':
        await writer.copyEntry(meta, await reader.openRawStream(meta));
        break;
      case 'nvr':
      case 'ply': {
        if (!pending.has(meta.index)) await submit(entryPlan);
        const result = (await awaitUnlessAborted(pending.get(meta.index) as Promise<TaskResult>, signal)) as NvrMaskTaskResult | PlyMaskTaskResult;
        pending.delete(meta.index);
        progress.advance('transform', meta.name);
        // レポートのために残す結果からは書き直したバイト列を外す(レポートが使うのは変えたかどうか・当たり・タイル・数だけ。
        // 持ち続けると変えた nvr・PLY の全部が書き終えるまで主スレッドに溜まる。詳細設計 §4.19)。
        let changed: Uint8Array | null;
        if (result.kind === 'nvrMask') {
          panoramas.push({ plan: panoramaOf.get(meta.index) as PanoramaPlan, outcome: result.changed ? { ...result, bytes: RELEASED_BYTES } : result });
          changed = result.changed ? result.bytes : null;
        } else {
          const ply = plyOf.get(meta.index) as PlyPlan;
          plys.push({ dataset: ply.dataset, folder: ply.folder, outcome: result.bytes === null ? result : { ...result, bytes: RELEASED_BYTES } });
          changed = result.bytes;
        }
        if (changed === null) await writer.copyEntry(meta, await reader.openRawStream(meta));
        else await writer.addDeflated(meta, bufferOf(changed));
        break;
      }
      case 'cloud': {
        let group = groups.get(entryPlan.dataset);
        if (group === undefined) {
          // まとまりの最初のエントリの番に処理する(先読みはここで止めてあるので、窓はまとまりが使える)。
          const cloud = cloudOf.get(entryPlan.dataset) as CloudPlan;
          const outcome = await processMaskedCloudGroup({
            bundle,
            plan: cloud,
            paints,
            workRoot: session.work,
            pool: session.pool(),
            window: session.window,
            ...(signal === undefined ? {} : { signal }),
            progress,
          });
          group = { outcome, written: 0 };
          groups.set(entryPlan.dataset, group);
          clouds.push({ dataset: cloud.dataset, folder: cloud.folder, nodes: outcome.nodes, counts: outcome.counts });
        }
        await writeCloudEntry(writer, reader, meta, entryPlan.role, group.outcome);
        group.written++;
        if (group.written === 3) await group.outcome.release();
        break;
      }
    }
    progress.advance('write', meta.name);
  }
  return { panoramas, clouds, plys, colors };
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
  outcome: Pick<CloudGroupOutcome, 'same' | 'metadataText' | 'hierarchy' | 'octreePath' | 'octreeSize'>,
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

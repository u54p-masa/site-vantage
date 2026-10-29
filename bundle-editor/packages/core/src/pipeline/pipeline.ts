// 書き出しの流れ(詳細設計 §4.8・§5.1〜§5.5)。roundtrip と export が共通に使う。
// 出力先の検査(§4.10)は書き出しの関数が自分で行う。作業領域を作った後の本体は 1 つの try/finally で包む。
import type { BundleWarning, WarningListener } from '../errors.ts';
import type { WorkerPool } from '../workers/pool.ts';
import type { Mismatch } from './compare.ts';
import type { ProgressListener } from './progress.ts';
import type { VerifyResult } from './verify.ts';

/** 作業領域の名前の先頭(--work-dir の下に 1 つ作る)。 */
export const WORK_DIR_PREFIX = 'bundle-editor-';

/** pool の指定。'thread'(既定)は ThreadPool、'inline' は試験用の InlinePool。WorkerPool を渡せばそれを使う(試験用)。 */
export type PoolOption = 'thread' | 'inline' | WorkerPool;

export interface WriteOptionsBase {
  /** 作業領域の置き場(既定は OS の一時フォルダ)。 */
  readonly workDir?: string;
  /** worker の数(既定は os.availableParallelism() − 1、最小 1)。 */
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

/** export の結果(詳細設計 §3.6)。 */
export interface ExportResult {
  readonly command: 'export';
  readonly input: FileSummary;
  /** プロジェクトファイルのパス。 */
  readonly project: string;
  readonly output: { readonly path: string; readonly size: number };
  /** 写したエントリの数と、各種の変換の件数。 */
  readonly kinds: {
    readonly copied: number;
    readonly nvr: number;
    readonly octree: number;
    readonly ply: number;
  };
  readonly elapsedMs: number;
  readonly warnings: readonly BundleWarning[];
}

/** 読んで作り直して書き出し、元と比べる。不一致は例外ではなく結果の値で返す。 */
export async function roundtrip(options: RoundtripOptions): Promise<RoundtripResult> {
  throw new Error('未実装: roundtrip');
}

/** プロジェクトファイルに従って書き出す(01 は計画が空なので全部写す)。 */
export async function exportBundle(options: ExportOptions): Promise<ExportResult> {
  throw new Error('未実装: exportBundle');
}

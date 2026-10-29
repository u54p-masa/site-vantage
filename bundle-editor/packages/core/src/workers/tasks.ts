// worker の仕事(詳細設計 §4.9)。ThreadPool の worker と InlinePool の主スレッドが同じ関数を呼ぶ。
// 01 は「作り直して元と比べる」方式だけを実装し、仕事の型に編集の指定を足す余地を残す。
import type { NvrMismatchLocation, OctreeMismatchLocation, PlyMismatchLocation } from '../pipeline/compare.ts';
import type { PotreeAttribute } from '../potree/node-codec.ts';

/** nvr: 元の nvr のバイト列を渡して所有権を移す。worker が解析・検査・梱包・比較を行う。 */
export interface NvrTask {
  readonly kind: 'nvr';
  /** エラーの params に入れるエントリ名。 */
  readonly entry: string;
  /** データセットの panoramaFormat(未知の型は NVR_TYPE)。 */
  readonly format: string;
  readonly bytes: Uint8Array;
}

/** octreeNode: worker が作業領域の octree.bin を自分で位置を指定して読み、解凍・復号・再符号化・比較を行う。 */
export interface OctreeNodeTask {
  readonly kind: 'octreeNode';
  readonly entry: string;
  readonly octreePath: string;
  readonly node: string;
  readonly offset: number;
  readonly size: number;
  readonly pointCount: number;
  readonly attributes: readonly PotreeAttribute[];
  /** true なら一致しても Brotli で圧縮し直したバイト列を返す。 */
  readonly recompress: boolean;
}

/** ply: 元の PLY のバイト列を渡す。 */
export interface PlyTask {
  readonly kind: 'ply';
  readonly entry: string;
  readonly bytes: Uint8Array;
}

/** 試験用: worker を process.exit(code) で終わらせる(ThreadPool の異常終了の扱いを確かめる)。 */
export interface ExitTask {
  readonly kind: 'exit';
  readonly code: number;
}

export type Task = NvrTask | OctreeNodeTask | PlyTask | ExitTask;

export type NvrTaskResult =
  | { readonly kind: 'nvr'; readonly match: true; readonly entryCount: number }
  | {
      readonly kind: 'nvr';
      readonly match: false;
      readonly entryCount: number;
      /** 作り直したバイト列(deflate で書く)。 */
      readonly rebuilt: Uint8Array;
      readonly location: NvrMismatchLocation;
    };

export interface OctreeNodeTaskResult {
  readonly kind: 'octreeNode';
  readonly node: string;
  /** 解凍後の中身が元と一致したか。 */
  readonly match: boolean;
  readonly location: OctreeMismatchLocation | null;
  /** 新しい圧縮済みのバイト列が要るとき(不一致か recompress)だけ。要らなければ null(元のまま写す)。 */
  readonly compressed: Uint8Array | null;
  readonly pointCount: number;
}

export type PlyTaskResult =
  | { readonly kind: 'ply'; readonly match: true }
  | { readonly kind: 'ply'; readonly match: false; readonly rebuilt: Uint8Array; readonly location: PlyMismatchLocation };

export type TaskResult = NvrTaskResult | OctreeNodeTaskResult | PlyTaskResult;

/** 仕事の種類から結果の型を引く。 */
export type TaskResultOf<T extends Task> = T extends NvrTask
  ? NvrTaskResult
  : T extends OctreeNodeTask
    ? OctreeNodeTaskResult
    : T extends PlyTask
      ? PlyTaskResult
      : never;

export async function runNvrTask(task: NvrTask): Promise<NvrTaskResult> {
  throw new Error('未実装: runNvrTask');
}

export async function runOctreeNodeTask(task: OctreeNodeTask): Promise<OctreeNodeTaskResult> {
  throw new Error('未実装: runOctreeNodeTask');
}

export async function runPlyTask(task: PlyTask): Promise<PlyTaskResult> {
  throw new Error('未実装: runPlyTask');
}

/** 仕事の種類で振り分ける。exit は worker の入口だけが扱う(ここに来たら RangeError)。 */
export async function runTask(task: Task): Promise<TaskResult> {
  throw new Error('未実装: runTask');
}

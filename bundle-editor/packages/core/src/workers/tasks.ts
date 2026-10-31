// worker の仕事(詳細設計 §4.9・§4.19)。ThreadPool の worker と InlinePool の主スレッドが同じ関数を呼ぶ。
// 「作り直して元と比べる」方式(nvr・octreeNode・ply)と、マスクの適用の「編集を当てる」方式(nvrMask・octreeNodeMask・octreeNodeCollect・plyMask)。
// マスクの仕事の中身は mask/pano-mask.ts・mask/cloud-mask.ts が持ち、ここは受け渡しと範囲の読み出しだけを行う。
import { open } from 'node:fs/promises';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import { collectOctreeNode, collectPly, maskOctreeNode, maskPly } from '../mask/cloud-mask.ts';
import { maskPanorama } from '../mask/pano-mask.ts';
import type {
  CollectTarget,
  MaskVolumesContext,
  OctreeNodeCollectOutcome,
  OctreeNodeInput,
  OctreeNodeMaskOutcome,
  PanoMaskJob,
  PanoMaskOutcome,
  PlyCollectOutcome,
  PlyMaskOutcome,
  VolumePaints,
} from '../mask/types.ts';
import { NvrArchive } from '../nvr/nvr-archive.ts';
import {
  compareNode,
  compareNvr,
  comparePly,
  type NvrMismatchLocation,
  type OctreeMismatchLocation,
  type PlyMismatchLocation,
} from '../pipeline/compare.ts';
import { PlyCloud } from '../ply/ply-cloud.ts';
import { compressNode, decodeNode, decompressNode, encodeNode, type PotreeAttribute } from '../potree/node-codec.ts';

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

/** nvrMask: nvr のバイト列(所有権を移す)と、計画が作ったパノラマ 1 枚の値(§4.19)。 */
export interface NvrMaskTask {
  readonly kind: 'nvrMask';
  readonly job: PanoMaskJob;
  readonly bytes: Uint8Array;
}

/** octreeNodeMask: octreeNode と同じく作業領域の octree.bin を自分で読む。加えて判定の値と塗り方(§4.19)。 */
export interface OctreeNodeMaskTask extends OctreeNodeInput {
  readonly kind: 'octreeNodeMask';
  readonly octreePath: string;
  readonly offset: number;
  readonly size: number;
  /** ボリュームごとの塗り方(context.volumes と同じ並び。ボクセルの色の表は SharedArrayBuffer の上で写さずに渡る)。 */
  readonly paints: VolumePaints;
}

/**
 * octreeNodeCollect: 主スレッドが取り出した候補ノードの圧縮済みのバイト列(所有権を移す)と、集計の対象のボリューム
 * (context.volumes。平均色のものとボクセルのもの)とその格子(targets。§4.19・§5.10)。
 */
export interface OctreeNodeCollectTask extends OctreeNodeInput {
  readonly kind: 'octreeNodeCollect';
  readonly compressed: Uint8Array;
  readonly targets: readonly CollectTarget[];
}

/** plyCollect: PLY のバイト列・site_transform・ボクセルのボリューム(context.volumes)とその格子(targets。§4.19・§5.10)。 */
export interface PlyCollectTask {
  readonly kind: 'plyCollect';
  readonly entry: string;
  readonly bytes: Uint8Array;
  readonly context: MaskVolumesContext;
  readonly targets: readonly CollectTarget[];
}

/** plyMask: PLY のバイト列・判定の値と塗り方(§4.19)。 */
export interface PlyMaskTask {
  readonly kind: 'plyMask';
  readonly entry: string;
  readonly bytes: Uint8Array;
  readonly context: MaskVolumesContext;
  readonly paints: VolumePaints;
}

export type Task =
  | NvrTask
  | OctreeNodeTask
  | PlyTask
  | NvrMaskTask
  | OctreeNodeMaskTask
  | OctreeNodeCollectTask
  | PlyCollectTask
  | PlyMaskTask
  | ExitTask;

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

export type NvrMaskTaskResult = { readonly kind: 'nvrMask' } & PanoMaskOutcome;
export type OctreeNodeMaskTaskResult = { readonly kind: 'octreeNodeMask'; readonly node: string } & OctreeNodeMaskOutcome;
export type OctreeNodeCollectTaskResult = { readonly kind: 'octreeNodeCollect'; readonly node: string } & OctreeNodeCollectOutcome;
export type PlyCollectTaskResult = { readonly kind: 'plyCollect' } & PlyCollectOutcome;
export type PlyMaskTaskResult = { readonly kind: 'plyMask' } & PlyMaskOutcome;

export type TaskResult =
  | NvrTaskResult
  | OctreeNodeTaskResult
  | PlyTaskResult
  | NvrMaskTaskResult
  | OctreeNodeMaskTaskResult
  | OctreeNodeCollectTaskResult
  | PlyCollectTaskResult
  | PlyMaskTaskResult;

/** 仕事の種類から結果の型を引く。 */
export type TaskResultOf<T extends Task> = T extends NvrTask
  ? NvrTaskResult
  : T extends OctreeNodeTask
    ? OctreeNodeTaskResult
    : T extends PlyTask
      ? PlyTaskResult
      : T extends NvrMaskTask
        ? NvrMaskTaskResult
        : T extends OctreeNodeMaskTask
          ? OctreeNodeMaskTaskResult
          : T extends OctreeNodeCollectTask
            ? OctreeNodeCollectTaskResult
            : T extends PlyCollectTask
              ? PlyCollectTaskResult
              : T extends PlyMaskTask
                ? PlyMaskTaskResult
                : never;

/** 受け取ったバイト列を写さずに Buffer として見る(worker へは素の Uint8Array で届く)。 */
function bufferOf(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** nvr を解析・検査して梱包し直し、元と比べる。一致なら件数だけ、違えば作り直したバイト列と箇所を返す。 */
export async function runNvrTask(task: NvrTask): Promise<NvrTaskResult> {
  const original = bufferOf(task.bytes);
  const archive = NvrArchive.parse(original, task.format, { entry: task.entry });
  const rebuilt = archive.pack();
  const entryCount = archive.entries.length;
  const location = compareNvr(original, rebuilt, archive.format);
  if (location === null) return { kind: 'nvr', match: true, entryCount };
  return { kind: 'nvr', match: false, entryCount, rebuilt, location };
}

/**
 * octree.bin のノードの範囲を自分で読み、解凍・復号・再符号化して解凍後の中身を元と比べる。
 * 新しい圧縮済みのバイト列は、不一致か recompress のときだけ作って返す。
 */
export async function runOctreeNodeTask(task: OctreeNodeTask): Promise<OctreeNodeTaskResult> {
  const nodeError = (cause?: unknown): BundleEditorError =>
    new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: task.entry, node: task.node }, cause === undefined ? undefined : { cause });
  const compressed = await readRange(task.octreePath, task.offset, task.size);
  // 範囲が octree.bin を超えるノードは POTREE_NODE(詳細設計 §2.4)。
  if (compressed.length !== task.size) throw nodeError();
  let raw: Buffer;
  let reencoded: Buffer;
  try {
    raw = decompressNode(compressed, task.node);
    reencoded = encodeNode(decodeNode(raw, task.attributes, task.pointCount, task.node), task.attributes);
  } catch (error) {
    // node-codec はエントリ名を知らないので、ノードの誤りにはこの仕事のエントリ名を入れ直す。
    if (error instanceof BundleEditorError && error.code === ERROR_CODES.POTREE_NODE) throw nodeError(error);
    throw error;
  }
  const location = compareNode(task.node, raw, reencoded);
  const match = location === null;
  return {
    kind: 'octreeNode',
    node: task.node,
    match,
    location,
    compressed: !match || task.recompress ? compressNode(reencoded) : null,
    pointCount: task.pointCount,
  };
}

/** PLY を解析して書き戻し、元と比べる。 */
export async function runPlyTask(task: PlyTask): Promise<PlyTaskResult> {
  const original = bufferOf(task.bytes);
  const rebuilt = PlyCloud.parse(original, { entry: task.entry }).serialize();
  const location = comparePly(original, rebuilt);
  if (location === null) return { kind: 'ply', match: true };
  return { kind: 'ply', match: false, rebuilt, location };
}

/** nvrMask(§5.9)。 */
export async function runNvrMaskTask(task: NvrMaskTask): Promise<NvrMaskTaskResult> {
  return { kind: 'nvrMask', ...(await maskPanorama(task.bytes, task.job)) };
}

/** octreeNodeMask。ノードの範囲を自分で読み(octree.bin を超えれば POTREE_NODE)、cloud-mask.ts に渡す。 */
export async function runOctreeNodeMaskTask(task: OctreeNodeMaskTask): Promise<OctreeNodeMaskTaskResult> {
  const compressed = await readRange(task.octreePath, task.offset, task.size);
  if (compressed.length !== task.size) throw new BundleEditorError(ERROR_CODES.POTREE_NODE, { entry: task.entry, node: task.node });
  return { kind: 'octreeNodeMask', node: task.node, ...maskOctreeNode(compressed, task, task.paints) };
}

/** octreeNodeCollect(§5.10)。 */
export async function runOctreeNodeCollectTask(task: OctreeNodeCollectTask): Promise<OctreeNodeCollectTaskResult> {
  return { kind: 'octreeNodeCollect', node: task.node, ...collectOctreeNode(bufferOf(task.compressed), task, task.targets) };
}

/** plyCollect(§5.10)。 */
export async function runPlyCollectTask(task: PlyCollectTask): Promise<PlyCollectTaskResult> {
  return { kind: 'plyCollect', ...collectPly(bufferOf(task.bytes), task.entry, task.context, task.targets) };
}

/** plyMask。 */
export async function runPlyMaskTask(task: PlyMaskTask): Promise<PlyMaskTaskResult> {
  return { kind: 'plyMask', ...maskPly(bufferOf(task.bytes), task.entry, task.context, task.paints) };
}

/** 仕事の種類で振り分ける。exit は worker の入口だけが扱う(ここに来たら RangeError)。 */
export async function runTask(task: Task): Promise<TaskResult> {
  switch (task.kind) {
    case 'nvr':
      return runNvrTask(task);
    case 'octreeNode':
      return runOctreeNodeTask(task);
    case 'ply':
      return runPlyTask(task);
    case 'nvrMask':
      return runNvrMaskTask(task);
    case 'octreeNodeMask':
      return runOctreeNodeMaskTask(task);
    case 'octreeNodeCollect':
      return runOctreeNodeCollectTask(task);
    case 'plyCollect':
      return runPlyCollectTask(task);
    case 'plyMask':
      return runPlyMaskTask(task);
    case 'exit':
      throw new RangeError('runTask: exit の仕事は worker の入口だけが扱う');
  }
}

/** ファイルの position から size バイトを読む。ファイルの終わりで足りなければ読めた分だけ返す。 */
async function readRange(path: string, position: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  const file = await open(path, 'r');
  try {
    let filled = 0;
    while (filled < size) {
      const { bytesRead } = await file.read(buffer, filled, size - filled, position + filled);
      if (bytesRead === 0) break;
      filled += bytesRead;
    }
    return buffer.subarray(0, filled);
  } finally {
    await file.close();
  }
}

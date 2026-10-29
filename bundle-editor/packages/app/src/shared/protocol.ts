// 読み取りプロセスの口(MessagePort。詳細設計 §3.10)。型の正はこのファイル。
import type { Box3 } from './node-box.ts';
import type { Vec3 } from './pano-geometry.ts';
import type { BundleSummary, ProtocolError } from './summary.ts';

/** 優先度の列(高い順。機能設計 §4.10)。 */
export const PRIORITIES = ['move', 'current', 'markers', 'cloudNode', 'map', 'prefetch'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const OPS = [
  'open',
  'panoLevel',
  'markers',
  'prefetch',
  'cloudPrepare',
  'cloudNode',
  'mapAssets',
  'projectProbe',
  'projectOpen',
  'projectSave',
] as const;
export type Op = (typeof OPS)[number];

/** アプリのエラーコード(params は空)。 */
export const APP_ERROR_CODES = { WORK_DIR_UNAVAILABLE: 'WORK_DIR_UNAVAILABLE', NOT_OPEN: 'NOT_OPEN' } as const;
export type AppErrorCode = keyof typeof APP_ERROR_CODES;
/** アプリの警告コード。 */
export const APP_WARNING_CODES = {
  SITE_MODEL_UNREADABLE: 'SITE_MODEL_UNREADABLE',
  MAP_UNREADABLE: 'MAP_UNREADABLE',
  CLOUD_UNREADABLE: 'CLOUD_UNREADABLE',
} as const;
export type AppWarningCode = keyof typeof APP_WARNING_CODES;

/** プロジェクトの状態(どれも隣のパスを添える)。 */
export type ProjectState =
  | { readonly kind: 'none'; readonly defaultPath: string }
  | { readonly kind: 'opened'; readonly defaultPath: string; readonly path: string; readonly value: unknown }
  | { readonly kind: 'mismatch'; readonly defaultPath: string; readonly path: string; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly defaultPath: string; readonly path: string; readonly error: ProtocolError };

export interface PanoTile {
  /** 区画の番号。 */
  readonly region: number;
  readonly mime: 'image/jpeg' | 'image/webp';
  readonly bytes: Uint8Array;
}

export interface CloudPrepared {
  /** 根の箱(データセット座標)。 */
  readonly box: Box3;
  readonly nodes: readonly { readonly name: string; readonly points: number }[];
  /** 色の倍率(1 か 256)。 */
  readonly colorDivisor: number;
}

export interface CloudNodeData {
  readonly points: number;
  /** ノードの箱の最小の角を原点にしたデータセット座標。 */
  readonly positions: Float32Array;
  /** uint8 の RGB。 */
  readonly colors: Uint8Array;
}

export interface MapAssets {
  readonly png: Uint8Array;
  readonly resolution: number;
  /** [x, y, 回転(ラジアン)]。 */
  readonly origin: Vec3;
}

/** op ごとの引数と値。 */
export interface OpTypes {
  open: { args: { readonly path: string }; value: BundleSummary };
  panoLevel: { args: { readonly pano: string; readonly level: number; readonly regions: readonly number[] | null }; value: readonly PanoTile[] };
  markers: { args: { readonly pano: string }; value: readonly string[] };
  prefetch: { args: { readonly panos: readonly string[] }; value: undefined };
  cloudPrepare: { args: { readonly dataset: number }; value: CloudPrepared };
  cloudNode: { args: { readonly dataset: number; readonly node: string }; value: CloudNodeData };
  mapAssets: { args: { readonly dataset: number }; value: MapAssets | null };
  projectProbe: { args: Record<string, never>; value: ProjectState };
  projectOpen: { args: { readonly path: string }; value: ProjectState };
  projectSave: {
    args: { readonly path: string; readonly bundlePath: string; readonly value: unknown; readonly mode: 'create' | 'overwrite' };
    value: 'saved' | 'exists';
  };
}

export interface RequestMessage<O extends Op = Op> {
  readonly t: 'req';
  readonly id: number;
  readonly op: O;
  readonly args: OpTypes[O]['args'];
  readonly priority: Priority;
}
export interface CancelMessage {
  readonly t: 'cancel';
  readonly id: number;
}
export type ToReader = RequestMessage | CancelMessage;

export type ResponseMessage =
  | { readonly t: 'res'; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly t: 'res'; readonly id: number; readonly ok: false; readonly error: ProtocolError };
export interface ProgressMessage {
  readonly t: 'progress';
  readonly id: number;
  readonly phase: string;
  readonly done: number;
  readonly total: number;
}
export interface WarningMessage {
  readonly t: 'warning';
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;
}
export type FromReader = ResponseMessage | ProgressMessage | WarningMessage;

/** メインと読み取りプロセスの間(parentPort)。init の workRoot は一時作業領域を作る親フォルダ(詳細設計 §2.10)。 */
export type HostToReader = { readonly t: 'init'; readonly workRoot?: string } | { readonly t: 'shutdown' };
export type ReaderToHost = { readonly t: 'workDir'; readonly path: string } | { readonly t: 'stopped' };

/**
 * 読み取りプロセスの一時作業領域の名前の頭(詳細設計 §2.10)。core の WORK_DIR_PREFIX に app- を続けたもの。
 * メインは core を import しないので値で持ち、読み取りプロセス側(reader/work-dir.ts)と一致することを試験で見る。
 */
export const APP_WORK_DIR_PREFIX = 'bundle-editor-app-';

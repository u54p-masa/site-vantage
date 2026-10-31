// 編集がプロセスの外と話す口のレンダラ側の形(詳細設計 §3.13・§3.14)。型の正は shared/protocol.ts(読み取りプロセスの op)と
// shared/bridge-api.ts(preload の口)で、ここはサービスが使う形にそろえて本物の口(ReaderClient のマスクの op・window.bundleEditor の書き出しの口)
// へつなぐ(readerMaskRequests)。「使えない」を返す口(unavailableEditPorts)は試験と、口の無い間の既定に使う。
import type { Mask2d, ProjectExport, Volume } from '@bundle-editor/core/geometry';
import type { BundleEditorBridge, ExportEvent as BridgeExportEvent, NodeStatus as BridgeNodeStatus } from '../../shared/bridge-api.ts';
import type {
  CountProgressMessage,
  MaskCheckOutputValue as ProtocolCheckOutputValue,
  MaskCloudPreviewValue as ProtocolCloudPreviewValue,
  MaskOverlayRect,
  MaskOverlayValue as ProtocolOverlayValue,
  MaskServiceState as ProtocolServiceState,
} from '../../shared/protocol.ts';
import type { BundleSummary, ProtocolError } from '../../shared/summary.ts';
import type { ReaderClient } from './reader-client.service.ts';

/** Node の確かめの結果(§3.14 の nodeStatus)。 */
export type NodeStatus = BridgeNodeStatus;

/** マスクのヘルパーの状態(§3.13 の maskService)。 */
export type MaskServiceState = ProtocolServiceState;

/** 区分の矩形(classes は width × height の行優先。0 当たらない・1 見えている・2 隠れる)。 */
export type OverlayRectValue = MaskOverlayRect;

export interface MaskOverlayArgs {
  /** 地点の鍵。 */
  readonly pano: string;
  readonly volumes: readonly Volume[];
  readonly occlusion: ProjectExport['occlusion'];
  readonly level: number;
  readonly coarse: boolean;
}

export type MaskOverlayValue = ProtocolOverlayValue;

export interface MaskPreviewArgs {
  readonly pano: string;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
}

/** プレビューのタイル。index は nvr の画像の番号(最上段の区画の番号 + 最上段の始まり)。 */
export interface MaskPreviewValue {
  readonly tiles: readonly { readonly index: number; readonly mime: string; readonly data: Uint8Array }[];
}

export interface MaskCountArgs {
  readonly volumes: readonly Volume[];
  readonly occlusion: ProjectExport['occlusion'];
}

/** 数え上げの進み具合(§3.13 の countProgress)。最初の 1 通は今の状態の全部、以後は差分。 */
export type CountProgress = Pick<CountProgressMessage, 'volumes'>;

export interface MaskCheckOutputArgs {
  readonly bundle: string;
  readonly project: string;
  readonly output: string;
}

export type MaskCheckOutputValue = ProtocolCheckOutputValue;

/** 点群のプレビューの塗り方を求めるボリューム(集計の要るものだけ。id は CloudPreviewService が付けた鍵。§4.52)。 */
export interface MaskCloudPreviewArgs {
  readonly volumes: readonly Volume[];
}

export type MaskCloudPreviewValue = ProtocolCloudPreviewValue;

/** 読み取りプロセスへのマスクの要求(§3.13 の maskOverlay・maskPreview・maskCount・maskCheckOutput・maskCloudPreview)。失敗は ProtocolError の形で拒否する。 */
export interface MaskRequests {
  overlay(args: MaskOverlayArgs, signal: AbortSignal): Promise<MaskOverlayValue>;
  preview(args: MaskPreviewArgs, signal: AbortSignal): Promise<MaskPreviewValue>;
  count(args: MaskCountArgs, options: { readonly signal: AbortSignal; readonly onProgress: (progress: CountProgress) => void }): Promise<void>;
  checkOutput(args: MaskCheckOutputArgs): Promise<MaskCheckOutputValue>;
  cloudPreview(args: MaskCloudPreviewArgs, signal: AbortSignal): Promise<MaskCloudPreviewValue>;
}

/** 書き出しの事象(§3.14 の onExportEvent)。 */
export type ExportEvent = BridgeExportEvent;

/** preload の書き出しの口(§3.14。window.bundleEditor がそのまま満たす)。 */
export type ExportBridge = Pick<
  BundleEditorBridge,
  'nodeStatus' | 'exportOutputDialog' | 'exportConfirmOverwrite' | 'exportStart' | 'exportAbort' | 'onExportEvent'
>;

/** 使えないの誤り(§3.13 の MASK_SERVICE_UNAVAILABLE)。 */
export const SERVICE_UNAVAILABLE: ProtocolError = { code: 'MASK_SERVICE_UNAVAILABLE', params: {} };

/**
 * 実物の口が無い間の口: マスクの要求は MASK_SERVICE_UNAVAILABLE で拒否し、書き出しは unavailable を返す。
 * Node の確かめは「起こせない」とし、状態の欄の知らせで使えないことを出す(後半で preload・読み取りプロセスの本物に替える)。
 */
export function unavailableEditPorts(): { readonly requests: MaskRequests; readonly exporter: ExportBridge } {
  const reject = (): Promise<never> => Promise.reject(SERVICE_UNAVAILABLE);
  return {
    requests: { overlay: reject, preview: reject, count: reject, checkOutput: reject, cloudPreview: reject },
    exporter: {
      nodeStatus: async () => ({ ok: false, reason: 'unlaunchable' }),
      exportOutputDialog: async () => null,
      exportConfirmOverwrite: async () => false,
      exportStart: async () => 'unavailable',
      exportAbort: async () => undefined,
      onExportEvent: () => () => undefined,
    },
  };
}

/** 誤りのコード(ProtocolError の形でなければ INTERNAL)。 */
export function errorCode(error: unknown): string {
  return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' ? (error as { code: string }).code : 'INTERNAL';
}

/** 誤りを口の形にする。 */
export function toProtocolError(error: unknown): ProtocolError {
  if (typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string') {
    const e = error as { code: string; params?: Readonly<Record<string, unknown>> };
    return { code: e.code, params: e.params ?? {} };
  }
  return { code: 'INTERNAL', params: { message: error instanceof Error ? error.message : String(error) } };
}

/** 段の数(最上段は LEVEL_COUNT − 1)と、型ごとの段の区画の数。 */
const TOP_LEVEL = 3;
const REGIONS_PER_LEVEL = { equirect: 32, cubemap: 48 } as const;

/**
 * 本物のマスクの要求: 今の ReaderClient の maskOverlay・maskPreview・maskCount・maskCheckOutput(§3.13)。
 * 読み取りプロセスが無いときは MASK_SERVICE_UNAVAILABLE で拒否する。プレビューの区画の番号は、ビューが使う nvr の画像の番号へ直す。
 */
export function readerMaskRequests(deps: {
  readonly client: () => ReaderClient | null;
  readonly summary: () => Pick<BundleSummary, 'datasets' | 'panoramas'> | null;
}): MaskRequests {
  const clientOrReject = (): ReaderClient => {
    const client = deps.client();
    if (client === null) throw SERVICE_UNAVAILABLE;
    return client;
  };
  const topStart = (pano: string): number => {
    const summary = deps.summary();
    const p = summary?.panoramas.find((x) => x.key === pano);
    const format = summary?.datasets.find((d) => d.position === p?.dataset)?.panoramaFormat;
    return TOP_LEVEL * (format === 'cubemap' ? REGIONS_PER_LEVEL.cubemap : REGIONS_PER_LEVEL.equirect);
  };
  return {
    overlay: async (args, signal) => clientOrReject().request('maskOverlay', args, 'current', { signal }),
    preview: async (args, signal) => {
      const tiles = await clientOrReject().request('maskPreview', args, 'current', { signal });
      const start = topStart(args.pano);
      return { tiles: tiles.map((t) => ({ index: start + t.region, mime: t.mime, data: t.bytes })) };
    },
    count: async (args, options) => {
      await clientOrReject().request('maskCount', args, 'current', { signal: options.signal, onCountProgress: options.onProgress });
    },
    checkOutput: async (args) => clientOrReject().request('maskCheckOutput', args, 'current'),
    cloudPreview: async (args, signal) => clientOrReject().request('maskCloudPreview', args, 'current', { signal }),
  };
}

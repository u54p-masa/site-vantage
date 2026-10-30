// 編集がプロセスの外と話す口のレンダラ側の一時の宣言(詳細設計 §3.13・§3.14)。
// 型の正は shared/protocol.ts(読み取りプロセスの op)と shared/bridge-api.ts(preload の口)で、後半の担当がそちらに本物を足したら差し替える。
// ここでは renderer から見た形だけを置き、実物の無い間は「使えない」を返す口(unavailableEditPorts)でつなぐ。
import type { Mask2d, ProjectExport, Volume } from '@bundle-editor/core/geometry';
import type { ProtocolError } from '../../shared/summary.ts';

/** Node の確かめの結果(§3.14 の nodeStatus)。 */
export type NodeStatus =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'notFound' | 'tooOld' | 'unlaunchable'; readonly version?: string; readonly path?: string };

/** マスクのヘルパーの状態(§3.13 の maskService)。 */
export type MaskServiceState = 'unavailable' | 'starting' | 'ready' | 'stopped';

/** 区分の矩形(classes は width × height の行優先。0 当たらない・1 見えている・2 隠れる)。 */
export interface OverlayRectValue {
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly classes: Uint8Array;
}

export interface MaskOverlayArgs {
  /** 地点の鍵。 */
  readonly pano: string;
  readonly volumes: readonly Volume[];
  readonly occlusion: ProjectExport['occlusion'];
  readonly level: number;
  readonly coarse: boolean;
}

export interface MaskOverlayValue {
  readonly format: 'equirect' | 'cubemap';
  readonly width: number;
  readonly height: number;
  readonly volumes: readonly { readonly id: string; readonly rects: readonly OverlayRectValue[] }[];
  readonly invalid: readonly string[];
}

export interface MaskPreviewArgs {
  readonly pano: string;
  readonly volumes: readonly Volume[];
  readonly masks2d: readonly Mask2d[];
  readonly export: ProjectExport;
}

export interface MaskPreviewValue {
  readonly tiles: readonly { readonly index: number; readonly mime: string; readonly data: Uint8Array }[];
}

export interface MaskCountArgs {
  readonly volumes: readonly Volume[];
  readonly occlusion: ProjectExport['occlusion'];
}

/** 数え上げの進み具合(§3.13 の countProgress)。最初の 1 通は今の状態の全部、以後は差分。 */
export interface CountProgress {
  readonly volumes: readonly { readonly key: string; readonly done: number; readonly total?: number; readonly found: readonly string[] }[];
}

export interface MaskCheckOutputArgs {
  readonly bundle: string;
  readonly project: string;
  readonly output: string;
}

export interface MaskCheckOutputValue {
  readonly output: string;
  readonly report: string;
  readonly existing: readonly ('bundle' | 'report')[];
}

/** 読み取りプロセスへのマスクの要求(§3.13 の maskOverlay・maskPreview・maskCount・maskCheckOutput)。失敗は ProtocolError の形で拒否する。 */
export interface MaskRequests {
  overlay(args: MaskOverlayArgs, signal: AbortSignal): Promise<MaskOverlayValue>;
  preview(args: MaskPreviewArgs, signal: AbortSignal): Promise<MaskPreviewValue>;
  count(args: MaskCountArgs, options: { readonly signal: AbortSignal; readonly onProgress: (progress: CountProgress) => void }): Promise<void>;
  checkOutput(args: MaskCheckOutputArgs): Promise<MaskCheckOutputValue>;
}

/** 書き出しの事象(§3.14 の onExportEvent)。 */
export type ExportEvent =
  | { readonly kind: 'progress'; readonly phase: string; readonly done: number; readonly total: number; readonly entry?: string }
  | { readonly kind: 'warning'; readonly code: string; readonly params: Readonly<Record<string, unknown>> }
  | { readonly kind: 'done'; readonly output: string; readonly report: string; readonly elapsedMs: number }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string; readonly params: Readonly<Record<string, unknown>> };

/** preload の書き出しの口(§3.14)。 */
export interface ExportBridge {
  nodeStatus(): Promise<NodeStatus>;
  exportOutputDialog(defaultPath: string): Promise<string | null>;
  exportConfirmOverwrite(paths: { readonly bundle?: string; readonly report?: string }): Promise<boolean>;
  exportStart(args: { readonly input: string; readonly project: string; readonly output: string; readonly force: boolean }): Promise<'started' | 'busy' | 'unavailable'>;
  exportAbort(): Promise<void>;
  onExportEvent(listener: (event: ExportEvent) => void): () => void;
}

/** 使えないの誤り(§3.13 の MASK_SERVICE_UNAVAILABLE)。 */
export const SERVICE_UNAVAILABLE: ProtocolError = { code: 'MASK_SERVICE_UNAVAILABLE', params: {} };

/**
 * 実物の口が無い間の口: マスクの要求は MASK_SERVICE_UNAVAILABLE で拒否し、書き出しは unavailable を返す。
 * Node の確かめは「起こせない」とし、状態の欄の知らせで使えないことを出す(後半で preload・読み取りプロセスの本物に替える)。
 */
export function unavailableEditPorts(): { readonly requests: MaskRequests; readonly exporter: ExportBridge } {
  const reject = (): Promise<never> => Promise.reject(SERVICE_UNAVAILABLE);
  return {
    requests: { overlay: reject, preview: reject, count: reject, checkOutput: reject },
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

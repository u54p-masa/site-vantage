// マスクのプロジェクトの IPC の型と上限(詳細設計 §73.3)。main とレンダラが共有する。パスは表示のための文字列だけを渡す。
import type { Volume } from './be-core.ts';
import type { MaskPanoView } from './mask-pano.ts';

/** mask:load の値(§73.3)。path は表示のためのプロジェクトのファイルのパス。 */
export type MaskProjectView =
  | { readonly kind: 'none'; readonly path: string }
  | { readonly kind: 'ready'; readonly path: string; readonly volumes: readonly Volume[]; readonly masks2d: readonly MaskPanoView[]; readonly migrated: boolean }
  | { readonly kind: 'mismatch'; readonly path: string; readonly fields: readonly ('fileName' | 'size' | 'serial')[] }
  | { readonly kind: 'invalid'; readonly path: string; readonly code: string };

/** 開いている入力の中身の種類(core の BundleKind と同じ値。レンダラは core を読めないのでここに置く。詳細設計 §75.1)。 */
export type BundleKind = 'bundle' | 'nvd';

/** 区画の数の上限(IPC の引数の守り)。 */
export const MASK_MAX_VOLUMES = 10_000;

/** 書き出しに使う Node と CLI の確かめの結果(mask:tools。§73.7)。失敗の理由だけを渡し、パスは渡さない。 */
export interface MaskToolsStatus {
  readonly ok: boolean;
  readonly reason?: 'nodeNotFound' | 'nodeTooOld' | 'cliNotFound';
}

/**
 * 選んだ書き出しの出力先(mask:export-pick。§73.8)。output・report は表示のためのパス、existing は既にあるもの。
 * confirmed は、bundle の上書きを OS の保存のダイアログが確かめたと信じてよいか(Linux と試験の口は偽。§73.9.2)。
 * kind は開いている入力の中身の種類(結果の行の文言と注記を替える。詳細設計 §75.2)。
 */
export interface MaskExportTarget {
  readonly output: string;
  readonly report: string;
  readonly existing: readonly ('bundle' | 'report')[];
  readonly confirmed: boolean;
  readonly kind: BundleKind;
}

/** 選んだ出力先を断ったとき(mask:export-pick。§73.8)。rejected は core の誤りの符号(OUTPUT_SAME_AS_INPUT など)。パスを含まない。 */
export interface MaskExportRejected {
  readonly rejected: string;
}

/** 書き出しの段(CLI の --progress-json の phase。§73.8)。 */
export type MaskExportPhase = 'open' | 'aggregate' | 'transform' | 'write' | 'verify';

/** 書き出しの出来事(main → レンダラ。§73.8)。警告と失敗は符号だけ、done は出力のファイル名(フォルダを含まない)。パスと params を渡さない。 */
export type MaskExportEvent =
  | { readonly kind: 'progress'; readonly phase: MaskExportPhase; readonly done: number; readonly total: number }
  | { readonly kind: 'warning'; readonly code: string }
  | { readonly kind: 'done'; readonly outputName: string; readonly elapsedMs: number }
  | { readonly kind: 'aborted' }
  | { readonly kind: 'failed'; readonly code: string };

/** 書き出しの出来事のチャネル(§73.8)。 */
export const MASK_EXPORT_EVENT = 'mask:export-event';

/** 書き出しの段の並び(core の PROGRESS_PHASES と同じ。core を値で読まないので写しを持ち、単体試験で突き合わせる)。 */
export const MASK_EXPORT_PHASES: readonly string[] = ['open', 'aggregate', 'transform', 'write', 'verify'] satisfies readonly MaskExportPhase[];

/** 書き出しの段か。 */
export function isMaskExportPhase(v: unknown): v is MaskExportPhase {
  return typeof v === 'string' && MASK_EXPORT_PHASES.includes(v);
}

/** main から届いた書き出しの出来事の形を確かめる(preload が渡す前に見る。§73.8)。 */
export function isMaskExportEvent(v: unknown): v is MaskExportEvent {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  const count = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x) && x >= 0;
  switch (o['kind']) {
    case 'progress':
      return isMaskExportPhase(o['phase']) && count(o['done']) && count(o['total']);
    case 'warning':
    case 'failed':
      return typeof o['code'] === 'string';
    case 'done':
      return typeof o['outputName'] === 'string' && count(o['elapsedMs']);
    case 'aborted':
      return true;
    default:
      return false;
  }
}

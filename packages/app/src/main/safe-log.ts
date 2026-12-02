// ログの唯一の出口(詳細設計 §5.8、機能設計 §1.4)。引数は固定の事象名と分類の値だけで、文字列の URL やエラーのオブジェクトを受ける形にしない。
import type { ErrorKind } from '../shared/result.ts';

export type LogEvent =
  | 'startupFailed'
  | 'windowLoadFailed'
  | 'settingsReset'
  | 'settingsWriteFailed'
  | 'measureReset'
  | 'measureWriteFailed'
  | 'projectReset'
  | 'projectWriteFailed'
  | 'viewPresetReset'
  | 'viewPresetWriteFailed'
  | 'tokensWriteFailed'
  | 'tokensDecryptFailed'
  | 'ipcFailed'
  | 'authFailed'
  | 'refreshFailed'
  | 'userFailed'
  | 'datasetFailed'
  | 'readFailed'
  | 'cacheUnavailable'
  | 'cacheIndexReset'
  | 'cacheWriteFailed'
  | 'cacheIndexWriteFailed'
  | 'pinFailed'
  | 'volumeIndexReset'
  | 'volumeWriteFailed'
  | 'physicsIndexReadFailed'
  | 'physicsIndexWriteFailed'
  | 'storageFailed'
  | 'bundleWarnings'
  /** 読み取りプロセスから届いた重なりの整理の表の形が合わず捨てた(詳細設計 §74.3.2)。 */
  | 'overlapTableRejected'
  /** 読み取りプロセスが上面図を作れなかった(codes は理由 EMPTY・FAILED・CLOUD。詳細設計 §76.2.4)。 */
  | 'topViewFailed';

export interface LogFields {
  readonly kind?: ErrorKind;
  readonly status?: number;
  readonly datasetId?: number;
  /** 件数(bundle の警告の数。詳細設計 §72.6.4)。 */
  readonly count?: number;
  /** 種類のコード(大文字・数字・下線だけ。bundle の警告のコード。パスやエントリ名は渡さない)。 */
  readonly codes?: readonly string[];
}

/** 実行時にも形を確かめる(型を外した呼び手から秘密が流れないように、知らない値は落とす)。 */
export function logLine(event: LogEvent, fields: LogFields = {}): string {
  const parts: string[] = [`[site-vantage] ${event}`];
  if (typeof fields.kind === 'string' && /^[A-Za-z]+$/.test(fields.kind)) parts.push(`kind=${fields.kind}`);
  if (typeof fields.status === 'number' && Number.isInteger(fields.status)) parts.push(`status=${fields.status}`);
  if (typeof fields.datasetId === 'number' && Number.isInteger(fields.datasetId)) parts.push(`dataset=${fields.datasetId}`);
  if (typeof fields.count === 'number' && Number.isInteger(fields.count)) parts.push(`count=${fields.count}`);
  if (Array.isArray(fields.codes)) {
    const codes = (fields.codes as readonly unknown[]).filter((c): c is string => typeof c === 'string' && /^[A-Z][A-Z0-9_]*$/.test(c));
    if (codes.length > 0) parts.push(`codes=${codes.join(',')}`);
  }
  return parts.join(' ');
}

export function safeLog(event: LogEvent, fields: LogFields = {}): void {
  console.error(logLine(event, fields));
}

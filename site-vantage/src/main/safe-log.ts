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
  | 'storageFailed';

export interface LogFields {
  readonly kind?: ErrorKind;
  readonly status?: number;
  readonly datasetId?: number;
}

/** 実行時にも形を確かめる(型を外した呼び手から秘密が流れないように、知らない値は落とす)。 */
export function logLine(event: LogEvent, fields: LogFields = {}): string {
  const parts: string[] = [`[site-vantage] ${event}`];
  if (typeof fields.kind === 'string' && /^[A-Za-z]+$/.test(fields.kind)) parts.push(`kind=${fields.kind}`);
  if (typeof fields.status === 'number' && Number.isInteger(fields.status)) parts.push(`status=${fields.status}`);
  if (typeof fields.datasetId === 'number' && Number.isInteger(fields.datasetId)) parts.push(`dataset=${fields.datasetId}`);
  return parts.join(' ');
}

export function safeLog(event: LogEvent, fields: LogFields = {}): void {
  console.error(logLine(event, fields));
}

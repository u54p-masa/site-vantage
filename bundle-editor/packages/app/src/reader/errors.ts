// 読み取りプロセスのエラーの形(詳細設計 §3.10)。core のエラーは code と params のまま運ぶ。
import { BundleEditorError } from '@bundle-editor/core';
import type { ProtocolError } from '../shared/summary.ts';

/** アプリのエラー(core に無いコード)。 */
export class AppError extends Error {
  readonly code: string;
  readonly params: Readonly<Record<string, unknown>>;

  constructor(code: string, params: Readonly<Record<string, unknown>> = {}, options?: { cause?: unknown }) {
    super(`${code} ${JSON.stringify(params)}`, options);
    this.name = 'AppError';
    this.code = code;
    this.params = params;
  }
}

/** 例外を口の形にする。知らない例外は INTERNAL。 */
export function toProtocolError(error: unknown): ProtocolError {
  if (error instanceof BundleEditorError || error instanceof AppError) {
    return { code: error.code, params: JSON.parse(JSON.stringify(error.params)) as Record<string, unknown> };
  }
  return { code: 'INTERNAL', params: { message: error instanceof Error ? error.message : String(error) } };
}

export function aborted(): AppError {
  return new AppError('ABORTED');
}

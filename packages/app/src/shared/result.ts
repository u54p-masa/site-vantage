// IPC の結果型とエラー種別(詳細設計 §3.3)。例外で返さないのは、ipcRenderer.invoke の拒否が独自のプロパティを落とし、メッセージに内部の文字列を混ぜるため。
import type { AiReason, RunOwner } from './ai-api.ts';
import type { BimReason } from './bim-api.ts';
import type { CadReason } from './cad-api.ts';
import type { MeshReason } from './mesh-api.ts';
import type { MeshTiledReason } from './mesh-tiled-api.ts';
import type { PlateReason } from './plate-api.ts';

export const ERROR_KINDS = [
  'network', 'tls', 'forbidden', 'notFound', 'server', 'invalid', 'unsupported', 'busy', 'aborted', 'invalidArgument', 'invalidUrl', 'notHttps', 'duplicate',
  // キャッシュ・オフライン・体積の保存(詳細設計 §8.4.2・§8.10)。
  'cacheTooSmall', 'diskFull', 'diskError', 'offline', 'storage',
  // 3D モデルの保存先の種別(詳細設計 §14.4.3)。
  'readOnly', 'conflict', 'outcomeUnknown', 'rateLimited', 'noSpace', 'authRequired', 'reauthResumable', 'corrupt', 'storageUnavailable',
  // AI のラベル付け(詳細設計 §15.9.2)。inference は実行を止め、skipped はそのパノラマを飛ばす。reason は AiReason。
  'inference', 'skipped',
  // メッシュ化(詳細設計 §17.3.2)。reason は MeshReason。
  'mesh',
  // 部材の当てはめ(詳細設計 §18.3.2)。reason は BimReason。
  'bim',
  // CAD 変換の部品(詳細設計 §67.3)。reason は CadReason。
  'cad',
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

/** kind が invalid・unsupported のときの理由(不適合は理由付きで返す)。URL・本文は持たない。 */
export const INVALID_REASONS = ['encoding', 'noPosition', 'noRgb', 'metadata', 'transform', 'range', 'length', 'decompress', 'signedUrl', 'response', 'icon'] as const;
export type InvalidReason = (typeof INVALID_REASONS)[number];

/** 失敗の理由のコード(文言は辞書だけに置く)。 */
export type ResultReason = InvalidReason | AiReason | PlateReason | MeshReason | MeshTiledReason | BimReason | CadReason;

/** status は HTTP の状態だけで、URL・ヘッダ・本文は持たない。detail は数値だけ(cacheTooSmall の PIN の見積もりの合計。詳細設計 §8.4.2)。 */
export interface ResultError {
  readonly kind: ErrorKind;
  readonly status?: number;
  /** invalid・unsupported は InvalidReason、inference・skipped は AiReason(詳細設計 §15.9.2)、プレートの読み取りは PlateReason も(§16.9.2)、mesh は MeshReason(§17.3.2)と MeshTiledReason(§19.3.2)、bim は BimReason(§18.3.2)、cad は CadReason(§67.4.3)。 */
  readonly reason?: ResultReason;
  readonly detail?: number;
  /** rateLimited のときの待つ時間(ミリ秒。分かるときだけ)。 */
  readonly retryAfterMs?: number;
  /** busy の錠の持ち主(使っている機能。詳細設計 §17.3.2)。 */
  readonly owner?: RunOwner;
  /** mesh・bim の cloudUnreadable の読み込みの失敗の種別(§2.10)。 */
  readonly cause?: ErrorKind;
  /** bim の labelVersion の版の合わないラベルの ID・schemaInvalid の通らなかった部材の ID(詳細設計 §18.3.2。disk の要る空きは detail)。 */
  readonly ids?: readonly string[];
  /** bim の noClusters の統計(オブジェクト化。詳細設計 §20.3.2)。 */
  readonly stats?: Readonly<Record<string, number | Readonly<Record<string, number>>>>;
}

export type Result<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: ResultError };

export const ok = <T>(value: T): Result<T> => ({ ok: true, value });

export const err = (
  kind: ErrorKind,
  detail: { readonly status?: number; readonly reason?: ResultReason; readonly detail?: number; readonly retryAfterMs?: number; readonly owner?: RunOwner; readonly cause?: ErrorKind; readonly ids?: readonly string[]; readonly stats?: ResultError['stats'] } = {},
): Result<never> => ({ ok: false, error: { kind, ...detail } });

// プレートの読み取りの置き場とファイル名(詳細設計 §16.8.1・§16.1.1)。インスタンスの ID とサイト ID の形を確かめてからパスにする。
// データベース: userData/plates/db/<インスタンスの ID>/<サイト ID>.sqlite、削除の印: userData/plates/db/<インスタンスの ID>.removed、
// 作業の置き場: userData/plates/work/<実行 ID>/。ID の形が違えば invalidArgument で、他の値をパスに使わない。
import { join } from 'node:path';
import type { PlateStorageReason } from '../../shared/plate-api.ts';
import { err, ok, type Result } from '../../shared/result.ts';
import { isBundleRecordKey } from '../bundle/bundle-store.ts';

/** storage の理由付きの失敗。ResultError.reason の型が PlateStorageReason を含むまで、ここの 1 か所で型を合わせる。 */
export const storageErr = (reason: PlateStorageReason): Result<never> => err('storage', { reason: reason as never });

/** instance-store.ts と crypto.randomUUID の UUID(小文字の 16 進)。 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isPlateUuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/**
 * インスタンスの ID: IVION のインスタンスの UUID か、bundle の記録の鍵(`bundle-` + 小文字の 16 進 32 字。統合の手順 6 の設計 §4.3)。
 * どちらも `[0-9a-f-]` と `bundle-` だけなので、パスに使っても外へ出ない。実行 ID(runWorkDir)は UUID のまま。
 */
export const isPlateInstanceId = (v: unknown): v is string => typeof v === 'string' && (UUID_RE.test(v) || isBundleRecordKey(v));

/** サイト ID は安全な非負の整数だけ(文字列の '42' も拒む)。 */
export const isSiteId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

export const platesRoot = (userData: string): string => join(userData, 'plates');
export const dbRoot = (userData: string): string => join(platesRoot(userData), 'db');
export const workRoot = (userData: string): string => join(platesRoot(userData), 'work');

/** インスタンスのデータベースのフォルダ。 */
export function instanceDbDir(userData: string, instanceId: unknown): Result<string> {
  return isPlateInstanceId(instanceId) ? ok(join(dbRoot(userData), instanceId)) : err('invalidArgument');
}

/** サイトのデータベースのファイル(と同じ名前の -wal・-shm)。 */
export function siteDbPath(userData: string, instanceId: unknown, siteId: unknown): Result<string> {
  if (!isPlateInstanceId(instanceId) || !isSiteId(siteId)) return err('invalidArgument');
  return ok(join(dbRoot(userData), instanceId, `${siteId}.sqlite`));
}

/** インスタンスの削除の印(フォルダを消す前に置き、消し終えたら消す)。 */
export function removedMarkPath(userData: string, instanceId: unknown): Result<string> {
  return isPlateInstanceId(instanceId) ? ok(join(dbRoot(userData), `${instanceId}.removed`)) : err('invalidArgument');
}

/** 削除の印のファイル名からインスタンスの ID を読む(形が違えば null)。 */
export function instanceIdOfMark(fileName: string): string | null {
  if (!fileName.endsWith('.removed')) return null;
  const id = fileName.slice(0, -'.removed'.length);
  return isPlateInstanceId(id) ? id : null;
}

/** 実行の作業の置き場。 */
export function runWorkDir(userData: string, runId: unknown): Result<string> {
  return isPlateUuid(runId) ? ok(join(workRoot(userData), runId)) : err('invalidArgument');
}

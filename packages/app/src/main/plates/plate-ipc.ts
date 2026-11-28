// plates:* の受け口の登録(詳細設計 §16.9、機能設計 §15.10)。ipc.ts の createRegistrar を使い、形と上限を shared/plate-api.ts の検証関数で
// 確かめて PlateService へ渡す(registerAiIpc と同じ形)。違反は PlateService へ渡さず invalidArgument にする。
// グループの定義の検証(parseGroup)は PlateGroups.save が通すので、ここでは形を見ずに渡す。
import type { IpcMain, WebContents } from 'electron';
import {
  PLATE_CHANNELS as C,
  parseGroupId,
  parseGroupsExport,
  parseGroupsImport,
  parsePlateCancel,
  parsePlateCommit,
  parsePlateCrop,
  parsePlateDelete,
  parsePlateDetect,
  parsePlateDiscard,
  parsePlateExportCsv,
  parsePlateGet,
  parsePlateImage,
  parsePlatePrepare,
  parsePlateQuery,
  parsePlateRead,
  parsePlateUpdate,
} from '../../shared/plate-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { PlateService } from './plate-service.ts';

/** registerPlateIpc が検証の後に呼ぶ口。 */
export type PlateHandlers = Pick<
  PlateService,
  | 'groups'
  | 'groupsSave'
  | 'groupsDelete'
  | 'groupsReset'
  | 'groupsExport'
  | 'groupsImport'
  | 'prepare'
  | 'detectPano'
  | 'crop'
  | 'read'
  | 'cancel'
  | 'discard'
  | 'commit'
  | 'query'
  | 'get'
  | 'image'
  | 'update'
  | 'delete'
  | 'exportCsv'
>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class PlateResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new PlateResultError(r.error);
  return r.value;
}

export function registerPlateIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: PlateHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const need = <T>(value: T | null): T => {
    if (value === null) throw new PlateResultError({ kind: 'invalidArgument' });
    return value;
  };

  handle(C.groups, () => unwrap(handlers.groups()));
  handle(C.groupsSave, (def) => unwrap(handlers.groupsSave(def)));
  handle(C.groupsDelete, (id) => unwrap(handlers.groupsDelete(need(parseGroupId(id)))));
  handle(C.groupsReset, (id) => unwrap(handlers.groupsReset(need(parseGroupId(id)))));
  handle(C.groupsExport, (ids) => unwrap(handlers.groupsExport(need(parseGroupsExport(ids)).ids)));
  handle(C.groupsImport, (v) => {
    const parsed = need(parseGroupsImport(v));
    return unwrap(handlers.groupsImport(parsed.kind === 'pick' ? null : parsed.answer));
  });
  handle(C.prepare, (v) => unwrap(handlers.prepare(need(parsePlatePrepare(v)))));
  handle(C.detectPano, (v) => unwrap(handlers.detectPano(need(parsePlateDetect(v)))));
  handle(C.crop, (v) => unwrap(handlers.crop(need(parsePlateCrop(v)))));
  handle(C.read, (v) => unwrap(handlers.read(need(parsePlateRead(v)))));
  handle(C.cancel, (ids) => unwrap(handlers.cancel(need(parsePlateCancel(ids)))));
  handle(C.discard, (id) => unwrap(handlers.discard(need(parsePlateDiscard(id)))));
  handle(C.commit, (v) => unwrap(handlers.commit(need(parsePlateCommit(v)))));
  handle(C.query, (v) => unwrap(handlers.query(need(parsePlateQuery(v)))));
  handle(C.get, (v) => unwrap(handlers.get(need(parsePlateGet(v)))));
  handle(C.image, (v) => unwrap(handlers.image(need(parsePlateImage(v)))));
  handle(C.update, (v) => unwrap(handlers.update(need(parsePlateUpdate(v)))));
  handle(C.delete, (v) => unwrap(handlers.delete(need(parsePlateDelete(v)))));
  handle(C.exportCsv, (v) => unwrap(handlers.exportCsv(need(parsePlateExportCsv(v)))));
}

// bim:* の受け口の登録(詳細設計 §18.3.1・§18.1.1・§20.3.1)。ai-ipc.ts・mesh-ipc.ts と同じ形で、ipc.ts の createRegistrar を使い、
// 形と上限を shared/bim-api.ts の検証関数で確かめて BimService へ渡す。違反は BimService へ渡さず invalidArgument にする。
// BimService の Result の失敗は、toResultError を持つ例外にして createRegistrar にそのまま写させる。
import type { IpcMain, WebContents } from 'electron';
import { BIM_CHANNELS as C, isBimUuid, parseBimDelete, parseBimExport, parseBimFit, parseBimLoad, parseBimPoints, parseBimPrepare, parseBimUpdate } from '../../shared/bim-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { BimService } from './bim-service.ts';

/** registerBimIpc が検証の後に呼ぶ口。 */
export type BimHandlers = Pick<BimService, 'load' | 'prepare' | 'points' | 'fit' | 'objectify' | 'commit' | 'cancel' | 'discard' | 'update' | 'delete' | 'export'>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class BimResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): BimResultError => new BimResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new BimResultError(r.error);
  return r.value;
}

export function registerBimIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: BimHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const need = <T>(value: T | null): T => {
    if (value === null) throw invalid();
    return value;
  };
  const is = <T>(guard: (v: unknown) => v is T) => (v: unknown): T => {
    if (!guard(v)) throw invalid();
    return v;
  };
  const uuid = is(isBimUuid);

  handle(C.load, (v) => unwrap(handlers.load(need(parseBimLoad(v)))));
  handle(C.prepare, (v) => unwrap(handlers.prepare(need(parseBimPrepare(v)))));
  handle(C.points, (v) => unwrap(handlers.points(need(parseBimPoints(v)))));
  handle(C.fit, (v) => unwrap(handlers.fit(need(parseBimFit(v)))));
  // bim:objectify の引数は bim:fit と同じ形 {runId, requestId}(§20.3.1)。
  handle(C.objectify, (v) => unwrap(handlers.objectify(need(parseBimFit(v)))));
  handle(C.commit, (id) => unwrap(handlers.commit(uuid(id))));
  handle(C.cancel, (id) => unwrap(handlers.cancel(uuid(id))));
  handle(C.discard, (id) => unwrap(handlers.discard(uuid(id))));
  handle(C.update, (v) => unwrap(handlers.update(need(parseBimUpdate(v)))));
  handle(C.delete, (v) => unwrap(handlers.delete(need(parseBimDelete(v)))));
  handle(C.export, (v) => unwrap(handlers.export(need(parseBimExport(v)))));
}

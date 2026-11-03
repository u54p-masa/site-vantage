// mesh-tiled:* の受け口の登録(詳細設計 §19.3.1・§19.1.5)。mesh-ipc.ts の registerMeshIpc と同じ形で、ipc.ts の createRegistrar を使い、
// 形と上限を shared/mesh-tiled-api.ts の検証関数で確かめて TiledService へ渡す。違反は TiledService へ渡さず invalidArgument にする。
// TiledService の Result の失敗は、toResultError を持つ例外にして createRegistrar にそのまま写させる。
import type { IpcMain, WebContents } from 'electron';
import { isMeshHandle, isMeshResultId, isMeshUuid } from '../../shared/mesh-api.ts';
import {
  MESH_TILED_CHANNELS as C,
  parseTiledBuild,
  parseTiledDeleteFaces,
  parseTiledExportPly,
  parseTiledLibraryPrepare,
  parseTiledPlan,
  parseTiledPointed,
  parseTiledRedo,
  parseTiledSave,
  parseTiledStart,
  parseTiledTileAbort,
  parseTiledTileGlb,
} from '../../shared/mesh-tiled-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { TiledService } from './tiled-service.ts';

/** registerTiledIpc が検証の後に呼ぶ口。 */
export type TiledHandlers = Pick<
  TiledService,
  | 'plan'
  | 'start'
  | 'next'
  | 'build'
  | 'tileAbort'
  | 'pointed'
  | 'cancel'
  | 'work'
  | 'resume'
  | 'openWork'
  | 'load'
  | 'redo'
  | 'tileGlb'
  | 'deleteFaces'
  | 'save'
  | 'libraryPrepare'
  | 'exportPly'
  | 'discard'
>;

class TiledResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): TiledResultError => new TiledResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new TiledResultError(r.error);
  return r.value;
}

export function registerTiledIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: TiledHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const need = <T>(value: T | null): T => {
    if (value === null) throw invalid();
    return value;
  };
  const is = <T>(guard: (v: unknown) => v is T) => (v: unknown): T => {
    if (!guard(v)) throw invalid();
    return v;
  };
  const h = is(isMeshHandle);
  const uuid = is(isMeshUuid);
  const bool = is((v: unknown): v is boolean => typeof v === 'boolean');

  handle(C.plan, (v) => unwrap(handlers.plan(need(parseTiledPlan(v)))));
  handle(C.start, (v) => unwrap(handlers.start(need(parseTiledStart(v)))));
  handle(C.next, (id) => unwrap(handlers.next(uuid(id))));
  handle(C.build, (v) => unwrap(handlers.build(need(parseTiledBuild(v)))));
  handle(C.tileAbort, (v) => unwrap(handlers.tileAbort(need(parseTiledTileAbort(v)))));
  handle(C.pointed, (v) => unwrap(handlers.pointed(need(parseTiledPointed(v)))));
  handle(C.cancel, (id) => unwrap(handlers.cancel(uuid(id))));
  handle(C.work, (v) => unwrap(handlers.work(h(v))));
  handle(C.resume, (v) => unwrap(handlers.resume(h(v))));
  handle(C.openWork, (v) => unwrap(handlers.openWork(h(v))));
  handle(C.load, (v, id, discard) => unwrap(handlers.load(h(v), is(isMeshResultId)(id), bool(discard))));
  handle(C.redo, (v) => unwrap(handlers.redo(need(parseTiledRedo(v)))));
  handle(C.tileGlb, (v) => unwrap(handlers.tileGlb(need(parseTiledTileGlb(v)))));
  handle(C.deleteFaces, (v) => unwrap(handlers.deleteFaces(need(parseTiledDeleteFaces(v)))));
  handle(C.save, (v) => unwrap(handlers.save(need(parseTiledSave(v)))));
  handle(C.libraryPrepare, (v) => unwrap(handlers.libraryPrepare(need(parseTiledLibraryPrepare(v)))));
  handle(C.exportPly, (v) => unwrap(handlers.exportPly(need(parseTiledExportPly(v)))));
  handle(C.discard, (w) => unwrap(handlers.discard(uuid(w))));
}

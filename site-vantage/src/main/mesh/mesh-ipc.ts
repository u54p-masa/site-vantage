// mesh:* の受け口の登録(詳細設計 §17.3.1・§17.1.1)。ai-ipc.ts の registerAiIpc と同じ形で、ipc.ts の createRegistrar を使い、
// 形と上限を shared/mesh-api.ts の検証関数で確かめて MeshService へ渡す。違反は MeshService へ渡さず invalidArgument にする。
// MeshService の Result の失敗は、toResultError を持つ例外にして createRegistrar にそのまま写させる。
import type { IpcMain, WebContents } from 'electron';
import {
  MESH_CHANNELS as C,
  isMeshHandle,
  isMeshImageId,
  isMeshResultId,
  isMeshTileName,
  isMeshUuid,
  isSuggestedName,
  parseDeletedFaces,
  parseMeshBuild,
  parseMeshCompare,
  parseMeshPano,
  parseMeshPanoDepth,
  parseMeshPoints,
  parseMeshPrepare,
  parseMeshSave,
} from '../../shared/mesh-api.ts';
import type { Result, ResultError } from '../../shared/result.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { MeshService } from './mesh-service.ts';

/** registerMeshIpc が検証の後に呼ぶ口。 */
export type MeshHandlers = Pick<
  MeshService,
  'prepare' | 'pano' | 'panoDepth' | 'points' | 'build' | 'comparePano' | 'cancel' | 'panoImage' | 'list' | 'load' | 'save' | 'delete' | 'glb' | 'exportPly' | 'discard'
>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class MeshResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): MeshResultError => new MeshResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Result<T> | Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new MeshResultError(r.error);
  return r.value;
}

export function registerMeshIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: MeshHandlers, record?: (entry: IpcRecord) => void): void {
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
  const resultId = is(isMeshResultId);

  handle(C.prepare, (v) => unwrap(handlers.prepare(need(parseMeshPrepare(v)))));
  handle(C.pano, (v) => unwrap(handlers.pano(need(parseMeshPano(v)))));
  handle(C.panoDepth, (v) => unwrap(handlers.panoDepth(need(parseMeshPanoDepth(v)))));
  handle(C.points, (v) => unwrap(handlers.points(need(parseMeshPoints(v)))));
  handle(C.build, (v) => unwrap(handlers.build(need(parseMeshBuild(v)))));
  handle(C.comparePano, (v) => unwrap(handlers.comparePano(need(parseMeshCompare(v)))));
  handle(C.cancel, (id) => unwrap(handlers.cancel(uuid(id))));
  handle(C.panoImage, (w, i, t) => unwrap(handlers.panoImage(uuid(w), is(isMeshImageId)(i), t === undefined ? undefined : is(isMeshTileName)(t))));
  handle(C.list, (v) => unwrap(handlers.list(h(v))));
  handle(C.load, (v, id) => unwrap(handlers.load(h(v), resultId(id))));
  handle(C.save, (v) => unwrap(handlers.save(need(parseMeshSave(v)))));
  handle(C.delete, (v, id) => unwrap(handlers.delete(h(v), resultId(id))));
  handle(C.glb, (w, d) => unwrap(handlers.glb(uuid(w), need(parseDeletedFaces(d)))));
  handle(C.exportPly, (w, d, name) => unwrap(handlers.exportPly(uuid(w), need(parseDeletedFaces(d)), is(isSuggestedName)(name))));
  handle(C.discard, (w) => unwrap(handlers.discard(uuid(w))));
}

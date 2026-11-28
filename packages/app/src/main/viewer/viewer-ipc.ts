// viewer:* の受け口の登録(詳細設計 §21.1・§21.2)。mesh-ipc.ts の registerMeshIpc と同じ形で、ipc.ts の createRegistrar を使い、
// 形を shared/viewer-api.ts の検証関数で確かめて ViewerService へ渡す。違反は ViewerService へ渡さず invalidArgument にする。
import type { IpcMain, WebContents } from 'electron';
import type { Result, ResultError } from '../../shared/result.ts';
import { VIEWER_CHANNELS as C, isViewHandle, parseTiledMapRequest, parseViewPanoImageRequest, parseViewPanoDepthRequest } from '../../shared/viewer-api.ts';
import { type IpcRecord, createRegistrar } from '../ipc.ts';
import type { ViewerService } from './viewer-service.ts';

export type ViewerHandlers = Pick<ViewerService, 'panoramas' | 'panoImage' | 'panoDepth' | 'floorMaps' | 'tiledMaps' | 'tiledMap'>;

/** Result の失敗を運ぶ例外(createRegistrar が toResultError の値を写す)。 */
class ViewerResultError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

const invalid = (): ViewerResultError => new ViewerResultError({ kind: 'invalidArgument' });

async function unwrap<T>(work: Promise<Result<T>>): Promise<T> {
  const r = await work;
  if (!r.ok) throw new ViewerResultError(r.error);
  return r.value;
}

export function registerViewerIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: ViewerHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const h = (v: unknown): number => {
    if (!isViewHandle(v)) throw invalid();
    return v;
  };
  handle(C.panoramas, (v) => unwrap(handlers.panoramas(h(v))));
  handle(C.panoImage, (v) => {
    const request = parseViewPanoImageRequest(v);
    if (request === null) throw invalid();
    return unwrap(handlers.panoImage(request));
  });
  handle(C.panoDepth, (v) => {
    const request = parseViewPanoDepthRequest(v);
    if (request === null) throw invalid();
    return unwrap(handlers.panoDepth(request));
  });
  handle(C.floorMaps, (v) => unwrap(handlers.floorMaps(h(v))));
  handle(C.tiledMaps, (v) => unwrap(handlers.tiledMaps(h(v))));
  handle(C.tiledMap, (v) => {
    const request = parseTiledMapRequest(v);
    if (request === null) throw invalid();
    return unwrap(handlers.tiledMap(request));
  });
}

// POIツールの表のファイルの口(詳細設計 §26.2)。OS のファイルの画面で利用者が選んだファイルだけを読み書きし、レンダラへパスを渡さない。
import { basename, extname } from 'node:path';
import type { IpcMain, WebContents } from 'electron';
import { POI_CHANNELS, POI_LIMITS, type PoiFile, type PoiFileExtension, type PoiFileSave, parsePoiFileSave } from '../shared/poi-api.ts';
import type { ResultError } from '../shared/result.ts';
import { type IpcRecord, createRegistrar } from './ipc.ts';

export interface PoiFileDeps {
  /** 開く画面(選ばなければ null)。 */
  pickOpen(): Promise<string | null>;
  /** 保存の画面(選ばなければ null)。 */
  pickSave(defaultName: string, extension: PoiFileExtension): Promise<string | null>;
  size(path: string): Promise<number>;
  read(path: string): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
}

class PoiFileError extends Error {
  readonly #error: ResultError;
  constructor(error: ResultError) {
    super(error.kind);
    this.#error = error;
  }
  toResultError(): ResultError {
    return this.#error;
  }
}

/** 選んだファイルを読む。32 MiB を超えれば invalid(length)、読めなければ storage。 */
export async function openPoiFile(deps: PoiFileDeps): Promise<PoiFile | null> {
  const path = await deps.pickOpen();
  if (path === null) return null;
  let size: number;
  try {
    size = await deps.size(path);
  } catch {
    throw new PoiFileError({ kind: 'storage' });
  }
  if (size > POI_LIMITS.openBytesMax) throw new PoiFileError({ kind: 'invalid', reason: 'length' });
  try {
    return { name: basename(path), bytes: await deps.read(path) };
  } catch {
    throw new PoiFileError({ kind: 'storage' });
  }
}

/** 保存の画面で選んだパスへ書く。拡張子が違えば足す。保存したファイルの名前を返す。 */
export async function savePoiFile(deps: PoiFileDeps, request: PoiFileSave): Promise<string | null> {
  const picked = await deps.pickSave(request.name, request.extension);
  if (picked === null || picked === '') return null;
  const path = extname(picked).toLowerCase() === `.${request.extension}` ? picked : `${picked}.${request.extension}`;
  try {
    await deps.write(path, request.bytes);
  } catch {
    throw new PoiFileError({ kind: 'storage' });
  }
  return basename(path);
}

export function registerPoiFileIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, deps: PoiFileDeps, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  handle(POI_CHANNELS.fileOpen, () => openPoiFile(deps));
  handle(POI_CHANNELS.fileSave, (v) => {
    const request = parsePoiFileSave(v);
    if (request === null) throw new PoiFileError({ kind: 'invalidArgument' });
    return savePoiFile(deps, request);
  });
}

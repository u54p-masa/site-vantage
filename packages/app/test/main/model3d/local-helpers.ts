// ローカルの保存先の試験の共通(一時フォルダの根・中身の見本・fs の見張り)。
import { randomUUID } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import * as fsp from 'node:fs/promises';
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { LocalStorageProvider, type LocalStorageOptions } from '../../../src/main/model3d/local-storage.ts';
import { realFs, type LocalFs } from '../../../src/main/model3d/local-files.ts';
import type { Area, FileRole, LibraryItemInput, PlacementInput, PlacementScope, RecordId } from '../../../src/main/model3d/storage-provider.ts';
import { useTmp } from '../helpers.ts';

export { useTmp };

export const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
export const PLACEMENTS: Area = { kind: 'placements', scope: SCOPE };
export const LIBRARY: Area = { kind: 'library' };

export const uuid = (): string => randomUUID();

export function placementInput(over: Partial<PlacementInput> = {}): PlacementInput {
  return {
    title: 'T',
    description: 'memo',
    position: { x: 1, y: 2, z: 3 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    attributes: [
      { name: 'RvcPoiModel', value: 'mmview' },
      { name: 'mmviewFileName', value: 'a.glb' },
    ],
    held: { poiType: 9 },
    ...over,
  };
}

export function itemInput(over: Partial<LibraryItemInput> = {}): LibraryItemInput {
  return { categoryName: 'C', title: 'I', fileName: 'm.glb', thumbnailFileName: null, boundingBoxOriginCorrectionType: 'none', ...over };
}

/** 偽の statfs(空きを決める)。 */
export const statfsOf = (free: number) => async () => ({ bavail: free, bsize: 1 });

export async function makeStorage(root: string, over: Partial<LocalStorageOptions> = {}): Promise<LocalStorageProvider> {
  return LocalStorageProvider.create({ root, statfs: statfsOf(1024 ** 4), ...over });
}

/** 準備を 1 つ書き終える。 */
export async function prepareBytes(storage: LocalStorageProvider, op: string, area: Area, role: FileRole, name: string, bytes: Uint8Array | string): Promise<void> {
  const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
  const w = await storage.prepare(op, area, role, name, data.length);
  await w.write(0, data);
  await w.finish();
}

/** モデルとアイコン付きの配置を公開する。 */
export async function placeWithFiles(storage: LocalStorageProvider, scope: PlacementScope = SCOPE, model = 'a.glb'): Promise<{ id: RecordId; version: string; op: string }> {
  const op = uuid();
  const area: Area = { kind: 'placements', scope };
  await prepareBytes(storage, op, area, 'model', model, 'model-bytes');
  await prepareBytes(storage, op, area, 'icon', 'icon.png', 'png');
  const r = await storage.putPlacement(scope, null, placementInput({ attributes: [{ name: 'mmviewFileName', value: model }] }), null, op);
  return { ...r, op };
}

/** 根の下のファイルとフォルダの相対パスの一覧(区切りは /)。 */
export function tree(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      out.push(relative(root, p).split(sep).join('/'));
      if (statSync(p).isDirectory()) walk(p);
    }
  };
  walk(root);
  return out.sort();
}

export type FsEvent = { readonly op: string; readonly path: string; readonly to?: string };

/** fs の見張り。open の手の write・sync・close も記録する。hooks は呼ぶ前に差し込む(投げれば失敗)。 */
export function watchedFs(hooks: { before?: (e: FsEvent) => void | Promise<void> } = {}): { readonly fs: LocalFs; readonly events: FsEvent[] } {
  const events: FsEvent[] = [];
  const note = async (e: FsEvent): Promise<void> => {
    events.push(e);
    await hooks.before?.(e);
  };
  const wrapHandle = (h: FileHandle, path: string): FileHandle =>
    new Proxy(h, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver) as unknown;
        if ((prop === 'write' || prop === 'sync' || prop === 'close') && typeof value === 'function') {
          return async (...args: unknown[]) => {
            await note({ op: prop, path });
            return (value as (...a: unknown[]) => unknown).apply(target, args);
          };
        }
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
  const fs: LocalFs = {
    ...realFs,
    open: (async (path: string, flags?: string, mode?: number) => {
      await note({ op: 'open', path: String(path) });
      return wrapHandle(await fsp.open(path, flags, mode), String(path));
    }) as LocalFs['open'],
    rename: async (from, to) => {
      await note({ op: 'rename', path: String(from), to: String(to) });
      return fsp.rename(from, to);
    },
    rm: async (path, options) => {
      await note({ op: 'rm', path: String(path) });
      return fsp.rm(path, options);
    },
    unlink: async (path) => {
      await note({ op: 'unlink', path: String(path) });
      return fsp.unlink(path);
    },
  };
  return { fs, events };
}

export const errno = (code: string): NodeJS.ErrnoException => Object.assign(new Error(code), { code });

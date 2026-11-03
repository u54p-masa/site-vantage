// Model3dBackend の試験の共通(test-unit/model3d-ipc.yml の共通の注記)。
// 実物の Backend(偽の IVION の上)でサイトを開き、保存先は MemoryStorageProvider の段 A を見張りの包み(vi.spyOn で呼ばれたかを数える)で使い、
// 実物の registerModel3dIpc を偽の ipcMain の上で呼ぶ。見張りは実物のメソッドだけに掛け、実物に無いメソッドを足さない。
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import { type MockInstance, vi } from 'vitest';
import { registerModel3dIpc } from '../../../src/main/ipc.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { Model3dBackend } from '../../../src/main/model3d/model3d-backend.ts';
import type { StorageChange, StorageProvider } from '../../../src/main/model3d/storage-provider.ts';
import type { ResultError } from '../../../src/shared/result.ts';
import { loggedIn, makeBackend } from '../backend-harness.ts';
import { fakeIpcMain } from '../fake-electron.ts';

const mainFrame = { url: 'app://site-vantage/index.html' };
export const appContents = { mainFrame } as unknown as WebContents;
export const trustedEvent = () => ({ sender: appContents, senderFrame: mainFrame }) as unknown as IpcMainInvokeEvent;

/** StorageProvider の口のメソッド(見張りの対象)。 */
export const STORAGE_METHODS = [
  'status',
  'startAuth',
  'onStatusChanged',
  'isRecordId',
  'listPlacements',
  'getPlacement',
  'putPlacement',
  'removePlacement',
  'listLibrary',
  'putItem',
  'removeItem',
  'addCategory',
  'renameCategory',
  'removeCategory',
  'statFile',
  'readFile',
  'prepare',
  'prepareCopy',
  'writeConverted',
  'queryOperation',
  'abortOperation',
  'recover',
  'watch',
  'dispose',
] as const satisfies readonly (keyof StorageProvider)[];
type StorageMethod = (typeof STORAGE_METHODS)[number];
export type StorageSpies = { readonly [K in StorageMethod]: MockInstance<StorageProvider[K]> };

/** 実物の保存先の各メソッドに見張りを掛ける(振る舞いは実物のまま。試験が mockImplementation で替えられる)。 */
export function watchStorage(storage: StorageProvider): StorageSpies {
  const spies = {} as Record<StorageMethod, unknown>;
  for (const name of STORAGE_METHODS) spies[name] = vi.spyOn(storage, name);
  return spies as StorageSpies;
}

/** 呼ばれた口の名前(isRecordId・watch・onStatusChanged・recover を除く操作)。 */
export const operationsCalled = (spies: StorageSpies): string[] =>
  STORAGE_METHODS.filter((n) => !['isRecordId', 'watch', 'onStatusChanged', 'recover', 'dispose'].includes(n) && spies[n].mock.calls.length > 0);

/** 試験が値と種別を読みやすいよう、Result を緩めた形。 */
export interface AnyResult {
  readonly ok: boolean;
  readonly value?: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  readonly error?: ResultError;
}

export interface Model3dHarnessOptions {
  /** 起こす前に見張りへ振る舞いを置く(起動の回収を保留するなど)。 */
  readonly before?: (spies: StorageSpies) => void;
}

export async function model3dHarness(dir: string, options: Model3dHarnessOptions = {}) {
  const m = makeBackend(dir);
  const instance = loggedIn(m);
  await m.b.sitesList();
  const storage = new MemoryStorageProvider({ guarantee: 'A' });
  const spies = watchStorage(storage);
  /** watch に渡った聞き手(対象ごと)。 */
  const listeners: { readonly target: unknown; readonly listener: (change: StorageChange) => void; stopped: boolean }[] = [];
  spies.watch.mockImplementation((target, listener) => {
    const entry = { target, listener, stopped: false };
    listeners.push(entry);
    return () => void (entry.stopped = true);
  });
  options.before?.(spies);
  const sent: { readonly channel: string; readonly payload: unknown; readonly at: number }[] = [];
  const model3d = new Model3dBackend({ storage, sites: m.b, send: (channel, payload) => void sent.push({ channel, payload, at: Date.now() }) });
  const { ipcMain, routes } = fakeIpcMain();
  const appClose = vi.fn();
  registerModel3dIpc(ipcMain, () => appContents, model3d, appClose);
  const call = (channel: string, ...args: unknown[]): Promise<AnyResult> => {
    const route = routes.get(channel);
    if (route === undefined) throw new Error(`未登録のチャネル ${channel}`);
    return route(trustedEvent(), ...args) as Promise<AnyResult>;
  };
  const open = async (siteId = 7): Promise<number> => (await m.b.siteOpen(siteId)).handle;
  return { m, instance, storage, spies, listeners, sent, model3d, routes, call, open, appClose };
}
export type Model3dHarness = Awaited<ReturnType<typeof model3dHarness>>;

export const MIB = 1024 * 1024;
export const OP = '5f0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
export const OP2 = '6a0c6c1e-8a7b-4c3d-9e2f-1a2b3c4d5e6f';
export const RECORD_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

/** 正しい配置の記録の中身。 */
export const placementInput = (over: Record<string, unknown> = {}) => ({
  title: 't',
  description: '',
  position: { x: 0, y: 0, z: 0 },
  quaternion: { x: 0, y: 0, z: 0, w: 1 },
  attributes: [],
  held: {},
  ...over,
});
/** 正しいアイテムの中身。 */
export const itemInput = (over: Record<string, unknown> = {}) => ({
  categoryName: 'c',
  title: 't',
  fileName: 'a.glb',
  thumbnailFileName: null,
  boundingBoxOriginCorrectionType: 'none',
  ...over,
});

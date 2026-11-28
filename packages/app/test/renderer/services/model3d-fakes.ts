// 3D モデルのサービスの試験の共通(実物の型 Model3dBridge から Pick した偽の口。詳細設計 §14.8・§14.9)。
// 既定の戻りはどれも成功で、試験ごとに vi.fn の実装を差し替える。呼び出しの列は log に名前で残す。
import { vi, type Mock } from 'vitest';
import type { FileRefDto, Model3dChanged, Model3dProgress, PlacementInput, PlacementRecord, StorageStatusDto, VersionedDto } from '../../../src/shared/model3d-api.ts';
import { ok, type Result } from '../../../src/shared/result.ts';
import { Model3dBusyService } from '../../../src/renderer/services/model3d-busy.service.ts';
import { Model3dSceneService } from '../../../src/renderer/services/model3d-scene.service.ts';
import { Model3dStorageService, type StorageBridge } from '../../../src/renderer/services/model3d-storage.service.ts';
import { NoticeService } from '../../../src/renderer/services/notice.service.ts';
import type { ModelLoadService } from '../../../src/renderer/services/model-load.service.ts';
import { PlacementCatalogService, type OpenSiteContext } from '../../../src/renderer/services/placement-catalog.service.ts';

type Fn<K extends keyof StorageBridge> = Mock<StorageBridge[K]>;
export type FakeStorageBridge = { [K in keyof StorageBridge]: Fn<K> };

export const MiB = 1024 * 1024;
export const OP_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const STATUS_A: StorageStatusDto = { type: 'local', state: 'ready', placementsWritable: true, libraryWritable: true, maxFileBytes: 1024 * MiB, freeBytes: null, cachesLocally: false, guarantee: 'A' };

export function placementInput(over: Partial<PlacementInput> = {}): PlacementInput {
  return {
    title: 'T',
    description: '',
    position: { x: 0, y: 0, z: 0 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    attributes: [{ name: 'mmviewCadFilename', value: 'a.glb' }],
    held: {},
    ...over,
  };
}

export function record(id: string, version = 'v1', over: Partial<PlacementInput> & { hasIcon?: boolean } = {}): VersionedDto<PlacementRecord> {
  const { hasIcon, ...input } = over;
  return { id, version, writable: true, content: { ...placementInput({ title: id, ...input }), formatVersion: 1, id, siteId: 5, hasIcon: hasIcon ?? false, createdAt: '', updatedAt: '' } };
}

/** 偽の口。log に呼んだ口の名前を順に残す。 */
export function fakeBridge() {
  const log: string[] = [];
  let changed: (e: Model3dChanged) => void = () => undefined;
  let progress: (e: Model3dProgress) => void = () => undefined;
  const fn = <K extends keyof StorageBridge>(name: K, impl: StorageBridge[K]): Fn<K> =>
    vi.fn(((...args: unknown[]) => {
      log.push(name);
      return (impl as (...a: unknown[]) => unknown)(...args);
    }) as StorageBridge[K]);
  const okv = <T,>(v: T) => async (): Promise<Result<T>> => ok(v);
  let writeIds = 0;
  const bridge: FakeStorageBridge = {
    model3dStatus: fn('model3dStatus', okv(STATUS_A)),
    model3dAuthStart: fn('model3dAuthStart', okv(undefined)),
    placementsList: fn('placementsList', okv({ records: [], unreadable: [] })),
    placementGet: fn('placementGet', async (_h, id) => ok(record(id))),
    placementPut: fn('placementPut', async (_h, id) => ok({ id: id ?? 'new-1', version: 'v2' })),
    placementRemove: fn('placementRemove', okv({ filesLeft: false })),
    libraryList: fn('libraryList', okv({ categories: [], items: [], unreadable: [], hiddenCount: 0, catalogVersion: null })),
    libraryPut: fn('libraryPut', async (id) => ok({ id: id ?? 'item-new', version: 'iv1', catalogVersion: 'c2', categoryCreated: false })),
    libraryRemove: fn('libraryRemove', okv({ filesLeft: false })),
    categoryAdd: fn('categoryAdd', okv('c2')),
    categoryRename: fn('categoryRename', okv('c2')),
    categoryRemove: fn('categoryRemove', okv('c2')),
    fileStat: fn('fileStat', okv({ size: 10, version: 'f1' })),
    fileRead: fn('fileRead', async (_r, _o, size) => ok(new Uint8Array(size))),
    prepareBegin: fn('prepareBegin', async () => ok(`w${++writeIds}`)),
    convertedBegin: fn('convertedBegin', async () => ok(`c${++writeIds}`)),
    writeChunk: fn('writeChunk', okv(undefined)),
    writeFinish: fn('writeFinish', okv('fv')),
    writeAbort: fn('writeAbort', okv(undefined)),
    prepareCopy: fn('prepareCopy', okv(undefined)),
    opQuery: fn('opQuery', okv({ state: 'none' as const })),
    opAbort: fn('opAbort', okv(undefined)),
    model3dCancel: fn('model3dCancel', okv(undefined)),
    onModel3dChanged: vi.fn((l: (e: Model3dChanged) => void) => {
      changed = l;
      return () => undefined;
    }),
    onModel3dProgress: vi.fn((l: (e: Model3dProgress) => void) => {
      progress = l;
      return () => undefined;
    }),
  };
  return { bridge, log, fireChanged: (e: Model3dChanged) => changed(e), fireProgress: (e: Model3dProgress) => progress(e) };
}

export function storageHarness() {
  const fake = fakeBridge();
  const busy = new Model3dBusyService();
  const notices = new NoticeService();
  const storage = new Model3dStorageService({ bridge: fake.bridge, busy, notices });
  const scene = new Model3dSceneService();
  return { ...fake, busy, notices, storage, scene };
}

export const flush = async (): Promise<void> => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};

/** 外から解ける約束。 */
export function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

// ---- 目録 ----

export type LoaderPort = Pick<ModelLoadService<unknown>, 'setSite' | 'show' | 'release' | 'reload' | 'adopt' | 'sourceOf'>;

/** 偽の読み込みの口(実物の ModelLoadService の型から Pick)。sources に ID → 読んでいる元を置く。 */
export function fakeLoader() {
  const sources = new Map<string, FileRefDto>();
  const loader = {
    setSite: vi.fn<LoaderPort['setSite']>(),
    show: vi.fn<LoaderPort['show']>(async () => ok(undefined)),
    release: vi.fn<LoaderPort['release']>(),
    reload: vi.fn<LoaderPort['reload']>(async () => ok(undefined)),
    adopt: vi.fn<LoaderPort['adopt']>(),
    sourceOf: vi.fn<LoaderPort['sourceOf']>((id) => sources.get(id) ?? null),
  } satisfies LoaderPort;
  return { loader, sources };
}

export const SITE_CTX: OpenSiteContext = { handle: 7, siteId: 5, instanceUrl: 'https://u' };

export function catalogHarness() {
  const h = storageHarness();
  const { loader, sources } = fakeLoader();
  const catalog = new PlacementCatalogService({ storage: h.storage, scene: h.scene, busy: h.busy, notices: h.notices, loader });
  return { ...h, loader, sources, catalog };
}

/** サイトを開いて一覧を読み終える。 */
export async function openWith(h: ReturnType<typeof catalogHarness>, records: VersionedDto<PlacementRecord>[], ctx: OpenSiteContext = SITE_CTX): Promise<void> {
  h.bridge.placementsList.mockImplementation(async () => {
    h.log.push('placementsList');
    return ok({ records, unreadable: [] });
  });
  h.catalog.siteOpened(ctx);
  await flush();
}

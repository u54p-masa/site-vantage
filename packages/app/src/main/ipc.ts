// IPC の受け口とメインの状態(詳細設計 §3.2・§4.2)。許可したウィンドウの主フレームからだけ受け、引数を確かめ、結果は Result で返す。
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import {
  type AuthView,
  BUNDLE_CAPABILITIES,
  type BundleProgress,
  CHANNELS,
  type ConnectivityChanged,
  type OfflineReason,
  type SiteList,
  type CloudReadNodeRequest,
  type CloudReadRequest,
  MAX_CANCEL_IDS,
  MAX_NAME_LENGTH,
  MAX_URL_LENGTH,
  type DatasetOpened,
  type InstanceList,
  type InstanceView,
  IVION_CAPABILITIES,
  type PoiIcon,
  type PoiList,
  type SettingsInfo,
  type SettingsPatch,
  type SettingsUpdated,
  type FloorView,
  type SiteModel,
  type SiteOpened,
  type SiteView,
  type VolumeList,
  type VolumeLoaded,
  type VolumeSaveRequest,
  type VolumeSaved,
  isIntId,
  isNonEmptyString,
  parseCloudRead,
  parseCloudReadNode,
  parseSettingsPatch,
  parseVolumeSave,
} from '../shared/bridge-api.ts';
import { type CacheDeleteRequest, type CacheDeleteResult, type CacheDownloadRequest, type CacheKind, type CacheSiteUsage, type CacheView, isCacheKind, isPinHandle, isPinId, parseCacheDeleteRequest, parseCacheDownloadRequest } from '../shared/cache-api.ts';
import { type MeasureList, type MeasurePutResult, type MeasureRemoveResult, type Measurement, MEASURE_LIMITS, parseMeasurement } from '../shared/measure.ts';
import type { SiteGeoRef } from '../shared/geo-ref.ts';
import { stat } from 'node:fs/promises';
import type { CacheService } from './cache/cache-service.ts';
import { POI_CHANNELS, type PoiCreate, type PoiDeleteResult, type PoiGroupTree, type PoiUpdate, type PoiWriteResult, parsePoiCreates, parsePoiIds, parsePoiUpdates } from '../shared/poi-api.ts';
import { isUnreachable, opensFromCache } from './offline.ts';
import { type Result, type ResultError, err, ok } from '../shared/result.ts';
import {
  APP_CLOSE_CHANNELS,
  type FileRefDto,
  MODEL3D_CHANNELS,
  MODEL3D_LIMITS,
  isFileRole,
  isHandle,
  isIdString,
  isOffset,
  isOperationId,
  isReadSize,
  isTotalBytes,
  isVersionString,
  isWriteId,
  normalizeCategoryName,
  normalizeFileName,
  parseArea,
  parseFileRef,
  parseLibraryItemInput,
  parsePlacementInput,
  parseWriteCondition,
} from '../shared/model3d-api.ts';
import type { AiBackendHooks } from './ai/ai-service.ts';
import type { MeshBackendHooks } from './mesh/mesh-service.ts';
import type { BimBackendHooks } from './bim/bim-service.ts';
import type { TiledBackendHooks } from './mesh-tiled/tiled-service.ts';
import { type CropBox, findCrop } from '../shared/crop.ts';
import { type PhysicsIndexKey, acceptsPhysicsIndexBytes, acceptsPhysicsIndexChunk, parsePhysicsIndexKey } from '../shared/model-physics.ts';
import { PHYSICS_STORE_INVALID, type PhysicsIndexStore } from './physics-index-store.ts';
import type { PlateBackendHooks } from './plates/plate-service.ts';
import type { Model3dHandlers, OpenSite, SiteScopes } from './model3d/model3d-backend.ts';
import type { PlacementScope } from './model3d/storage-provider.ts';
import { APP_BASE_URL } from './app-protocol.ts';
import type { ResolveHost } from './address-policy.ts';
import { AuthFlow } from './auth-flow.ts';
import type { InstanceStore } from './instance-store.ts';
import { type FetchFn, IvionClient, IvionError, type LoginTokens, type RefreshTokenStore, type SecretSink, readJson, statusError } from './ivion-client.ts';
import type { MeasureStore } from './measure-store.ts';
import { MAX_CONCURRENT_DATASET_OPENS, PIN_CONCURRENT_READS, PIN_INFLIGHT_BYTES, PIN_QUEUED_READS, ReadGate } from './node-fetcher.ts';
import type { OriginAllowlist } from './network-guard.ts';
import { safeLog } from './safe-log.ts';
import type { SettingsStore } from './settings-store.ts';
import { isOlderThanMinimum } from './dataset-compat.ts';
import { type OfflineStore, SiteSession, readJsonArray } from './site-session.ts';
import type { SiteSource } from './site-source.ts';
import type { VolumeStore } from './volume-store.ts';
import type { ViewerBackendHooks } from './viewer/viewer-service.ts';
import { BUNDLE_SITE_ID, datasetIdOf } from './bundle/bundle-rows.ts';
import { BundleSession, bundleVersionSeed } from './bundle/bundle-session.ts';
import { type BundleStore, bundleFileExists, bundleRecordKey, bundleScopeUrl, bundleView } from './bundle/bundle-store.ts';
import type { BundleReaderClient, ExtractEvent } from './bundle/reader-client.ts';
import type { BundleSummary } from './bundle/reader-protocol.ts';
import { BUNDLE_WORK_LIMIT_BYTES } from './bundle/reader/work-store.ts';
import type { BundleRecord } from './settings-store.ts';
import type { MaskBundle } from './mask/mask-backend.ts';
import type { OverlapBundle } from './bundle/overlap-backend.ts';
import type { ReaderOverlapMessage } from '../shared/overlap-api.ts';
import { maskPanosOf } from './mask/mask-panos.ts';

export interface IpcHandlers {
  settingsGet(): SettingsInfo;
  settingsUpdate(patch: SettingsPatch): Promise<SettingsUpdated>;
  instancesList(): Promise<InstanceList>;
  instancesAdd(url: string, name: string | undefined): InstanceView;
  instancesRemove(instanceId: string): Promise<void>;
  instancesSelect(instanceId: string | null): AuthView;
  authStart(): Promise<void>;
  authReopen(): void;
  authCancel(): void;
  authRetry(): Promise<void>;
  authLogout(): void;
  sitesList(): Promise<SiteList>;
  siteOpen(siteId: number): Promise<SiteOpened>;
  siteClose(): void;
  datasetOpen(handle: number, datasetId: number): Promise<DatasetOpened>;
  siteModel(handle: number): Promise<SiteModel>;
  siteGeoRef(handle: number): Promise<SiteGeoRef | null>;
  cloudReadHierarchy(request: CloudReadRequest): Promise<Uint8Array>;
  cloudReadNode(request: CloudReadNodeRequest): Promise<Uint8Array>;
  cloudCancel(requestIds: readonly number[]): void;
  cacheGet(): Promise<CacheView>;
  cacheClear(kind: CacheKind): Promise<void>;
  cachePin(handle: number, includePois: boolean): Promise<string>;
  cacheResume(pinId: string): Promise<void>;
  cacheCheck(pinId: string): Promise<void>;
  cacheCancelPin(pinId: string): Promise<void>;
  cacheUnpin(pinId: string): Promise<void>;
  cacheUsage(): Promise<readonly CacheSiteUsage[]>;
  cacheDeleteScope(request: CacheDeleteRequest): Promise<CacheDeleteResult>;
  cacheDownload(request: CacheDownloadRequest): Promise<string>;
  cacheRefresh(pinId: string): Promise<void>;
  cacheOpenLog(pinId: string): Promise<void>;
  volumeList(handle: number): VolumeList;
  volumeLoad(handle: number, id: string): VolumeLoaded;
  volumeSave(handle: number, request: VolumeSaveRequest): VolumeSaved;
  volumeDelete(handle: number, id: string): void;
  /** 簡易物理の索引のキャッシュ(詳細設計 §65.5.2)。塊で読み書きする。 */
  physicsIndexOpen(handle: number, key: PhysicsIndexKey): number | null;
  physicsIndexRead(handle: number, offset: number, length: number): ArrayBuffer | null;
  physicsIndexPutBegin(handle: number, key: PhysicsIndexKey, bytes: number): boolean;
  physicsIndexPutChunk(handle: number, offset: number, chunk: ArrayBuffer): boolean;
  physicsIndexPutEnd(handle: number): boolean;
  physicsIndexDelete(handle: number): void;
  measureList(handle: number): MeasureList;
  measurePut(handle: number, measurement: Measurement): MeasurePutResult;
  measureRemove(handle: number, id: string): MeasureRemoveResult;
  poisList(handle: number): Promise<PoiList>;
  poiIcon(handle: number, iconId: number): Promise<PoiIcon>;
  poisCreate(handle: number, creates: readonly PoiCreate[]): Promise<PoiWriteResult>;
  poisUpdate(handle: number, updates: readonly PoiUpdate[]): Promise<PoiWriteResult>;
  poisDelete(handle: number, ids: readonly number[]): Promise<PoiDeleteResult>;
  poisGroups(handle: number): Promise<PoiGroupTree>;
  /** 手元の bundle の行を足す(詳細設計 §72.6.4)。取り消しは null。 */
  bundlesAdd(): Promise<InstanceView | null>;
}

/** 送り手の検査: アプリのウィンドウの主フレームで、URL が app://site-vantage/ で始まる。 */
export function isTrustedSender(event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>, app: WebContents | null): boolean {
  if (app === null || event.sender !== app) return false;
  const frame = event.senderFrame;
  if (frame === null || frame !== app.mainFrame) return false;
  return frame.url.startsWith(APP_BASE_URL);
}

const badArgument = (): IvionError => new IvionError('invalidArgument');

/** 試験の口の記録へ渡す 1 回の呼び出し(詳細設計 §3.4)。拒んだ送り手は result を持たない。 */
export interface IpcRecord {
  readonly channel: string;
  readonly args: readonly unknown[];
  readonly result?: Result<unknown>;
  readonly rejected?: true;
}

/** 1 つのチャネルの受け口を登録する関数(送り手の検査・Result への写し・記録を共有する)。 */
export type Registrar = (channel: string, fn: (...args: unknown[]) => unknown) => void;

/** toResultError() を持つ例外(IvionError・StorageError・InvalidArgumentError)。 */
const hasResultError = (error: unknown): error is { toResultError(): ResultError } =>
  error instanceof Error && typeof (error as { toResultError?: unknown }).toResultError === 'function';

/**
 * 受け口の登録(詳細設計 §14.1.1)。registerIpc と registerModel3dIpc が共有する。
 * 例外は toResultError() を持つものだけその値を写し、他は文(URL・パスを含みうる)を捨てて invalid にする。
 */
export function createRegistrar(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, record?: (entry: IpcRecord) => void): Registrar {
  const run = async (fn: (...args: unknown[]) => unknown, args: unknown[]): Promise<Result<unknown>> => {
    try {
      return ok(await fn(...args));
    } catch (error) {
      if (hasResultError(error)) return { ok: false, error: error.toResultError() };
      // 未知の例外の文は URL を含みうるので捨てる。
      safeLog('ipcFailed');
      return err('invalid', { reason: 'response' });
    }
  };
  return (channel, fn) => {
    ipcMain.handle(channel, async (event, ...args: unknown[]): Promise<Result<unknown>> => {
      if (!isTrustedSender(event, getApp())) {
        record?.({ channel, args, rejected: true });
        throw new Error('信頼できない送り手');
      }
      const result = await run(fn, args);
      record?.({ channel, args, result });
      return result;
    });
  };
}

export function registerIpc(ipcMain: Pick<IpcMain, 'handle'>, getApp: () => WebContents | null, handlers: IpcHandlers, record?: (entry: IpcRecord) => void): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const instanceId = (v: unknown): string => {
    if (!isNonEmptyString(v)) throw badArgument();
    return v;
  };
  const intId = (v: unknown): number => {
    if (!isIntId(v)) throw badArgument();
    return v;
  };
  const read = (v: unknown): CloudReadRequest => {
    const request = parseCloudRead(v);
    if (request === null) throw badArgument();
    return request;
  };
  handle(CHANNELS.settingsGet, () => handlers.settingsGet());
  handle(CHANNELS.settingsUpdate, (v) => {
    const patch = parseSettingsPatch(v);
    if (patch === null) throw badArgument();
    return handlers.settingsUpdate(patch);
  });
  handle(CHANNELS.instancesList, () => handlers.instancesList());
  handle(CHANNELS.instancesAdd, (url, name) => {
    if (typeof url !== 'string' || url.length > MAX_URL_LENGTH || (name !== undefined && (typeof name !== 'string' || name.length > MAX_NAME_LENGTH))) throw badArgument();
    return handlers.instancesAdd(url, name);
  });
  handle(CHANNELS.instancesRemove, (id) => handlers.instancesRemove(instanceId(id)));
  handle(CHANNELS.instancesSelect, (id) => handlers.instancesSelect(id === null ? null : instanceId(id)));
  handle(CHANNELS.authStart, () => handlers.authStart());
  handle(CHANNELS.authReopen, () => handlers.authReopen());
  handle(CHANNELS.authCancel, () => handlers.authCancel());
  handle(CHANNELS.authRetry, () => handlers.authRetry());
  handle(CHANNELS.authLogout, () => handlers.authLogout());
  handle(CHANNELS.sitesList, () => handlers.sitesList());
  handle(CHANNELS.siteOpen, (id) => handlers.siteOpen(intId(id)));
  handle(CHANNELS.siteClose, () => handlers.siteClose());
  handle(CHANNELS.datasetOpen, (h, d) => handlers.datasetOpen(intId(h), intId(d)));
  handle(CHANNELS.siteModel, (h) => handlers.siteModel(intId(h)));
  handle(CHANNELS.siteGeoRef, (h) => handlers.siteGeoRef(intId(h)));
  handle(CHANNELS.cloudReadHierarchy, (v) => handlers.cloudReadHierarchy(read(v)));
  handle(CHANNELS.cloudReadNode, (v) => {
    const request = parseCloudReadNode(v);
    if (request === null) throw badArgument();
    return handlers.cloudReadNode(request);
  });
  handle(CHANNELS.cloudCancel, (v) => {
    if (!Array.isArray(v) || v.length > MAX_CANCEL_IDS || !v.every(isIntId)) throw badArgument();
    handlers.cloudCancel(v);
  });
  const pinId = (v: unknown): string => {
    if (!isPinId(v)) throw badArgument();
    return v;
  };
  handle(CHANNELS.cacheGet, () => handlers.cacheGet());
  handle(CHANNELS.cacheClear, (kind) => {
    if (!isCacheKind(kind)) throw badArgument();
    return handlers.cacheClear(kind);
  });
  handle(CHANNELS.cachePin, (h, includePois) => {
    if (!isPinHandle(h) || (includePois !== undefined && typeof includePois !== 'boolean')) throw badArgument();
    return handlers.cachePin(h, includePois === true);
  });
  handle(CHANNELS.cacheResume, (id) => handlers.cacheResume(pinId(id)));
  handle(CHANNELS.cacheCheck, (id) => handlers.cacheCheck(pinId(id)));
  handle(CHANNELS.cacheCancelPin, (id) => handlers.cacheCancelPin(pinId(id)));
  handle(CHANNELS.cacheUnpin, (id) => handlers.cacheUnpin(pinId(id)));
  // インスタンス単位・サイト単位の削除(詳細設計 §35.2)。
  handle(CHANNELS.cacheUsage, () => handlers.cacheUsage());
  handle(CHANNELS.cacheDeleteScope, (v) => {
    const request = parseCacheDeleteRequest(v);
    if (request === null) throw badArgument();
    return handlers.cacheDeleteScope(request);
  });
  // サイトごとのダウンロード(詳細設計 §49.2)。
  handle(CHANNELS.cacheDownload, (v) => {
    const request = parseCacheDownloadRequest(v);
    if (request === null) throw badArgument();
    return handlers.cacheDownload(request);
  });
  handle(CHANNELS.cacheRefresh, (id) => handlers.cacheRefresh(pinId(id)));
  // 取得できなかったときのログ(詳細設計 §49.10)。パスはメインが PIN の台帳から引き、レンダラは PIN の ID だけを渡す。
  handle(CHANNELS.cacheOpenLog, (id) => handlers.cacheOpenLog(pinId(id)));
  // 体積の記録(詳細設計 §11.10)。ID はメインが発番した記録の ID で、パスはメインが決める。
  const recordId = (v: unknown): string => {
    if (!isNonEmptyString(v) || v.length > 64) throw badArgument();
    return v;
  };
  handle(CHANNELS.volumeList, (h) => handlers.volumeList(intId(h)));
  handle(CHANNELS.volumeLoad, (h, id) => handlers.volumeLoad(intId(h), recordId(id)));
  handle(CHANNELS.volumeSave, (h, v) => {
    const request = parseVolumeSave(v);
    if (request === null) throw badArgument();
    return handlers.volumeSave(intId(h), request);
  });
  handle(CHANNELS.volumeDelete, (h, id) => handlers.volumeDelete(intId(h), recordId(id)));
  // 簡易物理の索引のキャッシュ(詳細設計 §65.5.2)。置き場はメインが組で決め、鍵の形・塊と全体の長さ・位置を確かめる(控えに照らす検証はハンドラ)。
  const physicsKey = (v: unknown): PhysicsIndexKey => {
    const key = parsePhysicsIndexKey(v);
    if (key === null) throw badArgument();
    return key;
  };
  const physicsOffset = (v: unknown): number => {
    if (!Number.isSafeInteger(v) || (v as number) < 0) throw badArgument();
    return v as number;
  };
  handle(CHANNELS.physicsIndexOpen, (h, k) => {
    const handleId = intId(h);
    return handlers.physicsIndexOpen(handleId, physicsKey(k));
  });
  handle(CHANNELS.physicsIndexRead, (h, o, l) => {
    const handleId = intId(h);
    const offset = physicsOffset(o);
    if (!acceptsPhysicsIndexChunk(l) || !Number.isSafeInteger(offset + l)) throw badArgument();
    return handlers.physicsIndexRead(handleId, offset, l);
  });
  handle(CHANNELS.physicsIndexPutBegin, (h, k, b) => {
    const handleId = intId(h);
    const key = physicsKey(k);
    if (!acceptsPhysicsIndexBytes(b)) throw badArgument();
    return handlers.physicsIndexPutBegin(handleId, key, b);
  });
  handle(CHANNELS.physicsIndexPutChunk, (h, o, c) => {
    const handleId = intId(h);
    const offset = physicsOffset(o);
    if (!(c instanceof ArrayBuffer) || !acceptsPhysicsIndexChunk(c.byteLength)) throw badArgument();
    return handlers.physicsIndexPutChunk(handleId, offset, c);
  });
  handle(CHANNELS.physicsIndexPutEnd, (h) => handlers.physicsIndexPutEnd(intId(h)));
  handle(CHANNELS.physicsIndexDelete, (h) => handlers.physicsIndexDelete(intId(h)));
  handle(CHANNELS.measureList, (h) => handlers.measureList(intId(h)));
  handle(CHANNELS.measurePut, (h, v) => {
    const handleId = intId(h);
    const measurement = parseMeasurement(v);
    if (measurement === null) throw badArgument();
    return handlers.measurePut(handleId, measurement);
  });
  handle(CHANNELS.measureRemove, (h, id) => {
    const handleId = intId(h);
    if (!isNonEmptyString(id) || id.length > MEASURE_LIMITS.idLength) throw badArgument();
    return handlers.measureRemove(handleId, id);
  });
  handle(CHANNELS.poisList, (h) => handlers.poisList(intId(h)));
  handle(CHANNELS.poiIcon, (h, i) => handlers.poiIcon(intId(h), intId(i)));
  // POIツールの書き込み(詳細設計 §26.2)。
  const need = <T>(value: T | null): T => {
    if (value === null) throw badArgument();
    return value;
  };
  handle(POI_CHANNELS.create, (h, v) => {
    const handleId = intId(h);
    return handlers.poisCreate(handleId, need(parsePoiCreates(v)));
  });
  handle(POI_CHANNELS.update, (h, v) => {
    const handleId = intId(h);
    return handlers.poisUpdate(handleId, need(parsePoiUpdates(v)));
  });
  handle(POI_CHANNELS.remove, (h, v) => {
    const handleId = intId(h);
    return handlers.poisDelete(handleId, need(parsePoiIds(v)));
  });
  handle(POI_CHANNELS.groups, (h) => handlers.poisGroups(intId(h)));
  // 手元の bundle(詳細設計 §72.6.5)。パスは main がダイアログで決めるので、レンダラの引数は見ない。
  handle(CHANNELS.bundlesAdd, () => handlers.bundlesAdd());
}

/**
 * 3D モデルと app:close の受け口(詳細設計 §14.4)。形と上限を shared/model3d-api.ts の検証関数で確かめ、違反は保存先へ渡さず invalidArgument にする。
 * ID の形は見ず(Model3dBackend が保存先の isRecordId に問う)、取り回し番号の引き当ても Model3dBackend が行う。
 * appClose は閉じる要求を送る前なら invalidArgument を投げる(詳細設計 §14.8.4)。
 */
export function registerModel3dIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  getApp: () => WebContents | null,
  handlers: Model3dHandlers,
  appClose: () => void,
  record?: (entry: IpcRecord) => void,
): void {
  const handle = createRegistrar(ipcMain, getApp, record);
  const C = MODEL3D_CHANNELS;
  const need = <T>(value: T | null): T => {
    if (value === null) throw badArgument();
    return value;
  };
  const is = <T>(guard: (v: unknown) => v is T) => (v: unknown): T => {
    if (!guard(v)) throw badArgument();
    return v;
  };
  const orNull = <T>(check: (v: unknown) => T) => (v: unknown): T | null => (v === null ? null : check(v));
  const handleArg = is(isHandle);
  const id = is(isIdString);
  const version = is(isVersionString);
  const opId = is(isOperationId);
  const category = (v: unknown): string => need(normalizeCategoryName(v));
  const fileName = (v: unknown): string => need(normalizeFileName(v));
  const ref = (v: unknown): FileRefDto => need(parseFileRef(v));
  const role = is(isFileRole);
  const total = is(isTotalBytes);
  const chunk = (v: unknown): Uint8Array => {
    if (!(v instanceof Uint8Array) || v.byteLength < 1 || v.byteLength > MODEL3D_LIMITS.chunkBytes) throw badArgument();
    return v;
  };

  handle(C.status, () => handlers.status());
  handle(C.authStart, () => handlers.authStart());
  handle(C.placementsList, (h) => handlers.placementsList(handleArg(h)));
  handle(C.placementGet, (h, i) => handlers.placementGet(handleArg(h), id(i)));
  handle(C.placementPut, (h, i, input, v, op) =>
    handlers.placementPut(handleArg(h), orNull(id)(i), need(parsePlacementInput(input)), orNull(version)(v), orNull(opId)(op)),
  );
  handle(C.placementRemove, (h, i, v) => handlers.placementRemove(handleArg(h), id(i), version(v)));
  handle(C.libraryList, () => handlers.libraryList());
  handle(C.libraryPut, (i, input, v, create, op) =>
    handlers.libraryPut(orNull(id)(i), need(parseLibraryItemInput(input)), orNull(version)(v), orNull(category)(create), orNull(opId)(op)),
  );
  handle(C.libraryRemove, (i, v) => handlers.libraryRemove(id(i), version(v)));
  handle(C.categoryAdd, (name) => handlers.categoryAdd(category(name)));
  handle(C.categoryRename, (from, to) => handlers.categoryRename(category(from), category(to)));
  handle(C.categoryRemove, (name) => handlers.categoryRemove(category(name)));
  handle(C.fileStat, (r) => handlers.fileStat(ref(r)));
  handle(C.fileRead, (r, offset, size, v) => {
    if (!isOffset(offset) || !isReadSize(size) || !Number.isSafeInteger(offset + size)) throw badArgument();
    return handlers.fileRead(ref(r), offset, size, version(v));
  });
  handle(C.prepareBegin, (op, area, r, name, bytes) => handlers.prepareBegin(opId(op), need(parseArea(area)), role(r), fileName(name), total(bytes)));
  handle(C.convertedBegin, (r, bytes, condition) => handlers.convertedBegin(ref(r), total(bytes), need(parseWriteCondition(condition))));
  handle(C.writeChunk, (w, offset, bytes) => handlers.writeChunk(is(isWriteId)(w), is(isOffset)(offset), chunk(bytes)));
  handle(C.writeFinish, (w) => handlers.writeFinish(is(isWriteId)(w)));
  handle(C.writeAbort, (w) => handlers.writeAbort(is(isWriteId)(w)));
  handle(C.prepareCopy, (op, from, r, name) => handlers.prepareCopy(opId(op), ref(from), role(r), fileName(name)));
  handle(C.opQuery, (op) => handlers.opQuery(opId(op)));
  handle(C.opAbort, (op) => handlers.opAbort(opId(op)));
  handle(C.cancel, (op) => handlers.cancel(opId(op)));
  handle(APP_CLOSE_CHANNELS.close, () => appClose());
}

/** 普通のファイルとしてあるか(ログを開く前の確かめ)。 */
const fileExists = async (path: string): Promise<boolean> => (await stat(path).catch(() => null))?.isFile() === true;

export interface BackendDeps {
  readonly settings: SettingsStore;
  readonly instances: InstanceStore;
  /** 計測のファイル(詳細設計 §13.3)。 */
  readonly measures: Pick<MeasureStore, 'list' | 'put' | 'remove' | 'removeInstance'>;
  /** プロジェクトエクスプローラーの保存(詳細設計 §63.3)。インスタンスの削除で消す。 */
  readonly projects?: { removeInstance(instanceId: string): void };
  /** ビュープリセットの保存(詳細設計 §70.3)。インスタンスの削除で消す。 */
  readonly viewPresets?: { removeInstance(instanceId: string): void };
  readonly tokens: RefreshTokenStore & { readonly encryptionAvailable: boolean };
  readonly allowlist: Pick<OriginAllowlist, 'setInstances' | 'addSigned' | 'clearSigned'>;
  readonly fetch: FetchFn;
  readonly resolveHost: ResolveHost;
  readonly openExternal: (url: string) => void | Promise<void>;
  /** shell.openPath(成功なら空の文字列)と shell.showItemInFolder。無ければログを開けない(詳細設計 §49.10)。 */
  readonly openPath?: (path: string) => Promise<string>;
  readonly showItemInFolder?: (path: string) => void;
  readonly osLanguage: 'ja' | 'en';
  readonly send: (event: { readonly instanceId: string } & AuthView) => void;
  /** キャッシュと PIN(詳細設計 §8)。 */
  readonly cache: CacheService;
  /** connectivity:changed(詳細設計 §8.10.5)。 */
  readonly sendConnectivity?: (event: ConnectivityChanged) => void;
  /** 試験の口だけが置く(詳細設計 §3.4)。 */
  readonly onSecret?: SecretSink;
  /** 体積の計測の記録(詳細設計 §11.9)。 */
  readonly volumes: Pick<VolumeStore, 'list' | 'load' | 'save' | 'delete' | 'removeInstance'>;
  /** 簡易物理の索引のキャッシュ(詳細設計 §65.5)。無ければ読めず書けない。 */
  readonly physicsIndex?: Pick<PhysicsIndexStore, 'open' | 'openedBytes' | 'read' | 'beginPut' | 'putProgress' | 'putChunk' | 'endPut' | 'abortPut' | 'removeSite' | 'removeInstance'>;
  /** AI のラベル付け(詳細設計 §15.1.4): 開いたサイトを渡し、閉じる・ログイン状態の喪失で実行を取り消し、インスタンスの削除でラベルを消す。 */
  readonly ai?: AiBackendHooks;
  /** メッシュ化(詳細設計 §17.1.6): 開いたサイトを渡し、閉じる・選択の変更・ログイン状態の喪失で実行を取り消して作業を捨てる。 */
  readonly mesh?: MeshBackendHooks;
  /** タイル化メッシュ(詳細設計 §19.4.1)。サイト・インスタンス・ログインの変化を伝える。 */
  readonly tiled?: TiledBackendHooks;
  /** 部材の当てはめ(詳細設計 §18.1.5): 開いたサイトを渡し、閉じる・選択の変更・ログイン状態の喪失で実行と書き出しを取り消す。インスタンスの削除では記録を消さない。 */
  readonly bim?: BimBackendHooks;
  /** プレートの読み取り(詳細設計 §16.1.4): 開いたサイトを渡し、閉じる・ログイン状態の喪失で実行を取り消し、インスタンスの削除でデータベースのフォルダを消す。 */
  readonly plates?: PlateBackendHooks;
  /** パノラマの表示と 2D フロアマップ(詳細設計 §21.3.4): 開いたサイトと PIN の読み手を渡し、閉じる・ログイン状態の喪失を伝える。 */
  readonly viewer?: ViewerBackendHooks;
  /** 手元の bundle の行(詳細設計 §72.6.4)。下の bundle の口と同じく省ける。無ければ bundle の入口は使えない。 */
  readonly bundles?: BundleStore;
  /** ファイルを選ぶダイアログ。取り消しは null。 */
  readonly pickBundle?: () => Promise<string | null>;
  /** 読み取りプロセスを起こす(§72.5.1)。onExtract は解凍の通知、onExit は子の終了、onOverlap は重なりの整理の知らせ(§74.3.1)。 */
  readonly openReader?: (hooks: { readonly onExtract: (event: ExtractEvent) => void; readonly onExit: () => void; readonly onOverlap: (message: ReaderOverlapMessage) => void }) => BundleReaderClient;
  /** 重なりの整理の知らせに開いた bundle の handle を付けて渡す(OverlapBackend.received。§74.3.1)。 */
  readonly overlapReceived?: (handle: number, message: ReaderOverlapMessage) => void;
  /** 作業フォルダの根(userData/bundle-work。§72.4)。 */
  readonly bundleWorkRoot?: string;
  /** 普通のファイルとしてあるか(既定は isRegularFile)。bundleFileExists が時間切れ(BUNDLE_STAT_TIMEOUT_MS)を付けて呼ぶ(§72.6.3)。 */
  readonly fileExists?: (path: string) => Promise<boolean>;
  /** bundle:progress(§72.6.5)。 */
  readonly sendBundleProgress?: (event: BundleProgress) => void;
  /** サイトを閉じるたびに呼ぶ(マスクの書き出しを中止し、出力先と最後の出力を忘れる。MaskBackend.bundleClosed。§73.8。マスクのヘルパーを止める。§73.12.6)。待たない。 */
  readonly bundleClosed?: () => void;
}

interface Connection {
  readonly client: IvionClient;
  readonly flow: AuthFlow;
}

/** メインの状態: 選択中のインスタンス・インスタンスごとの接続・開いているサイト(選択はメインが持つ)。 */
export class Backend implements IpcHandlers, SiteScopes {
  readonly #deps: BackendDeps;
  readonly #connections = new Map<string, Connection>();
  readonly #gate = new ReadGate();
  readonly #openGate = new ReadGate(MAX_CONCURRENT_DATASET_OPENS, Number.POSITIVE_INFINITY);
  /** PIN の仕事の門(表示の門と別。詳細設計 §8.6.2)。 */
  readonly #pinGate = new ReadGate(PIN_CONCURRENT_READS, PIN_INFLIGHT_BYTES, PIN_QUEUED_READS);
  readonly #pinOpenGate = new ReadGate(MAX_CONCURRENT_DATASET_OPENS, Number.POSITIVE_INFINITY);
  /** site:open の世代(PIN の仕事のセッションも取り回し番号を進めるので別に数える)。 */
  #openGeneration = 0;
  /** インスタンスごとのキャッシュから開く理由(null はオンラインでログイン済み)。 */
  readonly #offline = new Map<string, OfflineReason | null>();
  /** sites:list で控えたサイトの行(PIN の表示名。インスタンス ID|サイト ID)。 */
  readonly #siteRows = new Map<string, SiteView>();
  #selectedId: string | null = null;
  /** 開いているサイトの読み込みの口(詳細設計 §72.1)。 */
  #session: SiteSource | null = null;
  /** 開いているサイトが IVION のサイトのときだけ #session と同じもの。IVION にしか無い操作はこちらから呼ぶ(§72.1)。 */
  #ivion: SiteSession | null = null;
  /** 開いているサイトが bundle のときだけ #session と同じもの(§72.6.4)。 */
  #bundle: BundleSession | null = null;
  /** 開いている bundle の取り回し番号・パス・読み取りプロセス(#bundle と同時に置き、同時に消す。マスクの口が引く。§73.3)。 */
  #maskBundle: MaskBundle | null = null;
  /** 開いている bundle の取り回し番号・読み取りプロセス・データセットの数(#maskBundle と同時に置き、同時に消す。重なりの整理の口が引く。§74.3.1)。 */
  #overlapBundle: OverlapBundle | null = null;
  /** bundle を開いている途中の読み取りプロセス(siteClose で閉じる。§72.6.4)。 */
  #pendingReader: BundleReaderClient | null = null;
  /** 開いているサイトの記録の鍵(IVION はインスタンスの ID、bundle は bundleRecordKey(serial)。§72.6.1)。 */
  #recordKey: string | null = null;
  /** 開いているサイトの取り回し番号・インスタンス ID・サイト ID の組(体積の記録の対象。§11.1)。 */
  #volumeTarget: { readonly handle: number; readonly instanceId: string; readonly siteId: number } | null = null;
  /** 開いているサイトの ID(計測の口が引く)。 */
  #sessionSiteId = -1;
  /** 開いているサイトの配置の範囲(詳細設計 §14.4.1)。 */
  #scope: PlacementScope | null = null;
  readonly #siteListeners = new Set<(site: OpenSite | null) => void>();
  #nextHandle = 1;
  /** インスタンスごとの版の判定(真は 11.9.5 より古い)。 */
  readonly #oldVersion = new Map<string, boolean>();
  /** 直近の一覧にあるサイトの ID。 */
  #siteIds = new Set<number>();
  /** 応答した読み込みと解凍の数。 */
  #completed = 0;
  #decompressed = 0;

  constructor(deps: BackendDeps) {
    this.#deps = deps;
    this.#syncAllowlist();
    for (const i of deps.instances.list()) this.#connect(i.id, i.url);
    deps.cache.bind({
      instanceName: (id) => this.#deps.instances.get(id)?.name,
      loggedIn: (id) => this.#connections.get(id)?.client.view.state === 'loggedIn',
      offline: (id) => this.#reasonOf(id) !== null,
      openSource: (id, siteId) => this.#pinSource(id, siteId),
      siteBody: (id, siteId, name) => {
        const row = this.#siteRows.get(`${id}|${siteId}`) ?? { id: siteId, name, description: '' };
        return new TextEncoder().encode(JSON.stringify({ id: row.id, name: row.name, description: row.description }));
      },
    });
  }

  /** キャッシュから開く理由(詳細設計 §8.10.1)。 */
  #reasonOf(id: string): OfflineReason | null {
    const client = this.#connections.get(id)?.client;
    return client === undefined ? 'notLoggedIn' : opensFromCache(client.view.state, client.connectivity);
  }

  /** ログインと接続の状態が変わるたびに求め直し、変わったら切り替える(詳細設計 §8.10.2)。 */
  #evaluate(id: string): void {
    const connection = this.#connections.get(id);
    if (connection === undefined) return;
    const reason = this.#reasonOf(id);
    const before = this.#offline.has(id) ? this.#offline.get(id) : undefined;
    this.#offline.set(id, reason);
    if (before === undefined || before === reason) return;
    const client = connection.client;
    const event: { -readonly [K in keyof ConnectivityChanged]: ConnectivityChanged[K] } = { instanceId: id, connectivity: reason === null ? 'online' : 'offline', reason, lastOnlineAt: client.lastOnlineAt };
    const session = this.#selectedId === id ? this.#ivion : null;
    if (reason !== null && before === null) {
      this.#deps.cache.stopInstance(id);
      if (this.#selectedId === id && (session === null || !session.offline)) {
        const pin = session === null ? undefined : this.#deps.cache.offlinePins(id).find((p) => p.siteId === session.siteId);
        if (session !== null && pin !== undefined) {
          event.reopenDatasets = session.goOffline(this.#deps.cache.offlineStore(pin));
        } else {
          // 開けるサイトでなければ閉じる(§4.7)。
          if (session !== null) event.closedSiteId = session.siteId;
          this.siteClose();
        }
      }
    }
    if (reason === null && session !== null && session.offline) {
      void session
        .goOnline()
        .then(() => this.#deps.cache.onOnline(id, session.siteId))
        .catch(() => undefined);
    } else if (reason === null) {
      this.#deps.cache.onOnline(id, null);
    }
    this.#deps.sendConnectivity?.(event);
  }

  #syncAllowlist(): void {
    this.#deps.allowlist.setInstances(this.#deps.instances.list().map((i) => i.url));
  }

  #connect(id: string, url: string): Connection {
    const client = new IvionClient({
      instanceId: id,
      baseUrl: url,
      fetch: this.#deps.fetch,
      tokens: this.#deps.tokens,
      onChanged: (view) => {
        this.#deps.send({ instanceId: id, ...view });
        this.#evaluate(id);
      },
      // ログアウト・更新の拒否は onChanged の判定(§8.10.2)で閉じるか、PIN のサイトならキャッシュの読みへ切り替える。
      onSessionLost: () => {
        this.#deps.cache.stopInstance(id);
        if (this.#selectedId === id) {
          this.#deps.ai?.sessionLost();
          this.#deps.mesh?.sessionLost();
          this.#deps.tiled?.sessionLost();
          this.#deps.plates?.sessionLost();
          this.#deps.bim?.sessionLost();
          this.#deps.viewer?.sessionLost();
        }
      },
      onConnectivity: () => this.#evaluate(id),
      loadUser: true,
      ...(this.#deps.onSecret === undefined ? {} : { onSecret: this.#deps.onSecret }),
    });
    const flow = new AuthFlow({ client, openExternal: this.#deps.openExternal, isRegistered: () => this.#deps.instances.get(id) !== undefined });
    const connection = { client, flow };
    this.#connections.set(id, connection);
    this.#offline.set(id, this.#reasonOf(id));
    return connection;
  }

  #selected(): Connection {
    const connection = this.#selectedId === null ? undefined : this.#connections.get(this.#selectedId);
    if (connection === undefined) throw badArgument();
    return connection;
  }

  #view(id: string, url: string, name: string): InstanceView {
    const client = this.#connections.get(id)?.client;
    const reason = this.#reasonOf(id);
    return { id, kind: 'ivion', url, name, auth: client?.view.state ?? 'loggedOut', connectivity: reason === null ? 'online' : 'offline', reason, lastOnlineAt: client?.lastOnlineAt ?? null };
  }

  settingsGet(): SettingsInfo {
    return { settings: this.#deps.settings.settings, osLanguage: this.#deps.osLanguage, encryptionAvailable: this.#deps.tokens.encryptionAvailable, loadFailed: this.#deps.settings.loadFailed };
  }

  /** サイトごとの設定の鍵: 登録済みの IVION のインスタンスか、今開いている bundle の記録の鍵(詳細設計 §72.6.4)。 */
  #acceptsRecordKey(id: string): boolean {
    return this.#deps.instances.get(id) !== undefined || (this.#bundle !== null && this.#recordKey === id);
  }

  /** クロップの箱とドールハウスの状態はインスタンスが登録済み(か開いている bundle の鍵)のときだけ受け、タイル化の条件は今の値と合わせて確かめる(詳細設計 §10.3.1・§12.3.2・§19.2.2)。キャッシュの上限は確かめてから当てる(§8.3)。 */
  async settingsUpdate(patch: SettingsPatch): Promise<SettingsUpdated> {
    if (patch.crop !== undefined && !this.#acceptsRecordKey(patch.crop.instanceId)) throw badArgument();
    if (patch.paneCrop !== undefined && !this.#acceptsRecordKey(patch.paneCrop.instanceId)) throw badArgument();
    if (patch.hideVolume !== undefined && !this.#acceptsRecordKey(patch.hideVolume.instanceId)) throw badArgument();
    if (patch.physicsVoxel !== undefined && !this.#acceptsRecordKey(patch.physicsVoxel.instanceId)) throw badArgument();
    if (patch.dollhouse !== undefined && !this.#acceptsRecordKey(patch.dollhouse.instanceId)) throw badArgument();
    if (patch.poiFilter !== undefined && !this.#acceptsRecordKey(patch.poiFilter.instanceId)) throw badArgument();
    if (!this.#deps.settings.acceptsTiledPatch(patch)) throw badArgument();
    if (!this.#deps.settings.acceptsBimPatch(patch)) throw badArgument();
    if (patch.cacheLimits !== undefined) {
      await this.#deps.cache.ready;
      this.#deps.cache.checkLimits(patch.cacheLimits);
    }
    const updated = this.#deps.settings.patch(patch);
    if (patch.aiLabel !== undefined) this.#deps.ai?.settingsChanged();
    if (patch.cacheLimits !== undefined) await this.#deps.cache.applyLimits();
    return updated;
  }

  async instancesList(): Promise<InstanceList> {
    // IVION の行の後に bundle の行を並べる(§72.6.4)。bundle の行のファイルの確かめは非同期で並べて流し、行ごとに時間切れを付ける
    // (届かない置き場で main を止めない)。IVION の行・選択・bundle の行の一覧は、確かめを待った後のその時点の値で組む
    // (待つ間のログインと通信の変化を古い写しで上書きしない)。待つ間に消えた行は入れず、足された行は確かめていないので missing を偽にする。
    const checked = new Map(await Promise.all((this.#deps.bundles?.list() ?? []).map(async (r) => [r.id, await this.#bundleExists(r.path)] as const)));
    const ivion = this.#deps.instances.list().map((i) => this.#view(i.id, i.url, i.name));
    const bundles = (this.#deps.bundles?.list() ?? []).map((r) => bundleView(r, checked.get(r.id) ?? true));
    return { instances: [...ivion, ...bundles], selectedId: this.#selectedId };
  }

  /** bundle のファイルがあるか(§72.6.4)。時間切れと例外は「無い」。 */
  #bundleExists(path: string): Promise<boolean> {
    return bundleFileExists(path, this.#deps.fileExists);
  }

  /** 選んでいる bundle の行(IVION のインスタンスを選んでいれば undefined)。 */
  #selectedBundle(): BundleRecord | undefined {
    return this.#selectedId === null ? undefined : this.#deps.bundles?.get(this.#selectedId);
  }

  /** bundle の行を足す(§72.6.4)。中身は確かめない(確かめは開くとき)。 */
  async bundlesAdd(): Promise<InstanceView | null> {
    const { bundles, pickBundle } = this.#deps;
    if (bundles === undefined || pickBundle === undefined) throw new IvionError('unsupported');
    const path = await pickBundle();
    if (path === null) return null;
    return this.bundleAddPath(path);
  }

  /** パスを決めた後の bundle の行の足し方(bundlesAdd と、マスクの書き出しの出力を入口に足す口。§72.6.4・§73.8)。同じパスの行があればそれを返す。 */
  async bundleAddPath(path: string): Promise<InstanceView> {
    const { bundles } = this.#deps;
    if (bundles === undefined) throw new IvionError('unsupported');
    const row = bundles.add(path);
    return bundleView(row, await this.#bundleExists(row.path));
  }

  instancesAdd(url: string, name: string | undefined): InstanceView {
    const added = this.#deps.instances.add(url, name);
    if (!added.ok) throw new IvionError(added.kind);
    this.#syncAllowlist();
    this.#connect(added.instance.id, added.instance.url);
    return this.#view(added.instance.id, added.instance.url, added.instance.name);
  }

  async instancesRemove(instanceId: string): Promise<void> {
    if (this.#deps.bundles?.get(instanceId) !== undefined) {
      // bundle の行は行だけを消す。記録と作業フォルダは消さない(§72.6.4)。
      if (this.#selectedId === instanceId) {
        this.siteClose();
        this.#selectedId = null;
      }
      this.#deps.bundles.remove(instanceId);
      return;
    }
    const url = this.#deps.instances.get(instanceId)?.url;
    if (url === undefined) throw badArgument();
    const removing = Promise.all([this.#deps.cache.removeInstance(instanceId), this.#deps.ai?.instanceRemoved(url), this.#deps.plates?.instanceRemoved(instanceId)]);
    if (this.#selectedId === instanceId) {
      this.siteClose();
      this.#selectedId = null;
    }
    const connection = this.#connections.get(instanceId);
    connection?.flow.dispose();
    connection?.client.dispose();
    this.#connections.delete(instanceId);
    this.#oldVersion.delete(instanceId);
    this.#offline.delete(instanceId);
    this.#deps.tokens.remove(instanceId);
    this.#deps.measures.removeInstance(instanceId);
    this.#deps.projects?.removeInstance(instanceId);
    this.#deps.viewPresets?.removeInstance(instanceId);
    this.#deps.instances.remove(instanceId);
    this.#deps.volumes.removeInstance(instanceId);
    this.#deps.physicsIndex?.removeInstance(instanceId);
    this.#syncAllowlist();
    await removing;
  }

  instancesSelect(instanceId: string | null): AuthView {
    if (instanceId !== null && this.#deps.bundles?.get(instanceId) !== undefined) {
      // bundle の行は通信をしない。今の画面の流れを通すため loggedIn を返す(§72.6.4)。
      this.siteClose();
      this.#selectedId = instanceId;
      this.#siteIds = new Set();
      return { state: 'loggedIn' };
    }
    if (instanceId !== null && !this.#connections.has(instanceId)) throw badArgument();
    this.siteClose();
    this.#selectedId = instanceId;
    this.#siteIds = new Set();
    if (instanceId === null) return { state: 'loggedOut' };
    const { client } = this.#connections.get(instanceId) as Connection;
    client.restoreIfNeeded();
    void client.retryOnline().catch(() => undefined);
    return client.view;
  }

  async authStart(): Promise<void> {
    const { client, flow } = this.#selected();
    if (client.view.state !== 'loggedOut') throw badArgument();
    await flow.start();
  }

  authReopen(): void {
    this.#selected().flow.reopen();
  }

  authCancel(): void {
    this.#selected().flow.cancel();
  }

  authRetry(): Promise<void> {
    const { client } = this.#selected();
    // 接続できないときの「再接続を試す」(詳細設計 §8.10.2)。
    if (client.connectivity === 'offline' && client.view.state === 'loggedIn' && client.view.refresh !== 'stalled') return client.retryOnline();
    return client.retryRefresh();
  }

  authLogout(): void {
    const { client } = this.#selected();
    if (client.view.state !== 'loggedIn') throw badArgument();
    client.logout();
  }

  async sitesList(): Promise<SiteList> {
    const bundle = this.#selectedBundle();
    if (bundle !== undefined) return { sites: [{ id: BUNDLE_SITE_ID, name: bundle.name, description: '' }] };
    const { client } = this.#selected();
    const selected = this.#selectedId as string;
    const reason = this.#reasonOf(selected);
    if (reason !== null) {
      // 試しの結果を待たずにキャッシュから返す(詳細設計 §8.10.2)。
      void client.retryOnline().catch(() => undefined);
      return this.#offlineSites(selected, reason);
    }
    let response: Response;
    try {
      response = await client.authorizedFetch('/api/sites');
    } catch (error) {
      if (isUnreachable(error) && this.#selectedId === selected) return this.#offlineSites(selected, 'unreachable');
      throw error;
    }
    if (!response.ok) throw statusError(response.status);
    const rows = await readJsonArray(response);
    const sites: SiteView[] = [];
    for (const row of rows) {
      if (typeof row !== 'object' || row === null) continue;
      const { id, name, description } = row as { id?: unknown; name?: unknown; description?: unknown };
      if (!isIntId(id) || typeof name !== 'string') continue;
      sites.push({ id, name, description: typeof description === 'string' ? description : '' });
    }
    if (selected === this.#selectedId) this.#siteIds = new Set(sites.map((s) => s.id));
    for (const site of sites) this.#siteRows.set(`${selected}|${site.id}`, site);
    return { sites };
  }

  /** キャッシュから返す一覧: そのインスタンスの PIN のうち完了か差分ありのサイト。 */
  async #offlineSites(instanceId: string, reason: OfflineReason): Promise<SiteList> {
    await this.#deps.cache.ready;
    const sites = this.#deps.cache
      .offlinePins(instanceId)
      .map((p) => ({ id: p.siteId, name: p.site.name, description: this.#siteRows.get(`${instanceId}|${p.siteId}`)?.description ?? '' }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (this.#selectedId === instanceId) this.#siteIds = new Set(sites.map((s) => s.id));
    return { sites, offline: reason };
  }

  async siteOpen(siteId: number): Promise<SiteOpened> {
    const bundle = this.#selectedBundle();
    if (bundle !== undefined) return this.#openBundle(bundle, siteId);
    const { client } = this.#selected();
    if (!this.#siteIds.has(siteId)) throw badArgument();
    this.siteClose();
    const instanceId = this.#selectedId as string;
    const generation = ++this.#openGeneration;
    await this.#deps.cache.ready;
    const reason = this.#reasonOf(instanceId);
    if (reason !== null) return this.#openOffline(instanceId, siteId, reason, client);
    await this.#checkVersion(instanceId, client);
    // 版を読む間に別の site:open・選択が走っていたら古い要求として捨てる。
    if (generation !== this.#openGeneration || this.#selectedId !== instanceId) throw new IvionError('aborted');
    const session = this.#newSession(client, instanceId, siteId, this.#gate, this.#openGate, null);
    this.#session = session;
    this.#ivion = session;
    this.#recordKey = instanceId;
    this.#sessionSiteId = siteId;
    this.#scope = { instanceUrl: this.#deps.instances.get(instanceId)?.url ?? '', siteId };
    try {
      const old = this.#oldVersion.get(instanceId) === true;
      const opened = { handle: session.handle, datasets: await session.listDatasets(old), recordKey: instanceId, capabilities: IVION_CAPABILITIES };
      this.#deps.cache.scheduleAutoCheck(instanceId, siteId);
      if (this.#session === session) {
        this.#volumeTarget = { handle: session.handle, instanceId, siteId };
        this.#emitSite({ handle: session.handle, scope: this.#scope });
      }
      return opened;
    } catch (error) {
      if (this.#session === session) this.siteClose();
      throw error;
    }
  }

  /** キャッシュ(PIN)から開く(詳細設計 §8.10.4)。PIN の自動の確認はしない。 */
  async #openOffline(instanceId: string, siteId: number, reason: OfflineReason, client: IvionClient): Promise<SiteOpened> {
    const pin = this.#deps.cache.offlinePins(instanceId).find((p) => p.siteId === siteId);
    if (pin === undefined) throw badArgument();
    const session = this.#newSession(client, instanceId, siteId, this.#gate, this.#openGate, this.#deps.cache.offlineStore(pin));
    this.#session = session;
    this.#ivion = session;
    this.#recordKey = instanceId;
    // 計測の記録もこの PC にあるので、キャッシュから開いたサイトでも引く。
    this.#sessionSiteId = siteId;
    // 3D モデルの保存先(ローカル)もこの PC にあるので、キャッシュから開いたサイトでも配置の範囲を渡す。
    this.#scope = { instanceUrl: this.#deps.instances.get(instanceId)?.url ?? '', siteId };
    try {
      const opened = { handle: session.handle, datasets: await session.listDatasets(), offline: reason, recordKey: instanceId, capabilities: IVION_CAPABILITIES };
      // 体積の記録はこの PC にあるので、キャッシュから開いたサイトでも読み書きできる。
      if (this.#session === session) {
        this.#volumeTarget = { handle: session.handle, instanceId, siteId };
        this.#emitSite({ handle: session.handle, scope: this.#scope });
      }
      return opened;
    } catch (error) {
      if (this.#session === session) this.siteClose();
      throw error;
    }
  }

  /**
   * 手元の bundle を開く(詳細設計 §72.6.4)。読み取りプロセスを起こして open を送り、要約から BundleSession を作る。
   * ファイルの確かめを待つ間に別の siteOpen・選択・行の削除が走ったら(世代と選択で見る。IVION の siteOpen と同じ)aborted。この間の siteClose だけは効かず、確かめの後に開く(読み取りプロセスがまだ無いので)。
   * 読み取りプロセスの open を待つ間に別の siteOpen・選択・行の削除・閉じるが走ったら(siteClose が #pendingReader を閉じる)aborted。開けなければ読み取りプロセスを閉じて誤りをそのまま返す。
   */
  async #openBundle(row: BundleRecord, siteId: number): Promise<SiteOpened> {
    const { openReader, bundleWorkRoot } = this.#deps;
    if (siteId !== BUNDLE_SITE_ID) throw badArgument();
    if (openReader === undefined || bundleWorkRoot === undefined) throw new IvionError('unsupported');
    this.siteClose();
    const generation = ++this.#openGeneration;
    const exists = await this.#bundleExists(row.path);
    // 確かめを待つ間に別の site:open・選択が走っていたら古い要求として捨てる(IVION の siteOpen と同じ条件)。
    if (generation !== this.#openGeneration || this.#selectedId !== row.id) throw new IvionError('aborted');
    if (!exists) throw new IvionError('notFound');
    const handle = this.#nextHandle++;
    // opened からセッションを作るまでに届く解凍の通知・重なりの整理の知らせ(§74.3.1)と子の終了は控え、作った後に順に渡す(§72.5.3)。
    let session: BundleSession | null = null;
    const early: (ExtractEvent | ReaderOverlapMessage | null)[] = [];
    const deliver = (s: BundleSession, event: ExtractEvent | ReaderOverlapMessage): void => {
      if (event.t === 'overlap') {
        this.#deps.overlapReceived?.(handle, event);
        return;
      }
      s.noteExtract(event);
      this.#deps.sendBundleProgress?.({ handle, datasetId: datasetIdOf(event.dataset), done: event.done, total: event.total, state: event.state });
    };
    const reader = openReader({
      onExtract: (event) => (session === null ? void early.push(event) : deliver(session, event)),
      onExit: () => (session === null ? void early.push(null) : session.noteReaderExit()),
      onOverlap: (message) => (session === null ? void early.push(message) : deliver(session, message)),
    });
    this.#pendingReader = reader;
    // bundle の種(§72.10.5)に使うファイルの大きさと更新の時刻。読み取りプロセスの open と並べて読み、失敗は null(版を持たない)。
    const statOf = stat(row.path).then(
      (s) => ({ size: s.size, mtimeMs: s.mtimeMs }),
      () => null,
    );
    let summary: BundleSummary;
    let fileStat: { readonly size: number; readonly mtimeMs: number } | null;
    try {
      [summary, fileStat] = await Promise.all([reader.open(row.path, bundleWorkRoot, BUNDLE_WORK_LIMIT_BYTES), statOf]);
    } catch (error) {
      reader.close();
      if (this.#pendingReader === reader) this.#pendingReader = null;
      throw error;
    }
    // 待つ間に siteClose が読み取りプロセスを閉じていれば open は aborted で返るが、届いた後の取り消しもここで捨てる。
    if (this.#pendingReader !== reader || generation !== this.#openGeneration || this.#selectedId !== row.id) {
      if (this.#pendingReader === reader) this.#pendingReader = null;
      reader.close();
      throw new IvionError('aborted');
    }
    this.#pendingReader = null;
    const s = new BundleSession({ handle, summary, reader, gate: this.#gate, onDecompressed: () => void this.#decompressed++, versionSeed: bundleVersionSeed(summary.kind, summary.serial, fileStat) });
    session = s;
    // 控えた重なりの整理の知らせは OverlapBackend が current() の handle で受け取るかを決めるので、渡す前に置く(§74.3.1)。
    this.#overlapBundle = { handle, reader, datasetCount: summary.datasets.length };
    for (const event of early.splice(0)) {
      if (event === null) s.noteReaderExit();
      else deliver(s, event);
    }
    // 警告は件数と種類(コード)だけを記録に出す。パス・エントリ名を含む params は出さない(§72.6.4・§5.8)。
    if (summary.warnings.length > 0) safeLog('bundleWarnings', { count: summary.warnings.length, codes: [...new Set(summary.warnings.map((w) => w.split(' ', 1)[0] ?? ''))] });
    const recordKey = bundleRecordKey(summary.serial);
    this.#session = s;
    this.#bundle = s;
    // panos はマスクのヘルパーが数える地点(詳細設計 §73.12.4)。kind は書き出しの絞り込みと既定の名前に使う(§75.2)。
    this.#maskBundle = { handle, path: row.path, kind: summary.kind, reader, panos: maskPanosOf(summary) };
    this.#recordKey = recordKey;
    this.#sessionSiteId = BUNDLE_SITE_ID;
    this.#volumeTarget = { handle, instanceId: recordKey, siteId: BUNDLE_SITE_ID };
    // 置き場所の範囲は記録の鍵から決める(通信しない URL。詳細設計 §72.10)。IVION のサイトと同じく全部のサービスと 3D モデルの聞き手に知らせる。
    this.#scope = { instanceUrl: bundleScopeUrl(recordKey), siteId: BUNDLE_SITE_ID };
    // datasets は IVION と同じく、サービスへ知らせる前に得る。
    const datasets = await s.listDatasets();
    this.#emitSite({ handle, scope: this.#scope });
    return { handle, datasets, recordKey, capabilities: BUNDLE_CAPABILITIES };
  }

  #newSession(client: IvionClient, instanceId: string, siteId: number, gate: ReadGate, openGate: ReadGate, offline: OfflineStore | null): SiteSession {
    return new SiteSession({
      client,
      allowlist: this.#deps.allowlist,
      gate,
      openGate,
      resolveHost: this.#deps.resolveHost,
      siteId,
      handle: this.#nextHandle++,
      instanceId,
      cache: this.#deps.cache.cloudCache(),
      offline,
      onDecompressed: () => void this.#decompressed++,
      ...(this.#deps.onSecret === undefined ? {} : { onSecret: this.#deps.onSecret }),
    });
  }

  /** PIN の仕事の専用のセッション(ログイン済みでオンラインのときだけ)。 */
  #pinSource(instanceId: string, siteId: number): SiteSession | null {
    const client = this.#connections.get(instanceId)?.client;
    if (client === undefined || this.#reasonOf(instanceId) !== null) return null;
    return this.#newSession(client, instanceId, siteId, this.#pinGate, this.#pinOpenGate, null);
  }

  /** 版を読む(詳細設計 §5.4)。読めたらインスタンスごとに持ち、失敗は判定を飛ばして次の site:open で読み直す。 */
  async #checkVersion(instanceId: string, client: IvionClient): Promise<void> {
    if (this.#oldVersion.has(instanceId)) return;
    try {
      const response = await client.plainFetch('/version.json');
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        return;
      }
      const body = await readJson<{ version?: unknown }>(response);
      const old = isOlderThanMinimum(body.version);
      if (old !== null) this.#oldVersion.set(instanceId, old);
    } catch {
      // 知らせを出さない。
    }
  }

  /** 開いている bundle(マスクの口へ渡す。§73.3)。IVION のサイト・開いている途中・閉じている間は null。 */
  maskBundle(): MaskBundle | null {
    return this.#maskBundle;
  }

  /** 開いている bundle(重なりの整理の口へ渡す。§74.3.1)。MaskBundle を広げず別に持つ。IVION のサイト・開いている途中・閉じている間は null。 */
  overlapBundle(): OverlapBundle | null {
    return this.#overlapBundle;
  }

  siteClose(): void {
    const wasOpen = this.#session !== null;
    // 簡易物理の索引の書きかけを捨てる(詳細設計 §65.5.2)。
    this.#deps.physicsIndex?.abortPut();
    this.#session?.close();
    // bundle を開いている途中なら読み取りプロセスを閉じる(open は aborted で返る。§72.6.4)。
    this.#pendingReader?.close();
    this.#pendingReader = null;
    this.#session = null;
    this.#ivion = null;
    this.#bundle = null;
    this.#maskBundle = null;
    this.#overlapBundle = null;
    this.#recordKey = null;
    this.#volumeTarget = null;
    this.#scope = null;
    // マスクの書き出しを中止し、出力先と最後の出力を忘れる(§73.8)。止まるのは待たない。
    this.#deps.bundleClosed?.();
    if (wasOpen) this.#emitSite(null);
  }

  #emitSite(site: OpenSite | null): void {
    for (const listener of [...this.#siteListeners]) listener(site);
    if (site === null) {
      this.#deps.ai?.siteClosed();
      this.#deps.plates?.siteClosed();
      this.#deps.mesh?.siteClosed();
      this.#deps.tiled?.siteClosed();
      this.#deps.bim?.siteClosed();
      this.#deps.viewer?.siteClosed();
    } else if (this.#session !== null) {
      // AI ラベル・プレート・メッシュ・タイル化メッシュ・BIM には開いているサイトの読み込みの口(IVION なら SiteSession、bundle なら BundleSession)を渡す(詳細設計 §72.10)。
      const source = this.#session;
      this.#deps.ai?.siteOpened({ ...site, source });
      if (this.#bundle !== null) {
        // bundle には PIN・オフライン・ディスクのキャッシュが無い。下の枝は #selectedId を IVION のインスタンスとして扱うので通さない(§72.10)。
        this.#deps.viewer?.siteOpened({ handle: site.handle, siteId: site.scope.siteId, source, pinned: null, offline: false, disk: null });
      } else if (this.#selectedId !== null) {
        const instanceId = this.#selectedId;
        const pin = this.#deps.cache.offlinePins(instanceId).find((p) => p.siteId === site.scope.siteId);
        this.#deps.viewer?.siteOpened({ handle: site.handle, siteId: site.scope.siteId, source, pinned: pin === undefined ? null : this.#deps.cache.viewerStore(pin), offline: this.#reasonOf(instanceId) !== null, disk: this.#deps.cache.viewerDisk(instanceId, site.scope.siteId) });
      }
      // プレートの置き場所は記録の鍵(IVION はインスタンスの ID、bundle は bundleRecordKey(serial))。
      if (this.#recordKey !== null) this.#deps.plates?.siteOpened({ ...site, instanceId: this.#recordKey, source });
      const instanceId = this.#volumeTarget?.instanceId ?? null;
      const siteId = site.scope.siteId;
      const crop = (): CropBox | null => (instanceId === null ? null : findCrop(this.#deps.settings.settings.crops, instanceId, siteId));
      const session = this.#session;
      // 階は main がサイトのモデルを読み直して決める(オフラインでは PIN の記録から読む。§19.3.1)。
      const readFloors = async (): Promise<Result<readonly FloorView[]>> => {
        try {
          return ok((await session.readSiteModel()).floors);
        } catch (e) {
          return { ok: false, error: e instanceof IvionError ? e.toResultError() : { kind: 'network' } };
        }
      };
      this.#deps.mesh?.siteOpened({ ...site, source, crop, readFloors });
      this.#deps.tiled?.siteOpened({ ...site, source, crop, readFloors });
      const selected = this.#selectedId;
      // bundle は行の名前(sites:list の 1 件と同じ。§72.6.4)、IVION は sites:list で控えたサイトの名前。
      const bundleName = this.#bundle === null ? undefined : this.#selectedBundle()?.name;
      const siteName = (): string => bundleName ?? (selected === null ? undefined : this.#siteRows.get(`${selected}|${siteId}`)?.name) ?? String(siteId);
      this.#deps.bim?.siteOpened({ ...site, source, crop, readFloors, siteName });
    }
  }

  /** サイトを開いた・閉じた・選択が変わったことの聞き手(Model3dBackend が使う)。 */
  onSiteChanged(listener: (site: OpenSite | null) => void): () => void {
    this.#siteListeners.add(listener);
    return () => void this.#siteListeners.delete(listener);
  }

  /** 開いているサイトの番号を配置の範囲へ引く。閉じた番号は aborted(詳細設計 §14.4.1)。 */
  placementScope(handle: number): PlacementScope {
    this.#open(handle);
    // bundle のサイトも範囲を持つ(https://bundle.invalid/<記録の鍵>。詳細設計 §72.10)。
    return this.#scope as PlacementScope;
  }

  /** 開いているサイトの番号でなければ aborted(機能設計 §1.3)。 */
  #open(handle: number): SiteSource {
    if (this.#session === null || this.#session.handle !== handle) throw new IvionError('aborted');
    return this.#session;
  }

  /** IVION にしか無い操作の口(詳細設計 §72.1)。開いているサイトの番号でなければ aborted、IVION のサイトでなければ unsupported。 */
  #openIvion(handle: number): SiteSession {
    this.#open(handle);
    if (this.#ivion === null) throw new IvionError('unsupported');
    return this.#ivion;
  }

  /** 応答の直前に handle を照合する(詳細設計 §5.7)。 */
  async #current<T>(handle: number, work: Promise<T>): Promise<T> {
    const value = await work;
    this.#open(handle);
    return value;
  }

  datasetOpen(handle: number, datasetId: number): Promise<DatasetOpened> {
    return this.#current(handle, this.#open(handle).openDataset(datasetId));
  }

  /** 階の一覧(詳細設計 §12.3.1)。メインは結果を持たない。 */
  siteModel(handle: number): Promise<SiteModel> {
    return this.#current(handle, this.#open(handle).readSiteModel());
  }

  /** 地理基準(詳細設計 §13.22.2)。メインは結果をセッションに持つ。 */
  siteGeoRef(handle: number): Promise<SiteGeoRef | null> {
    return this.#current(handle, this.#open(handle).readGeoRef());
  }

  cloudReadHierarchy(request: CloudReadRequest): Promise<Uint8Array> {
    return this.#counted(this.#current(request.handle, this.#open(request.handle).readHierarchy(request)));
  }

  cloudReadNode(request: CloudReadNodeRequest): Promise<Uint8Array> {
    return this.#counted(this.#current(request.handle, this.#open(request.handle).readNode(request)));
  }

  async #counted(work: Promise<Uint8Array>): Promise<Uint8Array> {
    const bytes = await work;
    this.#completed++;
    return bytes;
  }

  cloudCancel(requestIds: readonly number[]): void {
    this.#session?.cancel(requestIds);
  }

  // ---- キャッシュと PIN(詳細設計 §8.4) ----

  async cacheGet(): Promise<CacheView> {
    await this.#deps.cache.ready;
    return this.#deps.cache.view();
  }

  cacheClear(kind: CacheKind): Promise<void> {
    return this.#deps.cache.clear(kind);
  }

  async cachePin(handle: number, includePois: boolean): Promise<string> {
    // bundle の行を選んでいれば、開いている番号なら unsupported、でなければ aborted(§72.6.4)。
    if (this.#selectedBundle() !== undefined) this.#openIvion(handle);
    const session = this.#session;
    const instanceId = this.#selectedId;
    // ログインが無ければ forbidden、接続できなければ offline を先に返す(ログアウト・オフラインで PIN していないサイトは閉じているため)。
    if (instanceId !== null) {
      const reason = this.#reasonOf(instanceId);
      if (reason === 'notLoggedIn') throw new IvionError('forbidden');
      if (reason === 'unreachable') throw new IvionError('offline');
    }
    if (session === null || session.handle !== handle || instanceId === null) throw badArgument();
    const ivion = this.#openIvion(handle);
    const name = this.#siteRows.get(`${instanceId}|${ivion.siteId}`)?.name ?? '';
    return this.#deps.cache.createPin(instanceId, ivion.siteId, name, includePois);
  }

  cacheResume(pinId: string): Promise<void> {
    return this.#deps.cache.resume(pinId);
  }

  cacheCheck(pinId: string): Promise<void> {
    return this.#deps.cache.check(pinId);
  }

  /** サイトごとのダウンロード(詳細設計 §49.3)。開いていないサイトでもよく、POI を含める。名前は sites:list で控えた行から取り、一覧に無いサイトは拒む。 */
  async cacheDownload(request: CacheDownloadRequest): Promise<string> {
    if (this.#deps.bundles?.get(request.instanceId) !== undefined) throw new IvionError('unsupported');
    const reason = this.#reasonOf(request.instanceId);
    if (reason === 'notLoggedIn') throw new IvionError('forbidden');
    if (reason === 'unreachable') throw new IvionError('offline');
    const row = this.#siteRows.get(`${request.instanceId}|${request.siteId}`);
    if (row === undefined) throw badArgument();
    return this.#deps.cache.createPin(request.instanceId, request.siteId, row.name, true);
  }

  cacheRefresh(pinId: string): Promise<void> {
    return this.#deps.cache.refresh(pinId);
  }

  /** ログを既定のアプリで開き、開けなければフォルダでファイルを選んで見せる。ファイルが無ければ notFound。 */
  async cacheOpenLog(pinId: string): Promise<void> {
    const path = this.#deps.cache.skipLogPath(pinId);
    if (!(await fileExists(path))) throw new IvionError('notFound');
    const failed = (await this.#deps.openPath?.(path)) ?? 'unavailable';
    if (failed !== '') {
      if (this.#deps.showItemInFolder === undefined) throw new IvionError('unsupported');
      this.#deps.showItemInFolder(path);
    }
  }

  cacheCancelPin(pinId: string): Promise<void> {
    return this.#deps.cache.cancel(pinId);
  }

  async cacheUnpin(pinId: string): Promise<void> {
    const pin = this.#deps.cache.pin(pinId);
    await this.#deps.cache.unpin(pinId);
    if (pin !== undefined) this.#closeIfOfflinePinGone(pin.instanceId, pin.siteId);
  }

  /** キャッシュから開いているサイトの PIN が無くなったら閉じる(詳細設計 §8.10.4・§35.3)。 */
  #closeIfOfflinePinGone(instanceId: string, siteId: number): void {
    if (this.#ivion?.offline !== true || this.#selectedId !== instanceId || this.#ivion.siteId !== siteId) return;
    this.siteClose();
    const client = this.#connections.get(instanceId)?.client;
    const reason = this.#reasonOf(instanceId);
    this.#deps.sendConnectivity?.({ instanceId, connectivity: reason === null ? 'online' : 'offline', reason, lastOnlineAt: client?.lastOnlineAt ?? null, closedSiteId: siteId });
  }

  cacheUsage(): Promise<readonly CacheSiteUsage[]> {
    return this.#deps.cache.siteUsage();
  }

  /** インスタンス単位・サイト単位の削除(詳細設計 §35.3)。PIN の行を除いたら、オフラインで開いているそのサイトを閉じる。 */
  async cacheDeleteScope(request: CacheDeleteRequest): Promise<CacheDeleteResult> {
    if (this.#deps.bundles?.get(request.instanceId) !== undefined) throw new IvionError('unsupported');
    const { removedPinRecords, ...result } = await this.#deps.cache.deleteScope(request);
    for (const pin of removedPinRecords) this.#closeIfOfflinePinGone(pin.instanceId, pin.siteId);
    return result;
  }

  /** 試験の口: キャッシュの数(詳細設計 §8.4.3)。 */
  cacheStatsForTest(): ReturnType<CacheService['stats']> {
    return this.#deps.cache.stats();
  }

  /** 開いているサイトの番号でなければ aborted(§11.10)。 */
  #volumeSite(handle: number): { readonly instanceId: string; readonly siteId: number } {
    const t = this.#volumeTarget;
    if (t === null || t.handle !== handle) throw new IvionError('aborted');
    return t;
  }

  volumeList(handle: number): VolumeList {
    const t = this.#volumeSite(handle);
    return this.#deps.volumes.list(t.instanceId, t.siteId);
  }

  volumeLoad(handle: number, id: string): VolumeLoaded {
    const t = this.#volumeSite(handle);
    return this.#deps.volumes.load(t.instanceId, t.siteId, id);
  }

  volumeSave(handle: number, request: VolumeSaveRequest): VolumeSaved {
    const t = this.#volumeSite(handle);
    return this.#deps.volumes.save(t.instanceId, t.siteId, request);
  }

  /** 鍵のデータセットごとの点群の版(開いているサイトのセッションが持つ値。求まっていなければ null)。 */
  #physicsVersions(key: PhysicsIndexKey): (string | null)[] {
    return key.datasets.map((id) => this.#session?.datasetVersionOf(id) ?? null);
  }

  physicsIndexOpen(handle: number, key: PhysicsIndexKey): number | null {
    const t = this.#volumeSite(handle);
    return this.#deps.physicsIndex?.open(t.instanceId, t.siteId, key, this.#physicsVersions(key)) ?? null;
  }

  /** 控えが無い・範囲が本体の外なら置き場を読まずに invalidArgument(詳細設計 §65.5.2)。キャッシュの無い構成も控えが無いのと同じ。 */
  physicsIndexRead(handle: number, offset: number, length: number): ArrayBuffer | null {
    const t = this.#volumeSite(handle);
    const store = this.#deps.physicsIndex;
    const bytes = store?.openedBytes(t.instanceId, t.siteId) ?? null;
    if (store === undefined || bytes === null || offset + length > bytes) throw badArgument();
    const r = store.read(t.instanceId, t.siteId, offset, length);
    if (r === PHYSICS_STORE_INVALID) throw badArgument();
    return r;
  }

  physicsIndexPutBegin(handle: number, key: PhysicsIndexKey, bytes: number): boolean {
    const t = this.#volumeSite(handle);
    return this.#deps.physicsIndex?.beginPut(t.instanceId, t.siteId, key, this.#physicsVersions(key), bytes) ?? false;
  }

  /** 書きかけが無い・offset が書いた長さと違う(順に送る)・bytes を超えるなら置き場へ渡さずに invalidArgument。 */
  physicsIndexPutChunk(handle: number, offset: number, chunk: ArrayBuffer): boolean {
    const t = this.#volumeSite(handle);
    const store = this.#deps.physicsIndex;
    const put = store?.putProgress(t.instanceId, t.siteId) ?? null;
    if (store === undefined || put === null || offset !== put.written || offset + chunk.byteLength > put.bytes) throw badArgument();
    const r = store.putChunk(t.instanceId, t.siteId, offset, chunk);
    if (r === PHYSICS_STORE_INVALID) throw badArgument();
    return r;
  }

  /** 書きかけが無ければ invalidArgument。 */
  physicsIndexPutEnd(handle: number): boolean {
    const t = this.#volumeSite(handle);
    const r = this.#deps.physicsIndex?.endPut(t.instanceId, t.siteId) ?? PHYSICS_STORE_INVALID;
    if (r === PHYSICS_STORE_INVALID) throw badArgument();
    return r;
  }

  physicsIndexDelete(handle: number): void {
    const t = this.#volumeSite(handle);
    this.#deps.physicsIndex?.removeSite(t.instanceId, t.siteId);
  }

  volumeDelete(handle: number, id: string): void {
    const t = this.#volumeSite(handle);
    this.#deps.volumes.delete(t.instanceId, t.siteId, id);
  }

  /** 計測の口のサイト: 開いているサイトの handle を、記録の鍵(IVION はインスタンスの ID)とサイト ID に引く(§13.4・§72.6.1)。 */
  #measureSite(handle: number): { readonly instanceId: string; readonly siteId: number } {
    this.#open(handle);
    if (this.#recordKey === null) throw new IvionError('aborted');
    return { instanceId: this.#recordKey, siteId: this.#sessionSiteId };
  }

  /** 開いているサイトの handle を選択中のインスタンスとサイト ID に引く(プロジェクトの口。詳細設計 §63.3.2)。閉じた番号は aborted。 */
  localSite(handle: number): { readonly instanceId: string; readonly siteId: number } {
    return this.#measureSite(handle);
  }

  /** 選択中のインスタンス ID(詳細設計 §63.3.2)。bundle の行を選んでいれば、開いている bundle の記録の鍵(開いていなければ null。§72.6.4)。 */
  selectedInstanceId(): string | null {
    if (this.#selectedBundle() !== undefined) return this.#bundle === null ? null : this.#recordKey;
    return this.#selectedId;
  }

  /** アプリを終えるとき: bundle を開いている(開いている途中)なら閉じて読み取りプロセスを止める(§72.6.6)。IVION のサイトは今までどおり触らない。 */
  closeBundle(): void {
    if (this.#bundle !== null || this.#pendingReader !== null) this.siteClose();
  }

  measureList(handle: number): MeasureList {
    const { instanceId, siteId } = this.#measureSite(handle);
    return this.#deps.measures.list(instanceId, siteId);
  }

  measurePut(handle: number, measurement: Measurement): MeasurePutResult {
    const { instanceId, siteId } = this.#measureSite(handle);
    const result = this.#deps.measures.put(instanceId, siteId, measurement);
    if (result === null) throw badArgument();
    return result;
  }

  measureRemove(handle: number, id: string): MeasureRemoveResult {
    const { instanceId, siteId } = this.#measureSite(handle);
    const result = this.#deps.measures.remove(instanceId, siteId, id);
    if (result === null) throw badArgument();
    return result;
  }

  /** 詳細設計 §9.3。閉じた handle は aborted。 */
  poisList(handle: number): Promise<PoiList> {
    return this.#current(handle, this.#open(handle).listPois());
  }

  poiIcon(handle: number, iconId: number): Promise<PoiIcon> {
    return this.#current(handle, this.#open(handle).readPoiIcon(iconId));
  }

  /** POIツールの書き込み(詳細設計 §26.8)。閉じた handle は aborted、オフラインは offline。 */
  poisCreate(handle: number, creates: readonly PoiCreate[]): Promise<PoiWriteResult> {
    return this.#current(handle, this.#openIvion(handle).createPois(creates));
  }

  poisUpdate(handle: number, updates: readonly PoiUpdate[]): Promise<PoiWriteResult> {
    return this.#current(handle, this.#openIvion(handle).updatePois(updates));
  }

  poisDelete(handle: number, ids: readonly number[]): Promise<PoiDeleteResult> {
    return this.#current(handle, this.#openIvion(handle).deletePois(ids));
  }

  poisGroups(handle: number): Promise<PoiGroupTree> {
    return this.#current(handle, this.#openIvion(handle).listPoiGroups());
  }

  #idForUrl(url: string): string | undefined {
    return this.#deps.instances.list().find((i) => i.url === url.replace(/\/+$/, ''))?.id;
  }

  /** 試験の口(詳細設計 §3.4): インスタンスを無ければ追加し、トークンをメモリへ入れて loggedIn にする。 */
  setTokensForTest(url: string, tokens: LoginTokens): void {
    const added = this.#deps.instances.add(url);
    let id: string | undefined;
    if (added.ok) {
      this.#syncAllowlist();
      this.#connect(added.instance.id, added.instance.url);
      id = added.instance.id;
    } else {
      id = this.#idForUrl(url);
    }
    if (id === undefined) throw badArgument();
    this.#connections.get(id)?.client.completeLogin({ ...tokens, persist: tokens.persist === true });
  }

  /** 試験の口: 更新の回数とアクセストークンの期限。登録の無い URL は null。 */
  refreshInfoForTest(url: string): { readonly refreshCount: number; readonly accessExpiresAt: number | null } | null {
    const id = this.#idForUrl(url);
    const client = id === undefined ? undefined : this.#connections.get(id)?.client;
    return client === undefined ? null : { refreshCount: client.refreshCount, accessExpiresAt: client.accessExpiresAt };
  }

  /** 試験の口: メインの読み込みの見積もり(実行中と待ち)と、応答した読み込み・解凍の数。 */
  readStatsForTest(): { readonly mainQueuedBytes: number; readonly completedRequests: number; readonly decompressedCount: number } {
    return { mainQueuedBytes: this.#gate.inflightBytes + this.#gate.queuedBytes, completedRequests: this.#completed, decompressedCount: this.#decompressed };
  }
}

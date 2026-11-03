// IPC の受け口とメインの状態(詳細設計 §3.2・§4.2)。許可したウィンドウの主フレームからだけ受け、引数を確かめ、結果は Result で返す。
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import {
  type AppSettings,
  type AuthView,
  CHANNELS,
  type CloudReadNodeRequest,
  type CloudReadRequest,
  MAX_CANCEL_IDS,
  MAX_NAME_LENGTH,
  MAX_URL_LENGTH,
  type DatasetOpened,
  type InstanceList,
  type InstanceView,
  type SettingsInfo,
  type SettingsPatch,
  type SiteOpened,
  type SiteView,
  isIntId,
  isNonEmptyString,
  parseCloudRead,
  parseCloudReadNode,
  parseSettingsPatch,
} from '../shared/bridge-api.ts';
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
import type { Model3dHandlers, OpenSite, SiteScopes } from './model3d/model3d-backend.ts';
import type { PlacementScope } from './model3d/storage-provider.ts';
import { APP_BASE_URL } from './app-protocol.ts';
import type { ResolveHost } from './address-policy.ts';
import { AuthFlow } from './auth-flow.ts';
import type { InstanceStore } from './instance-store.ts';
import { type FetchFn, IvionClient, IvionError, type LoginTokens, type RefreshTokenStore, type SecretSink, readJson, statusError } from './ivion-client.ts';
import { MAX_CONCURRENT_DATASET_OPENS, ReadGate } from './node-fetcher.ts';
import type { OriginAllowlist } from './network-guard.ts';
import { safeLog } from './safe-log.ts';
import type { SettingsStore } from './settings-store.ts';
import { isOlderThanMinimum } from './dataset-compat.ts';
import { SiteSession, readJsonArray } from './site-session.ts';

export interface IpcHandlers {
  settingsGet(): SettingsInfo;
  settingsUpdate(patch: SettingsPatch): AppSettings;
  instancesList(): InstanceList;
  instancesAdd(url: string, name: string | undefined): InstanceView;
  instancesRemove(instanceId: string): void;
  instancesSelect(instanceId: string | null): AuthView;
  authStart(): Promise<void>;
  authReopen(): void;
  authCancel(): void;
  authRetry(): Promise<void>;
  authLogout(): void;
  sitesList(): Promise<SiteView[]>;
  siteOpen(siteId: number): Promise<SiteOpened>;
  siteClose(): void;
  datasetOpen(handle: number, datasetId: number): Promise<DatasetOpened>;
  cloudReadHierarchy(request: CloudReadRequest): Promise<Uint8Array>;
  cloudReadNode(request: CloudReadNodeRequest): Promise<Uint8Array>;
  cloudCancel(requestIds: readonly number[]): void;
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

export interface BackendDeps {
  readonly settings: SettingsStore;
  readonly instances: InstanceStore;
  readonly tokens: RefreshTokenStore & { readonly encryptionAvailable: boolean };
  readonly allowlist: Pick<OriginAllowlist, 'setInstances' | 'addSigned' | 'clearSigned'>;
  readonly fetch: FetchFn;
  readonly resolveHost: ResolveHost;
  readonly openExternal: (url: string) => void | Promise<void>;
  readonly osLanguage: 'ja' | 'en';
  readonly send: (event: { readonly instanceId: string } & AuthView) => void;
  readonly allowLoopbackHttp?: boolean;
  /** 試験の口だけが置く(詳細設計 §3.4)。 */
  readonly onSecret?: SecretSink;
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
  #selectedId: string | null = null;
  #session: SiteSession | null = null;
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
      onChanged: (view) => this.#deps.send({ instanceId: id, ...view }),
      onSessionLost: () => {
        if (this.#selectedId === id) this.siteClose();
      },
      ...(this.#deps.onSecret === undefined ? {} : { onSecret: this.#deps.onSecret }),
    });
    const flow = new AuthFlow({ client, openExternal: this.#deps.openExternal, isRegistered: () => this.#deps.instances.get(id) !== undefined });
    const connection = { client, flow };
    this.#connections.set(id, connection);
    return connection;
  }

  #selected(): Connection {
    const connection = this.#selectedId === null ? undefined : this.#connections.get(this.#selectedId);
    if (connection === undefined) throw badArgument();
    return connection;
  }

  #view(id: string, url: string, name: string): InstanceView {
    return { id, url, name, auth: this.#connections.get(id)?.client.view.state ?? 'loggedOut' };
  }

  settingsGet(): SettingsInfo {
    return { settings: this.#deps.settings.settings, osLanguage: this.#deps.osLanguage, encryptionAvailable: this.#deps.tokens.encryptionAvailable, loadFailed: this.#deps.settings.loadFailed };
  }

  settingsUpdate(patch: SettingsPatch): AppSettings {
    return this.#deps.settings.patch(patch);
  }

  instancesList(): InstanceList {
    return { instances: this.#deps.instances.list().map((i) => this.#view(i.id, i.url, i.name)), selectedId: this.#selectedId };
  }

  instancesAdd(url: string, name: string | undefined): InstanceView {
    const added = this.#deps.instances.add(url, name);
    if (!added.ok) throw new IvionError(added.kind);
    this.#syncAllowlist();
    this.#connect(added.instance.id, added.instance.url);
    return this.#view(added.instance.id, added.instance.url, added.instance.name);
  }

  instancesRemove(instanceId: string): void {
    if (this.#deps.instances.get(instanceId) === undefined) throw badArgument();
    if (this.#selectedId === instanceId) {
      this.siteClose();
      this.#selectedId = null;
    }
    const connection = this.#connections.get(instanceId);
    connection?.flow.dispose();
    connection?.client.dispose();
    this.#connections.delete(instanceId);
    this.#oldVersion.delete(instanceId);
    this.#deps.tokens.remove(instanceId);
    this.#deps.instances.remove(instanceId);
    this.#syncAllowlist();
  }

  instancesSelect(instanceId: string | null): AuthView {
    if (instanceId !== null && !this.#connections.has(instanceId)) throw badArgument();
    this.siteClose();
    this.#selectedId = instanceId;
    this.#siteIds = new Set();
    if (instanceId === null) return { state: 'loggedOut' };
    const { client } = this.#connections.get(instanceId) as Connection;
    client.restoreIfNeeded();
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
    return this.#selected().client.retryRefresh();
  }

  authLogout(): void {
    const { client } = this.#selected();
    if (client.view.state !== 'loggedIn') throw badArgument();
    client.logout();
  }

  async sitesList(): Promise<SiteView[]> {
    const { client } = this.#selected();
    const selected = this.#selectedId;
    const response = await client.authorizedFetch('/api/sites');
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
    return sites;
  }

  async siteOpen(siteId: number): Promise<SiteOpened> {
    const { client } = this.#selected();
    if (!this.#siteIds.has(siteId)) throw badArgument();
    this.siteClose();
    const instanceId = this.#selectedId as string;
    const generation = this.#nextHandle;
    await this.#checkVersion(instanceId, client);
    // 版を読む間に別の site:open・選択が走っていたら古い要求として捨てる。
    if (generation !== this.#nextHandle || this.#selectedId !== instanceId) throw new IvionError('aborted');
    const session = new SiteSession({
      client,
      allowlist: this.#deps.allowlist,
      gate: this.#gate,
      openGate: this.#openGate,
      resolveHost: this.#deps.resolveHost,
      siteId,
      handle: this.#nextHandle++,
      ...(this.#deps.allowLoopbackHttp === true ? { allowLoopbackHttp: true } : {}),
      onDecompressed: () => void this.#decompressed++,
      ...(this.#deps.onSecret === undefined ? {} : { onSecret: this.#deps.onSecret }),
    });
    this.#session = session;
    this.#scope = { instanceUrl: this.#deps.instances.get(instanceId)?.url ?? '', siteId };
    try {
      const old = this.#oldVersion.get(instanceId) === true;
      const opened = { handle: session.handle, datasets: await session.listDatasets(old) };
      if (this.#session === session) this.#emitSite({ handle: session.handle, scope: this.#scope });
      return opened;
    } catch (error) {
      if (this.#session === session) this.siteClose();
      throw error;
    }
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

  siteClose(): void {
    const wasOpen = this.#session !== null;
    this.#session?.close();
    this.#session = null;
    this.#scope = null;
    if (wasOpen) this.#emitSite(null);
  }

  #emitSite(site: OpenSite | null): void {
    for (const listener of [...this.#siteListeners]) listener(site);
  }

  /** サイトを開いた・閉じた・選択が変わったことの聞き手(Model3dBackend が使う)。 */
  onSiteChanged(listener: (site: OpenSite | null) => void): () => void {
    this.#siteListeners.add(listener);
    return () => void this.#siteListeners.delete(listener);
  }

  /** 開いているサイトの番号を配置の範囲へ引く。閉じた番号は aborted(詳細設計 §14.4.1)。 */
  placementScope(handle: number): PlacementScope {
    this.#open(handle);
    return this.#scope as PlacementScope;
  }

  /** 開いているサイトの番号でなければ aborted(機能設計 §1.3)。 */
  #open(handle: number): SiteSession {
    if (this.#session === null || this.#session.handle !== handle) throw new IvionError('aborted');
    return this.#session;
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

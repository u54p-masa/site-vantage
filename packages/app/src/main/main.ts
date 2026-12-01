// メインプロセスの入口(詳細設計 §1.2)。ready の前に app:// の特権を決め、ready の後に部品を配線してウィンドウを作る。
import { readFile, readlink, stat, statfs, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { BrowserWindow, Menu, app, dialog, ipcMain, nativeTheme, powerMonitor, protocol, safeStorage, session, shell, utilityProcess } from 'electron';
import { MeshPanoPreparer } from './mesh/mesh-pano.ts';
import { registerMeshIpc } from './mesh/mesh-ipc.ts';
import { registerViewerIpc } from './viewer/viewer-ipc.ts';
import { registerPoiFileIpc } from './poi-file.ts';
import { registerMeasureExportIpc } from './measure-export.ts';
import { ViewerService } from './viewer/viewer-service.ts';
import { MeshRepository } from './mesh/mesh-repository.ts';
import { MeshService } from './mesh/mesh-service.ts';
import { MeshWork } from './mesh/mesh-work.ts';
import { registerBimIpc } from './bim/bim-ipc.ts';
import { BimRepository } from './bim/bim-repository.ts';
import { BimService } from './bim/bim-service.ts';
import { BIM_WORK_DIR } from './bim/bim-input.ts';
import { registerTiledIpc } from './mesh-tiled/tiled-ipc.ts';
import { TiledRepository } from './mesh-tiled/tiled-repository.ts';
import { TiledService } from './mesh-tiled/tiled-service.ts';
import { TiledStore } from './mesh-tiled/tiled-store.ts';
import { RunLock } from './ai/run-lock.ts';
import { BUNDLE_PROGRESS_EVENT, CHANNELS } from '../shared/bridge-api.ts';
import { BUNDLE_OPEN_FILTERS, BundleStore } from './bundle/bundle-store.ts';
import { BundleReaderClient, type ReaderChild } from './bundle/reader-client.ts';
import { WorkStore } from './bundle/reader/work-store.ts';
import { AiService } from './ai/ai-service.ts';
import { bundledPlace, openGuide } from './ai/bundled-package.ts';
import { loadTileDecoder } from './ai/image-decode.ts';
import { CsvFileWriter } from './plates/plate-csv.ts';
import { PlateGroups } from './plates/plate-groups.ts';
import { registerPlateIpc } from './plates/plate-ipc.ts';
import { PlateService } from './plates/plate-service.ts';
import { PlateStore } from './plates/plate-store.ts';
import { PlateWork } from './plates/plate-work.ts';
import { registerAiIpc } from './ai/ai-ipc.ts';
import { CloudVersions, cloudVersionsFile } from './ai/cloud-version.ts';
import { HfTokenStore } from './ai/hf-token-store.ts';
import { inferenceRoot, platformInferenceRoot } from './ai/inference-paths.ts';
import { type InferenceProcess, cleanupLeftover, createRunCommand, defaultProcessPath, defaultSpawn } from './ai/inference-process.ts';
import { selectPackageWith } from './ai/install-job.ts';
import { LabelRepository } from './ai/label-repository.ts';
import { createLocalProvider } from './ai/provider/local-provider.ts';
import { uvCommand } from './python-env/pyenv-paths.ts';
import { bundledCadDir, cadRoot, platformCadRoot } from './cad/cad-paths.ts';
import { CadService } from './cad/cad-service.ts';
import { registerCadIpc } from './cad/cad-ipc.ts';
import { PROVIDERS, type ProviderContext, type ProviderFactory, createProvider } from './ai/provider/provider-registry.ts';
import { APP_CLOSE_CHANNELS } from '../shared/model3d-api.ts';
import { LEGACY_CENTER_LAYOUT } from '../shared/center-layout.ts';
import { AppCloseState } from './app-close.ts';
import { APP_BASE_URL, APP_SCHEME, APP_SCHEME_PRIVILEGES, createAppHandler } from './app-protocol.ts';
import { CacheService } from './cache/cache-service.ts';
import { InstanceStore } from './instance-store.ts';
import { Backend, type BackendDeps, registerIpc, registerModel3dIpc } from './ipc.ts';
import { IvionError } from './ivion-client.ts';
import { MeasureStore } from './measure-store.ts';
import { ProjectStore } from './project-store.ts';
import { ProjectBackend, registerProjectIpc } from './project-ipc.ts';
import { MaskBackend, maskOutputDialog, registerMaskIpc, type PickedOutput } from './mask/mask-backend.ts';
import { cleanupExport } from './mask/export-cleanup.ts';
import { EXPORT_ABORT_TIMEOUT_MS, ExportHost } from './mask/export-host.ts';
import { MaskTools, spawnChild } from './mask/mask-tools.ts';
import { MaskServiceBackend, registerMaskServiceIpc } from './mask/service-backend.ts';
import { MASK_SERVICE_STOP_MS, MaskServiceHost } from './mask/service-host.ts';
import { type BundleKind, MASK_EXPORT_EVENT } from '../shared/mask-api.ts';
import { OVERLAP_EVENT } from '../shared/overlap-api.ts';
import { OverlapBackend, registerOverlapIpc } from './bundle/overlap-backend.ts';
import { MASK_SERVICE_EVENT } from '../shared/mask-service-api.ts';
import type { ViewPanoPatch } from '../shared/viewer-api.ts';
import { ViewPresetStore } from './view-preset-store.ts';
import { ViewPresetBackend, registerViewPresetIpc } from './view-preset-ipc.ts';
import { Model3dBackend } from './model3d/model3d-backend.ts';
import { createStorage } from './model3d/storage-registry.ts';
import type { StorageProvider } from './model3d/storage-provider.ts';
import { NetworkGuard, OriginAllowlist } from './network-guard.ts';
import { safeLog } from './safe-log.ts';
import { SettingsStore } from './settings-store.ts';
import {
  RENDERER_AI_RUN_EXPRESSION,
  RENDERER_AI_WORK_FILES_EXPRESSION,
  RENDERER_BUDGET_EXPRESSION,
  RENDERER_CAD_CONVERT_EXPRESSION,
  RENDERER_FRAME_TIMES_EXPRESSION,
  RENDERER_MESH_LAYER_EXPRESSION,
  RENDERER_BIM_LAYER_EXPRESSION,
  RENDERER_HIDE_VOLUME_EXPRESSION,
  RENDERER_MASK_EXPRESSION,
  RENDERER_OVERLAP_EXPRESSION,
  RENDERER_MESH_TILED_LAYER_EXPRESSION,
  RENDERER_MESH_TILED_RUN_EXPRESSION,
  RENDERER_MESH_RUN_EXPRESSION,
  RENDERER_PLATE_RUN_EXPRESSION,
  RENDERER_VOLUME_EXPRESSION,
} from '../shared/test-probe.ts';
import {
  InferenceTraffic,
  IpcLog,
  SecretLedger,
  TestClock,
  createTestHooks,
  createTestStorage,
  installTestHooks,
  readTestOptions,
  TEST_BUNDLE_PICK_ENV,
  TEST_MASK_OUTPUT_ENV,
  testHooksEnabled,
  watchInferenceKey,
  type TestOptions,
} from './test-hooks.ts';
import { TokenStore } from './token-store.ts';
import { VolumeStore } from './volume-store.ts';
import { PhysicsIndexStore } from './physics-index-store.ts';
import { APP_BG, hardenSession, hardenWebContents, windowOptions } from './window.ts';

/** scripts/build.ts の define(詳細設計 §3.4)。 */
declare const __SV_TEST_HOOKS__: boolean;

/** dist/main/main.mjs の 2 つ上。 */
const APP_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RENDERER_ROOT = join(APP_ROOT, 'dist', 'renderer', 'browser');
/** パノラマの worker thread(scripts/build.ts が束ねる。詳細設計 §15.6.2)。 */
const PANO_WORKER = join(APP_ROOT, 'dist', 'main', 'pano-worker.mjs');
const PLATE_DB_WORKER = join(APP_ROOT, 'dist', 'main', 'plate-db-worker.mjs');
/** bundle の読み取りプロセスの入口(scripts/build.ts が束ねる。詳細設計 §72.3.1)。 */
const BUNDLE_READER = join(APP_ROOT, 'dist', 'main', 'bundle-reader.mjs');
/** パノラマの worker と同じ wasm の置き場(scripts/build.ts が束の隣に写す)。 */
const WASM_DIR = join(APP_ROOT, 'dist', 'main', 'wasm');

/**
 * 推論の部品の導入先の既定(詳細設計 §15.5.1・§29.5)。inference-paths.ts の inferenceRoot は試験の環境変数の名前を持つので、
 * 偽の束に残さないよう試験の分岐の中だけで呼び、既定は platformInferenceRoot で求める(値は inferenceRoot の既定と同じ)。
 */
function defaultInferenceRoot(env: NodeJS.ProcessEnv): string {
  return platformInferenceRoot({ platform: process.platform, env, home: homedir() });
}

const testOptions: TestOptions | null = __SV_TEST_HOOKS__ && testHooksEnabled(true, app.isPackaged, process.env) ? readTestOptions(process.env) : null;

app.setName('site-vantage');
if (testOptions?.userData != null) app.setPath('userData', testOptions.userData);
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  protocol.registerSchemesAsPrivileged(APP_SCHEME_PRIVILEGES.map((s) => ({ scheme: s.scheme, privileges: { ...s.privileges } })));
  app.commandLine.appendSwitch('disable-background-networking');
  Menu.setApplicationMenu(null);
  void app.whenReady().then(start).catch(() => {
    safeLog('startupFailed');
    app.exit(1);
  });
}

async function start(): Promise<void> {
  const devTools = !app.isPackaged && process.env['SITE_VANTAGE_DEVTOOLS'] === '1';
  const guard = new NetworkGuard({ allowDevtools: devTools });
  const rendererSession = session.defaultSession;
  rendererSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => guard.handle(details, callback));
  hardenSession(rendererSession);
  rendererSession.protocol.handle(APP_SCHEME, createAppHandler(RENDERER_ROOT));
  app.on('web-contents-created', (_event, contents) => hardenWebContents(contents));

  // 通信専用セッション(保存しないメモリ上のセッション。機能設計 §1.4)。
  const allowlist = new OriginAllowlist();
  const ivionSession = session.fromPartition('ivion');
  ivionSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => allowlist.handle(details, callback));
  ivionSession.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => allowlist.handleHeaders(details, callback));

  const userData = app.getPath('userData');
  const allowLoopbackHttp = testOptions?.allowLoopbackHttp === true;
  // E2E の種が legacy なら中央パネルの既定を旧来の並びにする(詳細設計 §58.12)。
  const settings = new SettingsStore(userData, { allowLoopbackHttp, ...(testOptions?.centerLayout === 'legacy' ? { centerDefault: LEGACY_CENTER_LAYOUT } : {}) });
  const instances = new InstanceStore(settings, { allowLoopbackHttp });
  const tokens = new TokenStore(userData, safeStorage, { forceNoEncryption: testOptions?.noEncryption === true });

  const dark = settings.settings.theme === null ? nativeTheme.shouldUseDarkColors : settings.settings.theme === 'dark';
  const win = new BrowserWindow(windowOptions(join(APP_ROOT, 'dist', 'preload', 'preload.cjs'), devTools, dark ? APP_BG.dark : APP_BG.light));
  const appContents = (): Electron.WebContents | null => (win.isDestroyed() ? null : win.webContents);

  const opened: string[] = [];
  // 試験の口の控え(秘密の照合と IPC の記録)。無効なら作らない(詳細設計 §3.4)。偽のビルドで分岐ごと落ちるよう if で書く。
  let tools: { readonly ledger: SecretLedger; readonly log: IpcLog } | null = null;
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const ledger = new SecretLedger();
    tools = { ledger, log: new IpcLog(ledger) };
  }
  const probe = tools;
  // 簡易物理の索引のキャッシュ(詳細設計 §65.5.3)。キャッシュの削除とインスタンスの削除で消す。
  const physicsIndex = new PhysicsIndexStore(userData);
  const cache = new CacheService({
    physicsIndex,
    dir: join(userData, 'cache'),
    // 取得できなかったときの詳細なログ(詳細設計 §49.10)。
    logDir: join(userData, 'logs', 'download'),
    settings,
    ...(testOptions?.cacheGbBytes == null ? {} : { gbBytes: testOptions.cacheGbBytes }),
    send: (view) => {
      probe?.log.event(CHANNELS.cacheChanged, view);
      appContents()?.send(CHANNELS.cacheChanged, view);
    },
  });
  // 3D モデルの保存先(詳細設計 §14.1.1・§14.10)。試験の口が有効なら偽の保存先を選べ、どの保存先も失敗の包みで包む。
  const storageDeps = { root: join(userData, 'model3d'), local: { powerMonitor } };
  const send = (channel: string, payload?: unknown): void => {
    probe?.log.event(channel, payload);
    appContents()?.send(channel, payload);
  };
  let storage: StorageProvider;
  let testStorage: { readonly faulty: Awaited<ReturnType<typeof createTestStorage>>; readonly clock: TestClock } | null = null;
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const clock = new TestClock();
    const faulty = await createTestStorage(testOptions, settings.storage, (setting, now) => createStorage(setting, { ...storageDeps, now }), clock);
    testStorage = { faulty, clock };
    storage = faulty;
  } else {
    storage = await createStorage(settings.storage, storageDeps);
  }

  // AI のラベル付け(詳細設計 §15.1.4・§15.17.3)。設定の aiLabel.provider で推論の口を 1 つ作り、AiService へ渡す。
  // ラベルは 3D モデルと同じ保存先に置く。provider の変更は次の起動から効く。
  const platform = process.platform;
  const system32 = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  let root = defaultInferenceRoot(process.env);
  // exe に同梱の推論の部品の配布物とガイド(詳細設計 §15.5.6)。試験の置き場は差し込み口が有効なときだけ見る。
  let bundled = bundledPlace({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT });
  let traffic: InferenceTraffic | null = null;
  const local: { process: InferenceProcess | null } = { process: null };
  // local の推論の部品の実体は、メッシュ化の起動の口(§17.4.1)のためにどの形でも控える。
  let providerTable: Readonly<Record<string, ProviderFactory>> = {
    ...PROVIDERS,
    local: (c) => {
      const bundle = createLocalProvider(c);
      local.process = bundle.process;
      return { provider: bundle.provider, admin: bundle.admin };
    },
  };
  const providerCtx: { -readonly [K in keyof ProviderContext]: ProviderContext[K] } = {
    root,
    platform,
    env: process.env,
    testCommand: null,
    tokens: new HfTokenStore(userData, safeStorage, { forceNoEncryption: testOptions?.noEncryption === true }),
    selectPackage: selectPackageWith(dialog),
    bundledDir: bundled.dir,
    system32,
    // 同梱の uv(組み立て済みは resources/uv、開発は tools/uv/<OS>)。無ければ PATH の uv(詳細設計 §66)。
    uvCommand: uvCommand({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT, platform: platform === 'win32' ? 'win32' : 'linux' }),
  };
  let openGuidePath = (path: string): Promise<string> => shell.openPath(path);
  let showGuideInFolder = (path: string): void => shell.showItemInFolder(path);
  let showInstallLog = (path: string): void => shell.showItemInFolder(path);
  if (__SV_TEST_HOOKS__ && probe !== null && testOptions !== null) {
    root = inferenceRoot({ hooksEnabled: true, env: process.env });
    providerCtx.root = root;
    providerCtx.testCommand = testOptions.inferenceCommand;
    bundled = bundledPlace({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT, testDir: testOptions.inferenceBundle ?? undefined });
    providerCtx.bundledDir = bundled.dir;
    // 試験では OS のアプリを開かず、開こうとしたことだけを記録に残す(§15.11)。
    const log = probe.log;
    openGuidePath = async () => {
      log.event('ai:open-guide', { opened: 'file' });
      return '';
    };
    showGuideInFolder = () => undefined;
    // 導入のログも同じく、開こうとしたことだけを記録に残す(§15.5.8)。
    showInstallLog = () => void log.event('ai:open-install-log', {});
    // 鍵を secretProbe の照合の対象に加え(標準入力の 1 行目を控える)、ai() のために推論の部品の状態の写しを持つ。
    const ledger = probe.ledger;
    providerCtx.spawn = watchInferenceKey(defaultSpawn, (key) => ledger.addInferenceKey(key));
    providerTable = {
      ...PROVIDERS,
      local: (c) => {
        const bundle = createLocalProvider(c);
        local.process = bundle.process;
        return { provider: bundle.provider, admin: bundle.admin };
      },
    };
    traffic = new InferenceTraffic();
    traffic.observe();
  }
  const { provider, admin } = createProvider(settings.settings.aiLabel.provider, providerCtx, providerTable);
  // 実行の錠(AI のラベル付け・プレートの読み取り・メッシュ化・タイル化メッシュで 1 つ。詳細設計 §16.1.4・§17.1.6)。同じ推論の口と同じ錠を各サービスに渡す。
  const runLock = new RunLock();
  const cloudVersions = new CloudVersions(cloudVersionsFile(userData));
  const freeDiskBytes = async (): Promise<number> => {
    const s = await statfs(userData);
    return s.bavail * s.bsize;
  };
  const ai = new AiService({
    lock: runLock,
    provider,
    admin,
    settings: () => settings.settings.aiLabel,
    labels: new LabelRepository(storage),
    cloudVersions,
    send: (channel, payload) => send(channel, payload),
    createWorker: () => new Worker(PANO_WORKER),
    freeDiskBytes,
    openGuide: () => openGuide({ guide: bundled.guide, openPath: openGuidePath, showItemInFolder: showGuideInFolder }),
    showInstallLog: (path) => showInstallLog(path),
  });

  // プレートの読み取り(詳細設計 §16.1.4)。データベースは専用の worker thread、切り出しの画像は作業の置き場に置く。
  const plateStore = new PlateStore({ userData, createWorker: () => new Worker(PLATE_DB_WORKER) });
  const plateWork = new PlateWork(userData);
  let jpegDecoder: ReturnType<typeof loadTileDecoder> | null = null;
  const pickSave = async (defaultName: string, extensions: readonly string[]): Promise<string | null> => {
    const r = await dialog.showSaveDialog({ defaultPath: defaultName, filters: [{ name: defaultName, extensions: [...extensions] }] });
    return r.canceled ? null : (r.filePath ?? null);
  };
  const plates = new PlateService({
    provider,
    lock: runLock,
    aiStatus: () => ai.status(),
    capabilities: () => ai.capabilities(),
    groups: new PlateGroups({ userData }),
    store: plateStore,
    work: plateWork,
    createWorker: () => new Worker(PANO_WORKER),
    // 切り出しの JPEG を readText の RGB へ(パノラマの復号と同じ部品。最初の読みで作り、以後は使い回す)。
    decodeJpeg: async (jpeg) => {
      jpegDecoder ??= loadTileDecoder(WASM_DIR);
      try {
        return await (await jpegDecoder).decode(jpeg);
      } catch {
        jpegDecoder = null;
        return null;
      }
    },
    freeDiskBytes,
    send: (channel, payload) => send(channel, payload),
    pickGroupsSavePath: (name) => pickSave(name, ['json']),
    pickGroupsOpenPath: async () => {
      const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
      return r.canceled ? null : (r.filePaths[0] ?? null);
    },
    pickCsvPath: (name) => pickSave(name, ['csv']),
    openCsv: (path, lang) => CsvFileWriter.open(path, lang),
    language: () => settings.settings.language ?? ((app.getPreferredSystemLanguages()[0] ?? '').toLowerCase().startsWith('ja') ? 'ja' : 'en'),
  });
  // パノラマの表示と 2D フロアマップ(詳細設計 §21.3.1)。写真の復号は AI のラベル付けと同じ worker の別の 1 本で行う。
  // 正距円筒の応えに、マスクのヘルパーが覚えているプレビューのタイルを添える(§73.14.2。maskService は後で作る。呼ぶのは IPC が届いてから)。
  const viewer = new ViewerService({ createWorker: () => new Worker(PANO_WORKER), panoPatches: (handle, imageId): readonly ViewPanoPatch[] | null => maskService.panoPatches(handle, imageId) });
  // メッシュ化(詳細設計 §17.1.6・§17.4)。結果は 3D モデルと同じ保存先の結果の置き場に置く。
  const meshWork = new MeshWork(userData);
  const mesh = new MeshService({
    provider,
    ai,
    lock: runLock,
    work: meshWork,
    repository: new MeshRepository(storage),
    cloudVersions,
    createPano: (spec) => new MeshPanoPreparer({ ...spec, provider, createWorker: () => new Worker(PANO_WORKER) }),
    startInference: () => {
      const p = local.process;
      if (p !== null && (p.state() === 'stopped' || p.state() === 'failed')) void p.ensureStarted(1).catch(() => undefined);
    },
    freeDiskBytes,
    showSaveDialog: async (defaultName) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: 'PLY', extensions: ['ply'] }] });
      return r.canceled || r.filePath === undefined || r.filePath === '' ? null : r.filePath;
    },
    send: (channel, payload) => send(channel, payload),
  });
  // タイル化メッシュ(詳細設計 §19.1.5・§19.4)。途中の結果の置き場は起動のときに片付ける(mesh-work/ の片付けは MeshWork と同じ)。
  const tiledStore = new TiledStore(userData);
  const tiled = new TiledService({
    userData,
    provider,
    ai,
    lock: runLock,
    mesh,
    store: tiledStore,
    repository: new TiledRepository(storage),
    maxFileBytes: async () => (await storage.status()).maxFileBytes,
    cloudVersions,
    createPano: (spec) => new MeshPanoPreparer({ ...spec, provider, createWorker: () => new Worker(PANO_WORKER) }),
    startInference: () => {
      const p = local.process;
      if (p !== null && (p.state() === 'stopped' || p.state() === 'failed')) void p.ensureStarted(1).catch(() => undefined);
    },
    disk: async (caps) => {
      const work = await freeDiskBytes().catch(() => 0);
      const temp = caps?.limits.workFreeBytes;
      return { work: { drive: 'userData', free: work }, temp: temp === undefined ? { drive: 'userData', free: work } : { drive: 'inference', free: temp } };
    },
    showSaveDialog: async (defaultName) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: 'PLY', extensions: ['ply'] }] });
      return r.canceled || r.filePath === undefined || r.filePath === '' ? null : r.filePath;
    },
    send: (channel, payload) => send(channel, payload),
  });
  void meshWork.cleanup().catch(() => undefined).finally(() => void tiledStore.cleanup());
  // 部材の当てはめ(詳細設計 §18.1.5・§18.4)。記録は 3D モデルと同じ保存先のサイトの文書に置く。作業の置き場は起動のときに片付ける。
  const bimWork = new MeshWork(userData, undefined, BIM_WORK_DIR);
  const labelsForBim = new LabelRepository(storage);
  const bim = new BimService({
    provider,
    ai,
    lock: runLock,
    work: bimWork,
    repository: new BimRepository(() => storage),
    labels: labelsForBim,
    cloudVersions,
    listPanoramas: async (handle) => {
      const r = await ai.siteImages(handle);
      return r.ok ? { ok: true, value: [...r.value.values()] } : r;
    },
    settings: () => settings.settings.bim,
    freeDiskBytes,
    showSaveDialog: async (defaultName, format) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
      return r.canceled || r.filePath === undefined || r.filePath === '' ? null : r.filePath;
    },
    watch: (scope, listener) => storage.watch(scope, listener),
    send: (channel, payload) => send(channel, payload),
    startInference: () => {
      const p = local.process;
      if (p !== null && (p.state() === 'stopped' || p.state() === 'failed')) void p.ensureStarted(1).catch(() => undefined);
    },
  });
  void bimWork.cleanup().catch(() => undefined);

  const projects = new ProjectStore(userData);
  const viewPresets = new ViewPresetStore(userData);
  // 手元の bundle と NVD(詳細設計 §72.6.6・§75.1)。パスはダイアログで決める。試験の口が有効なら環境変数のパスを返す。
  let pickBundle = async (): Promise<string | null> => {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: BUNDLE_OPEN_FILTERS.map((f) => ({ name: f.name, extensions: [...f.extensions] })) });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  };
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const picked = process.env[TEST_BUNDLE_PICK_ENV];
    if (picked !== undefined && picked !== '') pickBundle = async () => picked;
  }
  // 読み取りプロセスは utilityProcess で起こし、ReaderChild の形に包む。utilityProcess は既定で Node の通信を使えるが、
  // 読み取りプロセスの束(core の読むだけの入口)は通信の口を持たないので通信に出ない(§72.6.6・§72.8)。
  const openReader: NonNullable<BackendDeps['openReader']> = (hooks) => {
    const child = utilityProcess.fork(BUNDLE_READER, [], { serviceName: 'site-vantage-bundle-reader' });
    const wrapped: ReaderChild = {
      postMessage: (message) => child.postMessage(message),
      on: (event: 'message' | 'exit', listener: (message: never) => void) => {
        if (event === 'message') child.on('message', (message) => listener(message as never));
        else {
          // error(致命的な失敗)も終わりとして渡す。client は 2 度目の終わりを無視する(§72.6.6)。
          child.on('exit', () => (listener as () => void)());
          child.on('error', () => (listener as () => void)());
        }
      },
      kill: () => child.kill(),
    };
    return new BundleReaderClient(wrapped, hooks.onExtract, hooks.onExit, hooks.onOverlap);
  };
  // マスクの書き出し(詳細設計 §73.7・§73.8)。sharp は Electron の中で読めないので、CLI を Electron の外の Node で起こす。
  // 出力先は保存のダイアログで決める(作りと confirmed は maskOutputDialog。§73.9.2)。試験の口が有効なら環境変数のパスを返し、
  // ダイアログが確かめていないので confirmed は偽(SITE_VANTAGE_TEST_BUNDLE_PICK と同じ作り)。
  // 絞り込みは入力の中身の種類で決める(詳細設計 §75.2)。
  let pickMaskOutput = async (defaultPath: string, kind: BundleKind): Promise<PickedOutput | null> => {
    const { options, confirmed } = maskOutputDialog(defaultPath, platform, kind);
    const r = await dialog.showSaveDialog(win, options);
    return r.canceled || r.filePath === undefined || r.filePath === '' ? null : { path: r.filePath, confirmed };
  };
  if (__SV_TEST_HOOKS__ && testOptions !== null) {
    const picked = process.env[TEST_MASK_OUTPUT_ENV];
    if (picked !== undefined && picked !== '') pickMaskOutput = async () => ({ path: picked, confirmed: false });
  }
  const maskTools = new MaskTools({ env: process.env, platform, packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT, spawn: spawnChild });
  const maskExportHost = new ExportHost({ locate: () => maskTools.locate(), spawn: spawnChild, send: (event) => mask.exportEvent(event), cleanup: cleanupExport, tmpDir: tmpdir() });
  const mask = new MaskBackend({
    current: () => backend.maskBundle(),
    tools: maskTools,
    exportHost: maskExportHost,
    pickSave: (defaultPath, kind) => pickMaskOutput(defaultPath, kind),
    // 試験では OS のフォルダを開かず、開こうとしたことだけを記録に残す(パスは残さない)。
    reveal: testOptions !== null ? () => void probe?.log.event(CHANNELS.maskExportReveal, { revealed: true }) : (path) => shell.showItemInFolder(path),
    addBundle: (path) => backend.bundleAddPath(path),
    send: (event) => send(MASK_EXPORT_EVENT, event),
  });
  // マスクのヘルパー(詳細設計 §73.12.5・§73.12.6)。開いている bundle ごとに、最初の頼みで CLI の mask-service を Electron の外の Node で起こす。
  const maskService = new MaskServiceBackend({
    current: () => backend.maskBundle(),
    extras: (handle) => mask.extras(handle),
    createHost: (bundle, hooks) => new MaskServiceHost({ locate: () => maskTools.locate(), spawn: spawnChild, bundlePath: bundle.path, panos: bundle.panos, ...hooks }),
    exportBusy: () => maskExportHost.busy,
    send: (event) => send(MASK_SERVICE_EVENT, event),
  });
  // 点群の重なりの整理の中継(詳細設計 §74.3)。開いている bundle の読み取りプロセスへ始める・隠すを渡し、最後の表を持って知らせだけを送る。
  const overlap = new OverlapBackend({
    current: () => backend.overlapBundle(),
    send: (event) => send(OVERLAP_EVENT, event),
  });
  // 作業フォルダの根(詳細設計 §72.4)。前の起動で途中で止まった解凍の書きかけ(*.part)を起動のときに消す。待たずに流し、失敗は握りつぶす。
  const bundleWorkRoot = join(userData, 'bundle-work');
  void new WorkStore(bundleWorkRoot).sweepParts().catch(() => undefined);
  const backend = new Backend({
    cache,
    sendConnectivity: (event) => {
      probe?.log.event(CHANNELS.connectivityChanged, event);
      appContents()?.send(CHANNELS.connectivityChanged, event);
    },
    settings,
    instances,
    measures: new MeasureStore(userData),
    projects,
    viewPresets,
    tokens,
    allowlist,
    fetch: (url, init) => ivionSession.fetch(url, init),
    resolveHost: async (host) => (await ivionSession.resolveHost(host)).endpoints.map((e) => e.address),
    openExternal: testOptions !== null ? (url) => void opened.push(url) : (url) => shell.openExternal(url),
    // 試験では OS のアプリを開かず、開こうとしたことだけを記録に残す(詳細設計 §49.10)。
    openPath: testOptions !== null ? async () => (probe?.log.event('cache:open-log', { opened: 'file' }), '') : (path) => shell.openPath(path),
    showItemInFolder: testOptions !== null ? () => void probe?.log.event('cache:open-log', { opened: 'folder' }) : (path) => shell.showItemInFolder(path),
    osLanguage: (app.getPreferredSystemLanguages()[0] ?? '').toLowerCase().startsWith('ja') ? 'ja' : 'en',
    send: (event) => {
      probe?.log.event(CHANNELS.authChanged, event);
      appContents()?.send(CHANNELS.authChanged, event);
    },
    volumes: new VolumeStore(userData),
    physicsIndex,
    ai,
    viewer,
    mesh,
    tiled,
    plates,
    bim,
    bundles: new BundleStore(settings),
    pickBundle: () => pickBundle(),
    openReader,
    bundleWorkRoot,
    sendBundleProgress: (event) => send(BUNDLE_PROGRESS_EVENT, event),
    overlapReceived: (handle, message) => overlap.received(handle, message),
    // ヘルパーは bundle のファイルを開いたままにするので、bundle を閉じるのと同じときに止める(Windows でファイルを放すため。§73.12.6)。
    bundleClosed: () => {
      void mask.bundleClosed();
      void maskService.bundleClosed();
      overlap.bundleClosed();
    },
    ...(probe === null ? {} : { onSecret: (kind, value) => probe.ledger.add(kind, value) }),
  });
  const record = probe === null ? undefined : (entry: Parameters<IpcLog['invoke']>[0]) => probe.log.invoke(entry);
  registerIpc(ipcMain, appContents, backend, record);
  // マスクのプロジェクト(詳細設計 §73.3)と書き出し(§73.8)。プロジェクトは開いている bundle の読み取りプロセスへ渡す。
  registerMaskIpc(ipcMain, appContents, mask, record);
  // マスクのヘルパーの数え上げと起こし直し(§73.12.5)、パノラマのプレビュー(§73.14.1)。
  registerMaskServiceIpc(ipcMain, appContents, maskService, record);
  // 点群の重なりの整理(§74.3.1)。
  registerOverlapIpc(ipcMain, appContents, overlap, record);
  registerAiIpc(ipcMain, appContents, ai, record);
  // CAD 変換の部品(詳細設計 §67.1.1)。推論の部品とは導入先・記録・ジョブ・IPC のどれも共有しない。導入先は差し込み口が有効なときだけ替えられる。
  let cadRootDir = platformCadRoot({ platform, env: process.env, home: homedir() });
  if (__SV_TEST_HOOKS__ && probe !== null && testOptions !== null) cadRootDir = cadRoot({ hooksEnabled: true, env: process.env });
  const cad = new CadService({
    root: cadRootDir,
    bundledDir: bundledCadDir({ packaged: app.isPackaged, resourcesPath: process.resourcesPath, appRoot: APP_ROOT }),
    uv: providerCtx.uvCommand ?? 'uv',
    platform,
    system32,
    send: (channel, payload) => send(channel, payload),
  });
  registerCadIpc(ipcMain, appContents, cad, record);
  cad.start();
  registerMeshIpc(ipcMain, appContents, mesh, record);
  registerViewerIpc(ipcMain, appContents, viewer, record);
  registerTiledIpc(ipcMain, appContents, tiled, record);
  registerBimIpc(ipcMain, appContents, bim, record);
  registerPlateIpc(ipcMain, appContents, plates, record);
  // プロジェクトエクスプローラー(詳細設計 §63.3.2)。
  registerProjectIpc(ipcMain, appContents, new ProjectBackend({ store: projects, site: backend }), record);
  // ビュープリセット(詳細設計 §70.3.2)。
  registerViewPresetIpc(ipcMain, appContents, new ViewPresetBackend({ store: viewPresets, site: backend }), record);
  // POIツールの表のファイル(詳細設計 §26.2)。選んだファイルだけを読み書きする。
  registerPoiFileIpc(
    ipcMain,
    appContents,
    {
      pickOpen: async () => {
        const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Excel / CSV', extensions: ['xlsx', 'xlsm', 'xls', 'csv'] }] });
        return r.canceled ? null : (r.filePaths[0] ?? null);
      },
      pickSave: async (defaultName, extension) => {
        const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
        return r.canceled || r.filePath === undefined || r.filePath === '' ? null : r.filePath;
      },
      size: async (path) => (await stat(path)).size,
      read: async (path) => new Uint8Array(await readFile(path)),
      write: (path, bytes) => writeFile(path, bytes),
    },
    record,
  );
  // 計測の書き出し(詳細設計 §13.14.5)。PDF は表示しない窓で印刷する(JavaScript なし・外への要求は §4.3 の遮断のまま)。
  registerMeasureExportIpc(
    ipcMain,
    appContents,
    {
      pickSave: async (defaultName, format) => {
        const r = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [{ name: format.toUpperCase(), extensions: [format] }] });
        return r.canceled || r.filePath === undefined || r.filePath === '' ? null : r.filePath;
      },
      write: (path, bytes) => writeFile(path, bytes),
      capture: async (rect) => {
        if (win.isDestroyed()) return null;
        const image = await win.webContents.capturePage(rect);
        return image.isEmpty() ? null : new Uint8Array(image.toJPEG(85));
      },
      renderPdf: async (html) => {
        const printer = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false } });
        try {
          await printer.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
          return new Uint8Array(await printer.webContents.printToPDF({ pageSize: 'A4', printBackground: true, preferCSSPageSize: true }));
        } finally {
          printer.destroy();
        }
      },
    },
    record,
  );
  // 前の起動で消せなかった作業の置き場と、削除の印のあるインスタンスのデータベースを消す(起動を待たせない)。
  void plateWork.sweep().catch(() => undefined);
  void plateStore.sweepRemoved().catch(() => undefined);
  // 残った推論の部品の片付け(§15.3.3)の後に、未完の片付けと調べを始める。どちらも起動を待たせない。
  const run = createRunCommand();
  void cleanupLeftover({ root, platform, run, wslExe: join(system32, 'wsl.exe'), processPath: defaultProcessPath(platform, run, readlink) })
    .catch(() => undefined)
    .finally(() => ai.start());

  const model3d = new Model3dBackend({ storage, sites: backend, send });

  // アプリの終了の確認(詳細設計 §14.8.4)。
  const closing = new AppCloseState();
  const appClose = (): void => {
    if (!closing.confirm()) throw new IvionError('invalidArgument');
    void model3d.dispose().finally(() => {
      if (!win.isDestroyed()) win.close();
    });
  };
  registerModel3dIpc(ipcMain, appContents, model3d, appClose, record);
  win.webContents.on('did-finish-load', () => closing.markLoaded());
  win.webContents.on('render-process-gone', () => {
    closing.markUnhealthy();
    void model3d.dispose();
  });
  win.on('unresponsive', () => closing.markUnhealthy());
  win.on('close', (event) => {
    if (closing.onClose() === 'request') {
      event.preventDefault();
      send(APP_CLOSE_CHANNELS.closeRequested);
      return;
    }
    void model3d.dispose();
  });

  if (__SV_TEST_HOOKS__ && probe !== null && testStorage !== null) {
    const readRenderer = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_BUDGET_EXPRESSION)) ?? null;
    const readVolume = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_VOLUME_EXPRESSION)) ?? null;
    const storageHooks = { faulty: testStorage.faulty, model3d, clock: testStorage.clock, graceMs: testOptions?.storageGraceMs ?? null };
    const aiExpressions = { aiRun: RENDERER_AI_RUN_EXPRESSION, frameTimes: RENDERER_FRAME_TIMES_EXPRESSION, aiWorkFiles: RENDERER_AI_WORK_FILES_EXPRESSION, plateRun: RENDERER_PLATE_RUN_EXPRESSION } as const;
    const readRendererAi = async (name: keyof typeof aiExpressions): Promise<unknown> => (await appContents()?.executeJavaScript(aiExpressions[name])) ?? null;
    const aiHooks = { provider, process: local.process, admin, traffic: traffic ?? new InferenceTraffic() };
    const readRendererMesh = async (name: 'meshRun' | 'meshLayer'): Promise<unknown> =>
      (await appContents()?.executeJavaScript(name === 'meshRun' ? RENDERER_MESH_RUN_EXPRESSION : RENDERER_MESH_LAYER_EXPRESSION)) ?? null;
    const readRendererMeshTiled = async (name: 'meshTiledRun' | 'meshTiledLayer'): Promise<unknown> =>
      (await appContents()?.executeJavaScript(name === 'meshTiledRun' ? RENDERER_MESH_TILED_RUN_EXPRESSION : RENDERER_MESH_TILED_LAYER_EXPRESSION)) ?? null;
    const readRendererBim = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_BIM_LAYER_EXPRESSION)) ?? null;
    const readRendererHideVolume = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_HIDE_VOLUME_EXPRESSION)) ?? null;
    const readRendererMask = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_MASK_EXPRESSION)) ?? null;
    const readRendererOverlap = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_OVERLAP_EXPRESSION)) ?? null;
    const readRendererCad = async (): Promise<unknown> => (await appContents()?.executeJavaScript(RENDERER_CAD_CONVERT_EXPRESSION)) ?? null;
    installTestHooks(
      globalThis,
      createTestHooks({
        backend,
        guard,
        allowlist,
        opened,
        ...probe,
        readRenderer,
        readVolume,
        storage: storageHooks,
        ai: aiHooks,
        readRendererAi,
        plates: { probe: () => plates.probe(), failNextDbWrite: (reason) => plateStore.failNextDbWrite(reason) },
        readRendererMesh,
        bim,
        readRendererBim,
        readRendererHideVolume,
        readRendererMask,
        readRendererOverlap,
        readRendererCad,
        readRendererMeshTiled,
        viewer,
        maskService,
      }),
    );
  }

  app.on('window-all-closed', () => app.quit());
  // 終了の前に仕事を止めて索引と台帳を書き切る(詳細設計 §8.1)。
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    event.preventDefault();
    // 推論の部品は実行を取り消して停止を最大 5 秒だけ待つ(§15.3.3)。終わり切らなくても標準入力の終わりで自分で止まる。
    tiled.shutdown();
    mesh.shutdown();
    bim.shutdown();
    viewer.siteClosed();
    // bundle を開いていれば閉じて読み取りプロセスを止める(詳細設計 §72.6.6)。
    backend.closeBundle();
    // マスクの書き出しを中止し、止まるまで最長で中止の時間切れ + 2 秒だけ待つ(§73.8)。
    const maskDown = Promise.race([mask.bundleClosed().catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, EXPORT_ABORT_TIMEOUT_MS + 2000).unref())]);
    // マスクのヘルパーを止め、最長で止める時間の 2 倍(標準入力を閉じた後と SIGKILL の後)+ 1 秒だけ待つ(§73.12.6)。
    const maskServiceDown = Promise.race([maskService.bundleClosed().catch(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, MASK_SERVICE_STOP_MS * 2 + 1000).unref())]);
    // 簡易物理の索引の書きかけを捨てる(詳細設計 §65.5.2)。
    physicsIndex.abortPut();
    // プレートの実行を捨て、データベースの worker に close を送って最大 2 秒待つ(§16.8.6)。
    const platesDown = plates.shutdown().catch(() => undefined).then(() => plateStore.shutdown().catch(() => undefined));
    // CAD 変換の部品は導入のジョブと変換の子を木ごと止め、子の停止だけを待つ(§67.4.1)。
    void Promise.all([cache.close().catch(() => safeLog('cacheIndexWriteFailed')), ai.shutdown().catch(() => undefined), cad.shutdown().catch(() => undefined), platesDown, maskDown, maskServiceDown]).finally(() => app.quit());
  });
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });
  await win.loadURL(`${APP_BASE_URL}index.html`).catch(() => safeLog('windowLoadFailed'));
}

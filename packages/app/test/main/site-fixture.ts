// SiteSession と Backend の試験の共通(実物の IvionClient を偽の fetch の上で使う。test-unit.yml の meta.framework 2)。
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';
import { InstanceStore } from '../../src/main/instance-store.ts';
import { MeasureStore } from '../../src/main/measure-store.ts';
import { Backend, registerIpc } from '../../src/main/ipc.ts';
import { type FetchFn, IvionClient } from '../../src/main/ivion-client.ts';
import { OriginAllowlist } from '../../src/main/network-guard.ts';
import { ReadGate } from '../../src/main/node-fetcher.ts';
import { SettingsStore } from '../../src/main/settings-store.ts';
import { VolumeStore } from '../../src/main/volume-store.ts';
import { SiteSession, type SessionCache } from '../../src/main/site-session.ts';
import { TokenStore, type SafeStorageLike } from '../../src/main/token-store.ts';
import { CHANNELS, type AuthChanged, type CloudReadRequest } from '../../src/shared/bridge-api.ts';
import type { Result } from '../../src/shared/result.ts';
import { testCache, useTmp } from './helpers.ts';
import { fakeFetch, json, zeroRange, type Call, type Route } from './ivion-fake.ts';

/** 実データ(kke, 2026-11-03)の attributes。 */
export const REAL_ATTRIBUTES = [
  { name: 'position', size: 12, numElements: 3, type: 'int32' },
  { name: 'rgb', size: 6, numElements: 3, type: 'uint16', max: [65280, 65280, 65280] },
  { name: 'normal_oct16', size: 2, numElements: 2, type: 'uint8' },
];
export const REAL_META = {
  points: 10,
  encoding: 'BROTLI',
  attributes: REAL_ATTRIBUTES,
  scale: [0.001, 0.001, 0.001],
  offset: [1, 2, 3],
  spacing: 0.5,
  boundingBox: { min: [0, 0, 0], max: [10, 64, 20] },
  hierarchy: { firstChunkSize: 22 },
};
export const VISIBILITY_META = { encoding: 'BROTLI', hierarchy: { firstChunkSize: 44 } };
export const TRANSFORM = { site_transform: { r11: 1, r12: 0, r13: 0, tx: 5, r21: 0, r22: 1, r23: 0, ty: 6, r31: 0, r32: 0, r33: 1, tz: 7 } };
export const DATASETS = [
  { id: 1, name: 'n1', title: 'T1', storage_prefix: 'pre/fix', point_cloud_type: 'POTREE2', reference_system_id: 9 },
  { id: 2, name: 'n2', point_cloud_type: 'POTREE2', reference_system_id: 'ref' },
  { id: 3, name: 'n3', point_cloud_type: 'E57', reference_system_id: 9 },
];
export const SIGNED = 'https://cdn.example/base?sig=1';
/** 署名付き URL の有効期間(実データは 5 分)。 */
export const SIGNED_LIFETIME_MS = 5 * 60 * 1000;
const NOW = 1_000_000;
const INSTANCE = 'https://x.example/iv';

export const tick = async (n = 5): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
export const partial = (bytes: Uint8Array, offset: number): Response => new Response(bytes as BodyInit, { status: 206, headers: { 'Content-Range': `bytes ${offset}-${offset + bytes.length - 1}/${offset + bytes.length}` } });
export const status = (code: number): Response => new Response(null, { status: code });
export const bearer = (c: Call): string | null => new Headers(c.init.headers).get('X-Authorization');
export const rangeOf = (c: Call): string | null => new Headers(c.init.headers).get('Range');
export const prefixOf = (c: Call): string => (JSON.parse(c.init.body as string) as { prefix_in_site: string }).prefix_in_site;
export const callsTo = (f: { readonly calls: readonly Call[] }, part: string): Call[] => f.calls.filter((c) => c.url.includes(part));

export function deferred<T = void>(): { readonly promise: Promise<T>; readonly resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** abort でだけ終わる応答。 */
export const hang: Route = (c) =>
  new Promise<Response>((_r, reject) => {
    if (c.init.signal?.aborted) reject(new Error('aborted'));
    c.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  });

export interface Held {
  readonly call: Call;
  readonly resolve: (r: Response) => void;
  readonly reject: (e: unknown) => void;
}

/** 応答を止めて、試験から 1 本ずつ終わらせる。abort で拒否する。 */
export function holdRoute(): { readonly route: Route; readonly held: Held[] } {
  const held: Held[] = [];
  const route: Route = (call) =>
    new Promise<Response>((resolve, reject) => {
      call.init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      held.push({ call, resolve, reject });
    });
  return { route, held };
}

/** 根の塊(Range が 0 から)と HEAD は zeroRange で返し、他は route に任せる(dataset:open の根の塊の読みを通すため)。 */
export const rootOr =
  (route: Route): Route =>
  (c) =>
    c.init.method === 'HEAD' || /^bytes=0-/.test(new Headers(c.init.headers).get('Range') ?? '') ? zeroRange(c) : route(c);

/** SiteSession へ渡す記憶だけの偽の DiskCache(実物の型から Pick した口だけを持つ)。 */
export function memoryCache(options: { enabled?: boolean; writable?: boolean } = {}) {
  const records = new Map<string, Uint8Array>();
  const writes: { key: string; bytes: Uint8Array }[] = [];
  const reads: string[] = [];
  const discarded: string[] = [];
  const removedVersions: unknown[][] = [];
  const state = { enabled: options.enabled ?? true, writable: options.writable ?? true, fetches: 0, holdPut: null as Promise<void> | null, holdGet: null as Promise<void> | null };
  const cache: SessionCache = {
    get enabled() {
      return state.enabled;
    },
    get writable() {
      return state.enabled && state.writable;
    },
    get: async (key) => {
      reads.push(key.text);
      if (state.holdGet !== null) await state.holdGet;
      return records.get(key.text) ?? null;
    },
    put: async (key, bytes) => {
      if (state.holdPut !== null) await state.holdPut;
      writes.push({ key: key.text, bytes });
      records.set(key.text, bytes);
      return true;
    },
    has: (key) => records.has(key),
    discardCorrupt: async (key) => {
      discarded.push(key);
      records.delete(key);
    },
    removeOtherVersions: async (...args) => {
      removedVersions.push(args);
    },
    noteFetch: () => {
      state.fetches++;
    },
  };
  return { cache, records, writes, reads, discarded, removedVersions, state };
}

export const isAllowed = (a: Pick<OriginAllowlist, 'handle'>, url: string): boolean => {
  let cancel = true;
  a.handle({ url }, (r) => (cancel = r.cancel));
  return !cancel;
};

export const readRequest = (over: Partial<CloudReadRequest> = {}): CloudReadRequest => ({ handle: 1, datasetId: 1, layer: 'cloud', offset: 0, size: 22, requestId: 1, ...over });

export interface SiteFixtureOptions {
  /** 真なら本物の待ち(偽のタイマーで回す)。偽なら待ちの長さを記録してすぐ返す。 */
  readonly realSleep?: boolean;
  readonly accessToken?: string;
  /** 真なら .bin の経路を dataset:open の中でもそのまま使う(キャッシュの経路の試験)。 */
  readonly cacheRoutes?: boolean;
  readonly instanceId?: string;
  readonly cache?: SessionCache | null;
}

const baseRoutes = (now: () => number): Record<string, Route> => ({
  '/datasets': () => json(DATASETS),
  'signed/url': () => json({ url: SIGNED, expires_at_millis: now() + SIGNED_LIFETIME_MS }),
  affine_ref_sys: () => json(TRANSFORM),
  'cloud/metadata.json': () => json(REAL_META),
  // 実データでは無いファイルの署名付き URL は 404。
  'visibility/metadata.json': () => status(404),
  'hierarchy.bin': zeroRange,
});

/** dataset:open の中の読み(根の塊と probe)を、試験が差し替えた .bin の経路へ通さない(従来の経路の試験のため)。 */
export interface OpenPhase {
  opening: number;
}

/** dataset:open の中の .bin の読み(根の塊と probe)を記録にも試験の経路にも通さない(従来の経路の試験のため)。HEAD はいつも 404(版を求めない)。 */
export function legacyFetch(fetch: FetchFn, phase: OpenPhase): FetchFn {
  return async (url, init) => {
    if (!/\.bin(\?|$)/.test(url)) return fetch(url, init);
    if (init.method === 'HEAD') return status(404);
    if (phase.opening > 0 && /^bytes=0-/.test(new Headers(init.headers).get('Range') ?? '')) return zeroRange({ url, init });
    return fetch(url, init);
  };
}

export function siteFixture(routes: Readonly<Record<string, Route>> = {}, options: SiteFixtureOptions = {}) {
  let now = NOW;
  const phase: OpenPhase = { opening: 0 };
  const f = fakeFetch({ ...baseRoutes(() => now), ...routes });
  const client = new IvionClient({ instanceId: 'i', baseUrl: INSTANCE, fetch: options.cacheRoutes === true ? f.fetch : legacyFetch(f.fetch, phase), tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined, now: () => now });
  client.completeLogin({ accessToken: options.accessToken ?? 'opaque', refreshToken: 'r' });
  const allowlist = new OriginAllowlist();
  allowlist.setInstances([INSTANCE]);
  const delays: number[] = [];
  const gate = new ReadGate();
  const session = new SiteSession({
    client,
    allowlist,
    gate,
    openGate: new ReadGate(4, Number.POSITIVE_INFINITY),
    resolveHost: async () => ['8.8.8.8'],
    siteId: 7,
    handle: 1,
    now: () => now,
    ...(options.instanceId === undefined ? {} : { instanceId: options.instanceId }),
    ...(options.cache === undefined ? {} : { cache: options.cache }),
    ...(options.realSleep === true ? {} : { sleep: async (ms: number) => void delays.push(ms) }),
  });
  if (options.cacheRoutes !== true) {
    const open = session.openDataset.bind(session);
    session.openDataset = async (id: number) => {
      phase.opening++;
      try {
        return await open(id);
      } finally {
        phase.opening--;
      }
    };
  }
  return { session, f, allowlist, gate, delays, client, now: () => now, advance: (ms: number) => (now += ms) };
}

/** 一覧を読んでデータセットを開いた状態。 */
export async function openedFixture(routes: Readonly<Record<string, Route>> = {}, options: SiteFixtureOptions = {}, datasetId = 1) {
  const m = siteFixture(routes, options);
  await m.session.listDatasets();
  const opened = await m.session.openDataset(datasetId);
  // dataset:open が先に読んだ根の塊をここで受け取り、以後の要求は通信で読む(従来の経路の試験のため。詳細設計 §8.2.3)。
  await m.session.readHierarchy({ handle: 1, datasetId, layer: 'cloud', offset: 0, size: opened.metadata.firstChunkSize, requestId: 999_999 });
  if (opened.visibility !== null) await m.session.readHierarchy({ handle: 1, datasetId, layer: 'visibility', offset: 0, size: opened.visibility.firstChunkSize, requestId: 999_998 });
  return m;
}

const storage: SafeStorageLike = { isEncryptionAvailable: () => true, encryptString: (t) => Buffer.from(t), decryptString: (b) => b.toString() };
const tmp = useTmp();

const mainFrame = { url: 'app://site-vantage/index.html' };
const appContents = { mainFrame } as unknown as WebContents;
const trustedEvent = { sender: appContents, senderFrame: mainFrame } as unknown as IpcMainInvokeEvent;
type IpcRoute = (e: IpcMainInvokeEvent, ...a: unknown[]) => Promise<unknown>;

/** 実物の Backend と registerIpc を、ログイン済みで選択した状態で返す。 */
export async function backendFixture(routes: Readonly<Record<string, Route>> = {}, urls: readonly string[] = [INSTANCE]) {
  const phase: OpenPhase = { opening: 0 };
  const dir = tmp();
  const settings = new SettingsStore(dir);
  const instances = new InstanceStore(settings);
  const tokens = new TokenStore(dir, storage);
  const allowlist = new OriginAllowlist();
  const events: AuthChanged[] = [];
  const f = fakeFetch({
    ...baseRoutes(Date.now),
    'version.json': () => json({ version: '12.1.6' }),
    '/api/sites': () => json([{ id: 7, name: 'A' }, { id: 8, name: 'B' }]),
    ...routes,
  });
  const backend = new Backend({ cache: testCache(dir, settings), settings, instances, measures: new MeasureStore(dir), tokens, allowlist, fetch: legacyFetch(f.fetch, phase), resolveHost: async () => ['8.8.8.8'], openExternal: () => undefined, osLanguage: 'ja', send: (e) => void events.push(e), volumes: new VolumeStore(dir) });
  const ipc = new Map<string, IpcRoute>();
  registerIpc({ handle: (ch: string, h: IpcRoute) => void ipc.set(ch, h) } as unknown as Pick<IpcMain, 'handle'>, () => appContents, backend);
  const call = async (channel: string, ...args: unknown[]): Promise<Result<unknown>> => {
    if (channel !== CHANNELS.datasetOpen) return ipc.get(channel)!(trustedEvent, ...args) as Promise<Result<unknown>>;
    phase.opening++;
    try {
      const r = (await ipc.get(channel)!(trustedEvent, ...args)) as Result<{ metadata: { firstChunkSize: number } }>;
      // dataset:open が先に読んだ根の塊を受け取っておき、以後の要求は通信で読む(従来の経路の試験のため)。
      if (r.ok) await ipc.get(CHANNELS.cloudReadHierarchy)!(trustedEvent, { handle: args[0], datasetId: args[1], layer: 'cloud', offset: 0, size: r.value.metadata.firstChunkSize, requestId: 999_999 });
      return r;
    } finally {
      phase.opening--;
    }
  };
  const select = async (url: string): Promise<void> => {
    const id = (await backend.instancesList()).instances.find((i) => i.url === url)!.id;
    backend.instancesSelect(id);
    await backend.sitesList();
  };
  for (const url of urls) backend.setTokensForTest(url, { accessToken: 'opaque', refreshToken: 'r' });
  await select(urls[0]!);
  /** site:open して handle を返す。 */
  const openSite = async (siteId = 7): Promise<number> => {
    const r = await call(CHANNELS.siteOpen, siteId);
    if (!r.ok) throw new Error(`site:open ${r.error.kind}`);
    return (r.value as { handle: number }).handle;
  };
  return { backend, f, events, allowlist, call, select, openSite };
}

// ---- POI(詳細設計 §9.3)----

/** POI の試験のインスタンス(パスなし)。 */
export const POI_BASE = 'https://ivion.example';
/** アイコンの参照に入れる目印(x_authorization)。 */
export const POI_MARK = 'MARK_POI_ICON_TOKEN';
export const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
export const GIF_BYTES = new TextEncoder().encode('GIF89a-gif');

/** kke の実データ(2026-11-03)の形の pois・poi_types・poi_type_groups。 */
export const POI_ROWS = [
  { id: 1, scs_location: [1, 2, 3], titles: { ja: '消火器', en: 'Extinguisher', de: 'Feuerlöscher' }, descriptions: { ja: '<p>1F</p>' }, poi_type_id: 10, icon: 'img/a.png', importance: 1, updated_date: 1762128000000, visibility_check: true, attributes: {} },
  { id: 2, scs_location: [4, 5, 6], titles: { en: 'Door' }, descriptions: {}, poi_type_id: 10, icon: `/img/a.png?x_authorization=${POI_MARK}`, importance: 0, updated_date: 1762128000000, visibility_check: false, attributes: { k: 'v' } },
  { id: 3, scs_location: [7, 8, 9], titles: { ja: '階段' }, descriptions: {}, poi_type_id: 11, icon: 'img/b.png', importance: 0, updated_date: 1762128000000, visibility_check: false, attributes: {} },
  { id: 4, scs_location: [0, 0, 0], titles: { ja: '外' }, descriptions: {}, poi_type_id: null, icon: 'https://cdn.example/x.png', importance: 0, updated_date: 1762128000000, visibility_check: false, attributes: {} },
];
export const POI_TYPE_ROWS = [
  { id: 10, name: { ja: '消火', en: 'Fire' }, icon: 'img/a.png', poi_type_group_id: 20 },
  { id: 11, name: { ja: '階段', en: 'Stairs' }, icon: null, poi_type_group_id: 20 },
];
export const POI_GROUP_ROWS = [{ id: 20, name: { ja: '設備', en: 'Facility' } }];

export const poiRoutes = (over: Readonly<Record<string, Route>> = {}): Record<string, Route> => ({
  '/api/site/7/pois': () => json(POI_ROWS),
  '/api/site/7/poi_types': () => json(POI_TYPE_ROWS),
  '/api/site/7/poi_type_groups': () => json(POI_GROUP_ROWS),
  '/img/a.png': () => new Response(PNG_BYTES as BodyInit, { headers: { 'Content-Type': 'image/png' } }),
  '/img/b.png': () => new Response(GIF_BYTES as BodyInit, { headers: { 'Content-Type': 'image/gif' } }),
  // icon が null の種別(11)が指す既定の POI のアイコン(UT-5100)。
  '/img/poi_navvis/generic_poi.png': () => new Response(PNG_BYTES as BodyInit, { headers: { 'Content-Type': 'image/png' } }),
  ...over,
});

/** 応答の最終の URL を置く(実物の fetch はリダイレクトの後の URL を持つ)。 */
export const withUrl = (response: Response, url: string): Response => Object.defineProperty(response, 'url', { value: url });

/** POI の口を試す SiteSession(インスタンスは POI_BASE、サイト 7、handle 1)。 */
export function poiSessionFixture(routes: Readonly<Record<string, Route>> = {}) {
  const f = fakeFetch(poiRoutes(routes));
  const client = new IvionClient({ instanceId: 'i', baseUrl: POI_BASE, fetch: f.fetch, tokens: { load: () => undefined, save: () => undefined, remove: () => undefined }, onChanged: () => undefined, onSessionLost: () => undefined });
  client.completeLogin({ accessToken: 'opaque', refreshToken: 'r' });
  const allowlist = new OriginAllowlist();
  allowlist.setInstances([POI_BASE]);
  const session = new SiteSession({ client, allowlist, gate: new ReadGate(), openGate: new ReadGate(4, Number.POSITIVE_INFINITY), resolveHost: async () => ['8.8.8.8'], siteId: 7, handle: 1 });
  return { session, f, client };
}

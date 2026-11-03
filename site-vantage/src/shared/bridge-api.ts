// preload が window.siteVantage に出す口とチャネル名・DTO・引数の検証(詳細設計 §3.2)。型の正はこのファイルで、main と preload の両方が使う。
// shared は Node も electron も import しない。
import { parseCropPatch, type CropPatch, type CropRow } from './crop.ts';
import { parseDollhousePatch, type DollhousePatch, type DollhouseRow } from './dollhouse.ts';
import { CACHE_LIMITS, type CacheKind, type CacheView, isCacheLimit } from './cache-api.ts';
import type { Box3, Vec3 } from './node-box.ts';
import type { Result } from './result.ts';

export const CHANNELS = {
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  instancesList: 'instances:list',
  instancesAdd: 'instances:add',
  instancesRemove: 'instances:remove',
  instancesSelect: 'instances:select',
  authStart: 'auth:start',
  authReopen: 'auth:reopen',
  authCancel: 'auth:cancel',
  authRetry: 'auth:retry',
  authLogout: 'auth:logout',
  sitesList: 'sites:list',
  siteOpen: 'site:open',
  siteClose: 'site:close',
  siteModel: 'site:model',
  datasetOpen: 'dataset:open',
  cloudReadHierarchy: 'cloud:read-hierarchy',
  cloudReadNode: 'cloud:read-node',
  cloudCancel: 'cloud:cancel',
  authChanged: 'auth:changed',
  cacheGet: 'cache:get',
  cacheClear: 'cache:clear',
  cachePin: 'cache:pin',
  cacheResume: 'cache:resume',
  cacheCheck: 'cache:check',
  cacheCancelPin: 'cache:cancel-pin',
  cacheUnpin: 'cache:unpin',
  cacheChanged: 'cache:changed',
  connectivityChanged: 'connectivity:changed',
} as const;

// ---- 設定(詳細設計 §2.1) ----

export type Language = 'ja' | 'en';
export type Theme = 'light' | 'dark';

export interface PanelSettings {
  readonly open: boolean;
  /** CSS の px。 */
  readonly width: number;
}

/** 設定(instances を除く)。 */
export interface AppSettings {
  /** null は OS の言語。 */
  readonly language: Language | null;
  /** null は OS の設定。切り替えて初めて値を持つ。 */
  readonly theme: Theme | null;
  readonly panels: { readonly left: PanelSettings; readonly right: PanelSettings };
  readonly pointBudget: number;
  /** 固定の px。 */
  readonly pointSize: number;
  /** クロップ中のサイトの箱(書いた順。詳細設計 §10.2.2)。 */
  readonly crops: readonly CropRow[];
  /** サイトごとの表示の種類と天井の高さ(書いた順。詳細設計 §12.2.3)。 */
  readonly dollhouses: readonly DollhouseRow[];
  /** キャッシュの上限(GB。0 は無効。詳細設計 §8.3)。 */
  readonly cacheLimits: { readonly cloud: number; readonly pano: number };
}

/** settings:update の引数。パネルは片方・片方の項目だけでもよい。 */
export interface SettingsPatch {
  readonly language?: Language | null;
  readonly theme?: Theme | null;
  readonly panels?: { readonly left?: Partial<PanelSettings>; readonly right?: Partial<PanelSettings> };
  readonly pointBudget?: number;
  readonly pointSize?: number;
  /** クロップの箱の 1 組の書きか消し(列の全体は運ばない。詳細設計 §10.3.1)。 */
  readonly crop?: CropPatch;
  /** ドールハウスの表示の状態の 1 組の書き(詳細設計 §12.3.2)。 */
  readonly dollhouse?: DollhousePatch;
  readonly cacheLimits?: { readonly cloud?: number; readonly pano?: number };
}

/** settings:update の値。saved はファイルへ書けたか(書けなくてもメインのメモリの値は新しい。詳細設計 §10.3.1)。 */
export interface SettingsUpdated {
  readonly settings: AppSettings;
  readonly saved: boolean;
}

/** 既定値と範囲(機能設計 §2.6・§2.7)。main が丸めに使い、レンダラが入力の範囲に使う。 */
export const SETTINGS_LIMITS = {
  leftPanel: { min: 220, max: 480, default: 280 },
  rightPanel: { min: 280, max: 560, default: 360 },
  pointBudget: { options: [2_000_000, 4_000_000, 8_000_000, 16_000_000, 24_000_000, 40_000_000, 60_000_000, 100_000_000], default: 8_000_000 },
  pointSize: { min: 1, max: 5, default: 2 },
  cacheLimits: CACHE_LIMITS,
} as const;

export const DEFAULT_SETTINGS: AppSettings = {
  language: null,
  theme: null,
  panels: {
    left: { open: true, width: SETTINGS_LIMITS.leftPanel.default },
    right: { open: true, width: SETTINGS_LIMITS.rightPanel.default },
  },
  pointBudget: SETTINGS_LIMITS.pointBudget.default,
  pointSize: SETTINGS_LIMITS.pointSize.default,
  crops: [],
  dollhouses: [],
  cacheLimits: { cloud: CACHE_LIMITS.cloud.default, pano: CACHE_LIMITS.pano.default },
};

/** settings:get の値。 */
export interface SettingsInfo {
  readonly settings: AppSettings;
  /** OS の言語(先頭が日本語なら ja、他は en)。 */
  readonly osLanguage: Language;
  readonly encryptionAvailable: boolean;
  /** 保存した設定が読めず、既定で起動した。 */
  readonly loadFailed: boolean;
}

// ---- インスタンスとログイン(機能設計 §2.9.2) ----

export const AUTH_STATES = ['loggedOut', 'awaitingApproval', 'exchanging', 'restoring', 'loggedIn'] as const;
export type AuthState = (typeof AUTH_STATES)[number];
export const REFRESH_STATES = ['fresh', 'refreshing', 'stalled'] as const;
export type RefreshState = (typeof REFRESH_STATES)[number];
export const AUTH_REASONS = ['cancelled', 'denied', 'expired', 'refreshRejected', 'failed'] as const;
export type AuthReason = (typeof AUTH_REASONS)[number];

/** 1 インスタンスのログインの状態。トークンを載せない。 */
export interface AuthView {
  readonly state: AuthState;
  /** loggedIn の中の状態。 */
  readonly refresh?: RefreshState;
  readonly reason?: AuthReason;
  readonly username?: string;
  /** 承認の残り秒。 */
  readonly remainingSeconds?: number;
  /** 承認の確認に通信で失敗している間は真。 */
  readonly confirmFailing?: boolean;
}

/** メイン → レンダラの唯一のイベント。 */
export interface AuthChanged extends AuthView {
  readonly instanceId: string;
}

export interface InstanceView {
  readonly id: string;
  /** 利用者が入力したインスタンスの URL(正規化後)で、秘密を含まない。 */
  readonly url: string;
  readonly name: string;
  readonly auth: AuthState;
  readonly connectivity: Connectivity;
  readonly reason: OfflineReason | null;
  /** 最後にオンラインだった時刻(ミリ秒)。無ければ null。 */
  readonly lastOnlineAt: number | null;
}

// ---- オフライン(詳細設計 §8.10) ----

export type Connectivity = 'online' | 'offline';
/** notLoggedIn はログインが無い、unreachable は接続できない。 */
export type OfflineReason = 'notLoggedIn' | 'unreachable';

/** connectivity:changed の値。closedSiteId は閉じたサイト、reopenDatasets は版が違うので開き直すデータセット。 */
export interface ConnectivityChanged {
  readonly instanceId: string;
  readonly connectivity: Connectivity;
  readonly reason: OfflineReason | null;
  readonly lastOnlineAt: number | null;
  readonly closedSiteId?: number;
  readonly reopenDatasets?: readonly number[];
}

export function isConnectivityChanged(v: unknown): v is ConnectivityChanged {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['instanceId'] === 'string' &&
    (o['connectivity'] === 'online' || o['connectivity'] === 'offline') &&
    (o['reason'] === null || o['reason'] === 'notLoggedIn' || o['reason'] === 'unreachable') &&
    (o['lastOnlineAt'] === null || typeof o['lastOnlineAt'] === 'number') &&
    (o['closedSiteId'] === undefined || typeof o['closedSiteId'] === 'number') &&
    (o['reopenDatasets'] === undefined || (Array.isArray(o['reopenDatasets']) && o['reopenDatasets'].every((d) => typeof d === 'number')))
  );
}

/** instances:list の値。 */
export interface InstanceList {
  readonly instances: InstanceView[];
  readonly selectedId: string | null;
}

export function isAuthChanged(v: unknown): v is AuthChanged {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o['instanceId'] === 'string' &&
    (AUTH_STATES as readonly unknown[]).includes(o['state']) &&
    (o['refresh'] === undefined || (REFRESH_STATES as readonly unknown[]).includes(o['refresh'])) &&
    (o['reason'] === undefined || (AUTH_REASONS as readonly unknown[]).includes(o['reason'])) &&
    (o['username'] === undefined || typeof o['username'] === 'string') &&
    (o['remainingSeconds'] === undefined || typeof o['remainingSeconds'] === 'number') &&
    (o['confirmFailing'] === undefined || typeof o['confirmFailing'] === 'boolean')
  );
}

// ---- サイトとデータセット ----

export interface SiteView {
  readonly id: number;
  readonly name: string;
  readonly description: string;
}

export type DatasetUnavailableReason = 'oldVersion' | 'notPotree2' | 'noReferenceSystem';

export interface DatasetView {
  readonly id: number;
  /** タイトル、無ければ名前。 */
  readonly label: string;
  /** 表示できる。偽なら reason を持つ。 */
  readonly streamable: boolean;
  readonly reason?: DatasetUnavailableReason;
}

/** sites:list の値。offline はキャッシュ(PIN)から返したときの理由で、オンラインなら無し。 */
export interface SiteList {
  readonly sites: SiteView[];
  readonly offline?: OfflineReason;
}

/** site:open の値。 */
export interface SiteOpened {
  /** 取り回し番号。閉じたサイトの番号の要求は aborted で返る。 */
  readonly handle: number;
  readonly datasets: DatasetView[];
  /** キャッシュ(PIN)から開いたときの理由。 */
  readonly offline?: OfflineReason;
}

/** site:model の階の 1 つ(詳細設計 §12.2.1)。高さはサイト座標 m。 */
export interface FloorView {
  /** 階の名前(文字列でなければ空。200 字で切る)。 */
  readonly name: string;
  /** 親の建物の名前。建物の無い階は null。 */
  readonly building: string | null;
  /** 床(scs_z_min)。 */
  readonly floor: number;
  /** 上端(scs_z_max)。床より大きい有限の数でなければ null。 */
  readonly top: number | null;
}

/** site:model の値。 */
export interface SiteModel {
  readonly floors: FloorView[];
}

export interface CloudAttribute {
  readonly name: string;
  /** metadata の size。1 点の実サイズは position 16・rgb 8・他はこの値(詳細設計 §2.4)。 */
  readonly size: number;
}

/** 点群の metadata の必要項目。encoding は BROTLI で position と rgb があることをメインが確かめてある。 */
export interface CloudMetadata {
  readonly points: number;
  readonly boundingBox: Box3;
  readonly scale: Vec3;
  readonly offset: Vec3;
  /** 正でなければ根の箱の最長の辺 ÷ 128。 */
  readonly spacing: number;
  readonly attributes: readonly CloudAttribute[];
  /** 階層の根の大きさ。cloud:read-hierarchy の offset 0 の size。 */
  readonly firstChunkSize: number;
  /** 1 か 256(詳細設計 §2.4)。 */
  readonly colorDivisor: number;
}

/** 可視性の metadata。encoding が BROTLI であることをメインが確かめてある。マスクの長さは読むときに確かめる。 */
export interface VisibilityMetadata {
  readonly firstChunkSize: number;
}

/** site_transform の行優先の 12 項目 r11, r12, r13, tx, r21, r22, r23, ty, r31, r32, r33, tz(詳細設計 §5.6)。 */
export type AffineMatrix12 = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

/** dataset:open の値。visibility が null なら可視性を持たない(全点を描く)。 */
export interface DatasetOpened {
  readonly metadata: CloudMetadata;
  /** 実データに沿うデータセット座標の箱(datasets の bounding_box_*)。全体表示と範囲の表示に使う。metadata の箱は八分木のために立方体へ広げてあるので LOD にだけ使う。 */
  readonly contentBox: Box3;
  readonly visibility: VisibilityMetadata | null;
  readonly matrix: AffineMatrix12;
  /** キャッシュから開いていたデータセットをオンラインで開き直したとき、版が違えば真(表示を捨てて読み直す)。 */
  readonly versionChanged?: boolean;
}

export const LAYERS = ['cloud', 'visibility'] as const;
export type Layer = (typeof LAYERS)[number];

/** cloud:read-hierarchy の引数。メインは階層を読まないので、形と上限とデータセットの層だけを確かめる。 */
export interface CloudReadRequest {
  readonly handle: number;
  readonly datasetId: number;
  readonly layer: Layer;
  readonly offset: number;
  readonly size: number;
  /** レンダラが発番する正の整数(cloud:cancel で切るため)。未完了の ID と重なれば拒む。 */
  readonly requestId: number;
}

/** cloud:read-node の引数。 */
export interface CloudReadNodeRequest extends CloudReadRequest {
  /** 点数 × 1 点の実サイズの和、マスクは点数。解凍の上限と予算の見積もりに使い、解凍後の長さと一致しなければ invalid。 */
  readonly expectedBytes: number;
}

/** 1 回の読み込みの size の上限(64 MiB)と解凍後の上限(256 MiB)。URL と表示名の字数の上限(詳細設計 §3.2)。 */
export const MAX_READ_BYTES = 64 * 1024 * 1024;
export const MAX_DECOMPRESSED_BYTES = 256 * 1024 * 1024;
export const MAX_URL_LENGTH = 2048;
export const MAX_NAME_LENGTH = 200;
export const MAX_CANCEL_IDS = 1024;

// ---- 口 ----

/** 対象のインスタンスはメインが持つ選択中のもの(auth:*・sites:list)。 */
export interface SiteVantageBridge {
  settingsGet(): Promise<Result<SettingsInfo>>;
  settingsUpdate(patch: SettingsPatch): Promise<Result<SettingsUpdated>>;
  instancesList(): Promise<Result<InstanceList>>;
  instancesAdd(url: string, name?: string): Promise<Result<InstanceView>>;
  instancesRemove(instanceId: string): Promise<Result<void>>;
  instancesSelect(instanceId: string | null): Promise<Result<AuthView>>;
  authStart(): Promise<Result<void>>;
  authReopen(): Promise<Result<void>>;
  authCancel(): Promise<Result<void>>;
  authRetry(): Promise<Result<void>>;
  authLogout(): Promise<Result<void>>;
  sitesList(): Promise<Result<SiteList>>;
  siteOpen(siteId: number): Promise<Result<SiteOpened>>;
  siteClose(): Promise<Result<void>>;
  datasetOpen(handle: number, datasetId: number): Promise<Result<DatasetOpened>>;
  /** 開いているサイトの階(404 は空の列)。 */
  siteModel(handle: number): Promise<Result<SiteModel>>;
  cloudReadHierarchy(request: CloudReadRequest): Promise<Result<Uint8Array>>;
  /** 解凍済みのバイト列。 */
  cloudReadNode(request: CloudReadNodeRequest): Promise<Result<Uint8Array>>;
  cloudCancel(requestIds: readonly number[]): Promise<Result<void>>;
  /** 戻りの関数で解除する。 */
  onAuthChanged(listener: (event: AuthChanged) => void): () => void;
  // キャッシュと PIN(詳細設計 §8.4)。PIN はメインが発番する ID で指す。
  cacheGet(): Promise<Result<CacheView>>;
  cacheClear(kind: CacheKind): Promise<Result<void>>;
  /** 戻りは PIN の ID。 */
  cachePin(handle: number, includePois?: boolean): Promise<Result<string>>;
  cacheResume(pinId: string): Promise<Result<void>>;
  cacheCheck(pinId: string): Promise<Result<void>>;
  cacheCancelPin(pinId: string): Promise<Result<void>>;
  cacheUnpin(pinId: string): Promise<Result<void>>;
  /** 戻りの関数で解除する。 */
  onCacheChanged(listener: (view: CacheView) => void): () => void;
  /** 戻りの関数で解除する。 */
  onConnectivityChanged(listener: (event: ConnectivityChanged) => void): () => void;
}

// ---- 引数の検証 ----

export const isIntId = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
export const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 点の大きさは 1〜5 の整数(機能設計 §2.6)。 */
export const isPointSize = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= SETTINGS_LIMITS.pointSize.min && v <= SETTINGS_LIMITS.pointSize.max;

function parsePanelPatch(v: unknown, limit: { readonly min: number; readonly max: number }): Partial<PanelSettings> | null {
  if (!isRecord(v)) return null;
  if (Object.keys(v).some((k) => k !== 'open' && k !== 'width')) return null;
  if (v['open'] !== undefined && typeof v['open'] !== 'boolean') return null;
  if (v['width'] !== undefined && (!finite(v['width']) || v['width'] < limit.min || v['width'] > limit.max)) return null;
  return { ...(v['open'] === undefined ? {} : { open: v['open'] }), ...(v['width'] === undefined ? {} : { width: v['width'] }) };
}

/** 設定の変更の引数。型や範囲が違う・知らないキー(instances を含む)があれば null(機能設計 §1.3)。 */
export function parseSettingsPatch(v: unknown): SettingsPatch | null {
  if (!isRecord(v)) return null;
  const known = new Set(['language', 'theme', 'panels', 'pointBudget', 'pointSize', 'crop', 'dollhouse', 'cacheLimits']);
  if (Object.keys(v).some((k) => !known.has(k))) return null;
  const out: { -readonly [K in keyof SettingsPatch]: SettingsPatch[K] } = {};
  if (v['language'] !== undefined) {
    if (v['language'] !== null && v['language'] !== 'ja' && v['language'] !== 'en') return null;
    out.language = v['language'];
  }
  if (v['theme'] !== undefined) {
    if (v['theme'] !== null && v['theme'] !== 'light' && v['theme'] !== 'dark') return null;
    out.theme = v['theme'];
  }
  if (v['pointBudget'] !== undefined) {
    if (!(SETTINGS_LIMITS.pointBudget.options as readonly unknown[]).includes(v['pointBudget'])) return null;
    if (!finite(v['pointBudget'])) return null;
    out.pointBudget = v['pointBudget'];
  }
  if (v['pointSize'] !== undefined) {
    if (!isPointSize(v['pointSize'])) return null;
    out.pointSize = v['pointSize'];
  }
  if (v['panels'] !== undefined) {
    const p = v['panels'];
    if (!isRecord(p) || Object.keys(p).some((k) => k !== 'left' && k !== 'right')) return null;
    const left = p['left'] === undefined ? undefined : parsePanelPatch(p['left'], SETTINGS_LIMITS.leftPanel);
    const right = p['right'] === undefined ? undefined : parsePanelPatch(p['right'], SETTINGS_LIMITS.rightPanel);
    if (left === null || right === null) return null;
    out.panels = { ...(left === undefined ? {} : { left }), ...(right === undefined ? {} : { right }) };
  }
  if (v['crop'] !== undefined) {
    const crop = parseCropPatch(v['crop']);
    if (crop === null) return null;
    out.crop = crop;
  }
  if (v['dollhouse'] !== undefined) {
    const dollhouse = parseDollhousePatch(v['dollhouse']);
    if (dollhouse === null) return null;
    out.dollhouse = dollhouse;
  }
  if (v['cacheLimits'] !== undefined) {
    const c = v['cacheLimits'];
    if (!isRecord(c) || Object.keys(c).some((k) => k !== 'cloud' && k !== 'pano')) return null;
    if (c['cloud'] !== undefined && !isCacheLimit('cloud', c['cloud'])) return null;
    if (c['pano'] !== undefined && !isCacheLimit('pano', c['pano'])) return null;
    out.cacheLimits = { ...(c['cloud'] === undefined ? {} : { cloud: c['cloud'] }), ...(c['pano'] === undefined ? {} : { pano: c['pano'] }) };
  }
  return out;
}

/** cloud:read-hierarchy の引数の形と上限。 */
export function parseCloudRead(v: unknown): CloudReadRequest | null {
  if (!isRecord(v)) return null;
  const { handle, datasetId, layer, offset, size, requestId } = v;
  if (!isIntId(handle) || !isIntId(datasetId) || !isIntId(offset) || !isIntId(requestId) || !isIntId(size)) return null;
  if (layer !== 'cloud' && layer !== 'visibility') return null;
  if (requestId <= 0 || size <= 0 || size > MAX_READ_BYTES || !Number.isSafeInteger(offset + size)) return null;
  return { handle, datasetId, layer, offset, size, requestId };
}

/** cloud:read-node の引数の形と上限。 */
export function parseCloudReadNode(v: unknown): CloudReadNodeRequest | null {
  const base = parseCloudRead(v);
  if (base === null) return null;
  const expectedBytes = (v as Record<string, unknown>)['expectedBytes'];
  if (!isIntId(expectedBytes) || expectedBytes <= 0 || expectedBytes > MAX_DECOMPRESSED_BYTES) return null;
  return { ...base, expectedBytes };
}

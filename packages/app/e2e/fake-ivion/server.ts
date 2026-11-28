// 偽 IVION(機能試験仕様 §2.3、総合試験仕様 §2.3)。試験のプロセスの中に node:http で立て、127.0.0.1 の空きポートで待つ。試験対象のコードを読み込まない。
// 制御は同じプロセスからメソッドで行う。要求の記録は全件を records に残す。記録に本物の秘密は入らない(偽のトークンと署名だけ)。
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PanoPose } from './ai-pano.ts';
import { type Catalog, type DatasetDef, PROJ4_DEFS, type SiteDef, type TiledMapDef, functionalCatalog, measureCatalog, systemCatalog, translate, volumeCatalog } from './catalog.ts';
import type { ByteSource, CloudFile, Layer } from './cloud.ts';
import { POI_ICONS, POI_MARK_PLACEHOLDER, solidPng } from './poi.ts';
import { seededRandom, wrongLengthBrotli } from './potree-encode.ts';

export type InstanceName = 'iv' | 'other' | 'empty';

/** /api/user の利用者の項目(本物の形の名前)。 */
export interface FakeUser {
  readonly username?: string;
  readonly first_name?: string | null;
  readonly last_name?: string | null;
  readonly email?: string | null;
}

/** 振る舞いの差し替え(手順 S)。 */
export type InjectAction =
  | { readonly type: 'pass' }
  | { readonly type: 'status'; readonly status: number; readonly body?: string }
  | { readonly type: 'json'; readonly body: unknown; readonly status?: number }
  | { readonly type: 'redirect'; readonly location: string; readonly status?: number }
  /** 応答を返さずに接続を切る。 */
  | { readonly type: 'drop' }
  /** 本文の途中で接続を切る。 */
  | { readonly type: 'dropMidBody' }
  /** 応答を止めて、解放されるまで保つ。解放の後は既定の応答を返す。 */
  | { readonly type: 'hold' }
  /** Range に 200 と全体で返す。apparentBytes があればその大きさの 0 を流す。 */
  | { readonly type: 'full200'; readonly apparentBytes?: number; readonly bytesPerSecond?: number }
  /** Content-Range の開始と終了をずらす(本文はそのまま)。 */
  | { readonly type: 'shiftContentRange' }
  | { readonly type: 'shortBody' }
  | { readonly type: 'longBody' }
  | { readonly type: 'corruptBrotli' }
  /** 大きさは範囲どおりで、解凍の長さが合わない。 */
  | { readonly type: 'wrongDecompressedLength' }
  | { readonly type: 'corruptJson' };

export interface InjectRule {
  /** 省略は全インスタンス。 */
  readonly instance?: InstanceName;
  /** HTTP のメソッド(HEAD など)。省略は全部。 */
  readonly method?: string;
  /** インスタンスの下のパスの前方一致(例 /api/sites、/api/auth/mandate/exchange)。 */
  readonly path?: string;
  /** データセットのキー(D1 など)。signed/url・affine_ref_sys・データのファイルに効く。 */
  readonly dataset?: string;
  readonly layer?: Layer;
  /** metadata.json / hierarchy.bin / octree.bin / pano/<n>.nvr。 */
  readonly file?: string;
  /** ノードの名前。その octree.bin の範囲の要求に効く。 */
  readonly node?: string;
  /** 効く回数。省略は外すまで。 */
  readonly count?: number;
  /** 応答の前に待つ。 */
  readonly delayMs?: number;
  readonly action: InjectAction;
}

export interface InjectHandle {
  /** 差し替えを外す(保っている要求は解放しない)。 */
  remove(): void;
  /** hold の要求を解放して差し替えを外す。 */
  release(): void;
  /** 今 hold で止まっている要求。 */
  held(): readonly RequestRecord[];
  /** n 本が hold に入るまで待つ。 */
  waitHeld(n?: number, timeoutMs?: number): Promise<void>;
}

/** 要求の記録。 */
export interface RequestRecord {
  readonly time: number;
  readonly method: string;
  /** クエリを含むパス。 */
  readonly url: string;
  /** クエリを除くパス。 */
  readonly path: string;
  readonly instance: InstanceName | null;
  /** インスタンスの下のパス(クエリなし)。 */
  readonly subPath: string;
  readonly hasAuthorization: boolean;
  /** X-Authorization のアクセストークンの通番(読めないときは null)。 */
  tokenVersion: number | null;
  readonly range: string | null;
  dataset: string | null;
  layer: Layer | null;
  file: string | null;
  /** Range の開始が当たったノードの名前。 */
  node: string | null;
  status: number | null;
  /** 応答の本文として書いたバイト数。 */
  bytesSent: number;
  /** 応答を書き終える前に接続が切れた。 */
  aborted: boolean;
  finished: boolean;
  /** 差し替えの drop / dropMidBody で切った。 */
  dropped: boolean;
  /** hold で止まっている間。 */
  holding: boolean;
  /** その接続で何本目の要求か(0 は新しい接続)。Chromium は使い回した接続が応答の前に切られると同じ要求を黙って送り直すので、その見分けに使う。 */
  readonly socketRequestIndex: number;
}

export interface IssueOptions {
  /** アクセストークンの有効秒。null は exp なし。 */
  readonly accessTtlSec?: number | null;
  readonly refreshTtlSec?: number;
  /** refresh token の iat を今からこの秒だけ前にする。 */
  readonly refreshIatAgoSec?: number;
}

export interface FakeIvionOptions {
  /** 'functional' は /iv・/other に §2.3 の表、'system' は総合試験の表、'volume' は体積が既知の形(詳細設計 §11.13)、'measure' は計測の見本の既知の点のサイト、'none' はサイト 0 件(偽 CDN・接続先に足さないサーバ)。 */
  readonly catalog?: 'functional' | 'system' | 'volume' | 'measure' | 'none';
  /** 自己署名の証明書の https で立てる。 */
  readonly tls?: boolean;
  /** カタログの後ろに足すサイト(総合試験の ST-P5 の大きなノードのサイトなど)。 */
  readonly extraSites?: readonly SiteDef[];
}

interface InstanceState {
  readonly name: InstanceName;
  readonly sites: readonly SiteDef[];
  version: string | null;
  siteList: readonly { readonly id: number; readonly name: string; readonly description?: string }[] | null;
  /** /api/user の利用者の項目の差し替え(詳細設計 §59.6)。null は既定。 */
  user: FakeUser | null;
  accessTtlSec: number | null;
  refreshTtlSec: number;
  rejectAllAccess: boolean;
  readonly access: Map<string, { version: number; revoked: boolean }>;
  readonly refresh: Map<string, { revoked: boolean }>;
  mandateTtlSec: number;
  readonly mandates: Map<string, { exchange: string; authorized: boolean; exchanged: boolean }>;
  validateOverride: Record<string, unknown> | null;
  readonly signed: Map<string, { siteId: number; prefix: string; expiresAt: number; revoked: boolean }>;
  signedTtlMs: number;
  /** データセットのキーごとの署名付き URL の差し替え(キー '*' は全部)。 */
  readonly signedOverride: Map<string, { url?: string; ttlMs?: number; relative?: boolean }>;
  readonly transformOverride: Map<string, unknown>;
  /** 偽なら HEAD と GET の応答に ETag を付けない。 */
  etagEnabled: boolean;
  /** データセットのキーごとの ETag の塩(bumpDataset で進む)。 */
  readonly etagSalt: Map<string, number>;
  /** サイトごとのパノラマ写真(最初の要求の時点で作る)。 */
  images: Map<number, ImageDef[]> | null;
  nextImageId: number;
  /** 真の間、/_cdn/ 以外の要求(API・version.json・認証・アイコン)の接続を切る。 */
  unreachable: boolean;
  /** データセットのキーごとの gridmap_filename の差し替え(null は項目なし)と画像の世代。 */
  readonly gridmapOverride: Map<string, string | null>;
  readonly gridmapGeneration: Map<string, number>;
  readonly siteModelOverride: Map<number, unknown>;
  /** サイトごとの affine_ref_sys の一覧の差し替え(setGeoRef)。 */
  readonly geoRefOverride: Map<number, unknown>;
  readonly poiOverride: Map<number, PoiBodies>;
  /** アイコンのパスごとの世代(replaceIcon で進む)と、消したパス。 */
  readonly iconGeneration: Map<string, number>;
  readonly removedIcons: Set<string>;
}

/** pois・poi_types・poi_type_groups の本文。 */
export interface PoiBodies {
  readonly pois?: unknown;
  readonly poi_types?: unknown;
  readonly poi_type_groups?: unknown;
}

/** 試験の判定用のファイル(2D マップの画像・アイコン)。 */
export interface FileInfo {
  readonly size: number;
  /** 引用符つき。ETag を切っていても値は返す。 */
  readonly etag: string;
  readonly bytes: Buffer;
}

/** パノラマ写真 1 枚(images の行と .nvr の本文)。 */
interface ImageDef {
  readonly id: number;
  readonly datasetKey: string;
  readonly number: number;
  bytes: Buffer;
  /** replaceImage で進む。本文の種。 */
  generation: number;
  /** 画像の一覧の行に足す位置と向き(SiteDef の panoramas のものだけ)。 */
  readonly pose?: PanoPose;
}

/** 試験の判定用のパノラマ写真の情報。 */
export interface ImageInfo {
  readonly id: number;
  readonly siteId: number;
  readonly datasetKey: string;
  readonly datasetId: number;
  /** images の storage_file_path(<siteId>/<storage_prefix>/pano/<n>.nvr)。 */
  readonly storagePath: string;
  /** データセットの prefix の下のファイル(pano/<n>.nvr)。 */
  readonly file: string;
  readonly size: number;
  /** ETag の値(引用符つき)。ETag を切っていても値は返す。 */
  readonly etag: string;
  readonly bytes: Buffer;
}

interface Route {
  dataset?: DatasetDef;
  site?: SiteDef;
  layer?: Layer;
  file?: string;
  node?: string;
  image?: ImageDef;
  /** 2D マップの画像のデータセットの下のファイル(maps/…png)。 */
  gridmap?: string;
  /** 2D マップの置き方のデータセットの下のファイル(maps/…yaml)。 */
  gridmapYaml?: string;
  /** カラーの地図の .nvr(bundle の接頭辞の下)。 */
  tiled?: TiledMapDef;
  /** 署名の要求の bundle の接頭辞(datasets_web/bundle_…)。 */
  bundlePrefix?: string;
}

interface ActiveRule {
  readonly rule: InjectRule;
  remaining: number;
  readonly held: { record: RequestRecord; resume: () => void }[];
  readonly waiters: (() => void)[];
  removed: boolean;
}

const INSTANCE_NAMES: readonly InstanceName[] = ['iv', 'other', 'empty'];
const CHUNK_BYTES = 64 * 1024;
const HOUR_SEC = 3600;
const DAY_SEC = 86400;

const base64url = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 127.0.0.1 の自己署名の証明書を作る(FT-72・ST-S8)。 */
function selfSignedCertificate(): { key: Buffer; cert: Buffer } {
  const dir = mkdtempSync(join(tmpdir(), 'sv-fake-tls-'));
  try {
    const key = join(dir, 'key.pem');
    const cert = join(dir, 'cert.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'], { stdio: 'ignore' });
    return { key: readFileSync(key), cert: readFileSync(cert) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export class FakeIvion {
  /** 全要求の記録(到着順)。 */
  readonly records: RequestRecord[] = [];
  /** POIツールの書き込みの要求(POST・PUT の pois、DELETE の pois/{id}。詳細設計 §26.9)。本文は受けたまま。 */
  readonly poiWrites: { readonly method: string; readonly siteId: number; readonly poiId: number | null; readonly body: unknown }[] = [];
  #nextPoiId = 900_000;
  /** 目印(機能試験は SVSECRET、総合試験は STSECRET<乱数>)。 */
  readonly marker: string;
  readonly #catalogKind: 'functional' | 'system' | 'volume' | 'measure' | 'none';
  readonly #server: Server;
  readonly #scheme: string;
  readonly #states = new Map<InstanceName, InstanceState>();
  readonly #rules: ActiveRule[] = [];
  /** 真の間、全インスタンスの /_cdn/ の要求の接続を切る。 */
  #cdnUnreachable = false;
  /** 接続ごとの要求の本数。 */
  readonly #socketRequests = new WeakMap<object, number>();
  /** 発行した秘密の全部(判定 X の照合に使う)。 */
  readonly #secrets = new Set<string>();
  #seq = 0;
  #tokenVersion = 0;
  #port = 0;

  private constructor(options: FakeIvionOptions) {
    this.#catalogKind = options.catalog ?? 'functional';
    this.marker = this.#catalogKind === 'system' ? `STSECRET${randomBytes(8).toString('hex')}` : 'SVSECRET';
    const catalog: Catalog = [...(this.#catalogKind === 'functional' ? functionalCatalog() : this.#catalogKind === 'system' ? systemCatalog() : this.#catalogKind === 'volume' ? volumeCatalog() : this.#catalogKind === 'measure' ? measureCatalog() : []), ...(options.extraSites ?? [])];
    for (const name of INSTANCE_NAMES) {
      this.#states.set(name, {
        name,
        sites: name === 'empty' ? [] : catalog,
        version: '11.9.5',
        siteList: null,
        accessTtlSec: HOUR_SEC,
        refreshTtlSec: 30 * DAY_SEC,
        rejectAllAccess: false,
        access: new Map(),
        refresh: new Map(),
        mandateTtlSec: 600,
        mandates: new Map(),
        validateOverride: null,
        signed: new Map(),
        signedTtlMs: 60 * 60 * 1000,
        signedOverride: new Map(),
        transformOverride: new Map(),
        etagEnabled: true,
        etagSalt: new Map(),
        images: null,
        nextImageId: 1,
        unreachable: false,
        gridmapOverride: new Map(),
        gridmapGeneration: new Map(),
        siteModelOverride: new Map(),
        geoRefOverride: new Map(),
        poiOverride: new Map(),
        iconGeneration: new Map(),
        removedIcons: new Set(),
        user: null,
      });
    }
    const handler = (req: IncomingMessage, res: ServerResponse): void => {
      void this.#handle(req, res).catch(() => {
        res.destroy();
      });
    };
    this.#scheme = options.tls === true ? 'https' : 'http';
    this.#server = options.tls === true ? createTlsServer(selfSignedCertificate(), handler) : createServer(handler);
  }

  static async start(options: FakeIvionOptions = {}): Promise<FakeIvion> {
    const fake = new FakeIvion(options);
    await new Promise<void>((resolve, reject) => {
      fake.#server.once('error', reject);
      fake.#server.listen(0, '127.0.0.1', resolve);
    });
    fake.#port = (fake.#server.address() as AddressInfo).port;
    return fake;
  }

  async stop(): Promise<void> {
    for (const rule of this.#rules) this.#releaseHeld(rule);
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
      this.#server.closeAllConnections();
    });
  }

  get port(): number {
    return this.#port;
  }
  get origin(): string {
    return `${this.#scheme}://127.0.0.1:${this.#port}`;
  }
  url(instance: InstanceName): string {
    return `${this.origin}/${instance}`;
  }
  get F1(): string {
    return this.url('iv');
  }
  get F2(): string {
    return this.url('other');
  }
  get FE(): string {
    return this.url('empty');
  }

  /** 発行した全部の秘密の文字列と目印(判定 X の照合に使う。試験の外へ出さない)。 */
  secrets(): string[] {
    return [this.marker, ...this.#secrets];
  }

  #state(name: InstanceName = 'iv'): InstanceState {
    return this.#states.get(name)!;
  }

  // --- 制御の口 ---------------------------------------------------------------

  /** 承認を立てる。openedUrl は takeOpenedUrls の URL か authorization_token。未知なら投げる。 */
  authorize(openedUrl: string, instance?: InstanceName): void {
    const mandate = openedUrl.includes('?') ? new URL(openedUrl).searchParams.get('mandate') : openedUrl;
    const names = instance === undefined ? INSTANCE_NAMES : [instance];
    for (const name of names) {
      const entry = this.#state(name).mandates.get(mandate ?? '');
      if (entry !== undefined) {
        entry.authorized = true;
        return;
      }
    }
    throw new Error('FakeIvion.authorize: unknown mandate');
  }

  /** validate の応答へ重ねる値(expired: true、exchanged: true、拒否を表す値など)。null で既定へ戻す。 */
  setValidateResponse(instance: InstanceName, override: Record<string, unknown> | null): void {
    this.#state(instance).validateOverride = override;
  }

  setMandateTtl(instance: InstanceName, seconds: number): void {
    this.#state(instance).mandateTtlSec = seconds;
  }

  /** 手順 T に渡すトークンを発行する。 */
  issueTokens(instance: InstanceName = 'iv', options: IssueOptions = {}): { accessToken: string; refreshToken: string } {
    const state = this.#state(instance);
    return { accessToken: this.#issueAccess(state, options.accessTtlSec === undefined ? state.accessTtlSec : options.accessTtlSec), refreshToken: this.#issueRefresh(state, options.refreshTtlSec ?? state.refreshTtlSec, options.refreshIatAgoSec ?? 0) };
  }

  /** 以後の exchange・更新で発行する期限。 */
  setTokenPolicy(instance: InstanceName, policy: { accessTtlSec?: number | null; refreshTtlSec?: number }): void {
    const state = this.#state(instance);
    if (policy.accessTtlSec !== undefined) state.accessTtlSec = policy.accessTtlSec;
    if (policy.refreshTtlSec !== undefined) state.refreshTtlSec = policy.refreshTtlSec;
  }

  /** 今までに発行したアクセストークンを失効にする(次の要求から 401)。 */
  revokeAccessTokens(instance: InstanceName = 'iv'): void {
    for (const entry of this.#state(instance).access.values()) entry.revoked = true;
  }

  /** 真の間、どのアクセストークンにも 401 を返す。 */
  setRejectAllAccess(instance: InstanceName, reject: boolean): void {
    this.#state(instance).rejectAllAccess = reject;
  }

  revokeRefreshTokens(instance: InstanceName = 'iv'): void {
    for (const entry of this.#state(instance).refresh.values()) entry.revoked = true;
  }

  /** 今の署名付き URL を失効にする(以後 403)。 */
  revokeSignedUrls(instance: InstanceName = 'iv'): void {
    for (const entry of this.#state(instance).signed.values()) entry.revoked = true;
  }

  /** 以後に発行する署名付き URL の期限。 */
  setSignedUrlTtl(instance: InstanceName, ttlMs: number): void {
    this.#state(instance).signedTtlMs = ttlMs;
  }

  /** データセットの署名付き URL の応答を差し替える(url は固定の値、relative は相対の URL で返す)。dataset 省略は全部。null で外す。 */
  setSignedUrlResponse(instance: InstanceName, dataset: string | null, override: { url?: string; ttlMs?: number; relative?: boolean } | null): void {
    const map = this.#state(instance).signedOverride;
    if (override === null) map.delete(dataset ?? '*');
    else map.set(dataset ?? '*', override);
  }

  /** version.json の版。null で 404。 */
  setVersion(instance: InstanceName, version: string | null): void {
    this.#state(instance).version = version;
  }

  /** サイトの一覧の応答を置き換える(ST-20 の名前の指定や 0 件)。null で表へ戻す。 */
  setSiteList(instance: InstanceName, sites: readonly { id: number; name: string; description?: string }[] | null): void {
    this.#state(instance).siteList = sites;
  }

  /** /api/user の利用者の項目を差し替える(詳細設計 §59.6)。null で既定(username: user01、他は null)へ戻す。 */
  setUser(instance: InstanceName, user: FakeUser | null): void {
    this.#state(instance).user = user;
  }

  /** affine_ref_sys の応答(site_transform の中身)を差し替える。 */
  setTransformResponse(instance: InstanceName, dataset: string, body: unknown): void {
    this.#state(instance).transformOverride.set(dataset, body);
  }

  /** 偽にすると HEAD と GET の応答から ETag を外す(大きさだけで比べる経路)。 */
  setEtagEnabled(instance: InstanceName, enabled: boolean): void {
    this.#state(instance).etagEnabled = enabled;
  }

  /** データセットのファイル(metadata・hierarchy.bin・octree.bin・.nvr)の ETag を変える(版が変わる。中身は同じ)。 */
  bumpDataset(key: string, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    this.dataset(key, instance);
    state.etagSalt.set(key, (state.etagSalt.get(key) ?? 0) + 1);
  }

  /** 真の間、そのインスタンスの /_cdn/ 以外(API・version.json・認証・アイコン)の要求の接続を応答なしで切る(届かないの再現)。記録は残る(dropped)。 */
  setUnreachable(instance: InstanceName, unreachable: boolean): void {
    this.#state(instance).unreachable = unreachable;
  }

  /** 真の間、全インスタンスの /_cdn/(署名付き URL の先)の要求の接続を切る。 */
  setCdnUnreachable(unreachable: boolean): void {
    this.#cdnUnreachable = unreachable;
  }

  /** データセットの行の gridmap_filename(既定は <siteId>/datasets_web/<name>/maps/map.2cm.png。D2・D9 は項目なし)。文字列で置き換え、null で項目を外し、undefined で既定へ戻す。 */
  setGridmapFilename(key: string, value: string | null | undefined, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    this.dataset(key, instance);
    if (value === undefined) state.gridmapOverride.delete(key);
    else state.gridmapOverride.set(key, value);
  }

  /** 2D マップの画像を作り直す(大きさと ETag が変わる)。 */
  replaceGridmap(key: string, instance: InstanceName = 'iv'): FileInfo {
    const state = this.#state(instance);
    this.dataset(key, instance);
    state.gridmapGeneration.set(key, (state.gridmapGeneration.get(key) ?? 0) + 1);
    return this.gridmap(key, instance)!;
  }

  /** 2D マップの画像。項目が無ければ null。 */
  gridmap(key: string, instance: InstanceName = 'iv'): (FileInfo & { readonly filename: string; readonly file: string }) | null {
    const state = this.#state(instance);
    const dataset = this.dataset(key, instance);
    const site = state.sites.find((s) => s.datasets.includes(dataset))!;
    const filename = this.#gridmapFilename(state, site, dataset);
    if (filename === null) return null;
    const file = this.#gridmapFile(site, dataset, filename);
    const generation = state.gridmapGeneration.get(key) ?? 0;
    const bytes = dataset.gridmapImage?.png ?? pngBytes(`gridmap:${key}:${generation}`);
    return { filename, file, size: bytes.byteLength, etag: this.#etag(state, key, file, bytes.byteLength, generation), bytes };
  }

  /** affine_ref_sys の一覧の本文を置き換える(地理基準を持たないサイトの再現など)。null でカタログの値へ戻す。 */
  setGeoRef(siteId: number, rows: unknown, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    if (rows === null) state.geoRefOverride.delete(siteId);
    else state.geoRefOverride.set(siteId, rows);
  }

  /** site_model の本文を置き換える。null で既定へ戻す。 */
  setSiteModel(siteId: number, body: unknown, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    if (body === null) state.siteModelOverride.delete(siteId);
    else state.siteModelOverride.set(siteId, body);
  }

  /** site_model の今の本文。 */
  siteModel(siteId: number, instance: InstanceName = 'iv'): unknown {
    const state = this.#state(instance);
    return state.siteModelOverride.has(siteId) ? state.siteModelOverride.get(siteId) : defaultSiteModel(siteId);
  }

  /** pois・poi_types・poi_type_groups の本文を置き換える(渡した項目だけ)。null で既定へ戻す。 */
  setPois(siteId: number, bodies: PoiBodies | null, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    if (bodies === null) state.poiOverride.delete(siteId);
    else state.poiOverride.set(siteId, { ...state.poiOverride.get(siteId), ...bodies });
  }

  /**
   * 種類のアイコンの参照の並びから、種類のグループ 1 つと種類(ID は firstTypeId から 1 ずつ。icon に参照をそのまま入れる)を作って poi_types・poi_type_groups を置き換える。
   * POI は置き換えない(種類のアイコンは POI が無くてもダウンロードの対象。詳細設計 §49.9 の飛ばす理由の再現に使う)。
   */
  setPoiIconRefs(siteId: number, refs: readonly (string | null)[], firstTypeId = 901, instance: InstanceName = 'iv'): void {
    const groupId = firstTypeId * 10;
    this.setPois(siteId, { poi_type_groups: [{ id: groupId, name: { en: 'Icon refs' } }], poi_types: refs.map((icon, i) => ({ id: firstTypeId + i, poi_type_group_id: groupId, name: { en: `Ref ${i + 1}` }, icon })) }, instance);
  }

  /** pois・poi_types・poi_type_groups の今の本文。 */
  poiBodies(siteId: number, instance: InstanceName = 'iv'): Required<PoiBodies> {
    const state = this.#state(instance);
    // POI の表示の見本のサイトはその本文(icon の目印を偽 IVION の目印へ替えたもの)が既定で、置き換えは渡した項目だけに効く。
    const catalog = state.sites.find((s) => s.id === siteId)?.pois;
    const base: Required<PoiBodies> =
      catalog === undefined
        ? defaultPoiBodies(siteId)
        : (JSON.parse(JSON.stringify({ pois: catalog.pois, poi_types: catalog.types, poi_type_groups: catalog.groups }).replaceAll(POI_MARK_PLACEHOLDER, this.marker)) as Required<PoiBodies>);
    return { ...base, ...state.poiOverride.get(siteId) } as Required<PoiBodies>;
  }

  /** アイコン(インスタンスの下の img/…)。path は 'img/poi_navvis/access_steps.png' の形。消したものは null。 */
  icon(path: string, instance: InstanceName = 'iv'): FileInfo | null {
    const state = this.#state(instance);
    if (state.removedIcons.has(path)) return null;
    const generation = state.iconGeneration.get(path) ?? 0;
    // POI の表示の見本のアイコンは単色の PNG(作り直す前だけ)。
    const solid = POI_ICONS[`/${path}`];
    const bytes = generation === 0 && solid !== undefined ? solidPng(solid) : pngBytes(`icon:${path}:${generation}`);
    return { size: bytes.byteLength, etag: this.#etag(state, 'icon', path, bytes.byteLength, generation), bytes };
  }

  /** アイコンを作り直す(大きさと ETag が変わる)。消したものも戻る。 */
  replaceIcon(path: string, instance: InstanceName = 'iv'): FileInfo {
    const state = this.#state(instance);
    state.removedIcons.delete(path);
    state.iconGeneration.set(path, (state.iconGeneration.get(path) ?? 0) + 1);
    return this.icon(path, instance)!;
  }

  /** アイコンを 404 にする。 */
  removeIcon(path: string, instance: InstanceName = 'iv'): void {
    this.#state(instance).removedIcons.add(path);
  }

  #gridmapFilename(state: InstanceState, site: SiteDef, dataset: DatasetDef): string | null {
    if (state.gridmapOverride.has(dataset.key)) return state.gridmapOverride.get(dataset.key)!;
    return NO_GRIDMAP.has(dataset.key) ? null : `${site.id}/${prefixOf(dataset)}/maps/map.2cm.png`;
  }

  /** gridmap_filename からデータセットの prefix の下のファイルを求める(<siteId>/<prefix>/ で始まればそれを外す)。 */
  #gridmapFile(site: SiteDef, dataset: DatasetDef, filename: string): string {
    const head = `${site.id}/${prefixOf(dataset)}/`;
    return filename.startsWith(head) ? filename.slice(head.length) : filename;
  }

  /** サイトのパノラマ写真(images の順)。 */
  images(siteId: number, instance: InstanceName = 'iv'): ImageInfo[] {
    const state = this.#state(instance);
    const site = state.sites.find((s) => s.id === siteId);
    if (site === undefined) throw new Error(`FakeIvion: unknown site ${siteId}`);
    return (this.#imagesOf(state).get(siteId) ?? []).map((image) => this.#imageInfo(state, site, image));
  }

  /** 1 枚の本文を作り直す(大きさと ETag が変わる)。 */
  replaceImage(siteId: number, imageId: number, instance: InstanceName = 'iv'): ImageInfo {
    const state = this.#state(instance);
    const image = this.#findImage(state, siteId, imageId);
    image.generation++;
    image.bytes = imageBytes(`${image.datasetKey}:${image.number}:${image.generation}`);
    return this.images(siteId, instance).find((i) => i.id === imageId)!;
  }

  /** データセットに 1 枚足す。 */
  addImage(siteId: number, datasetKey: string, instance: InstanceName = 'iv'): ImageInfo {
    const state = this.#state(instance);
    const list = this.#imagesOf(state).get(siteId);
    if (list === undefined) throw new Error(`FakeIvion: unknown site ${siteId}`);
    const site = state.sites.find((s) => s.id === siteId)!;
    if (!site.datasets.some((d) => d.key === datasetKey)) throw new Error(`FakeIvion: dataset ${datasetKey} is not in site ${siteId}`);
    const number = Math.max(0, ...list.filter((i) => i.datasetKey === datasetKey).map((i) => i.number)) + 1;
    const image: ImageDef = { id: state.nextImageId++, datasetKey, number, bytes: imageBytes(`${datasetKey}:${number}:0`), generation: 0 };
    list.push(image);
    return this.#imageInfo(state, site, image);
  }

  removeImage(siteId: number, imageId: number, instance: InstanceName = 'iv'): void {
    const state = this.#state(instance);
    const list = this.#imagesOf(state).get(siteId) ?? [];
    this.#findImage(state, siteId, imageId);
    list.splice(list.findIndex((i) => i.id === imageId), 1);
  }

  #findImage(state: InstanceState, siteId: number, imageId: number): ImageDef {
    const image = this.#imagesOf(state).get(siteId)?.find((i) => i.id === imageId);
    if (image === undefined) throw new Error(`FakeIvion: unknown image ${siteId}/${imageId}`);
    return image;
  }

  /** 表示できるデータセットごとに 2 枚(20〜60 KB の決まった本文)。SiteDef の panoramas があるサイトはその写真だけ。 */
  #imagesOf(state: InstanceState): Map<number, ImageDef[]> {
    if (state.images === null) {
      state.images = new Map();
      for (const site of state.sites) {
        const list: ImageDef[] = [];
        for (const p of site.panoramas ?? []) list.push({ id: state.nextImageId++, datasetKey: p.datasetKey, number: p.number, bytes: p.bytes, generation: 0, pose: p.pose });
        if (site.panoramas === undefined) for (const d of site.datasets) {
          for (const number of [1, 2]) list.push({ id: state.nextImageId++, datasetKey: d.key, number, bytes: imageBytes(`${d.key}:${number}:0`), generation: 0 });
        }
        state.images.set(site.id, list);
      }
    }
    return state.images;
  }

  #imageInfo(state: InstanceState, site: SiteDef, image: ImageDef): ImageInfo {
    const dataset = site.datasets.find((d) => d.key === image.datasetKey)!;
    const file = `pano/${image.number}.nvr`;
    return { id: image.id, siteId: site.id, datasetKey: dataset.key, datasetId: dataset.id, storagePath: `${site.id}/${prefixOf(dataset)}/${file}`, file, size: image.bytes.byteLength, etag: this.#etag(state, dataset.key, file, image.bytes.byteLength, image.generation), bytes: image.bytes };
  }

  /** 中身から決まる ETag(大きなデータセットは本文を読まずに、キー・ファイル・大きさ・塩から作る)。 */
  #etag(state: InstanceState, datasetKey: string, file: string, size: number, generation = 0): string {
    const salt = state.etagSalt.get(datasetKey) ?? 0;
    return `"${createHash('sha1').update(`${datasetKey}|${file}|${size}|${generation}|${salt}`).digest('hex')}"`;
  }

  /** 手順 S。 */
  inject(rule: InjectRule): InjectHandle {
    const active: ActiveRule = { rule, remaining: rule.count ?? Number.POSITIVE_INFINITY, held: [], waiters: [], removed: false };
    this.#rules.push(active);
    // drop の前に、使い回されうる空きの接続を閉じる(#handle の Connection: close と合わせて、drop が新しい接続にだけ当たるようにする)。
    if (rule.action.type === 'drop') this.#server.closeIdleConnections();
    const remove = (): void => {
      active.removed = true;
      const i = this.#rules.indexOf(active);
      if (i >= 0) this.#rules.splice(i, 1);
    };
    return {
      remove,
      release: () => {
        remove();
        this.#releaseHeld(active);
      },
      held: () => active.held.map((h) => h.record),
      waitHeld: async (n = 1, timeoutMs = 120_000) => {
        const deadline = Date.now() + timeoutMs;
        while (active.held.length < n) {
          if (Date.now() > deadline) throw new Error(`FakeIvion: hold did not reach ${n}`);
          await sleep(50);
        }
      },
    };
  }

  clearInjections(): void {
    for (const rule of [...this.#rules]) {
      rule.removed = true;
      this.#releaseHeld(rule);
    }
    this.#rules.length = 0;
  }

  #releaseHeld(rule: ActiveRule): void {
    for (const held of rule.held.splice(0)) held.resume();
  }

  /** 試験の判定用: データセットの定義と、ノードの範囲。 */
  dataset(key: string, instance: InstanceName = 'iv'): DatasetDef {
    const found = this.#state(instance).sites.flatMap((s) => s.datasets).find((d) => d.key === key);
    if (found === undefined) throw new Error(`FakeIvion: unknown dataset ${key}`);
    return found;
  }

  // --- 発行 -------------------------------------------------------------------

  #token(claims: Record<string, unknown>): string {
    const seq = ++this.#seq;
    const body = base64url(JSON.stringify({ ...claims, jti: seq, SVSECRET: `${this.marker}-${seq}` }));
    // 総合試験は目印を平文で含める(§2.3)。機能試験は仕様の形 h.<claims>.s。
    const token = `h.${body}.${this.#catalogKind === 'system' ? this.marker : 's'}`;
    this.#secrets.add(token);
    return token;
  }

  #issueAccess(state: InstanceState, ttlSec: number | null): string {
    const now = Math.floor(Date.now() / 1000);
    const token = this.#token({ iat: now, ...(ttlSec === null ? {} : { exp: now + ttlSec }), typ: 'access' });
    state.access.set(token, { version: ++this.#tokenVersion, revoked: false });
    return token;
  }

  #issueRefresh(state: InstanceState, ttlSec: number, iatAgoSec: number): string {
    const now = Math.floor(Date.now() / 1000);
    const token = this.#token({ iat: now - iatAgoSec, exp: now + ttlSec, typ: 'refresh' });
    state.refresh.set(token, { revoked: false });
    return token;
  }

  #secret(kind: string): string {
    const value = `${this.marker}-${kind}-${++this.#seq}`;
    this.#secrets.add(value);
    return value;
  }

  // --- 要求の処理 -------------------------------------------------------------

  /** drop の差し替えが効いている間か。 */
  #dropActive(): boolean {
    return this.#rules.some((r) => !r.removed && r.rule.action.type === 'drop');
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // drop が効いている間は接続を使い回させない。使い回した接続を応答の前に切ると、Chromium のネットワーク層が同じ要求を新しい接続で黙って
    // 送り直し、アプリの再試行でない要求が 1 本増えて数えられるため(socketRequestIndex で確かめた。2026-11-03 FT-71・FT-75)。
    if (this.#dropActive()) res.setHeader('Connection', 'close');
    const parsed = new URL(req.url ?? '/', 'http://x');
    const segments = parsed.pathname.split('/');
    const first = segments[1] ?? '';
    const instance = (INSTANCE_NAMES as readonly string[]).includes(first) ? (first as InstanceName) : null;
    const subPath = instance === null ? parsed.pathname : parsed.pathname.slice(first.length + 1);
    const headerAuth = req.headers['x-authorization'];
    const socketRequestIndex = this.#socketRequests.get(req.socket) ?? 0;
    this.#socketRequests.set(req.socket, socketRequestIndex + 1);
    const record: RequestRecord = {
      time: Date.now(),
      method: req.method ?? '',
      url: req.url ?? '',
      path: parsed.pathname,
      instance,
      subPath,
      hasAuthorization: headerAuth !== undefined,
      tokenVersion: null,
      range: req.headers.range ?? null,
      dataset: null,
      layer: null,
      file: null,
      node: null,
      status: null,
      bytesSent: 0,
      aborted: false,
      finished: false,
      dropped: false,
      holding: false,
      socketRequestIndex,
    };
    this.records.push(record);
    res.once('finish', () => {
      record.finished = true;
    });
    res.once('close', () => {
      if (!res.writableFinished) record.aborted = true;
    });
    const cdn = subPath.startsWith('/_cdn/');
    if (instance !== null && (cdn ? this.#cdnUnreachable : this.#state(instance).unreachable)) {
      record.dropped = true;
      req.socket.destroy();
      return;
    }
    const body = await this.#readBody(req);
    if (instance === null) {
      this.#send(res, record, 404, 'text/plain', 'not found');
      return;
    }
    const state = this.#state(instance);
    const route = this.#resolveRoute(state, subPath, body);
    record.dataset = route.dataset?.key ?? null;
    record.layer = route.layer ?? null;
    record.file = route.file ?? null;
    const start = /^bytes=(\d+)-/.exec(record.range ?? '');
    if (route.dataset !== undefined && route.layer !== undefined && route.file === 'octree.bin' && start !== null) {
      record.node = this.#nodeAt(route.dataset, route.layer, Number(start[1]));
    }
    const authRecord = headerAuth === undefined ? undefined : state.access.get(String(headerAuth).replace(/^Bearer /, ''));
    record.tokenVersion = authRecord?.version ?? null;

    const active = this.#matchRule(state.name, subPath, route, record);
    let action: InjectAction = { type: 'pass' };
    if (active !== null) {
      if (active.remaining !== Number.POSITIVE_INFINITY) active.remaining--;
      if (active.remaining <= 0) {
        const i = this.#rules.indexOf(active);
        if (i >= 0) this.#rules.splice(i, 1);
      }
      if (active.rule.delayMs !== undefined) await sleep(active.rule.delayMs);
      action = active.rule.action;
      if (action.type === 'hold') {
        record.holding = true;
        await new Promise<void>((resolve) => {
          const entry = { record, resume: resolve };
          active.held.push(entry);
          // 切られた接続も待ちから外す(hold 中の接続の状態は record.aborted で読む)。
          res.once('close', () => {
            const i = active.held.indexOf(entry);
            if (i >= 0) active.held.splice(i, 1);
            resolve();
          });
        });
        record.holding = false;
        if (res.destroyed) return;
        action = { type: 'pass' };
      }
    }
    switch (action.type) {
      case 'status':
        this.#send(res, record, action.status, 'text/plain', action.body ?? `injected ${action.status}`);
        return;
      case 'json':
        this.#send(res, record, action.status ?? 200, 'application/json', JSON.stringify(action.body));
        return;
      case 'redirect':
        res.setHeader('Location', action.location);
        this.#send(res, record, action.status ?? 302, 'text/plain', '');
        return;
      case 'drop':
        record.dropped = true;
        req.socket.destroy();
        return;
      default:
    }
    this.#dispatch(state, req, res, record, subPath, parsed, body, route, action);
  }

  #readBody(req: IncomingMessage): Promise<string> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', () => resolve(''));
    });
  }

  #matchRule(instance: InstanceName, subPath: string, route: Route, record: RequestRecord): ActiveRule | null {
    for (const active of this.#rules) {
      const { rule } = active;
      if (active.removed || active.remaining <= 0) continue;
      if (rule.instance !== undefined && rule.instance !== instance) continue;
      if (rule.method !== undefined && rule.method.toUpperCase() !== record.method.toUpperCase()) continue;
      if (rule.path !== undefined && !subPath.startsWith(rule.path)) continue;
      if (rule.dataset !== undefined && route.dataset?.key !== rule.dataset) continue;
      if (rule.layer !== undefined && route.layer !== rule.layer) continue;
      if (rule.file !== undefined && route.file !== rule.file) continue;
      if (rule.node !== undefined && record.node !== rule.node) continue;
      return active;
    }
    return null;
  }

  #nodeAt(dataset: DatasetDef, layer: Layer, offset: number): string | null {
    const cloud = dataset.cloud();
    // 木を辿らず、記録に使う名前を浅い順に探す(深いノードは必要な試験だけが指定する)。
    const queue = ['r'];
    for (let i = 0; i < queue.length && i < 6000; i++) {
      const name = queue[i]!;
      if (cloud.nodeRange(layer, name)?.offset === offset) return name;
      for (let c = 0; c < 8; c++) queue.push(`${name}${c}`);
    }
    return null;
  }

  #resolveRoute(state: InstanceState, subPath: string, body: string): Route {
    const tiled = /^\/_cdn\/(\d+)\/datasets_web\/(bundle_[A-Za-z0-9-]+)\/(maps\/[A-Za-z0-9._/-]+\.nvr)$/.exec(subPath);
    if (tiled !== null) {
      const site = state.sites.find((s) => s.id === Number(tiled[1]));
      const def = site?.tiledMaps?.find((t) => t.bundle === tiled[2] && t.file === tiled[3]);
      return { ...(site === undefined ? {} : { site }), file: `datasets_web/${tiled[2]}/${tiled[3]}`, bundlePrefix: `datasets_web/${tiled[2]}`, ...(def === undefined ? {} : { tiled: def }) };
    }
    const pano = /^\/_cdn\/(\d+)\/(.+)\/(pano\/(\d+)\.nvr)$/.exec(subPath);
    if (pano !== null) {
      const site = state.sites.find((s) => s.id === Number(pano[1]));
      const dataset = site?.datasets.find((d) => prefixOf(d) === pano[2]);
      const image = site === undefined || dataset === undefined ? undefined : this.#imagesOf(state).get(site.id)?.find((i) => i.datasetKey === dataset.key && i.number === Number(pano[4]));
      return { ...(site === undefined ? {} : { site }), ...(dataset === undefined ? {} : { dataset }), file: pano[3]!, ...(image === undefined ? {} : { image }) };
    }
    const map = /^\/_cdn\/(\d+)\/(.+?)\/(maps\/[A-Za-z0-9._-]+\.png)$/.exec(subPath);
    if (map !== null) {
      const site = state.sites.find((s) => s.id === Number(map[1]));
      const dataset = site?.datasets.find((d) => prefixOf(d) === map[2]);
      return { ...(site === undefined ? {} : { site }), ...(dataset === undefined ? {} : { dataset }), file: map[3]!, gridmap: map[3]! };
    }
    const yaml = /^\/_cdn\/(\d+)\/(.+?)\/(maps\/[A-Za-z0-9._-]+\.yaml)$/.exec(subPath);
    if (yaml !== null) {
      const site = state.sites.find((s) => s.id === Number(yaml[1]));
      const dataset = site?.datasets.find((d) => prefixOf(d) === yaml[2]);
      return { ...(site === undefined ? {} : { site }), ...(dataset === undefined ? {} : { dataset }), file: yaml[3]!, gridmapYaml: yaml[3]! };
    }
    const data = /^\/_cdn\/(\d+)\/(.+)\/(cloud|cloud_attributes\/visibility)\/(metadata\.json|hierarchy\.bin|octree\.bin)$/.exec(subPath);
    if (data !== null) {
      const site = state.sites.find((s) => s.id === Number(data[1]));
      const dataset = site?.datasets.find((d) => prefixOf(d) === data[2]);
      return { ...(site === undefined ? {} : { site }), ...(dataset === undefined ? {} : { dataset }), layer: data[3] === 'cloud' ? 'cloud' : 'visibility', file: data[4]! };
    }
    const api = /^\/api\/site\/(\d+)\/(datasets|images|tiled_maps|site_model|pois|poi_types|poi_type_groups|storage\/download\/prefix\/signed\/url|affine_ref_sys(?:\/(.+))?)$/.exec(subPath);
    if (api === null) return {};
    const site = state.sites.find((s) => s.id === Number(api[1]));
    if (site === undefined) return {};
    if (api[3] !== undefined) {
      const dataset = site.datasets.find((d) => String(referenceOf(d)) === decodeURIComponent(api[3]!));
      return { site, ...(dataset === undefined ? {} : { dataset }) };
    }
    if (api[2] !== undefined && api[2] !== 'storage/download/prefix/signed/url' && api[3] === undefined) return { site };
    let prefix: unknown;
    try {
      prefix = (JSON.parse(body) as { prefix_in_site?: unknown }).prefix_in_site;
    } catch {
      prefix = undefined;
    }
    const dataset = site.datasets.find((d) => prefixOf(d) === prefix);
    const bundle = typeof prefix === 'string' && site.tiledMaps?.some((t) => `datasets_web/${t.bundle}` === prefix) === true ? prefix : undefined;
    return { site, ...(dataset === undefined ? {} : { dataset }), ...(bundle === undefined ? {} : { bundlePrefix: bundle }) };
  }

  #send(res: ServerResponse, record: RequestRecord, status: number, type: string, body: string | Buffer): void {
    const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    record.status = status;
    record.bytesSent += bytes.byteLength;
    res.writeHead(status, { 'Content-Type': type, 'Content-Length': String(bytes.byteLength) });
    res.end(bytes);
  }

  #json(res: ServerResponse, record: RequestRecord, status: number, value: unknown, action: InjectAction): void {
    const text = JSON.stringify(value);
    this.#send(res, record, status, 'application/json', action.type === 'corruptJson' ? text.slice(0, Math.floor(text.length / 2)) : text);
  }

  #dispatch(state: InstanceState, req: IncomingMessage, res: ServerResponse, record: RequestRecord, subPath: string, parsed: URL, body: string, route: Route, action: InjectAction): void {
    const method = req.method ?? 'GET';
    if (subPath === '' || subPath === '/') {
      // 承認画面の代わり(開かれても何もしない。承認は authorize で立てる)。
      this.#send(res, record, 200, 'text/html', '<!doctype html><title>fake ivion</title>');
      return;
    }
    if (subPath === '/version.json' && method === 'GET') {
      if (state.version === null) this.#send(res, record, 404, 'text/plain', 'not found');
      else this.#json(res, record, 200, { version: state.version }, action);
      return;
    }
    if (subPath.startsWith('/api/auth/')) {
      this.#auth(state, res, record, subPath, parsed, body, action);
      return;
    }
    if (subPath.startsWith('/img/') && (method === 'GET' || method === 'HEAD')) {
      // POI の表示の見本のアイコンは認証を要る(インスタンスの下の相対パス)。中身は icon() が HEAD と GET で同じものを返す。
      if (POI_ICONS[subPath] !== undefined && !this.#authorized(state, req)) {
        this.#send(res, record, 401, 'application/json', '{"error":"unauthorized"}');
        return;
      }
      const path = subPath.slice(1);
      const info = /^img\/[A-Za-z0-9._\/-]+\.png$/.test(path) && !path.includes('..') ? this.icon(path, state.name) : null;
      record.file = path;
      if (info === null) {
        this.#send(res, record, 404, 'text/plain', 'not found');
        return;
      }
      void this.#serveSource(req, res, record, bufferSource(info.bytes), state.etagEnabled ? info.etag : null, action).catch(() => res.destroy());
      return;
    }
    if (subPath.startsWith('/_cdn/')) {
      void this.#data(state, req, res, record, parsed, route, action).catch(() => res.destroy());
      return;
    }
    if (subPath.startsWith('/api/')) {
      if (!this.#authorized(state, req)) {
        this.#send(res, record, 401, 'application/json', '{"error":"unauthorized"}');
        return;
      }
      if (this.#poiApi(state, method, res, record, subPath, body, action)) return;
      this.#api(state, res, record, subPath, route, action);
      return;
    }
    this.#send(res, record, 404, 'text/plain', 'not found');
  }

  /** POIツールの口(詳細設計 §26.3): POI の作成・更新・削除、サイトの利用者グループ、利用者。扱ったら真。 */
  #poiApi(state: InstanceState, method: string, res: ServerResponse, record: RequestRecord, subPath: string, body: string, action: InjectAction): boolean {
    if (subPath === '/api/user' && method === 'GET') {
      // 項目は本物の IVION 12.1.6 の形(2026-11-06 に kke で確認)。
      const u = { username: 'user01', first_name: null, last_name: null, email: null, ...state.user };
      this.#json(res, record, 200, { id: 7, username: u.username, password_expired: false, locked: false, provider: 'local', first_name: u.first_name, last_name: u.last_name, email: u.email, last_active: null, oid: null, groups: [0, 900, 901], primary_groups: [0], site_default_group_read: null, site_default_group_write: null, site_permissions: Object.fromEntries(state.sites.map((s) => [String(s.id), ['CAN_CREATE_POIS', 'CAN_MAKE_PUBLIC']])) }, action);
      return true;
    }
    const m = /^\/api\/site\/(\d+)\/(pois|groups)(?:\/(\d+))?$/.exec(subPath);
    if (m === null) return false;
    const siteId = Number(m[1]);
    if (!state.sites.some((s) => s.id === siteId)) return false;
    if (m[2] === 'groups') {
      if (method !== 'GET' || m[3] !== undefined) return false;
      const g = (id: number, name: string, children: unknown[]): unknown => ({ security: { group_read: 1, group_write: 1, can_write: false }, id, name, site_id: siteId, sso_group_names: [], sso_mapping_active: false, attributes: [], child_groups: children });
      this.#json(res, record, 200, [g(900, 'Admin', [g(901, 'Editor', [g(902, 'Viewer', [])])]), { id: 950, name: 'Other', site_id: siteId + 1, child_groups: [] }], action);
      return true;
    }
    const pois = (this.poiBodies(siteId, state.name).pois as Record<string, unknown>[]).map((p) => ({ ...p }));
    let parsed: unknown;
    if (method === 'POST' || method === 'PUT') {
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = null;
      }
      if (!Array.isArray(parsed) || m[3] !== undefined) {
        this.#send(res, record, 400, 'application/json', '{"error":"bad body"}');
        return true;
      }
    }
    if (method === 'POST' && m[3] === undefined) {
      this.poiWrites.push({ method, siteId, poiId: null, body: parsed });
      const created = (parsed as Record<string, unknown>[]).map((p) => ({ ...p, id: this.#nextPoiId++, updated_date: Date.now(), security: { group_read: 0, group_write: 900, can_write: true } }));
      this.setPois(siteId, { pois: [...pois, ...created] }, state.name);
      this.#json(res, record, 200, created, action);
      return true;
    }
    if (method === 'PUT' && m[3] === undefined) {
      this.poiWrites.push({ method, siteId, poiId: null, body: parsed });
      const byId = new Map((parsed as Record<string, unknown>[]).map((p) => [p['id'], p]));
      const saved: unknown[] = [];
      const next = pois.map((p) => {
        const u = byId.get(p['id']);
        if (u === undefined) return p;
        const row = { ...u, updated_date: Date.now() };
        saved.push(row);
        return row;
      });
      this.setPois(siteId, { pois: next }, state.name);
      this.#json(res, record, 200, saved, action);
      return true;
    }
    if (method === 'DELETE' && m[3] !== undefined) {
      const id = Number(m[3]);
      this.poiWrites.push({ method, siteId, poiId: id, body: null });
      if (!pois.some((p) => p['id'] === id)) {
        this.#send(res, record, 404, 'application/json', '{"error":"not found"}');
        return true;
      }
      this.setPois(siteId, { pois: pois.filter((p) => p['id'] !== id) }, state.name);
      this.#send(res, record, 200, 'application/json', '{}');
      return true;
    }
    return false;
  }

  #authorized(state: InstanceState, req: IncomingMessage): boolean {
    if (state.rejectAllAccess) return false;
    const header = req.headers['x-authorization'];
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    const token = header.slice('Bearer '.length);
    const entry = state.access.get(token);
    if (entry === undefined || entry.revoked) return false;
    const exp = (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: number }).exp;
    return exp === undefined || exp * 1000 > Date.now();
  }

  #auth(state: InstanceState, res: ServerResponse, record: RequestRecord, subPath: string, parsed: URL, body: string, action: InjectAction): void {
    const requestBody = (): Record<string, unknown> => {
      try {
        return JSON.parse(body) as Record<string, unknown>;
      } catch {
        return {};
      }
    };
    const principal = { username: 'user01' };
    switch (subPath) {
      case '/api/auth/mandate/request': {
        const authorization = this.#secret('auth');
        const exchange = this.#secret('exchange');
        state.mandates.set(authorization, { exchange, authorized: false, exchanged: false });
        this.#json(res, record, 200, { authorization_token: authorization, exchange_token: exchange, expiration: Math.floor(Date.now() / 1000) + state.mandateTtlSec }, action);
        return;
      }
      case '/api/auth/mandate/validate': {
        const entry = state.mandates.get(parsed.searchParams.get('authorization_token') ?? '');
        if (entry === undefined) {
          this.#send(res, record, 404, 'application/json', '{"error":"unknown mandate"}');
          return;
        }
        // expired は差し替えのときだけ真にする。期限切れの判定はアプリの時計で行う(ST-12)。
        this.#json(res, record, 200, { authorized: entry.authorized, exchanged: entry.exchanged, expired: false, ...state.validateOverride }, action);
        return;
      }
      case '/api/auth/mandate/exchange': {
        const exchange = requestBody()['exchange_token'];
        const entry = [...state.mandates.values()].find((m) => m.exchange === exchange);
        if (entry === undefined || !entry.authorized || entry.exchanged) {
          this.#send(res, record, 400, 'application/json', '{"error":"invalid exchange"}');
          return;
        }
        entry.exchanged = true;
        this.#json(res, record, 200, { access_token: this.#issueAccess(state, state.accessTtlSec), refresh_token: this.#issueRefresh(state, state.refreshTtlSec, 0), principal }, action);
        return;
      }
      case '/api/auth/refresh_access_token': {
        const entry = state.refresh.get(String(requestBody()['refresh_token']));
        if (entry === undefined || entry.revoked) {
          this.#send(res, record, 401, 'application/json', '{"error":"invalid refresh token"}');
          return;
        }
        this.#json(res, record, 200, { access_token: this.#issueAccess(state, state.accessTtlSec), principal }, action);
        return;
      }
      case '/api/auth/update_refresh_token': {
        const entry = state.refresh.get(String(requestBody()['refresh_token']));
        if (entry === undefined || entry.revoked) {
          this.#send(res, record, 401, 'application/json', '{"error":"invalid refresh token"}');
          return;
        }
        this.#json(res, record, 200, { refresh_token: this.#issueRefresh(state, state.refreshTtlSec, 0) }, action);
        return;
      }
      default:
        this.#send(res, record, 404, 'text/plain', 'not found');
    }
  }

  #api(state: InstanceState, res: ServerResponse, record: RequestRecord, subPath: string, route: Route, action: InjectAction): void {
    if (subPath === '/api/sites') {
      const sites = state.siteList ?? state.sites.map((s) => ({ id: s.id, name: s.name, ...(s.description === undefined ? {} : { description: s.description }) }));
      this.#json(res, record, 200, sites, action);
      return;
    }
    // 根の投影の proj4 の定義(IVION の ReferenceSystemRepository.getProj4Definition の口。応答の形は SDK から読んだもの。詳細設計 §13.22.2)。
    if (subPath === '/api/transform/proj4') {
      const srid = Number(new URL(record.url, 'http://x').searchParams.get('srid'));
      const def = PROJ4_DEFS[srid];
      if (def === undefined) this.#send(res, record, 404, 'application/json', '{"error":"unknown srid"}');
      else this.#json(res, record, 200, { srid, proj4text: def }, action);
      return;
    }
    if (route.site === undefined) {
      this.#send(res, record, 404, 'application/json', '{"error":"unknown site"}');
      return;
    }
    // サイトの参照系の一覧(IVION の AffineRefSysRepository の口。応答の形は SDK から読んだもの。地理基準を持たないサイトは投影の無い SITE の行だけ)。
    if (subPath.endsWith('/affine_ref_sys')) {
      const site = route.site;
      const rows = state.geoRefOverride.has(site.id) ? state.geoRefOverride.get(site.id) : (site.geoRef ?? [{ id: site.id * 100, name: site.name, type: 'SITE', parent_id: null, rx: 1, ry: 0, tx: 0, ty: 0, tz: 0 }]);
      this.#json(res, record, 200, rows, action);
      return;
    }
    if (subPath.endsWith('/datasets')) {
      const site = route.site;
      this.#json(res, record, 200, site.datasets.map((d) => {
        const gridmap = this.#gridmapFilename(state, site, d);
        return { ...datasetRow(d), ...(gridmap === null ? {} : { gridmap_filename: gridmap }) };
      }), action);
      return;
    }
    if (subPath.endsWith('/site_model')) {
      this.#json(res, record, 200, this.siteModel(route.site.id, state.name), action);
      return;
    }
    const poiKind = /\/(pois|poi_types|poi_type_groups)$/.exec(subPath)?.[1] as keyof PoiBodies | undefined;
    if (poiKind !== undefined) {
      // POI の表示の見本のサイトは icon の目印を偽 IVION の目印へ替えて配る(漏れの判定 X の対象。poiBodies)。
      this.#json(res, record, 200, this.poiBodies(route.site.id, state.name)[poiKind], action);
      return;
    }
    if (subPath.endsWith('/images')) {
      const site = route.site;
      const rows = (this.#imagesOf(state).get(site.id) ?? []).map((image) => {
        const info = this.#imageInfo(state, site, image);
        return { id: info.id, dataset_id: info.datasetId, storage_file_path: info.storagePath, file_path: `${image.number}.nvr`, hidden: false, ...image.pose };
      });
      this.#json(res, record, 200, rows, action);
      return;
    }
    if (subPath.endsWith('/tiled_maps')) {
      // 本物の kke の行と同じ項目(機能設計 §20.5.5)。
      const site = route.site;
      this.#json(res, record, 200, (site.tiledMaps ?? []).map((t) => {
        const half = (t.yawDeg * Math.PI) / 360;
        const path = `${site.id}/datasets_web/${t.bundle}/${t.file}`;
        return { id: t.id, scs_location: [...t.center], scs_orientation: [Math.cos(half), 0, 0, Math.sin(half)], file_path: `data/${path}`, storage_file_path: path, file_name: '', type: 'TILED_PYRAMID', map_size_m: t.sizeM, tile_size_px: t.tilePx, max_depth: t.depth, quadtree: t.quadtree, outdoor: false, floor_id: t.floorId, bundle_id: 1 };
      }), action);
      return;
    }
    if (route.dataset === undefined && route.bundlePrefix !== undefined && subPath.endsWith('/storage/download/prefix/signed/url')) {
      const sig = this.#secret('sig');
      const expiresAt = Date.now() + state.signedTtlMs;
      state.signed.set(sig, { siteId: route.site.id, prefix: route.bundlePrefix, expiresAt, revoked: false });
      this.#json(res, record, 200, { url: `${this.origin}/${state.name}/_cdn/?sig=${encodeURIComponent(sig)}`, expires_at_millis: expiresAt }, action);
      return;
    }
    if (route.dataset === undefined) {
      this.#send(res, record, 404, 'application/json', '{"error":"unknown dataset"}');
      return;
    }
    if (subPath.includes('/affine_ref_sys/')) {
      const override = state.transformOverride.get(route.dataset.key);
      this.#json(res, record, 200, { id: referenceOf(route.dataset), site_transform: override ?? route.dataset.transform ?? translate(0) }, action);
      return;
    }
    const sig = this.#secret('sig');
    const override = state.signedOverride.get(route.dataset.key) ?? state.signedOverride.get('*');
    const ttl = override?.ttlMs ?? state.signedTtlMs;
    const expiresAt = Date.now() + ttl;
    state.signed.set(sig, { siteId: route.site.id, prefix: prefixOf(route.dataset), expiresAt, revoked: false });
    const instancePath = `/${state.name}/_cdn/?sig=${encodeURIComponent(sig)}`;
    const url = override?.url ?? (override?.relative === true ? instancePath : `${this.origin}${instancePath}`);
    this.#json(res, record, 200, { url, expires_at_millis: expiresAt }, action);
  }

  async #data(state: InstanceState, req: IncomingMessage, res: ServerResponse, record: RequestRecord, parsed: URL, route: Route, action: InjectAction): Promise<void> {
    const sig = state.signed.get(parsed.searchParams.get('sig') ?? '');
    if (route.bundlePrefix !== undefined) {
      // カラーの地図の .nvr(bundle の接頭辞の署名だけで読める)。
      if (sig === undefined || sig.revoked || sig.expiresAt <= Date.now() || route.site === undefined || sig.siteId !== route.site.id || sig.prefix !== route.bundlePrefix) {
        this.#send(res, record, 403, 'application/xml', '<Error><Code>AccessDenied</Code></Error>');
        return;
      }
      if (route.tiled === undefined) {
        this.#send(res, record, 404, 'application/xml', '<Error><Code>NoSuchKey</Code></Error>');
        return;
      }
      await this.#serveSource(req, res, record, bufferSource(route.tiled.nvr), state.etagEnabled ? this.#etag(state, `tiled-${route.tiled.id}`, route.file ?? '', route.tiled.nvr.byteLength) : null, action);
      return;
    }
    if (sig === undefined || sig.revoked || sig.expiresAt <= Date.now() || route.dataset === undefined || route.site === undefined || sig.siteId !== route.site.id || sig.prefix !== prefixOf(route.dataset)) {
      this.#send(res, record, 403, 'application/xml', '<Error><Code>AccessDenied</Code></Error>');
      return;
    }
    const head = req.method === 'HEAD';
    const datasetKey = route.dataset.key;
    let source: ByteSource | null;
    let etagFile: string;
    let generation = 0;
    if (route.gridmapYaml !== undefined) {
      // 置き方は gridmapImage を持つデータセットの、画像と同じ名前の .yaml だけ(他は 404)。
      const info = this.gridmap(datasetKey, state.name);
      const yamlText = route.dataset.gridmapImage?.yaml;
      const expected = info === null ? null : this.#gridmapFile(route.site, route.dataset, info.filename).replace(/\.png$/i, '.yaml');
      source = yamlText === undefined || expected !== route.gridmapYaml ? null : bufferSource(Buffer.from(yamlText, 'utf8'));
      generation = state.gridmapGeneration.get(datasetKey) ?? 0;
      etagFile = route.gridmapYaml;
    } else if (route.gridmap !== undefined) {
      const info = this.gridmap(datasetKey, state.name);
      const site = route.site;
      source = info === null || this.#gridmapFile(site, route.dataset, info.filename) !== route.gridmap ? null : bufferSource(info.bytes);
      generation = state.gridmapGeneration.get(datasetKey) ?? 0;
      etagFile = route.gridmap;
    } else if (route.file?.startsWith('pano/') === true) {
      const image = route.image;
      source = image === undefined ? null : bufferSource(image.bytes);
      generation = image?.generation ?? 0;
      etagFile = route.file;
    } else {
      const cloud = route.dataset.cloud();
      const layer = route.layer!;
      etagFile = `${layer}/${route.file}`;
      if (route.file === 'metadata.json') {
        const metadata = layer === 'cloud' ? cloud.metadata : cloud.visibilityMetadata;
        if (metadata === null) {
          this.#send(res, record, 404, 'application/xml', '<Error><Code>NoSuchKey</Code></Error>');
          return;
        }
        // Range つきの GET(AI のラベル付けの点群の版。詳細設計 §15.8.3)は S3 と同じく 206 で返す。
        if (!head && req.headers.range === undefined) {
          if (state.etagEnabled) res.setHeader('ETag', this.#etag(state, datasetKey, etagFile, Buffer.byteLength(JSON.stringify(metadata), 'utf8')));
          this.#json(res, record, 200, metadata, action);
          return;
        }
        source = bufferSource(Buffer.from(JSON.stringify(metadata), 'utf8'));
      } else {
        source = cloud.file(layer, route.file as CloudFile);
      }
    }
    if (source === null) {
      this.#send(res, record, 404, 'application/xml', '<Error><Code>NoSuchKey</Code></Error>');
      return;
    }
    await this.#serveSource(req, res, record, source, state.etagEnabled ? this.#etag(state, datasetKey, etagFile, source.size, generation) : null, action);
  }

  /** HEAD・Range(206)・全体(200)で ByteSource を返す。etag が null なら ETag を付けない。 */
  async #serveSource(req: IncomingMessage, res: ServerResponse, record: RequestRecord, source: ByteSource, etag: string | null, action: InjectAction): Promise<void> {
    if (etag !== null) res.setHeader('ETag', etag);
    if (req.method === 'HEAD') {
      record.status = 200;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(source.size) });
      res.end();
      return;
    }
    if (action.type === 'full200' || req.headers.range === undefined) {
      await this.#streamWhole(res, record, source, action);
      return;
    }
    const m = /^bytes=(\d+)-(\d+)?$/.exec(req.headers.range);
    if (m === null) {
      this.#send(res, record, 416, 'text/plain', 'bad range');
      return;
    }
    const start = Number(m[1]);
    const end = Math.min(m[2] === undefined ? source.size - 1 : Number(m[2]), source.size - 1);
    if (start > end) {
      res.setHeader('Content-Range', `bytes */${source.size}`);
      this.#send(res, record, 416, 'text/plain', 'out of range');
      return;
    }
    let bytes: Buffer = source.read(start, end - start + 1);
    let contentRange = `bytes ${start}-${end}/${source.size}`;
    switch (action.type) {
      case 'shiftContentRange':
        contentRange = `bytes ${start + 1}-${end + 1}/${source.size}`;
        break;
      case 'shortBody':
        bytes = bytes.subarray(0, Math.max(1, bytes.byteLength - 16));
        break;
      case 'longBody':
        bytes = Buffer.concat([bytes, Buffer.alloc(16)]);
        break;
      case 'corruptBrotli':
        bytes = Buffer.alloc(bytes.byteLength, 0xff);
        break;
      case 'wrongDecompressedLength':
        bytes = wrongLengthBrotli(bytes.byteLength);
        break;
      default:
    }
    res.setHeader('Content-Range', contentRange);
    if (action.type === 'dropMidBody') {
      record.status = 206;
      record.dropped = true;
      res.writeHead(206, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) });
      const half = bytes.subarray(0, Math.floor(bytes.byteLength / 2));
      record.bytesSent += half.byteLength;
      res.write(half, () => req.socket.destroy());
      return;
    }
    this.#send(res, record, 206, 'application/octet-stream', bytes);
  }

  /** Range を無視した 200。切られたら止める。切られなければ最後まで流す。 */
  async #streamWhole(res: ServerResponse, record: RequestRecord, source: ByteSource, action: InjectAction): Promise<void> {
    const apparent = action.type === 'full200' ? action.apparentBytes : undefined;
    const rate = action.type === 'full200' ? action.bytesPerSecond : undefined;
    const total = apparent ?? source.size;
    const zeros = apparent === undefined ? null : Buffer.alloc(CHUNK_BYTES);
    record.status = 200;
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(total) });
    for (let at = 0; at < total && !res.destroyed; ) {
      const take = Math.min(CHUNK_BYTES, total - at);
      const chunk = zeros === null ? source.read(at, take) : zeros.subarray(0, take);
      const flushed = res.write(chunk);
      record.bytesSent += take;
      at += take;
      if (!flushed) {
        await new Promise<void>((resolve) => {
          const done = (): void => {
            res.off('drain', done);
            res.off('close', done);
            resolve();
          };
          res.once('drain', done);
          res.once('close', done);
        });
      }
      if (rate !== undefined) await sleep((take / rate) * 1000);
    }
    if (!res.destroyed) res.end();
  }
}

const prefixOf = (d: DatasetDef): string => `datasets_web/${d.name}`;
const bufferSource = (buffer: Buffer): ByteSource => ({ size: buffer.byteLength, read: (start, length) => buffer.subarray(start, start + length) });

/** 2D マップを持たないデータセット(gridmap_filename の項目なし)。 */
const NO_GRIDMAP: ReadonlySet<string> = new Set(['D2', 'D9']);

/** PNG の署名で始まる決まった本文(4〜12 KB)。 */
function pngBytes(seed: string): Buffer {
  const random = seededRandom(`png:${seed}`);
  const out = Buffer.alloc(4_000 + Math.floor(random() * 8_000));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out);
  for (let i = 8; i < out.byteLength; i++) out[i] = Math.floor(random() * 256);
  return out;
}

/** site_model の既定の本文(建物 1・階 2)。 */
function defaultSiteModel(siteId: number): unknown {
  return {
    site_id: siteId,
    buildings: [{ id: siteId * 10 + 1, name: 'Building A', floors: [{ id: siteId * 100 + 1, name: '1F', z_min: 0, z_max: 3 }, { id: siteId * 100 + 2, name: '2F', z_min: 3, z_max: 6 }] }],
  };
}

/** POI の既定の本文。種類のアイコンはインスタンスの相対パス、POI の 1 件は別のオリジンのアイコンを指す。 */
function defaultPoiBodies(siteId: number): Required<PoiBodies> {
  return {
    poi_type_groups: [{ id: 1, name: { en: 'Navigation' } }, { id: 2, name: { en: 'Safety' } }],
    poi_types: [
      { id: 11, poi_type_group_id: 1, name: { en: 'Stairs' }, icon: 'img/poi_navvis/access_steps.png' },
      { id: 12, poi_type_group_id: 2, name: { en: 'Extinguisher' }, icon: 'img/poi_navvis/fire_extinguisher.png' },
    ],
    pois: [
      { id: siteId * 1000 + 1, site_id: siteId, poi_type_id: 11, title: { en: 'North stairs' }, location: { x: 1, y: 2, z: 0 }, icon: null },
      { id: siteId * 1000 + 2, site_id: siteId, poi_type_id: 12, title: { en: 'Extinguisher 1' }, location: { x: 3, y: 4, z: 1 }, icon: 'img/poi_custom/marker_red.png' },
      { id: siteId * 1000 + 3, site_id: siteId, poi_type_id: 12, title: { en: 'External' }, location: { x: 5, y: 6, z: 1 }, icon: 'https://icons.example.invalid/img/external.png' },
    ],
  };
}

/** パノラマ写真の本文(種から決まる 20〜60 KB)。 */
function imageBytes(seed: string): Buffer {
  const random = seededRandom(`nvr:${seed}`);
  const out = Buffer.alloc(20_000 + Math.floor(random() * 40_000));
  for (let i = 0; i < out.byteLength; i++) out[i] = Math.floor(random() * 256);
  return out;
}
const referenceOf = (d: DatasetDef): number | null => (d.referenceSystemId === undefined ? 1000 + d.id : d.referenceSystemId);

function datasetRow(d: DatasetDef): Record<string, unknown> {
  const reference = referenceOf(d);
  return {
    id: d.id,
    name: d.name,
    ...(d.title === undefined ? {} : { title: d.title }),
    point_cloud_type: d.pointCloudType ?? 'POTREE2',
    storage_prefix: prefixOf(d),
    ...(reference === null ? {} : { reference_system_id: reference }),
    bounding_box_min: d.box.min,
    bounding_box_max: d.box.max,
  };
}

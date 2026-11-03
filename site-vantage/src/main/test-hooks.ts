// 試験の差し込み口(詳細設計 §3.4・§14.10)。--test-hooks でビルドし、パッケージでなく、環境変数がちょうど 1 のときだけ置く。
// 読み取りの口はトークンと署名付き URL の値を返さない(secretProbe は件数だけ、ipcLog は伏せた形で控える)。
// 偽の保存先と失敗の包みはここからだけ import し、main.ts は __SV_TEST_HOOKS__ の分岐の中からだけ呼ぶ(偽の束に入らない)。
import { type RendererBudget, type VolumeProbe, parseRendererBudget, parseVolumeProbe } from '../shared/test-probe.ts';
import type { Backend, IpcRecord } from './ipc.ts';
import type { LoginTokens, SecretKind } from './ivion-client.ts';
import type { FaultRule, FaultyStorage } from './model3d/faulty-storage.ts';
import type { Model3dBackend, Model3dStats } from './model3d/model3d-backend.ts';
import { OPERATION_TTL_MS, type StorageProvider, type StorageStatus } from './model3d/storage-provider.ts';
import type { NetworkGuard, OriginAllowlist } from './network-guard.ts';

export const TEST_HOOKS_ENV = 'SITE_VANTAGE_TEST_HOOKS';
export const TEST_HOOKS_GLOBAL = '__siteVantageTest';
export const TEST_USER_DATA_ENV = 'SITE_VANTAGE_TEST_USER_DATA';
export const TEST_NO_ENCRYPTION_ENV = 'SITE_VANTAGE_TEST_NO_ENCRYPTION';
export const TEST_ALLOW_LOOPBACK_HTTP_ENV = 'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP';
export const TEST_CACHE_GB_BYTES_ENV = 'SITE_VANTAGE_TEST_CACHE_GB_BYTES';
/** 試験の保存先(詳細設計 §14.10)。memory-a・memory-b・unknown。 */
export const TEST_STORAGE_ENV = 'SITE_VANTAGE_TEST_STORAGE';
/** storageRecover の回収の猶予(ミリ秒)。 */
export const TEST_STORAGE_GRACE_ENV = 'SITE_VANTAGE_TEST_STORAGE_GRACE_MS';

export const TEST_STORAGE_KINDS = ['memory-a', 'memory-b', 'unknown'] as const;
export type TestStorageKind = (typeof TEST_STORAGE_KINDS)[number];

/** 3 つの条件がすべて成り立つときだけ真。 */
export function testHooksEnabled(buildFlag: boolean, isPackaged: boolean, env: NodeJS.ProcessEnv): boolean {
  return buildFlag && !isPackaged && env[TEST_HOOKS_ENV] === '1';
}

export interface TestOptions {
  readonly userData: string | null;
  readonly noEncryption: boolean;
  readonly allowLoopbackHttp: boolean;
  /** 1 GB のバイト数(詳細設計 §8.4.3)。正の整数のときだけ。 */
  readonly cacheGbBytes: number | null;
  /** 無ければ設定のとおりの保存先。 */
  readonly storage: TestStorageKind | null;
  /** 回収の猶予。無ければ 24 時間。 */
  readonly storageGraceMs: number | null;
}

export function readTestOptions(env: NodeJS.ProcessEnv): TestOptions {
  const userData = env[TEST_USER_DATA_ENV];
  const gb = env[TEST_CACHE_GB_BYTES_ENV];
  const cacheGbBytes = gb !== undefined && /^[1-9]\d*$/.test(gb) && Number.isSafeInteger(Number(gb)) ? Number(gb) : null;
  const storage = env[TEST_STORAGE_ENV];
  const grace = Number(env[TEST_STORAGE_GRACE_ENV] ?? '');
  return {
    userData: userData === undefined || userData === '' ? null : userData,
    noEncryption: env[TEST_NO_ENCRYPTION_ENV] === '1',
    allowLoopbackHttp: env[TEST_ALLOW_LOOPBACK_HTTP_ENV] === '1',
    cacheGbBytes,
    storage: (TEST_STORAGE_KINDS as readonly unknown[]).includes(storage) ? (storage as TestStorageKind) : null,
    storageGraceMs: env[TEST_STORAGE_GRACE_ENV] !== undefined && env[TEST_STORAGE_GRACE_ENV] !== '' && Number.isSafeInteger(grace) && grace >= 0 ? grace : null,
  };
}

/** 保存先へ渡す時計。回収を呼ぶ間だけ進めて、猶予を縮めた回収にする(準備と置き場の古さは今の時刻との差で決まる)。 */
export class TestClock {
  #skew = 0;
  readonly now = (): number => Date.now() + this.#skew;

  /** 猶予 graceMs で回収したことにして fn を呼ぶ。 */
  async withGrace<T>(graceMs: number | null, fn: () => Promise<T>): Promise<T> {
    if (graceMs === null) return fn();
    this.#skew = Math.max(0, OPERATION_TTL_MS - graceMs);
    try {
      return await fn();
    } finally {
      this.#skew = 0;
    }
  }
}

/** 試験の保存先(詳細設計 §14.10)。偽の保存先か、設定のとおりの保存先を、失敗の包みで包む。unknown は知らない種類として作らせる。 */
export async function createTestStorage(
  options: Pick<TestOptions, 'storage'>,
  setting: unknown,
  create: (setting: unknown, now: () => number) => Promise<StorageProvider>,
  clock: TestClock,
): Promise<FaultyStorage> {
  let inner: StorageProvider;
  // 偽の保存先と失敗の包みは動的に読む。静的に読むと、偽の束にもそのモジュールの最上位の定数と名前が残る(esbuild が落とし切らない。詳細設計 §14.10)。
  const { FaultyStorage } = await import('./model3d/faulty-storage.ts');
  if (options.storage === 'memory-a' || options.storage === 'memory-b') {
    const { MemoryStorageProvider } = await import('./model3d/memory-storage.ts');
    inner = new MemoryStorageProvider({ guarantee: options.storage === 'memory-a' ? 'A' : 'B', now: clock.now });
  } else inner = await create(options.storage === 'unknown' ? { type: 'unknown', options: {} } : setting, clock.now);
  return new FaultyStorage(inner);
}

/** secretProbe の照合の種類。signedQuery は署名付き URL のクエリだけ。 */
export const PROBE_KINDS = ['accessToken', 'refreshToken', 'signedUrl', 'signedQuery'] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];
export type SecretProbeResult = Record<ProbeKind, { readonly issued: number; readonly matches: number }>;

/** ipcLog で秘密を置き換える目印。secretProbe はこれも一致に数える。 */
export const secretMark = (kind: ProbeKind): string => `[secret:${kind}]`;

type ProbeInput = string | ArrayBufferView | ArrayBuffer;

function toBuffer(input: ProbeInput): Buffer {
  if (typeof input === 'string') return Buffer.from(input, 'utf8');
  if (ArrayBuffer.isView(input)) return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  return Buffer.from(input);
}

/** 重ならない出現の数。 */
function countIn(hay: Buffer, needle: string): number {
  const n = Buffer.from(needle, 'utf8');
  let count = 0;
  for (let at = hay.indexOf(n); at >= 0; at = hay.indexOf(n, at + n.length)) count++;
  return count;
}

function queryOf(url: string): string {
  try {
    return new URL(url).search.slice(1);
  } catch {
    return '';
  }
}

/** メインが受け取った秘密の控え。値は外へ返さず、照合と伏せ字にだけ使う。 */
export class SecretLedger {
  readonly #values: Record<ProbeKind, Set<string>> = { accessToken: new Set(), refreshToken: new Set(), signedUrl: new Set(), signedQuery: new Set() };

  add(kind: SecretKind, value: string): void {
    if (value === '') return;
    this.#values[kind].add(value);
    if (kind === 'signedUrl') {
      const query = queryOf(value);
      if (query !== '') this.#values.signedQuery.add(query);
    }
  }

  /** 種類ごとの発行の件数と、入力の中の一致の件数(目印を含む。全体の目印はクエリの一致にも数える)。 */
  probe(input: ProbeInput): SecretProbeResult {
    const hay = toBuffer(input);
    const result = {} as Record<ProbeKind, { issued: number; matches: number }>;
    for (const kind of PROBE_KINDS) {
      let matches = countIn(hay, secretMark(kind));
      if (kind === 'signedQuery') matches += countIn(hay, secretMark('signedUrl'));
      for (const v of this.#values[kind]) matches += countIn(hay, v);
      result[kind] = { issued: this.#values[kind].size, matches };
    }
    return result;
  }

  /** 長いものから置き換える(全体の URL はクエリより先)。 */
  #ordered(): [ProbeKind, string][] {
    return PROBE_KINDS.flatMap((kind) => [...this.#values[kind]].map((v): [ProbeKind, string] => [kind, v])).sort((a, b) => b[1].length - a[1].length);
  }

  /** 秘密を目印へ置き換えた写し。バイト列は長さと、中に見つけた秘密の目印だけにする。 */
  mask(value: unknown): unknown {
    const ordered = this.#ordered();
    const go = (v: unknown): unknown => {
      if (typeof v === 'string') return ordered.reduce((s, [kind, secret]) => s.split(secret).join(secretMark(kind)), v);
      if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) {
        const hay = toBuffer(v);
        return { byteLength: hay.byteLength, redacted: ordered.flatMap(([kind, secret]) => Array.from({ length: countIn(hay, secret) }, () => secretMark(kind))) };
      }
      if (Array.isArray(v)) return v.map(go);
      if (typeof v === 'object' && v !== null) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, go(x)]));
      return v;
    };
    return go(value);
  }
}

export interface IpcLogEntry {
  readonly seq: number;
  readonly direction: 'toMain' | 'toRenderer';
  readonly channel: string;
  readonly args: unknown;
  readonly result?: unknown;
  readonly rejected?: true;
}

/** 全チャネルの呼び出しとイベントをメモリにだけ控える。控える時点で秘密を伏せる。 */
export class IpcLog {
  readonly #ledger: SecretLedger;
  readonly #entries: IpcLogEntry[] = [];

  constructor(ledger: SecretLedger) {
    this.#ledger = ledger;
  }

  invoke(record: IpcRecord): void {
    const base = { seq: this.#entries.length + 1, direction: 'toMain' as const, channel: record.channel, args: this.#ledger.mask(record.args) };
    this.#entries.push(record.rejected === true ? { ...base, rejected: true } : { ...base, result: this.#ledger.mask(record.result) });
  }

  event(channel: string, payload: unknown): void {
    this.#entries.push({ seq: this.#entries.length + 1, direction: 'toRenderer', channel, args: this.#ledger.mask([payload]) });
  }

  get entries(): IpcLogEntry[] {
    return [...this.#entries];
  }
}

/** レンダラの値は 3D 表示ができる前と読めないときに null。 */
export type MemoryBudget = { readonly [K in keyof RendererBudget]: RendererBudget[K] | null } & ReturnType<Backend['readStatsForTest']>;

export interface TestHooks {
  setTokens(url: string, tokens: Pick<LoginTokens, 'accessToken' | 'refreshToken' | 'persist'>): void;
  /** 開いた代わりに控えた URL を取り出す。 */
  takeOpenedUrls(): string[];
  blocked(): number;
  memoryBudget(): Promise<MemoryBudget>;
  /** 体積の計測の状態と丸める前の結果(レンダラの口を memoryBudget と同じ形で読む。詳細設計 §11.1)。読めなければ null。 */
  volumeResult(): Promise<VolumeProbe | null>;
  tokenStats(url: string): ReturnType<Backend['refreshInfoForTest']>;
  ipcLog(): IpcLogEntry[];
  secretProbe(input: ProbeInput): SecretProbeResult;
  allowlist(): string[];
  /** 種類ごとのヒット・取得・書き込み・追い出し・壊れた記録の数と使用量。 */
  cacheStats(): ReturnType<Backend['cacheStatsForTest']>;
  /** 保存先に失敗の規則を置く。null で外す。 */
  storageFault(rule: FaultRule | null): void;
  storageStats(): Promise<StorageStats>;
  /** 回収を今すぐ呼ぶ。 */
  storageRecover(): Promise<{ readonly removed: number; readonly completed: number }>;
}

/** 保存先の種類・状態・段と、Model3dBackend の数(詳細設計 §14.10)。 */
export type StorageStats = Pick<StorageStatus, 'type' | 'state' | 'guarantee'> & Model3dStats;

export interface TestHookDeps {
  readonly backend: Pick<Backend, 'setTokensForTest' | 'refreshInfoForTest' | 'readStatsForTest' | 'cacheStatsForTest'>;
  readonly guard: Pick<NetworkGuard, 'blockedCount'>;
  readonly allowlist: Pick<OriginAllowlist, 'origins' | 'blockedCount'>;
  readonly opened: string[];
  readonly ledger: SecretLedger;
  readonly log: IpcLog;
  /** レンダラの予算を読む(executeJavaScript)。 */
  readonly readRenderer: () => Promise<unknown>;
  /** レンダラの体積の計測の状態を読む(executeJavaScript)。 */
  readonly readVolume: () => Promise<unknown>;
  readonly storage: {
    readonly faulty: Pick<FaultyStorage, 'setRule' | 'status'>;
    readonly model3d: Pick<Model3dBackend, 'statsForTest' | 'recoverNow'>;
    readonly clock: Pick<TestClock, 'withGrace'>;
    readonly graceMs: number | null;
  };
}

export function createTestHooks(deps: TestHookDeps): TestHooks {
  return {
    setTokens: (url, tokens) => deps.backend.setTokensForTest(url, tokens),
    takeOpenedUrls: () => deps.opened.splice(0),
    blocked: () => deps.guard.blockedCount + deps.allowlist.blockedCount,
    memoryBudget: async () => {
      let renderer: RendererBudget | null;
      try {
        renderer = parseRendererBudget(await deps.readRenderer());
      } catch {
        renderer = null;
      }
      return {
        inFlightBytes: renderer?.inFlightBytes ?? null,
        retainedBytes: renderer?.retainedBytes ?? null,
        evictedNodes: renderer?.evictedNodes ?? null,
        deferredRequests: renderer?.deferredRequests ?? null,
        ...deps.backend.readStatsForTest(),
      };
    },
    volumeResult: async () => {
      try {
        return parseVolumeProbe(await deps.readVolume());
      } catch {
        return null;
      }
    },
    tokenStats: (url) => deps.backend.refreshInfoForTest(url),
    ipcLog: () => deps.log.entries,
    secretProbe: (input) => deps.ledger.probe(input),
    allowlist: () => deps.allowlist.origins,
    cacheStats: () => deps.backend.cacheStatsForTest(),
    storageFault: (rule) => deps.storage.faulty.setRule(rule),
    storageStats: async () => {
      const { type, state, guarantee } = await deps.storage.faulty.status();
      return { type, state, guarantee, ...deps.storage.model3d.statsForTest() };
    },
    storageRecover: () => deps.storage.clock.withGrace(deps.storage.graceMs, () => deps.storage.model3d.recoverNow()),
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

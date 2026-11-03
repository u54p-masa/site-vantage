// 試験の差し込み口(詳細設計 §3.4)。--test-hooks でビルドし、パッケージでなく、環境変数がちょうど 1 のときだけ置く。
// 読み取りの口はトークンと署名付き URL の値を返さない(secretProbe は件数だけ、ipcLog は伏せた形で控える)。
import { type RendererBudget, type VolumeProbe, parseRendererBudget, parseVolumeProbe } from '../shared/test-probe.ts';
import type { Backend, IpcRecord } from './ipc.ts';
import type { LoginTokens, SecretKind } from './ivion-client.ts';
import type { NetworkGuard, OriginAllowlist } from './network-guard.ts';

export const TEST_HOOKS_ENV = 'SITE_VANTAGE_TEST_HOOKS';
export const TEST_HOOKS_GLOBAL = '__siteVantageTest';
export const TEST_USER_DATA_ENV = 'SITE_VANTAGE_TEST_USER_DATA';
export const TEST_NO_ENCRYPTION_ENV = 'SITE_VANTAGE_TEST_NO_ENCRYPTION';
export const TEST_ALLOW_LOOPBACK_HTTP_ENV = 'SITE_VANTAGE_TEST_ALLOW_LOOPBACK_HTTP';
export const TEST_CACHE_GB_BYTES_ENV = 'SITE_VANTAGE_TEST_CACHE_GB_BYTES';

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
}

export function readTestOptions(env: NodeJS.ProcessEnv): TestOptions {
  const userData = env[TEST_USER_DATA_ENV];
  const gb = env[TEST_CACHE_GB_BYTES_ENV];
  const cacheGbBytes = gb !== undefined && /^[1-9]\d*$/.test(gb) && Number.isSafeInteger(Number(gb)) ? Number(gb) : null;
  return { userData: userData === undefined || userData === '' ? null : userData, noEncryption: env[TEST_NO_ENCRYPTION_ENV] === '1', allowLoopbackHttp: env[TEST_ALLOW_LOOPBACK_HTTP_ENV] === '1', cacheGbBytes };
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
}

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
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

// 試験の差し込み口(詳細設計 §3.4・§14.10)。--test-hooks でビルドし、パッケージでなく、環境変数がちょうど 1 のときだけ置く。
// 読み取りの口はトークンと署名付き URL の値を返さない(secretProbe は件数だけ、ipcLog は伏せた形で控える)。
// 偽の保存先と失敗の包みはここからだけ import し、main.ts は __SV_TEST_HOOKS__ の分岐の中からだけ呼ぶ(偽の束に入らない)。
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { ClientRequest, IncomingMessage } from 'node:http';
import {
  type AiProbe,
  type AiRunProbe,
  type AiWorkFilesProbe,
  type MeshLayerProbe,
  type MeshRunProbe,
  type MeshTiledLayerProbe,
  type MeshTiledRunProbe,
  type RendererBudget,
  type VolumeProbe,
  parseAiRunProbe,
  parsePlateRunProbe,
  type PlateRunProbe,
  type PlatesProbe,
  type BimLayerProbe,
  type CadConvertProbe,
  type HideVolumeProbe,
  type MaskProbe,
  type BimRunProbe,
  parseAiWorkFiles,
  parseFrameTimes,
  parseBimLayerProbe,
  parseCadConvertProbe,
  parseHideVolumeProbe,
  parseMaskProbe,
  parseOverlapProbe,
  type CloudOverlapProbe,
  parseMeshLayerProbe,
  parseMeshRunProbe,
  parseMeshTiledLayerProbe,
  parseMeshTiledRunProbe,
  parseRendererBudget,
  parseVolumeProbe,
  type ViewerStats,
} from '../shared/test-probe.ts';
import type { ChildLike, ChildStdin, ProcessSnapshot, SpawnFn } from './ai/inference-process.ts';
import type { AdminInfo, InferenceProvider } from './ai/provider/inference-provider.ts';
import type { Backend, IpcRecord } from './ipc.ts';
import type { MaskServiceBackend } from './mask/service-backend.ts';
import type { MaskServiceState } from '../shared/mask-service-api.ts';
import type { PlateStorageReason } from '../shared/plate-api.ts';
import type { Result } from '../shared/result.ts';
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
/** python -m sv_inference の代わりの命令(JSON の文字列の配列。偽の推論の部品)。 */
export const TEST_INFERENCE_COMMAND_ENV = 'SITE_VANTAGE_TEST_INFERENCE_COMMAND';
/** exe に同梱の推論の部品の配布物の置き場(詳細設計 §15.5.6・§15.11)。 */
export const TEST_INFERENCE_BUNDLE_ENV = 'SITE_VANTAGE_TEST_INFERENCE_BUNDLE';
/** 中央パネルのレイアウトの既定の種(詳細設計 §58.12)。legacy・default。 */
export const TEST_CENTER_LAYOUT_ENV = 'SITE_VANTAGE_TEST_CENTER_LAYOUT';
/** bundle のファイルを選ぶダイアログの代わりに返すパス(詳細設計 §72.6.6)。 */
export const TEST_BUNDLE_PICK_ENV = 'SITE_VANTAGE_TEST_BUNDLE_PICK';
/** マスクの書き出しの出力先を選ぶダイアログの代わりに返すパス(詳細設計 §73.8)。 */
export const TEST_MASK_OUTPUT_ENV = 'SITE_VANTAGE_TEST_MASK_OUTPUT';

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
  /** python -m sv_inference の代わりの命令。無い・空の配列・文字列でない要素を含むときは null(本物の命令を使う)。 */
  readonly inferenceCommand: readonly string[] | null;
  /** 同梱の配布物の置き場。無ければ null(差し込み口が無効なときと同じ置き場)。 */
  readonly inferenceBundle: string | null;
  /** 中央パネルのレイアウトの既定。legacy は旧来の並び(E2E の既定)。無い・知らない値は null(本来の既定)。 */
  readonly centerLayout: 'legacy' | 'default' | null;
}

/** SITE_VANTAGE_TEST_INFERENCE_COMMAND を読む。空でない文字列の 1 個以上の配列だけを受ける。 */
export function readInferenceCommand(env: NodeJS.ProcessEnv): string[] | null {
  const raw = env[TEST_INFERENCE_COMMAND_ENV];
  if (raw === undefined || raw === '') return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string' && x !== '') ? [...(v as string[])] : null;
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
    inferenceCommand: readInferenceCommand(env),
    inferenceBundle: env[TEST_INFERENCE_BUNDLE_ENV] === undefined || env[TEST_INFERENCE_BUNDLE_ENV] === '' ? null : env[TEST_INFERENCE_BUNDLE_ENV],
    centerLayout: env[TEST_CENTER_LAYOUT_ENV] === 'legacy' || env[TEST_CENTER_LAYOUT_ENV] === 'default' ? env[TEST_CENTER_LAYOUT_ENV] : null,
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

/** secretProbe の照合の種類。signedQuery は署名付き URL のクエリだけ。inferenceKey は推論の部品の鍵(生・16 進・Base64。詳細設計 §15.11)。 */
export const PROBE_KINDS = ['accessToken', 'refreshToken', 'signedUrl', 'signedQuery', 'inferenceKey'] as const;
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
  return countBytes(hay, Buffer.from(needle, 'utf8'));
}

function countBytes(hay: Buffer, n: Buffer): number {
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
  readonly #values: Record<ProbeKind, Set<string>> = { accessToken: new Set(), refreshToken: new Set(), signedUrl: new Set(), signedQuery: new Set(), inferenceKey: new Set() };
  /** 推論の部品の鍵の生のバイト列(文字列の形は #values.inferenceKey に 16 進と Base64 で置く)。 */
  readonly #rawKeys: Buffer[] = [];

  add(kind: SecretKind, value: string): void {
    if (value === '') return;
    this.#values[kind].add(value);
    if (kind === 'signedUrl') {
      const query = queryOf(value);
      if (query !== '') this.#values.signedQuery.add(query);
    }
  }

  /** 推論の部品の鍵(起動ごとの 32 バイト)を生・16 進・Base64 の 3 つの形で控える。 */
  addInferenceKey(key: Uint8Array): void {
    if (key.byteLength === 0) return;
    const raw = Buffer.from(key);
    if (this.#rawKeys.some((k) => k.equals(raw))) return;
    this.#rawKeys.push(raw);
    this.#values.inferenceKey.add(raw.toString('hex'));
    this.#values.inferenceKey.add(raw.toString('base64'));
  }

  /** 種類ごとの発行の件数と、入力の中の一致の件数(目印を含む。全体の目印はクエリの一致にも数える)。 */
  probe(input: ProbeInput): SecretProbeResult {
    const hay = toBuffer(input);
    const result = {} as Record<ProbeKind, { issued: number; matches: number }>;
    for (const kind of PROBE_KINDS) {
      let matches = countIn(hay, secretMark(kind));
      if (kind === 'signedQuery') matches += countIn(hay, secretMark('signedUrl'));
      for (const v of this.#values[kind]) matches += countIn(hay, v);
      if (kind === 'inferenceKey') for (const raw of this.#rawKeys) matches += countBytes(hay, raw);
      result[kind] = { issued: kind === 'inferenceKey' ? this.#rawKeys.length : this.#values[kind].size, matches };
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
        const raw = this.#rawKeys.flatMap((k) => Array.from({ length: countBytes(hay, k) }, () => secretMark('inferenceKey')));
        return { byteLength: hay.byteLength, redacted: [...ordered.flatMap(([kind, secret]) => Array.from({ length: countIn(hay, secret) }, () => secretMark(kind))), ...raw] };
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

// ---- 推論の部品の試験の口(詳細設計 §15.11) ----

/** 推論の部品の要求の印(main が付ける署名のヘッダ)。 */
const SV_TIME_HEADER = 'x-sv-time';
const SV_SIGNATURE_HEADER = 'x-sv-signature';

/**
 * main が推論の部品へ送った要求のパスごとの回数と、受けた署名の無い応答の状態のコードごとの回数。
 * node:http の診断のチャネルで見るので、inference-client.ts に試験の分岐を入れずに済む。127.0.0.1 宛てで X-SV-Time を付けた要求だけを数える。
 */
export class InferenceTraffic {
  readonly requests: Record<string, number> = {};
  readonly rejections: Record<string, number> = {};

  /** 購読を始める。戻りの関数で解除する。 */
  observe(): () => void {
    const onRequest = (message: unknown): void => {
      const request = (message as { request?: ClientRequest }).request;
      if (request === undefined || !isInferenceRequest(request)) return;
      const path = request.path;
      this.requests[path] = (this.requests[path] ?? 0) + 1;
    };
    const onResponse = (message: unknown): void => {
      const { request, response } = message as { request?: ClientRequest; response?: IncomingMessage };
      if (request === undefined || response === undefined || !isInferenceRequest(request)) return;
      if (response.headers[SV_SIGNATURE_HEADER] !== undefined) return;
      const status = String(response.statusCode ?? 0);
      this.rejections[status] = (this.rejections[status] ?? 0) + 1;
    };
    subscribe('http.client.request.start', onRequest);
    subscribe('http.client.response.finish', onResponse);
    return () => {
      unsubscribe('http.client.request.start', onRequest);
      unsubscribe('http.client.response.finish', onResponse);
    };
  }
}

function isInferenceRequest(request: ClientRequest): boolean {
  return request.host === '127.0.0.1' && request.getHeader(SV_TIME_HEADER) !== undefined;
}

const KEY_LINE_RE = /^[0-9a-f]{64}\n$/;

/** 子の標準入力へ書いた鍵の行(16 進 64 字と改行。§15.2.3)を控える spawn の包み。他の書き込みはそのまま渡す。 */
export function watchInferenceKey(spawn: SpawnFn, onKey: (key: Buffer) => void): SpawnFn {
  return (command, args, options) => {
    const child = spawn(command, args, options);
    const stdin = child.stdin;
    if (stdin === null) return child;
    const watched: ChildStdin = {
      write: (chunk) => {
        if (KEY_LINE_RE.test(chunk)) onKey(Buffer.from(chunk.slice(0, 64), 'hex'));
        return stdin.write(chunk);
      },
      end: () => stdin.end(),
    };
    const wrapped: ChildLike = {
      get pid() {
        return child.pid;
      },
      stdin: watched,
      stdout: child.stdout,
      stderr: child.stderr,
      kill: (signal) => child.kill(signal),
      once: ((event: 'exit' | 'error', listener: (...args: never[]) => void) => child.once(event as 'exit', listener as () => void)) as ChildLike['once'],
    };
    return wrapped;
  };
}

/** ai() が読む元。process は local の推論の部品(他の推論の口では null)。 */
export interface AiHookSource {
  readonly provider: Pick<InferenceProvider, 'kind' | 'state'>;
  readonly process: { snapshot(): ProcessSnapshot } | null;
  readonly admin: { info(): AdminInfo } | null;
  readonly traffic: Pick<InferenceTraffic, 'requests' | 'rejections'>;
}

/** ai() の値を組む。鍵は持たない。 */
export function aiProbeOf(source: AiHookSource): AiProbe {
  const snap = source.process?.snapshot() ?? null;
  const job = source.admin?.info().job ?? null;
  return {
    provider: source.provider.kind,
    state: snap?.state ?? source.provider.state().state,
    form: snap?.form ?? null,
    tier: snap?.tier ?? null,
    pid: snap?.pid ?? null,
    port: snap?.port ?? null,
    failure: snap?.failure ?? null,
    requests: { ...source.traffic.requests },
    rejections: { ...source.traffic.rejections },
    job: job === null ? null : { op: job.op, stage: job.stage },
  };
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
  /** 推論の部品の状態・形・pid・ポート・要求と拒否の回数・ジョブの段(詳細設計 §15.11)。 */
  ai(): AiProbe;
  /** レンダラの AI の口(memoryBudget と同じく executeJavaScript で読む)。読めなければ null。 */
  aiRun(): Promise<AiRunProbe | null>;
  frameTimes(): Promise<number[] | null>;
  aiWorkFiles(): Promise<AiWorkFilesProbe | null>;
  /** レンダラのメッシュ化の口(aiRun と同じ形。詳細設計 §17.1.6)。読めなければ null。 */
  meshRun(): Promise<MeshRunProbe | null>;
  meshLayer(): Promise<MeshLayerProbe | null>;
  /** レンダラのタイル化メッシュの口(meshRun と同じ形。詳細設計 §19.1.5)。読めなければ null。 */
  meshTiledRun(): Promise<MeshTiledRunProbe | null>;
  meshTiledLayer(): Promise<MeshTiledLayerProbe | null>;
  /** プレートの読み取りの実行・投入の数・通り道の最大・作業の置き場・データベース(詳細設計 §16.13)。パスは返さない。 */
  plates(): Promise<PlatesProbe>;
  /** 次の書き込みのトランザクションを dbWrite・dbFull の失敗にする(要件 AC-408)。 */
  failNextDbWrite(reason: 'dbWrite' | 'dbFull'): Promise<boolean>;
  /** レンダラのプレートの口(memoryBudget と同じく executeJavaScript で読む)。読めなければ null。 */
  plateRun(): Promise<PlateRunProbe | null>;
  /** メインの部材の当てはめの実行(詳細設計 §18.1.5)。配線していなければ null。 */
  bimRun(): BimRunProbe | null;
  /** 写真・地図の通信と引き当ての数(詳細設計 §43.6)。配線していなければ null。 */
  viewerStats(): ViewerStats | null;
  /** レンダラの部材の重ねの口(meshLayer と同じ形。詳細設計 §18.1.5)。読めなければ null。 */
  bimLayer(): Promise<BimLayerProbe | null>;
  /** レンダラのスペースクリアの枠線の口(bimLayer と同じ形。詳細設計 §62.14.8)。読めなければ null。 */
  hideVolume(): Promise<HideVolumeProbe | null>;
  /** レンダラのマスクの口(hideVolume と同じ作り。詳細設計 §73.6.3)。読めなければ null。 */
  mask(): Promise<MaskProbe | null>;
  /** レンダラの重なりの整理の口(mask と同じ作り。詳細設計 §74.5.4)。読めなければ null。 */
  overlap(): Promise<CloudOverlapProbe | null>;
  /** レンダラの CAD 変換の部品の口(aiRun と同じ作り。詳細設計 §67.9)。読めなければ null。 */
  cadConvert(): Promise<CadConvertProbe | null>;
  /** マスクのヘルパーの状態と pid(詳細設計 §73.12.6)。配線していなければ null。 */
  maskService(): { readonly state: MaskServiceState; readonly pid: number | null } | null;
  /** マスクのヘルパーを SIGKILL する(落ちたものとして数える。§73.12.6)。動いていない・配線していなければ偽。 */
  maskServiceKill(): boolean;
}

/** plates() と failNextDbWrite が読む元(PlateService と PlateStore)。 */
export interface PlatesHookSource {
  probe(): Promise<PlatesProbe>;
  failNextDbWrite(reason: Extract<PlateStorageReason, 'dbWrite' | 'dbFull'>): Promise<Result<void>>;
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
  readonly ai: AiHookSource;
  /** レンダラの AI の 3 つの口を読む(executeJavaScript。式は test-probe.ts の RENDERER_AI_*)。 */
  /** レンダラのメッシュ化の 2 つの口を読む(executeJavaScript。式は test-probe.ts の RENDERER_MESH_*)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererMesh?: (expression: 'meshRun' | 'meshLayer') => Promise<unknown>;
  /** レンダラのタイル化メッシュの 2 つの口を読む(式は test-probe.ts の RENDERER_MESH_TILED_*)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererMeshTiled?: (expression: 'meshTiledRun' | 'meshTiledLayer') => Promise<unknown>;
  readonly readRendererAi: (expression: 'aiRun' | 'frameTimes' | 'aiWorkFiles' | 'plateRun') => Promise<unknown>;
  readonly plates: PlatesHookSource;
  /** 部材の当てはめの実行の状態(BimService.probe)。配線していなければ省く。 */
  readonly bim?: { probe(): BimRunProbe };
  /** レンダラの部材の重ねの口を読む(式は test-probe.ts の RENDERER_BIM_LAYER_EXPRESSION)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererBim?: () => Promise<unknown>;
  /** レンダラのスペースクリアの枠線の口を読む(式は test-probe.ts の RENDERER_HIDE_VOLUME_EXPRESSION)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererHideVolume?: () => Promise<unknown>;
  /** レンダラのマスクの口を読む(式は test-probe.ts の RENDERER_MASK_EXPRESSION)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererMask?: () => Promise<unknown>;
  /** レンダラの重なりの整理の口を読む(式は test-probe.ts の RENDERER_OVERLAP_EXPRESSION)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererOverlap?: () => Promise<unknown>;
  /** レンダラの CAD 変換の部品の口を読む(式は test-probe.ts の RENDERER_CAD_CONVERT_EXPRESSION)。配線していなければ省く(口は null を返す)。 */
  readonly readRendererCad?: () => Promise<unknown>;
  /** 写真・地図の通信と引き当ての数(ViewerService.stats)。配線していなければ省く。 */
  readonly viewer?: { stats(): ViewerStats };
  /** マスクのヘルパー(MaskServiceBackend の probe・kill)。配線していなければ省く。 */
  readonly maskService?: Pick<MaskServiceBackend, 'probe' | 'kill'>;
}

async function readParsed<T>(read: () => Promise<unknown>, parse: (v: unknown) => T | null): Promise<T | null> {
  try {
    return parse(await read());
  } catch {
    return null;
  }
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
    ai: () => aiProbeOf(deps.ai),
    aiRun: () => readParsed(() => deps.readRendererAi('aiRun'), parseAiRunProbe),
    frameTimes: () => readParsed(() => deps.readRendererAi('frameTimes'), parseFrameTimes),
    aiWorkFiles: () => readParsed(() => deps.readRendererAi('aiWorkFiles'), parseAiWorkFiles),
    meshRun: () => readParsed(() => deps.readRendererMesh?.('meshRun') ?? Promise.resolve(null), parseMeshRunProbe),
    meshLayer: () => readParsed(() => deps.readRendererMesh?.('meshLayer') ?? Promise.resolve(null), parseMeshLayerProbe),
    meshTiledRun: () => readParsed(() => deps.readRendererMeshTiled?.('meshTiledRun') ?? Promise.resolve(null), parseMeshTiledRunProbe),
    meshTiledLayer: () => readParsed(() => deps.readRendererMeshTiled?.('meshTiledLayer') ?? Promise.resolve(null), parseMeshTiledLayerProbe),
    plates: () => deps.plates.probe(),
    failNextDbWrite: async (reason) => (reason === 'dbWrite' || reason === 'dbFull' ? (await deps.plates.failNextDbWrite(reason)).ok : false),
    plateRun: () => readParsed(() => deps.readRendererAi('plateRun'), parsePlateRunProbe),
    bimRun: () => deps.bim?.probe() ?? null,
    viewerStats: () => deps.viewer?.stats() ?? null,
    bimLayer: () => readParsed(() => deps.readRendererBim?.() ?? Promise.resolve(null), parseBimLayerProbe),
    hideVolume: () => readParsed(() => deps.readRendererHideVolume?.() ?? Promise.resolve(null), parseHideVolumeProbe),
    mask: () => readParsed(() => deps.readRendererMask?.() ?? Promise.resolve(null), parseMaskProbe),
    overlap: () => readParsed(() => deps.readRendererOverlap?.() ?? Promise.resolve(null), parseOverlapProbe),
    cadConvert: () => readParsed(() => deps.readRendererCad?.() ?? Promise.resolve(null), parseCadConvertProbe),
    maskService: () => deps.maskService?.probe() ?? null,
    maskServiceKill: () => deps.maskService?.kill() ?? false,
  };
}

export function installTestHooks(target: object, hooks: TestHooks): void {
  (target as Record<string, unknown>)[TEST_HOOKS_GLOBAL] = hooks;
}

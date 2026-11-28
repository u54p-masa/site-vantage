// 推論の部品のプロセス(詳細設計 §15.3・§15.4、機能設計 §14.3.2・§14.3.6・§14.3.7)。1 個だけ持つ。
// 起動・相手の確かめ・読み込みの待ち・健康確認・無操作の停止・取り消しの期限・強制終了の状態機械。
// 子プロセスの起動・HTTP の相手・待ち受けの確かめ・時刻は差し替えられる形で受ける(§15.1.1)。時計は setTimeout(試験は偽の時計)。
// 鍵は起動ごとに作り、子の標準入力の 1 行目にだけ書く。状態・ログ・runtime.json・引数・環境に載せない(機能設計 §14.3.5)。
import { spawn as nodeSpawn } from 'node:child_process';
import { randomBytes as nodeRandomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { delimiter, posix, win32 } from 'node:path';
import type { AiStopReason } from '../../shared/ai-api.ts';
import { randomNonce } from './hmac.ts';
import type {
  BimExportBody, BimExportClientValue, ClientResult, InferenceClient, InferenceConnection, JobProgressValue, MeshCloseBody, MeshInputKind, MeshCompareBody, MeshCompareClientValue, MeshOpenBody, PanoDepthBody, PanoDepthClientValue,
  PlateDetectRequestBody, PlateDetectResponse, ReadTextRequestBody, ReadTextResponse, SegmentRequestBody, SegmentValue,
} from './inference-client.ts';
import { type InferenceForm, type SidecarCommand, inferencePaths, isInferenceVersion, sidecarPythonPath, versionDir } from './inference-paths.ts';
import { readRuntimeRecord, removeRuntimeRecord, writeRuntimeRecord } from './inference-record.ts';
import type { ListenRow, RunCommand, RunOptions, RunResult } from './listen-check.ts';
import { INFERENCE_API_VERSION } from './manifest.ts';
import { PORT_ATTEMPTS, type WslCommand, checkListenCommand, networkingModeCommand, parseCheckListen, parseNetworkingMode, serveCommand, stopLeftoverCommand, waitOuterListen } from './wsl.ts';

/** §15.3.1 の状態。 */
export type InferenceState = 'stopped' | 'starting' | 'hello' | 'loading' | 'idle' | 'busy' | 'cancelling' | 'stopping' | 'failed';

/** 時間(§15.12)。 */
export const READY_LINE_MS = 30_000;
export const LISTEN_CHECK_MS = 5_000;
export const HELLO_MS = 5_000;
export const LOADING_POLL_MS = 1_000;
export const LOADING_LIMIT_MS = 300_000;
export const IDLE_LIMIT_MS = 600_000;
export const BUSY_POLL_MS = 5_000;
export const BUSY_MISSES = 2;
export const CANCEL_LIMIT_MS = 10_000;
export const STOP_WAIT_MS = 5_000;
/** 準備の行の長さの上限(改行を除くバイト数)。 */
export const READY_LINE_MAX = 256;

// ---- 子プロセスの口(ChildProcess の使う部分だけ) ----

export interface ChildStdin {
  write(chunk: string): boolean;
  end(): void;
}

export interface ChildOutput {
  on(event: 'data', listener: (chunk: Buffer) => void): unknown;
}

export interface ChildLike {
  readonly pid?: number | undefined;
  readonly stdin: ChildStdin | null;
  readonly stdout: ChildOutput | null;
  readonly stderr: ChildOutput | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

export interface SpawnOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly windowsHide: true;
  readonly stdio: readonly ['pipe', 'pipe', 'pipe'];
  readonly shell: false;
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildLike;

export const defaultSpawn: SpawnFn = (command, args, options) => nodeSpawn(command, [...args], { ...options, stdio: [...options.stdio] });

/** 子を 1 つ流して標準出力を読む RunCommand(シェルを通さず、窓を出さない。標準出力は 1 MiB まで)。 */
export function createRunCommand(spawn: SpawnFn = defaultSpawn, baseEnv: NodeJS.ProcessEnv = process.env): RunCommand {
  return (command: string, args: readonly string[], options: RunOptions = {}): Promise<RunResult> =>
    new Promise((resolve) => {
      let child: ChildLike;
      try {
        child = spawn(command, args, { env: { ...baseEnv, ...options.env }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
      } catch {
        resolve({ code: null, stdout: '' });
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const timer = options.timeoutMs === undefined ? undefined : setTimeout(() => child.kill('SIGKILL'), options.timeoutMs);
      const finish = (code: number | null): void => {
        if (done) return;
        done = true;
        if (timer !== undefined) clearTimeout(timer);
        resolve({ code, stdout: Buffer.concat(chunks).toString('utf8') });
      };
      child.stdout?.on('data', (c: Buffer) => {
        if (size + c.byteLength <= 1024 * 1024) chunks.push(c);
        size += c.byteLength;
      });
      child.stderr?.on('data', () => undefined);
      child.stdin?.end();
      child.once('exit', (code) => finish(code));
      child.once('error', () => finish(null));
    });
}

// ---- 起動の計画 ----

/** 起動の材料(導入の記録と調べから LocalProvider が作る)。パスと版は main の中だけで使い、renderer へ出さない。 */
export interface LaunchPlan {
  readonly form: InferenceForm;
  /** 記録の今の版。形を確かめてから使う。 */
  readonly version: string;
  /** native の `python -m sv_inference` に当たる命令(inference-paths.ts の sidecarCommand)。wsl では使わない。 */
  readonly sidecar: SidecarCommand | null;
  /** PATH の先頭に置く版の環境の Scripts(native)。 */
  readonly scriptsDir: string;
  readonly hfHome: string;
  /** 使う GPU の番号(実際の空きの最も大きい機器。§15.5.5)。 */
  readonly cudaDevice: number | null;
  /** 導入先の置き場(runtime.json を置く)。 */
  readonly root: string;
  /** System32 の wsl.exe。 */
  readonly wslExe: string;
}

export interface InferenceProcessDeps {
  readonly spawn: SpawnFn;
  readonly run: RunCommand;
  readonly client: InferenceClient;
  /** 直接の形の待ち受けの確かめ(listen-check.ts の checkDirectListen)。 */
  readonly listenDirect: (port: number, pid: number) => Promise<boolean>;
  /** Windows の待ち受けの表のそのポートの行(WSL2 の外の待ち受け。listen-check.ts の readWindowsListeners)。 */
  readonly listenWindows: (port: number) => Promise<readonly ListenRow[] | null>;
  /** 起動の材料。無ければ起動の失敗。 */
  readonly plan: () => LaunchPlan | null;
  readonly platform: NodeJS.Platform;
  /** アプリの環境(許した変数だけを写す)。 */
  readonly env: NodeJS.ProcessEnv;
  readonly now?: () => number;
  readonly randomBytes?: (size: number) => Buffer;
  readonly apiVersion?: number;
}

export type ReadyResult = { readonly ok: true } | { readonly ok: false; readonly reason: AiStopReason };

/** 試験の読み取りの口(§15.11 の ai())。鍵は持たない。 */
export interface ProcessSnapshot {
  readonly state: InferenceState;
  readonly form: InferenceForm | null;
  readonly tier: number | null;
  readonly pid: number | null;
  readonly port: number | null;
  readonly failure: AiStopReason | null;
  /** 準備の行の後に捨てた標準出力と標準エラーの行の数。 */
  readonly discardedLines: number;
}

interface ReadyLine {
  readonly port: number;
  readonly pid: number;
}

/** 子 1 つの控え。done は exit とその後の片付け(runtime.json・WSL2 の残り)が済んだら解ける。 */
interface ChildEntry {
  readonly child: ChildLike;
  readonly form: InferenceForm;
  readonly root: string;
  readonly wslExe: string;
  exited: boolean;
  readonly done: Promise<void>;
  markExited(): void;
}

const pick = (env: NodeJS.ProcessEnv, ...names: string[]): string | undefined => {
  for (const n of names) {
    const v = env[n];
    if (v !== undefined) return v;
  }
  return undefined;
};

/** 子の環境(§15.3.1)。アプリの環境を引き継がず、許した変数だけで作る。 */
export function childEnv(plan: LaunchPlan, appEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  const systemRoot = pick(appEnv, 'SystemRoot', 'SYSTEMROOT');
  const temp = pick(appEnv, 'TEMP');
  const tmp = pick(appEnv, 'TMP');
  const path = pick(appEnv, 'PATH', 'Path');
  if (systemRoot !== undefined) env['SystemRoot'] = systemRoot;
  if (temp !== undefined) env['TEMP'] = temp;
  if (tmp !== undefined) env['TMP'] = tmp;
  if (plan.form === 'wsl') {
    if (path !== undefined) env['PATH'] = path;
    env['WSL_UTF8'] = '1';
    return env;
  }
  env['PATH'] = path === undefined || path === '' ? plan.scriptsDir : `${plan.scriptsDir}${delimiter}${path}`;
  env['HF_HOME'] = plan.hfHome;
  env['HF_HUB_OFFLINE'] = '1';
  env['TRANSFORMERS_OFFLINE'] = '1';
  env['HF_HUB_DISABLE_TELEMETRY'] = '1';
  env['PYTHONUNBUFFERED'] = '1';
  // 推論の部品のパッケージは版の環境の src に在る(§15.3.1)。アプリの環境の PYTHONPATH は使わない。
  const pythonPath = sidecarPythonPath(plan.root, plan.version);
  if (pythonPath !== null) env['PYTHONPATH'] = pythonPath;
  if (plan.cudaDevice !== null) env['CUDA_VISIBLE_DEVICES'] = String(plan.cudaDevice);
  // Qwen3-VL の 1 回の生成の上限(秒。推論の部品の試験と遅い PC の確かめのため)。アプリの環境に在るときだけ写す(WSL2 の形には渡さない)。
  const qwenTimeout = appEnv['SV_QWEN_TIMEOUT_SEC'];
  if (qwenTimeout !== undefined && /^\d{1,5}$/.test(qwenTimeout)) env['SV_QWEN_TIMEOUT_SEC'] = qwenTimeout;
  return env;
}

/** 準備の行(§15.3.2)。形が合わなければ null。 */
export function parseReadyLine(line: Buffer, apiVersion: number): ReadyLine | null {
  if (line.byteLength > READY_LINE_MAX) return null;
  let v: unknown;
  try {
    v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(line));
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o);
  if (keys.length !== 4 || o['sv'] !== 'ready' || o['api'] !== apiVersion) return null;
  const { port, pid } = o;
  if (typeof port !== 'number' || !Number.isInteger(port) || port < 1024 || port > 65535) return null;
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return null;
  return { port, pid };
}

const NOT_AVAILABLE: ClientResult<never> = { ok: false, error: { kind: 'network', fatal: false } };
/** cpu の通り道の要求を送れる状態(相手を確かめ、読み込みを終えた)。 */
const SHARED_READY: ReadonlySet<InferenceState> = new Set(['idle', 'busy', 'cancelling']);

export class InferenceProcess {
  private readonly deps: InferenceProcessDeps;
  private readonly now: () => number;
  private current: InferenceState = 'stopped';
  private failureReason: AiStopReason | null = null;
  private readonly listeners = new Set<(state: InferenceState) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** 起動ごとに増やす。古い起動の続きを捨てる。 */
  private gen = 0;
  private entry: ChildEntry | null = null;
  private conn: InferenceConnection | null = null;
  private ready: ReadyLine | null = null;
  private runningTier: number | null = null;
  private runningForm: InferenceForm | null = null;
  private busyRequestId: number | null = null;
  /** cpu の通り道で送っている要求(readText の ocr。§16.4.2)。状態機械を busy にしない。 */
  private sideRequestId: number | null = null;
  /** cpu の通り道の要求に /v1/cancel を送った。 */
  private sideCancelSent = false;
  private pendingStop = false;
  private busyMisses = 0;
  private healthInFlight = false;
  private loadingSince = 0;
  private discarded = 0;
  /** 推論の部品の中で続いている cpu の仕事(meshBuild)の数。0 でない間は待機の 10 分で止めない(詳細設計 §17.3.3)。 */
  private holds = 0;

  constructor(deps: InferenceProcessDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  state(): InferenceState {
    return this.current;
  }

  /** failed の理由(failed でなければ null)。 */
  failure(): AiStopReason | null {
    return this.current === 'failed' ? this.failureReason : null;
  }

  snapshot(): ProcessSnapshot {
    return {
      state: this.current,
      form: this.runningForm,
      tier: this.runningTier,
      pid: this.ready?.pid ?? null,
      port: this.ready?.port ?? null,
      failure: this.failure(),
      discardedLines: this.discarded,
    };
  }

  onState(listener: (state: InferenceState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 段 tier で待機になるまで待つ。段が違えば止めて起動し直す。busy・cancelling・stopping はその終わりを待つ。 */
  async ensureReady(tier: number): Promise<ReadyResult> {
    for (;;) {
      const s = this.current;
      if (s === 'idle' && this.runningTier === tier) return { ok: true };
      if (s === 'stopped' || s === 'failed') {
        const wait = this.waitReady();
        void this.start(tier);
        return wait;
      }
      if ((s === 'starting' || s === 'hello' || s === 'loading') && this.runningTier === tier) return this.waitReady();
      if (s === 'idle' || s === 'starting' || s === 'hello' || s === 'loading') await this.stop();
      else await this.waitState(['idle', 'stopped', 'failed']);
    }
  }

  /**
   * 段を問わず起動と相手の確かめが済むまで待つ(cpu の要求。詳細設計 §17.3.3)。読み込み中(loading)・busy でも済みとし、
   * 段の載せ替えをしない。止まっていれば tier で起動する。
   */
  async ensureStarted(tier: number): Promise<ReadyResult> {
    for (;;) {
      const s = this.current;
      if (this.conn !== null && (s === 'idle' || s === 'busy' || s === 'cancelling' || s === 'loading')) return { ok: true };
      if (s === 'stopped' || s === 'failed') {
        const wait = this.waitConnected();
        void this.start(tier);
        return wait;
      }
      if (s === 'starting' || s === 'hello') return this.waitConnected();
      await this.waitState(['stopped', 'failed', 'idle', 'loading', 'busy']);
    }
  }

  /** 推論の部品の中の cpu の仕事の間、待機の 10 分の停止を止める。戻りの関数で返す(2 度目は何もしない)。 */
  hold(): () => void {
    this.holds++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.holds--;
    };
  }

  /** 通り道を取らない要求(mesh-open・mesh-part・mesh-close・job-progress・mesh-result・cancel)。状態を変えない。fatal は異常。 */
  private async plain<T>(call: (conn: InferenceConnection) => Promise<ClientResult<T>>): Promise<ClientResult<T>> {
    const conn = this.conn;
    const s = this.current;
    if (conn === null || !(s === 'idle' || s === 'busy' || s === 'cancelling' || s === 'loading')) return NOT_AVAILABLE;
    const gen = this.gen;
    const r = await call(conn);
    if (gen === this.gen && !r.ok && r.error.fatal) this.fail('inferenceResponse');
    return r;
  }

  meshOpen(body: MeshOpenBody): Promise<ClientResult<{ readonly requestId: number }>> {
    return this.plain((conn) => this.deps.client.meshOpen(conn, body, { now: this.now }));
  }

  meshPart(requestId: number, seq: number, bytes: Uint8Array, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<{ readonly received: number }>> {
    return this.plain((conn) => this.deps.client.meshPart(conn, requestId, seq, bytes, { now: this.now }, kind));
  }

  meshClose(body: MeshCloseBody, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<{ readonly started: true }>> {
    return this.plain((conn) => this.deps.client.meshClose(conn, body, { now: this.now }, kind));
  }

  jobProgress(requestId: number): Promise<ClientResult<JobProgressValue>> {
    return this.plain((conn) => this.deps.client.jobProgress(conn, requestId, { now: this.now }));
  }

  meshResult(requestId: number, seq: number, kind: MeshInputKind = 'meshBuild'): Promise<ClientResult<Uint8Array>> {
    return this.plain((conn) => this.deps.client.meshResult(conn, requestId, seq, { now: this.now }, kind));
  }

  /** 部材の当てはめの書き出し(cpu の要求。通り道を取らず、状態を変えない。詳細設計 §18.3.4)。 */
  bimExport(body: BimExportBody): Promise<ClientResult<BimExportClientValue>> {
    return this.plain((conn) => this.deps.client.bimExport(conn, body, { now: this.now }));
  }

  /** 通り道を取らない取り消し(cpu の要求)。応答を待たずに返る。 */
  cancelPlain(requestId: number): void {
    void this.plain((conn) => this.deps.client.cancel(conn, requestId, { now: this.now }));
  }

  /** 深度推定(gpu の通り道。切り出しと同じく idle のときだけ送る)。 */
  async panoDepth(body: PanoDepthBody): Promise<ClientResult<PanoDepthClientValue>> {
    const conn = this.conn;
    if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.enterBusy(body.requestId);
    const r = await this.deps.client.panoDepth(conn, body, { now: this.now });
    this.afterRequest(gen, r);
    return r;
  }

  /** 見比べの指摘(gpu の通り道)。 */
  async meshCompare(body: MeshCompareBody): Promise<ClientResult<MeshCompareClientValue>> {
    const conn = this.conn;
    if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.enterBusy(body.requestId);
    const r = await this.deps.client.meshCompare(conn, body, { now: this.now });
    this.afterRequest(gen, r);
    return r;
  }

  /** 切り出し。idle のときだけ送る(他は送らずに network の失敗)。 */
  async segment(body: SegmentRequestBody, signal?: AbortSignal): Promise<ClientResult<SegmentValue>> {
    const conn = this.conn;
    if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.enterBusy(body.requestId);
    const r = await this.deps.client.segment(conn, body, { now: this.now, ...(signal === undefined ? {} : { signal }) });
    this.cancelAfterTimeout(gen, conn, body.requestId, r);
    this.afterRequest(gen, r);
    return r;
  }

  /** 語の訳。idle のときだけ送る。 */
  async translate(text: string): Promise<ClientResult<{ readonly phrase: string }>> {
    const conn = this.conn;
    if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.enterBusy(null);
    const r = await this.deps.client.translate(conn, text, { now: this.now });
    this.afterRequest(gen, r);
    return r;
  }

  /** プレートを探す(§16.4.2)。gpu の通り道で、idle のときだけ送る。 */
  async plateDetect(body: PlateDetectRequestBody, signal?: AbortSignal): Promise<ClientResult<PlateDetectResponse>> {
    const conn = this.conn;
    if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.enterBusy(body.requestId);
    const r = await this.deps.client.plateDetect(conn, body, { now: this.now, ...(signal === undefined ? {} : { signal }) });
    this.cancelAfterTimeout(gen, conn, body.requestId, r);
    this.afterRequest(gen, r);
    return r;
  }

  /**
   * 文字を読む(§16.4.2)。vlm は gpu の通り道で idle のときだけ送り busy にする。
   * ocr は cpu の通り道で、相手が確かめ済み(idle・busy・cancelling)なら gpu の要求と並べて送り、状態を変えない(1 つずつ)。
   */
  async readText(body: ReadTextRequestBody): Promise<ClientResult<ReadTextResponse>> {
    const conn = this.conn;
    if (body.reader === 'vlm') {
      if (this.current !== 'idle' || conn === null) return NOT_AVAILABLE;
      const gen = this.gen;
      this.enterBusy(body.requestId);
      const r = await this.deps.client.readText(conn, body, { now: this.now });
      this.cancelAfterTimeout(gen, conn, body.requestId, r);
      this.afterRequest(gen, r);
      return r;
    }
    if (!SHARED_READY.has(this.current) || conn === null || this.sideRequestId !== null) return NOT_AVAILABLE;
    const gen = this.gen;
    this.sideRequestId = body.requestId;
    const r = await this.deps.client.readText(conn, body, { now: this.now });
    if (gen !== this.gen) return r;
    this.sideRequestId = null;
    if (!this.sideCancelSent) this.cancelAfterTimeout(gen, conn, body.requestId, r, true);
    this.sideCancelSent = false;
    // 署名・形の不正は gpu の要求と同じく異常にする。
    if (!r.ok && r.error.fatal) this.fail('inferenceResponse');
    return r;
  }

  /**
   * main の時間の上限で諦めた要求は、推論の部品が通り道を持ち続けて次の要求が 409 になるので /v1/cancel を送る(応答は待たない)。
   * 取り消し(cancelling)で既に送っていれば送らない。
   */
  private cancelAfterTimeout(gen: number, conn: InferenceConnection, requestId: number, r: ClientResult<unknown>, side = false): void {
    if (r.ok || r.error.kind !== 'timeout' || gen !== this.gen || (!side && this.current === 'cancelling')) return;
    void this.deps.client.cancel(conn, requestId, { now: this.now });
  }

  /** cpu の通り道の準備: 段 tier の相手が確かめ済みなら待たずに通し、他は ensureReady と同じ。 */
  async ensureShared(tier: number): Promise<ReadyResult> {
    if (SHARED_READY.has(this.current) && this.conn !== null && this.runningTier === tier) return { ok: true };
    return this.ensureReady(tier);
  }

  /** 送った切り出しの取り消し。cancelling へ入り、10 秒で cancelled が来なければ停止の順へ進む(§15.3.3)。応答を待たずに返る。 */
  cancel(requestId: number): void {
    const conn = this.conn;
    // cpu の通り道の要求は POST /v1/cancel だけを送る(推論の部品が OCR の子を止める。§16.4.2)。状態は変えない。
    if (conn !== null && this.sideRequestId === requestId) {
      this.sideCancelSent = true;
      void this.deps.client.cancel(conn, requestId, { now: this.now });
      return;
    }
    if (this.current !== 'busy' || this.busyRequestId !== requestId || conn === null) return;
    const gen = this.gen;
    this.setState('cancelling');
    this.arm(CANCEL_LIMIT_MS, () => void this.stop());
    void this.deps.client.cancel(conn, requestId, { now: this.now }).then((r) => {
      if (gen === this.gen && !r.ok && r.error.fatal && this.current === 'cancelling') this.fail('inferenceResponse');
    });
  }

  /** 停止の順(§15.3.3)。stopped か failed になれば解ける。 */
  async stop(): Promise<void> {
    const s = this.current;
    if (s === 'stopped' || s === 'failed') return;
    if (s !== 'stopping') this.beginStopping();
    await this.waitState(['stopped', 'failed']);
  }

  /** 段の変更・記録の読み直し・導入のジョブの前(§15.3.1)。busy・cancelling なら実行の後に止める。 */
  async stopWhenIdle(): Promise<void> {
    const s = this.current;
    if (s === 'busy' || s === 'cancelling') {
      this.pendingStop = true;
      await this.waitState(['stopped', 'failed']);
      return;
    }
    await this.stop();
  }

  // ---- 遷移 ----

  private setState(next: InferenceState): void {
    this.disarm();
    this.current = next;
    for (const l of [...this.listeners]) l(next);
  }

  private arm(ms: number, fn: () => void): void {
    this.disarm();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      fn();
    }, ms);
  }

  private disarm(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private waitState(states: readonly InferenceState[]): Promise<void> {
    if (states.includes(this.current)) return Promise.resolve();
    return new Promise((resolve) => {
      const off = this.onState((s) => {
        if (states.includes(s)) {
          off();
          resolve();
        }
      });
    });
  }

  /** 相手の確かめが済む(loading・idle・busy)まで待つ。 */
  private waitConnected(): Promise<ReadyResult> {
    return new Promise((resolve) => {
      const off = this.onState((s) => {
        if (s === 'idle' || s === 'loading' || s === 'busy') {
          off();
          resolve({ ok: true });
        } else if (s === 'failed') {
          off();
          resolve({ ok: false, reason: this.failureReason ?? 'startFailed' });
        } else if (s === 'stopped' || s === 'stopping') {
          off();
          resolve({ ok: false, reason: 'startFailed' });
        }
      });
    });
  }

  private waitReady(): Promise<ReadyResult> {
    return new Promise((resolve) => {
      const off = this.onState((s) => {
        if (s === 'idle') {
          off();
          resolve({ ok: true });
        } else if (s === 'failed') {
          off();
          resolve({ ok: false, reason: this.failureReason ?? 'startFailed' });
        } else if (s === 'stopped' || s === 'stopping') {
          off();
          resolve({ ok: false, reason: 'startFailed' });
        }
      });
    });
  }

  /** 異常へ入る。子を必ず終わらせ、標準入力を閉じ、時計を残さない。 */
  private fail(reason: AiStopReason): void {
    if (this.current === 'failed' || this.current === 'stopped') return;
    this.failureReason = reason;
    this.gen++;
    this.conn = null;
    this.busyRequestId = null;
    this.sideRequestId = null;
    this.pendingStop = false;
    this.setState('failed');
    const entry = this.entry;
    if (entry !== null) {
      entry.child.stdin?.end();
      if (!entry.exited) void this.kill(entry);
    }
  }

  private enterBusy(requestId: number | null): void {
    this.busyRequestId = requestId;
    this.busyMisses = 0;
    this.healthInFlight = false;
    this.setState('busy');
    this.armBusyPoll();
  }

  private armBusyPoll(): void {
    const gen = this.gen;
    this.arm(BUSY_POLL_MS, () => {
      if (gen !== this.gen || this.current !== 'busy') return;
      this.armBusyPoll();
      void this.busyHealth(gen);
    });
  }

  private async busyHealth(gen: number): Promise<void> {
    const conn = this.conn;
    if (this.healthInFlight || conn === null) return;
    this.healthInFlight = true;
    const r = await this.deps.client.health(conn, { now: this.now });
    this.healthInFlight = false;
    if (gen !== this.gen || this.current !== 'busy') return;
    if (r.ok || (r.error.kind !== 'timeout' && r.error.kind !== 'network' && !r.error.fatal)) {
      this.busyMisses = 0;
      return;
    }
    if (r.error.fatal) {
      this.fail('inferenceResponse');
      return;
    }
    this.busyMisses++;
    if (this.busyMisses >= BUSY_MISSES) this.fail('inferenceDown');
  }

  /** 切り出し・訳の応答の後。fatal は異常、503 loading は読み込みへ戻る、他は待機(止める予定があれば止める)。 */
  private afterRequest(gen: number, r: ClientResult<unknown>): void {
    if (gen !== this.gen || (this.current !== 'busy' && this.current !== 'cancelling')) return;
    this.busyRequestId = null;
    if (!r.ok && r.error.fatal) {
      this.fail('inferenceResponse');
      return;
    }
    if (this.pendingStop) {
      this.pendingStop = false;
      this.beginStopping();
      return;
    }
    if (!r.ok && r.error.kind === 'loading') {
      this.enterLoading();
      return;
    }
    this.enterIdle();
  }

  private enterIdle(): void {
    this.setState('idle');
    this.armIdle();
  }

  /** 待機の 10 分で止める。cpu の仕事が続いていれば止めずに数え直す。 */
  private armIdle(): void {
    this.arm(IDLE_LIMIT_MS, () => {
      if (this.holds > 0 && this.current === 'idle') this.armIdle();
      else void this.stop();
    });
  }

  private enterLoading(): void {
    this.loadingSince = this.now();
    this.setState('loading');
    this.armLoadingPoll();
  }

  private armLoadingPoll(): void {
    const gen = this.gen;
    this.arm(LOADING_POLL_MS, () => void this.loadingHealth(gen));
  }

  private async loadingHealth(gen: number): Promise<void> {
    const conn = this.conn;
    if (gen !== this.gen || this.current !== 'loading' || conn === null) return;
    const r = await this.deps.client.health(conn, { now: this.now });
    if (gen !== this.gen || this.current !== 'loading') return;
    // busy は読み込みの後に cpu の通り道が使われている(読み込み済み)とみなす(§17.3.3)。
    if (r.ok && (r.value.state === 'idle' || r.value.state === 'busy')) {
      if (this.pendingStop) {
        this.pendingStop = false;
        this.beginStopping();
      } else this.enterIdle();
      return;
    }
    if (r.ok && r.value.state !== 'loading') {
      this.fail('startFailed');
      return;
    }
    if (!r.ok && r.error.fatal) {
      this.fail('inferenceResponse');
      return;
    }
    if (this.now() - this.loadingSince >= LOADING_LIMIT_MS) {
      this.fail('startFailed');
      return;
    }
    this.armLoadingPoll();
  }

  private beginStopping(): void {
    const entry = this.entry;
    const conn = this.conn;
    const prev = this.current;
    this.gen++;
    this.conn = null;
    this.busyRequestId = null;
    this.sideRequestId = null;
    this.pendingStop = false;
    this.setState('stopping');
    if (entry === null || entry.exited) {
      this.setState('stopped');
      return;
    }
    // 相手を確かめる前(starting・hello)は shutdown を送らずに終わらせる。
    if (conn === null || prev === 'starting' || prev === 'hello') {
      void this.kill(entry);
      return;
    }
    void this.deps.client.shutdown(conn, { now: this.now });
    this.arm(STOP_WAIT_MS, () => {
      if (this.current === 'stopping' && this.entry === entry && !entry.exited) void this.kill(entry);
    });
  }

  /** プロセスの木を終わらせる。Windows の直接の形は taskkill /T /F /PID、WSL2 の形と他は子へ kill。 */
  private async kill(entry: ChildEntry): Promise<void> {
    const pid = entry.child.pid;
    if (entry.form === 'native' && this.deps.platform === 'win32' && pid !== undefined) {
      await this.deps.run('taskkill.exe', ['/T', '/F', '/PID', String(pid)], { timeoutMs: STOP_WAIT_MS });
      return;
    }
    entry.child.kill('SIGKILL');
  }

  private onExit(entry: ChildEntry): void {
    if (entry.exited) return;
    entry.markExited();
    if (this.entry !== entry) return;
    entry.child.stdin?.end();
    const s = this.current;
    if (s === 'stopping') {
      void entry.done.then(() => {
        if (this.current === 'stopping' && this.entry === entry) this.setState('stopped');
      });
      return;
    }
    if (s === 'failed' || s === 'stopped') return;
    this.fail(s === 'starting' || s === 'hello' || s === 'loading' ? 'startFailed' : 'inferenceDown');
  }

  // ---- 起動 ----

  private async start(tier: number): Promise<void> {
    const gen = ++this.gen;
    this.failureReason = null;
    this.pendingStop = false;
    this.conn = null;
    this.ready = null;
    this.runningTier = tier;
    this.setState('starting');
    // 前の子の終わりと片付け(WSL2 の残りの片付けが新しい子を止めないように)を待つ。
    const prev = this.entry;
    if (prev !== null && !prev.exited) await Promise.race([prev.done, new Promise((r) => setTimeout(r, STOP_WAIT_MS))]);
    else if (prev !== null) await prev.done;
    if (gen !== this.gen) return;
    const plan = this.deps.plan();
    if (plan === null || !isInferenceVersion(plan.version) || (plan.form === 'native' && plan.sidecar === null)) {
      this.fail('startFailed');
      return;
    }
    this.runningForm = plan.form;
    const readyLine = plan.form === 'wsl' ? await this.startWsl(plan, tier, gen) : await this.startNative(plan, tier, gen);
    if (readyLine === null || gen !== this.gen) return;
    await this.hello(plan, readyLine, gen);
  }

  private async startNative(plan: LaunchPlan, tier: number, gen: number): Promise<ReadyLine | null> {
    const sidecar = plan.sidecar;
    if (sidecar === null) return null;
    const ready = await this.spawnServe(plan, sidecar.command, [...sidecar.args, 'serve', '--tier', String(tier)], gen);
    if (ready === null || gen !== this.gen) return null;
    const passed = await this.withTimer(this.deps.listenDirect(ready.port, ready.pid).catch(() => false), LISTEN_CHECK_MS, gen);
    if (gen !== this.gen) return null;
    if (passed !== true) {
      this.fail('startFailed');
      return null;
    }
    return ready;
  }

  private async startWsl(plan: LaunchPlan, tier: number, gen: number): Promise<ReadyLine | null> {
    const modeCmd = networkingModeCommand(plan.wslExe);
    const modeRun = await this.runWsl(modeCmd);
    if (gen !== this.gen) return null;
    const mode = parseNetworkingMode(modeRun.code, modeRun.stdout);
    if (mode === null) {
      this.fail('wslNetwork');
      return null;
    }
    const serve = serveCommand(plan.version, tier, plan.wslExe);
    if (serve === null) {
      this.fail('startFailed');
      return null;
    }
    for (let attempt = 1; attempt <= PORT_ATTEMPTS; attempt++) {
      const ready = await this.spawnServe(plan, serve.command, serve.args, gen);
      if (ready === null || gen !== this.gen) return null;
      const inner = checkListenCommand(ready.port, plan.wslExe);
      const innerRun = inner === null ? null : await this.runWsl(inner);
      if (gen !== this.gen) return null;
      if (innerRun === null || !parseCheckListen(innerRun.code, innerRun.stdout, ready.port)) {
        this.fail('startFailed');
        return null;
      }
      const entry = this.entry;
      const outer = await waitOuterListen(mode, ready.port, {
        read: (port) => this.deps.listenWindows(port).catch(() => null),
        sleep: (ms) => new Promise((r) => this.arm(ms, () => r(undefined))),
        now: this.now,
        cancelled: () => gen !== this.gen || this.entry !== entry || entry?.exited === true,
      });
      if (gen !== this.gen) return null;
      if (outer === 'ok') return ready;
      if (outer === 'bad' || attempt === PORT_ATTEMPTS) {
        this.fail(outer === 'bad' ? 'startFailed' : 'portConflict');
        return null;
      }
      // 他のプロセスの待ち受け: 子を止めて段 2 からやり直す(推論の部品は毎回 OS にポートを決めさせる)。
      if (entry !== null) {
        this.entry = null;
        entry.child.stdin?.end();
        if (!entry.exited) await this.kill(entry);
        await entry.done;
        if (gen !== this.gen) return null;
      }
    }
    return null;
  }

  private runWsl(cmd: WslCommand): Promise<RunResult> {
    return this.deps.run(cmd.command, cmd.args, { env: { ...cmd.env }, timeoutMs: LISTEN_CHECK_MS }).catch(() => ({ code: null, stdout: '' }));
  }

  /** p が解けるか ms が過ぎるまで待つ。過ぎれば null。状態の時計を使う。 */
  private withTimer<T>(p: Promise<T>, ms: number, gen: number): Promise<T | null> {
    return new Promise((resolve) => {
      let settled = false;
      this.arm(ms, () => {
        if (settled) return;
        settled = true;
        resolve(null);
      });
      void p.then((v) => {
        if (settled) return;
        settled = true;
        if (gen === this.gen) this.disarm();
        resolve(v);
      });
    });
  }

  /** 子を起こし、鍵を標準入力へ書き、準備の行を 30 秒待つ。失敗は failed へ入れて null。 */
  private async spawnServe(plan: LaunchPlan, command: string, args: readonly string[], gen: number): Promise<ReadyLine | null> {
    const key = (this.deps.randomBytes ?? nodeRandomBytes)(32);
    let child: ChildLike;
    try {
      child = this.deps.spawn(command, args, { env: childEnv(plan, this.deps.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    } catch {
      this.fail('startFailed');
      return null;
    }
    let markExited = (): void => undefined;
    const exitedOnce = new Promise<void>((r) => (markExited = r));
    const entry: ChildEntry = {
      child,
      form: plan.form,
      root: plan.root,
      wslExe: plan.wslExe,
      exited: false,
      done: exitedOnce.then(() => this.cleanupAfterExit(plan)),
      markExited: () => {
        entry.exited = true;
        markExited();
      },
    };
    this.entry = entry;
    child.once('exit', () => this.onExit(entry));
    child.once('error', () => this.onExit(entry));
    if (child.pid !== undefined && child.pid > 0) {
      try {
        writeRuntimeRecord(plan.root, { pid: child.pid, form: plan.form, version: plan.version, startedAt: new Date(this.now()).toISOString() });
      } catch {
        // 書けなくても起動は続ける(残りの片付けが効かないだけ)。
      }
    }
    child.stdin?.write(`${key.toString('hex')}\n`);
    const line = await this.withTimer(this.readFirstLine(entry), READY_LINE_MS, gen);
    if (gen !== this.gen || this.entry !== entry) return null;
    const ready = line === null ? null : parseReadyLine(line, this.deps.apiVersion ?? INFERENCE_API_VERSION);
    if (ready === null) {
      this.fail('startFailed');
      return null;
    }
    this.ready = ready;
    this.conn = { port: ready.port, key, offsetMs: 0 };
    return ready;
  }

  /** 標準出力の 1 行目(改行と \r を除く)。256 バイトを超える・子が終わったら null。以後の行と標準エラーは数えて捨てる。 */
  private readFirstLine(entry: ChildEntry): Promise<Buffer | null> {
    return new Promise((resolve) => {
      let buf = Buffer.alloc(0);
      let first = true;
      const countLines = (chunk: Buffer): void => {
        for (const b of chunk) if (b === 0x0a) this.discarded++;
      };
      entry.child.stdout?.on('data', (chunk: Buffer) => {
        if (!first) {
          countLines(chunk);
          return;
        }
        buf = Buffer.concat([buf, chunk]);
        const nl = buf.indexOf(0x0a);
        if (nl < 0) {
          if (buf.byteLength > READY_LINE_MAX + 1) {
            first = false;
            resolve(null);
          }
          return;
        }
        first = false;
        let line = buf.subarray(0, nl);
        if (line[line.byteLength - 1] === 0x0d) line = line.subarray(0, line.byteLength - 1);
        countLines(buf.subarray(nl + 1));
        resolve(Buffer.from(line));
      });
      entry.child.stderr?.on('data', countLines);
      void entry.done.then(() => {
        if (first) {
          first = false;
          resolve(null);
        }
      });
    });
  }

  private async cleanupAfterExit(plan: LaunchPlan): Promise<void> {
    try {
      removeRuntimeRecord(plan.root);
    } catch {
      // 次の起動の残りの片付けに回す。
    }
    if (plan.form === 'wsl') await this.runWsl(stopLeftoverCommand(plan.wslExe));
  }

  private async hello(plan: LaunchPlan, ready: ReadyLine, gen: number): Promise<void> {
    const conn = this.conn;
    if (conn === null) return;
    this.setState('hello');
    const challenge = randomNonce();
    const r = await this.withTimer(this.deps.client.hello(conn, challenge, { now: this.now }), HELLO_MS, gen);
    if (gen !== this.gen) return;
    const v = r?.ok === true ? r.value : null;
    const apiVersion = this.deps.apiVersion ?? INFERENCE_API_VERSION;
    if (v === null || v.port !== ready.port || v.pid !== ready.pid || v.challenge !== challenge || v.form !== plan.form || v.apiVersion !== apiVersion) {
      this.fail('startFailed');
      return;
    }
    this.conn = { ...conn, offsetMs: v.offsetMs };
    this.enterLoading();
  }
}

// ---- 残ったプロセスの片付け(§15.3.3) ----

export interface LeftoverDeps {
  readonly root: string;
  readonly platform: NodeJS.Platform;
  readonly run: RunCommand;
  readonly wslExe: string;
  /** pid の実行ファイルのパス。プロセスが無ければ null。 */
  readonly processPath: (pid: number) => Promise<string | null>;
  /** Windows 以外で pid を終わらせる。 */
  readonly killPid?: (pid: number) => void;
}

/** exe が dir の下にあるか(Windows は大文字小文字を区別しない)。 */
export function isUnder(exe: string, dir: string, platform: NodeJS.Platform): boolean {
  const p = platform === 'win32' ? win32 : posix;
  const norm = (s: string): string => (platform === 'win32' ? s.toLowerCase() : s);
  const rel = p.relative(norm(p.resolve(dir)), norm(p.resolve(exe)));
  return rel !== '' && !rel.startsWith('..') && !p.isAbsolute(rel);
}

/**
 * アプリの起動のとき。runtime.json があれば、その pid のプロセスが在り実行ファイルが導入先の版の環境の下にあるときだけ終わらせる
 * (pid の使い回しで別のプロセスを止めないため)。WSL2 の形は stop-leftover を流す。終えたら runtime.json を消す。
 */
export async function cleanupLeftover(deps: LeftoverDeps): Promise<void> {
  if (!existsSync(inferencePaths(deps.root).runtime)) return;
  try {
    const rec = readRuntimeRecord(deps.root);
    if (rec?.form === 'wsl') {
      const cmd = stopLeftoverCommand(deps.wslExe);
      await deps.run(cmd.command, cmd.args, { env: { ...cmd.env }, timeoutMs: STOP_WAIT_MS });
    } else if (rec !== null) {
      const dir = versionDir(deps.root, rec.version);
      const exe = await deps.processPath(rec.pid).catch(() => null);
      if (dir !== null && exe !== null && isUnder(exe, dir, deps.platform)) {
        if (deps.platform === 'win32') await deps.run('taskkill.exe', ['/T', '/F', '/PID', String(rec.pid)], { timeoutMs: STOP_WAIT_MS });
        else (deps.killPid ?? ((pid: number) => process.kill(pid, 'SIGKILL')))(rec.pid);
      }
    }
  } catch {
    // 片付けの失敗で起動を止めない。
  } finally {
    removeRuntimeRecord(deps.root);
  }
}

/** 既定の processPath。Windows は PowerShell の Get-Process の Path、他は /proc/<pid>/exe。 */
export function defaultProcessPath(platform: NodeJS.Platform, run: RunCommand, readlink: (path: string) => Promise<string>): (pid: number) => Promise<string | null> {
  return async (pid) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return null;
    if (platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path`], { timeoutMs: STOP_WAIT_MS });
      const path = r.stdout.trim();
      return r.code === 0 && path !== '' ? path : null;
    }
    try {
      return await readlink(`/proc/${pid}/exe`);
    } catch {
      return null;
    }
  };
}

// 導入・更新・戻し・取り除きのジョブ(詳細設計 §15.5.3・§15.5.4、機能設計 §14.2.5)と、それを LocalAdmin(詳細設計 §15.17.3)として出す InstallJobs。
// ジョブは同時に 1 つ。子プロセス・OS のファイルの選択・推論の部品の停止は注入で受け、試験では偽と一時フォルダで行う。
// 子の出力は 1 行 4 KiB までの JSON の行だけを読み、画面へは段と進みと理由のコードだけを渡す(原文・パスを載せない)。
// プレートの読み取りの OCR(§16.4.6): manifest に ocr の節があれば、OCR のモデル(kind 'ocr')を同意の列に出し、選んだときだけ
// env の段で版の環境の ocr/.venv を作り、fetch で取り、verifySample で見本のプレートを読み、install.json の ocr を書く。
import { spawn as nodeSpawnRaw } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statfsSync, writeFileSync } from 'node:fs';
import { arch, release, totalmem } from 'node:os';
import { basename, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import type { Dialog } from 'electron';
import {
  AI_INSTALL_REASONS,
  type AiConsentModel,
  type AiInstallDetail,
  type AiInstallOp,
  type AiInstallProgress,
  type AiInstallReason,
  type AiInstallSource,
  type AiInstallStage,
  type AiJob,
  compareInferenceVersions,
} from '../../shared/ai-api.ts';
import type { BundledPackage } from './bundled-package.ts';
import type { ErrorKind } from '../../shared/result.ts';
import type { HfTokenStore } from './hf-token-store.ts';
import { type CheckInput, type CheckResult, type RunLike, checkWslGpu, runInstallCheck } from './install-check.ts';
import {
  type CreatedItem,
  type InstallRecord,
  type InferenceVariant,
  type InstalledOcr,
  type InstalledVersion,
  type JobRecord,
  type MeshSampleVerification,
  type RecordRead,
  type TierVerification,
  ocrInstallState,
  readInstallRecord,
  readJobRecord,
  writeInstallRecord,
  writeJobRecord,
} from './inference-record.ts';
import { INCOMPLETE_MARK, type InferenceForm, WSL_DISTRO, WSL_HOME, inferencePaths, isInferenceVersion, sidecarCommand, sidecarPythonPath, toWslPath, versionDir } from './inference-paths.ts';
import { INFERENCE_API_VERSION, MANIFEST_FILE, type Manifest, type ManifestModel, ocrModels, readManifest } from './manifest.ts';
import type { AdminInfo, LocalAdmin } from './provider/inference-provider.ts';
import { type PyenvRun, createVenv } from '../python-env/pyenv-builder.ts';
import { DetailThrottle, InstallDetailReader, installToolOf, startDetail } from './install-detail.ts';
import { InstallLog, listInstallLogs } from './install-log.ts';

/** 取得する子へ写すプロキシの変数(§15.5.3)。 */
export const PROXY_ENV_NAMES = ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy'] as const;

/** 子の出力の 1 行の上限(§15.5.3)。 */
export const CHILD_LINE_MAX = 4096;
// CPU のみの形の配布物は site-vantage-inference-cpu-<版>.zip(詳細設計 §17.7.12)。
const PACKAGE_NAME_RE = /^site-vantage-inference-(?:cpu-)?(\d{1,4}\.\d{1,4}\.\d{1,4})\.zip$/;

/** 子プロセスの口(ChildProcess の部分。実物はそのまま満たす)。 */
export interface ChildLike {
  readonly pid?: number | undefined;
  readonly stdin: Pick<Writable, 'write' | 'end' | 'on'> | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  once(event: 'close', listener: (code: number | null) => void): unknown;
  once(event: 'error', listener: (error: Error) => void): unknown;
}

export interface SpawnOptionsLike {
  readonly cwd?: string;
  readonly env: NodeJS.ProcessEnv;
  readonly stdio: ['pipe', 'pipe', 'pipe'];
  readonly windowsHide: true;
  readonly shell: false;
}

/** child_process.spawn の形。引数は配列で、シェルを通さない。 */
export type SpawnLike = (command: string, args: readonly string[], options: SpawnOptionsLike) => ChildLike;

/** 実物の spawn。 */
export const nodeSpawn: SpawnLike = (command, args, options) => nodeSpawnRaw(command, [...args], options);

/** 子の JSON の行(§15.5.3)。 */
export type ChildEvent =
  | { readonly event: 'progress'; readonly done: number; readonly total: number }
  | { readonly event: 'result'; readonly value: Readonly<Record<string, unknown>> }
  | { readonly event: 'error'; readonly kind: string };

/** 導入の口の失敗。kind は Result の種別(aborted・busy・invalidArgument・inference)、reason は導入の理由のコード。 */
export class InstallJobError extends Error {
  readonly kind: ErrorKind;
  readonly reason: AiInstallReason | undefined;
  constructor(kind: ErrorKind, reason?: AiInstallReason) {
    super(reason === undefined ? kind : `${kind}:${reason}`);
    this.kind = kind;
    this.reason = reason;
  }
}

/** 段の中の失敗(理由のコードだけを持つ)。 */
class StageFail extends Error {
  readonly reason: AiInstallReason;
  constructor(reason: AiInstallReason) {
    super(reason);
    this.reason = reason;
  }
}

export interface InstallJobDeps {
  /** 導入先の置き場(inference-paths.ts の inferenceRoot)。 */
  readonly root: string;
  readonly tokens: Pick<HfTokenStore, 'get' | 'set' | 'clear' | 'saved'>;
  /** 既定は nodeSpawn。 */
  readonly spawn?: SpawnLike;
  /** OS のファイルの選択。取りやめたら null。 */
  readonly selectPackage: () => Promise<string | null>;
  /** exe に同梱の配布物(§15.5.6)。呼ぶたびに見る。無ければ null。省くと同梱なし。 */
  readonly bundled?: () => BundledPackage | null;
  /** 推論の部品を止め、stopped か failed になるまで待つ(§15.3.1)。 */
  readonly stopInference: () => Promise<void>;
  /** install.json を書き換えた・消したとき(調べの流し直しに使う)。 */
  readonly onRecordChanged?: () => void;
  /** 導入の前の点検。既定は install-check.ts の runInstallCheck を OS の値で流す。 */
  readonly check?: (input: CheckInput) => Promise<CheckResult>;
  readonly platform?: NodeJS.Platform;
  readonly system32?: string;
  /** 子の環境の元(許した変数だけを写す)。既定は process.env。 */
  readonly env?: NodeJS.ProcessEnv;
  /** SITE_VANTAGE_TEST_INFERENCE_COMMAND を確かめた配列(§15.11)。 */
  readonly testCommand?: readonly string[] | null;
  /** 流す uv。main.ts が python-env/pyenv-paths.ts の uvCommand(同梱 → PATH)で決めて渡す。省くと PATH の uv。 */
  readonly uvCommand?: string;
  readonly now?: () => Date;
  /** ファイル・フォルダを消す(既定は rmSync の recursive・force)。投げたら消せなかったものとして次に回す。 */
  readonly rm?: (path: string) => void;
  /** Windows 以外で子を終わらせる(既定は SIGKILL)。 */
  readonly killPid?: (pid: number) => void;
}

/** OS のファイルの選択(dialog.showOpenDialog)から selectPackage を作る。 */
export function selectPackageWith(dialog: Pick<Dialog, 'showOpenDialog'>): () => Promise<string | null> {
  return async () => {
    const r = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'SiteVantage inference', extensions: ['zip'] }] });
    return r.canceled ? null : (r.filePaths[0] ?? null);
  };
}

/** 標準出力・標準エラーの行の読み。4 KiB を超えた行は終わりまで捨てる。splitCr なら \r でも区切る(curl の進み。§15.5.8)。 */
class LineReader {
  readonly #onLine: (line: string) => void;
  readonly #splitCr: boolean;
  #parts: Buffer[] = [];
  #length = 0;
  #over = false;
  constructor(onLine: (line: string) => void, splitCr = false) {
    this.#onLine = onLine;
    this.#splitCr = splitCr;
  }
  push(chunk: Buffer): void {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0x0a && !(this.#splitCr && chunk[i] === 0x0d)) continue;
      this.#append(chunk.subarray(start, i));
      this.#flush();
      start = i + 1;
    }
    this.#append(chunk.subarray(start));
  }
  end(): void {
    if (this.#length > 0 || this.#over) this.#flush();
  }
  #append(part: Buffer): void {
    if (this.#over || part.length === 0) return;
    // 改行の前の \r の 1 バイトを許す。
    if (this.#length + part.length > CHILD_LINE_MAX + 1) {
      this.#over = true;
      this.#parts = [];
      return;
    }
    this.#parts.push(part);
    this.#length += part.length;
  }
  #flush(): void {
    if (!this.#over) {
      let line = Buffer.concat(this.#parts);
      if (line.at(-1) === 0x0d) line = line.subarray(0, -1);
      if (line.length <= CHILD_LINE_MAX) this.#onLine(line.toString('utf8'));
    }
    this.#parts = [];
    this.#length = 0;
    this.#over = false;
  }
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** 1 行を子の事象として読む。他の行は null(捨てる)。 */
export function parseChildLine(line: string): ChildEvent | null {
  let v: unknown;
  try {
    v = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isPlain(v)) return null;
  if (v['event'] === 'progress') return isCount(v['done']) && isCount(v['total']) && v['done'] <= v['total'] ? { event: 'progress', done: v['done'], total: v['total'] } : null;
  if (v['event'] === 'result') return { event: 'result', value: v };
  if (v['event'] === 'error') return typeof v['kind'] === 'string' && /^[A-Za-z]{1,32}$/.test(v['kind']) ? { event: 'error', kind: v['kind'] } : null;
  return null;
}

/** 子の error の kind を画面へ渡す理由のコードにする(知らない kind は段の既定の理由)。kinds は子の種別を理由へ写す表(§15.5.9)。 */
const reasonOf = (kind: string | null, fallback: AiInstallReason, kinds: Readonly<Record<string, AiInstallReason>> = {}): AiInstallReason =>
  kind === null ? fallback : Object.hasOwn(kinds, kind) ? kinds[kind]! : (AI_INSTALL_REASONS as readonly string[]).includes(kind) ? (kind as AiInstallReason) : fallback;

/** 形の確かめ(verify env)の失敗の種別 → 画面の理由(詳細設計 §15.5.9)。 */
export const VERIFY_ENV_REASONS: Readonly<Record<string, AiInstallReason>> = {
  torch: 'verifyTorch',
  cuda: 'verifyCuda',
  sam: 'verifySam',
  llamaMissing: 'verifyLlamaMissing',
  llamaTag: 'verifyLlamaTag',
  llamaCuda: 'verifyLlamaCuda',
  meshDeps: 'verifyOpen3d',
};

/** 形の確かめ(verify env)の種別を理由にする。知らない種別は verifyFailed。 */
export const verifyEnvReason = (kind: string | null): AiInstallReason => reasonOf(kind, 'verifyFailed', VERIFY_ENV_REASONS);

/** 版の環境の manifest.json の variant を cpu に書き換える(GPU の配布物を CPU のみの形で入れるとき。§17.7.12)。files に manifest.json 自身は入らないのでハッシュは変わらない。 */
export function markCpuVariant(dir: string): void {
  const path = join(dir, MANIFEST_FILE);
  const value = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  if (value['variant'] === 'cpu') return;
  writeFileSync(path, `${JSON.stringify({ ...value, variant: 'cpu' }, null, 2)}\n`);
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** フォルダの中のファイルの相対パス('/' 区切り)。シンボリックリンクとファイルでないものは extra に数える。 */
function listFiles(dir: string, prefix = '', out: { files: string[]; extra: number } = { files: [], extra: 0 }): { files: string[]; extra: number } {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === '' ? e.name : `${prefix}/${e.name}`;
    if (e.isSymbolicLink()) out.extra++;
    else if (e.isDirectory()) listFiles(join(dir, e.name), rel, out);
    else if (e.isFile()) out.files.push(rel);
    else out.extra++;
  }
  return out;
}

/** 展開した中身が manifest の files と完全に合うか(余分・欠け・不一致が 1 つでもあれば偽)。 */
export async function verifyPackageFiles(dir: string, files: Readonly<Record<string, string>>, onFile?: (done: number, total: number) => void): Promise<boolean> {
  let listed: { files: string[]; extra: number };
  try {
    listed = listFiles(dir);
  } catch {
    return false;
  }
  const present = listed.files.filter((f) => f !== MANIFEST_FILE && f !== INCOMPLETE_MARK);
  const expected = Object.keys(files);
  if (listed.extra > 0 || present.length !== expected.length || present.some((f) => !Object.hasOwn(files, f))) return false;
  let done = 0;
  for (const f of expected) {
    try {
      if ((await sha256File(join(dir, ...f.split('/')))) !== files[f]) return false;
    } catch {
      return false;
    }
    onFile?.(++done, expected.length);
  }
  return true;
}

/** Hugging Face のキャッシュ(HF_HOME=models)の中のそのリポジトリの置き場。 */
export const hfRepoCacheDir = (modelsDir: string, repo: string): string => join(modelsDir, 'hub', `models--${repo.replace('/', '--')}`);

const toConsentModel = (m: ManifestModel): AiConsentModel => ({ id: m.id, licenseName: m.licenseName, licenseUrl: m.licenseUrl, gated: m.gated, sizeBytes: m.sizeBytes });

type Answer =
  | { readonly kind: 'askWsl' }
  | { readonly kind: 'askCpu' }
  | { readonly kind: 'askOlder' }
  | { readonly kind: 'consent'; readonly ids: readonly string[]; readonly agreed: boolean };

interface Running {
  readonly op: AiInstallOp;
  stage: AiInstallStage;
  aborted: boolean;
  /** record の段に入ったら中止を受けない。 */
  committed: boolean;
  child: ChildLike | null;
  waiting: { readonly kind: Answer['kind']; readonly offered: readonly string[]; readonly resolve: (a: Answer) => void; readonly reject: (e: Error) => void } | null;
  job: JobRecord | null;
  /** 最後に送った段の進み(細かい進みに添える。§15.5.8)。 */
  done: number;
  total: number;
  /** 導入のログ(開けなければ null)と、最後に書いた段の行。 */
  log: InstallLog | null;
  loggedStage: string | null;
}

/** 導入の管理(LocalAdmin)の local の実装。 */
export class InstallJobs implements LocalAdmin {
  readonly #deps: InstallJobDeps;
  readonly #paths: ReturnType<typeof inferencePaths>;
  readonly #platform: NodeJS.Platform;
  readonly #system32: string;
  readonly #env: NodeJS.ProcessEnv;
  readonly #now: () => Date;
  readonly #rm: (path: string) => void;
  readonly #spawn: SpawnLike;
  readonly #uv: string;
  readonly #changed = new Set<() => void>();
  readonly #progress = new Set<(p: AiInstallProgress) => void>();
  #record: RecordRead;
  #running: Running | null = null;
  /** このアプリの起動の中で最後に書いた導入のログ(§15.5.8)。 */
  #lastLog: string | null = null;

  constructor(deps: InstallJobDeps) {
    this.#deps = deps;
    this.#paths = inferencePaths(deps.root);
    this.#platform = deps.platform ?? process.platform;
    this.#env = deps.env ?? process.env;
    this.#system32 = deps.system32 ?? join(this.#env['SystemRoot'] ?? 'C:\\Windows', 'System32');
    this.#now = deps.now ?? (() => new Date());
    this.#spawn = deps.spawn ?? nodeSpawn;
    this.#rm = deps.rm ?? ((path) => rmSync(path, { recursive: true, force: true }));
    this.#uv = deps.uvCommand ?? 'uv';
    this.#record = readInstallRecord(deps.root);
  }

  // ---- LocalAdmin ----

  info(): AdminInfo {
    const r = this.#record;
    const job: AiJob | null = this.#running === null ? null : { op: this.#running.op, stage: this.#running.stage };
    return {
      installed: r.state !== 'missing',
      version: r.state === 'ok' ? r.record.current.version : null,
      tokenSaved: this.#deps.tokens.saved,
      job,
      // 記録の形(記録が無い・読めなければ gpu。詳細設計 §17.7.12)。
      variant: r.state === 'ok' ? r.record.current.variant : 'gpu',
      bundledVersion: this.#bundled()?.version ?? null,
    };
  }

  /** 今の記録(判定の入力)。 */
  record(): RecordRead {
    return this.#record;
  }

  /** プレートの読み取りの OCR の導入の状態(AiStatus.plates.ocr の元。§16.4.6)。 */
  ocrState(): { readonly installed: boolean; readonly version: string | null } {
    return ocrInstallState(this.#record);
  }

  onChanged(listener: () => void): () => void {
    this.#changed.add(listener);
    return () => void this.#changed.delete(listener);
  }

  onProgress(listener: (progress: AiInstallProgress) => void): () => void {
    this.#progress.add(listener);
    return () => void this.#progress.delete(listener);
  }

  async install(op: AiInstallOp, source: AiInstallSource = 'file'): Promise<void> {
    if (op === 'continueWsl' || op === 'continueCpu' || op === 'continueOlder') {
      const kind = op === 'continueWsl' ? 'askWsl' : op === 'continueCpu' ? 'askCpu' : 'askOlder';
      const w = this.#running?.waiting;
      if (w?.kind !== kind) throw new InstallJobError('invalidArgument');
      w.resolve({ kind });
      return;
    }
    if (this.#running !== null) throw new InstallJobError('busy');
    // 同梱の配布物が無い bundled はジョブを始めない(§15.5.3)。
    const bundled = source === 'bundled' ? this.#bundled() : null;
    if (source === 'bundled' && bundled === null) throw new InstallJobError('invalidArgument');
    const record = this.#record;
    if (op === 'install' && record.state !== 'missing') throw new InstallJobError('invalidArgument');
    if ((op === 'update' || op === 'rollback') && record.state !== 'ok') throw new InstallJobError('invalidArgument');
    if (op === 'rollback' && record.state === 'ok' && record.record.previous === null) throw new InstallJobError('invalidArgument');
    const run: Running = {
      op,
      stage: op === 'install' || op === 'update' ? 'select' : op === 'rollback' ? 'record' : 'cleanup',
      aborted: false,
      committed: false,
      child: null,
      waiting: null,
      job: null,
      done: 0,
      total: 1,
      log: InstallLog.open(join(this.#deps.root, 'logs'), { now: this.#now }),
      loggedStage: null,
    };
    if (run.log !== null) this.#lastLog = run.log.path;
    run.log?.write('job', `${op} source=${source}`);
    this.#running = run;
    this.#notify();
    let failure: AiInstallReason | null = null;
    try {
      if (op === 'install' || op === 'update') await this.#installOrUpdate(run, op, bundled);
      else if (op === 'rollback') await this.#rollback(run);
      else await this.#remove(run);
    } catch (error) {
      if (error instanceof InstallJobError) {
        // ファイルの選択の取りやめ。失敗の知らせは出さず、片付けだけを流す。
        this.#emit(run, 'cleanup', 0, 1);
        await this.#cleanupNow();
        this.#finish();
        throw error;
      }
      failure = run.aborted ? 'cancelled' : error instanceof StageFail ? error.reason : 'envFailed';
    }
    if (failure === null) {
      this.#finish();
      return;
    }
    const failedStage = run.stage;
    run.log?.write('fail', `stage=${failedStage} reason=${failure}`);
    run.child = null;
    this.#emit(run, 'cleanup', 0, 1);
    await this.#cleanupNow();
    this.#emitProgress({ stage: failedStage, done: 0, total: 1, failure });
    this.#finish();
    throw new InstallJobError(failure === 'cancelled' ? 'aborted' : 'inference', failure);
  }

  async consent(modelIds: readonly string[], agreed: boolean): Promise<void> {
    const w = this.#running?.waiting;
    if (w?.kind !== 'consent') throw new InstallJobError('invalidArgument');
    if (new Set(modelIds).size !== modelIds.length || modelIds.some((id) => !w.offered.includes(id))) throw new InstallJobError('invalidArgument');
    w.resolve({ kind: 'consent', ids: [...modelIds], agreed });
  }

  async cancelInstall(): Promise<void> {
    const run = this.#running;
    if (run === null || run.committed || run.aborted) return;
    run.aborted = true;
    const { child, waiting } = run;
    if (waiting !== null) waiting.reject(new StageFail('cancelled'));
    if (child !== null) await this.#killTree(child);
  }

  async tokenSet(token: string): Promise<void> {
    this.#deps.tokens.set(token);
    this.#notify();
  }

  async tokenClear(): Promise<void> {
    this.#deps.tokens.clear();
    this.#notify();
  }

  /** 未完の片付け(§15.5.4)。ジョブの進行中は何もしない(作りかけを消さない)。 */
  async cleanup(): Promise<void> {
    if (this.#running !== null) return;
    await this.#cleanupNow();
  }

  /** 開くべき導入のログ(この起動で最後に書いた物、無ければ logs/ の最も新しい物。無ければ null。§15.5.8)。 */
  installLogPath(): string | null {
    if (this.#lastLog !== null && existsSync(this.#lastLog)) return this.#lastLog;
    const dir = join(this.#deps.root, 'logs');
    const newest = listInstallLogs(dir).at(-1);
    return newest === undefined ? null : join(dir, newest);
  }

  // ---- 段取り ----

  /** 同梱の配布物(依存が無ければ null)。 */
  #bundled(): BundledPackage | null {
    return this.#deps.bundled?.() ?? null;
  }

  /** bundled は源が bundled のときの同梱の配布物(file では null)。 */
  async #installOrUpdate(run: Running, op: 'install' | 'update', bundled: BundledPackage | null): Promise<void> {
    const before = this.#record.state === 'ok' ? this.#record.record : null;
    this.#emit(run, 'select', 0, 1);
    const picked = bundled?.path ?? (await this.#deps.selectPackage());
    if (picked === null) throw new InstallJobError('aborted');
    this.#checkAborted(run);
    const version = PACKAGE_NAME_RE.exec(basename(picked))?.[1];
    if (version === undefined || before?.current.version === version || before?.previous?.version === version) throw new StageFail('manifest');
    // 選んだ配布物が同梱の版より古ければ、展開と job.json の前に続けるかを訊く(§15.5.3)。
    const shipped = bundled === null ? this.#bundled() : null;
    if (shipped !== null && compareInferenceVersions(version, shipped.version) < 0) {
      this.#setStage(run, 'askOlder');
      this.#emitProgress({ stage: 'askOlder', done: 0, total: 1, versions: { picked: version, bundled: shipped.version } });
      await this.#wait(run, 'askOlder', []);
    }
    let form: InferenceForm = before?.current.form ?? 'native';
    await this.#deps.stopInference();
    this.#checkAborted(run);
    mkdirSync(this.#paths.root, { recursive: true });
    run.job = { op, version, form, startedAt: this.#now().toISOString(), created: [] };
    writeJobRecord(this.#deps.root, run.job);

    // extract
    this.#emit(run, 'extract', 0, 1);
    const dir = versionDir(this.#deps.root, version)!;
    this.#addCreated(run, { kind: 'version', version });
    this.#rm(dir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, INCOMPLETE_MARK), '');
    await this.#runOk(run, join(this.#system32, 'tar.exe'), ['-x', '-f', picked, '-C', dir], 'packageHash');

    // hash
    this.#emit(run, 'hash', 0, 1);
    const read = readManifest(join(dir, MANIFEST_FILE));
    if (!read.ok || read.manifest.version !== version || read.manifest.apiVersion !== INFERENCE_API_VERSION) throw new StageFail('manifest');
    const manifest = read.manifest;
    if (!(await verifyPackageFiles(dir, manifest.files, (done, total) => this.#emit(run, 'hash', done, total)))) throw new StageFail('packageHash');
    this.#checkAborted(run);

    // check(GPU を使う形で GPU の行だけが満たされなければ、CPU のみの形の申し出を出して待つ。§17.7.12)
    // OCR のモデルは選んだときだけ取るので、見積もりと needed に入れない(§16.4.6)。CPU のみの形はプレートの読み取りを使えないので OCR を出さない。
    let variant: InferenceVariant = manifest.variant;
    let ocrRows = variant === 'cpu' ? [] : ocrModels(manifest);
    let needed = variant === 'cpu' ? [] : manifest.models.filter((m) => m.kind !== 'ocr' && before?.models[m.id]?.revision !== m.revision);
    this.#emit(run, 'check', 0, 1);
    const required = manifest.disk.env + manifest.disk.temp + needed.reduce((s, m) => s + m.sizeBytes, 0);
    const checked = await this.#check({ form, root: this.#deps.root, requiredDiskBytes: required, variant });
    this.#emitProgress({ stage: 'check', done: 1, total: 1, checks: checked.rows });
    this.#checkAborted(run);
    if (!checked.ok) {
      if (checked.cpuOffer !== true) throw new StageFail(checked.rows.find((r) => !r.ok)?.reason ?? 'unsupportedOs');
      this.#emit(run, 'askCpu', 0, 1);
      await this.#wait(run, 'askCpu', []);
      variant = 'cpu';
      needed = [];
      ocrRows = [];
      // 版の環境の manifest.json の variant を cpu にして、推論の部品(verify・serve)の形の判断を記録と揃える(§17.7.12)。
      markCpuVariant(dir);
    }

    // env → verifyEnv(native で通らなければ理由を添えて WSL2 へ切り替えるかを訊く。CPU のみの形は WSL2 にしても変わらないので訊かない。§15.5.9)
    if (form === 'native') await this.#envNative(run, dir, manifest, variant);
    else await this.#wslSetupUser(run, version, manifest, variant);
    const envFailure = await this.#verify(run, 'verifyEnv', form, version, ['verify', 'env']);
    if (envFailure !== null) {
      if (op === 'update' || form === 'wsl' || variant === 'cpu') throw new StageFail(envFailure);
      this.#emit(run, 'askWsl', 0, 1, { failure: envFailure });
      await this.#wait(run, 'askWsl', []);
      form = 'wsl';
      run.job = { ...run.job, form };
      writeJobRecord(this.#deps.root, run.job);
      await this.#wslCreate(run, version, dir, manifest, variant);
      const wslFailure = await this.#verify(run, 'verifyEnv', form, version, ['verify', 'env']);
      if (wslFailure !== null) throw new StageFail(wslFailure);
    }

    // selectModels・consent → (OCR の env)→ fetch。OCR のモデルは版ごとの OCR の環境と組なので、manifest に ocr があれば毎回出す。
    const fetched: ManifestModel[] = [];
    const consentAt = new Map<string, string>();
    const offered = [...needed, ...ocrRows];
    let ocrChosen = false;
    if (offered.length > 0) {
      const models = offered.map(toConsentModel);
      this.#emitProgress({ stage: 'selectModels', done: 0, total: offered.length, models });
      this.#setStage(run, 'selectModels');
      this.#emit(run, 'consent', 0, offered.length, { models });
      const answer = await this.#wait(run, 'consent', offered.map((m) => m.id));
      if (answer.kind !== 'consent' || !answer.agreed) throw new StageFail('cancelled');
      const at = this.#now().toISOString();
      // OCR は 1 つでも選べば 3 つとも使う(行の検出・認識・行の向きの組)。取り済みの同じ revision は取り直さない。
      ocrChosen = ocrRows.some((m) => answer.ids.includes(m.id));
      for (const m of offered) {
        const chosen = m.kind === 'ocr' ? ocrChosen && before?.models[m.id]?.revision !== m.revision : answer.ids.includes(m.id);
        if (!chosen) continue;
        fetched.push(m);
        consentAt.set(m.id, at);
      }
      if (ocrChosen) await this.#ocrEnv(run, form, version, manifest);
      for (const [i, m] of fetched.entries()) {
        this.#emit(run, 'fetch', i, fetched.length);
        await this.#fetch(run, form, version, m);
      }
    }

    // verifySample(取ったモデルの段ごと。CPU のみの形は面張りの見本 verify mesh-sample の 1 回)。最後に部材の当てはめの見本 verify bim を 1 回(詳細設計 §18.7.11)
    const have = new Set([...Object.keys(before?.models ?? {}).filter((id) => manifest.models.some((m) => m.id === id && before?.models[id]?.revision === m.revision)), ...fetched.map((m) => m.id)]);
    const tiers = variant === 'cpu' ? [] : manifest.tiers.filter((t) => have.has(t.qwen));
    const verification: Record<string, TierVerification> = {};
    let meshSample: MeshSampleVerification | undefined;
    if (variant === 'cpu') {
      this.#emit(run, 'verifySample', 0, 1);
      meshSample = await this.#verifyMeshSample(run, form, version);
      this.#emit(run, 'verifySample', 1, 1);
    } else {
      this.#emit(run, 'verifySample', 0, tiers.length);
      for (const [i, t] of tiers.entries()) {
        const result = await this.#verifyResult(run, form, version, ['verify', 'sample', '--tier', String(t.tier)]);
        verification[String(t.tier)] = result;
        this.#emit(run, 'verifySample', i + 1, tiers.length);
      }
    }
    // 前の見本が失敗すれば verifyFailed で投げているので、ここへ来るのは通ったときだけ。
    await this.#verifyBim(run, form, version);
    if (ocrChosen) await this.#verifyOcr(run, form, version);

    // record
    this.#checkAborted(run);
    run.committed = true;
    this.#emit(run, 'record', 0, 1);
    const current: InstalledVersion = { version, form, apiVersion: manifest.apiVersion, variant };
    const models = { ...(before?.models ?? {}) };
    for (const m of fetched) models[m.id] = { revision: m.revision, licenseName: m.licenseName, licenseUrl: m.licenseUrl, consentAt: consentAt.get(m.id)! };
    // OCR を選ばなかった更新は前の版の OCR の記録を残す(戻しで前の版へ戻ったときにまた使える。installed は版で決まる)。
    const ocr: InstalledOcr | null = ocrChosen ? { version, models: ocrRows.map((m) => m.id) } : (before?.ocr ?? null);
    const record: InstallRecord = {
      ...(ocr !== null || manifest.ocr !== null || before?.ocr !== undefined ? { ocr } : {}),
      version: 1,
      current,
      previous: op === 'update' ? before!.current : null,
      distro: form === 'wsl' || before?.distro === WSL_DISTRO ? WSL_DISTRO : null,
      models,
      verification: { ...(before?.verification ?? {}), [version]: { at: this.#now().toISOString(), tiers: verification, ...(meshSample === undefined ? {} : { meshSample }) } },
    };

    this.#rm(join(dir, INCOMPLETE_MARK));
    this.#writeRecord(record);
    this.#rm(this.#paths.job);
    this.#emit(run, 'record', 1, 1);
  }

  async #rollback(run: Running): Promise<void> {
    const before = (this.#record as Extract<RecordRead, { state: 'ok' }>).record;
    await this.#deps.stopInference();
    this.#emit(run, 'record', 0, 1);
    const swapped: InstallRecord = { ...before, current: before.previous!, previous: before.current };
    this.#writeRecord(swapped);
    let failure: AiInstallReason | null = 'verifyFailed';
    try {
      failure = await this.#verify(run, 'verifyEnv', swapped.current.form, swapped.current.version, ['verify', 'env']);
    } finally {
      if (failure !== null) this.#writeRecord(before);
    }
    if (failure !== null) throw new StageFail(failure);
  }

  async #remove(run: Running): Promise<void> {
    await this.#deps.stopInference();
    const read = this.#record;
    const hasDistro = read.state === 'ok' ? read.record.distro !== null : existsSync(this.#paths.wsl);
    const versions = existsSync(this.#paths.versions) ? readdirSync(this.#paths.versions).filter(isInferenceVersion) : [];
    const created: CreatedItem[] = [...versions.map((version) => ({ kind: 'version' as const, version })), ...(hasDistro ? [{ kind: 'distro' as const }] : [])];
    mkdirSync(this.#paths.root, { recursive: true });
    run.job = { op: 'remove', version: null, form: null, startedAt: this.#now().toISOString(), created };
    writeJobRecord(this.#deps.root, run.job);
    this.#emit(run, 'cleanup', 0, 1);
    this.#rm(this.#paths.install);
    this.#record = { state: 'missing' };
    this.#recordChanged();
    // 記録を消した後は未導入として扱い、消し残しは次の片付けに回す。
    run.committed = true;
    let left = false;
    // Python の本体と uv のキャッシュも導入先の中の物として消す(§66.7)。
    for (const p of [this.#paths.versions, this.#paths.models, this.#paths.downloads, this.#paths.python, this.#paths.uvCache]) left = !this.#tryRm(p) || left;
    if (hasDistro) {
      const done = await this.#unregister();
      left = !done || left;
    }
    if (!left) this.#rm(this.#paths.job);
    this.#emit(run, 'cleanup', 1, 1);
  }

  // ---- 段の部品 ----

  async #envNative(run: Running, dir: string, manifest: Manifest, variant: InferenceVariant): Promise<void> {
    this.#emit(run, 'env', 0, 3);
    const win = this.#platform === 'win32';
    // CPU のみの形は PyTorch・SAM 3.1・llama.cpp を含まない lock を使う。GPU の配布物を CPU のみの形で入れるときも同じ(§17.7.12)。
    const lock = variant === 'cpu' ? (win ? 'requirements-cpu-win.lock' : 'requirements-cpu-linux.lock') : win ? 'requirements-win.lock' : 'requirements-linux.lock';
    // Python の本体とキャッシュは導入先の中に置く(§66)。
    await this.#createVenv(run, join(dir, '.venv'), join(dir, lock), () => this.#emit(run, 'env', 1, 3));
    this.#emit(run, 'env', 2, 3);
    // CPU のみの形は llama.cpp を取らない。
    if (variant === 'cpu' || manifest.llama === null) {
      this.#emit(run, 'env', 3, 3);
      return;
    }
    const llama = manifest.llama.native;
    mkdirSync(this.#paths.downloads, { recursive: true });
    const archive = join(this.#paths.downloads, `llama-${llama.tag}.zip`);
    await this.#download(run, llama.url, llama.sha256, archive);
    const llamaDir = join(dir, 'llama');
    mkdirSync(llamaDir, { recursive: true });
    await this.#runOk(run, join(this.#system32, 'tar.exe'), ['-x', '-f', archive, '-C', llamaDir], 'envFailed');
    this.#tryRm(archive);
    // CUDA の実行時の部品(cudart・cuBLAS の DLL)を本体と同じ llama/ へ展開する。zip は最上位にフォルダを持たない(§15.5.9)。
    if (llama.cudart !== undefined) {
      const runtime = join(this.#paths.downloads, `cudart-${llama.tag}.zip`);
      await this.#download(run, llama.cudart.url, llama.cudart.sha256, runtime);
      await this.#runOk(run, join(this.#system32, 'tar.exe'), ['-x', '-f', runtime, '-C', llamaDir], 'envFailed');
      this.#tryRm(runtime);
    }
    this.#emit(run, 'env', 3, 3);
  }

  /** OCR の環境(§16.4.6)を版の環境の ocr/.venv に作る。native は uv venv と uv pip sync、WSL2 は setup-ocr.sh。 */
  async #ocrEnv(run: Running, form: InferenceForm, version: string, manifest: Manifest): Promise<void> {
    const req = manifest.ocr!.requirements;
    const dir = versionDir(this.#deps.root, version)!;
    this.#emit(run, 'env', 0, 2);
    if (form === 'wsl') {
      await this.#runOk(
        run,
        join(this.#system32, 'wsl.exe'),
        ['-d', WSL_DISTRO, '-u', 'sv', '--cd', WSL_HOME, '--exec', '/bin/bash', this.#wslPath(join(dir, 'wsl', 'setup-ocr.sh')), version, req.wsl],
        'envFailed',
        { network: true },
      );
      this.#emit(run, 'env', 2, 2);
      return;
    }
    const lock = this.#platform === 'win32' ? req.native : req.wsl;
    await this.#createVenv(run, join(dir, 'ocr', '.venv'), join(dir, lock), () => this.#emit(run, 'env', 1, 2));
    this.#emit(run, 'env', 2, 2);
  }

  /** 見本のプレートを OCR で読む(verify ocr)。結果の形が違えば verifyFailed。 */
  async #verifyOcr(run: Running, form: InferenceForm, version: string): Promise<void> {
    this.#emit(run, 'verifySample', 0, 1);
    const r = await this.#sidecar(run, form, version, ['verify', 'ocr'], 'verifyFailed', { offline: true });
    const v = r.result;
    if (v === null || v['ok'] !== true || v['kind'] !== 'ocr') throw new StageFail('verifyFailed');
    this.#emit(run, 'verifySample', 1, 1);
  }

  /** curl.exe で取り、SHA-256 を確かめる。合わなければ消して envFailed。進みは --progress-bar の標準エラーから読む(§15.5.8)。 */
  async #download(run: Running, url: string, sha256: string, dest: string): Promise<void> {
    this.#rm(dest);
    await this.#runOk(run, join(this.#system32, 'curl.exe'), ['--fail', '--location', '--progress-bar', '--show-error', '--proto', '=https', '--output', dest, url], 'envFailed', { network: true });
    let actual = '';
    try {
      actual = await sha256File(dest);
    } catch {
      actual = '';
    }
    if (actual !== sha256) {
      this.#tryRm(dest);
      throw new StageFail('envFailed');
    }
  }

  #wslPath(p: string): string {
    // Linux の開発と試験ではパスをそのまま使う。
    const w = toWslPath(p) ?? (p.startsWith('/') ? p : null);
    if (w === null) throw new StageFail('envFailed');
    return w;
  }

  async #wslCreate(run: Running, version: string, dir: string, manifest: Manifest, variant: InferenceVariant): Promise<void> {
    const wsl = join(this.#system32, 'wsl.exe');
    this.#emit(run, 'wslImage', 0, 1);
    const status = await this.#collect(wsl, ['--status']);
    if (status === null || status.status !== 0) throw new StageFail('noWsl');
    mkdirSync(this.#paths.downloads, { recursive: true });
    const image = join(this.#paths.downloads, 'wsl-image.tar.gz');
    await this.#download(run, manifest.wslImage.url, manifest.wslImage.sha256, image);
    this.#emit(run, 'wslImport', 0, 1);
    this.#addCreated(run, { kind: 'distro' });
    mkdirSync(this.#paths.wsl, { recursive: true });
    await this.#runOk(run, wsl, ['--import', WSL_DISTRO, this.#paths.wsl, image, '--version', '2'], 'envFailed');
    this.#tryRm(image);
    this.#emit(run, 'wslSetup', 0, 2);
    await this.#runOk(run, wsl, ['-d', WSL_DISTRO, '-u', 'root', '--exec', '/bin/bash', this.#wslPath(join(dir, 'wsl', 'setup-root.sh')), version, this.#wslPath(dir)], 'envFailed', { network: true });
    this.#emit(run, 'wslSetup', 1, 2);
    await this.#wslSetupUser(run, version, manifest, variant, 'wslSetup');
    // CPU のみの形は GPU の受け渡しを見ない(機能設計 §16.2.2)。
    if (variant !== 'cpu') {
      const gpu = await checkWslGpu({ run: (c, a, o) => this.#collectOrThrow(c, a, o), system32: this.#system32, env: this.#baseEnv() });
      if (!gpu.ok) throw new StageFail('wslNoGpu');
    }
    this.#emit(run, 'wslSetup', 2, 2);
  }

  /** setup-user.sh を sv で流す(版の環境と llama.wsl を中に置く)。WSL2 の形の更新の env の段もこれ。 */
  async #wslSetupUser(run: Running, version: string, manifest: Manifest, variant: InferenceVariant, stage: AiInstallStage = 'env'): Promise<void> {
    if (stage === 'env') this.#emit(run, 'env', 0, 1);
    const dir = versionDir(this.#deps.root, version)!;
    // 本体と CUDA の実行時の部品の URL と SHA-256 の組(§15.5.9)。CPU のみの形と llama.wsl の無い配布物は組を渡さない(lock は setup-user.sh が manifest.json の variant で選ぶ)。
    const llama = variant === 'cpu' ? null : (manifest.llama?.wsl ?? null);
    const pairs = llama === null ? [] : [llama.url, llama.sha256, ...(llama.cudart === undefined ? [] : [llama.cudart.url, llama.cudart.sha256])];
    await this.#runOk(
      run,
      join(this.#system32, 'wsl.exe'),
      ['-d', WSL_DISTRO, '-u', 'sv', '--cd', WSL_HOME, '--exec', '/bin/bash', this.#wslPath(join(dir, 'wsl', 'setup-user.sh')), version, this.#wslPath(dir), ...pairs],
      'envFailed',
      { network: true },
    );
  }

  /** 形の確かめの子を流し、通れば null、通らなければ理由(子の種別を VERIFY_ENV_REASONS で写したもの。§15.5.9)。中止は投げる。 */
  async #verify(run: Running, stage: AiInstallStage, form: InferenceForm, version: string, sub: readonly string[]): Promise<AiInstallReason | null> {
    this.#emit(run, stage, 0, 1);
    try {
      await this.#sidecar(run, form, version, sub, 'verifyFailed', { offline: true, kinds: VERIFY_ENV_REASONS });
      return null;
    } catch (error) {
      if (run.aborted) throw error;
      return error instanceof StageFail ? error.reason : 'verifyFailed';
    }
  }

  async #verifyResult(run: Running, form: InferenceForm, version: string, sub: readonly string[]): Promise<TierVerification> {
    const r = await this.#sidecar(run, form, version, sub, 'verifyFailed', { offline: true });
    const v = r.result;
    const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
    if (v === null || typeof v['precision'] !== 'string' || !/^[a-z0-9]{1,16}$/.test(v['precision']) || !num(v['secondsPerFace']) || !num(v['peakGpuMiB']) || !num(v['peakRamMiB'])) throw new StageFail('verifyFailed');
    return { precision: v['precision'], secondsPerFace: v['secondsPerFace'], peakGpuMiB: v['peakGpuMiB'], peakRamMiB: v['peakRamMiB'] };
  }

  /** 面張りの見本(verify mesh-sample)。結果の時間と PC のメモリのピークを記録に残す。 */
  async #verifyMeshSample(run: Running, form: InferenceForm, version: string): Promise<MeshSampleVerification> {
    const r = await this.#sidecar(run, form, version, ['verify', 'mesh-sample'], 'verifyFailed', { offline: true });
    const v = r.result;
    const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;
    if (v === null || !num(v['seconds']) || !num(v['peakRamMiB'])) throw new StageFail('verifyFailed');
    return { seconds: v['seconds'], peakRamMiB: v['peakRamMiB'] };
  }

  /** 部材の当てはめの見本(verify bim。壁 2・配管 1 の当てはめと IFC の検証)。結果の行が ok でなければ verifyFailed。 */
  async #verifyBim(run: Running, form: InferenceForm, version: string): Promise<void> {
    const r = await this.#sidecar(run, form, version, ['verify', 'bim'], 'verifyFailed', { offline: true });
    if (r.result === null || r.result['ok'] !== true) throw new StageFail('verifyFailed');
  }

  async #fetch(run: Running, form: InferenceForm, version: string, m: ManifestModel): Promise<void> {
    this.#addCreated(run, { kind: 'model', id: m.id, repo: m.repo });
    const args = ['fetch', '--repo', m.repo, '--revision', m.revision, ...(m.include ?? []).flatMap((name) => ['--include', name])];
    await this.#sidecar(run, form, version, args, 'fetchFailed', { stdin: `${this.#deps.tokens.get() ?? ''}\n` });
  }

  /** 推論の部品の下位のコマンドを流す。 */
  async #sidecar(
    run: Running,
    form: InferenceForm,
    version: string,
    sub: readonly string[],
    fallback: AiInstallReason,
    options: { readonly stdin?: string; readonly offline?: boolean; readonly kinds?: Readonly<Record<string, AiInstallReason>> } = {},
  ): Promise<{ readonly result: Readonly<Record<string, unknown>> | null }> {
    const cmd = sidecarCommand({ root: this.#deps.root, form, version, platform: this.#platform, system32: this.#system32, testCommand: this.#deps.testCommand ?? null });
    if (cmd === null) throw new StageFail(fallback);
    // 取得(fetch)の子だけにプロキシの変数を写す。WSL2 の形の環境は中の bin/run が作り直す(§15.4)。
    const env: NodeJS.ProcessEnv = { ...this.#baseEnv(cmd.command, sub[0] === 'fetch'), HF_HOME: this.#paths.models, HF_HUB_DISABLE_TELEMETRY: '1', PYTHONUNBUFFERED: '1' };
    // 推論の部品のパッケージは版の環境の src に在る(§15.3.1)。アプリの環境の PYTHONPATH は使わない。
    const pythonPath = form === 'native' ? sidecarPythonPath(this.#deps.root, version) : null;
    if (pythonPath !== null) env['PYTHONPATH'] = pythonPath;
    if (options.offline === true) Object.assign(env, { HF_HUB_OFFLINE: '1', TRANSFORMERS_OFFLINE: '1' });
    const r = await this.#runChild(run, cmd.command, [...cmd.args, ...sub], { env, ...(options.stdin === undefined ? {} : { stdin: options.stdin }) });
    if (r.error !== null) throw new StageFail(reasonOf(r.error, fallback, options.kinds));
    if (r.code !== 0) throw new StageFail(fallback);
    return { result: r.result };
  }

  /** network は取得する子(uv・curl.exe・wsl.exe の setup-*.sh)。プロキシの変数を写す(§15.5.3)。 */
  async #runOk(run: Running, command: string, args: readonly string[], fallback: AiInstallReason, options: { readonly cwd?: string; readonly network?: boolean } = {}): Promise<void> {
    const r = await this.#runChild(run, command, args, { env: this.#baseEnv(command, options.network === true), ...(options.cwd === undefined ? {} : { cwd: options.cwd }) });
    if (r.error !== null) throw new StageFail(reasonOf(r.error, fallback));
    if (r.code !== 0) throw new StageFail(fallback);
  }

  /** python-env の createVenv へ渡す口(§66.3)。許した変数とプロキシに uv の変数を重ね、終了コードを返す。中止はそのまま投げる。 */
  #pyenvRun(run: Running): PyenvRun {
    return async (command, args, options) => (await this.#runChild(run, command, args, { env: { ...this.#baseEnv(command, true), ...options.env }, cwd: options.cwd })).code;
  }

  /** 版の環境・OCR の環境を作る(§66.3)。失敗は envFailed。 */
  async #createVenv(run: Running, venv: string, lock: string, afterVenv: () => void): Promise<void> {
    const r = await createVenv({ uv: this.#uv, root: this.#deps.root, venv, lock, run: this.#pyenvRun(run), platform: this.#platform, afterVenv });
    if (!r.ok) throw new StageFail(r.reason);
  }

  /** 子を起こして終わりを待つ。進みの行は今の段の進みとして送る。中止されたら投げる。 */
  async #runChild(
    run: Running,
    command: string,
    args: readonly string[],
    options: { readonly env: NodeJS.ProcessEnv; readonly cwd?: string; readonly stdin?: string },
  ): Promise<{ readonly code: number | null; readonly error: string | null; readonly result: Readonly<Record<string, unknown>> | null }> {
    this.#checkAborted(run);
    let error: string | null = null;
    let result: Readonly<Record<string, unknown>> | null = null;
    let child: ChildLike;
    // 起こした子はログにだけ書く(標準入力の token は書かない。§15.5.8)。
    run.log?.write('spawn', [command, ...args].join(' '));
    try {
      child = this.#spawn(command, args, { ...(options.cwd === undefined ? {} : { cwd: options.cwd }), env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
    } catch {
      run.log?.write('exit', 'spawn failed');
      throw new StageFail('envFailed');
    }
    run.child = child;
    const tool = installToolOf(command, args);
    const details = new InstallDetailReader(tool);
    const throttle = new DetailThrottle();
    const sendDetail = (d: AiInstallDetail | null): void => {
      if (d !== null && throttle.accept(d)) this.#emitDetail(run, d);
    };
    sendDetail(startDetail(tool, args));
    // 標準エラーは画面へ原文を出さず、ログに書き、細かい進みにだけ読む(§15.5.8)。curl の進みは \r で区切る。
    const errReader = new LineReader((line) => {
      if (line.trim() === '') return;
      const d = details.line(line);
      if (tool !== 'curl' || d === null) run.log?.write('stderr', line);
      sendDetail(d);
    }, true);
    const reader = new LineReader((line) => {
      const e = parseChildLine(line);
      if (e === null) {
        if (line.trim() !== '') run.log?.write('stdout', line);
        return;
      }
      if (e.event === 'progress') this.#emit(run, run.stage, e.done, e.total);
      else if (e.event === 'result') result = e.value;
      else error ??= e.kind;
    });
    const code = await new Promise<number | null>((resolve) => {
      let settled = false;
      const settle = (c: number | null): void => {
        if (settled) return;
        settled = true;
        resolve(c);
      };
      child.once('error', () => settle(null));
      child.once('close', (c) => {
        reader.end();
        errReader.end();
        settle(c);
      });
      child.stdout?.on('data', (chunk: Buffer) => reader.push(chunk));
      child.stderr?.on('data', (chunk: Buffer) => errReader.push(chunk));
      child.stdin?.on('error', () => undefined);
      if (options.stdin !== undefined) child.stdin?.write(options.stdin);
      child.stdin?.end();
    });
    run.child = null;
    run.log?.write('exit', `code=${code === null ? 'null' : code}${error === null ? '' : ` error=${error}`}`);
    this.#checkAborted(run);
    return { code, error, result };
  }

  /** 片付けなどジョブの外で流す子(標準出力を集める)。起こせなければ null。 */
  async #collect(command: string, args: readonly string[], options: { readonly env?: NodeJS.ProcessEnv } = {}): Promise<{ readonly status: number | null; readonly stdout: string } | null> {
    try {
      return await this.#collectOrThrow(command, args, options);
    } catch {
      return null;
    }
  }

  readonly #collectOrThrow: RunLike = (command, args, options = {}) =>
    new Promise((resolve, reject) => {
      let child: ChildLike;
      try {
        child = this.#spawn(command, args, { env: options.env ?? this.#baseEnv(command), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
      } catch (e) {
        reject(e as Error);
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      child.stdout?.on('data', (c: Buffer) => {
        if (size < 1024 * 1024) chunks.push(c);
        size += c.length;
      });
      child.stderr?.on('data', () => undefined);
      child.stdin?.on('error', () => undefined);
      child.stdin?.end();
      child.once('error', reject);
      child.once('close', (status) => resolve({ status, stdout: Buffer.concat(chunks).toString('utf8') }));
    });

  async #killTree(child: ChildLike): Promise<void> {
    const pid = child.pid;
    if (pid === undefined) return;
    if (this.#platform === 'win32') await this.#collect(join(this.#system32, 'taskkill.exe'), ['/T', '/F', '/PID', String(pid)]);
    else {
      try {
        (this.#deps.killPid ?? ((p: number) => process.kill(p, 'SIGKILL')))(pid);
      } catch {
        // すでに終わっている。
      }
    }
  }

  async #check(input: CheckInput): Promise<CheckResult> {
    if (this.#deps.check !== undefined) return this.#deps.check(input);
    return runInstallCheck(
      {
        run: this.#collectOrThrow,
        system32: this.#system32,
        uv: this.#uv,
        platform: this.#platform,
        arch: arch(),
        release: release(),
        totalMemBytes: totalmem,
        freeDiskBytes: (path) => {
          const s = statfsSync(path);
          return s.bavail * s.bsize;
        },
        env: this.#baseEnv(),
      },
      input,
    );
  }

  /** 子の環境は許した変数だけ(§15.3.1)。token・資格情報を引き継がない。wsl.exe には WSL_UTF8=1 を足す。 */
  #baseEnv(command?: string, network = false): NodeJS.ProcessEnv {
    const out: NodeJS.ProcessEnv = {};
    for (const key of ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'Path']) if (this.#env[key] !== undefined) out[key] = this.#env[key];
    const wsl = command !== undefined && basename(command).toLowerCase() === 'wsl.exe';
    if (wsl) out['WSL_UTF8'] = '1';
    if (network) {
      // 取得する子だけにプロキシの変数を写す(§15.5.3)。wsl.exe へは WSLENV に名前だけを足して中へ渡す。
      const names = PROXY_ENV_NAMES.filter((k) => this.#env[k] !== undefined && this.#env[k] !== '');
      for (const k of names) out[k] = this.#env[k];
      if (wsl && names.length > 0) out['WSLENV'] = names.map((k) => `${k}/u`).join(':');
    }
    return out;
  }

  #wait(run: Running, kind: Answer['kind'], offered: readonly string[]): Promise<Answer> {
    this.#checkAborted(run);
    return new Promise<Answer>((resolve, reject) => {
      run.waiting = {
        kind,
        offered,
        resolve: (a) => {
          run.waiting = null;
          resolve(a);
        },
        reject: (e) => {
          run.waiting = null;
          reject(e);
        },
      };
    });
  }

  #checkAborted(run: Running): void {
    if (run.aborted) throw new StageFail('cancelled');
  }

  /** 作る前に job.json の created へ書き足す(§15.5.1)。 */
  #addCreated(run: Running, item: CreatedItem): void {
    if (run.job === null) return;
    run.job = { ...run.job, created: [...run.job.created, item] };
    writeJobRecord(this.#deps.root, run.job);
  }

  #writeRecord(record: InstallRecord): void {
    writeInstallRecord(this.#deps.root, record);
    this.#record = { state: 'ok', record };
    this.#recordChanged();
  }

  #recordChanged(): void {
    this.#deps.onRecordChanged?.();
    this.#notify();
  }

  #tryRm(path: string): boolean {
    try {
      this.#rm(path);
      return true;
    } catch {
      return false;
    }
  }

  /** wsl.exe --unregister を流す。命令を起こせなければ偽(次に回す)。 */
  async #unregister(): Promise<boolean> {
    const r = await this.#collect(join(this.#system32, 'wsl.exe'), ['--unregister', WSL_DISTRO]);
    if (r === null) return false;
    return this.#tryRm(this.#paths.wsl);
  }

  /** §15.5.4 の片付け。 */
  async #cleanupNow(): Promise<void> {
    const record = readInstallRecord(this.#deps.root);
    this.#record = record;
    const keep = record.state === 'ok' ? new Set([record.record.current.version, ...(record.record.previous === null ? [] : [record.record.previous.version])]) : new Set<string>();
    const job = readJobRecord(this.#deps.root);
    if (job.state !== 'ok') {
      // job.json が無い(壊れも同じ): .incomplete の印のある版のフォルダだけを消す。
      if (record.state !== 'broken' && existsSync(this.#paths.versions)) {
        for (const v of readdirSync(this.#paths.versions)) {
          const dir = versionDir(this.#deps.root, v);
          if (dir !== null && !keep.has(v) && existsSync(join(dir, INCOMPLETE_MARK))) this.#tryRm(dir);
        }
      }
      if (job.state === 'broken') this.#tryRm(this.#paths.job);
      return;
    }
    // 記録が壊れていれば何が使われているか分からないので、消さずに次へ回す。
    if (record.state === 'broken') return;
    const left: CreatedItem[] = [];
    for (const item of job.job.created) {
      if (item.kind === 'version') {
        if (!keep.has(item.version) && !this.#tryRm(versionDir(this.#deps.root, item.version)!)) left.push(item);
      } else if (item.kind === 'distro') {
        if ((record.state !== 'ok' || record.record.distro === null) && !(await this.#unregister())) left.push(item);
      } else if (record.state !== 'ok' || record.record.models[item.id] === undefined) {
        if (!this.#tryRm(hfRepoCacheDir(this.#paths.models, item.repo))) left.push(item);
      }
    }
    if (left.length === 0) this.#tryRm(this.#paths.job);
    else writeJobRecord(this.#deps.root, { ...job.job, created: left });
  }

  // ---- 知らせ ----

  #setStage(run: Running, stage: AiInstallStage): void {
    if (run.stage === stage) return;
    run.stage = stage;
    this.#notify();
  }

  #emit(run: Running, stage: AiInstallStage, done: number, total: number, extra: Pick<AiInstallProgress, 'models' | 'failure'> = {}): void {
    this.#setStage(run, stage);
    run.done = done;
    run.total = total;
    // 段の遷移をログに書く(段が変わったとき・段の終わり。hash のファイルごとの進みは書かない)。
    const line = `${stage} ${done}/${total}`;
    const prevStage = run.loggedStage?.split(' ')[0];
    if (run.loggedStage !== line && (prevStage !== stage || done === 0 || done === total || total <= 100)) {
      run.loggedStage = line;
      run.log?.write('stage', line);
    }
    this.#emitProgress({ stage, done, total, ...extra });
  }

  /** 段の中の細かい進みを、今の段と最後の done / total に添えて送る(§15.5.8)。 */
  #emitDetail(run: Running, detail: AiInstallDetail): void {
    this.#emitProgress({ stage: run.stage, done: run.done, total: run.total, detail });
  }

  #emitProgress(progress: AiInstallProgress): void {
    for (const l of [...this.#progress]) l(progress);
  }

  #notify(): void {
    for (const l of [...this.#changed]) l();
  }

  #finish(): void {
    const log = this.#running?.log ?? null;
    log?.write('end', '');
    log?.close();
    this.#running = null;
    this.#notify();
  }
}

/** LocalAdmin の local の実装を作る(local-provider.ts が返す)。 */
export function createLocalAdmin(deps: InstallJobDeps): InstallJobs {
  return new InstallJobs(deps);
}

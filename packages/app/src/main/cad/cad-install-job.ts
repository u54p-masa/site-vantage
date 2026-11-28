// CAD 変換の部品の導入・更新・取り除きのジョブと未完の片付け(詳細設計 §67.4、機能設計 §67.4.2)。
// ジョブは同時に 1 つ。環境は §66 の createVenv で作り、子プロセスは注入の spawn で起こす(試験では偽と一時フォルダで行う)。
// 子の標準出力は 1 行 4 KiB までの JSON の行(ai/install-job.ts の parseChildLine)だけを読み、他の行と標準エラーは捨てる。
// 画面へは段と進みと理由のコードだけを渡す(子の出力の原文・パスを載せない)。推論の部品のジョブ(install-job.ts)とは何も共有しない。
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statfsSync, writeFileSync } from 'node:fs';
import { arch as osArch } from 'node:os';
import { basename, join } from 'node:path';
import type { CadCheckRow, CadInstallOp, CadInstallProgress, CadInstallReason, CadInstallStage, CadJob, CadReason } from '../../shared/cad-api.ts';
import { CHILD_LINE_MAX, type ChildLike, PROXY_ENV_NAMES, type SpawnLike, nodeSpawn, parseChildLine } from '../ai/install-job.ts';
import { type CreateVenvInput, type CreateVenvResult, type PyenvRun, createVenv as realCreateVenv, uvEnv } from '../python-env/pyenv-builder.ts';
import { runCadCheck } from './cad-check.ts';
import { CAD_INCOMPLETE_MARK, CAD_NEW_SUFFIX, type CadPaths, cadPaths, cadVersionPaths } from './cad-paths.ts';
import { type CadInstallRecord, readCadJob, readCadRecord, writeCadJob, writeCadRecord } from './cad-record.ts';
import { glbToOcct } from './glb-to-occt.ts';

/** 子へ写してよい OS の変数(§15.3.1 と同じ。資格情報を引き継がない)。 */
const BASE_ENV_NAMES = ['SystemRoot', 'TEMP', 'TMP', 'PATH', 'Path'] as const;

/** verify が書く GLB(sv_cad の verify.py と同じ名前。cwd の下の work/verify/)。 */
export const VERIFY_GLB = join('work', 'verify', 'verify.glb');

// ---- 子プロセス(cad-convert-run.ts と共有) ----

export interface CadChildResult {
  /** 終了コード。起こせなかったときは null で spawnFailed が真。 */
  readonly code: number | null;
  readonly spawnFailed: boolean;
  /** 最初の error の行の kind。 */
  readonly error: string | null;
  /** 最後の result の行。 */
  readonly result: Readonly<Record<string, unknown>> | null;
}

/** 標準出力を行に切る(1 行 CHILD_LINE_MAX バイトを超える行は捨てる)。 */
class LineSplitter {
  readonly #onLine: (line: string) => void;
  #parts: Buffer[] = [];
  #length = 0;
  #over = false;
  constructor(onLine: (line: string) => void) {
    this.#onLine = onLine;
  }
  push(chunk: Buffer): void {
    let start = 0;
    for (let i = 0; i < chunk.length; i++) {
      if (chunk[i] !== 0x0a) continue;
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

/** 子を起こして終わりを待つ。起こした子は onChild で渡す(中止で木を終わらせるため)。例外を外へ出さない。 */
export async function runCadChild(
  spawn: SpawnLike,
  command: string,
  args: readonly string[],
  options: { readonly cwd?: string; readonly env: NodeJS.ProcessEnv },
  onChild: (child: ChildLike | null) => void = () => undefined,
): Promise<CadChildResult> {
  let child: ChildLike;
  try {
    child = spawn(command, args, { ...(options.cwd === undefined ? {} : { cwd: options.cwd }), env: options.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, shell: false });
  } catch {
    return { code: null, spawnFailed: true, error: null, result: null };
  }
  onChild(child);
  let error: string | null = null;
  let result: Readonly<Record<string, unknown>> | null = null;
  const lines = new LineSplitter((line) => {
    const e = parseChildLine(line);
    if (e === null) return;
    if (e.event === 'result') result = e.value;
    else if (e.event === 'error') error ??= e.kind;
  });
  const outcome = await new Promise<{ code: number | null; spawnFailed: boolean }>((resolve) => {
    let settled = false;
    child.once('error', () => {
      if (settled) return;
      settled = true;
      resolve({ code: null, spawnFailed: true });
    });
    child.once('close', (code) => {
      lines.end();
      if (settled) return;
      settled = true;
      resolve({ code, spawnFailed: false });
    });
    child.stdout?.on('data', (chunk: Buffer) => lines.push(chunk));
    // 標準エラーは読み捨てる(原文を画面へ渡さない)。
    child.stderr?.on('data', () => undefined);
    child.stdin?.on('error', () => undefined);
    child.stdin?.end();
  });
  onChild(null);
  return { ...outcome, error, result };
}

export interface KillDeps {
  readonly platform: NodeJS.Platform;
  readonly system32: string;
  readonly spawn: SpawnLike;
  readonly killPid?: (pid: number) => void;
}

/** 子の木を終わらせる。Windows は taskkill /T /F、他は SIGKILL(§67.4.1)。 */
export async function killCadChild(child: ChildLike, deps: KillDeps): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  if (deps.platform === 'win32') {
    await runCadChild(deps.spawn, join(deps.system32, 'taskkill.exe'), ['/T', '/F', '/PID', String(pid)], { env: {} });
    return;
  }
  try {
    (deps.killPid ?? ((p: number) => process.kill(p, 'SIGKILL')))(pid);
  } catch {
    // すでに終わっている。
  }
}

/** 許した OS の変数だけの環境。network が真ならプロキシの変数も写す(取得する子だけ。§67.4.1)。 */
export function cadBaseEnv(env: NodeJS.ProcessEnv, network: boolean): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const key of BASE_ENV_NAMES) if (env[key] !== undefined) out[key] = env[key];
  if (network) for (const key of PROXY_ENV_NAMES) if (env[key] !== undefined && env[key] !== '') out[key] = env[key];
  return out;
}

/** 版の環境の Python へ足す変数(§67.5.1)。PYTHONHOME など他の Python の変数は渡さない。 */
export function cadPythonEnv(app: string): Readonly<Record<string, string>> {
  return { PYTHONPATH: app, PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' };
}

// ---- ジョブ ----

/** ジョブの失敗(理由のコードだけを持つ)。 */
export class CadJobError extends Error {
  readonly reason: CadReason;
  constructor(reason: CadReason) {
    super(reason);
    this.reason = reason;
  }
}

export interface CadJobDeps {
  readonly root: string;
  /** 同梱の置き場(pyproject.toml・lock・src/sv_cad)。 */
  readonly bundledDir: string;
  /** 同梱の版(呼ぶたびに読む)。 */
  readonly bundledVersion: () => string | null;
  readonly uv: string;
  readonly onProgress: (progress: CadInstallProgress) => void;
  /** 段が変わった・ジョブが終わった(null)。 */
  readonly onJob?: (job: CadJob | null) => void;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  readonly system32?: string;
  /** 子の環境の元(許した変数だけを写す)。既定は process.env。 */
  readonly env?: NodeJS.ProcessEnv;
  readonly spawn?: SpawnLike;
  readonly createVenv?: (input: CreateVenvInput) => Promise<CreateVenvResult>;
  readonly check?: () => Promise<CadCheckRow[]>;
  readonly freeDiskBytes?: (path: string) => number | Promise<number>;
  /** ファイル・フォルダを消す(既定は rmSync の recursive・force)。投げたら消せなかったものとして次に回す。 */
  readonly rm?: (path: string) => void;
  readonly killPid?: (pid: number) => void;
  readonly now?: () => Date;
}

interface Running {
  readonly op: CadInstallOp;
  stage: CadInstallStage;
  child: ChildLike | null;
  aborted: boolean;
  /** record の段を越えた(中止を受けない)。 */
  committed: boolean;
  done: Promise<void>;
}

class Cancelled extends Error {}

export class CadInstallJobs {
  readonly #deps: CadJobDeps;
  readonly #paths: CadPaths;
  readonly #platform: NodeJS.Platform;
  readonly #spawn: SpawnLike;
  readonly #env: NodeJS.ProcessEnv;
  readonly #system32: string;
  #run: Running | null = null;
  /** アプリの終了で閉じた(以後は子を起こさない。§67.4.1)。 */
  #closed = false;

  constructor(deps: CadJobDeps) {
    this.#deps = deps;
    this.#paths = cadPaths(deps.root);
    this.#platform = deps.platform ?? process.platform;
    this.#spawn = deps.spawn ?? nodeSpawn;
    this.#env = deps.env ?? process.env;
    this.#system32 = deps.system32 ?? join(this.#env['SystemRoot'] ?? 'C:\\Windows', 'System32');
  }

  get job(): CadJob | null {
    const r = this.#run;
    return r === null ? null : { op: r.op, stage: r.stage };
  }

  /** ジョブを流す。失敗は CadJobError(理由)で投げる。進行中のジョブがあれば呼び手が busy で断る。 */
  async run(op: CadInstallOp): Promise<void> {
    if (this.#run !== null) throw new Error('job running');
    if (this.#closed) throw new CadJobError('cancelled');
    let finish: () => void = () => undefined;
    const run: Running = { op, stage: op === 'remove' ? 'cleanup' : 'check', child: null, aborted: false, committed: false, done: new Promise<void>((r) => (finish = r)) };
    this.#run = run;
    this.#deps.onJob?.(this.job);
    try {
      if (op === 'remove') await this.#remove(run);
      else await this.#install(run);
    } finally {
      this.#run = null;
      finish();
      this.#deps.onJob?.(null);
    }
  }

  /** 中止。動いている子の木を終わらせ、片付けが済んでから返る。record の後とジョブが無いときは何もしない。 */
  async cancel(): Promise<void> {
    const run = this.#run;
    if (run === null || run.committed || run.op === 'remove') return;
    run.aborted = true;
    const child = run.child;
    if (child !== null) await killCadChild(child, this.#killDeps());
    await run.done;
  }

  /**
   * アプリの終了(§67.4.1)。走っている実行を中止の印にして次の段の子を起こさず、動いている子の木を終わらせる。
   * 中止と違い record の後・取り除きでも子がいれば止める。待つのは子の停止だけで、ジョブの片付けは待たず job.json を残す
   * (次の起動の §67.4.2 で前の状態へ戻す)。止められなかった子の失敗は捨てる。
   */
  async shutdown(): Promise<void> {
    this.#closed = true;
    const run = this.#run;
    if (run === null) return;
    run.aborted = true;
    const child = run.child;
    if (child !== null) await killCadChild(child, this.#killDeps()).catch(() => undefined);
  }

  #killDeps(): KillDeps {
    return { platform: this.#platform, system32: this.#system32, spawn: this.#spawn, ...(this.#deps.killPid === undefined ? {} : { killPid: this.#deps.killPid }) };
  }

  /** 未完の片付け(§67.4.2)。ジョブの間は呼ばない。 */
  cleanupLeftover(): void {
    if (this.#run !== null) return;
    const p = this.#paths;
    for (const name of this.#list(p.work)) this.#tryRm(join(p.work, name));
    const job = existsSync(p.job) ? readCadJob(p.job) : null;
    if (!existsSync(p.job)) {
      for (const name of this.#list(p.versions)) {
        if (existsSync(join(p.versions, name, CAD_INCOMPLETE_MARK))) this.#tryRm(join(p.versions, name));
      }
      return;
    }
    if (job !== null && job.op === 'remove') {
      this.#removeTree();
      return;
    }
    const record = readCadRecord(p.install, p.root, this.#platform);
    const current = record.kind === 'ok' ? record.record.current.version : null;
    let left = false;
    for (const name of job?.created ?? []) {
      if (name === current) continue;
      if (!this.#tryRm(join(p.versions, name))) left = true;
    }
    if (!left) this.#tryRm(p.job);
  }

  // ---- 導入・更新 ----

  async #install(run: Running): Promise<void> {
    const p = this.#paths;
    const checks = await this.#check();
    this.#progress(run, 'check', 1, 1, { checks });
    const failed = checks.find((c) => !c.ok);
    if (failed !== undefined) {
      this.#progress(run, 'check', 1, 1, { checks, failure: failed.reason! });
      throw new CadJobError(failed.reason!);
    }
    if (run.aborted) this.#fail(run, 'check', 'cancelled');
    const version = this.#deps.bundledVersion();
    if (version === null) return this.#fail(run, 'check', 'envFailed');
    // 同じ版のフォルダが在れば <版>.new で作り、record の直前に入れ替える(§67.4.1)。
    const finalDir = cadVersionPaths(p.root, version, this.#platform)!;
    const name = existsSync(finalDir.dir) ? `${version}${CAD_NEW_SUFFIX}` : version;
    const dir = cadVersionPaths(p.root, name, this.#platform)!;
    // 作る前に created へ書く(§67.2.3)。
    mkdirSync(p.root, { recursive: true });
    writeCadJob(p.job, { op: run.op, version, startedAt: this.#now().toISOString(), created: [name] });
    try {
      this.#stage(run, 'env');
      mkdirSync(dir.dir, { recursive: true });
      writeFileSync(dir.mark, '');
      const lock = join(this.#deps.bundledDir, this.#platform === 'win32' ? 'requirements-win.lock' : 'requirements-linux.lock');
      const created = await (this.#deps.createVenv ?? realCreateVenv)({
        uv: this.#deps.uv,
        root: p.root,
        venv: dir.venv,
        lock,
        run: this.#pyenvRun(run),
        platform: this.#platform,
        afterVenv: () => this.#progress(run, 'env', 1, 3),
      });
      this.#checkAborted(run);
      if (!created.ok) throw new CadJobError('envFailed');
      cpSync(join(this.#deps.bundledDir, 'src', 'sv_cad'), join(dir.app, 'sv_cad'), { recursive: true, filter: (src) => basename(src) !== '__pycache__' });
      this.#progress(run, 'env', 3, 3);

      this.#stage(run, 'verify');
      const verified = await this.#verify(run, dir);

      this.#stage(run, 'record');
      this.#checkAborted(run);
      run.committed = true;
      if (name !== version) {
        rmSync(finalDir.dir, { recursive: true, force: true });
        renameSync(dir.dir, finalDir.dir);
      }
      const now = this.#now().toISOString();
      const record: CadInstallRecord = {
        version: 1,
        current: { version, pythonVersion: verified.python, ocpVersion: verified.ocp, installedAt: now },
        verification: { at: now, triangles: verified.triangles, ms: verified.ms },
      };
      writeCadRecord(p.install, record);
      rmSync(finalDir.mark, { force: true });
    } catch (error) {
      if (run.committed) throw error;
      // アプリの終了: 片付けは次の起動の §67.4.2 に任せる(job.json と作りかけの版を残す)。
      if (this.#closed) throw new CadJobError('cancelled');
      // 作った版を消し、記録は変えない。
      this.#tryRm(dir.dir);
      this.#tryRm(join(p.work, 'verify'));
      this.#tryRm(p.job);
      const reason: CadInstallReason = error instanceof Cancelled ? 'cancelled' : error instanceof CadJobError ? (error.reason as CadInstallReason) : 'envFailed';
      this.#progress(run, run.stage, 0, 1, { failure: reason });
      throw new CadJobError(reason);
    }
    this.#stage(run, 'cleanup');
    // 新しい current でない版のフォルダを消す(python/・uv-cache/ は残す)。
    for (const other of this.#list(p.versions)) if (other !== version) this.#tryRm(join(p.versions, other));
    this.#tryRm(join(p.work, 'verify'));
    this.#tryRm(p.job);
    this.#progress(run, 'cleanup', 1, 1);
  }

  /** python -m sv_cad verify(cwd は導入先。work/verify/ に GLB を書かせる)。 */
  async #verify(run: Running, dir: NonNullable<ReturnType<typeof cadVersionPaths>>): Promise<{ python: string; ocp: string; triangles: number; ms: number }> {
    const started = Date.now();
    const env = { ...cadBaseEnv(this.#env, false), ...uvEnv(this.#paths.root), ...cadPythonEnv(dir.app) };
    const r = await this.#child(run, dir.python, ['-m', 'sv_cad', 'verify'], { cwd: this.#paths.root, env });
    if (r.code !== 0 || r.error !== null || r.result === null) throw new CadJobError('verifyFailed');
    const python = r.result['python'];
    const ocp = r.result['ocp'];
    if (typeof python !== 'string' || typeof ocp !== 'string' || python === '' || ocp === '' || python.length > 64 || ocp.length > 64) throw new CadJobError('verifyFailed');
    let triangles: number;
    try {
      triangles = glbToOcct(new Uint8Array(readFileSync(join(this.#paths.root, VERIFY_GLB)))).meshes.reduce((n, m) => n + m.index.array.length / 3, 0);
    } catch {
      throw new CadJobError('verifyFailed');
    }
    this.#progress(run, 'verify', 1, 1);
    return { python, ocp, triangles, ms: Date.now() - started };
  }

  // ---- 取り除き ----

  async #remove(run: Running): Promise<void> {
    const p = this.#paths;
    const record = readCadRecord(p.install, p.root, this.#platform);
    if (existsSync(p.root)) writeCadJob(p.job, { op: 'remove', version: record.kind === 'ok' ? record.record.current.version : null, startedAt: this.#now().toISOString(), created: [] });
    this.#progress(run, 'cleanup', 0, 1);
    this.#removeTree();
    this.#progress(run, 'cleanup', 1, 1);
  }

  /** install.json → 木 → job.json → 空なら導入先の順に消す。消せないものは残して次の片付けに回す(job.json を残す)。 */
  #removeTree(): void {
    const p = this.#paths;
    let left = !this.#tryRm(p.install);
    for (const path of [p.versions, p.python, p.uvCache, p.work]) if (!this.#tryRm(path)) left = true;
    if (left) return;
    this.#tryRm(p.job);
    try {
      if (existsSync(p.root) && readdirSync(p.root).length === 0) rmdirSync(p.root);
    } catch {
      // 残す。
    }
  }

  // ---- 部品 ----

  #check(): Promise<CadCheckRow[]> {
    if (this.#deps.check !== undefined) return this.#deps.check();
    return runCadCheck({
      platform: this.#platform,
      arch: this.#deps.arch ?? osArch(),
      root: this.#paths.root,
      freeDiskBytes:
        this.#deps.freeDiskBytes ??
        ((path) => {
          const s = statfsSync(path);
          return s.bavail * s.bsize;
        }),
      uv: this.#deps.uv,
      run: async (command, args) => {
        if (this.#closed) throw new Error('closed');
        const r = await runCadChild(this.#spawn, command, args, { env: cadBaseEnv(this.#env, false) });
        if (r.spawnFailed) throw new Error('spawn');
        return { status: r.code };
      },
    });
  }

  /** createVenv へ渡す口(§66.3)。許した変数とプロキシに uv の変数を重ね、終了コードを返す。中止は Cancelled で投げる。 */
  #pyenvRun(run: Running): PyenvRun {
    return async (command, args, options) => {
      const r = await this.#child(run, command, args, { cwd: options.cwd, env: { ...cadBaseEnv(this.#env, true), ...options.env } });
      return r.spawnFailed ? null : r.code;
    };
  }

  async #child(run: Running, command: string, args: readonly string[], options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv }): Promise<{ code: number | null; spawnFailed: boolean; error: string | null; result: Readonly<Record<string, unknown>> | null }> {
    this.#checkAborted(run);
    const r = await runCadChild(this.#spawn, command, args, options, (child) => (run.child = child));
    this.#checkAborted(run);
    return r;
  }

  #checkAborted(run: Running): void {
    if (run.aborted || this.#closed) throw new Cancelled();
  }

  #stage(run: Running, stage: CadInstallStage): void {
    run.stage = stage;
    this.#deps.onJob?.(this.job);
    this.#progress(run, stage, 0, 1);
  }

  #progress(run: Running, stage: CadInstallStage, done: number, total: number, extra: Pick<CadInstallProgress, 'checks' | 'failure'> = {}): void {
    run.stage = stage;
    this.#deps.onProgress({ stage, done, total, ...extra });
  }

  #fail(run: Running, stage: CadInstallStage, reason: CadInstallReason): never {
    this.#progress(run, stage, 0, 1, { failure: reason });
    throw new CadJobError(reason);
  }

  #list(dir: string): string[] {
    try {
      return readdirSync(dir);
    } catch {
      return [];
    }
  }

  /** 消す。消せなければ偽(次の片付けに回す)。 */
  #tryRm(path: string): boolean {
    try {
      (this.#deps.rm ?? ((p: string) => rmSync(p, { recursive: true, force: true })))(path);
      return true;
    } catch {
      return false;
    }
  }

  #now(): Date {
    return this.#deps.now?.() ?? new Date();
  }
}

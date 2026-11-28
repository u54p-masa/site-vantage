// CAD 変換の部品の変換 1 本の実行と待ち行列(詳細設計 §67.5.1・§67.7)。1 本ずつ流し、他は待ち行列で待つ。時間切れは置かない。
// 作業フォルダ work/<実行の ID>/ に main が決めた名前(in.<形式>・out.glb)で書き、版の環境の Python で sv_cad convert を流し、
// できた GLB を glbToOcct で組み直して返す。片付けは成否・取り消しにかかわらず finally で作業フォルダを消す。
// 返す値に子の出力の原文・パス・要求 ID を載せない(実行の ID は randomUUID で作り、要求 ID をパスに使わない)。
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CAD_LIMITS, type CadConvertReason } from '../../shared/cad-api.ts';
import type { OcctFormat, OcctReadResult } from '../../shared/occt-result.ts';
import { type ChildLike, type SpawnLike, nodeSpawn } from '../ai/install-job.ts';
import { cadBaseEnv, cadPythonEnv, killCadChild, runCadChild } from './cad-install-job.ts';
import { cadPaths, cadVersionPaths } from './cad-paths.ts';
import { GlbError, glbToOcct } from './glb-to-occt.ts';

/** 形式ごとの面の割り方(wasm の occt.worker.ts の deflectionParamsFor と同じ値。§67.7)。 */
export const CAD_DEFLECTION: Readonly<Record<OcctFormat, { readonly linear: string; readonly angular: string }>> = {
  step: { linear: '0.01', angular: '1.0' },
  iges: { linear: '0.005', angular: '0.5' },
  brep: { linear: '0.005', angular: '0.5' },
};

/** 子の error の行の kind → 理由(§67.5.1)。知らない kind は convertFailed。 */
const ERROR_KINDS: Readonly<Record<string, CadConvertReason>> = { env: 'envBroken', read: 'readFailed', empty: 'empty', mesh: 'meshFailed', write: 'writeFailed' };

export type CadConvertOutcome = { readonly ok: true; readonly value: OcctReadResult } | { readonly ok: false; readonly reason: CadConvertReason };

export interface CadConvertDeps {
  readonly root: string;
  /** 導入済みの版(変換を受ける時点の current)。 */
  readonly version: () => string | null;
  /** 子が環境の壊れ(envBroken)で終わった。 */
  readonly onEnvBroken: () => void;
  /** 変換の子が動き始めた・終わった。 */
  readonly onConverting?: (converting: boolean) => void;
  readonly platform?: NodeJS.Platform;
  readonly system32?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly spawn?: SpawnLike;
  readonly killPid?: (pid: number) => void;
  readonly randomId?: () => string;
  /** GLB の大きさ(既定は statSync)。 */
  readonly sizeOf?: (path: string) => number;
}

interface Job {
  readonly requestId: string;
  readonly format: OcctFormat;
  readonly bytes: Uint8Array;
  readonly resolve: (outcome: CadConvertOutcome) => void;
  cancelled: boolean;
  child: ChildLike | null;
  done: Promise<void>;
  finish: () => void;
}

export class CadConvertRunner {
  readonly #deps: CadConvertDeps;
  readonly #platform: NodeJS.Platform;
  readonly #spawn: SpawnLike;
  readonly #env: NodeJS.ProcessEnv;
  readonly #queue: Job[] = [];
  #running: Job | null = null;
  /** アプリの終了で閉じた(以後の要求は子を起こさず cancelled。§67.4.1)。 */
  #closed = false;

  constructor(deps: CadConvertDeps) {
    this.#deps = deps;
    this.#platform = deps.platform ?? process.platform;
    this.#spawn = deps.spawn ?? nodeSpawn;
    this.#env = deps.env ?? process.env;
  }

  /** 実行中か待ちがある。 */
  get busy(): boolean {
    return this.#running !== null || this.#queue.length > 0;
  }

  get converting(): boolean {
    return this.#running !== null;
  }

  /** 未完了の要求 ID か(IPC の重なりの検査)。 */
  has(requestId: string): boolean {
    return this.#running?.requestId === requestId || this.#queue.some((j) => j.requestId === requestId);
  }

  convert(requestId: string, format: OcctFormat, bytes: Uint8Array): Promise<CadConvertOutcome> {
    if (this.#closed) return Promise.resolve({ ok: false, reason: 'cancelled' });
    return new Promise<CadConvertOutcome>((resolve) => {
      let finish: () => void = () => undefined;
      const done = new Promise<void>((r) => (finish = r));
      this.#queue.push({ requestId, format, bytes, resolve, cancelled: false, child: null, done, finish });
      this.#pump();
    });
  }

  /** 取り消し。待ちなら列から外し、実行中なら子の木を終わらせて、その変換が終わってから返る。知らない ID は何もしない。 */
  async cancel(requestId: string): Promise<void> {
    const queued = this.#queue.findIndex((j) => j.requestId === requestId);
    if (queued >= 0) {
      const [job] = this.#queue.splice(queued, 1);
      job!.resolve({ ok: false, reason: 'cancelled' });
      job!.finish();
      return;
    }
    const job = this.#running;
    if (job?.requestId !== requestId) return;
    job.cancelled = true;
    if (job.child !== null) await this.#kill(job.child);
    await job.done;
  }

  /**
   * アプリの終了(§67.4.1)。閉じた印を立て、待ち行列を cancelled で返し、実行中の子の木を終わらせる。
   * 待つのは子の停止だけで、実行の片付け(作業フォルダの削除)は待たない。止められなかった子の失敗は捨てる。
   */
  async shutdown(): Promise<void> {
    this.#closed = true;
    for (const job of this.#queue.splice(0)) {
      job.resolve({ ok: false, reason: 'cancelled' });
      job.finish();
    }
    const job = this.#running;
    if (job === null) return;
    job.cancelled = true;
    if (job.child !== null) await this.#kill(job.child).catch(() => undefined);
  }

  #kill(child: ChildLike): Promise<void> {
    return killCadChild(child, {
      platform: this.#platform,
      system32: this.#deps.system32 ?? join(this.#env['SystemRoot'] ?? 'C:\\Windows', 'System32'),
      spawn: this.#spawn,
      ...(this.#deps.killPid === undefined ? {} : { killPid: this.#deps.killPid }),
    });
  }

  #pump(): void {
    if (this.#running !== null || this.#closed) return;
    const job = this.#queue.shift();
    if (job === undefined) return;
    this.#running = job;
    this.#deps.onConverting?.(true);
    void this.#execute(job).then((outcome) => {
      this.#running = null;
      this.#deps.onConverting?.(false);
      job.resolve(outcome);
      job.finish();
      this.#pump();
    });
  }

  async #execute(job: Job): Promise<CadConvertOutcome> {
    const version = this.#deps.version();
    const env = version === null ? null : cadVersionPaths(this.#deps.root, version, this.#platform);
    if (env === null) return { ok: false, reason: 'notInstalled' };
    const dir = join(cadPaths(this.#deps.root).work, (this.#deps.randomId ?? randomUUID)());
    try {
      const input = join(dir, `in.${job.format}`);
      const output = join(dir, 'out.glb');
      try {
        mkdirSync(dir, { recursive: true });
        writeFileSync(input, job.bytes);
      } catch {
        return { ok: false, reason: 'convertFailed' };
      }
      const d = CAD_DEFLECTION[job.format];
      const args = ['-m', 'sv_cad', 'convert', '--in', input, '--out', output, '--format', job.format, '--linear-deflection', d.linear, '--angular-deflection', d.angular];
      const r = await runCadChild(this.#spawn, env.python, args, { cwd: dir, env: { ...cadBaseEnv(this.#env, false), ...cadPythonEnv(env.app) } }, (child) => (job.child = child));
      if (job.cancelled) return { ok: false, reason: 'cancelled' };
      if (r.spawnFailed) return { ok: false, reason: 'spawnFailed' };
      if (r.error !== null) return this.#failed(ERROR_KINDS[r.error] ?? 'convertFailed');
      if (r.code !== 0) return this.#failed(r.result === null ? 'envBroken' : 'convertFailed');
      if (r.result === null) return { ok: false, reason: 'convertFailed' };
      return this.#readGlb(job, output);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // 次の起動の片付け(§67.4.2 の 1)で消す。
      }
    }
  }

  #readGlb(job: Job, output: string): CadConvertOutcome {
    let bytes: Uint8Array;
    try {
      const size = (this.#deps.sizeOf ?? ((p: string) => statSync(p).size))(output);
      if (size > CAD_LIMITS.maxBytes) return { ok: false, reason: 'glbInvalid' };
      if (job.cancelled) return { ok: false, reason: 'cancelled' };
      bytes = new Uint8Array(readFileSync(output));
    } catch {
      return { ok: false, reason: job.cancelled ? 'cancelled' : 'glbInvalid' };
    }
    if (job.cancelled) return { ok: false, reason: 'cancelled' };
    try {
      return { ok: true, value: glbToOcct(bytes) };
    } catch (error) {
      return { ok: false, reason: error instanceof GlbError ? error.kind : 'glbInvalid' };
    }
  }

  #failed(reason: CadConvertReason): CadConvertOutcome {
    if (reason === 'envBroken') this.#deps.onEnvBroken();
    return { ok: false, reason };
  }
}

// CAD 変換の部品の窓口(詳細設計 §67.1.1・§67.2.4・§67.3)。状態 CadStatus の持ち主で、ジョブと変換の排他、cad:changed の送出、
// 使用量の測りを持つ。状態は記録・同梱の版・ジョブ・変換から求め、子を流さない。推論の部品の AiService とは互いに参照しない。
import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { CAD_EVENTS, type CadInstallOp, type CadInstallProgress, type CadStatus, cadUsable } from '../../shared/cad-api.ts';
import type { OcctFormat, OcctReadResult } from '../../shared/occt-result.ts';
import { type Result, err, ok } from '../../shared/result.ts';
import { CadConvertRunner, type CadConvertDeps } from './cad-convert-run.ts';
import { CadInstallJobs, CadJobError, type CadJobDeps } from './cad-install-job.ts';
import { cadPaths, readBundledCadVersion } from './cad-paths.ts';
import { readCadRecord } from './cad-record.ts';

export interface CadServiceDeps extends Omit<CadJobDeps, 'onProgress' | 'onJob' | 'bundledVersion'> {
  /** M→R の知らせ(cad:changed・cad:install-progress)。窓が閉じていれば何もしない。 */
  readonly send: (channel: string, payload: unknown) => void;
  readonly randomId?: CadConvertDeps['randomId'];
  readonly sizeOf?: CadConvertDeps['sizeOf'];
  /** 導入先の木の使用量(既定は lstat の合計。シンボリックリンクを辿らない)。 */
  readonly measure?: (root: string) => number;
}

/** 木の使用量(バイト)。シンボリックリンクはリンクそのものの大きさで数え、辿らない。 */
export function treeBytes(path: string): number {
  const st = lstatSync(path);
  if (!st.isDirectory()) return st.size;
  let total = 0;
  for (const name of readdirSync(path)) total += treeBytes(join(path, name));
  return total;
}

export class CadService {
  readonly #deps: CadServiceDeps;
  readonly #jobs: CadInstallJobs;
  readonly #runner: CadConvertRunner;
  readonly #platform: NodeJS.Platform;
  /** 変換で環境が壊れているのが分かった(メモリにだけ持つ。導入・更新・再起動で消える)。 */
  #envBroken = false;
  #cleaned = false;

  constructor(deps: CadServiceDeps) {
    this.#deps = deps;
    this.#platform = deps.platform ?? process.platform;
    this.#jobs = new CadInstallJobs({
      ...deps,
      bundledVersion: () => readBundledCadVersion(deps.bundledDir),
      onProgress: (progress: CadInstallProgress) => deps.send(CAD_EVENTS.installProgress, progress),
      onJob: () => this.#changed(),
    });
    this.#runner = new CadConvertRunner({
      root: deps.root,
      version: () => {
        const r = readCadRecord(cadPaths(deps.root).install, deps.root, this.#platform);
        return r.kind === 'ok' ? r.record.current.version : null;
      },
      onEnvBroken: () => {
        this.#envBroken = true;
        this.#changed();
      },
      platform: this.#platform,
      ...(deps.system32 === undefined ? {} : { system32: deps.system32 }),
      ...(deps.env === undefined ? {} : { env: deps.env }),
      ...(deps.spawn === undefined ? {} : { spawn: deps.spawn }),
      ...(deps.killPid === undefined ? {} : { killPid: deps.killPid }),
      ...(deps.randomId === undefined ? {} : { randomId: deps.randomId }),
      ...(deps.sizeOf === undefined ? {} : { sizeOf: deps.sizeOf }),
    });
  }

  /** アプリの起動の後の未完の片付け(§67.4.2)。 */
  start(): void {
    this.#cleanup();
  }

  /** 今の状態。初回は未完の片付けを流す。使用量は問うたびに測り直す。 */
  status(): Result<CadStatus> {
    if (!this.#cleaned) this.#cleanup();
    return ok(this.#status());
  }

  /** 導入・更新・取り除き。他のジョブか変換が動いていれば busy。ジョブの終わりで返る。 */
  async install(op: CadInstallOp): Promise<Result<void>> {
    if (this.#jobs.job !== null || this.#runner.busy) return err('busy');
    if (op !== 'remove') this.#envBroken = false;
    try {
      await this.#jobs.run(op);
      if (op === 'remove') this.#envBroken = false;
      return ok(undefined);
    } catch (error) {
      if (error instanceof CadJobError) return err('cad', { reason: error.reason });
      return err('cad', { reason: op === 'remove' ? 'recordBroken' : 'envFailed' });
    } finally {
      this.#changed();
    }
  }

  async installCancel(): Promise<Result<void>> {
    await this.#jobs.cancel();
    return ok(undefined);
  }

  /** 変換。使えない状態(cadUsable が偽)なら notInstalled で子を起こさない。 */
  async convert(requestId: string, format: OcctFormat, bytes: Uint8Array): Promise<Result<OcctReadResult>> {
    if (!cadUsable(this.#status(false))) return err('cad', { reason: 'notInstalled' });
    const outcome = await this.#runner.convert(requestId, format, bytes);
    return outcome.ok ? ok(outcome.value) : err('cad', { reason: outcome.reason });
  }

  async convertCancel(requestId: string): Promise<Result<void>> {
    await this.#runner.cancel(requestId);
    return ok(undefined);
  }

  /**
   * アプリの終了のときの子の停止(§67.4.1)。導入のジョブと変換の実行の両方の終了の口を呼び、子の停止だけを待つ。
   * ジョブの片付けは待たず job.json を残す(次の起動の §67.4.2 で片付ける)。
   */
  async shutdown(): Promise<void> {
    // 片方が失敗しても他方を止める。止められなかった失敗は捨てる。
    await Promise.all([this.#jobs.shutdown().catch(() => undefined), this.#runner.shutdown().catch(() => undefined)]);
  }

  /** 未完了の要求 ID か(IPC の重なりの検査)。 */
  hasRequest(requestId: string): boolean {
    return this.#runner.has(requestId);
  }

  #cleanup(): void {
    if (this.#jobs.job !== null || this.#runner.busy) return;
    this.#cleaned = true;
    try {
      this.#jobs.cleanupLeftover();
    } catch {
      // 消せないものは次に回す。
    }
  }

  #status(measure = true): CadStatus {
    const paths = cadPaths(this.#deps.root);
    const record = readCadRecord(paths.install, paths.root, this.#platform);
    const bundledVersion = readBundledCadVersion(this.#deps.bundledDir);
    const current = record.kind === 'ok' ? record.record.current : null;
    let diskBytes: number | null = null;
    if (measure && record.kind !== 'none' && existsSync(paths.root)) {
      try {
        diskBytes = (this.#deps.measure ?? treeBytes)(paths.root);
      } catch {
        diskBytes = null;
      }
    }
    return {
      installed: current !== null,
      version: current?.version ?? null,
      pythonVersion: current?.pythonVersion ?? null,
      ocpVersion: current?.ocpVersion ?? null,
      bundledVersion,
      updateOffered: current !== null && current.version !== bundledVersion,
      diskBytes,
      broken: record.kind === 'broken' ? 'recordBroken' : this.#envBroken && current !== null ? 'envBroken' : null,
      job: this.#jobs.job,
      converting: this.#runner.converting,
    };
  }

  #changed(): void {
    this.#deps.send(CAD_EVENTS.changed, this.#status());
  }
}

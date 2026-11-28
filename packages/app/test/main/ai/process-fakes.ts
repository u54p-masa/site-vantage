// InferenceProcess の試験の偽(詳細設計 §15.14):標準入出力を持つ偽の子・偽の spawn・偽の RunCommand・偽の inference-client。
// 偽の子は ChildLike(ChildProcess の使う部分)だけを持ち、偽の HTTP の相手は InferenceClient の型そのまま。
import { EventEmitter } from 'node:events';
import type { ClientResult, HealthValue, HelloValue, InferenceClient, InferenceConnection } from '../../../src/main/ai/inference-client.ts';
import type { ChildLike, InferenceProcessDeps, LaunchPlan, SpawnOptions } from '../../../src/main/ai/inference-process.ts';
import { InferenceProcess } from '../../../src/main/ai/inference-process.ts';
import type { RunCommand, RunOptions, RunResult } from '../../../src/main/ai/listen-check.ts';

export class FakeChild extends EventEmitter implements ChildLike {
  readonly pid: number | undefined;
  readonly written: string[] = [];
  stdinEnded = false;
  readonly kills: (NodeJS.Signals | undefined)[] = [];
  exited = false;
  readonly stdin = {
    write: (chunk: string): boolean => {
      this.written.push(chunk);
      this.onStdin?.(chunk);
      return true;
    },
    end: (): void => {
      this.stdinEnded = true;
    },
  };
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  onStdin: ((chunk: string) => void) | null = null;

  constructor(pid: number | undefined) {
    super();
    this.pid = pid;
  }

  /** 真なら kill で終わる(実物の SIGKILL と同じ)。 */
  exitOnKill = false;

  kill(signal?: NodeJS.Signals): boolean {
    this.kills.push(signal);
    if (this.exitOnKill) queueMicrotask(() => this.exit(null));
    return true;
  }

  out(text: string): void {
    this.stdout.emit('data', Buffer.from(text));
  }

  err(text: string): void {
    this.stderr.emit('data', Buffer.from(text));
  }

  exit(code: number | null = 0): void {
    if (this.exited) return;
    this.exited = true;
    this.emit('exit', code, null);
  }
}

export interface SpawnCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: SpawnOptions;
  readonly child: FakeChild;
}

export interface RunCall {
  readonly command: string;
  readonly args: readonly string[];
  readonly options: RunOptions | undefined;
}

export const READY = (port: number, pid: number, api = 1): string => `${JSON.stringify({ sv: 'ready', api, port, pid })}\n`;

/** 偽の HTTP の相手の振る舞い。既定は hello が正しく返り、health が idle。 */
export interface ClientScript {
  hello?: (conn: InferenceConnection, challenge: string) => Promise<ClientResult<HelloValue>>;
  health?: (conn: InferenceConnection) => Promise<ClientResult<HealthValue>>;
}

export const healthValue = (state: HealthValue['state']): HealthValue => ({ state, tier: 2, precision: 'bf16', form: 'native', models: [], gpuMemoryUsedMiB: 0 });
export const ok = <T>(value: T): ClientResult<T> => ({ ok: true, value });
export const clientFail = (kind: 'timeout' | 'network' | 'response' | 'loading' | 'cancelled' | 'gpuMemory' | 'modelFailed' | 'badRequest' | 'busy' | 'memory' | 'disk' | 'ocrStart' | 'tooLarge'): ClientResult<never> => ({
  ok: false,
  error: { kind, fatal: kind === 'response' || kind === 'badRequest' || kind === 'busy' },
});
/** 解けない約束(応答を返さない相手)。 */
export const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

export interface Harness {
  readonly process: InferenceProcess;
  readonly spawns: SpawnCall[];
  readonly runs: RunCall[];
  readonly states: string[];
  readonly calls: { op: string; conn: InferenceConnection; arg?: unknown }[];
  readonly client: InferenceClient;
  /** 次の子の pid と、準備の行で名乗る pid とポート。 */
  ready: { port: number; pid: number; auto: boolean; line?: (port: number, pid: number) => string };
  script: ClientScript & Partial<Pick<InferenceClient, 'segment' | 'translate' | 'plateDetect' | 'readText' | 'cancel' | 'shutdown' | 'meshOpen' | 'meshPart' | 'meshClose' | 'jobProgress' | 'meshResult' | 'panoDepth' | 'meshCompare' | 'bimExport'>>;
  runResult: (command: string, args: readonly string[]) => RunResult | Promise<RunResult>;
  listenDirect: (port: number, pid: number) => Promise<boolean>;
  listenWindows: InferenceProcessDeps['listenWindows'];
  plan: LaunchPlan | null;
  /** 真なら spawn が例外を投げる(起動できない実行ファイル)。 */
  spawnError: boolean;
  /** 真なら偽の子が kill で終わる。 */
  exitOnKill: boolean;
  readonly last: () => FakeChild;
}

export function makeHarness(root: string, over: Partial<Pick<InferenceProcessDeps, 'platform' | 'env' | 'randomBytes'>> = {}): Harness {
  const spawns: SpawnCall[] = [];
  const runs: RunCall[] = [];
  const states: string[] = [];
  const calls: Harness['calls'] = [];
  let nextChildPid = 9000;
  const h = {
    spawns,
    runs,
    states,
    calls,
    ready: { port: 50123, pid: 4321, auto: true },
    spawnError: false,
    exitOnKill: false,
    script: {},
    runResult: () => ({ code: 0, stdout: '' }),
    listenDirect: async () => true,
    listenWindows: async () => [],
    plan: {
      form: 'native',
      version: '1.2.3',
      sidecar: { command: 'python', args: ['-m', 'sv_inference'] },
      scriptsDir: '/inf/versions/1.2.3/.venv/Scripts',
      hfHome: '/inf/models',
      cudaDevice: 0,
      root,
      wslExe: 'wsl.exe',
    },
    last: () => {
      const s = spawns[spawns.length - 1];
      if (s === undefined) throw new Error('no child');
      return s.child;
    },
  } as unknown as Harness;
  const client: InferenceClient = {
    hello: async (conn, challenge, _o) => {
      calls.push({ op: 'hello', conn, arg: challenge });
      if (h.script.hello) return h.script.hello(conn, challenge);
      const form = h.plan?.form ?? 'native';
      return ok({ apiVersion: 1, port: h.ready.port, pid: h.ready.pid, form, challenge, serverTime: Date.now(), offsetMs: 0 });
    },
    health: async (conn, _o) => {
      calls.push({ op: 'health', conn });
      return h.script.health ? h.script.health(conn) : ok(healthValue('idle'));
    },
    translate: async (conn, text, o) => {
      calls.push({ op: 'translate', conn, arg: text });
      return h.script.translate ? h.script.translate(conn, text, o) : ok({ phrase: 'x' });
    },
    segment: async (conn, req, o) => {
      calls.push({ op: 'segment', conn, arg: req });
      return h.script.segment ? h.script.segment(conn, req, o) : ok({ requestId: req.requestId, tier: 2, precision: 'bf16', faces: [] });
    },
    plateDetect: async (conn, req, o) => {
      calls.push({ op: 'plateDetect', conn, arg: req });
      return h.script.plateDetect ? h.script.plateDetect(conn, req, o) : ok({ requestId: req.requestId, tier: 2, precision: 'bf16', models: [], faces: [] });
    },
    readText: async (conn, req, o) => {
      calls.push({ op: 'readText', conn, arg: req });
      return h.script.readText ? h.script.readText(conn, req, o) : ok({ requestId: req.requestId, status: 'ok', model: { id: 'm', revision: 'r' } });
    },
    cancel: async (conn, id, o) => {
      calls.push({ op: 'cancel', conn, arg: id });
      return h.script.cancel ? h.script.cancel(conn, id, o) : ok({ found: true });
    },
    shutdown: async (conn, o) => {
      calls.push({ op: 'shutdown', conn });
      return h.script.shutdown ? h.script.shutdown(conn, o) : ok({});
    },
    // メッシュ化の口(詳細設計 §17.3.4)。既定は成功の答え。
    meshOpen: async (conn, body, o) => {
      calls.push({ op: 'meshOpen', conn, arg: body });
      return h.script.meshOpen ? h.script.meshOpen(conn, body, o) : ok({ requestId: body.requestId });
    },
    meshPart: async (conn, requestId, seq, bytes, o, kind) => {
      calls.push({ op: 'meshPart', conn, arg: { requestId, seq, bytes, ...(kind === undefined || kind === 'meshBuild' ? {} : { kind }) } });
      return h.script.meshPart ? h.script.meshPart(conn, requestId, seq, bytes, o, kind) : ok({ received: seq });
    },
    meshClose: async (conn, body, o, kind) => {
      calls.push({ op: 'meshClose', conn, arg: kind === undefined || kind === 'meshBuild' ? body : { ...body, kind } });
      return h.script.meshClose ? h.script.meshClose(conn, body, o, kind) : ok({ started: true as const });
    },
    jobProgress: async (conn, requestId, o) => {
      calls.push({ op: 'jobProgress', conn, arg: requestId });
      return h.script.jobProgress ? h.script.jobProgress(conn, requestId, o) : ok({ state: 'running' as const });
    },
    meshResult: async (conn, requestId, seq, o, kind) => {
      calls.push({ op: 'meshResult', conn, arg: { requestId, seq, ...(kind === undefined || kind === 'meshBuild' ? {} : { kind }) } });
      return h.script.meshResult ? h.script.meshResult(conn, requestId, seq, o, kind) : ok(new Uint8Array([seq]));
    },
    panoDepth: async (conn, req, o) => {
      calls.push({ op: 'panoDepth', conn, arg: req });
      return h.script.panoDepth ? h.script.panoDepth(conn, req, o) : ok({ requestId: req.requestId, status: 'ok' as const, model: 'dap', precision: 'fp16', depth: new Float32Array(req.width * req.height) });
    },
    meshCompare: async (conn, req, o) => {
      calls.push({ op: 'meshCompare', conn, arg: req });
      return h.script.meshCompare ? h.script.meshCompare(conn, req, o) : ok({ requestId: req.requestId, faces: [], model: 'qwen', tier: 2 });
    },
    bimExport: async (conn, body, o) => {
      calls.push({ op: 'bimExport', conn, arg: body });
      return h.script.bimExport ? h.script.bimExport(conn, body, o) : ok({ kind: 'glbExport', bytes: new Uint8Array(4), count: 0 });
    },
  };
  const run: RunCommand = async (command, args, options) => {
    runs.push({ command, args, options });
    return h.runResult(command, args);
  };
  const process = new InferenceProcess({
    spawn: (command, args, options) => {
      if (h.spawnError) throw new Error('ENOENT');
      const child = new FakeChild(nextChildPid++);
      child.exitOnKill = h.exitOnKill;
      spawns.push({ command, args, options, child });
      child.onStdin = () => {
        if (h.ready.auto) queueMicrotask(() => child.out(h.ready.line ? h.ready.line(h.ready.port, h.ready.pid) : READY(h.ready.port, h.ready.pid)));
      };
      return child;
    },
    run,
    client,
    listenDirect: (port, pid) => h.listenDirect(port, pid),
    listenWindows: (port) => h.listenWindows(port),
    plan: () => h.plan,
    platform: over.platform ?? 'win32',
    env: over.env ?? { SystemRoot: 'C:\\Windows', TEMP: 'C:\\t', TMP: 'C:\\t', PATH: 'C:\\Windows\\system32' },
    now: () => Date.now(),
    ...(over.randomBytes === undefined ? {} : { randomBytes: over.randomBytes }),
  });
  process.onState((s) => states.push(s));
  Object.assign(h, { process, client });
  return h;
}

/** 偽の時計の下で、約束の連なりを流す。 */
export async function flush(vi: { advanceTimersByTimeAsync(ms: number): Promise<unknown> }, ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

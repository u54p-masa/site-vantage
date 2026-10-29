// 読み取りプロセスを世代で持つ(詳細設計 §4.20)。start は起こして port の両端を配り、commit(g) は g 以外を、discard(g) は g を止める。
// 止め方: shutdown を送って 5 秒まで待ち、過ぎたら kill して作業領域を消す。止める指示の無い終了も消し、今の世代ならレンダラへ知らせる。
import type { HostToReader, ReaderToHost } from '../shared/protocol.ts';

/** utilityProcess の使う口。 */
export interface ReaderProcess {
  readonly pid: number | undefined;
  postMessage(message: HostToReader, transfer?: unknown[]): void;
  on(event: 'exit', listener: (code: number) => void): unknown;
  on(event: 'message', listener: (message: ReaderToHost) => void): unknown;
  kill(): boolean;
}

export interface ReaderHostDeps {
  fork(): ReaderProcess;
  /** port の組を作る(port1 は読み取りプロセス、port2 はレンダラへ)。 */
  createChannel(): { readonly port1: unknown; readonly port2: unknown };
  sendPortToRenderer(generation: number, port: unknown): void;
  onUnexpectedExit(generation: number): void;
  removeWorkDirs(pid: number): Promise<void>;
  readonly stopTimeoutMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}

interface Entry {
  readonly generation: number;
  readonly process: ReaderProcess;
  readonly pid: number | undefined;
  workDir: string | null;
  stopping: Promise<void> | null;
  exited: boolean;
  readonly exitWaiters: (() => void)[];
}

export interface ReaderInfo {
  readonly generation: number;
  readonly pid: number | undefined;
  readonly workDir: string | null;
}

export const STOP_TIMEOUT_MS = 5000;

export class ReaderHost {
  readonly #deps: ReaderHostDeps;
  readonly #entries = new Map<number, Entry>();
  #next = 1;
  #current: number | null = null;

  constructor(deps: ReaderHostDeps) {
    this.#deps = deps;
  }

  get current(): number | null {
    return this.#current;
  }

  info(): ReaderInfo[] {
    return [...this.#entries.values()].map((e) => ({ generation: e.generation, pid: e.pid, workDir: e.workDir }));
  }

  /** 新しい世代を起こして port を配る。 */
  start(): number {
    const generation = this.#next++;
    const child = this.#deps.fork();
    const entry: Entry = { generation, process: child, pid: child.pid, workDir: null, stopping: null, exited: false, exitWaiters: [] };
    this.#entries.set(generation, entry);
    child.on('message', (message: ReaderToHost) => {
      if (message.t === 'workDir') entry.workDir = message.path;
    });
    child.on('exit', () => {
      entry.exited = true;
      for (const w of entry.exitWaiters.splice(0)) w();
      if (entry.stopping === null) {
        // 止める指示の無い終了(異常終了)。
        this.#entries.delete(generation);
        if (entry.pid !== undefined) void this.#deps.removeWorkDirs(entry.pid);
        if (this.#current === generation) {
          this.#current = null;
          this.#deps.onUnexpectedExit(generation);
        }
      }
    });
    const { port1, port2 } = this.#deps.createChannel();
    child.postMessage({ t: 'init' }, [port1]);
    this.#deps.sendPortToRenderer(generation, port2);
    return generation;
  }

  /** g を今のものにし、他を止める。 */
  async commit(generation: number): Promise<void> {
    if (!this.#entries.has(generation)) return;
    this.#current = generation;
    await Promise.all([...this.#entries.keys()].filter((g) => g !== generation).map((g) => this.stop(g)));
  }

  /** g を止める。 */
  async discard(generation: number): Promise<void> {
    if (this.#current === generation) this.#current = null;
    await this.stop(generation);
  }

  /** 全世代を止める(アプリの終了)。 */
  async stopAll(): Promise<void> {
    this.#current = null;
    await Promise.all([...this.#entries.keys()].map((g) => this.stop(g)));
  }

  /** 今の読み取りプロセスを kill する(試験用。異常終了として扱う)。 */
  killCurrent(): boolean {
    const entry = this.#current === null ? undefined : this.#entries.get(this.#current);
    return entry === undefined ? false : entry.process.kill();
  }

  stop(generation: number): Promise<void> {
    const entry = this.#entries.get(generation);
    if (entry === undefined) return Promise.resolve();
    if (entry.stopping !== null) return entry.stopping;
    entry.stopping = (async () => {
      const exited = new Promise<void>((resolve) => {
        if (entry.exited) resolve();
        else entry.exitWaiters.push(resolve);
      });
      if (!entry.exited) {
        try {
          entry.process.postMessage({ t: 'shutdown' });
        } catch {
          // 既に終わりかけている。
        }
        const setTimer = this.#deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
        const clearTimer = this.#deps.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
        let timedOut = false;
        const timer = setTimer(() => {
          timedOut = true;
          entry.process.kill();
        }, this.#deps.stopTimeoutMs ?? STOP_TIMEOUT_MS);
        await exited;
        clearTimer(timer);
        if (timedOut && entry.pid !== undefined) await this.#deps.removeWorkDirs(entry.pid);
      }
      this.#entries.delete(generation);
    })();
    return entry.stopping;
  }
}

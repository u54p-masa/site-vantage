// 読み取りプロセスを世代で持つ(詳細設計 §4.20)。start は起こして port の両端を配り、commit(g) は g 以外を、discard(g) は g を止める。
// 止め方: shutdown を送って 5 秒まで待ち、過ぎたら kill して作業領域を消す。止める指示の無い終了も消し、今の世代ならレンダラへ知らせる。
// pid は fork の直後には無い(utilityProcess は spawn の後に pid が付き、exit の後に消える)ので、spawn の時点で控える。
// start は Node の確かめ(NodeLocator)の終わりを待ってから起こし、init でマスクのヘルパーの起こし方(maskService)を渡す(詳細設計 §3.15・§4.29)。
import type { HostToReader, MaskServiceLaunch, ReaderToHost } from '../shared/protocol.ts';

/** utilityProcess の使う口。 */
export interface ReaderProcess {
  readonly pid: number | undefined;
  postMessage(message: HostToReader, transfer?: unknown[]): void;
  on(event: 'spawn', listener: () => void): unknown;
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
  /** 一時作業領域を作る親フォルダ。あれば init で読み取りプロセスへ渡す(無ければ読み取りプロセスの OS の一時フォルダ)。 */
  readonly workRoot?: string;
  /** マスクのヘルパーの起こし方(Node の確かめの終わりを待つ。null は Node が使えない)。省けば init に載せない。 */
  readonly maskService?: () => Promise<MaskServiceLaunch | null>;
  readonly stopTimeoutMs?: number;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
}

interface Entry {
  readonly generation: number;
  readonly process: ReaderProcess;
  /** spawn で控えた pid(spawn の前と、spawn せずに終わった子は undefined)。 */
  pid: number | undefined;
  workDir: string | null;
  stopping: Promise<void> | null;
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
  #nextQuery = 1;
  readonly #pidQueries = new Map<number, (pid: number | null) => void>();

  constructor(deps: ReaderHostDeps) {
    this.#deps = deps;
  }

  get current(): number | null {
    return this.#current;
  }

  info(): ReaderInfo[] {
    return [...this.#entries.values()].map((e) => ({ generation: e.generation, pid: e.pid, workDir: e.workDir }));
  }

  /** 新しい世代を起こして port を配る。pid は spawn で控える(§4.20)。Node の確かめの終わりを待ってから起こす(§4.29)。 */
  start(): Promise<number> {
    const generation = this.#next++;
    // maskService を持たないときは待たずにその場で起こす(fork は呼んだ時点で済む)。
    if (this.#deps.maskService === undefined) return Promise.resolve(this.#launch(generation, undefined));
    return this.#deps.maskService().then((maskService) => this.#launch(generation, maskService));
  }

  #launch(generation: number, maskService: MaskServiceLaunch | null | undefined): number {
    const child = this.#deps.fork();
    const entry: Entry = { generation, process: child, pid: child.pid, workDir: null, stopping: null, exitWaiters: [] };
    this.#entries.set(generation, entry);
    child.on('spawn', () => {
      entry.pid = child.pid;
    });
    child.on('message', (message: ReaderToHost) => {
      if (message.t === 'workDir') entry.workDir = message.path;
      else if (message.t === 'maskServicePid') {
        this.#pidQueries.get(message.requestId)?.(message.pid);
        this.#pidQueries.delete(message.requestId);
      }
    });
    child.on('exit', () => {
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
    child.postMessage(
      {
        t: 'init',
        ...(this.#deps.workRoot === undefined ? {} : { workRoot: this.#deps.workRoot }),
        ...(maskService === undefined ? {} : { maskService }),
      },
      [port1],
    );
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

  /** 今の読み取りプロセスのマスクのヘルパーの pid(試験用の口。読み取りプロセスに問い合わせる。無ければ null)。 */
  maskServicePid(): Promise<number | null> {
    const entry = this.#current === null ? undefined : this.#entries.get(this.#current);
    if (entry === undefined) return Promise.resolve(null);
    const requestId = this.#nextQuery++;
    return new Promise((resolve) => {
      this.#pidQueries.set(requestId, resolve);
      entry.process.postMessage({ t: 'maskServicePid', requestId });
    });
  }

  /** 今の読み取りプロセスにマスクのヘルパーの kill を頼む(試験用の口。異常終了として起こし直しの判定を通る)。 */
  killMaskService(): boolean {
    const entry = this.#current === null ? undefined : this.#entries.get(this.#current);
    if (entry === undefined) return false;
    entry.process.postMessage({ t: 'killMaskService' });
    return true;
  }

  stop(generation: number): Promise<void> {
    const entry = this.#entries.get(generation);
    if (entry === undefined) return Promise.resolve();
    if (entry.stopping !== null) return entry.stopping;
    entry.stopping = (async () => {
      // ここに来る entry はまだ exit していない(止める指示の無い exit は exit の時点で #entries から消し、
      // 止める指示の後の exit は stopping を持つので上で返る)。そのため「exit 済みなら待たない」枝は持たない。
      const exited = new Promise<void>((resolve) => entry.exitWaiters.push(resolve));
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
      this.#entries.delete(generation);
    })();
    return entry.stopping;
  }
}

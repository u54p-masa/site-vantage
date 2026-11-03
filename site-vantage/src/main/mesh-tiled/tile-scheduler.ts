// タイルの待ち行列と並行の状態機械 TileScheduler(詳細設計 §19.4.3〜§19.4.5、機能設計 §18.3.3・§18.9.2・§18.9.6)。
// 時計・IO・推論の口を知らず、出来事を受けて「次に行うこと」の列を返す。TiledService が行いを推論の口・MeshService・置き場への操作に移す。
// 不変条件: 準備中は 0 か 1、面張りの待ちは 0 か 1、面張り中は N 以下。準備中のタイルが無く、面張りの待ちも無いときだけ next に次のタイルを渡す。
import type { ErrorKind } from '../../shared/result.ts';
import type { TiledStopReason, TiledTileFailReason, TiledTileReason, TiledTileStep, TileState } from '../../shared/mesh-tiled-api.ts';

/** アプリと OS の分の PC のメモリ(§19.9)。 */
export const APP_MEMORY_RESERVE = 4 * 1024 ** 3;
/** 通信の失敗の連続で実行を止める数(§19.9)。 */
export const NETWORK_REPEAT_LIMIT = 3;
/** 連続に数える通信の種別(§19.4.5)。 */
export const NETWORK_CAUSES: readonly ErrorKind[] = ['network', 'offline', 'authRequired', 'forbidden'];

export interface SchedulerTile {
  readonly name: string;
  /** 目録の状態。流すのは wait のタイル(再開では呼ぶ側が failed を wait に戻して渡す)。 */
  readonly state: TileState;
  /** 前の世代のファイルを持つ(やり直しの途中)。 */
  readonly hasLevels?: boolean;
  /** 1 つの面張りの PC のメモリの見積もり(バイト)。 */
  readonly memory: number;
}

export interface TileSchedulerOptions {
  /** 蛇行の順の全タイル。 */
  readonly tiles: readonly SchedulerTile[];
  readonly n: number;
  /** 空きの PC のメモリ(バイト)。 */
  readonly freeMemory: number;
}

/** 出来事。free があれば先に空きのメモリを直してから扱う。 */
export type SchedulerEvent = (
  | { readonly type: 'next' }
  | { readonly type: 'prepared'; readonly tile: string }
  | { readonly type: 'result'; readonly tile: string }
  | { readonly type: 'finished'; readonly tile: string }
  | { readonly type: 'skip'; readonly tile: string; readonly reason: TiledTileReason }
  | { readonly type: 'fail'; readonly tile: string; readonly reason: TiledTileFailReason; readonly cause?: ErrorKind }
  | { readonly type: 'resource'; readonly tile: string; readonly resource: 'memory' | 'disk' }
  | { readonly type: 'stop'; readonly reason: 'inferenceDown' | 'workWrite' | 'disk' }
  | { readonly type: 'cancel' }
  | { readonly type: 'memory' }
) & { readonly free?: number };

/** 行い。 */
export type SchedulerAction =
  /** next にタイルを渡す(待たせていた next も含む)。 */
  | { readonly type: 'give'; readonly tile: string }
  /** next を待たせる。 */
  | { readonly type: 'hold' }
  /** next に「終わり」を返す(待たせていた next も含む)。 */
  | { readonly type: 'noMore' }
  /** 面張りを投入する。 */
  | { readonly type: 'submit'; readonly tile: string }
  /** 待ちに戻す(目録を書く)。 */
  | { readonly type: 'requeue'; readonly tile: string }
  /** 状態が決まった(目録を書く)。redoReason はやり直しの失敗の元の理由。 */
  | { readonly type: 'settle'; readonly tile: string; readonly state: 'done' | 'failed' | 'skipped'; readonly reason?: TiledTileReason; readonly cause?: ErrorKind; readonly redoReason?: TiledTileFailReason }
  | { readonly type: 'reduce'; readonly n: number }
  /** 実行を止めた(仕上げ中が済んだ後に 1 回)。reason が null なら取り消し。 */
  | { readonly type: 'stop'; readonly reason: TiledStopReason | null }
  /** 実行の終わり(1 回だけ)。 */
  | { readonly type: 'end' };

/** 実行の中のタイルの状態。目録の状態と、準備・面張りの待ち(queued)・面張り・仕上げ。 */
export type RunTileState = TileState | 'prepare' | 'queued' | 'build' | 'finish';

interface Entry {
  readonly name: string;
  state: RunTileState;
  readonly hasLevels: boolean;
  readonly memory: number;
}

export type SchedulerPhase = 'running' | 'stopping' | 'stopped' | 'ended';

export class TileScheduler {
  readonly #order: Entry[];
  readonly #byName = new Map<string, Entry>();
  #n: number;
  #free: number;
  #phase: SchedulerPhase = 'running';
  #held = false;
  #stopReason: TiledStopReason | null = null;
  /** 通信の失敗の連続(種別とタイル)。 */
  #netCause: ErrorKind | null = null;
  #netTiles: string[] = [];
  #reduced = false;

  constructor(options: TileSchedulerOptions) {
    this.#order = options.tiles.map((t) => ({ name: t.name, state: t.state, hasLevels: t.hasLevels === true, memory: t.memory }));
    for (const e of this.#order) this.#byName.set(e.name, e);
    this.#n = Math.max(1, Math.floor(options.n));
    this.#free = options.freeMemory;
  }

  get n(): number {
    return this.#n;
  }

  /** N を減らしたか(実行の終わりまで戻さない)。 */
  get reduced(): boolean {
    return this.#reduced;
  }

  get phase(): SchedulerPhase {
    return this.#phase;
  }

  get stopReason(): TiledStopReason | null {
    return this.#stopReason;
  }

  /** 待たせている next があるか。 */
  get holding(): boolean {
    return this.#held;
  }

  /** 準備中のタイルの名前。 */
  preparing(): string | null {
    return this.#find('prepare')?.name ?? null;
  }

  tileState(name: string): RunTileState | undefined {
    return this.#byName.get(name)?.state;
  }

  /** 実行の中のタイルの段取り(蛇行の順)。 */
  running(): { readonly name: string; readonly step: TiledTileStep }[] {
    return this.#order.filter((e) => isStep(e.state)).map((e) => ({ name: e.name, step: e.state === 'queued' ? 'wait' : (e.state as TiledTileStep) }));
  }

  /** 状態ごとの数(試験と進捗)。 */
  counts(): Readonly<Record<RunTileState, number>> {
    const c: Record<RunTileState, number> = { wait: 0, done: 0, failed: 0, skipped: 0, prepare: 0, queued: 0, build: 0, finish: 0 };
    for (const e of this.#order) c[e.state]++;
    return c;
  }

  /** 面張りの待ちのタイル。 */
  queued(): string | null {
    return this.#queuedEntry()?.name ?? null;
  }

  handle(event: SchedulerEvent): SchedulerAction[] {
    if (event.free !== undefined) this.#free = event.free;
    const out: SchedulerAction[] = [];
    if (this.#phase === 'stopped' || this.#phase === 'ended') return out;
    if (this.#phase === 'stopping') {
      this.#handleStopping(event, out);
      return out;
    }
    switch (event.type) {
      case 'next':
        this.#onNext(out);
        break;
      case 'prepared': {
        const e = this.#at(event.tile, 'prepare');
        if (e === null) return out;
        e.state = 'queued';
        this.#pump(out);
        break;
      }
      case 'result': {
        const e = this.#at(event.tile, 'build');
        if (e === null) return out;
        e.state = 'finish';
        this.#pump(out);
        break;
      }
      case 'finished': {
        const e = this.#at(event.tile, 'finish');
        if (e === null) return out;
        e.state = 'done';
        this.#resetNet();
        out.push({ type: 'settle', tile: e.name, state: 'done' });
        this.#pump(out);
        break;
      }
      case 'skip': {
        const e = this.#at(event.tile, 'prepare');
        if (e === null) return out;
        e.state = 'skipped';
        out.push({ type: 'settle', tile: e.name, state: 'skipped', reason: event.reason });
        this.#pump(out);
        break;
      }
      case 'fail': {
        const e = this.#byName.get(event.tile);
        if (e === undefined || !isStep(e.state)) return out;
        this.#settleFailed(e, event.reason, event.cause, out);
        if (event.reason === 'cloudUnreadable' && event.cause !== undefined && NETWORK_CAUSES.includes(event.cause)) {
          if (this.#netCause !== event.cause) this.#netTiles = [];
          this.#netCause = event.cause;
          this.#netTiles.push(e.name);
          if (this.#netTiles.length >= NETWORK_REPEAT_LIMIT) {
            for (const name of this.#netTiles) {
              const t = this.#byName.get(name)!;
              t.state = 'wait';
              out.push({ type: 'requeue', tile: name });
            }
            this.#resetNet();
            this.#beginStop('networkRepeated', out);
            return out;
          }
        } else {
          this.#resetNet();
        }
        this.#pump(out);
        break;
      }
      case 'resource': {
        const e = this.#at(event.tile, 'build');
        if (e === null) return out;
        if (this.#n >= 2) {
          this.#n -= 1;
          this.#reduced = true;
          e.state = 'wait';
          out.push({ type: 'reduce', n: this.#n }, { type: 'requeue', tile: e.name });
          this.#pump(out);
        } else {
          this.#beginStop(event.resource, out);
        }
        break;
      }
      case 'stop':
        this.#beginStop(event.reason, out);
        break;
      case 'cancel':
        this.#beginStop(null, out);
        break;
      case 'memory':
        this.#pump(out);
        break;
    }
    return out;
  }

  // ---- 内部 ----

  #find(state: RunTileState): Entry | undefined {
    return this.#order.find((e) => e.state === state);
  }

  #queuedEntry(): Entry | undefined {
    return this.#find(QUEUED);
  }

  #at(name: string, state: RunTileState): Entry | null {
    const e = this.#byName.get(name);
    return e !== undefined && e.state === state ? e : null;
  }

  #count(state: RunTileState): number {
    let n = 0;
    for (const e of this.#order) if (e.state === state) n++;
    return n;
  }

  #resetNet(): void {
    this.#netCause = null;
    this.#netTiles = [];
  }

  #settleFailed(e: Entry, reason: TiledTileFailReason, cause: ErrorKind | undefined, out: SchedulerAction[]): void {
    if (e.hasLevels) {
      e.state = 'done';
      out.push({ type: 'settle', tile: e.name, state: 'done', reason: 'redoFailed', redoReason: reason, ...(cause === undefined ? {} : { cause }) });
    } else {
      e.state = 'failed';
      out.push({ type: 'settle', tile: e.name, state: 'failed', reason, ...(cause === undefined ? {} : { cause }) });
    }
  }

  #onNext(out: SchedulerAction[]): void {
    // 準備中のタイルがあるうち・既に待たせているうちは受けない(受け口が invalidArgument にする)。
    if (this.#held || this.preparing() !== null) return;
    if (this.#queuedEntry() !== undefined) {
      this.#held = true;
      out.push({ type: 'hold' });
      return;
    }
    const w = this.#find('wait');
    if (w !== undefined) {
      w.state = 'prepare';
      out.push({ type: 'give', tile: w.name });
      return;
    }
    if (this.#active()) {
      this.#held = true;
      out.push({ type: 'hold' });
      return;
    }
    out.push({ type: 'noMore' });
    this.#checkEnd(out);
  }

  /** 準備・待ち・面張り・仕上げのどれかがある。 */
  #active(): boolean {
    return this.#order.some((e) => isStep(e.state));
  }

  /** 投入を試し、待たせた next に答え、終わりを確かめる。 */
  #pump(out: SchedulerAction[]): void {
    const q = this.#queuedEntry();
    if (q !== undefined && this.#count('build') < this.#n) {
      if (q.memory <= this.#free - APP_MEMORY_RESERVE) {
        q.state = 'build';
        out.push({ type: 'submit', tile: q.name });
      } else if (this.#count('build') === 0) {
        this.#beginStop('memory', out);
        return;
      }
    }
    if (this.#held && this.preparing() === null && this.#queuedEntry() === undefined) {
      const w = this.#find('wait');
      if (w !== undefined) {
        this.#held = false;
        w.state = 'prepare';
        out.push({ type: 'give', tile: w.name });
      } else if (!this.#active()) {
        this.#held = false;
        out.push({ type: 'noMore' });
      }
    }
    this.#checkEnd(out);
  }

  #checkEnd(out: SchedulerAction[]): void {
    // 待たせた next は #pump が先に noMore で答える(終わりの時点で準備中・待ち・面張りが無いため)。
    if (this.#phase !== 'running' || this.#active() || this.#find('wait') !== undefined) return;
    this.#phase = 'ended';
    out.push({ type: 'end' });
  }

  #beginStop(reason: TiledStopReason | null, out: SchedulerAction[]): void {
    this.#stopReason = reason;
    this.#held = false;
    for (const e of this.#order) {
      if (e.state === 'prepare' || e.state === QUEUED || e.state === 'build') {
        e.state = 'wait';
        out.push({ type: 'requeue', tile: e.name });
      }
    }
    this.#phase = 'stopping';
    this.#checkStopped(out);
  }

  #checkStopped(out: SchedulerAction[]): void {
    if (this.#phase === 'stopping' && this.#count('finish') === 0) {
      this.#phase = 'stopped';
      out.push({ type: 'stop', reason: this.#stopReason });
    }
  }

  /** 止める途中は仕上げ中のタイルの済み・失敗だけを受ける。 */
  #handleStopping(event: SchedulerEvent, out: SchedulerAction[]): void {
    if (event.type === 'finished') {
      const e = this.#at(event.tile, 'finish');
      if (e === null) return;
      e.state = 'done';
      out.push({ type: 'settle', tile: e.name, state: 'done' });
    } else if (event.type === 'fail') {
      const e = this.#at(event.tile, 'finish');
      if (e === null) return;
      this.#settleFailed(e, event.reason, event.cause, out);
    } else {
      return;
    }
    this.#checkStopped(out);
  }
}

const QUEUED: RunTileState = 'queued';
const STEPS: readonly RunTileState[] = ['prepare', 'queued', 'build', 'finish'];
const isStep = (s: RunTileState): boolean => STEPS.includes(s);

// 上面図を作る順と結果の持ち方(詳細設計 §76.2.1)。読み取りプロセスの側。
// 印のあるデータセットを位置の順に 1 つずつ作り、結果を bundle を閉じるまでメモリに持つ(ファイルに残さない)。
import type { TopViewFiles } from '../reader-protocol.ts';
import type { TopViewHost, TopViewWorkerData } from './top-view-host.ts';
import { topViewYaml } from './top-view.ts';

export type TopViewFailure = 'empty' | 'failed' | 'cloud';

export interface TopViewQueueOptions {
  /** 作るデータセットの要約の位置(この順に作る)。 */
  readonly positions: readonly number[];
  /** worker へ渡す材料(点群の解凍を待つ)。投げたら cloud、null(床の高さが無い)なら記録せず null。 */
  prepare(position: number): Promise<TopViewWorkerData | null>;
  readonly host: Pick<TopViewHost, 'build' | 'shutdown' | 'stopped'>;
  /** 作れなかった(止めた後は呼ばない)。投げても列は止まらない。 */
  failed(position: number, reason: TopViewFailure): void;
}

/** 位置ごとの結果(外から決める)。 */
interface Slot {
  readonly promise: Promise<TopViewFiles | null>;
  resolve(files: TopViewFiles | null): void;
}

function slot(): Slot {
  let resolve!: (files: TopViewFiles | null) => void;
  const promise = new Promise<TopViewFiles | null>((r) => (resolve = r));
  return { promise, resolve };
}

export class TopViewQueue {
  readonly #options: TopViewQueueOptions;
  readonly #slots = new Map<number, Slot>();
  #started = false;
  #stopped = false;

  constructor(options: TopViewQueueOptions) {
    this.#options = options;
    for (const position of options.positions) this.#slots.set(position, slot());
  }

  /** 作り始める(2 度目からは何もしない。止めた後も何もしない)。 */
  start(): void {
    if (this.#started || this.#stopped) return;
    this.#started = true;
    void this.#run();
  }

  /** その位置の結果(作り終えるまで待つ)。列に無い位置・作れなかった・止めたら null。 */
  get(position: number): Promise<TopViewFiles | null> {
    return this.#slots.get(position)?.promise ?? Promise.resolve(null);
  }

  /** 止める: 残りを作らず、待っている get を全部 null で終え、host の shutdown だけを待つ(解凍を待っている prepare は待たない。§76.2.3)。 */
  async shutdown(): Promise<void> {
    this.#stopped = true;
    for (const s of this.#slots.values()) s.resolve(null);
    await this.#options.host.shutdown();
  }

  get #halted(): boolean {
    return this.#stopped || this.#options.host.stopped;
  }

  async #run(): Promise<void> {
    for (const position of this.#options.positions) {
      if (this.#halted) return;
      let files: TopViewFiles | null;
      try {
        files = await this.#build(position);
      } catch {
        // build は投げない作りだが、投げても読み取りプロセスを落とさず、作れなかったものとして次へ進む。
        this.#fail(position, 'failed');
        files = null;
      }
      this.#slots.get(position)!.resolve(files);
    }
  }

  async #build(position: number): Promise<TopViewFiles | null> {
    let data: TopViewWorkerData | null;
    try {
      data = await this.#options.prepare(position);
    } catch {
      this.#fail(position, 'cloud');
      return null;
    }
    if (data === null || this.#halted) return null;
    const outcome = await this.#options.host.build(data);
    if (outcome.t === 'done') return { png: outcome.png, yaml: new TextEncoder().encode(topViewYaml(outcome.resolution, outcome.origin)) };
    this.#fail(position, outcome.t);
    return null;
  }

  #fail(position: number, reason: TopViewFailure): void {
    // 止めたことによる失敗(閉じた後の解凍の拒否・止めた worker の failed)は記録にしない。
    if (this.#halted) return;
    try {
      this.#options.failed(position, reason);
    } catch {
      // 知らせが投げても、処理されない拒否にせず次の位置へ進む(§76.2.1)。
    }
  }
}

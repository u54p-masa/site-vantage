// 進捗イベントの型と発行の口(詳細設計 §3.4)。呼ぶ頻度は間引かない(表示の間引きは受け手の責務)。

/** 段の並び。aggregate は export の平均色の集計(詳細設計 §5.10)で、集計が要らなければ来ない。 */
export const PROGRESS_PHASES = ['open', 'aggregate', 'transform', 'write', 'verify'] as const;

export type ProgressPhase = (typeof PROGRESS_PHASES)[number];

export interface ProgressEvent {
  readonly phase: ProgressPhase;
  /** その段で処理済みの件数(1 ずつ増え、最後が total)。 */
  readonly done: number;
  /** その段の総数。aggregate は集計する候補ノードの数、transform は変換の単位(nvr・八分木のノード・PLY)の数、write と verify はエントリ数。 */
  readonly total: number;
  /** 処理中のエントリ名。 */
  readonly entry: string;
}

export type ProgressListener = (event: ProgressEvent) => void;

/**
 * 段ごとに処理済みの件数を数えて onProgress を呼ぶ。transform と write は交互に来るので、件数は段ごとに別に持つ。
 * 受け手が投げた例外はそのまま呼び手へ伝える(書き出しの関数の境界で INTERNAL に包まれる)。
 */
export class ProgressReporter {
  readonly #listener: ProgressListener | undefined;
  readonly #done = new Map<ProgressPhase, number>();
  readonly #total = new Map<ProgressPhase, number>();

  constructor(listener?: ProgressListener) {
    this.#listener = listener;
  }

  /** 段の総数を決める(件数は 0 に戻す)。 */
  begin(phase: ProgressPhase, total: number): void {
    this.#total.set(phase, total);
    this.#done.set(phase, 0);
  }

  /** 段の処理済みを 1 つ進めて通知する。 */
  advance(phase: ProgressPhase, entry: string): void {
    const done = (this.#done.get(phase) ?? 0) + 1;
    this.#done.set(phase, done);
    this.#listener?.({ phase, done, total: this.#total.get(phase) ?? done, entry });
  }

  done(phase: ProgressPhase): number {
    return this.#done.get(phase) ?? 0;
  }

  total(phase: ProgressPhase): number {
    return this.#total.get(phase) ?? 0;
  }
}

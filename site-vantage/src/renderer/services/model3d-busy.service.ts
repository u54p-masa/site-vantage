// 書き込みの操作の排他と、処理中の札・読み込みの札の状態(詳細設計 §14.8.1、機能設計 §13.12.3)。
// 書き込みの操作は同時に 1 つだけで、札は 1 回の操作に 1 枚。段階が移るときは見出しと本文を替える。
import { computed, signal } from '@angular/core';

/** 書き込みの操作の種類。 */
export type Model3dOperationKind = 'place' | 'duplicate' | 'remove' | 'save' | 'edit' | 'register' | 'itemEdit' | 'itemRemove' | 'category' | 'conflictCopy';

/** 札の見出しの段階(機能設計 §13.12.3)。 */
export type BusyStage = 'verify' | 'prepare' | 'copy' | 'duplicate' | 'remove' | 'save' | 'edit' | 'register' | 'category';

export interface BusyCard {
  readonly kind: Model3dOperationKind;
  readonly stage: BusyStage;
  /** 準備・写しの進み(バイト)。無ければ null。 */
  readonly done: number | null;
  readonly total: number | null;
  /** 一括の「i / N」。無ければ null。 */
  readonly index: number | null;
  readonly count: number | null;
}

/** 読み込みの札(一括の表示は 1 枚にまとめて「n / m 件」)。 */
export interface LoadCard {
  readonly done: number;
  readonly total: number;
  /** 読み込み中のモデルの名前。 */
  readonly names: readonly string[];
}

const MIB = 1024 * 1024;

/** 札の MB(小数 1 桁。MB は 1,048,576 バイト)。 */
export function formatMb(bytes: number): string {
  return (bytes / MIB).toFixed(1);
}

/** 排他の持ち手。release の後の呼び出しは何もしない。 */
export class BusyLease {
  readonly #owner: Model3dBusyService;
  readonly #abort = new AbortController();
  #released = false;

  constructor(owner: Model3dBusyService) {
    this.#owner = owner;
  }

  /** 取りやめ(サイト・インスタンスの切り替え・終了の確定)で切れる。 */
  get signal(): AbortSignal {
    return this.#abort.signal;
  }

  get released(): boolean {
    return this.#released;
  }

  stage(stage: BusyStage): void {
    if (!this.#released) this.#owner._patch({ stage, done: null, total: null });
  }

  progress(done: number, total: number): void {
    if (!this.#released) this.#owner._patch({ done, total });
  }

  step(index: number, count: number): void {
    if (!this.#released) this.#owner._patch({ index, count });
  }

  /** 対象のモデル(変形を止める)。 */
  targets(ids: readonly string[]): void {
    if (!this.#released) this.#owner._targets(ids);
  }

  abort(): void {
    this.#abort.abort();
  }

  release(): void {
    if (this.#released) return;
    this.#released = true;
    this.#owner._release(this);
  }
}

export class Model3dBusyService {
  #lease: BusyLease | null = null;
  #idle: (() => void)[] = [];
  readonly card = signal<BusyCard | null>(null);
  /** 処理中の対象のモデルの ID。 */
  readonly targets = signal<ReadonlySet<string>>(new Set());
  /** 書き込みの操作のボタンを押せるか。 */
  readonly canWrite = computed(() => this.card() === null);
  readonly #loads = signal<{ readonly done: number; readonly names: ReadonlyMap<string, string>; readonly total: number }>({ done: 0, names: new Map(), total: 0 });
  readonly loadCard = computed<LoadCard | null>(() => {
    const l = this.#loads();
    return l.names.size === 0 ? null : { done: l.done, total: l.total, names: [...l.names.values()] };
  });

  /** 排他を取る。他の操作の途中なら null。 */
  acquire(kind: Model3dOperationKind, stage: BusyStage = 'prepare'): BusyLease | null {
    if (this.#lease !== null) return null;
    this.#lease = new BusyLease(this);
    this.card.set({ kind, stage, done: null, total: null, index: null, count: null });
    return this.#lease;
  }

  /** 今の操作を取りやめる(準備を捨て、成立した分は残す)。 */
  abortCurrent(): void {
    this.#lease?.abort();
  }

  /** 排他が解けるのを待つ。 */
  whenIdle(): Promise<void> {
    if (this.#lease === null) return Promise.resolve();
    return new Promise((resolve) => this.#idle.push(resolve));
  }

  /** 読み込みを始めた(同じ鍵は数え直さない)。 */
  beginLoad(key: string, name: string): void {
    this.#loads.update((l) => (l.names.has(key) ? l : { done: l.done, names: new Map(l.names).set(key, name), total: l.total + 1 }));
  }

  /** 読み込みを終えた。全部終われば札を消す。 */
  endLoad(key: string): void {
    this.#loads.update((l) => {
      if (!l.names.has(key)) return l;
      const names = new Map(l.names);
      names.delete(key);
      return names.size === 0 ? { done: 0, names, total: 0 } : { done: l.done + 1, names, total: l.total };
    });
  }

  /** @internal BusyLease から。 */
  _patch(patch: Partial<BusyCard>): void {
    this.card.update((c) => (c === null ? c : { ...c, ...patch }));
  }

  /** @internal */
  _targets(ids: readonly string[]): void {
    this.targets.set(new Set(ids));
  }

  /** @internal */
  _release(lease: BusyLease): void {
    if (this.#lease !== lease) return;
    this.#lease = null;
    this.card.set(null);
    this.targets.set(new Set());
    const idle = this.#idle;
    this.#idle = [];
    for (const resolve of idle) resolve();
  }
}

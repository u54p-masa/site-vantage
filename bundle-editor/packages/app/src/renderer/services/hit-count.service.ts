// 写るパノラマの数え上げの要求と結果(詳細設計 §5.23・§2.12)。契機のたびに 0.5 秒の待ちを張り直し、満了で全ボリュームと隠れの設定で
// 送る(前の要求は取り消す)。countProgress を鍵ごとに足し、一覧・属性・左の一覧の印はボリュームの今の鍵で結果を引いて描く。
import { signal } from '@angular/core';
import { volumeShapeKey } from '../../shared/edit-keys.ts';
import type { ProtocolError } from '../../shared/summary.ts';
import type { CountAvailability, CountResult } from '../edit/mask-list.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { errorCode, toProtocolError, type CountProgress, type MaskRequests, type MaskServiceState } from './edit-ports.ts';

/** 契機から送るまでの待ち(ms)。 */
export const COUNT_DEBOUNCE_MS = 500;

export interface HitCountDeps {
  readonly requests: Pick<MaskRequests, 'count'>;
  value(): ProjectValue | null;
}

export class HitCountService {
  readonly #deps: HitCountDeps;
  readonly results = signal<ReadonlyMap<string, CountResult>>(new Map());
  readonly availability = signal<CountAvailability>('unavailable');
  /** 数えられなかった理由(状態の欄に出す)。 */
  readonly error = signal<ProtocolError | null>(null);
  #state: MaskServiceState = 'unavailable';
  #timer: ReturnType<typeof setTimeout> | null = null;
  #controller: AbortController | null = null;
  #keys = new Set<string>();
  #exporting = false;

  constructor(deps: HitCountDeps) {
    this.#deps = deps;
  }

  /** ヘルパーの状態。unavailable・stopped は送らず「—」、ready で数え直す。starting の間は読み取りプロセスが控えるので何もしない。 */
  setServiceState(state: MaskServiceState): void {
    const before = this.#state;
    this.#state = state;
    if (state === 'unavailable' || state === 'stopped') {
      this.#cancel();
      this.availability.set('unavailable');
      return;
    }
    if (this.availability() === 'unavailable') this.availability.set('available');
    if (state === 'ready' && before !== 'ready') this.schedule();
  }

  /** 値が変わった。今の値に新しい鍵が現れたときだけ数え直しを予約する(削除・名前・処理の変更では送らない)。使われなくなった鍵の結果は捨てる。 */
  valueChanged(): void {
    const value = this.#deps.value();
    const keys = keysOf(value);
    const grown = [...keys].some((k) => !this.#keys.has(k));
    this.#keys = keys;
    const pruned = new Map([...this.results()].filter(([k]) => keys.has(k)));
    if (pruned.size !== this.results().size) this.results.set(pruned);
    if (grown) this.schedule();
  }

  /** 数え直しを予約する(0.5 秒の待ちを張り直す)。 */
  schedule(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.#send();
    }, COUNT_DEBOUNCE_MS);
  }

  /** 書き出しが始まった(要求を取り消す)。 */
  exportStarted(): void {
    this.#exporting = true;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#cancel();
  }

  /** 書き出しが終わった(終わった・中止・失敗のどれでも同じ一覧で送り直す)。 */
  exportFinished(): void {
    this.#exporting = false;
    this.#send();
  }

  /** bundle を閉じた・開き直した。 */
  reset(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    this.#cancel();
    this.#keys = new Set();
    this.results.set(new Map());
    this.error.set(null);
  }

  #cancel(): void {
    this.#controller?.abort();
    this.#controller = null;
  }

  #send(): void {
    const value = this.#deps.value();
    if (value === null || this.#exporting || this.#state === 'unavailable' || this.#state === 'stopped') return;
    this.#cancel();
    const controller = new AbortController();
    this.#controller = controller;
    this.#keys = keysOf(value);
    this.availability.set('available');
    this.error.set(null);
    let first = true;
    const onProgress = (progress: CountProgress): void => {
      if (this.#controller !== controller) return;
      const next = new Map(this.results());
      for (const v of progress.volumes) {
        const prev = first ? undefined : next.get(v.key);
        const found = new Set(prev?.found ?? []);
        for (const k of v.found) found.add(k);
        next.set(v.key, { done: v.done, total: v.total ?? prev?.total ?? 0, found });
      }
      first = false;
      this.results.set(next);
    };
    this.#deps.requests.count({ volumes: value.volumes, occlusion: value.export.occlusion }, { signal: controller.signal, onProgress }).then(
      () => {
        if (this.#controller === controller) this.#controller = null;
      },
      (error: unknown) => {
        if (this.#controller !== controller) return;
        this.#controller = null;
        const code = errorCode(error);
        if (code === 'ABORTED') return;
        if (code === 'MASK_SERVICE_UNAVAILABLE') {
          this.availability.set('unavailable');
          return;
        }
        this.availability.set('failed');
        this.error.set(toProtocolError(error));
      },
    );
  }
}

function keysOf(value: ProjectValue | null): Set<string> {
  return new Set(value === null ? [] : value.volumes.map((v) => volumeShapeKey(v, value.export.occlusion)));
}

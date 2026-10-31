// 重ね表示の要求と結果(詳細設計 §5.22・§2.12)。パノラマ表示でヘルパーが ready のとき、最下段の表示の後(地点の移動の後)と、
// ボリュームの形・高さ・パノラマへの処理が変わった時に精密(段 2)で求め、ドラッグの間は 100 ms おき・応答待ちでないときだけ
// 粗い(段 0)で求める。応答の世代が最新でなければ捨てる。
import { signal } from '@angular/core';
import type { Volume } from '@bundle-editor/core/geometry';
import { volumeShapeKey } from '../../shared/edit-keys.ts';
import type { ProtocolError } from '../../shared/summary.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { errorCode, toProtocolError, type MaskOverlayValue, type MaskRequests, type MaskServiceState } from './edit-ports.ts';

/** 精密の段・粗いの段。 */
export const OVERLAY_FINE_LEVEL = 2;
export const OVERLAY_COARSE_LEVEL = 0;
/** ドラッグの間の要求の間隔(ms)。 */
export const OVERLAY_DRAG_INTERVAL_MS = 100;

/** 描く層(正規化できなかったボリュームは除いてある)。 */
export interface OverlayLayerState {
  readonly pano: string;
  readonly generation: number;
  readonly coarse: boolean;
  readonly value: MaskOverlayValue;
}

export interface OverlayDeps {
  readonly requests: Pick<MaskRequests, 'overlay'>;
  value(): ProjectValue | null;
  now?(): number;
}

export class OverlayService {
  readonly #deps: OverlayDeps;
  readonly #now: () => number;
  readonly layer = signal<OverlayLayerState | null>(null);
  /** core のエラー(ビューにその旨を出す)。 */
  readonly error = signal<ProtocolError | null>(null);
  #state: MaskServiceState = 'unavailable';
  #pano: string | null = null;
  #generation = 0;
  #controller: AbortController | null = null;
  #awaiting = false;
  #lastCoarseAt = Number.NEGATIVE_INFINITY;
  #signature = '';

  constructor(deps: OverlayDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? (() => Date.now());
  }

  /** ヘルパーの状態。starting に入ったら層を消し、ready に戻ったら今の地点を求め直す。 */
  setServiceState(state: MaskServiceState): void {
    const before = this.#state;
    this.#state = state;
    if (state !== 'ready') {
      this.#cancel();
      this.layer.set(null);
      return;
    }
    if (before !== 'ready' && this.#pano !== null) this.#request(false);
  }

  /** パノラマ表示で最下段を出し始めた(地点の移動の後)。地点が替わったら前の地点のエラーを消す(詳細設計 §5.22)。 */
  panoShown(key: string): void {
    if (key !== this.#pano) this.error.set(null);
    this.#pano = key;
    this.#request(false);
  }

  /** 地点を移る・bundle を閉じる・点群表示へ切り替える。要求を取り消し、区分を捨てる。 */
  leave(): void {
    this.#pano = null;
    this.#cancel();
    this.layer.set(null);
    this.error.set(null);
  }

  /** 値が変わった。ボリュームの形・高さ・パノラマへの処理が変わったときだけ精密で求め直す(名前・点群への処理では求めない)。 */
  valueChanged(): void {
    if (this.#pano === null) return;
    if (signatureOf(this.#deps.value()) === this.#signature) return;
    this.#request(false);
  }

  /** ドラッグの間(下書きを入れたボリュームの一覧)。自己交差の下書きは送らない(前の区分を残す)。 */
  dragMove(volumes: readonly Volume[], invalid: boolean): void {
    if (this.#pano === null || invalid || this.#awaiting) return;
    const now = this.#now();
    if (now - this.#lastCoarseAt < OVERLAY_DRAG_INTERVAL_MS) return;
    this.#lastCoarseAt = now;
    this.#request(true, volumes);
  }

  /** ドラッグを終えた(次の粗い要求の間隔を数え直す)。 */
  dragEnd(): void {
    this.#lastCoarseAt = Number.NEGATIVE_INFINITY;
  }

  #cancel(): void {
    this.#controller?.abort();
    this.#controller = null;
    this.#awaiting = false;
  }

  #request(coarse: boolean, draft?: readonly Volume[]): void {
    const value = this.#deps.value();
    const pano = this.#pano;
    if (this.#state !== 'ready' || pano === null || value === null) return;
    if (!coarse) this.#signature = signatureOf(value);
    const generation = ++this.#generation;
    const controller = new AbortController();
    this.#controller = controller;
    this.#awaiting = true;
    const args = {
      pano,
      volumes: draft ?? value.volumes,
      occlusion: value.export.occlusion,
      level: coarse ? OVERLAY_COARSE_LEVEL : OVERLAY_FINE_LEVEL,
      coarse,
    };
    this.#deps.requests.overlay(args, controller.signal).then(
      (result) => {
        if (generation !== this.#generation) return;
        this.#awaiting = false;
        const invalid = new Set(result.invalid);
        this.error.set(null);
        this.layer.set({ pano, generation, coarse, value: { ...result, volumes: result.volumes.filter((v) => !invalid.has(v.id)) } });
      },
      (error: unknown) => {
        if (generation !== this.#generation) return;
        this.#awaiting = false;
        const code = errorCode(error);
        if (code === 'ABORTED') return;
        this.layer.set(null);
        if (code !== 'MASK_SERVICE_UNAVAILABLE') this.error.set(toProtocolError(error));
      },
    );
  }
}

/**
 * 重ね表示を求め直す値の鍵(ボリュームの id・形の鍵・パノラマへの処理が「無し」か)。「無し」以外の方式どうしの変更と強さ・色では
 * 求め直さない(範囲は変わらないため。機能設計 §2.21)。
 */
function signatureOf(value: ProjectValue | null): string {
  if (value === null) return '';
  return JSON.stringify(value.volumes.map((v) => [v.id, volumeShapeKey(v, value.export.occlusion), v.panorama.method === 'none']));
}

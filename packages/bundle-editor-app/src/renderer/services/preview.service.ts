// ぼかしのプレビュー(詳細設計 §5.24・§2.12)。ON の間、契機ごとに世代を進め、今の地点の「ぼかす」のボリューム・その地点を対象にする
// 2D マスク・今の書き出し設定で求める。届いたタイルを最上段の区画へ差し替え、前の差し替えのうち今回に無い区画は元へ戻す。
// OFF・地点の移動・bundle を閉じる時は要求を取り消し、差し替えをすべて元へ戻す(元のタイルが無い区画は外す)。
// 全周の差し替えは同じ地点の間は残す(表示の切り替えで求め直す間も前の結果を出す。詳細設計 §5.53)。
import { signal } from '@angular/core';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import type { BundleSummary, ProtocolError } from '../../shared/summary.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { errorCode, toProtocolError, type MaskPreviewValue, type MaskRequests, type MaskServiceState } from './edit-ports.ts';

/** 最上段の区画の差し替え(PanoView が持つ)。 */
export interface PreviewTileSink {
  replace(index: number, image: unknown): void;
  /** 元のタイルへ戻す。 */
  restore(index: number): void;
  /** 元のタイルがあるか(読んでいない区画は無い)。 */
  hasOriginal(index: number): boolean;
  /** 区画を外す(元のタイルが無いとき)。 */
  remove(index: number): void;
}

/** 左の列の全周への差し替え(詳細設計 §4.70)。 */
export interface PreviewThumbSink {
  /** タイルのバイト列を全周の大きさの画像にする。 */
  decode(tile: MaskPreviewValue['tiles'][number]): Promise<unknown>;
  /** 地点 pano の差し替えを丸ごと入れ替える。 */
  apply(pano: string, images: readonly { readonly index: number; readonly image: unknown }[]): void;
  /** 差し替えを外す。 */
  clear(): void;
}

export interface PreviewDeps {
  readonly requests: Pick<MaskRequests, 'preview'>;
  value(): ProjectValue | null;
  summary(): Pick<BundleSummary, 'datasets' | 'panoramas'> | null;
  /** タイルのバイト列を画像にする(createImageBitmap)。 */
  decode(tile: MaskPreviewValue['tiles'][number]): Promise<unknown>;
  /** 今の地点の区画の差し替え口(パノラマ表示でなければ null)。 */
  sink(): PreviewTileSink | null;
}

export class PreviewService {
  readonly #deps: PreviewDeps;
  readonly enabled = signal(false);
  /** 作っている間(ビューの上端の中央に札を出す。詳細設計 §4.22)。 */
  readonly busy = signal(false);
  readonly error = signal<ProtocolError | null>(null);
  #pano: string | null = null;
  /** 全周が出している地点(点群表示の間はこの地点について求める)。 */
  #selected: string | null = null;
  #thumb: PreviewThumbSink | null = null;
  /** 全周へ渡した結果の地点。 */
  #thumbPano: string | null = null;
  #dragging = false;
  #generation = 0;
  #controller: AbortController | null = null;
  /** 差し替えている区画。 */
  #replaced = new Set<number>();
  #sink: PreviewTileSink | null = null;
  #state: MaskServiceState = 'unavailable';

  constructor(deps: PreviewDeps) {
    this.#deps = deps;
  }

  /** ヘルパーの状態。ready 以外の間は求めず(前のプレビューは残す)、ready に戻ったら作り直す。 */
  setServiceState(state: MaskServiceState): void {
    const before = this.#state;
    this.#state = state;
    if (state === 'ready' && before !== 'ready') this.refresh();
  }

  setEnabled(on: boolean): void {
    this.enabled.set(on);
    if (on) this.refresh();
    else {
      this.#drop();
      this.#clearThumb();
    }
  }

  /** 今の地点(パノラマ表示でなければ null)。地点を移ったら差し替えを元へ戻してから作り直す。 */
  setPano(key: string | null): void {
    if (key === this.#pano) return;
    this.#drop();
    this.#pano = key;
    if (key !== null) this.#leaveThumb(key);
    if (key !== null || this.#selected !== null) this.refresh();
  }

  /** 全周が出している地点(移動中は null)。パノラマ表示の間は今の地点と同じなので何もしない。 */
  setSelected(key: string | null): void {
    if (key === this.#selected) return;
    const follows = this.#pano === null;
    if (follows) this.#drop();
    if (follows && key !== null) this.#leaveThumb(key);
    this.#selected = key;
    if (follows && key !== null) this.refresh();
  }

  setThumbSink(sink: PreviewThumbSink | null): void {
    this.#thumb = sink;
  }

  setDragging(dragging: boolean): void {
    this.#dragging = dragging;
  }

  /** 作り直す(マスクとその処理の変更・地点の移動)。OFF・ドラッグの間は送らない。 */
  refresh(): void {
    const value = this.#deps.value();
    const summary = this.#deps.summary();
    const main = this.#pano !== null;
    const pano = this.#pano ?? this.#selected;
    if (!this.enabled() || this.#dragging || this.#state !== 'ready' || pano === null || value === null || summary === null) return;
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    const generation = ++this.#generation;
    this.busy.set(true);
    const args = {
      pano,
      volumes: value.volumes.filter((v) => v.panorama.method !== 'none'),
      masks2d: value.masks2d.filter((m) => panoKeyOfTarget(summary, m.target) === pano),
      export: value.export,
    };
    this.#deps.requests.preview(args, controller.signal).then(
      async (result) => {
        if (generation !== this.#generation) return;
        const thumb = this.#thumb;
        const [images, thumbImages] = await Promise.all([
          main ? Promise.all(result.tiles.map(async (t) => ({ index: t.index, image: await this.#deps.decode(t) }))) : [],
          thumb === null ? [] : Promise.all(result.tiles.map(async (t) => ({ index: t.index, image: await thumb.decode(t) }))),
        ]);
        if (generation !== this.#generation) {
          for (const { image } of [...images, ...thumbImages]) (image as { close?: () => void } | null)?.close?.();
          return;
        }
        this.#controller = null;
        this.busy.set(false);
        this.error.set(null);
        if (main) this.#apply(images);
        if (thumb !== null) {
          thumb.apply(pano, thumbImages);
          this.#thumbPano = pano;
        }
      },
      (error: unknown) => {
        if (generation !== this.#generation) return;
        this.#controller = null;
        this.busy.set(false);
        // 中断・ヘルパーの起こし直しの間は前のプレビューを残す(送り直しは読み取りプロセスが行う)。
        if (errorCode(error) === 'ABORTED' || errorCode(error) === 'MASK_SERVICE_UNAVAILABLE') return;
        this.error.set(toProtocolError(error));
      },
    );
  }

  /** bundle を閉じた。 */
  reset(): void {
    this.#drop();
    this.#clearThumb();
    this.#pano = null;
    this.#selected = null;
  }

  #apply(images: readonly { readonly index: number; readonly image: unknown }[]): void {
    const sink = this.#deps.sink();
    if (sink === null) return;
    this.#sink = sink;
    const next = new Set(images.map((i) => i.index));
    for (const index of this.#replaced) if (!next.has(index)) this.#restore(sink, index);
    for (const { index, image } of images) sink.replace(index, image);
    this.#replaced = next;
  }

  #restore(sink: PreviewTileSink, index: number): void {
    if (sink.hasOriginal(index)) sink.restore(index);
    else sink.remove(index);
  }

  /** 要求を取り消し、差し替えをすべて元へ戻し、エラーを消す(OFF・地点の移動・bundle を閉じる。詳細設計 §5.24)。 */
  #drop(): void {
    this.error.set(null);
    this.#generation++;
    this.#controller?.abort();
    this.#controller = null;
    this.busy.set(false);
    const sink = this.#sink ?? this.#deps.sink();
    if (sink !== null) for (const index of this.#replaced) this.#restore(sink, index);
    this.#replaced = new Set();
    this.#sink = null;
  }

  /** 全周の差し替えを、別の地点の結果なら外す(移動中の null では呼ばない。枠はまだ前の地点を出している)。 */
  #leaveThumb(key: string): void {
    if (key !== this.#thumbPano) this.#clearThumb();
  }

  #clearThumb(): void {
    this.#thumbPano = null;
    this.#thumb?.clear();
  }
}

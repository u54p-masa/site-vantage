// 点群のプレビュー(詳細設計 §4.52・§5.43・機能設計 §2.21.2)。ON の間、ボリュームと点群への処理から書き出しと同じ判定(core の CloudPreviewJudge)を
// 組み、CloudView へ渡して描いている点に当てさせる。塗り方は、点を見ずに決まるもの(切り取り・色を決めたべた塗り)はここで決め、全部の点が要るもの
// (ぼかす・モザイク・平均色のべた塗り)はマスクのヘルパーへ maskCloudPreview で求める。求めた塗り方は形・高さ・点群への処理の鍵で控え、
// 変わったボリュームの分だけ求め直す。求めている間は前の見え方を残し、全部そろってから当て替える。ドラッグの間は作らない。
import { signal } from '@angular/core';
import { CloudPreviewJudge, localCloudPaint, needsCloudCollect, normalizeVolume, volumeOrientation, type PlannedVolume, type Volume, type VolumePaint } from '@bundle-editor/core/geometry';
import type { ProtocolError } from '../../shared/summary.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { errorCode, toProtocolError, type MaskRequests, type MaskServiceState } from './edit-ports.ts';

/** 判定を当てる口(CloudView が持つ)。null で元の色と点へ戻す。 */
export interface CloudPreviewSink {
  apply(judge: CloudPreviewJudge | null): void;
}

export interface CloudPreviewDeps {
  readonly requests: Pick<MaskRequests, 'cloudPreview'>;
  value(): ProjectValue | null;
  /** 判定を当てる口(ビューができる前は null)。 */
  sink(): CloudPreviewSink | null;
}

/**
 * 塗り方の控えの鍵: 形・底面と上面の高さ・向き(垂直は面も。詳細設計 §2.22)・点群への処理のうち塗り方に効く値(ぼかす・モザイクは強さ、べた塗りは色)。
 * 名前・パノラマへの処理・使わない強さと色は含めない(変えても求め直さない)。向きを省いたものと horizontal は同じ鍵。
 */
export function cloudPaintKey(volume: Volume, planned: Pick<PlannedVolume, 'pointCloud'>): string {
  const pc = planned.pointCloud;
  const value = pc.method === 'fill' ? pc.fillColor : pc.method === 'cut' ? null : pc.strengthCm;
  const orientation = volumeOrientation(volume);
  const vp = volume.plane;
  const plane = vp === undefined || orientation === 'horizontal' ? null : vp.headingDeg === undefined ? [...vp.origin, ...vp.u, ...vp.w] : [vp.origin[0], vp.origin[1], vp.headingDeg];
  return JSON.stringify([volume.shape, volume.zBottom, volume.zTop, orientation, plane, pc.method, value]);
}

/** 判定に使うボリューム(正規化できたもの。プロジェクトの並び)と、その鍵・集計が要るか。 */
interface Entry {
  readonly volume: Volume;
  readonly planned: PlannedVolume;
  readonly key: string;
  readonly collect: boolean;
}

/** 正規化できないボリューム(自己交差。書き出しでは誤りになる)は判定に入れない。 */
export function previewEntries(volumes: readonly Volume[]): Entry[] {
  const out: Entry[] = [];
  for (const volume of volumes) {
    let planned: PlannedVolume;
    try {
      planned = normalizeVolume(volume);
    } catch {
      continue;
    }
    out.push({ volume, planned, key: cloudPaintKey(volume, planned), collect: needsCloudCollect(planned.pointCloud) });
  }
  return out;
}

export class CloudPreviewService {
  readonly #deps: CloudPreviewDeps;
  readonly enabled = signal(false);
  /** 作っている間(ビューの上端の中央に札を出す。§4.52)。 */
  readonly busy = signal(false);
  readonly error = signal<ProtocolError | null>(null);
  #dragging = false;
  #state: MaskServiceState = 'unavailable';
  #generation = 0;
  #controller: AbortController | null = null;
  /** 集計した塗り方(鍵 → 塗り方)。当てるたびに今のボリュームに無い鍵を捨てる。 */
  readonly #paints = new Map<string, VolumePaint>();

  constructor(deps: CloudPreviewDeps) {
    this.#deps = deps;
  }

  /** ヘルパーの状態。ready 以外の間は求めず(前の見え方を残す)、ready に戻ったら作り直す。 */
  setServiceState(state: MaskServiceState): void {
    const before = this.#state;
    this.#state = state;
    if (state === 'ready' && before !== 'ready') this.refresh();
  }

  setEnabled(on: boolean): void {
    if (on === this.enabled()) return;
    this.enabled.set(on);
    if (on) this.refresh();
    else this.#drop();
  }

  /** ドラッグの間は作り直さない(離して値が確定したら、値の変化で refresh が呼ばれる)。 */
  setDragging(dragging: boolean): void {
    this.#dragging = dragging;
  }

  /** 控えの鍵の数(試験の口)。 */
  get cachedPaints(): number {
    return this.#paints.size;
  }

  /**
   * 作り直す(ON にした・ボリュームの形・高さ・点群への処理の変化・ヘルパーが ready に戻った)。OFF・ドラッグの間は何もしない。
   * 集計の要る塗り方がそろっていればすぐ当てる。足りなければヘルパーが ready のときだけ足りない分を求め、そろってから当てる(前の要求は取り消す)。
   */
  refresh(): void {
    const value = this.#deps.value();
    if (!this.enabled() || this.#dragging || value === null) return;
    const entries = previewEntries(value.volumes);
    const missing = entries.filter((e) => e.collect && !this.#paints.has(e.key));
    // 鍵が同じボリュームは 1 度だけ求める。
    const asks = missing.filter((e, i) => missing.findIndex((m) => m.key === e.key) === i);
    if (asks.length === 0) {
      this.#cancel();
      this.error.set(null);
      this.#apply(entries);
      return;
    }
    if (this.#state !== 'ready') return;
    this.#cancel();
    const controller = new AbortController();
    this.#controller = controller;
    const generation = this.#generation;
    this.busy.set(true);
    this.#deps.requests.cloudPreview({ volumes: asks.map((e) => ({ ...e.volume, id: e.key })) }, controller.signal).then(
      (result) => {
        if (generation !== this.#generation) return;
        this.#controller = null;
        this.busy.set(false);
        this.error.set(null);
        for (const p of result.paints) this.#paints.set(p.id, p.paint);
        this.#apply(entries);
      },
      (error: unknown) => {
        if (generation !== this.#generation) return;
        this.#controller = null;
        this.busy.set(false);
        // 中断・ヘルパーの起こし直しの間は前の見え方を残す(ready に戻ったら作り直す)。
        if (errorCode(error) === 'ABORTED' || errorCode(error) === 'MASK_SERVICE_UNAVAILABLE') return;
        this.error.set(toProtocolError(error));
      },
    );
  }

  /** bundle を閉じた・開き直した(控えは bundle ごと)。 */
  reset(): void {
    this.#drop();
    this.#paints.clear();
    this.enabled.set(false);
  }

  /** 判定を組んで当て、今のボリュームに無い鍵の控えを捨てる。塗り方の無い塗るボリューム(求められなかった)は元の色のまま。 */
  #apply(entries: readonly Entry[]): void {
    const used = new Set(entries.map((e) => e.key));
    for (const key of [...this.#paints.keys()]) if (!used.has(key)) this.#paints.delete(key);
    const paints = entries.map((e) => (e.collect ? this.#paints.get(e.key) : localCloudPaint(e.planned)));
    this.#deps.sink()?.apply(new CloudPreviewJudge(entries.map((e) => e.planned), paints));
  }

  /** 走っている要求を取り消す(結果は世代で捨てる)。 */
  #cancel(): void {
    this.#generation++;
    this.#controller?.abort();
    this.#controller = null;
    this.busy.set(false);
  }

  /** 要求を取り消し、元の色と点へ戻し、エラーを消す(OFF・bundle を閉じる)。 */
  #drop(): void {
    this.#cancel();
    this.error.set(null);
    this.#deps.sink()?.apply(null);
  }
}

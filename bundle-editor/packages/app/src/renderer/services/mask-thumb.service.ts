// マスクの一覧のサムネイル(機能設計 §2.33・詳細設計 §4.74.2)。今の値の形の鍵と持っている画像を突き合わせ、足りない分を 1 件ずつ間を空けて作る。
// 値がプロジェクトの値なので、ドラッグの間は変わらず、作りもしない。画像はプロジェクトの値の外に持つので未保存の印に関わらない。
import { signal } from '@angular/core';
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import { panoKeyOfTarget } from '../../shared/edit-keys.ts';
import type { PanoFormat } from '../../shared/pano-geometry.ts';
import type { OpTypes, ThumbEntry } from '../../shared/protocol.ts';
import type { BundleSummary } from '../../shared/summary.ts';
import type { ProjectValue } from '../edit/mask-ops.ts';
import { cropRegions, currentThumbKeys, mask2dBounds, thumbCropRange, THUMB_SIZE, THUMB_TILE_LEVEL, usableThumbs, type LatLonRange } from '../edit/mask-thumb.ts';
import type { ReaderClient } from './reader-client.service.ts';

/** 最後の変更から作り始めるまで(ms)・1 件ごとの間(ms)・描けないときの見直し(ms)。 */
export const THUMB_DEBOUNCE_MS = 400;
export const THUMB_GAP_MS = 100;
export const THUMB_RETRY_MS = 1000;

export interface MaskThumbDeps {
  value(): ProjectValue | null;
  summary(): Pick<BundleSummary, 'datasets' | 'panoramas'> | null;
  client(): Pick<ReaderClient, 'request'> | null;
  /** 今が点群表示か。 */
  cloudMode(): boolean;
  /** 点群マスクを描いた RGBA(描けない間は null)。 */
  renderVolume(volume: Volume, size: number): Uint8ClampedArray | null;
  /** タイルから切り出した RGBA。 */
  cropTiles(format: PanoFormat, range: LatLonRange, size: number, tiles: OpTypes['panoLevel']['value']): Promise<Uint8ClampedArray>;
  /** RGBA → JPEG。 */
  encode(rgba: Uint8ClampedArray, size: number): Promise<Uint8Array>;
}

interface Held {
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly url: string;
}

function dataUrl(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return `data:image/jpeg;base64,${btoa(text)}`;
}

export class MaskThumbService {
  readonly #deps: MaskThumbDeps;
  readonly #held = new Map<string, Held>();
  /** 読み取りに失敗した鍵(同じ形では作り直さない)。 */
  readonly #failed = new Map<string, string>();
  /** 今の形に合う画像の id → data URL。 */
  readonly urls = signal<ReadonlyMap<string, string>>(new Map());
  #timer: ReturnType<typeof setTimeout> | null = null;
  #running = false;
  /** キャッシュを読んでいる間は作らない。 */
  #loading = 0;
  /** bundle が替わったら増やし、途中の結果を捨てる。 */
  #generation = 0;

  constructor(deps: MaskThumbDeps) {
    this.#deps = deps;
  }

  /** 今の値に合わせる: 合わない画像を外し、足りなければ少し後に作る。 */
  sync(): void {
    const value = this.#deps.value();
    const keys = value === null ? new Map<string, string>() : currentThumbKeys(value);
    let changed = false;
    for (const [id, held] of this.#held) {
      if (keys.get(id) !== held.key) {
        this.#held.delete(id);
        changed = true;
      }
    }
    if (changed) this.#publish();
    if (this.#next(keys) !== null) this.#schedule(THUMB_DEBOUNCE_MS);
  }

  /** 全部捨てる(bundle を閉じた・替えた)。 */
  clear(): void {
    this.#generation++;
    this.#held.clear();
    this.#failed.clear();
    this.#publish();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** プロジェクトファイルの隣のキャッシュを読み、今の鍵に合うものだけ入れる。持っている画像は上書きしない。 */
  async load(projectPath: string): Promise<void> {
    const client = this.#deps.client();
    if (client === null) return;
    const generation = this.#generation;
    this.#loading++;
    try {
      const entries = await client.request('thumbsRead', { projectPath }, 'map');
      const value = this.#deps.value();
      if (generation !== this.#generation || value === null) return;
      for (const e of usableThumbs(entries, currentThumbKeys(value))) {
        if (!this.#held.has(e.id)) this.#held.set(e.id, { key: e.key, bytes: e.bytes, url: dataUrl(e.bytes) });
      }
      this.#publish();
    } catch {
      // 読めなければ作り直す。
    } finally {
      this.#loading--;
      this.sync();
    }
  }

  /** 保存のときに書く分(今の形に合う画像だけ)。 */
  entries(): ThumbEntry[] {
    const value = this.#deps.value();
    if (value === null) return [];
    const keys = currentThumbKeys(value);
    return [...this.#held].filter(([id, h]) => keys.get(id) === h.key).map(([id, h]) => ({ id, key: h.key, bytes: h.bytes }));
  }

  /** プロジェクトの保存の後に隣へ書く。失敗しても投げない(次に開いたときに作り直せる)。 */
  async save(projectPath: string): Promise<void> {
    try {
      await this.#deps.client()?.request('thumbsSave', { projectPath, entries: this.entries() }, 'current');
    } catch {
      // 保存を失敗にしない。
    }
  }

  #publish(): void {
    this.urls.set(new Map([...this.#held].map(([id, h]) => [id, h.url])));
  }

  /** 次に作るマスク。点群マスクは点群表示の間だけ選ぶ。 */
  #next(keys: ReadonlyMap<string, string>): { readonly kind: 'volume'; readonly mask: Volume } | { readonly kind: 'mask2d'; readonly mask: Mask2d } | null {
    const value = this.#deps.value();
    if (value === null || this.#deps.summary() === null) return null;
    const wanted = (id: string): boolean => this.#held.get(id)?.key !== keys.get(id) && this.#failed.get(id) !== keys.get(id);
    for (const m of value.masks2d) if (wanted(m.id)) return { kind: 'mask2d', mask: m };
    if (this.#deps.cloudMode()) for (const v of value.volumes) if (wanted(v.id)) return { kind: 'volume', mask: v };
    return null;
  }

  #schedule(ms: number): void {
    if (this.#running) return;
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      this.#timer = null;
      void this.#step();
    }, ms);
  }

  async #step(): Promise<void> {
    const value = this.#deps.value();
    if (this.#loading > 0 || value === null) return;
    const keys = currentThumbKeys(value);
    const next = this.#next(keys);
    if (next === null) return;
    const id = next.mask.id;
    const key = keys.get(id) as string;
    const generation = this.#generation;
    this.#running = true;
    let wait = THUMB_GAP_MS;
    try {
      const rgba = next.kind === 'volume' ? this.#deps.renderVolume(next.mask, THUMB_SIZE) : await this.#crop(next.mask);
      if (rgba === null) {
        wait = THUMB_RETRY_MS;
        if (next.kind === 'mask2d') this.#failed.set(id, key);
      } else {
        const bytes = await this.#deps.encode(rgba, THUMB_SIZE);
        // 作っている間に形が変わったら捨てる。
        const now = this.#deps.value();
        if (generation === this.#generation && now !== null && currentThumbKeys(now).get(id) === key) {
          this.#held.set(id, { key, bytes, url: dataUrl(bytes) });
          this.#publish();
        }
      }
    } catch {
      this.#failed.set(id, key);
    } finally {
      this.#running = false;
    }
    const after = this.#deps.value();
    if (generation === this.#generation && after !== null && this.#next(currentThumbKeys(after)) !== null) this.#schedule(wait);
  }

  /** 対象のパノラマの中段のタイルから切り出す。地点や型が分からなければ null。 */
  async #crop(mask: Mask2d): Promise<Uint8ClampedArray | null> {
    const summary = this.#deps.summary();
    const client = this.#deps.client();
    if (summary === null || client === null) return null;
    const key = panoKeyOfTarget(summary, mask.target);
    const pano = key === null ? undefined : summary.panoramas.find((p) => p.key === key);
    const name = pano === undefined ? undefined : summary.datasets[pano.dataset]?.panoramaFormat;
    const format: PanoFormat | null = name === 'equirect' ? 'equirect' : name === 'cubemap' ? 'cubemap' : null;
    if (key === null || format === null) return null;
    const range = thumbCropRange(mask2dBounds(mask));
    const regions = cropRegions(format, range, THUMB_SIZE);
    const tiles = await client.request('panoLevel', { pano: key, level: THUMB_TILE_LEVEL, regions }, 'map');
    return this.#deps.cropTiles(format, range, THUMB_SIZE, tiles);
  }
}

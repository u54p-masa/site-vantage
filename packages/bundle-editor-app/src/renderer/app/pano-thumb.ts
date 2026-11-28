// 左の列の下の枠(機能設計 §2.6.1・詳細設計 §4.70)。今の地点の全周を正距円筒の 1 枚で出し、プレビューが ON なら差し替えたタイルも同じ写し方で出す。
// 見るだけの枠で、ビューの表示(パノラマ / 点群・通常 / 正距円筒)によらず出す。タイルは枠の幅に見合う段まで読み、最上段は読まない。
import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild, type AfterViewInit, type OnDestroy } from '@angular/core';
import { WebGLRenderer } from 'three';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';
import { PreviewService, type PreviewThumbSink } from '../services/preview.service.ts';
import type { PanoFormat } from '../../shared/pano-geometry.ts';
import { drawThumbFrame, EquirectThumb, fitTwoToOne, previewRegion, thumbFrameVisible, thumbLevel, thumbViewFrame } from '../view/equirect-thumb.ts';

const DECODE_OPTIONS = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const;

@Component({
  selector: 'be-pano-thumb',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #canvas data-testid="pano-thumb-canvas" [attr.data-pano]="key()" [attr.data-level]="loadedLevel()" [attr.data-preview-regions]="previewCount()" [hidden]="key() === null"></canvas>
    <canvas #frame class="frame" data-testid="pano-thumb-frame" [attr.data-visible]="frameShown()" [hidden]="key() === null"></canvas>
    @if (key() === null) {
      <div class="empty" data-testid="pano-thumb-empty">{{ i18n.t('panoThumb.empty') }}</div>
    }
  `,
  styles: `
    :host { display: flex; align-items: center; justify-content: center; overflow: hidden; background: #2b2d31; }
    :host { position: relative; }
    canvas { display: block; }
    /* 見えている範囲の線の面(全周の描画面に重ねる。操作は受けない)。 */
    .frame { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); pointer-events: none; }
    .empty { padding: 8px; color: var(--muted); font-size: 12px; text-align: center; }
  `,
})
export class PanoThumb implements AfterViewInit, OnDestroy {
  protected readonly i18n = inject(I18nService);
  readonly #session = inject(BundleSession);
  readonly #nav = inject(NavigationService);
  readonly #preview = inject(PreviewService);
  readonly #host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly frameRef = viewChild.required<ElementRef<HTMLCanvasElement>>('frame');
  /** 全周の描画面の大きさ(CSS px)。 */
  readonly #size = signal({ width: 0, height: 0 });
  /** 今の地点(bundle を閉じると null)。 */
  protected readonly key = computed(() => (this.#session.summary() === null ? null : this.#nav.current()));
  /** 見えている範囲の線を出すか(通常の見せ方のパノラマ表示の間だけ。機能設計 §2.6.1)。 */
  protected readonly frameShown = computed(() => thumbFrameVisible(this.#nav.mode(), this.#nav.panoView(), this.key()));
  protected readonly loadedLevel = signal<number | null>(null);
  protected readonly previewCount = signal(0);
  #thumb: EquirectThumb | null = null;
  #observer: ResizeObserver | null = null;
  #abort: AbortController | null = null;
  #format: PanoFormat | null = null;
  #bottomTile = 0;
  #widthPx = 0;
  #loading = false;

  constructor() {
    const sink: PreviewThumbSink = {
      decode: async (tile) => {
        const blob = new Blob([tile.data as Uint8Array<ArrayBuffer>], { type: tile.mime });
        const level = this.loadedLevel() ?? 0;
        const size = this.#bottomTile * 2 ** level;
        return createImageBitmap(blob, size > 0 ? { ...DECODE_OPTIONS, resizeWidth: size, resizeHeight: size, resizeQuality: 'medium' } : DECODE_OPTIONS);
      },
      apply: (pano, images) => {
        const format = this.#format;
        const thumb = this.#thumb;
        if (pano !== this.key() || format === null || thumb === null) {
          for (const { image } of images) (image as ImageBitmap).close();
          return;
        }
        const list = images.map(({ index, image }) => ({ region: previewRegion(format, index), bitmap: image as ImageBitmap }));
        thumb.setPreview(list);
        this.previewCount.set(list.filter((i) => i.region >= 0).length);
      },
      clear: () => {
        this.#thumb?.clearPreview();
        this.previewCount.set(0);
      },
    };
    this.#preview.setThumbSink(sink);
    effect((onCleanup) => {
      const key = this.key();
      untracked(() => this.#show(key));
      onCleanup(() => this.#abort?.abort());
    });
    // 見えている範囲の線: 全周のタイルと描画面には触らず、線の面だけを描き直す。
    effect(() => this.#drawFrame());
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef().nativeElement;
    try {
      const renderer = new WebGLRenderer({ canvas, antialias: false, alpha: false });
      renderer.setPixelRatio(devicePixelRatio);
      this.#thumb = new EquirectThumb(renderer);
    } catch {
      // WebGL の文脈を作れないときは枠を空のままにする(ビューと編集には関わらない)。
      return;
    }
    this.#observer = new ResizeObserver(() => this.#fit());
    this.#observer.observe(this.#host.nativeElement);
    this.#fit();
    this.#show(this.key());
  }

  ngOnDestroy(): void {
    this.#preview.setThumbSink(null);
    this.#abort?.abort();
    this.#observer?.disconnect();
    this.#thumb?.dispose();
    this.#thumb = null;
  }

  #fit(): void {
    const host = this.#host.nativeElement;
    const size = fitTwoToOne(host.clientWidth, host.clientHeight);
    const canvas = this.canvasRef().nativeElement;
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    this.#thumb?.setSize(size.width, size.height);
    this.#size.set(size);
    this.#widthPx = size.width * devicePixelRatio;
    const key = this.key();
    if (key !== null) void this.#loadUp(key);
  }

  #drawFrame(): void {
    const { width, height } = this.#size();
    const yaw = this.#nav.yaw();
    const pitch = this.#nav.pitch();
    const fovY = this.#nav.fovY();
    const aspect = this.#nav.aspect();
    const shown = this.frameShown();
    const canvas = this.frameRef().nativeElement;
    const ratio = devicePixelRatio;
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }
    const context = canvas.getContext('2d');
    if (context === null) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const key = this.key();
    const summary = this.#session.summary();
    const pano = key === null ? undefined : summary?.panoramas.find((p) => p.key === key);
    if (!shown || pano === undefined || width === 0) return;
    drawThumbFrame(context, thumbViewFrame({ yaw, pitch, fovY, aspect, quaternion: pano.quaternion }, width, height));
  }

  #show(key: string | null): void {
    this.#abort?.abort();
    this.#abort = null;
    this.#loading = false;
    this.#format = key === null ? null : this.#formatOf(key);
    this.#bottomTile = 0;
    this.loadedLevel.set(null);
    this.previewCount.set(0);
    const thumb = this.#thumb;
    if (thumb === null) return;
    thumb.reset(this.#format);
    if (key !== null) void this.#loadUp(key);
  }

  #formatOf(key: string): PanoFormat | null {
    const summary = this.#session.summary();
    const pano = summary?.panoramas.find((p) => p.key === key);
    const format = pano === undefined ? undefined : summary?.datasets[pano.dataset]?.panoramaFormat;
    return format === 'cubemap' ? 'cubemap' : format === 'equirect' ? 'equirect' : null;
  }

  /** 枠の幅に見合う段まで 1 段ずつ読む(読んだ段より浅くはしない)。枠を広げたら続きを読む。 */
  async #loadUp(key: string): Promise<void> {
    const client = this.#session.client();
    const thumb = this.#thumb;
    if (this.#loading || client === null || thumb === null) return;
    this.#loading = true;
    const abort = (this.#abort ??= new AbortController());
    try {
      for (;;) {
        const loaded = this.loadedLevel();
        const next = loaded === null ? 0 : loaded + 1;
        if (loaded !== null && next > thumbLevel(this.#widthPx, this.#bottomTile)) return;
        const value = await client.request('panoLevel', { pano: key, level: next, regions: null }, 'map', { signal: abort.signal });
        if (abort.signal.aborted) return;
        const bitmaps = await Promise.all(
          value.map(async (t) => ({ region: t.region, bitmap: await createImageBitmap(new Blob([t.bytes as Uint8Array<ArrayBuffer>], { type: t.mime }), DECODE_OPTIONS) })),
        );
        if (abort.signal.aborted) {
          for (const b of bitmaps) b.bitmap.close();
          return;
        }
        if (loaded === null) {
          this.#bottomTile = bitmaps[0]?.bitmap.width ?? 0;
        }
        for (const b of bitmaps) thumb.setBase(b.region, b.bitmap);
        thumb.render();
        this.loadedLevel.set(next);
      }
    } catch {
      // 表示できない地点はビュー側が理由を出す。枠は空のままにする。
    } finally {
      if (this.#abort === abort) this.#loading = false;
    }
  }
}

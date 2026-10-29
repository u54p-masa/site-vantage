// 2D 地図(機能設計 §2.13・詳細設計 §4.24・§5.16)。
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild, type OnDestroy } from '@angular/core';
import { APP_WARNING_CODES } from '../../shared/protocol.ts';
import type { BundleSummary } from '../../shared/summary.ts';
import { MapModel, hitMarker, mapPlacement } from '../map/map-model.ts';
import { MapRenderer } from '../map/map-renderer.ts';
import { BundleSession } from '../services/bundle-session.service.ts';
import { I18nService } from '../services/i18n.service.ts';
import { NavigationService } from '../services/navigation.service.ts';

@Component({
  selector: 'be-map-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">
      <span class="title">{{ i18n.t('map.title') }}</span>
      @for (tab of tabs(); track tab.index) {
        <button [class.active]="tab.index === floor()" [attr.data-testid]="'floor-tab-' + tab.index" (click)="selectFloor(tab.index)">{{ tab.name }}</button>
      }
    </div>
    <div class="body">
      <canvas #canvas data-testid="map-canvas"></canvas>
      @if (hoverText(); as h) {
        <div class="hover" [style.left.px]="h.x + 10" [style.top.px]="h.y - 10">{{ h.text }}</div>
      }
      @if (session.summary() === null) {
        <div class="empty">{{ i18n.t('map.empty') }}</div>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; background: var(--panel); border-top: 1px solid var(--line); border-right: 1px solid var(--line); min-height: 0; }
    .head { display: flex; gap: 4px; align-items: center; padding: 4px 8px; flex-wrap: wrap; }
    .title { color: var(--muted); font-weight: 600; margin-right: 8px; }
    .head button { padding: 1px 8px; }
    .body { position: relative; flex: 1; min-height: 0; }
    canvas { display: block; width: 100%; height: 100%; cursor: grab; }
    .empty { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--muted); pointer-events: none; }
    .hover { position: absolute; padding: 2px 6px; background: rgba(30, 31, 34, 0.9); border-radius: 3px; pointer-events: none; white-space: nowrap; }
  `,
})
export class MapPanel implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly session = inject(BundleSession);
  readonly #nav = inject(NavigationService);
  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  readonly #model = new MapModel();
  #renderer: MapRenderer | null = null;
  readonly #bitmaps = new Map<number, ImageBitmap>();
  readonly #version = signal(0);
  readonly #hover = signal<{ key: string; x: number; y: number } | null>(null);
  #resize: ResizeObserver | null = null;
  #loadToken = 0;

  protected readonly tabs = computed(() => {
    this.#version();
    return this.#model.tabs();
  });
  protected readonly floor = computed(() => {
    this.#version();
    return this.#model.floor;
  });
  protected readonly hoverText = computed(() => {
    const h = this.#hover();
    const summary = this.session.summary();
    const p = h === null ? undefined : summary?.panoramas.find((x) => x.key === h.key);
    if (h === null || p === undefined || summary === null) return null;
    return { x: h.x, y: h.y, text: this.i18n.t('view.markerLabel', { dataset: summary.datasets[p.dataset]?.displayName ?? '', name: p.name }) };
  });

  constructor() {
    afterNextRender(() => {
      const canvas = this.canvasRef().nativeElement;
      this.#renderer = new MapRenderer(canvas);
      this.#resize = new ResizeObserver(() => {
        const first = this.#model.width <= 1;
        this.#model.setViewport(canvas.clientWidth, canvas.clientHeight);
        if (first) this.#model.fit();
        this.#redraw();
      });
      this.#resize.observe(canvas);
      this.#bindPointer(canvas);
      this.#onSummary(untracked(() => this.session.summary()));
    });
    effect(() => {
      const summary = this.session.summary();
      untracked(() => this.#onSummary(summary));
    });
    effect(() => {
      const key = this.#nav.current();
      const summary = this.session.summary();
      untracked(() => {
        const p = summary?.panoramas.find((x) => x.key === key) ?? null;
        if (this.#model.onCurrent(p)) {
          this.#model.fit();
          this.#version.update((v) => v + 1);
        }
        if (p !== null) this.#model.ensureVisible(p.footprint[0], p.footprint[1]);
        this.#redraw();
      });
    });
    effect(() => {
      this.#nav.yaw();
      this.#nav.cameraXY();
      this.#nav.mode();
      untracked(() => this.#redraw());
    });
  }

  #onSummary(summary: BundleSummary | null): void {
    for (const b of this.#bitmaps.values()) b.close();
    this.#bitmaps.clear();
    this.#model.setSummary(summary);
    this.#model.fit();
    this.#version.update((v) => v + 1);
    this.#redraw();
    const token = ++this.#loadToken;
    const client = this.session.client();
    if (summary === null || client === null) return;
    for (const ds of summary.datasets) {
      if (!ds.hasMap) continue;
      void client
        .request('mapAssets', { dataset: ds.position }, 'map')
        .then(async (assets) => {
          if (assets === null || token !== this.#loadToken) return;
          let bitmap: ImageBitmap;
          try {
            bitmap = await createImageBitmap(new Blob([assets.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
          } catch {
            this.session.addWarning({ code: APP_WARNING_CODES.MAP_UNREADABLE, params: { dataset: ds.folder } });
            return;
          }
          if (token !== this.#loadToken) {
            bitmap.close();
            return;
          }
          this.#bitmaps.set(ds.position, bitmap);
          this.#model.addImage({
            dataset: ds.position,
            floor: ds.mapFloor,
            width: bitmap.width,
            height: bitmap.height,
            placement: mapPlacement(bitmap.height, assets.resolution, assets.origin, ds.rotation, ds.translation),
          });
          this.#model.fit();
          const current = this.#nav.current();
          const p = summary.panoramas.find((x) => x.key === current);
          if (p !== undefined) this.#model.ensureVisible(p.footprint[0], p.footprint[1]);
          this.#redraw();
        })
        .catch(() => undefined);
    }
  }

  protected selectFloor(index: number): void {
    this.#model.selectFloor(index);
    this.#model.fit();
    this.#version.update((v) => v + 1);
    this.#redraw();
  }

  #redraw(): void {
    if (this.#renderer === null) return;
    const summary = this.session.summary();
    this.#renderer.request(this.#model, () => {
      const current = this.#nav.current();
      const p = summary?.panoramas.find((x) => x.key === current);
      const floorIndex = this.#model.floor;
      const polygons = summary === null ? [] : summary.floors.filter((_, i) => floorIndex === null || i === floorIndex).map((f) => f.polygon);
      const cam = this.#nav.cameraXY();
      const fanAt = this.#nav.mode() === 'cloud' ? cam : p === undefined ? null : ([p.footprint[0], p.footprint[1]] as const);
      return {
        bitmaps: this.#bitmaps,
        panoramas: summary?.panoramas ?? [],
        polygons,
        current: this.#nav.mode() === 'pano' ? current : null,
        hover: this.#hover()?.key ?? null,
        fan: fanAt === null ? null : { x: fanAt[0], y: fanAt[1], yaw: this.#nav.yaw(), fovY: this.#nav.fovY(), aspect: this.#nav.aspect() },
      };
    });
  }

  #bindPointer(canvas: HTMLCanvasElement): void {
    let drag: { x: number; y: number; moved: number } | null = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: 0 };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      if (drag !== null) {
        const dx = e.clientX - drag.x;
        const dy = e.clientY - drag.y;
        drag = { x: e.clientX, y: e.clientY, moved: drag.moved + Math.hypot(dx, dy) };
        this.#model.pan(dx, dy);
        this.#redraw();
        return;
      }
      const key = hitMarker(this.#model.screenMarkers(), e.clientX - r.left, e.clientY - r.top);
      this.#hover.set(key === null ? null : { key, x: e.clientX - r.left, y: e.clientY - r.top });
      canvas.style.cursor = key === null ? 'grab' : 'pointer';
      this.#redraw();
    });
    canvas.addEventListener('pointerup', (e) => {
      const d = drag;
      drag = null;
      if (d === null || d.moved > 4) return;
      const r = canvas.getBoundingClientRect();
      const key = hitMarker(this.#model.screenMarkers(), e.clientX - r.left, e.clientY - r.top);
      if (key !== null) this.#nav.moveTo(key);
    });
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        this.#model.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
        this.#redraw();
      },
      { passive: false },
    );
  }

  ngOnDestroy(): void {
    this.#resize?.disconnect();
    this.#renderer?.dispose();
    for (const b of this.#bitmaps.values()) b.close();
  }
}

// タイルの地図(機能設計 §18.8.4、詳細設計 §19.5.5)。範囲の底面を上から見た格子を canvas に描き、タイルの状態を色で出す。座標・当たり・矩形の選択は
// tile-map-geom.ts の純関数。クリックで選び、Shift + クリックで足し、ドラッグで矩形の中のタイルを選び、Escape で外す。ホバーで名前・状態・理由を出す。
import { ChangeDetectionStrategy, Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import type { TileState } from '../../../shared/mesh-tiled-api.ts';
import { I18nService } from '../../services/i18n.service.ts';
import { MeshTiledService, type TiledTileView } from '../../services/mesh-tiled.service.ts';
import { hitTile, mapTransform, rectTiles, showTileName, tileOutline, type MapPoint, type TileMapTransform } from './tile-map-geom.ts';

const MAP_HEIGHT = 200;
const PADDING = 6;
const DRAG_PX = 4;

/** 地図の塗りと枠の色(状態ごと)。 */
export const TILE_MAP_COLORS: Readonly<Record<TileState | 'running', { readonly fill: string; readonly stroke: string; readonly dash: boolean }>> = {
  wait: { fill: '#ffffff', stroke: '#8a8f98', dash: false },
  running: { fill: '#dbe8ff', stroke: '#1a73e8', dash: false },
  done: { fill: '#c5c9d0', stroke: '#8a8f98', dash: false },
  failed: { fill: '#f4c2c2', stroke: '#c0392b', dash: false },
  skipped: { fill: '#f3f4f6', stroke: '#8a8f98', dash: true },
};

@Component({
  selector: 'sv-mesh-tile-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="head">{{ i18n.t('meshTiled.map.title') }}</div>
    <canvas
      #canvas
      data-testid="mesh-tile-map"
      tabindex="0"
      [attr.height]="height"
      (pointerdown)="onDown($event)"
      (pointermove)="onMove($event)"
      (pointerup)="onUp($event)"
      (pointerleave)="hover.set(null)"
      (keydown.escape)="svc.clearSelection()"
    ></canvas>
    @if (hoverText(); as t) {
      <div class="tip" data-testid="mesh-tile-map-tip">{{ t }}</div>
    }
    <div class="legend">
      @for (k of legend; track k) {
        <span class="item"><span class="swatch" [style.background]="colors[k].fill" [style.borderColor]="colors[k].stroke" [class.dash]="colors[k].dash"></span>{{ i18n.t('meshTiled.map.state.' + k) }}</span>
      }
    </div>
  `,
  styles: `
    :host { display: block; margin: 6px 0; }
    .head { font-weight: 600; margin-bottom: 4px; }
    canvas { display: block; width: 100%; outline: none; cursor: pointer; }
    .tip { margin: 2px 0; font-size: 11px; color: var(--muted); }
    .legend { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; margin-top: 4px; }
    .item { display: inline-flex; align-items: center; gap: 3px; }
    .swatch { width: 12px; height: 12px; border: 1px solid; border-radius: 2px; }
    .swatch.dash { border-style: dashed; }
  `,
})
export class TileMap {
  protected readonly i18n = inject(I18nService);
  protected readonly svc = inject(MeshTiledService);
  protected readonly height = MAP_HEIGHT;
  protected readonly colors = TILE_MAP_COLORS;
  protected readonly legend: readonly (TileState | 'running')[] = ['wait', 'running', 'done', 'failed', 'skipped'];
  protected readonly hover = signal<string | null>(null);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  #down: { x: number; y: number; add: boolean } | null = null;
  #transform: TileMapTransform | null = null;

  protected readonly hoverText = computed(() => {
    const name = this.hover();
    const t = this.svc.work()?.tiles.find((x) => x.name === name);
    if (t === undefined) return null;
    const state = this.i18n.t(`meshTiled.map.state.${this.#stateOf(t)}`);
    return t.reason === undefined
      ? this.i18n.t('meshTiled.map.tooltip', { name: t.name, state })
      : this.i18n.t('meshTiled.map.tooltipReason', { name: t.name, state, reason: this.i18n.t(`meshTiled.reason.${t.reason}`) });
  });

  constructor() {
    effect(() => {
      const work = this.svc.work();
      const selected = this.svc.selected();
      const running = this.svc.runningTiles();
      this.#draw(work?.tiles ?? [], selected, new Set(running.map((r) => r.name)));
    });
  }

  #stateOf(t: TiledTileView): TileState | 'running' {
    return this.svc.runningTiles().some((r) => r.name === t.name) ? 'running' : t.state;
  }

  #draw(tiles: readonly TiledTileView[], selected: ReadonlySet<string>, running: ReadonlySet<string>): void {
    const canvas = this.canvas().nativeElement;
    const work = this.svc.work();
    const width = canvas.clientWidth > 0 ? canvas.clientWidth : 300;
    canvas.width = width;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.clearRect(0, 0, width, MAP_HEIGHT);
    if (work === null) {
      this.#transform = null;
      return;
    }
    const t = mapTransform(work.range.size, work.range.yaw, width, MAP_HEIGHT, PADDING);
    this.#transform = t;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const tile of tiles) {
      const c = TILE_MAP_COLORS[running.has(tile.name) ? 'running' : tile.state];
      const pts = tileOutline(t, tile.core);
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p[0], p[1]) : ctx.lineTo(p[0], p[1])));
      ctx.closePath();
      ctx.fillStyle = c.fill;
      ctx.fill();
      ctx.setLineDash(c.dash ? [3, 3] : []);
      ctx.lineWidth = selected.has(tile.name) ? 3 : 1;
      ctx.strokeStyle = selected.has(tile.name) ? '#1a73e8' : c.stroke;
      ctx.stroke();
      if (showTileName(t, tile.core)) {
        const cx = pts.reduce((n, p) => n + p[0], 0) / 4;
        const cy = pts.reduce((n, p) => n + p[1], 0) / 4;
        ctx.fillStyle = '#333333';
        ctx.fillText(tile.state === 'failed' ? '!' : tile.state === 'skipped' ? '–' : tile.name, cx, cy);
      }
    }
    ctx.setLineDash([]);
  }

  #local(e: PointerEvent): MapPoint {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  #hit(p: MapPoint): string | null {
    const w = this.svc.work();
    const t = this.#transform;
    if (w === null || t === null) return null;
    return hitTile(t, { size: w.range.size, tileSize: w.grid.tileSize, cols: w.grid.cols, rows: w.grid.rows }, p[0], p[1]);
  }

  protected onDown(e: PointerEvent): void {
    const [x, y] = this.#local(e);
    this.#down = { x, y, add: e.shiftKey };
  }

  protected onMove(e: PointerEvent): void {
    this.hover.set(this.#hit(this.#local(e)));
  }

  protected onUp(e: PointerEvent): void {
    const d = this.#down;
    this.#down = null;
    const w = this.svc.work();
    const t = this.#transform;
    if (d === null || w === null || t === null) return;
    const p = this.#local(e);
    if (Math.hypot(p[0] - d.x, p[1] - d.y) > DRAG_PX) {
      this.svc.selectTiles(rectTiles(t, w, [d.x, d.y], p), d.add ? 'add' : 'replace');
      return;
    }
    const name = this.#hit(p);
    if (name === null) {
      if (!d.add) this.svc.clearSelection();
      return;
    }
    this.svc.selectTiles([name], d.add ? 'add' : 'replace');
  }
}

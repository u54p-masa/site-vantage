// 中央パネルの下端の断面の帯と図(機能設計 §12.9、詳細設計 §13.7.2)。図は 2D の canvas に描く。
// ホイールでカーソルを中心に拡大・縮小、左ドラッグで動かし、ダブルクリックで全体を収める。カーソルに最も近い点の位置と高さを出す。
import { ChangeDetectionStrategy, Component, ElementRef, type OnDestroy, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { MEASURE_LIMITS } from '../../shared/measure.ts';
import { I18nService } from '../services/i18n.service.ts';
import { MeasureService } from '../services/measure.service.ts';
import { SettingsService } from '../services/settings.service.ts';
import { ThemeService } from '../services/theme.service.ts';
import { formatLength, lengthUnit, toLengthUnit } from '../view/measure-format.ts';
import type { MeasureUnits } from '../../shared/measure.ts';
import { type SectionResult, type SectionView, fitSectionView, fromPx, nearestSectionPoint, tickStep, ticks, toPx } from '../view/measure-section.ts';

/** 図の余白(px。左は縦軸の文字、下は横軸の文字)。 */
const PAD = { left: 48, right: 12, top: 10, bottom: 34 } as const;

@Component({
  selector: 'sv-measure-section-band',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'data-testid': 'section-band' },
  template: `
    <div class="head">
      <span class="name" data-testid="section-name">{{ measurement()?.name ?? '' }}</span>
      <label class="width">
        {{ i18n.t('measure.section.width') }}
        <input type="number" data-testid="section-width" [min]="widthLimits.min" [max]="widthLimits.max" step="0.05" [value]="measurement()?.width ?? widthLimits.default" (change)="onWidth($event)" />
        m
      </label>
      <label class="aspect"><input type="checkbox" data-testid="section-aspect" [checked]="keepAspect()" (change)="onAspect($event)" />{{ i18n.t('measure.section.keepAspect') }}</label>
      <span class="note" data-testid="section-note">{{ note() }}</span>
      @if (stale()) {
        <span class="stale" data-testid="section-stale">{{ i18n.t('measure.section.stale') }}</span>
      }
      <button type="button" class="btn btn-sm" data-testid="section-recompute" (click)="measure.recomputeSection()">{{ i18n.t('measure.section.recompute') }}</button>
      <button type="button" class="cmd-btn" data-testid="section-close" [title]="i18n.t('measure.section.close')" [attr.aria-label]="i18n.t('measure.section.close')" (click)="measure.closeSection()">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
      </button>
    </div>
    <div class="plot" #plot>
      <canvas
        #canvas
        data-testid="section-canvas"
        (wheel)="onWheel($event)"
        (pointerdown)="onDown($event)"
        (pointermove)="onMove($event)"
        (pointerup)="onUp()"
        (pointercancel)="onUp()"
        (pointerleave)="hover.set(null)"
        (dblclick)="resetView()"
      ></canvas>
      @if (cursorText(); as c) {
        <div class="readout" data-testid="section-cursor">{{ c }}</div>
      }
    </div>
  `,
  styles: `
    :host { display: flex; flex-direction: column; height: 240px; background: var(--panel-bg); border-top: 1px solid var(--border); font-size: 12px; }
    .head { flex: none; display: flex; align-items: center; gap: 10px; padding: 4px 8px; border-bottom: 1px solid var(--border); }
    .name { font-weight: 600; }
    .width input { width: 64px; padding: 2px 4px; color: var(--app-fg); background: var(--app-bg); border: 1px solid var(--control-border); border-radius: 4px; text-align: right; }
    .aspect { display: flex; align-items: center; gap: 4px; }
    .aspect input { accent-color: var(--accent); }
    .note { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted); }
    .stale { color: var(--state-warning-text); }
    .cmd-btn svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; }
    .plot { position: relative; flex: 1; min-height: 0; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
    .readout { position: absolute; top: 6px; right: 8px; padding: 2px 6px; color: #fff; background: rgba(31, 35, 40, 0.85); border-radius: 3px; pointer-events: none; }
  `,
})
export class MeasureSectionBand implements OnDestroy {
  protected readonly i18n = inject(I18nService);
  protected readonly measure = inject(MeasureService);
  readonly #settings = inject(SettingsService);
  readonly #theme = inject(ThemeService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly plot = viewChild.required<ElementRef<HTMLElement>>('plot');
  protected readonly widthLimits = MEASURE_LIMITS.sectionWidth;
  protected readonly keepAspect = signal(true);
  protected readonly hover = signal<readonly [number, number] | null>(null);
  readonly #size = signal<readonly [number, number]>([0, 0]);
  /** 利用者が動かした変換(null は全体を収める)。 */
  readonly #userView = signal<SectionView | null>(null);
  #drag: { x: number; y: number; view: SectionView } | null = null;
  #resize: ResizeObserver | null = null;

  protected readonly measurement = computed(() => {
    const id = this.measure.section()?.id ?? this.measure.sectionRequest().measurement?.id;
    return this.measure.measurements().find((m) => m.id === id) ?? null;
  });
  protected readonly result = computed<SectionResult | null>(() => {
    const s = this.measure.section();
    return s?.status === 'done' ? s.result : null;
  });
  protected readonly stale = computed(() => {
    const s = this.measure.section();
    return s?.status === 'done' && s.stale;
  });
  protected readonly note = computed(() => {
    const s = this.measure.section();
    if (s === null) return '';
    if (s.status === 'scanning') return this.i18n.t('measure.section.scanning', { percent: s.total === 0 ? 0 : Math.floor((s.scanned / s.total) * 100) });
    const count = s.result.t.length.toLocaleString();
    const lod = this.i18n.t('measure.section.lod', { count });
    return s.result.truncated ? `${lod}・${this.i18n.t('measure.section.truncated', { total: s.result.total.toLocaleString(), count })}` : lod;
  });
  readonly #view = computed<SectionView | null>(() => {
    const r = this.result();
    const [w, h] = this.#size();
    if (r === null || w === 0) return null;
    return this.#userView() ?? fitSectionView(r, w - PAD.left - PAD.right, h - PAD.top - PAD.bottom, this.keepAspect());
  });
  readonly #nearest = computed(() => {
    const r = this.result();
    const v = this.#view();
    const h = this.hover();
    if (r === null || v === null || h === null) return null;
    return nearestSectionPoint(r, v, h[0] - PAD.left, h[1] - PAD.top);
  });
  protected readonly cursorText = computed(() => {
    const r = this.result();
    const i = this.#nearest();
    if (r === null || i === null) return null;
    const d = this.#settings.settings().measureDigits.length;
    const u = this.#settings.settings().measureUnits;
    return this.i18n.t('measure.section.cursor', { t: formatLength(r.t[i]!, d, u), z: formatLength(r.z[i]!, d, u) });
  });

  constructor() {
    afterNextRender(() => {
      const plot = this.plot().nativeElement;
      this.#resize = new ResizeObserver(() => this.#size.set([plot.clientWidth, plot.clientHeight]));
      this.#resize.observe(plot);
      this.#size.set([plot.clientWidth, plot.clientHeight]);
    });
    // 結果・縦横の設定が変わったら全体を収める。
    effect(() => {
      this.result();
      this.keepAspect();
      untracked(() => this.#userView.set(null));
    });
    effect(() => {
      const r = this.result();
      const v = this.#view();
      const [w, h] = this.#size();
      const nearest = this.#nearest();
      const digits = this.#settings.settings().measureDigits.length;
      const units = this.#settings.settings().measureUnits;
      this.i18n.language();
      this.#theme.background();
      untracked(() => this.#draw(r, v, w, h, nearest, digits, units));
    });
  }

  ngOnDestroy(): void {
    this.#resize?.disconnect();
  }

  protected onWidth(e: Event): void {
    const m = this.measurement();
    const input = e.target as HTMLInputElement;
    const width = Number(input.value);
    if (m === null) return;
    if (!Number.isFinite(width) || width < this.widthLimits.min || width > this.widthLimits.max) {
      input.value = String(m.width ?? this.widthLimits.default);
      return;
    }
    this.measure.setWidth(m.id, width);
  }

  protected onAspect(e: Event): void {
    this.keepAspect.set((e.target as HTMLInputElement).checked);
  }

  protected resetView(): void {
    this.#userView.set(null);
  }

  protected onWheel(e: WheelEvent): void {
    const v = this.#view();
    if (v === null) return;
    e.preventDefault();
    const [x, y] = this.#local(e);
    const [t, z] = fromPx(v, x, y);
    const f = Math.exp(-e.deltaY * 0.0015);
    const sx = v.sx * f;
    const sy = v.sy * f;
    this.#userView.set({ ...v, sx, sy, ox: x - (t - v.t0) * sx, oy: y + (z - v.z0) * sy });
  }

  protected onDown(e: PointerEvent): void {
    const v = this.#view();
    if (v === null || e.button !== 0) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    this.#drag = { x: e.clientX, y: e.clientY, view: v };
  }

  protected onMove(e: PointerEvent): void {
    const d = this.#drag;
    if (d !== null) {
      this.#userView.set({ ...d.view, ox: d.view.ox + e.clientX - d.x, oy: d.view.oy + e.clientY - d.y });
      return;
    }
    const r = (e.target as HTMLElement).getBoundingClientRect();
    this.hover.set([e.clientX - r.left, e.clientY - r.top]);
  }

  protected onUp(): void {
    this.#drag = null;
  }

  /** 図の領域の中の px。 */
  #local(e: MouseEvent): [number, number] {
    const r = this.canvas().nativeElement.getBoundingClientRect();
    return [e.clientX - r.left - PAD.left, e.clientY - r.top - PAD.top];
  }

  #draw(r: SectionResult | null, v: SectionView | null, w: number, h: number, nearest: number | null, digits: number, units: MeasureUnits): void {
    const canvas = this.canvas().nativeElement;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(canvas);
    const fg = css.getPropertyValue('--muted').trim() || '#57606a';
    const grid = css.getPropertyValue('--border').trim() || '#d0d7de';
    const accent = css.getPropertyValue('--accent').trim() || '#1a73e8';
    ctx.clearRect(0, 0, w, h);
    if (r === null || v === null) return;
    const pw = w - PAD.left - PAD.right;
    const ph = h - PAD.top - PAD.bottom;
    ctx.save();
    ctx.translate(PAD.left, PAD.top);
    // 目盛りと格子。
    ctx.font = '11px sans-serif';
    ctx.fillStyle = fg;
    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    const [tLo, zHi] = fromPx(v, 0, 0);
    const [tHi, zLo] = fromPx(v, pw, ph);
    // 目盛りは単位系の長さの単位で刻む(詳細設計 §13.19.4)。k は 1 m がいくつの単位か。
    const k = toLengthUnit(1, units);
    const stepT = tickStep(v.sx / k);
    const stepZ = tickStep(v.sy / k);
    const decimals = (step: number): number => Math.max(0, Math.min(digits, -Math.floor(Math.log10(step))));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of ticks(tLo * k, tHi * k, stepT)) {
      const [x] = toPx(v, t / k, 0);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ph);
      ctx.stroke();
      ctx.fillText(t.toFixed(decimals(stepT)), x, ph + 4);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const z of ticks(zLo * k, zHi * k, stepZ)) {
      const [, y] = toPx(v, 0, z / k);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(pw, y);
      ctx.stroke();
      ctx.fillText(z.toFixed(decimals(stepZ)), -6, y);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(this.i18n.t('measure.section.axisT', { unit: lengthUnit(units) }), pw, ph + 32);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(this.i18n.t('measure.section.axisZ', { unit: lengthUnit(units) }), 2, 2);
    // A と B の線。
    ctx.strokeStyle = accent;
    ctx.setLineDash([4, 3]);
    ctx.fillStyle = accent;
    for (const [t, name] of [[0, 'A'], [r.length, 'B']] as const) {
      const [x] = toPx(v, t, 0);
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, ph);
      ctx.stroke();
      ctx.fillText(name, x + 3, 2);
    }
    ctx.setLineDash([]);
    // 点(保存された色で 2 px)。
    ctx.beginPath();
    ctx.rect(0, 0, pw, ph);
    ctx.clip();
    const image = ctx.createImageData(Math.max(1, Math.round(pw * dpr)), Math.max(1, Math.round(ph * dpr)));
    const data = image.data;
    const iw = image.width;
    const ih = image.height;
    const size = Math.max(1, Math.round(2 * dpr));
    for (let i = 0; i < r.t.length; i++) {
      const [x, y] = toPx(v, r.t[i]!, r.z[i]!);
      const px = Math.round(x * dpr - size / 2);
      const py = Math.round(y * dpr - size / 2);
      if (px + size <= 0 || py + size <= 0 || px >= iw || py >= ih) continue;
      for (let dy = 0; dy < size; dy++) {
        const yy = py + dy;
        if (yy < 0 || yy >= ih) continue;
        for (let dx = 0; dx < size; dx++) {
          const xx = px + dx;
          if (xx < 0 || xx >= iw) continue;
          const o = (yy * iw + xx) * 4;
          data[o] = r.colors[i * 3]!;
          data[o + 1] = r.colors[i * 3 + 1]!;
          data[o + 2] = r.colors[i * 3 + 2]!;
          data[o + 3] = 255;
        }
      }
    }
    const layer = new OffscreenCanvas(iw, ih);
    layer.getContext('2d')?.putImageData(image, 0, 0);
    ctx.drawImage(layer, 0, 0, pw, ph);
    if (nearest !== null) {
      const [x, y] = toPx(v, r.t[nearest]!, r.z[nearest]!);
      ctx.strokeStyle = fg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}

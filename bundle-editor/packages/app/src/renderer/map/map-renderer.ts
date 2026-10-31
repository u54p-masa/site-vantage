// 2D 地図を描く(詳細設計 §4.24)。描き直しは次のアニメーションフレームで 1 回にまとめる。
// 暗い地を塗ってから、サイト地図ならタイルを source-over で描き、占有図ならその階の地図を lighten で重ねる(明るい方を採る)。
import { applyAffine, fanOf, multiplyAffine, type Affine, type MapModel } from './map-model.ts';
import { isMarkerPoint } from '../../shared/floors.ts';
import type { SummaryPanorama } from '../../shared/summary.ts';

/** サイト地図のタイル 1 枚の描き方(画像の左上 (u, v)・一辺 size は画像の幅に対する割合)。 */
export interface SiteTileDraw {
  /** タイルの画素(0〜tile_size_px)→ サイト座標。 */
  readonly placement: Affine;
  readonly tileSizePx: number;
  readonly bitmap: ImageBitmap;
  readonly u: number;
  readonly v: number;
  readonly size: number;
}

export interface MapDrawState {
  readonly bitmaps: ReadonlyMap<number, ImageBitmap>;
  /** サイト地図のタイル(サイト地図を出さないときは null)。 */
  readonly siteTiles: readonly SiteTileDraw[] | null;
  readonly panoramas: readonly SummaryPanorama[];
  readonly polygons: readonly (readonly (readonly [number, number])[])[];
  readonly current: string | null;
  readonly hover: string | null;
  /** 扇の中心(サイト座標の xy)と向き。 */
  readonly fan: { readonly x: number; readonly y: number; readonly yaw: number; readonly fovY: number; readonly aspect: number } | null;
}

export class MapRenderer {
  readonly #canvas: HTMLCanvasElement;
  #frame: number | null = null;
  #state: (() => MapDrawState) | null = null;
  #model: MapModel | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.#canvas = canvas;
  }

  request(model: MapModel, state: () => MapDrawState): void {
    this.#model = model;
    this.#state = state;
    if (this.#frame !== null) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null;
      this.#draw();
    });
  }

  dispose(): void {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
  }

  #draw(): void {
    const model = this.#model;
    const getState = this.#state;
    if (model === null || getState === null) return;
    const state = getState();
    const canvas = this.#canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#16171a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const view = model.viewTransform();
    ctx.imageSmoothingEnabled = true;
    if (state.siteTiles !== null) {
      // サイト地図: 色のあるタイルを透過のまま普通の重ね方で描く(占有図とは重ねない)。
      for (const t of state.siteTiles) {
        const m = multiplyAffine(view, t.placement);
        ctx.setTransform(m.a * dpr, m.b * dpr, m.c * dpr, m.d * dpr, m.e * dpr, m.f * dpr);
        const w = t.bitmap.width;
        const h = t.bitmap.height;
        ctx.drawImage(t.bitmap, t.u * w, t.v * h, t.size * w, t.size * h, 0, 0, t.tileSizePx, t.tileSizePx);
      }
    } else {
      ctx.globalCompositeOperation = 'lighten';
      for (const img of model.images) {
        if (!model.isImageShown(img)) continue;
        const bitmap = state.bitmaps.get(img.dataset);
        if (bitmap === undefined) continue;
        const m = multiplyAffine(view, img.placement);
        ctx.setTransform(m.a * dpr, m.b * dpr, m.c * dpr, m.d * dpr, m.e * dpr, m.f * dpr);
        ctx.drawImage(bitmap, 0, 0);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 階の輪郭(地図の無い所の手がかり)。
    ctx.strokeStyle = 'rgba(200, 200, 210, 0.35)';
    ctx.lineWidth = 1;
    for (const poly of state.polygons) {
      ctx.beginPath();
      poly.forEach(([x, y], i) => {
        const [sx, sy] = applyAffine(view, x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.stroke();
    }

    for (const p of state.panoramas) {
      if (!isMarkerPoint(p) || !model.isOnFloor(p)) continue;
      const [sx, sy] = model.toScreen(p.footprint[0], p.footprint[1]);
      const isCurrent = p.key === state.current;
      ctx.beginPath();
      ctx.arc(sx, sy, isCurrent ? 6 : 4, 0, Math.PI * 2);
      ctx.fillStyle = isCurrent ? '#4f9cf9' : p.key === state.hover ? '#ffd166' : '#f0b232';
      ctx.fill();
      ctx.strokeStyle = isCurrent ? '#ffffff' : '#1e1f22';
      ctx.lineWidth = isCurrent ? 2 : 1;
      ctx.stroke();
    }

    if (state.fan !== null) {
      const fan = fanOf(state.fan.yaw, state.fan.fovY, state.fan.aspect);
      const [sx, sy] = model.toScreen(state.fan.x, state.fan.y);
      // 画面の y は下向きなので角は符号を反転する。
      const center = (-fan.heading * Math.PI) / 180;
      const half = (fan.spread * Math.PI) / 360;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, fan.radius, center - half, center + half);
      ctx.closePath();
      ctx.fillStyle = 'rgba(79, 156, 249, 0.35)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(79, 156, 249, 0.9)';
      ctx.stroke();
    }
  }
}

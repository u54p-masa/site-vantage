// 2D 地図を描く(詳細設計 §4.24)。描き直しは次のアニメーションフレームで 1 回にまとめる。
// 背景色(§4.69)を塗ってから、表示中の階の順に、サイト地図ならタイルを source-over で描き、占有図ならその階の地図を lighten で重ねる(明るい方を採る。§4.62)。
// 円はデータセットの色で塗り(普通 → カーソル → 今の地点の順)、扇の後に「#」が ON のデータセットの番号を描く(詳細設計 §4.37・§5.33)。
// ボリュームは階の輪郭とクロップの外形の後、円の前に描く(円と扇を隠さない。詳細設計 §4.58)。
import { applyAffine, fanOf, multiplyAffine, type Affine, type MapModel } from './map-model.ts';
import { bandStroke, BAND_MIN_PX, type MapVolumeFigure } from './map-volumes.ts';
import { EDIT_COLORS } from '../edit/edit-look.ts';
import { isMarkerPoint } from '../../shared/floors.ts';
import type { SummaryPanorama } from '../../shared/summary.ts';
import { CROP_COLOR } from '../view/crop-box.ts';
import { colorOfDataset, numberedLabels } from '../services/dataset-style.ts';
import { MAP_MARKER_RADIUS_HOT_PX, MAP_MARKER_RADIUS_PX, drawNumberLabels, mapLabelPosition } from '../view/number-labels.ts';

/** 円の縁(普通の円の暗い灰色)。 */
const EDGE_COLOR = '#1e1f22';
/** 今の地点の外側の輪の、円の縁からの間(px)。 */
const CURRENT_RING_GAP_PX = 3;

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

/** 描く階 1 つ。階の無い bundle は階が null の 1 項目で、全部の画像を描く。 */
export interface MapFloorLayer {
  readonly floor: number | null;
  /** サイト地図のタイル(サイト地図を出さない階は null で、その階の占有図を描く)。 */
  readonly siteTiles: readonly SiteTileDraw[] | null;
}

export interface MapDrawState {
  readonly bitmaps: ReadonlyMap<number, ImageBitmap>;
  /** 表示中の階の並びの順(後の階を上に描く)。 */
  readonly floorLayers: readonly MapFloorLayer[];
  readonly panoramas: readonly SummaryPanorama[];
  readonly polygons: readonly (readonly (readonly [number, number])[])[];
  readonly current: string | null;
  readonly hover: string | null;
  /** 扇の中心(サイト座標の xy)と向き。 */
  readonly fan: { readonly x: number; readonly y: number; readonly yaw: number; readonly fovY: number; readonly aspect: number } | null;
  /** クロップの箱の外形(サイト座標の xy の凸包。点群表示で箱が無ければ null。§4.24)。 */
  readonly crop: readonly (readonly [number, number])[] | null;
  /** データセットの位置 → 色の表(表に無い位置は既定の色)。 */
  readonly colors: ReadonlyMap<number, string>;
  /** 番号を出すデータセットの位置(「#」)。 */
  readonly numbered: ReadonlySet<number>;
  /** 重ねるボリューム(表示中の階と重なるもの。選択中が最後。§4.58)。 */
  readonly volumes: readonly MapVolumeFigure[];
  /** 背景色(CSS の色。§4.69)。 */
  readonly background: string;
}

/** 色の数値(0xrrggbb)→ CSS の色。 */
export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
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
    ctx.fillStyle = state.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const view = model.viewTransform();
    ctx.imageSmoothingEnabled = true;
    for (const layer of state.floorLayers) {
      if (layer.siteTiles !== null) {
        // サイト地図: 色のあるタイルを透過のまま普通の重ね方で描く(同じ階の占有図とは重ねない)。
        ctx.globalCompositeOperation = 'source-over';
        for (const t of layer.siteTiles) {
          const m = multiplyAffine(view, t.placement);
          ctx.setTransform(m.a * dpr, m.b * dpr, m.c * dpr, m.d * dpr, m.e * dpr, m.f * dpr);
          const w = t.bitmap.width;
          const h = t.bitmap.height;
          ctx.drawImage(t.bitmap, t.u * w, t.v * h, t.size * w, t.size * h, 0, 0, t.tileSizePx, t.tileSizePx);
        }
      } else {
        ctx.globalCompositeOperation = 'lighten';
        for (const img of model.images) {
          if ((layer.floor !== null && img.floor !== layer.floor) || !model.isImageShown(img)) continue;
          const bitmap = state.bitmaps.get(img.dataset);
          if (bitmap === undefined) continue;
          const m = multiplyAffine(view, img.placement);
          ctx.setTransform(m.a * dpr, m.b * dpr, m.c * dpr, m.d * dpr, m.e * dpr, m.f * dpr);
          ctx.drawImage(bitmap, 0, 0);
        }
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

    // クロップの外形: 地図と階の輪郭の後、マーカーと扇の前に CROP_COLOR の線で描く。
    if (state.crop !== null && state.crop.length > 0) {
      ctx.strokeStyle = CROP_COLOR;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      state.crop.forEach(([x, y], i) => {
        const [sx, sy] = applyAffine(view, x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
      ctx.stroke();
    }

    // ボリューム: 水平は輪郭の線、垂直は帯を塗る(画面で 2 px より細ければ太さ 2 px の中線)。選択中は強調色、ほかは灰青。
    const pxPerM = Math.hypot(view.a, view.b);
    for (const fig of state.volumes) {
      const color = cssColor(fig.selected ? EDIT_COLORS.accent : EDIT_COLORS.other);
      const path = (points: readonly (readonly [number, number])[], close: boolean): void => {
        ctx.beginPath();
        points.forEach(([x, y], i) => {
          const [sx, sy] = applyAffine(view, x, y);
          if (i === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        if (close) ctx.closePath();
      };
      if (fig.kind === 'outline') {
        ctx.strokeStyle = color;
        ctx.lineWidth = fig.selected ? 2 : 1.5;
        path(fig.points, true);
        ctx.stroke();
      } else if (bandStroke(fig.thickness, pxPerM) === 'line') {
        ctx.strokeStyle = color;
        ctx.lineWidth = BAND_MIN_PX;
        path(fig.midline, false);
        ctx.stroke();
      } else {
        ctx.fillStyle = color;
        path(fig.corners, true);
        ctx.fill();
      }
    }

    // 円: 出す地点(isMarkerPoint と表示中の階)を、普通の円 → カーソルを載せた円 → 今の地点の円の順に描く(強調の輪を他の円で隠さない)。
    const shown = state.panoramas.filter((p) => isMarkerPoint(p) && model.isOnFloor(p));
    const kindOf = (p: SummaryPanorama): 0 | 1 | 2 => (p.key === state.current ? 2 : p.key === state.hover ? 1 : 0);
    const radiusOf = (p: SummaryPanorama): number => (kindOf(p) === 0 ? MAP_MARKER_RADIUS_PX : MAP_MARKER_RADIUS_HOT_PX);
    for (const kind of [0, 1, 2] as const) {
      for (const p of shown) {
        if (kindOf(p) !== kind) continue;
        const [sx, sy] = model.toScreen(p.footprint[0], p.footprint[1]);
        const r = radiusOf(p);
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = colorOfDataset(state.colors, p.dataset);
        ctx.fill();
        ctx.strokeStyle = kind === 0 ? EDGE_COLOR : '#ffffff';
        ctx.lineWidth = kind === 0 ? 1 : 2;
        ctx.stroke();
        if (kind === 2) {
          // 今の地点: 外側 3 px に白の 1.5 px の輪を足した二重の輪。
          ctx.beginPath();
          ctx.arc(sx, sy, r + CURRENT_RING_GAP_PX, 0, Math.PI * 2);
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
      }
    }

    if (state.fan !== null) {
      const fan = fanOf(state.fan.yaw, state.fan.fovY, state.fan.aspect);
      const [sx, sy] = model.toScreen(state.fan.x, state.fan.y);
      // 画面の y は下向きなので向きの符号を反転し、地図の角度(時計回りが正)を足す(§4.64)。
      const center = ((model.rotationDeg - fan.heading) * Math.PI) / 180;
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

    // 番号: 地図の画像とすべての円・扇より上に、円の右に左端・上下の中央で置く(描く順は numberedLabels。§4.37)。
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    drawNumberLabels(
      ctx,
      numberedLabels(shown, state.numbered, state.hover).map((p) => {
        const [sx, sy] = model.toScreen(p.footprint[0], p.footprint[1]);
        const [x, y] = mapLabelPosition(sx, sy, radiusOf(p));
        return { text: p.name, color: colorOfDataset(state.colors, p.dataset), x, y };
      }),
    );
  }
}

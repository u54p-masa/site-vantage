// 2D フロアマップの計測(詳細設計 §13.17、振る舞いの正は機能設計 §12.17)。地図の見え方の換算を計測の描画のカメラにし、3D 表示と同じ描画の列(measure-draw.ts の drawList)を
// 地図の canvas へ描く。どの計測を出すか・地図で置ける種類・置く点の高さ・候補・始点の印・ラベルの当たりもここで決める。canvas と DOM を持たない(描く先は呼び手が渡す)。
import type { FloorView } from '../../shared/bridge-api.ts';
import { type MeasureKind, type MeasurePoint, type Measurement, planeOf, shapeOf } from '../../shared/measure.ts';
import type { Affine2 } from './floor-map-geom.ts';
import { floorIndexOf } from './floor-map-geom.ts';
import type { DrawCamera, DrawColor, DrawItem, Px } from './measure-draw.ts';
import { constrainPoint } from './measure-plane.ts';
import { HANDLE_HIT_PX } from './measure-tool.ts';

/** 地図の計測の見た目(3D 表示の styles.scss の .measure-svg・.measure-label と同じ値。機能設計 §12.8)。 */
export const MAP_MEASURE_STYLE = {
  normal: '#f57c00',
  selected: '#1a73e8',
  fillNormal: 'rgba(245, 124, 0, 0.15)',
  fillSelected: 'rgba(26, 115, 232, 0.15)',
  linePx: 2,
  thinPx: 1,
  dash: [6, 4] as readonly number[],
  guidePx: 1.5,
  guideDash: [2, 3] as readonly number[],
  markerBorder: '#ffffff',
  markerBorderPx: 1.5,
  candidate: '#fbc02d',
  candidatePx: 2.5,
  candidateRadius: 7,
  labelFont: '12px sans-serif',
  labelBg: 'rgba(31, 35, 40, 0.88)',
  labelFg: '#ffffff',
  labelPadX: 8,
  labelHeight: 22,
  labelRadius: 3,
  /** above のラベルの下端と点の間(px)。 */
  labelAbove: 8,
} as const;

/** 描いたラベルの矩形(canvas の CSS px)。当たりに使う。 */
export interface MapMeasureLabelRect {
  readonly id: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly text: string;
  /** 主な値のラベル(ホバーの道具の置き場。詳細設計 §13.21.2)。 */
  readonly main?: boolean;
}

/** 地図で点を置ける種類: 高さの差を測る種類(縦の 4 種と直交)の他(機能設計 §12.17.2)。 */
export function placeableOnMap(kind: MeasureKind): boolean {
  return planeOf(kind) !== 'vertical' && shapeOf(kind) !== 'orthogonal';
}

/**
 * 地図の換算(サイト座標の x・y → canvas の px の affine。floor-map-geom.ts の siteToScreenAffine)を、計測の描画のカメラ(列優先の射影 × ビュー)にする。
 * 高さは写さない(上から見た形)。同次座標の w はいつも 1 なので、近平面で切られる点は無い。
 */
export function mapMeasureCamera(t: Affine2, width: number, height: number): DrawCamera {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const m = new Array<number>(16).fill(0);
  m[0] = (2 * t[0]) / w;
  m[4] = (2 * t[2]) / w;
  m[12] = (2 * t[4]) / w - 1;
  m[1] = (-2 * t[1]) / h;
  m[5] = (-2 * t[3]) / h;
  m[13] = 1 - (2 * t[5]) / h;
  m[15] = 1;
  return { viewProjection: m, width: w, height: h, near: 0.5 };
}

/** 地図に出す計測: 表示を入れていて、点が 1 つでも出している階にあるもの(階の無いサイトは表示を入れている全部)。並びは保つ。 */
export function mapMeasures(list: readonly Measurement[], floors: readonly FloorView[], shown: number | null): Measurement[] {
  return list.filter((m) => m.visible && (shown === null || m.points.some((p) => floorIndexOf(floors, p[2]) === shown)));
}

/**
 * 地図で置く点の高さ(機能設計 §12.17.2): 置いている途中の計測があればその最後の点の高さ、無ければ出している階のその位置に最も近いパノラマの床の位置(floorZ)、
 * パノラマも無ければ出している階の床、階も無ければ 0。
 */
export function mapPointHeight(placing: Measurement | null, panoFloorZ: number | null, floor: FloorView | null): number {
  const last = placing?.points[placing.points.length - 1];
  if (last !== undefined) return last[2];
  if (panoFloorZ !== null) return panoFloorZ;
  return floor?.floor ?? 0;
}

/** 地図で置く点(置いている計測があれば面へ寄せる。寄せられなければ null。§12.16.1)。 */
export function mapPoint(placing: Measurement | null, xy: readonly [number, number], z: number): MeasurePoint | null {
  const raw: MeasurePoint = [xy[0], xy[1], z];
  return placing === null ? raw : constrainPoint(placing.kind, placing.points, placing.points.length, raw);
}

/** px が置いている計測の始点の印(8 px の中)の上か(多角形を閉じる。3D 表示と同じ規則。詳細設計 §13.16.3)。 */
export function onFirstMarker(placing: Measurement | null, toScreen: (x: number, y: number) => readonly [number, number], x: number, y: number): boolean {
  const first = placing?.points[0];
  if (first === undefined) return false;
  const [px, py] = toScreen(first[0], first[1]);
  return Math.hypot(px - x, py - y) <= HANDLE_HIT_PX * (1 + 1e-9);
}

const strokeColor = (c: DrawColor, tint?: string): string => (c === 'normal' ? (tint ?? MAP_MEASURE_STYLE.normal) : MAP_MEASURE_STYLE.selected);

/** 計測の色の面(#rrggbb を 3D 表示の面と同じ 0.15 の不透明度に)。 */
const tintFill = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, 0.15)`;
};

/** 計測の描き物を描く先(CanvasRenderingContext2D のうち使うもの)。 */
export type MapMeasureContext = Pick<
  CanvasRenderingContext2D,
  'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'fill' | 'stroke' | 'arc' | 'arcTo' | 'setLineDash' | 'fillText' | 'measureText' | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineJoin' | 'lineCap' | 'font' | 'textAlign' | 'textBaseline'
>;

function trace(ctx: MapMeasureContext, points: readonly Px[], closed: boolean): void {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  if (closed) ctx.closePath();
}

function roundRect(ctx: MapMeasureContext, x0: number, y0: number, x1: number, y1: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x0 + r, y0);
  ctx.arcTo(x1, y0, x1, y1, r);
  ctx.arcTo(x1, y1, x0, y1, r);
  ctx.arcTo(x0, y1, x0, y0, r);
  ctx.arcTo(x0, y0, x1, y0, r);
  ctx.closePath();
}

/**
 * 描画の列を地図の canvas へ描く(列の順。ラベルは drawList が最後に並べる)。見た目は 3D 表示の層と同じ(MAP_MEASURE_STYLE)。
 * 描いたラベルの矩形を書いた順に返す(後のものが上)。
 */
export function drawMapMeasure(ctx: MapMeasureContext, items: readonly DrawItem[]): MapMeasureLabelRect[] {
  const st = MAP_MEASURE_STYLE;
  const rects: MapMeasureLabelRect[] = [];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const item of items) {
    switch (item.type) {
      case 'fill':
        trace(ctx, item.points, true);
        ctx.fillStyle = item.color === 'normal' ? (item.tint === undefined ? st.fillNormal : tintFill(item.tint)) : st.fillSelected;
        ctx.fill();
        break;
      case 'path': {
        trace(ctx, item.points, item.closed);
        const guide = item.color === 'guide';
        ctx.lineWidth = guide ? st.guidePx : item.thin ? st.thinPx : st.linePx;
        ctx.strokeStyle = strokeColor(item.color, item.tint);
        ctx.setLineDash(guide ? [...st.guideDash] : item.dash ? [...st.dash] : []);
        ctx.stroke();
        ctx.setLineDash([]);
        break;
      }
      case 'marker':
        ctx.beginPath();
        ctx.arc(item.x, item.y, item.size / 2, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor(item.color, item.tint);
        ctx.fill();
        ctx.lineWidth = st.markerBorderPx;
        ctx.strokeStyle = st.markerBorder;
        ctx.stroke();
        break;
      case 'candidate':
        ctx.beginPath();
        ctx.arc(item.x, item.y, st.candidateRadius, 0, Math.PI * 2);
        ctx.lineWidth = st.candidatePx;
        ctx.strokeStyle = st.candidate;
        ctx.stroke();
        break;
      case 'label': {
        ctx.font = st.labelFont;
        const w = ctx.measureText(item.text).width + st.labelPadX * 2;
        const x0 = item.x - w / 2;
        const y0 = item.anchor === 'above' ? item.y - st.labelAbove - st.labelHeight : item.y - st.labelHeight / 2;
        const x1 = x0 + w;
        const y1 = y0 + st.labelHeight;
        roundRect(ctx, x0, y0, x1, y1, st.labelRadius);
        ctx.fillStyle = st.labelBg;
        ctx.fill();
        if (item.color === 'selected') {
          ctx.lineWidth = 1;
          ctx.strokeStyle = st.selected;
          ctx.stroke();
        }
        ctx.fillStyle = st.labelFg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.text, item.x, (y0 + y1) / 2);
        rects.push({ id: item.id, x0, y0, x1, y1, text: item.text, ...(item.main === true ? { main: true } : {}) });
        break;
      }
    }
  }
  return rects;
}

/** ラベルの当たり: 後に描いたもの(上)から見て、矩形の中(縁を含む)の計測の ID。無ければ null。 */
export function hitMapMeasureLabel(rects: readonly MapMeasureLabelRect[], x: number, y: number): string | null {
  for (let i = rects.length - 1; i >= 0; i--) {
    const r = rects[i]!;
    if (x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1) return r.id;
  }
  return null;
}

// 2D フロアマップでのスペースクリアの表示と操作の純関数(詳細設計 §62.27、機能設計 §62.7)。移植元は mmview2 の pc-hide-volume-map.ts。
// 作成・編集中の 1 つの形から、上から見た輪郭・隅と頂点・中点・回転の取っ手の置き場を作り、canvas の px の当たりと、地図のドラッグの形を求める。
// 画面への写し(サイト座標の x・y → canvas の px)は呼び手が渡す。canvas・DOM・signal・three を知らない。形を変える式は 3D 表示の持ち手と同じ hide-volume-session.ts を使う。
import { hideLocalToSite, hideOrientationMatrix, hideSiteToLocal } from '../../shared/hide-volume-pose.ts';
import type { Vec2 } from '../volume/polygon.ts';
import { HIDE_HANDLE_HIT_PX } from './hide-volume-handles.ts';
import { hideRotationAngleDeg } from './hide-volume-grips.ts';
import {
  type HideNotice,
  type HideSession,
  type HideSessionShape,
  dragCorner,
  hideBoxCenter,
  hideProxyPose,
  insertVertex,
  rotateHideAbout,
  translateHideShape,
  tryMoveVertex,
} from './hide-volume-session.ts';
import { ROTATE_HANDLE_HIT_PX, ROTATE_HANDLE_OFFSET_PX } from './crop-box.ts';
import { MAP_GIZMO_SITE_AXES, type MapGizmoSpec, type MapGizmoVec, mapGizmoAxes, mapGizmoMove, mapGizmoTurnDeg } from './map-gizmo.ts';

// ---- 定数(mmview2 pc-hide-volume-map.ts と同じ値。詳細設計 §62.27.1)----

/** 付け根から回転の取っ手の中心までの離れ(px)。 */
export const MAP_HIDE_ROTATE_OFFSET_PX = ROTATE_HANDLE_OFFSET_PX;
/** 回転の取っ手の向きに使う向きの行列の Y の列の x・y の長さの下限(これ未満なら Z の列)。 */
export const MAP_HIDE_GRIP_DIRECTION_MIN = 0.1;
/** 輪郭の線の上を内側とみなす距離(px。線の太さ 2 px の半分)。 */
export const MAP_HIDE_LINE_HIT_PX = 1;
/** 形の内側の押下を移動に切り替える動きのしきい値(px。ちょうどは超えない)。 */
export const MAP_HIDE_CLICK_MOVE_PX = 5;
/** 長押しの時間(ms。これ以上の保持はクリックにしない)。 */
export const MAP_HIDE_HOLD_MS = 1000;
/** 見た目(3D 表示のハンドル・取っ手と同じ値。§62.19)。 */
export const MAP_HIDE_STYLE = {
  color: '#00e5ff',
  fillOpacity: 0.12,
  linePx: 2,
  handlePx: 16,
  midOpacity: 0.4,
  selectedColor: '#ff3d00',
  selectedInnerPx: 20,
  selectedOuterPx: 24,
} as const;

const HULL_EPS = 1e-9;
const CANVAS_DIR_MIN_PX = 1e-9;

export type MapPx = readonly [number, number];

/** 地図の隅・頂点・中点のハンドル(index は 3D の隅・頂点・辺の番号と同じ)。 */
export interface MapHideHandle {
  readonly kind: 'corner' | 'vertex' | 'mid';
  readonly index: number;
  readonly x: number;
  readonly y: number;
  readonly selected: boolean;
}

/** 地図に描く内容(px)。 */
export interface MapHideLayout {
  /** 向きの X の角と Y の角がどちらも 0 か。 */
  readonly level: boolean;
  /** 上から見た輪郭の px。 */
  readonly outline: readonly MapPx[];
  /** 隅・頂点と中点(形状編集で水平のときだけ。描く順: 中点 → 隅・頂点)。 */
  readonly handles: readonly MapHideHandle[];
  /** 回転の取っ手の付け根と中心の px(形状編集のときだけ)。 */
  readonly rotate: { readonly base: MapPx; readonly grip: MapPx } | null;
  /** 回転の中心(箱の中心のサイト座標の x・y)。 */
  readonly center: Vec2;
}

/** 地図の当たり: 回転の取っ手 / 隅・頂点 / 中点 / 形の内側。 */
export type MapHideTarget = { readonly kind: 'rotate' } | { readonly kind: 'corner' | 'vertex' | 'mid'; readonly index: number } | { readonly kind: 'inside' };

/** 向きが水平か: X の角と Y の角がどちらも 0(−0 を含む)。Z の角は問わない。許容差を持たない(mmview2 isLevelOrientation)。 */
export function isLevelHide(shape: Pick<HideSessionShape, 'orientationDeg'>): boolean {
  return shape.orientationDeg[0] === 0 && shape.orientationDeg[1] === 0;
}

/** 凸包(反時計回り。Andrew の単調連鎖)。同じ点と一直線上の点を除く。異なる点が 2 つ以下ならその点だけ。 */
export function convexHull(points: readonly Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const unique: Vec2[] = [];
  for (const p of sorted) {
    const last = unique.at(-1);
    if (last === undefined || Math.hypot(p[0] - last[0], p[1] - last[1]) > HULL_EPS) unique.push([p[0], p[1]]);
  }
  if (unique.length <= 2) return unique;
  const cross = (o: Vec2, a: Vec2, b: Vec2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: readonly Vec2[]): Vec2[] => {
    const chain: Vec2[] = [];
    for (const p of list) {
      while (chain.length >= 2 && cross(chain[chain.length - 2]!, chain[chain.length - 1]!, p) <= HULL_EPS) chain.pop();
      chain.push(p);
    }
    chain.pop();
    return chain;
  };
  return [...half(unique), ...half([...unique].reverse())];
}

/** 上から見た輪郭(サイト座標の x・y)。水平の形は局所の頂点を底面で写した点、垂直・傾けた形は底面と上面の全部の頂点を写した点の凸包。 */
export function mapHideOutline(shape: HideSessionShape): { readonly level: boolean; readonly points: readonly Vec2[] } {
  const xy = (p: readonly number[]): Vec2 => [p[0]!, p[1]!];
  if (isLevelHide(shape)) return { level: true, points: shape.vertices.map(([x, y]) => xy(hideLocalToSite(shape, [x, y, shape.bottom]))) };
  const all: Vec2[] = [];
  for (const z of [shape.bottom, shape.top]) for (const [x, y] of shape.vertices) all.push(xy(hideLocalToSite(shape, [x, y, z])));
  return { level: false, points: convexHull(all) };
}

/** 回転の取っ手の付け根(サイト座標): 中心 c から、向きの行列の Y の列(上から見て 0.1 未満なら Z の列)の向き d へ輪郭の最も遠い所まで進んだ点。 */
export function mapHideGripBase(shape: HideSessionShape, outline: readonly Vec2[]): { readonly center: Vec2; readonly direction: Vec2; readonly base: Vec2 } {
  const c = hideBoxCenter(shape).site;
  const center: Vec2 = [c[0], c[1]];
  const r = hideOrientationMatrix(shape.orientationDeg);
  const yLen = Math.hypot(r[1], r[4]);
  const zLen = Math.hypot(r[2], r[5]);
  const direction: Vec2 = yLen < MAP_HIDE_GRIP_DIRECTION_MIN ? (zLen > 0 ? [r[2] / zLen, r[5] / zLen] : [0, 1]) : [r[1] / yLen, r[4] / yLen];
  let reach = 0;
  for (const p of outline) reach = Math.max(reach, (p[0] - center[0]) * direction[0] + (p[1] - center[1]) * direction[1]);
  return { center, direction, base: [center[0] + direction[0] * reach, center[1] + direction[1] * reach] };
}

/**
 * 地図に描く内容(置く前・セッションが無ければ null)。輪郭はいつも、隅・頂点は形状編集で水平のとき、中点と選んだ頂点はさらに多角形のとき、
 * 回転の取っ手は形状編集のとき。取っ手は付け根から、向き d を画面へ写した向きへ 30 px(写した向きが潰れれば画面の上)。
 */
export function layoutMapHide(s: HideSession | null, toScreen: (x: number, y: number) => MapPx): MapHideLayout | null {
  const shape = s?.shape ?? null;
  if (s === null || shape === null) return null;
  const { level, points } = mapHideOutline(shape);
  const outline = points.map(([x, y]) => toScreen(x, y));
  const shapeMode = s.mode === 'shape';
  const handles: MapHideHandle[] = [];
  if (shapeMode && level) {
    const at = (x: number, y: number): MapPx => {
      const p = hideLocalToSite(shape, [x, y, shape.bottom]);
      return toScreen(p[0], p[1]);
    };
    const vs = shape.vertices;
    if (shape.kind === 'polygon') {
      vs.forEach(([x, y], i) => {
        const [nx, ny] = vs[(i + 1) % vs.length]!;
        const [px, py] = at((x + nx) / 2, (y + ny) / 2);
        handles.push({ kind: 'mid', index: i, x: px, y: py, selected: false });
      });
    }
    const kind = shape.kind === 'rect' ? 'corner' : 'vertex';
    vs.forEach(([x, y], i) => {
      const [px, py] = at(x, y);
      handles.push({ kind, index: i, x: px, y: py, selected: kind === 'vertex' && s.selected === i });
    });
  }
  const g = mapHideGripBase(shape, points);
  let rotate: MapHideLayout['rotate'] = null;
  if (shapeMode) {
    const base = toScreen(g.base[0], g.base[1]);
    const ahead = toScreen(g.base[0] + g.direction[0], g.base[1] + g.direction[1]);
    const dx = ahead[0] - base[0];
    const dy = ahead[1] - base[1];
    const len = Math.hypot(dx, dy);
    const [ux, uy] = len < CANVAS_DIR_MIN_PX ? [0, -1] : [dx / len, dy / len];
    rotate = { base, grip: [base[0] + ux * MAP_HIDE_ROTATE_OFFSET_PX, base[1] + uy * MAP_HIDE_ROTATE_OFFSET_PX] };
  }
  return { level, outline, handles, rotate, center: g.center };
}

/** 点が多角形の内か(偶奇。凹形も形どおり)。 */
function insidePolygon(poly: readonly MapPx[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segmentDistance(x: number, y: number, a: MapPx, b: MapPx): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
  return Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy));
}

/**
 * 当たり: 回転の取っ手(12 px)→ 隅・頂点(12 px)→ 中点(12 px)→ 形の内側(輪郭の内か、どれかの辺から 1 px 以内)→ null。
 * 同じ順の中では最も近いもの(同じ距離なら並びの先)。回転の取っ手が無い(形状編集でない)なら内側も当たりにしない。
 */
export function pickMapHide(layout: MapHideLayout | null, x: number, y: number): MapHideTarget | null {
  if (layout === null || layout.rotate === null) return null;
  const [gx, gy] = layout.rotate.grip;
  if (Math.hypot(gx - x, gy - y) <= ROTATE_HANDLE_HIT_PX) return { kind: 'rotate' };
  for (const kinds of [['corner', 'vertex'], ['mid']] as const) {
    let best: MapHideHandle | null = null;
    let bestD = Infinity;
    for (const h of layout.handles) {
      if (!(kinds as readonly string[]).includes(h.kind)) continue;
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= HIDE_HANDLE_HIT_PX && d < bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best !== null) return { kind: best.kind, index: best.index };
  }
  const poly = layout.outline;
  if (poly.length >= 3 && (insidePolygon(poly, x, y) || poly.some((a, i) => segmentDistance(x, y, a, poly[(i + 1) % poly.length]!) <= MAP_HIDE_LINE_HIT_PX))) return { kind: 'inside' };
  return null;
}

/** サイト座標の x・y → 水平の形の局所の x・y。 */
export function mapToLocalXY(shape: HideSessionShape, p: Vec2): Vec2 {
  const l = hideSiteToLocal(shape, [p[0], p[1], shape.origin[2]]);
  return [l[0], l[1]];
}

/** 地図の移動: 押した点から今の点までのサイトの差(z は 0)を translateHideShape で当てる(軸ごとに 0.001 m に丸める)。 */
export function mapMovedHide(start: HideSessionShape, from: Vec2, to: Vec2): HideSessionShape {
  return translateHideShape(start, [to[0] - from[0], to[1] - from[1], 0], 'site');
}

/** 地図の回転: 中心 c から見た押した点と今の点の方位の差(上から見て反時計回りが正)だけ、サイトの +Z 軸のまわりに回す(0.1° に丸め)。定まらなければ null。 */
export function mapRotatedHide(start: HideSessionShape, center: Vec2, from: Vec2, to: Vec2): HideSessionShape | null {
  const deg = hideRotationAngleDeg(center, from, to);
  return deg === null ? null : rotateHideAbout(start, [0, 0, 1], deg);
}

/** 隅・頂点・中点のドラッグの結果: 新しい形(中点は足した頂点の番号も)か、拒んだ理由。 */
export type MapHandleDragResult = { readonly shape: HideSessionShape; readonly inserted?: number } | HideNotice;

/** 隅・頂点・中点を今の点 to(サイト座標)へ動かした形。規則は 3D 表示のハンドルと同じ(dragCorner・tryMoveVertex・insertVertex)。 */
export function mapHandleDrag(start: HideSessionShape, target: { readonly kind: 'corner' | 'vertex' | 'mid'; readonly index: number }, to: Vec2): MapHandleDragResult {
  const p = mapToLocalXY(start, to);
  if (target.kind === 'corner') return { shape: dragCorner(start, target.index, p) };
  if (target.kind === 'vertex') {
    const r = tryMoveVertex(start, target.index, p);
    return typeof r === 'string' ? r : { shape: r };
  }
  const r = insertVertex(start, target.index, p);
  return typeof r === 'string' ? r : { shape: r.shape, inserted: r.index };
}

/** 押した位置から今の位置までが 5 px を超えたか(ちょうど 5 は超えない)。 */
export function exceedsMapHideMove(from: MapPx, to: MapPx): boolean {
  return Math.hypot(to[0] - from[0], to[1] - from[1]) > MAP_HIDE_CLICK_MOVE_PX;
}

/** 内側を離したのがクリックか: 5 px を超えて動いていない ∧ 押してから 1000 ms 未満。 */
export function isMapHideClick(from: MapPx, to: MapPx, ms: number): boolean {
  return !exceedsMapHideMove(from, to) && ms < MAP_HIDE_HOLD_MS;
}

// ---- 移動・回転のモードの地図のギズモ(詳細設計 §71.3、機能設計 §71.3)----

/**
 * 地図のギズモの置き方: 置いた後で操作のモードが移動か回転のときだけ。原点は 3D 表示のギズモと同じ(移動はモデル原点、回転は箱の中心)を上から見た点、
 * 軸はサイト座標ならサイトの +X・+Y、OBJECT 座標なら向きの X・Y の列を上から見た向き。移動は矢印と(設定 ON なら)円弧、回転は円弧だけ。
 */
export function mapHideGizmoSpec(session: HideSession | null, moveWithRotate: boolean): MapGizmoSpec | null {
  const shape = session?.shape ?? null;
  if (session === null || shape === null || (session.mode !== 'move' && session.mode !== 'rotate')) return null;
  const pose = hideProxyPose(shape, session.mode);
  const m = hideOrientationMatrix(shape.orientationDeg);
  const axes = session.space === 'site' ? MAP_GIZMO_SITE_AXES : mapGizmoAxes([m[0], m[3], m[6]], [m[1], m[4], m[7]]);
  return { origin: [pose.position[0], pose.position[1]], axes, translate: session.mode === 'move', rotate: session.mode === 'rotate' || moveWithRotate };
}

/** 矢印のドラッグ: 押した時の形を、軸の向き dir へ射影した水平の差だけサイト座標で動かす(0.001 m に丸め。高さは変えない)。 */
export function mapGizmoMovedHide(start: HideSessionShape, dir: MapGizmoVec, from: Vec2, to: Vec2): HideSessionShape {
  const [dx, dy] = mapGizmoMove(dir, from, to);
  return translateHideShape(start, [dx, dy, 0], 'site');
}

/** 円弧のドラッグ: ギズモの原点 center から見た方位の差だけ、箱の中心を通るサイトの +Z 軸のまわりに回す(0.1° に丸め)。定まらなければ null。 */
export function mapGizmoTurnedHide(start: HideSessionShape, center: Vec2, from: Vec2, to: Vec2): HideSessionShape | null {
  const deg = mapGizmoTurnDeg(center, from, to);
  return deg === null ? null : rotateHideAbout(start, [0, 0, 1], deg);
}

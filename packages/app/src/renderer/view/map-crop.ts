// 2D フロアマップのクロップの箱(詳細設計 §10.12、機能設計 §9.11)。箱の水平の断面の置き方・取っ手の当たり・ドラッグから新しい箱を求める純関数。
// 見た目と操作は IVION の 2D の表示の Crop view にそろえる(4 隅・4 辺の中点の黄の丸と、+y の辺の外の橙の回転の取っ手)。canvas を知らない。
// 画面への写し(サイト座標の x・y → px)は呼び手が渡す。ドラッグの式はサイト座標の x・y で持ち、px を知らない。高さ(中心の z と高さの辺)は変えない。
import type { CropBox } from '../../shared/crop.ts';
import { ROTATE_HANDLE_COLOR, ROTATE_HANDLE_HIT_PX, ROTATE_HANDLE_OFFSET_PX, ROTATE_HANDLE_PX, clampCropSize, cropAxes, normalizeYaw } from './crop-box.ts';

// ---- 定数(詳細設計 §10.12.4。値は実物レビューで決め直す) ----

/** 隅と辺の中点の丸の半径と当たり(px)。 */
export const MAP_CROP_DOT_PX = 6;
export const MAP_CROP_HIT_PX = 9;
/** 回転の取っ手の丸の半径と当たり(px)。3D の頂点の回転の取っ手と同じ値(crop-box.ts の 1 か所に置く。詳細設計 §10.14)。 */
export const MAP_CROP_ROTATE_PX = ROTATE_HANDLE_PX;
export const MAP_CROP_ROTATE_HIT_PX = ROTATE_HANDLE_HIT_PX;
/** +y の辺の中点から回転の取っ手の中心までの離れ(px)。 */
export const MAP_CROP_ROTATE_OFFSET_PX = ROTATE_HANDLE_OFFSET_PX;
/** 回転の取っ手の色(橙)。 */
export const MAP_CROP_ROTATE_COLOR = ROTATE_HANDLE_COLOR;
/** 箱の内側の塗りの不透明度と線の太さ(px)。 */
export const MAP_CROP_FILL_OPACITY = 0.12;
export const MAP_CROP_LINE_PX = 2;
/** 回転の交点が中心からこれ未満なら角が定まらない(m。3D の回転の円弧と同じ)。 */
const PIVOT_MIN_M = 0.001;

export type MapCropHandle =
  | { readonly kind: 'corner'; readonly sx: 1 | -1; readonly sy: 1 | -1 }
  | { readonly kind: 'edge'; readonly axis: 0 | 1; readonly sign: 1 | -1 }
  | { readonly kind: 'rotate' }
  | { readonly kind: 'inside' };

export interface PlacedMapCropHandle {
  readonly handle: MapCropHandle;
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

export interface MapCropLayout {
  /** 箱の 4 隅の px(局所の (−,−)・(+,−)・(+,+)・(−,+) の順)。 */
  readonly corners: readonly (readonly [number, number])[];
  /** 取っ手(描く順: 辺の中点 4・隅 4・回転)。 */
  readonly handles: readonly PlacedMapCropHandle[];
  /** 回転の取っ手と結ぶ +y の辺の中点の px。 */
  readonly rotateBase: readonly [number, number];
}

const sign = (s: number): string => (s > 0 ? '+' : '-');

/** 取っ手の識別(corner:+-・edge:x+・rotate・inside)。試験の口と E2E が使う。 */
export function mapCropHandleId(h: MapCropHandle): string {
  switch (h.kind) {
    case 'corner':
      return `corner:${sign(h.sx)}${sign(h.sy)}`;
    case 'edge':
      return `edge:${h.axis === 0 ? 'x' : 'y'}${sign(h.sign)}`;
    case 'rotate':
      return 'rotate';
    case 'inside':
      return 'inside';
  }
}

/** 局所の (u, v)(辺の半分を 1 とする x・y)のサイト座標の x・y。 */
function localPoint(box: CropBox, u: number, v: number): [number, number] {
  const [ax, ay] = cropAxes(box);
  const hx = box.size[0] / 2;
  const hy = box.size[1] / 2;
  return [box.center[0] + ax[0] * u * hx + ay[0] * v * hy, box.center[1] + ax[1] * u * hx + ay[1] * v * hy];
}

const CORNER_ORDER: readonly (readonly [1 | -1, 1 | -1])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];
const EDGES: readonly { readonly axis: 0 | 1; readonly sign: 1 | -1 }[] = [
  { axis: 0, sign: 1 },
  { axis: 0, sign: -1 },
  { axis: 1, sign: 1 },
  { axis: 1, sign: -1 },
];

/**
 * 箱の水平の断面の 4 隅と取っ手を画面へ置く。回転の取っ手は +y の辺の中点から、局所の +y を画面へ写した向きへ MAP_CROP_ROTATE_OFFSET_PX 離す
 * (写した向きが潰れるほど小さく写るときは、地図の回転 rotationDeg(度。反時計回り。2D フロアマップの回転、詳細設計 §21.4.6)を足した画面での局所の +y の向き
 * (−sin(yaw + 回転), −cos(yaw + 回転)) で代える)。箱の yaw は地図の回転と独立で、toScreen が回した写像なら取っ手も一緒に回る。
 */
export function layoutMapCrop(box: CropBox, toScreen: (x: number, y: number) => readonly [number, number], rotationDeg = 0): MapCropLayout {
  const at = (u: number, v: number): readonly [number, number] => {
    const [x, y] = localPoint(box, u, v);
    return toScreen(x, y);
  };
  const corners = CORNER_ORDER.map(([u, v]) => at(u, v));
  const handles: PlacedMapCropHandle[] = [];
  for (const e of EDGES) {
    const [x, y] = e.axis === 0 ? at(e.sign, 0) : at(0, e.sign);
    const handle: MapCropHandle = { kind: 'edge', axis: e.axis, sign: e.sign };
    handles.push({ handle, id: mapCropHandleId(handle), x, y });
  }
  for (const [sx, sy] of [
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ] as const) {
    const [x, y] = at(sx, sy);
    const handle: MapCropHandle = { kind: 'corner', sx, sy };
    handles.push({ handle, id: mapCropHandleId(handle), x, y });
  }
  const base = at(0, 1);
  const center = at(0, 0);
  let dx = base[0] - center[0];
  let dy = base[1] - center[1];
  let len = Math.hypot(dx, dy);
  if (!(len >= 1e-9)) {
    const a = box.yaw + (rotationDeg * Math.PI) / 180;
    dx = -Math.sin(a);
    dy = -Math.cos(a);
    len = 1;
  }
  const rotate: MapCropHandle = { kind: 'rotate' };
  handles.push({ handle: rotate, id: 'rotate', x: base[0] + (dx / len) * MAP_CROP_ROTATE_OFFSET_PX, y: base[1] + (dy / len) * MAP_CROP_ROTATE_OFFSET_PX });
  return { corners, handles, rotateBase: base };
}

/** 点 (x, y) が多角形の内か(境界を含む)。凸の 4 角形を辺の外積の符号で見る。 */
function insidePolygon(poly: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let pos = false;
  let neg = false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const c = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (c > 0) pos = true;
    else if (c < 0) neg = true;
    if (pos && neg) return false;
  }
  return true;
}

const PICK_ORDER = { rotate: 0, corner: 1, edge: 2 } as const;

/**
 * 当たり: 回転 → 隅 → 辺の中点の順に、丸の中心から当たりの px の内のものを取る(同じ種類なら近い方、同じ距離なら置いた順の先)。
 * どれでもなく 4 隅の多角形の内(境界を含む)なら inside、外なら null。
 */
export function pickMapCrop(layout: MapCropLayout, x: number, y: number): MapCropHandle | null {
  let best: { readonly h: PlacedMapCropHandle; readonly order: number; readonly d: number } | null = null;
  for (const h of layout.handles) {
    if (h.handle.kind === 'inside') continue;
    const d = Math.hypot(h.x - x, h.y - y);
    if (d > (h.handle.kind === 'rotate' ? MAP_CROP_ROTATE_HIT_PX : MAP_CROP_HIT_PX)) continue;
    const order = PICK_ORDER[h.handle.kind];
    if (best === null || order < best.order || (order === best.order && d < best.d)) best = { h, order, d };
  }
  if (best !== null) return best.h.handle;
  return layout.corners.length >= 3 && insidePolygon(layout.corners, x, y) ? { kind: 'inside' } : null;
}

/**
 * ドラッグ: 押した時の箱 start と、押した位置 from・今の位置 to(サイト座標の x・y)から新しい箱を求め直す。高さは変えない。
 * 回転で from か to が中心から 1 mm 未満のときは定まらないので null(呼び手は直前の箱のまま置く)。
 */
export function dragMapCrop(start: CropBox, handle: MapCropHandle, from: readonly [number, number], to: readonly [number, number]): CropBox | null {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const [ax, ay] = cropAxes(start);
  const z = start.center[2];
  switch (handle.kind) {
    case 'inside':
      return { ...start, center: [start.center[0] + dx, start.center[1] + dy, z] };
    case 'corner': {
      const [cx, cy] = localPoint(start, handle.sx, handle.sy);
      const [ox, oy] = localPoint(start, -handle.sx, -handle.sy);
      const rx = cx + dx - ox;
      const ry = cy + dy - oy;
      // 向かいの隅を固定し、局所の x・y で測った長さを辺にする。裏返る分は下限で止める。
      const sx = clampCropSize(handle.sx * (rx * ax[0] + ry * ax[1]));
      const sy = clampCropSize(handle.sy * (rx * ay[0] + ry * ay[1]));
      const nx = ox + ax[0] * ((handle.sx * sx) / 2) + ay[0] * ((handle.sy * sy) / 2);
      const ny = oy + ax[1] * ((handle.sx * sx) / 2) + ay[1] * ((handle.sy * sy) / 2);
      return { ...start, center: [nx, ny, z], size: [sx, sy, start.size[2]] };
    }
    case 'edge': {
      const axis = handle.axis === 0 ? ax : ay;
      const n: [number, number] = [axis[0] * handle.sign, axis[1] * handle.sign];
      const delta = dx * n[0] + dy * n[1];
      const old = start.size[handle.axis];
      const next = clampCropSize(old + delta);
      const size: [number, number, number] = [start.size[0], start.size[1], start.size[2]];
      size[handle.axis] = next;
      const shift = (next - old) / 2;
      return { ...start, center: [start.center[0] + n[0] * shift, start.center[1] + n[1] * shift, z], size };
    }
    case 'rotate': {
      const fx = from[0] - start.center[0];
      const fy = from[1] - start.center[1];
      const tx = to[0] - start.center[0];
      const ty = to[1] - start.center[1];
      if (Math.hypot(fx, fy) < PIVOT_MIN_M || Math.hypot(tx, ty) < PIVOT_MIN_M) return null;
      return { ...start, yaw: normalizeYaw(start.yaw + Math.atan2(ty, tx) - Math.atan2(fy, fx)) };
    }
  }
}

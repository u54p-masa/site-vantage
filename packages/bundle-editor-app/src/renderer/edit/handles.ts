// ハンドルの並び・当たり・ドラッグの式(詳細設計 §4.26・機能設計 §2.19・§2.20)。式は mmview2 の pc-hide-volume/ から写し、
// 自己交差の判定だけは写さず core の isSelfIntersecting を使う(書き出しと同じ判定にするため。詳細設計 §1.8)。
// 位置はサイト座標(3D)か [緯度, 経度](2D)。画面の投影は呼ぶ側(ビュー)が行う。
import { frameOf, fromLocal, rectPolygon, volumeOrientation, type Mask2d, type Point2, type Vec3, type Volume } from '@bundle-editor/core/geometry';
import { finalizeVolume, MIN_HEIGHT, MIN_RECT_SIDE, round3, roundAngle } from './mask-ops.ts';
import { lonDelta, wrapLon, type LonMode } from './placement.ts';

/** 当たりの半径(画面の px。ハンドルの中心の投影から)。 */
export const HANDLE_HIT_PX = 12;
/** 回転のハンドルの当たりの半径(画面の px。他のハンドルより大きく描くため。機能設計 §2.19)。 */
export const ROTATE_HIT_PX = 18;
/** 回転のハンドルを手前の辺の外へ出す距離(m)。 */
export const ROTATE_OFFSET_M = 0.3;
/** 視線と鉛直の成す角がこれ未満なら、高さは画面の上下の移動量で決める(度)。 */
export const NEAR_VERTICAL_DEG = 15;

export type Handle =
  | { readonly kind: 'vertex'; readonly index: number }
  | { readonly kind: 'midpoint'; readonly index: number }
  | { readonly kind: 'corner'; readonly index: number }
  | { readonly kind: 'edge'; readonly index: number }
  | { readonly kind: 'rotate' }
  | { readonly kind: 'height'; readonly which: 'top' | 'bottom' }
  | { readonly kind: 'body' };

/** 当たりの順(先が勝つ)。 */
const ORDER: readonly Handle['kind'][] = ['vertex', 'midpoint', 'corner', 'edge', 'rotate', 'height', 'body'];

/** ハンドルとその位置(3D はサイト座標、2D は [緯度, 経度, 0])。axis は垂直のボリュームの厚みのハンドルの向き(サイト座標の法線。§4.58)。 */
export interface PlacedHandle {
  readonly handle: Handle;
  readonly position: Vec3;
  readonly axis?: Vec3;
}

const mid = (a: Point2, b: Point2): Point2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** 矩形の 4 隅(反時計回り。rectPolygon と同じ並び)。 */
export function rectCorners(shape: Extract<Volume['shape'], { type: 'rect' }>): Point2[] {
  return rectPolygon([shape.center[0], shape.center[1]], shape.width, shape.depth, shape.rotationDeg);
}

/** 押す面の w(詳細設計 §4.57): 水平は底面(zBottom)、垂直・自由は手前の面(zTop)。 */
export function faceW(volume: Volume): number {
  return volumeOrientation(volume) === 'horizontal' ? volume.zBottom : volume.zTop;
}

/** 高さ・厚みのハンドルを通る軸(局所座標の形の中心の (u, v)。rect は中心、polygon は頂点の平均)。 */
export function heightAxis(volume: Volume): Point2 {
  const s = volume.shape;
  if (s.type === 'rect') return [s.center[0], s.center[1]];
  return [s.points.reduce((sum, p) => sum + p[0], 0) / s.points.length, s.points.reduce((sum, p) => sum + p[1], 0) / s.points.length];
}

/**
 * ボリュームのハンドルの並び(詳細設計 §4.57)。局所座標で並べて fromLocal でサイト座標にして返す。角・辺・頂点・中点は押す面(faceW)の上、
 * 高さ・厚みは形の中心の上面・底面(垂直は手前・奥の面)。回転は、水平の矩形は手前の辺(辺 0)の真ん中から外へ、垂直は局所座標の外接矩形の
 * 右(u が最大)の辺から外へ、高さ(v)の中央に置く(水平の多角形と自由は持たない。§4.71)。垂直・自由の厚みのハンドルは向き axis(サイト座標の法線)を持つ。
 */
export function volumeHandles(volume: Volume): PlacedHandle[] {
  const orientation = volumeOrientation(volume);
  const frame = frameOf(volume);
  const z = faceW(volume);
  const out: PlacedHandle[] = [];
  const at = (u: number, v: number, w: number): Vec3 => fromLocal(frame, [u, v, w]);
  let outline: Point2[];
  if (volume.shape.type === 'rect') {
    const s = volume.shape;
    const corners = rectCorners(s);
    outline = corners;
    corners.forEach((c, index) => out.push({ handle: { kind: 'corner', index }, position: at(c[0], c[1], z) }));
    corners.forEach((c, index) => {
      const m = mid(c, corners[(index + 1) % 4] as Point2);
      out.push({ handle: { kind: 'edge', index }, position: at(m[0], m[1], z) });
    });
    if (orientation === 'horizontal') {
      // 回転: 手前の辺(辺 0)の真ん中から外へ。
      const e = mid(corners[0] as Point2, corners[1] as Point2);
      const nx = e[0] - s.center[0];
      const ny = e[1] - s.center[1];
      const n = Math.hypot(nx, ny) || 1;
      out.push({ handle: { kind: 'rotate' }, position: [e[0] + (nx / n) * ROTATE_OFFSET_M, e[1] + (ny / n) * ROTATE_OFFSET_M, z] });
    }
  } else {
    const pts = volume.shape.points;
    outline = pts.map((p): Point2 => [p[0], p[1]]);
    pts.forEach((p, index) => out.push({ handle: { kind: 'vertex', index }, position: at(p[0], p[1], z) }));
    pts.forEach((p, index) => {
      const m = mid(p, pts[(index + 1) % pts.length] as Point2);
      out.push({ handle: { kind: 'midpoint', index }, position: at(m[0], m[1], z) });
    });
  }
  if (orientation === 'vertical') {
    // 回転: 局所座標の外接矩形の右の辺から外へ、高さの中央(手前から見た右が +u。e_w = e_u × e_v)。
    const us = outline.map((p) => p[0]);
    const vs = outline.map((p) => p[1]);
    out.push({ handle: { kind: 'rotate' }, position: at(Math.max(...us) + ROTATE_OFFSET_M, (Math.min(...vs) + Math.max(...vs)) / 2, z) });
  }
  const [cu, cv] = heightAxis(volume);
  // 法線: 自由は frame.w、垂直は e_w = (sin h, −cos h, 0)。x + 0・0 − x で −0 を出さない。
  const axis: Vec3 | null = frame === null ? null : frame.u !== undefined ? frame.w : [frame.sin + 0, 0 - frame.cos, 0];
  for (const which of ['top', 'bottom'] as const) {
    const position = at(cu, cv, which === 'top' ? volume.zTop : volume.zBottom);
    out.push(axis === null ? { handle: { kind: 'height', which }, position } : { handle: { kind: 'height', which }, position, axis });
  }
  return out;
}

/** 2D マスクのハンドルの並び(位置は [緯度, 経度, 0])。 */
export function mask2dHandles(mask: Mask2d): PlacedHandle[] {
  const s = mask.shape;
  const out: PlacedHandle[] = [];
  if (s.type === 'rect') {
    const lonMax = s.lonMin <= s.lonMax ? s.lonMax : s.lonMax + 360;
    const corners: Point2[] = [
      [s.latMin, s.lonMin],
      [s.latMin, lonMax],
      [s.latMax, lonMax],
      [s.latMax, s.lonMin],
    ];
    corners.forEach((c, index) => out.push({ handle: { kind: 'corner', index }, position: [c[0], wrapLon(c[1]), 0] }));
    corners.forEach((c, index) => {
      const m = mid(c, corners[(index + 1) % 4] as Point2);
      out.push({ handle: { kind: 'edge', index }, position: [m[0], wrapLon(m[1]), 0] });
    });
  } else {
    s.points.forEach((p, index) => out.push({ handle: { kind: 'vertex', index }, position: [p[0], p[1], 0] }));
    s.points.forEach((p, index) => {
      const q = s.points[(index + 1) % s.points.length] as Point2;
      out.push({ handle: { kind: 'midpoint', index }, position: [(p[0] + q[0]) / 2, wrapLon(p[1] + lonDelta(p[1], q[1]) / 2), 0] });
    });
  }
  return out;
}

/** 画面に投影したハンドル(どのマスクのものか)。 */
export interface ScreenHandle {
  readonly maskId: string;
  readonly handle: Handle;
  readonly x: number;
  readonly y: number;
}

/**
 * ハンドルを押した位置(底面の水平面との交点・視線の [緯度, 経度])をドラッグに使うか。高さのハンドルは使わない(ハンドルを通る
 * 鉛直線の上で決める)ので、押した位置の視線が底面の水平面と交わらなくても(上面のハンドルが水平線より上)掴める。
 */
export function needsPressPoint(handle: Handle): boolean {
  return handle.kind !== 'height';
}

/**
 * ハンドルの当たり: 選択中のマスクのハンドルだけを、中心の投影から 12 px(回転だけ 18 px)以内で見て、頂点 → 中点 → 角 → 辺 → 回転 → 高さ → 本体の順に勝たせる。
 * bodyUnder は押した位置の下にある本体(塗り)のマスクの id(無ければ null)。
 */
export function pickHandle(handles: readonly ScreenHandle[], cursor: readonly [number, number], selectedId: string | null, bodyUnder: string | null): Handle | null {
  if (selectedId === null) return null;
  for (const kind of ORDER) {
    if (kind === 'body') return bodyUnder === selectedId ? { kind: 'body' } : null;
    const radius = kind === 'rotate' ? ROTATE_HIT_PX : HANDLE_HIT_PX;
    let best: ScreenHandle | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const h of handles) {
      if (h.maskId !== selectedId || h.handle.kind !== kind) continue;
      const d = Math.hypot(h.x - cursor[0], h.y - cursor[1]);
      if (d <= radius && d < bestDist) {
        best = h;
        bestDist = d;
      }
    }
    if (best !== null) return best.handle;
  }
  return null;
}

// ---- 3D ボリュームのドラッグ(押す面の上の点で動かす。押した時点のボリュームと押した点・今の点から新しいボリュームを作る) ----
// 式は局所座標の値で動かす(水平は局所 = サイト)。ビューは視線を局所座標へ直してから渡す(詳細設計 §4.57)。

export interface DragInput {
  /** 押した時点のボリューム。 */
  readonly volume: Volume;
  readonly handle: Handle;
  /** 押した点と今の点(押した時点の押す面(faceW)の上の局所座標の (u, v))。 */
  readonly start: Point2;
  readonly current: Point2;
  readonly shift?: boolean;
}

/** 矩形の局所の軸(u: 幅の向き、v: 奥行きの向き)。 */
function axes(rotationDeg: number): { readonly u: Point2; readonly v: Point2 } {
  const r = (rotationDeg * Math.PI) / 180;
  return { u: [Math.cos(r), Math.sin(r)], v: [-Math.sin(r), Math.cos(r)] };
}

const dot = (a: Point2, b: Point2): number => a[0] * b[0] + a[1] * b[1];

/**
 * 角・辺・回転・本体・頂点・中点のドラッグ。下限で止め、丸める(mask-ops.ts の finalizeVolume)。高さは dragHeight。
 * 角は対角を、辺は向かいの辺を固定する(向きは変えない)。
 */
export function dragVolume(input: DragInput): Volume {
  const { volume, handle, start, current } = input;
  const dx = current[0] - start[0];
  const dy = current[1] - start[1];
  const shape = volume.shape;
  if (handle.kind === 'body') {
    if (shape.type === 'rect') return finalizeVolume({ ...volume, shape: { ...shape, center: [shape.center[0] + dx, shape.center[1] + dy] } });
    return finalizeVolume({ ...volume, shape: { ...shape, points: shape.points.map((p): Point2 => [p[0] + dx, p[1] + dy]) } });
  }
  if (shape.type === 'polygon') {
    if (handle.kind === 'vertex') {
      const points = shape.points.map((p, i): Point2 => (i === handle.index ? [current[0], current[1]] : p));
      return finalizeVolume({ ...volume, shape: { ...shape, points } });
    }
    if (handle.kind === 'midpoint') {
      const points: Point2[] = [...shape.points];
      points.splice(handle.index + 1, 0, [current[0], current[1]]);
      return finalizeVolume({ ...volume, shape: { ...shape, points } });
    }
    return volume;
  }
  const { u, v } = axes(shape.rotationDeg);
  const c: Point2 = [shape.center[0], shape.center[1]];
  const hw = shape.width / 2;
  const hd = shape.depth / 2;
  // rectPolygon の並びの角の局所の符号(u, v)。
  const signs: readonly Point2[] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const toSite = (a: number, b: number): Point2 => [c[0] + u[0] * a + v[0] * b, c[1] + u[1] * a + v[1] * b];
  if (handle.kind === 'rotate') {
    const a0 = Math.atan2(start[1] - c[1], start[0] - c[0]);
    const a1 = Math.atan2(current[1] - c[1], current[0] - c[0]);
    const rotationDeg = roundAngle(shape.rotationDeg + ((a1 - a0) * 180) / Math.PI, input.shift === true);
    return finalizeVolume({ ...volume, shape: { ...shape, rotationDeg } }, { shift: input.shift === true });
  }
  if (handle.kind === 'corner') {
    const [su, sv] = signs[handle.index] as Point2;
    const fixed = toSite(-su * hw, -sv * hd);
    const d: Point2 = [current[0] - fixed[0], current[1] - fixed[1]];
    const width = Math.max(MIN_RECT_SIDE, dot(d, u) * su);
    const depth = Math.max(MIN_RECT_SIDE, dot(d, v) * sv);
    const center: Point2 = [fixed[0] + u[0] * su * (width / 2) + v[0] * sv * (depth / 2), fixed[1] + u[1] * su * (width / 2) + v[1] * sv * (depth / 2)];
    return finalizeVolume({ ...volume, shape: { ...shape, center, width, depth } });
  }
  if (handle.kind === 'edge') {
    // 辺 i は角 i と角 i + 1 の間。0: −v 側、1: +u 側、2: +v 側、3: −u 側。
    const alongU = handle.index === 1 || handle.index === 3;
    const sign = handle.index === 1 || handle.index === 2 ? 1 : -1;
    const axis = alongU ? u : v;
    const half = alongU ? hw : hd;
    const fixed: Point2 = [c[0] - axis[0] * sign * half, c[1] - axis[1] * sign * half];
    const size = Math.max(MIN_RECT_SIDE, dot([current[0] - fixed[0], current[1] - fixed[1]], axis) * sign);
    const center: Point2 = [fixed[0] + axis[0] * sign * (size / 2), fixed[1] + axis[1] * sign * (size / 2)];
    return finalizeVolume({ ...volume, shape: alongU ? { ...shape, center, width: size } : { ...shape, center, depth: size } });
  }
  return volume;
}

/**
 * 高さのハンドル: ハンドルを通る鉛直線(局所座標の w の直線)の上で、カメラからの視線に最も近い点の高さにする(下限で止める)。
 * 視線と鉛直(垂直のボリュームは面の法線)の成す角が 15° 未満なら null(呼ぶ側が画面の上下の移動量で heightFromScreen を使う)。
 * axisXY・rayOrigin・rayDir は局所座標の値(水平はサイト座標のまま)。
 */
export function dragHeight(volume: Volume, which: 'top' | 'bottom', axisXY: Point2, rayOrigin: Vec3, rayDir: Vec3): Volume | null {
  const n = Math.hypot(rayDir[0], rayDir[1], rayDir[2]);
  const d: Vec3 = [rayDir[0] / n, rayDir[1] / n, rayDir[2] / n];
  if (Math.abs(d[2]) >= Math.cos((NEAR_VERTICAL_DEG * Math.PI) / 180)) return null;
  // 鉛直線 L(z) = (ax, ay, z) と視線 R(t) = o + t d の最近点。
  const w: Vec3 = [rayOrigin[0] - axisXY[0], rayOrigin[1] - axisXY[1], rayOrigin[2]];
  const b = d[2];
  const dd = w[0] * d[0] + w[1] * d[1] + w[2] * d[2];
  const e = w[2];
  const denom = 1 - b * b;
  const z = (e - b * dd) / denom;
  return withHeight(volume, which, z);
}

/** 画面の上下の移動量 dyPx(下が正)を高さの変化に換算する(視線が鉛直に近いとき)。 */
export function heightFromScreen(volume: Volume, which: 'top' | 'bottom', startZ: number, dyPx: number, metersPerPx: number): Volume {
  return withHeight(volume, which, startZ - dyPx * metersPerPx);
}

function withHeight(volume: Volume, which: 'top' | 'bottom', z: number): Volume {
  if (which === 'top') return finalizeVolume({ ...volume, zTop: Math.max(volume.zBottom + MIN_HEIGHT, z) });
  return finalizeVolume({ ...volume, zBottom: Math.min(volume.zTop - MIN_HEIGHT, round3(z)) });
}

// ---- 2D マスクのドラッグ([緯度, 経度]) ----

/**
 * 続けて読む経度(正距円筒の表示)で多角形の頂点・中点のハンドルを動かすとき、隣の頂点との経度の差の絶対値が 180° 以上になるか(拒む。詳細設計 §4.40)。
 * 隣の頂点は、押した位置の写し(押した点に最も近い 360° の倍数の写し)の上で見る。短い方の弧で読むとき・ほかのハンドル・矩形はいつも偽。
 */
export function dragLonSpanTooWide(mask: Mask2d, handle: Handle, start: Point2, current: Point2, lonMode: LonMode = 'short'): boolean {
  const s = mask.shape;
  if (lonMode !== 'continuous' || s.type !== 'polygon' || (handle.kind !== 'vertex' && handle.kind !== 'midpoint')) return false;
  const n = s.points.length;
  const near = (lon: number): number => lon + 360 * Math.round((start[1] - lon) / 360);
  const neighbours = handle.kind === 'vertex' ? [s.points[(handle.index - 1 + n) % n], s.points[(handle.index + 1) % n]] : [s.points[handle.index], s.points[(handle.index + 1) % n]];
  return neighbours.some((p) => p !== undefined && Math.abs(current[1] - near(p[1])) >= 180 - 1e-9);
}

const clampLat = (lat: number): number => Math.max(-90, Math.min(90, lat));

/**
 * 2D マスクのドラッグ。本体は緯度が ±90° を超えない位置で止める。lonMode 'continuous'(正距円筒の表示)は経度の差を続けた値の差で読む
 * (継ぎ目を越えて何周でも動かせる。畳むのは値へ書くとき。詳細設計 §4.40)。
 */
export function dragMask2d(mask: Mask2d, handle: Handle, start: Point2, current: Point2, lonMode: LonMode = 'short'): Mask2d {
  const s = mask.shape;
  const dLat = current[0] - start[0];
  const dLon = lonMode === 'continuous' ? current[1] - start[1] : lonDelta(start[1], current[1]);
  if (s.type === 'rect') {
    if (handle.kind === 'body') {
      const shift = Math.max(-90 - s.latMin, Math.min(90 - s.latMax, dLat));
      return { ...mask, shape: { ...s, latMin: s.latMin + shift, latMax: s.latMax + shift, lonMin: wrapLon(s.lonMin + dLon), lonMax: wrapLon(s.lonMax + dLon) } };
    }
    if (handle.kind === 'corner' || handle.kind === 'edge') {
      // 角 0: (latMin, lonMin)・1: (latMin, lonMax)・2: (latMax, lonMax)・3: (latMax, lonMin)。辺 i は角 i と i + 1 の間。
      const i = handle.index;
      const movesLatMin = handle.kind === 'corner' ? i === 0 || i === 1 : i === 0;
      const movesLatMax = handle.kind === 'corner' ? i === 2 || i === 3 : i === 2;
      const movesLonMin = handle.kind === 'corner' ? i === 0 || i === 3 : i === 3;
      const movesLonMax = handle.kind === 'corner' ? i === 1 || i === 2 : i === 1;
      let { latMin, latMax, lonMin, lonMax } = s;
      if (movesLatMin) latMin = clampLat(latMin + dLat);
      if (movesLatMax) latMax = clampLat(latMax + dLat);
      if (movesLonMin) lonMin = wrapLon(lonMin + dLon);
      if (movesLonMax) lonMax = wrapLon(lonMax + dLon);
      return { ...mask, shape: { ...s, latMin: Math.min(latMin, latMax), latMax: Math.max(latMin, latMax), lonMin, lonMax } };
    }
    return mask;
  }
  if (handle.kind === 'body') {
    const lats = s.points.map((p) => p[0]);
    const shift = Math.max(-90 - Math.min(...lats), Math.min(90 - Math.max(...lats), dLat));
    return { ...mask, shape: { ...s, points: s.points.map((p): Point2 => [p[0] + shift, wrapLon(p[1] + dLon)]) } };
  }
  if (handle.kind === 'vertex') {
    return { ...mask, shape: { ...s, points: s.points.map((p, i): Point2 => (i === handle.index ? [clampLat(current[0]), wrapLon(current[1])] : p)) } };
  }
  if (handle.kind === 'midpoint') {
    const points: Point2[] = [...s.points];
    points.splice(handle.index + 1, 0, [clampLat(current[0]), wrapLon(current[1])]);
    return { ...mask, shape: { ...s, points } };
  }
  return mask;
}

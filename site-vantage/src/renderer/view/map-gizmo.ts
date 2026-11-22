// 2D フロアマップのギズモ(詳細設計 §71.2、機能設計 §71.2)。mmview2 の 2D マップのギズモ(model3d-cad 機能設計 §2.26.3)を、地図の canvas に上から見た形で描く。
// 部品は XY の移動の矢印 2 本(X 赤・Y 緑)と水平の回転の 1/4 の円弧(青。真ん中に回転のプラスの向きの矢印)で、円弧は第一象限(+X から +Y)に固定する。
// 対象(3D モデル・スペースクリア・計測)を知らない口: 呼び手が原点と水平の軸の向き(サイト座標)と出す部品を渡し、ドラッグの量(サイト座標の差・角)を受け取って対象へ写す。
// 画面への写し(サイト座標の x・y → canvas の px)は呼び手が渡す。DOM・signal・three を知らない(描くのは渡された canvas の 2D の文脈だけ)。
import { MOVE_ROTATE_ARC_RADIUS } from './model3d/gizmo.ts';

/** ギズモの部品: X・Y の移動の矢印と水平の回転の円弧。 */
export type MapGizmoPart = 'x' | 'y' | 'rz';
/** サイト座標の x・y、または canvas の px。 */
export type MapGizmoVec = readonly [number, number];

/** 見た目と当たり(詳細設計 §71.2.1)。 */
export const MAP_GIZMO_STYLE = {
  /** 原点から矢印の先までの長さ(px)。 */
  arrowPx: 72,
  /** 矢じりの長さと幅(px)。 */
  headLengthPx: 14,
  headWidthPx: 12,
  /** 矢印の軸と円弧の線の太さ(px)。 */
  linePx: 3,
  /** 円弧の半径(px。3D の移動のギズモの円弧と同じ割合 0.68 を矢印の長さに掛ける)。 */
  arcRadiusPx: Math.round(72 * MOVE_ROTATE_ARC_RADIUS),
  /** 円弧の真ん中の矢じりの長さと幅(px)。 */
  arcHeadLengthPx: 12,
  arcHeadWidthPx: 12,
  /** 当たりの距離(px。部品の線からこの距離まで)。 */
  hitPx: 8,
  /** 部品の色(3D のギズモと同じ X 赤・Y 緑・Z 青)。 */
  colors: { x: '#ff0000', y: '#00ff00', rz: '#0000ff' } as const,
  /** 載せている部品・ドラッグ中の部品を白へ寄せる割合(3D のギズモの強調と同じ 0.45)。 */
  highlight: 0.45,
  /** 縁取りの色と太さ(地図の明るい地でも暗い地でも見えるように)。 */
  outline: '#333333',
  outlinePx: 1,
} as const;

/** 円弧を折れ線で描くときの分け数。 */
export const MAP_GIZMO_ARC_SEGMENTS = 24;
/** 上から見た軸の長さの下限(これ未満の軸の矢印は出さない。立てた・傾けた対象の局所の軸)。 */
export const MAP_GIZMO_AXIS_MIN = 0.1;

const EPS = 1e-9;

/** ギズモの置き方の入力(サイト座標)。 */
export interface MapGizmoSpec {
  /** 原点(サイト座標の x・y)。 */
  readonly origin: MapGizmoVec;
  /** 水平の軸の向き(サイト座標の単位ベクトル。null の軸は矢印を出さない)。 */
  readonly axes: { readonly x: MapGizmoVec | null; readonly y: MapGizmoVec | null };
  /** X・Y の移動の矢印を出すか。 */
  readonly translate: boolean;
  /** 水平の回転の円弧を出すか。 */
  readonly rotate: boolean;
}

/** 描く矢印(px)。 */
export interface MapGizmoArrow {
  readonly part: 'x' | 'y';
  readonly base: MapGizmoVec;
  readonly tip: MapGizmoVec;
}

/** 描く円弧(px)。points は折れ線、mid は真ん中の点、tangent はその点の回転のプラスの向き(画面の単位ベクトル)。 */
export interface MapGizmoArc {
  readonly points: readonly MapGizmoVec[];
  readonly mid: MapGizmoVec;
  readonly tangent: MapGizmoVec;
}

/** 地図に描くギズモ(px)。 */
export interface MapGizmoLayout {
  readonly origin: MapGizmoVec;
  readonly arrows: readonly MapGizmoArrow[];
  readonly arc: MapGizmoArc | null;
}

/** 局所の X・Y の列(サイト座標の 3 成分)を上から見た水平の単位ベクトルにする。上から見た長さが MAP_GIZMO_AXIS_MIN 未満の軸は null。 */
export function mapGizmoAxes(xColumn: readonly [number, number, number], yColumn: readonly [number, number, number]): MapGizmoSpec['axes'] {
  const flat = (c: readonly [number, number, number]): MapGizmoVec | null => {
    const len = Math.hypot(c[0], c[1]);
    return len < MAP_GIZMO_AXIS_MIN ? null : [c[0] / len, c[1] / len];
  };
  return { x: flat(xColumn), y: flat(yColumn) };
}

/** サイト座標の軸(+X・+Y)。 */
export const MAP_GIZMO_SITE_AXES: MapGizmoSpec['axes'] = { x: [1, 0], y: [0, 1] };

/** 円弧の始まりの角(サイト座標で +X から反時計回り。X の軸が無ければ Y の軸の −90°、どちらも無ければ 0)。 */
function arcStart(axes: MapGizmoSpec['axes']): number {
  if (axes.x !== null) return Math.atan2(axes.x[1], axes.x[0]);
  if (axes.y !== null) return Math.atan2(axes.y[1], axes.y[0]) - Math.PI / 2;
  return 0;
}

/**
 * ギズモの置き方(px)。原点と、原点からサイト座標の向き d へ 1 m 進んだ点を写して画面の向きを求め、矢印と円弧を画面の長さで置く(地図の拡大によらず同じ大きさ)。
 * 円弧は X の軸の向きから反時計回りに 90°(第一象限)。見え方が潰れている(1 m が 1e-9 px 未満)なら null。
 */
export function layoutMapGizmo(spec: MapGizmoSpec, toScreen: (x: number, y: number) => MapGizmoVec): MapGizmoLayout | null {
  const [ox, oy] = spec.origin;
  const o = toScreen(ox, oy);
  const screenDir = (d: MapGizmoVec): MapGizmoVec | null => {
    const p = toScreen(ox + d[0], oy + d[1]);
    const vx = p[0] - o[0];
    const vy = p[1] - o[1];
    const len = Math.hypot(vx, vy);
    return len < EPS ? null : [vx / len, vy / len];
  };
  const st = MAP_GIZMO_STYLE;
  const arrows: MapGizmoArrow[] = [];
  if (spec.translate) {
    for (const part of ['x', 'y'] as const) {
      const d = spec.axes[part];
      if (d === null) continue;
      const u = screenDir(d);
      if (u === null) return null;
      arrows.push({ part, base: o, tip: [o[0] + u[0] * st.arrowPx, o[1] + u[1] * st.arrowPx] });
    }
  }
  let arc: MapGizmoArc | null = null;
  if (spec.rotate) {
    const a0 = arcStart(spec.axes);
    const at = (t: number): MapGizmoVec | null => {
      const u = screenDir([Math.cos(t), Math.sin(t)]);
      return u === null ? null : [o[0] + u[0] * st.arcRadiusPx, o[1] + u[1] * st.arcRadiusPx];
    };
    const points: MapGizmoVec[] = [];
    for (let i = 0; i <= MAP_GIZMO_ARC_SEGMENTS; i++) {
      const p = at(a0 + (Math.PI / 2) * (i / MAP_GIZMO_ARC_SEGMENTS));
      if (p === null) return null;
      points.push(p);
    }
    const tm = a0 + Math.PI / 4;
    const mid = at(tm)!;
    const tangent = screenDir([-Math.sin(tm), Math.cos(tm)])!;
    arc = { points, mid, tangent };
  }
  return { origin: o, arrows, arc };
}

/** 点 (x, y) から線分 a–b までの距離(px)。 */
function segmentDistance(x: number, y: number, a: MapGizmoVec, b: MapGizmoVec): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const len2 = vx * vx + vy * vy;
  const t = len2 < EPS ? 0 : Math.max(0, Math.min(1, ((x - a[0]) * vx + (y - a[1]) * vy) / len2));
  return Math.hypot(x - (a[0] + vx * t), y - (a[1] + vy * t));
}

/**
 * ギズモの当たり: 部品の線(矢印は原点から先まで、円弧は折れ線)から MAP_GIZMO_STYLE.hitPx 以内の最も近い部品。同じ距離なら円弧・X・Y の順。当たらなければ null。
 */
export function pickMapGizmo(layout: MapGizmoLayout | null, x: number, y: number): MapGizmoPart | null {
  if (layout === null) return null;
  let best: MapGizmoPart | null = null;
  let bestD: number = MAP_GIZMO_STYLE.hitPx;
  const consider = (part: MapGizmoPart, d: number): void => {
    if (d < bestD || (d === bestD && best === null)) {
      best = part;
      bestD = d;
    }
  };
  if (layout.arc !== null) {
    const pts = layout.arc.points;
    let d = Infinity;
    for (let i = 1; i < pts.length; i++) d = Math.min(d, segmentDistance(x, y, pts[i - 1]!, pts[i]!));
    consider('rz', d);
  }
  for (const a of layout.arrows) consider(a.part, segmentDistance(x, y, a.base, a.tip));
  return best;
}

/** 矢印のドラッグの移動量(サイト座標の差): 押した点 from から今の点 to への差を軸の向き dir(単位ベクトル)へ射影したもの。 */
export function mapGizmoMove(dir: MapGizmoVec, from: MapGizmoVec, to: MapGizmoVec): MapGizmoVec {
  const s = (to[0] - from[0]) * dir[0] + (to[1] - from[1]) * dir[1];
  return [s * dir[0], s * dir[1]];
}

/**
 * 円弧のドラッグの回転角(度): 中心 center から見た押した点 from と今の点 to の方位の差(サイト座標で上から見て反時計回りが正。(−180, 180])。
 * どちらかが中心に重なる(1e-6 m 未満)なら null。
 */
export function mapGizmoTurnDeg(center: MapGizmoVec, from: MapGizmoVec, to: MapGizmoVec): number | null {
  const ax = from[0] - center[0];
  const ay = from[1] - center[1];
  const bx = to[0] - center[0];
  const by = to[1] - center[1];
  if (Math.hypot(ax, ay) < 1e-6 || Math.hypot(bx, by) < 1e-6) return null;
  const deg = (Math.atan2(ax * by - ay * bx, ax * bx + ay * by) * 180) / Math.PI;
  return deg <= -180 ? 180 : deg;
}

/** 色 hex(#rrggbb)を白へ t だけ寄せた色。 */
export function mapGizmoHighlight(hex: string, t: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const mix = (c: number): number => Math.round(c + (255 - c) * t);
  const r = mix((n >> 16) & 255);
  const g = mix((n >> 8) & 255);
  const b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** 部品の色(載せている・ドラッグ中なら白へ寄せる)。 */
export function mapGizmoColor(part: MapGizmoPart, strong: boolean): string {
  const c = MAP_GIZMO_STYLE.colors[part];
  return strong ? mapGizmoHighlight(c, MAP_GIZMO_STYLE.highlight) : c;
}

/** 先 tip で向き (ux, uy) の矢じり(三角形)の 3 点。 */
function headOf(tip: MapGizmoVec, ux: number, uy: number, length: number, width: number): readonly MapGizmoVec[] {
  const bx = tip[0] - ux * length;
  const by = tip[1] - uy * length;
  const nx = -uy * (width / 2);
  const ny = ux * (width / 2);
  return [tip, [bx + nx, by + ny], [bx - nx, by - ny]];
}

/** ギズモを描く(円弧 → 矢印の順)。strong は強調する部品(載せている・ドラッグ中。null なら無し)。 */
export function drawMapGizmo(ctx: CanvasRenderingContext2D, layout: MapGizmoLayout, strong: MapGizmoPart | null): void {
  const st = MAP_GIZMO_STYLE;
  const stroke = (pts: readonly MapGizmoVec[], color: string): void => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = st.linePx + st.outlinePx * 2;
    ctx.strokeStyle = st.outline;
    ctx.stroke();
    ctx.lineWidth = st.linePx;
    ctx.strokeStyle = color;
    ctx.stroke();
  };
  const fill = (pts: readonly MapGizmoVec[], color: string): void => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = st.outlinePx;
    ctx.strokeStyle = st.outline;
    ctx.stroke();
  };
  if (layout.arc !== null) {
    const color = mapGizmoColor('rz', strong === 'rz');
    stroke(layout.arc.points, color);
    const [tx, ty] = layout.arc.tangent;
    const tip: MapGizmoVec = [layout.arc.mid[0] + (tx * st.arcHeadLengthPx) / 2, layout.arc.mid[1] + (ty * st.arcHeadLengthPx) / 2];
    fill(headOf(tip, tx, ty, st.arcHeadLengthPx, st.arcHeadWidthPx), color);
  }
  for (const a of layout.arrows) {
    const color = mapGizmoColor(a.part, strong === a.part);
    const len = Math.hypot(a.tip[0] - a.base[0], a.tip[1] - a.base[1]);
    const ux = (a.tip[0] - a.base[0]) / len;
    const uy = (a.tip[1] - a.base[1]) / len;
    stroke([a.base, [a.tip[0] - ux * st.headLengthPx, a.tip[1] - uy * st.headLengthPx]], color);
    fill(headOf(a.tip, ux, uy, st.headLengthPx, st.headWidthPx), color);
  }
}

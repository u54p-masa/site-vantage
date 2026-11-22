// 2D フロアマップのギズモ(詳細設計 §13.21.1、見え方の正は機能設計 §12.21.3)。サイトの X・Y の移動の矢印 2 本と、水平の回転の円弧を第一象限(+X・+Y)に固定して描く。
// 対象(計測・3D モデル・スペースクリア)を知らない: 原点のサイト座標と地図の換算を受けて置き方を決め、canvas へ描き、当たりと、ドラッグの移動量・回転角を返す純関数だけを置く。
// 大きさは画面の px で一定(地図の拡大によらない)。色は 3D 表示のギズモ(model3d/gizmo.ts)と同じ赤・緑・青で、載せているハンドルは白へ寄せる。
import type { Affine2 } from './floor-map-geom.ts';
import { applyAffine } from './floor-map-geom.ts';

type Px = readonly [number, number];

/** ギズモのハンドル: X・Y の移動の矢印と、水平の回転の円弧。 */
export type MapGizmoHandle = 'x' | 'y' | 'rz';

/** 見た目と当たりの寸法(画面の CSS px)。 */
export const MAP_GIZMO_STYLE = {
  /** 原点から矢印の先までの長さ(両向きの矢印の片側)。 */
  armPx: 56,
  /** 水平の回転の円弧の半径(3D 表示の MOVE_ROTATE_ARC_RADIUS 0.68 を片側の長さに掛けた値に近い)。 */
  arcPx: 38,
  linePx: 3,
  /** 矢じりの長さと幅の半分。 */
  headPx: 11,
  headHalfPx: 5,
  /** ハンドルの当たりの幅(線からの距離)。 */
  hitPx: 6,
  /** 原点のまわりの当たりにしない半径(原点の点の印のドラッグを残す)。 */
  deadPx: 9,
  x: '#ff0000',
  y: '#00ff00',
  rz: '#0000ff',
  /** 載せている・動かしているハンドルを白へ寄せる比(3D 表示の HIGHLIGHT_LERP と同じ)。 */
  highlight: 0.45,
  outline: 'rgba(0, 0, 0, 0.55)',
} as const;

/** 置き方: 原点の px と、サイトの +X・+Y の画面での単位の向き(地図の回転・裏返しを含む)。 */
export interface MapGizmoLayout {
  readonly center: Px;
  readonly ax: Px;
  readonly ay: Px;
}

const unit = (v: Px): Px => {
  const l = Math.hypot(v[0], v[1]);
  return l === 0 ? [0, 0] : [v[0] / l, v[1] / l];
};

/** 原点(サイト座標の x・y)と地図の換算(サイト → canvas の px の affine)から置き方を決める。向きが決まらない換算なら null。 */
export function layoutMapGizmo(origin: readonly [number, number], t: Affine2): MapGizmoLayout | null {
  const c = applyAffine(t, origin[0], origin[1]);
  const ax = unit([t[0], t[1]]);
  const ay = unit([t[2], t[3]]);
  if ((ax[0] === 0 && ax[1] === 0) || (ay[0] === 0 && ay[1] === 0) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  return { center: c, ax, ay };
}

/** 円弧の両端の canvas の角度と向き(+X から +Y へ。canvas の arc の anticlockwise)。 */
function arcAngles(l: MapGizmoLayout): { readonly a0: number; readonly a1: number; readonly anticlockwise: boolean } {
  const a0 = Math.atan2(l.ax[1], l.ax[0]);
  const a1 = Math.atan2(l.ay[1], l.ay[0]);
  // 画面で +X から +Y への回りが時計回り(外積が正)なら clockwise。地図は y が下向きなので普段は anticlockwise。
  const cross = l.ax[0] * l.ay[1] - l.ax[1] * l.ay[0];
  return { a0, a1, anticlockwise: cross < 0 };
}

const segDist = (p: Px, a: Px, b: Px): number => {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ll = dx * dx + dy * dy;
  const t = ll === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / ll));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
};

/** px のハンドル(線から hitPx の中で最も近いもの。原点の deadPx の中は当たりにしない)。無ければ null。 */
export function pickMapGizmo(l: MapGizmoLayout, x: number, y: number): MapGizmoHandle | null {
  const st = MAP_GIZMO_STYLE;
  const p: Px = [x, y];
  const rx = x - l.center[0];
  const ry = y - l.center[1];
  const r = Math.hypot(rx, ry);
  if (r <= st.deadPx) return null;
  const reach = st.armPx + st.hitPx;
  if (r > reach) return null;
  const cand: { readonly h: MapGizmoHandle; readonly d: number }[] = [];
  for (const [h, v] of [['x', l.ax], ['y', l.ay]] as const) {
    const a: Px = [l.center[0] - v[0] * st.armPx, l.center[1] - v[1] * st.armPx];
    const b: Px = [l.center[0] + v[0] * st.armPx, l.center[1] + v[1] * st.armPx];
    cand.push({ h, d: segDist(p, a, b) });
  }
  // 円弧は第一象限の中(サイトの +X・+Y の成分がどちらも負でない)だけ。
  const u = rx * l.ax[0] + ry * l.ax[1];
  const v = rx * l.ay[0] + ry * l.ay[1];
  if (u >= -st.hitPx && v >= -st.hitPx) cand.push({ h: 'rz', d: Math.abs(r - st.arcPx) });
  let best: { h: MapGizmoHandle; d: number } | null = null;
  for (const c of cand) if (c.d <= st.hitPx && (best === null || c.d < best.d)) best = c;
  return best?.h ?? null;
}

/** 色を白へ k だけ寄せる(#rrggbb)。 */
export function lighten(hex: string, k: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = (s: number): string => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * k).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** 描く先(CanvasRenderingContext2D のうち使うもの)。 */
export type MapGizmoContext = Pick<CanvasRenderingContext2D, 'beginPath' | 'moveTo' | 'lineTo' | 'closePath' | 'fill' | 'stroke' | 'arc' | 'fillStyle' | 'strokeStyle' | 'lineWidth' | 'lineCap' | 'setLineDash'>;

function head(ctx: MapGizmoContext, tip: Px, dir: Px, color: string): void {
  const st = MAP_GIZMO_STYLE;
  const bx = tip[0] - dir[0] * st.headPx;
  const by = tip[1] - dir[1] * st.headPx;
  ctx.beginPath();
  ctx.moveTo(tip[0], tip[1]);
  ctx.lineTo(bx - dir[1] * st.headHalfPx, by + dir[0] * st.headHalfPx);
  ctx.lineTo(bx + dir[1] * st.headHalfPx, by - dir[0] * st.headHalfPx);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = st.outline;
  ctx.stroke();
}

/** ギズモを描く: 円弧 → Y → X の順(X を最も上)。active は載せている・動かしているハンドル(白へ寄せる)。 */
export function drawMapGizmo(ctx: MapGizmoContext, l: MapGizmoLayout, active: MapGizmoHandle | null): void {
  const st = MAP_GIZMO_STYLE;
  const color = (h: MapGizmoHandle): string => (h === active ? lighten(st[h], st.highlight) : st[h]);
  const [cx, cy] = l.center;
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  // 円弧と、その真ん中の + の回りの向きの矢じり。
  const { a0, a1, anticlockwise } = arcAngles(l);
  for (const [w, c] of [[st.linePx + 2, st.outline], [st.linePx, color('rz')]] as const) {
    ctx.beginPath();
    ctx.arc(cx, cy, st.arcPx, a0, a1, anticlockwise);
    ctx.lineWidth = w;
    ctx.strokeStyle = c;
    ctx.stroke();
  }
  const mid: Px = unit([l.ax[0] + l.ay[0], l.ax[1] + l.ay[1]]);
  const tangent: Px = unit([l.ay[0] - l.ax[0], l.ay[1] - l.ax[1]]);
  head(ctx, [cx + mid[0] * st.arcPx + tangent[0] * st.headPx * 0.5, cy + mid[1] * st.arcPx + tangent[1] * st.headPx * 0.5], tangent, color('rz'));
  for (const [h, v] of [['y', l.ay], ['x', l.ax]] as const) {
    const c = color(h);
    const a: Px = [cx - v[0] * (st.armPx - st.headPx), cy - v[1] * (st.armPx - st.headPx)];
    const b: Px = [cx + v[0] * (st.armPx - st.headPx), cy + v[1] * (st.armPx - st.headPx)];
    for (const [w, sc] of [[st.linePx + 2, st.outline], [st.linePx, c]] as const) {
      ctx.beginPath();
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
      ctx.lineWidth = w;
      ctx.strokeStyle = sc;
      ctx.stroke();
    }
    head(ctx, [cx + v[0] * st.armPx, cy + v[1] * st.armPx], v, c);
    head(ctx, [cx - v[0] * st.armPx, cy - v[1] * st.armPx], [-v[0], -v[1]], c);
  }
}

/** ドラッグの結果: 移動はサイト座標の x・y の差、回転は原点のまわりの角(rad。上から見て反時計回りが正)。 */
export type MapGizmoDelta = { readonly kind: 'translate'; readonly dx: number; readonly dy: number } | { readonly kind: 'rotate'; readonly rad: number };

/**
 * ハンドルのドラッグ(押した位置 from から今の位置 to。どちらもサイト座標の x・y)の移動量と回転角。
 * X・Y はその軸の成分だけ動かし、円弧は origin から見た from と to の角の差((−π, π] に収める)。origin に重なる位置では回さない(角 0)。
 */
export function mapGizmoDelta(handle: MapGizmoHandle, origin: readonly [number, number], from: readonly [number, number], to: readonly [number, number]): MapGizmoDelta {
  if (handle === 'x') return { kind: 'translate', dx: to[0] - from[0], dy: 0 };
  if (handle === 'y') return { kind: 'translate', dx: 0, dy: to[1] - from[1] };
  const f = [from[0] - origin[0], from[1] - origin[1]] as const;
  const t = [to[0] - origin[0], to[1] - origin[1]] as const;
  if (Math.hypot(f[0], f[1]) === 0 || Math.hypot(t[0], t[1]) === 0) return { kind: 'rotate', rad: 0 };
  let rad = Math.atan2(t[1], t[0]) - Math.atan2(f[1], f[0]);
  while (rad > Math.PI) rad -= 2 * Math.PI;
  while (rad <= -Math.PI) rad += 2 * Math.PI;
  return { kind: 'rotate', rad };
}

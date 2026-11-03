// ポリゴンの判定と幾何(詳細設計 §11.3.1)。座標は呼び手が決めた原点からの相対(倍精度)で受ける。
import { MAX_VERTICES, MIN_AREA_M2, MIN_VERTEX_GAP_M, MIN_VERTICES } from './volume-constants.ts';

export type Vec2 = readonly [number, number];

/** 受け付けない理由(機能設計 §10.4.4)。 */
export type PolygonIssue = 'intersect' | 'tooClose' | 'tooMany' | 'tooSmall';

/** 外積 (b − a) × (c − a) の符号を決める値。 */
function orient(a: Vec2, b: Vec2, c: Vec2): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

const sign = (v: number): number => (v > 0 ? 1 : v < 0 ? -1 : 0);

function onSegment(a: Vec2, b: Vec2, p: Vec2): boolean {
  return Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) && Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);
}

/** 線分 ab と cd が交わる(端の接触を含む)。 */
export function segmentsIntersect(a: Vec2, b: Vec2, c: Vec2, d: Vec2): boolean {
  const o1 = sign(orient(a, b, c));
  const o2 = sign(orient(a, b, d));
  const o3 = sign(orient(c, d, a));
  const o4 = sign(orient(c, d, b));
  if (o1 !== o2 && o3 !== o4) return true;
  return (o1 === 0 && onSegment(a, b, c)) || (o2 === 0 && onSegment(a, b, d)) || (o3 === 0 && onSegment(c, d, a)) || (o4 === 0 && onSegment(c, d, b));
}

/** 点 p と線分 ab の距離。 */
export function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** 靴紐の公式の符号付きの面積(反時計回りが正)。 */
export function signedArea(poly: readonly Vec2[]): number {
  let s = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

export function polygonArea(poly: readonly Vec2[]): number {
  return Math.abs(signedArea(poly));
}

/**
 * 頂点の並びの判定。closed が偽なら閉じる前の折れ線(最後の頂点から始点への辺を含めない)として見る。
 * 頂点の数の上限、頂点どうしの距離、頂点と隣でない辺の距離、辺どうしの交わり、閉じた形の面積と頂点の下限を確かめる。
 */
export function validatePolygon(poly: readonly Vec2[], closed: boolean): PolygonIssue | null {
  const n = poly.length;
  if (n > MAX_VERTICES) return 'tooMany';
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (Math.hypot(poly[i]![0] - poly[j]![0], poly[i]![1] - poly[j]![1]) < MIN_VERTEX_GAP_M) return 'tooClose';
  const edges = closed ? n : n - 1;
  // 頂点と隣でない辺の距離。
  for (let e = 0; e < edges; e++) {
    const a = poly[e]!;
    const b = poly[(e + 1) % n]!;
    for (let v = 0; v < n; v++) {
      if (v === e || v === (e + 1) % n) continue;
      if (pointSegmentDistance(poly[v]!, a, b) < MIN_VERTEX_GAP_M) return 'tooClose';
    }
  }
  // 隣でない辺どうしの交わり。
  for (let e = 0; e < edges; e++) {
    for (let f = e + 1; f < edges; f++) {
      if (f === e + 1 || (closed && e === 0 && f === n - 1)) continue;
      if (segmentsIntersect(poly[e]!, poly[(e + 1) % n]!, poly[f]!, poly[(f + 1) % n]!)) return 'intersect';
    }
  }
  if (closed) {
    if (n < MIN_VERTICES) return 'tooSmall';
    if (polygonArea(poly) < MIN_AREA_M2) return 'tooSmall';
  }
  return null;
}

/** 偶奇の判定。辺の上の点は内とする。 */
export function pointInPolygon(x: number, y: number, poly: readonly Vec2[]): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    // 辺の上(外積が 0 で外接矩形の中)。
    if ((xj - xi) * (y - yi) - (yj - yi) * (x - xi) === 0 && Math.min(xi, xj) <= x && x <= Math.max(xi, xj) && Math.min(yi, yj) <= y && y <= Math.max(yi, yj)) return true;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export interface Clipped {
  readonly area: number;
  /** 重心(面積が 0 なら矩形の中心)。 */
  readonly cx: number;
  readonly cy: number;
}

/** ポリゴンと軸に沿った矩形の共通部分の面積と重心(Sutherland–Hodgman。切る側が凸なので凹のポリゴンでも面積と重心は正しい)。 */
export function clipRect(poly: readonly Vec2[], x0: number, y0: number, x1: number, y1: number): Clipped {
  let pts: Vec2[] = poly as Vec2[];
  const planes: [number, number, number][] = [
    [0, 1, x0],
    [0, -1, x1],
    [1, 1, y0],
    [1, -1, y1],
  ];
  for (const [axis, dir, value] of planes) {
    if (pts.length === 0) break;
    const out: Vec2[] = [];
    const inside = (p: Vec2): boolean => (p[axis]! - value) * dir >= 0;
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]!;
      const prev = pts[(i + pts.length - 1) % pts.length]!;
      const ci = inside(cur);
      const pi = inside(prev);
      if (ci !== pi) {
        const t = (value - prev[axis]!) / (cur[axis]! - prev[axis]!);
        out.push(axis === 0 ? [value, prev[1] + t * (cur[1] - prev[1])] : [prev[0] + t * (cur[0] - prev[0]), value]);
      }
      if (ci) out.push(cur);
    }
    pts = out;
  }
  let a = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    const c = p[0] * q[1] - q[0] * p[1];
    a += c;
    sx += (p[0] + q[0]) * c;
    sy += (p[1] + q[1]) * c;
  }
  const area = Math.abs(a / 2);
  if (area === 0) return { area: 0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  return { area, cx: sx / (3 * a), cy: sy / (3 * a) };
}

export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** 矩形とポリゴンが交わるか(矩形の角がポリゴンの内・頂点が矩形の内・辺が交わる)。 */
export function rectIntersectsPolygon(r: Rect, poly: readonly Vec2[]): boolean {
  const corners: Vec2[] = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x1, r.y1],
    [r.x0, r.y1],
  ];
  if (corners.some((c) => pointInPolygon(c[0], c[1], poly))) return true;
  if (poly.some((p) => p[0] >= r.x0 && p[0] <= r.x1 && p[1] >= r.y0 && p[1] <= r.y1)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    for (let k = 0; k < 4; k++) if (segmentsIntersect(a, b, corners[k]!, corners[(k + 1) % 4]!)) return true;
  }
  return false;
}

/** 柱の中の割合(見積もり用): 矩形とポリゴンの共通部分の面積 ÷ 矩形の面積。面積の無い矩形は交われば 1。 */
export function rectFractionInPolygon(r: Rect, poly: readonly Vec2[]): number {
  const area = (r.x1 - r.x0) * (r.y1 - r.y0);
  if (!(area > 0)) return rectIntersectsPolygon(r, poly) ? 1 : 0;
  return Math.min(1, clipRect(poly, r.x0, r.y0, r.x1, r.y1).area / area);
}

/** ポリゴンの外接矩形。 */
export function bounds(poly: readonly Vec2[]): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of poly) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  return { x0, y0, x1, y1 };
}

/** 点を引いた写し(判定を原点の近くで行うため)。 */
export function translate(poly: readonly Vec2[], dx: number, dy: number): Vec2[] {
  return poly.map(([x, y]) => [x - dx, y - dy]);
}

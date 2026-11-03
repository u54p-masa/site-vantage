// 断面の走査と図の割り付け(詳細設計 §13.7、帯の定義は機能設計 §12.9)。始めに取った drawnNodes の列から帯の中の点を少しずつ集める。
// 50 万点を超えたら種を固定した貯留抽出(Algorithm R)で一様に残し、終えたら t の昇順に並べる。DOM と three を持たない。
import type { Vec3 } from '../../shared/node-box.ts';
import { type DrawnNode, transformPoint } from './pick.ts';

/** 図に描く点の上限と、1 フレームに走査する点の数(詳細設計 §13.11)。 */
export const SECTION_MAX_POINTS = 500_000;
export const SECTION_STEP_POINTS = 2_000_000;
/** 貯留抽出の乱数の種(同じ表示から同じ図が出る)。 */
export const SECTION_SEED = 0x5eed;
/** 目盛りの間隔の目安(px)と、最寄りの点を探す横の幅(px)。 */
export const TICK_TARGET_PX = 80;
export const NEAREST_PX = 8;

export interface SectionResult {
  /** 線上の位置(m、A が 0)と高さ(サイト座標の Z)。t の昇順。 */
  readonly t: Float64Array;
  readonly z: Float64Array;
  /** 色(8 ビット、3 項目ずつ)。 */
  readonly colors: Uint8Array;
  /** 帯の中の点の全体の数(間引く前)。 */
  readonly total: number;
  /** 間引いた。 */
  readonly truncated: boolean;
  /** 線の水平の長さ(m)。 */
  readonly length: number;
  /** A と B の高さ。 */
  readonly zA: number;
  readonly zB: number;
}

/** 種を固定した 32 ビットの乱数(mulberry32)。[0, 1)。 */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 帯(A・B の水平の単位ベクトル û と垂直の n̂、長さ L、幅 w)。 */
export interface Band {
  readonly a: Vec3;
  readonly u: readonly [number, number];
  readonly n: readonly [number, number];
  readonly length: number;
  readonly width: number;
}

export function makeBand(a: Vec3, b: Vec3, width: number): Band {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  const u: [number, number] = length === 0 ? [1, 0] : [dx / length, dy / length];
  return { a, u, n: [-u[1], u[0]], length, width };
}

/** サイト座標の点の帯の中の位置 t(帯の外なら null)。 */
export function bandT(band: Band, q: Vec3): number | null {
  const rx = q[0] - band.a[0];
  const ry = q[1] - band.a[1];
  const t = rx * band.u[0] + ry * band.u[1];
  const s = rx * band.n[0] + ry * band.n[1];
  return t >= 0 && t <= band.length && Math.abs(s) <= band.width / 2 ? t : null;
}

/** サイト座標のノードの外接箱(S で 8 隅を移した x・y の範囲)。 */
function nodeSiteRect(node: DrawnNode): { readonly min: readonly [number, number]; readonly max: readonly [number, number] } {
  const min: [number, number] = [Infinity, Infinity];
  const max: [number, number] = [-Infinity, -Infinity];
  const { min: bmin, max: bmax } = node.box;
  for (let c = 0; c < 8; c++) {
    const p = transformPoint(node.transform, [c & 4 ? bmax[0] : bmin[0], c & 2 ? bmax[1] : bmin[1], c & 1 ? bmax[2] : bmin[2]]);
    for (let i = 0; i < 2; i++) {
      min[i] = Math.min(min[i]!, p[i]!);
      max[i] = Math.max(max[i]!, p[i]!);
    }
  }
  return { min, max };
}

/** ノードの外接箱と帯の長方形が x・y で交わるか(長方形の 2 軸と x・y の 4 軸の分離軸の判定)。 */
export function bandIntersectsNode(band: Band, node: DrawnNode): boolean {
  const r = nodeSiteRect(node);
  const half = band.width / 2;
  const a = band.a;
  const corners: [number, number][] = [
    [a[0] + band.n[0] * half, a[1] + band.n[1] * half],
    [a[0] - band.n[0] * half, a[1] - band.n[1] * half],
    [a[0] + band.u[0] * band.length + band.n[0] * half, a[1] + band.u[1] * band.length + band.n[1] * half],
    [a[0] + band.u[0] * band.length - band.n[0] * half, a[1] + band.u[1] * band.length - band.n[1] * half],
  ];
  const boxCorners: [number, number][] = [
    [r.min[0], r.min[1]],
    [r.max[0], r.min[1]],
    [r.min[0], r.max[1]],
    [r.max[0], r.max[1]],
  ];
  const axes: (readonly [number, number])[] = [[1, 0], [0, 1], band.u, band.n];
  for (const ax of axes) {
    const proj = (ps: [number, number][]): [number, number] => {
      let lo = Infinity;
      let hi = -Infinity;
      for (const p of ps) {
        const v = p[0] * ax[0] + p[1] * ax[1];
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      return [lo, hi];
    };
    const [l1, h1] = proj(corners);
    const [l2, h2] = proj(boxCorners);
    if (h1 < l2 || h2 < l1) return false;
  }
  return true;
}

/** 帯の中の点を少しずつ集める走査(詳細設計 §13.7.1)。 */
export class SectionScan {
  readonly #nodes: readonly DrawnNode[];
  readonly #band: Band;
  readonly #zA: number;
  readonly #zB: number;
  readonly #accept: ((p: Vec3) => boolean) | undefined;
  readonly #random: () => number;
  readonly #max: number;
  #node = 0;
  #point = 0;
  #total = 0;
  #kept = 0;
  readonly #t: Float64Array;
  readonly #z: Float64Array;
  readonly #c: Uint8Array;
  #result: SectionResult | null = null;
  /** 走査する点の全体と、走査した点の数(進み具合)。 */
  readonly totalPoints: number;
  #scanned = 0;

  constructor(nodes: readonly DrawnNode[], a: Vec3, b: Vec3, width: number, options: { readonly accept?: (p: Vec3) => boolean; readonly seed?: number; readonly maxPoints?: number } = {}) {
    this.#band = makeBand(a, b, width);
    this.#zA = a[2];
    this.#zB = b[2];
    this.#nodes = nodes.filter((n) => bandIntersectsNode(this.#band, n));
    this.#accept = options.accept;
    this.#random = seededRandom(options.seed ?? SECTION_SEED);
    this.#max = options.maxPoints ?? SECTION_MAX_POINTS;
    this.totalPoints = this.#nodes.reduce((s, n) => s + n.count, 0);
    const cap = Math.min(this.#max, this.totalPoints);
    this.#t = new Float64Array(cap);
    this.#z = new Float64Array(cap);
    this.#c = new Uint8Array(cap * 3);
  }

  get scanned(): number {
    return this.#scanned;
  }

  get done(): boolean {
    return this.#result !== null;
  }

  /** budget 点まで走査する。終わったら結果を返す(終わっていなければ null)。 */
  step(budget: number): SectionResult | null {
    if (this.#result !== null) return this.#result;
    let left = budget;
    while (left > 0 && this.#node < this.#nodes.length) {
      const node = this.#nodes[this.#node]!;
      const end = Math.min(node.count, this.#point + left);
      const pos = node.positions;
      for (let i = this.#point; i < end; i++) {
        const o = i * 3;
        const q = transformPoint(node.transform, [node.min[0] + pos[o]!, node.min[1] + pos[o + 1]!, node.min[2] + pos[o + 2]!]);
        const t = bandT(this.#band, q);
        if (t === null) continue;
        if (this.#accept !== undefined && !this.#accept(q)) continue;
        this.#add(t, q[2], node.colors, o);
      }
      left -= end - this.#point;
      this.#scanned += end - this.#point;
      this.#point = end;
      if (this.#point >= node.count) {
        this.#node++;
        this.#point = 0;
      }
    }
    if (this.#node < this.#nodes.length) return null;
    this.#result = this.#finish();
    return this.#result;
  }

  #add(t: number, z: number, colors: ArrayLike<number>, o: number): void {
    const n = this.#total++;
    let slot: number;
    if (this.#kept < this.#max) {
      slot = this.#kept++;
    } else {
      // Algorithm R: n 番目(0 起点)の点を確率 max / (n + 1) で残す。
      const j = Math.floor(this.#random() * (n + 1));
      if (j >= this.#max) return;
      slot = j;
    }
    this.#t[slot] = t;
    this.#z[slot] = z;
    this.#c[slot * 3] = colors[o]!;
    this.#c[slot * 3 + 1] = colors[o + 1]!;
    this.#c[slot * 3 + 2] = colors[o + 2]!;
  }

  #finish(): SectionResult {
    const n = this.#kept;
    // 添字の配列を並べる(同じ t は集めた順を保つ)。
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => this.#t[a]! - this.#t[b]! || a - b);
    const t = new Float64Array(n);
    const z = new Float64Array(n);
    const colors = new Uint8Array(n * 3);
    order.forEach((src, dst) => {
      t[dst] = this.#t[src]!;
      z[dst] = this.#z[src]!;
      colors[dst * 3] = this.#c[src * 3]!;
      colors[dst * 3 + 1] = this.#c[src * 3 + 1]!;
      colors[dst * 3 + 2] = this.#c[src * 3 + 2]!;
    });
    return { t, z, colors, total: this.#total, truncated: this.#total > this.#max, length: this.#band.length, zA: this.#zA, zB: this.#zB };
  }
}

/** 図の表示の変換: px = (t − t0) × sx + ox、py = oy − (z − z0) × sy。 */
export interface SectionView {
  readonly t0: number;
  readonly z0: number;
  readonly sx: number;
  readonly sy: number;
  readonly ox: number;
  readonly oy: number;
}

export const toPx = (v: SectionView, t: number, z: number): [number, number] => [(t - v.t0) * v.sx + v.ox, v.oy - (z - v.z0) * v.sy];
export const fromPx = (v: SectionView, x: number, y: number): [number, number] => [(x - v.ox) / v.sx + v.t0, v.z0 + (v.oy - y) / v.sy];

/** 全体を収める変換(詳細設計 §13.7.2)。点の範囲(点が無ければ 0〜L と 2 点の高さ)に 5% の余白を足す。keepAspect なら 1 m の px を縦横の小さい方に合わせる。 */
export function fitSectionView(r: Pick<SectionResult, 't' | 'z' | 'length' | 'zA' | 'zB'>, width: number, height: number, keepAspect: boolean): SectionView {
  let tMin: number;
  let tMax: number;
  let zMin: number;
  let zMax: number;
  if (r.t.length === 0) {
    tMin = 0;
    tMax = r.length;
    zMin = Math.min(r.zA, r.zB);
    zMax = Math.max(r.zA, r.zB);
  } else {
    tMin = r.t[0]!;
    tMax = r.t[r.t.length - 1]!;
    zMin = Infinity;
    zMax = -Infinity;
    for (const z of r.z) {
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }
  }
  const spanT = Math.max(tMax - tMin, 1e-3);
  const spanZ = Math.max(zMax - zMin, 1e-3);
  const tLo = tMin - spanT * 0.05;
  const zLo = zMin - spanZ * 0.05;
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  let sx = w / (spanT * 1.1);
  let sy = h / (spanZ * 1.1);
  if (keepAspect) sx = sy = Math.min(sx, sy);
  // 収めた範囲を中央に置く。
  const ox = (w - spanT * 1.1 * sx) / 2;
  const oy = h - (h - spanZ * 1.1 * sy) / 2;
  return { t0: tLo, z0: zLo, sx, sy, ox, oy };
}

/** 軸の長さを約 target px ごとに割る間隔(1・2・5 × 10ⁿ m)。 */
export function tickStep(pxPerMeter: number, target = TICK_TARGET_PX): number {
  const raw = target / Math.max(pxPerMeter, 1e-12);
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  for (const m of [1, 2, 5]) if (m * base >= raw) return m * base;
  return 10 * base;
}

/** lo〜hi の中の目盛りの値。 */
export function ticks(lo: number, hi: number, step: number): number[] {
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  return out;
}

/** t の昇順の列で、値以上(upper なら値より大きい)の最初の添字。 */
function bound(t: Float64Array, value: number, upper: boolean): number {
  let lo = 0;
  let hi = t.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t[mid]! < value || (upper && t[mid]! === value)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** カーソルに最も近い点の添字(横 ± 8 px の t の範囲を二分探索で切り出し、その中で画面の距離が最小)。無ければ null。 */
export function nearestSectionPoint(r: Pick<SectionResult, 't' | 'z'>, v: SectionView, x: number, y: number, rangePx = NEAREST_PX): number | null {
  const [t] = fromPx(v, x, y);
  const dt = rangePx / v.sx;
  const start = bound(r.t, t - dt, false);
  const end = bound(r.t, t + dt, true);
  let best: number | null = null;
  let bestD = Infinity;
  for (let i = start; i < end && i < r.t.length; i++) {
    const [px, py] = toPx(v, r.t[i]!, r.z[i]!);
    const d = Math.hypot(px - x, py - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// 格子・重み・補い・盛りと掘り(詳細設計 §11.3.4・§11.3.5)。座標は計算の原点 O からの相対。O は格子の大きさの倍数なので、相対でもサイト座標の格子の線と同じになる。
import { planeAt, type Plane } from './base-surface.ts';
import { bounds, clipRect, pointInPolygon, type Vec2 } from './polygon.ts';
import { ORIGIN_Z_STEP_M } from './volume-constants.ts';

/** 格子(列は x、行は y。格子 i は行 i ÷ 列の数、列 i mod 列の数)。 */
export interface GridSpec {
  /** 起点(O からの相対)。 */
  readonly x0: number;
  readonly y0: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
}

/**
 * 計算の原点 O(§11.2): x・y はポリゴン(サイト座標)の外接矩形の中心を格子の大きさの倍数へ切り下げた値、
 * z は仮の頂点の高さの中央値を 1 m に丸めた値(仮の高さが 1 つも無ければ siteMinZ をそのまま)。
 */
export function computeOrigin(poly: readonly Vec2[], cellSize: number, provisional: readonly (number | null)[], siteMinZ: number): [number, number, number] {
  const b = bounds(poly);
  const x = Math.floor((b.x0 + b.x1) / 2 / cellSize) * cellSize;
  const y = Math.floor((b.y0 + b.y1) / 2 / cellSize) * cellSize;
  const zs = provisional.filter((z): z is number => z !== null).sort((p, q) => p - q);
  if (zs.length === 0) return [x, y, siteMinZ];
  const m = zs.length >> 1;
  const z = zs.length % 2 === 1 ? zs[m]! : (zs[m - 1]! + zs[m]!) / 2;
  return [x, y, Math.round(z / ORIGIN_Z_STEP_M) * ORIGIN_Z_STEP_M];
}

/** 線へ切る値の丸めの余裕(格子の大きさの割合)。外接矩形がちょうど線に乗ると 1 列増えないように。 */
const LINE_EPS = 1e-9;

/** 外接矩形を格子の線へ広げた範囲。 */
export function gridSpec(poly: readonly Vec2[], cellSize: number): GridSpec {
  const b = bounds(poly);
  const c0 = Math.floor(b.x0 / cellSize + LINE_EPS);
  const r0 = Math.floor(b.y0 / cellSize + LINE_EPS);
  const c1 = Math.ceil(b.x1 / cellSize - LINE_EPS);
  const r1 = Math.ceil(b.y1 / cellSize - LINE_EPS);
  return { x0: c0 * cellSize, y0: r0 * cellSize, cellSize, cols: Math.max(1, c1 - c0), rows: Math.max(1, r1 - r0) };
}

export const cellCount = (g: GridSpec): number => g.cols * g.rows;

/** 格子の状態: 0 は使わない(重み 0)、1 は全部がポリゴンの内、2 は辺が通る(重みは切った面積)。 */
export const CELL_OUT = 0;
export const CELL_IN = 1;
export const CELL_EDGE = 2;

export interface CellWeights {
  readonly status: Uint8Array;
  /** 辺が通り重みが正の格子の番号(昇順)と、その面積・重心。 */
  readonly edgeCells: Int32Array;
  readonly edgeArea: Float64Array;
  readonly edgeCx: Float64Array;
  readonly edgeCy: Float64Array;
}

/** 格子の重み。辺が通る格子は切って面積と重心を求め、通らない格子は中心の内外で 0 か格子の面積にする。 */
export function cellWeights(g: GridSpec, poly: readonly Vec2[]): CellWeights {
  const { x0, y0, cellSize: cs, cols, rows } = g;
  const status = new Uint8Array(cols * rows);
  // 辺が通る格子(余裕を持って広めに印を付ける。広めでも切った面積は正しい)。
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    const ya = Math.min(a[1], b[1]);
    const yb = Math.max(a[1], b[1]);
    const rFrom = Math.max(0, Math.floor((ya - y0) / cs - LINE_EPS * 1e3));
    const rTo = Math.min(rows - 1, Math.floor((yb - y0) / cs + LINE_EPS * 1e3));
    for (let r = rFrom; r <= rTo; r++) {
      // 行の帯 [yr0, yr1] の中の辺の x の範囲。
      const yr0 = Math.max(ya, y0 + r * cs);
      const yr1 = Math.min(yb, y0 + (r + 1) * cs);
      let xa: number;
      let xb: number;
      if (b[1] === a[1]) {
        xa = Math.min(a[0], b[0]);
        xb = Math.max(a[0], b[0]);
      } else {
        const t0 = (yr0 - a[1]) / (b[1] - a[1]);
        const t1 = (yr1 - a[1]) / (b[1] - a[1]);
        const p = a[0] + Math.max(0, Math.min(1, t0)) * (b[0] - a[0]);
        const q = a[0] + Math.max(0, Math.min(1, t1)) * (b[0] - a[0]);
        xa = Math.min(p, q);
        xb = Math.max(p, q);
      }
      const cFrom = Math.max(0, Math.floor((xa - x0) / cs - LINE_EPS * 1e3));
      const cTo = Math.min(cols - 1, Math.floor((xb - x0) / cs + LINE_EPS * 1e3));
      for (let c = cFrom; c <= cTo; c++) status[r * cols + c] = CELL_EDGE;
    }
  }
  // 辺の通らない格子は行の中心の水平線とポリゴンの交わりで内外を決める。
  const xs: number[] = [];
  for (let r = 0; r < rows; r++) {
    const yc = y0 + (r + 0.5) * cs;
    xs.length = 0;
    for (let i = 0; i < n; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % n]!;
      if (a[1] > yc !== b[1] > yc) xs.push(a[0] + ((yc - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const cFrom = Math.max(0, Math.ceil((xs[k]! - x0) / cs - 0.5));
      const cTo = Math.min(cols - 1, Math.floor((xs[k + 1]! - x0) / cs - 0.5));
      for (let c = cFrom; c <= cTo; c++) if (status[r * cols + c] !== CELL_EDGE) status[r * cols + c] = CELL_IN;
    }
  }
  const cells: number[] = [];
  const area: number[] = [];
  const cx: number[] = [];
  const cy: number[] = [];
  for (let i = 0; i < status.length; i++) {
    if (status[i] !== CELL_EDGE) continue;
    const c = i % cols;
    const r = (i - c) / cols;
    const clip = clipRect(poly, x0 + c * cs, y0 + r * cs, x0 + (c + 1) * cs, y0 + (r + 1) * cs);
    if (!(clip.area > 0)) {
      status[i] = CELL_OUT;
      continue;
    }
    cells.push(i);
    area.push(clip.area);
    cx.push(clip.cx);
    cy.push(clip.cy);
  }
  return { status, edgeCells: Int32Array.from(cells), edgeArea: Float64Array.from(area), edgeCx: Float64Array.from(cx), edgeCy: Float64Array.from(cy) };
}

/** 格子の重み・重心を順に渡す(重みが正の格子だけ)。 */
export function forEachWeighted(g: GridSpec, w: CellWeights, fn: (cell: number, weight: number, cx: number, cy: number) => void): void {
  const { x0, y0, cellSize: cs, cols } = g;
  const full = cs * cs;
  let e = 0;
  for (let i = 0; i < w.status.length; i++) {
    const s = w.status[i];
    if (s === CELL_OUT) continue;
    if (s === CELL_EDGE) {
      fn(i, w.edgeArea[e]!, w.edgeCx[e]!, w.edgeCy[e]!);
      e++;
      continue;
    }
    const c = i % cols;
    const r = (i - c) / cols;
    fn(i, full, x0 + (c + 0.5) * cs, y0 + (r + 0.5) * cs);
  }
}

/** 点が使う格子の番号。外なら −1(辺が通る格子の点は点の内外を見る)。 */
export function cellOfPoint(g: GridSpec, status: Uint8Array, poly: readonly Vec2[], x: number, y: number): number {
  const c = Math.floor((x - g.x0) / g.cellSize);
  const r = Math.floor((y - g.y0) / g.cellSize);
  if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return -1;
  const i = r * g.cols + c;
  const s = status[i];
  if (s === CELL_IN) return i;
  if (s === CELL_EDGE && pointInPolygon(x, y, poly)) return i;
  return -1;
}

/**
 * 補い: 点の無い格子(使う格子のうち)を 8 近傍の値のある格子の平均で埋める。1 回の走査は前の走査の値だけを読み、埋まらない格子が無くなるまで繰り返す。
 * top は値のある格子に値を持ち、埋めた値を書く。filled に補った印を立てる。埋まる見込みの無い格子が残れば偽を返す。
 */
export function fillGaps(g: GridSpec, used: Uint8Array, has: Uint8Array, top: Float32Array, filled: Uint8Array): boolean {
  const { cols, rows } = g;
  let pending: number[] = [];
  for (let i = 0; i < used.length; i++) if (used[i] !== 0 && has[i] === 0) pending.push(i);
  const valued = has.slice();
  while (pending.length > 0) {
    const next: number[] = [];
    const done: [number, number][] = [];
    for (const i of pending) {
      const c = i % cols;
      const r = (i - c) / cols;
      let sum = 0;
      let count = 0;
      for (let dr = -1; dr <= 1; dr++) {
        const rr = r + dr;
        if (rr < 0 || rr >= rows) continue;
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc;
          if ((dr === 0 && dc === 0) || cc < 0 || cc >= cols) continue;
          const j = rr * cols + cc;
          if (valued[j] !== 0) {
            sum += top[j]!;
            count++;
          }
        }
      }
      if (count > 0) done.push([i, sum / count]);
      else next.push(i);
    }
    if (done.length === 0) return false;
    for (const [i, v] of done) {
      top[i] = v;
      valued[i] = 1;
      filled[i] = 1;
    }
    pending = next;
  }
  return true;
}

export interface VolumeSums {
  readonly fill: number;
  readonly cut: number;
  /** 重みの和(面積と丸めの範囲で一致する)。 */
  readonly weight: number;
  /** 点のある格子の t − b の最大(無ければ −Infinity)。 */
  readonly maxHeight: number;
  /** 補った格子の数と使った格子の数。 */
  readonly filledCells: number;
  readonly usedCells: number;
}

/** 盛り = Σ max(0, t − b) × 重み、掘り = Σ max(0, b − t) × 重み(b は重みの重心の底面の高さ)。 */
export function sumVolume(g: GridSpec, w: CellWeights, plane: Plane, top: Float32Array, filled: Uint8Array): VolumeSums {
  let fill = 0;
  let cut = 0;
  let weight = 0;
  let maxHeight = -Infinity;
  let filledCells = 0;
  let usedCells = 0;
  forEachWeighted(g, w, (i, wt, cx, cy) => {
    const t = top[i]!;
    const b = planeAt(plane, cx, cy);
    const d = t - b;
    if (d > 0) fill += d * wt;
    else cut -= d * wt;
    weight += wt;
    usedCells++;
    if (filled[i] !== 0) filledCells++;
    else if (d > maxHeight) maxHeight = d;
  });
  return { fill, cut, weight, maxHeight, filledCells, usedCells };
}

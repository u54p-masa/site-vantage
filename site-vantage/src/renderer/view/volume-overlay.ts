// 重ね表示の配列と色の純関数(詳細設計 §11.8・機能設計 §10.4.5)。three を知らない。座標は計算の原点 O からの相対の単精度で返す。
import { planeAt, type Plane } from '../volume/base-surface.ts';
import type { VolumeRecordInput } from '../../shared/bridge-api.ts';
import { translate, type Vec2 } from '../volume/polygon.ts';
import { MAX_OVERLAY_CELLS } from '../volume/volume-constants.ts';
import { cellWeights, CELL_IN } from '../volume/volume-grid.ts';

export type Rgb = readonly [number, number, number];

/** 色の端(0〜1)。盛りは黄から赤、掘りは水色から青、0 付近は白。 */
export const OVERLAY_COLORS = {
  white: [1, 1, 1] as Rgb,
  yellow: [1, 0.9, 0.3] as Rgb,
  red: [0.85, 0.12, 0.1] as Rgb,
  lightBlue: [0.6, 0.85, 1] as Rgb,
  blue: [0.1, 0.3, 0.85] as Rgb,
};
/** 不透明度(点のある格子・補った格子)。 */
export const OVERLAY_ALPHA = 0.75;
export const FILLED_ALPHA = 0.3;
/** 0 付近とする幅(盛りの最大と掘りの最大の大きいほうに対する割合)。 */
export const WHITE_BAND = 0.01;

const lerp = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] * (1 - t) + b[0] * t, a[1] * (1 - t) + b[1] * t, a[2] * (1 - t) + b[2] * t];

/** 底面からの高さ h の色。maxFill・maxCut は盛りの最大の高さと掘りの最大の深さ(正の値。無ければ 0)。 */
export function heightColor(h: number, maxFill: number, maxCut: number): Rgb {
  const scale = Math.max(maxFill, maxCut, 0);
  if (!Number.isFinite(h) || scale === 0 || Math.abs(h) <= WHITE_BAND * scale) return OVERLAY_COLORS.white;
  if (h > 0) return lerp(OVERLAY_COLORS.yellow, OVERLAY_COLORS.red, maxFill > 0 ? Math.min(1, h / maxFill) : 1);
  return lerp(OVERLAY_COLORS.lightBlue, OVERLAY_COLORS.blue, maxCut > 0 ? Math.min(1, -h / maxCut) : 1);
}

/** 凡例の両端と 0(色と同じ関数の値)。 */
export interface Legend {
  readonly top: number;
  readonly bottom: number;
  readonly topColor: Rgb;
  readonly zeroColor: Rgb;
  readonly bottomColor: Rgb;
}

export function legend(maxFill: number, maxCut: number): Legend {
  const top = Math.max(0, maxFill);
  const bottom = -Math.max(0, maxCut);
  return { top, bottom, topColor: heightColor(top, top, -bottom), zeroColor: heightColor(0, top, -bottom), bottomColor: heightColor(bottom, top, -bottom) };
}

/** 表示だけまとめる大きさ k(格子が 100 万を超えるとき k × k)。 */
export function overlayFactor(cells: number, max: number = MAX_OVERLAY_CELLS): number {
  return cells <= max ? 1 : Math.ceil(Math.sqrt(cells / max));
}

export interface OverlayGrid {
  /** O からの相対の起点。 */
  readonly x0: number;
  readonly y0: number;
  readonly cellSize: number;
  readonly cols: number;
  readonly rows: number;
  /** O.z からの上面(重み 0 は NaN)。 */
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

/** k × k をまとめる(上面は重みで重み付けした平均、補いはまとめた中に補った格子があれば補ったとする)。元の配列は書き換えない。 */
export function aggregateGrid(g: OverlayGrid, k: number, weight: (cell: number) => number): OverlayGrid {
  if (k <= 1) return g;
  const cols = Math.ceil(g.cols / k);
  const rows = Math.ceil(g.rows / k);
  const top = new Float32Array(cols * rows).fill(Number.NaN);
  const filled = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sw = 0;
      let st = 0;
      let f = 0;
      for (let dr = 0; dr < k; dr++) {
        const rr = r * k + dr;
        if (rr >= g.rows) break;
        for (let dc = 0; dc < k; dc++) {
          const cc = c * k + dc;
          if (cc >= g.cols) break;
          const i = rr * g.cols + cc;
          const t = g.top[i]!;
          const w = weight(i);
          if (!Number.isFinite(t) || !(w > 0)) continue;
          sw += w;
          st += w * t;
          if (g.filled[i] !== 0) f = 1;
        }
      }
      if (sw > 0) {
        top[r * cols + c] = st / sw;
        filled[r * cols + c] = f;
      }
    }
  }
  return { x0: g.x0, y0: g.y0, cellSize: g.cellSize * k, cols, rows, top, filled };
}

export interface QuadArrays {
  /** 四角形ごとに 4 頂点の x, y, z(O からの相対)。 */
  readonly positions: Float32Array;
  /** 頂点ごとの r, g, b, a。 */
  readonly colors: Float32Array;
  readonly indices: Uint32Array;
  readonly quads: number;
}

/** 上面の格子の四角形(上面の高さに水平に置き、底面からの高さで色を付ける)。上面が NaN の格子は作らない。 */
export function overlayQuads(g: OverlayGrid, plane: Plane, maxFill: number, maxCut: number): QuadArrays {
  let n = 0;
  for (let i = 0; i < g.top.length; i++) if (Number.isFinite(g.top[i]!)) n++;
  const positions = new Float32Array(n * 12);
  const colors = new Float32Array(n * 16);
  const indices = new Uint32Array(n * 6);
  let q = 0;
  const cs = g.cellSize;
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const i = r * g.cols + c;
      const t = g.top[i]!;
      if (!Number.isFinite(t)) continue;
      const x0 = g.x0 + c * cs;
      const y0 = g.y0 + r * cs;
      const h = t - planeAt(plane, x0 + cs / 2, y0 + cs / 2);
      const [cr, cg, cb] = heightColor(h, maxFill, maxCut);
      const a = g.filled[i] !== 0 ? FILLED_ALPHA : OVERLAY_ALPHA;
      const corners: [number, number][] = [
        [x0, y0],
        [x0 + cs, y0],
        [x0 + cs, y0 + cs],
        [x0, y0 + cs],
      ];
      corners.forEach(([x, y], k) => {
        positions.set([x, y, t], q * 12 + k * 3);
        colors.set([cr, cg, cb, a], q * 16 + k * 4);
      });
      indices.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
      q++;
    }
  }
  return { positions, colors, indices, quads: n };
}

export interface PolygonArrays {
  /** 頂点の x, y, z(O からの相対)。 */
  readonly positions: Float32Array;
  /** 高さ未定の印(1 は高さが決まらない頂点)。 */
  readonly undetermined: Uint8Array;
}

/**
 * ポリゴンの頂点の配列。平面図では z に依らず planZ(O.z からの相対)に置き、3D では確定の高さ、無ければ仮の高さに置く。
 * どちらも無い頂点は高さ未定の印を立てて planZ に置く。高さはサイト座標で受ける。
 */
export function polygonPositions(vertices: readonly Vec2[], origin: readonly [number, number, number], plan: boolean, confirmed: readonly (number | null)[] | null, provisional: readonly (number | null)[], planZ: number): PolygonArrays {
  const positions = new Float32Array(vertices.length * 3);
  const undetermined = new Uint8Array(vertices.length);
  vertices.forEach(([x, y], i) => {
    const z = confirmed?.[i] ?? provisional[i] ?? null;
    if (z === null) undetermined[i] = 1;
    positions[i * 3] = x - origin[0];
    positions[i * 3 + 1] = y - origin[1];
    positions[i * 3 + 2] = plan || z === null ? planZ : z - origin[2];
  });
  return { positions, undetermined };
}

/** 重ね表示の元(計算した・開いた記録の結果。volume.service.ts の VolumeOutcome の形)。 */
export interface OverlaySource {
  readonly record: Pick<VolumeRecordInput, 'grid' | 'result' | 'vertices'>;
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

/** 盛りの最大の高さと掘りの最大の深さ(格子の上面と格子の中心の底面から。色の幅と凡例に使う)。 */
export function heightRanges(r: OverlaySource): { readonly maxFill: number; readonly maxCut: number } {
  const g = r.record.grid;
  const plane = r.record.result.plane;
  let maxFill = 0;
  let maxCut = 0;
  for (let row = 0; row < g.rows; row++) {
    for (let col = 0; col < g.cols; col++) {
      const t = r.top[row * g.cols + col]!;
      if (!Number.isFinite(t)) continue;
      const h = t - planeAt(plane, g.x0 + (col + 0.5) * g.cellSize, g.y0 + (row + 0.5) * g.cellSize);
      if (h > maxFill) maxFill = h;
      if (-h > maxCut) maxCut = -h;
    }
  }
  return { maxFill, maxCut };
}

/**
 * 上面の格子の四角形(結果が無い・色分けを消しているときは null で、重ね表示から格子を外す)。
 * 格子が 100 万を超えるときだけ重みを求め直してまとめる(数値は元の格子で求めてある)。
 */
export function overlayFor(r: OverlaySource | null, show: boolean): QuadArrays | null {
  if (r === null || !show) return null;
  const g = r.record.grid;
  const grid: OverlayGrid = { x0: g.x0, y0: g.y0, cellSize: g.cellSize, cols: g.cols, rows: g.rows, top: r.top, filled: r.filled };
  const k = overlayFactor(g.cols * g.rows);
  let weight = (_: number): number => 1;
  if (k > 1) {
    const w = cellWeights(g, translate(r.record.vertices.map((v): Vec2 => [v.x, v.y]), g.origin[0], g.origin[1]));
    const full = g.cellSize * g.cellSize;
    const edge = new Map<number, number>();
    w.edgeCells.forEach((cell, i) => edge.set(cell, w.edgeArea[i]!));
    weight = (cell) => (w.status[cell] === CELL_IN ? full : (edge.get(cell) ?? 0));
  }
  const { maxFill, maxCut } = heightRanges(r);
  return overlayQuads(aggregateGrid(grid, k, weight), r.record.result.plane, maxFill, maxCut);
}

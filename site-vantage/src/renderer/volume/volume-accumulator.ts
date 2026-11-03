// 体積の worker の状態(詳細設計 §11.3.4・§11.5)。点をサイト座標へ倍精度で移し、ポリゴンの内の点を行ごとの塊に(列番号・高さ)の 8 バイトで持ち、
// 頂点の円の内の点を頂点ごとの候補に持つ。確定は行ごとに、その行の点を列で数え上げて並べ、格子ごとに上位 5% を取る。DOM も three も知らない。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { ceilingFor, fixedCeiling, planeAt, resolveBase, type BaseCondition, type Ceiling, type Plane } from './base-surface.ts';
import { polygonArea, type Vec2 } from './polygon.ts';
import { quantile } from './quantile.ts';
import { CELL_EDGE, CELL_OUT, cellOfPoint, cellWeights, fillGaps, sumVolume, type CellWeights, type GridSpec } from './volume-grid.ts';
import { HELD_BYTES_PER_POINT, ROW_CHUNK_FIRST, ROW_CHUNK_POINTS, TOP_PERCENT, VERTEX_RADIUS_M } from './volume-constants.ts';

export interface AccumulatorSetup {
  /** 計算の原点 O(サイト座標)。 */
  readonly origin: readonly [number, number, number];
  /** O からの相対のポリゴン。 */
  readonly polygon: readonly Vec2[];
  readonly grid: GridSpec;
  /** 水平面の数値は O.z からの相対。 */
  readonly base: BaseCondition;
  /** site の z は O.z からの相対。 */
  readonly ceiling: Ceiling;
  /** データセットの番号ごとの site_transform。 */
  readonly matrices: readonly AffineMatrix12[];
  /** 持つ点のバイト数の上限。 */
  readonly maxBytes: number;
}

export type VolumeFailureReason = 'noPoints' | 'vertexNoPoints' | 'tooLarge' | 'invalid';

/** 確定の結果。高さは O.z からの相対、x・y は O からの相対。 */
export interface VolumeComputed {
  readonly fill: number;
  readonly cut: number;
  /** 靴紐の公式の面積。 */
  readonly area: number;
  /** 重みの和(面積との突き合わせ用)。 */
  readonly weightSum: number;
  readonly maxHeight: number;
  /** ポリゴンの内で上面に使った点の数(上限で除いた後)。 */
  readonly points: number;
  /** 高さの上限で除いた点の数(ポリゴンの内)。 */
  readonly excluded: number;
  readonly filledRatio: number;
  readonly plane: Plane;
  readonly vertexZ: readonly (number | null)[];
  /** 格子ごとの上面(重み 0 は NaN)と補いの印。 */
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

export type VolumeOutcome = { readonly ok: true; readonly value: VolumeComputed } | { readonly ok: false; readonly reason: VolumeFailureReason; readonly vertex?: number };

interface RowChunk {
  cols: Uint32Array;
  zs: Float32Array;
  length: number;
}

/** 頂点の候補を探す粗い格子(頂点の円が掛かる頂点の番号の一覧)。 */
interface VertexHash {
  readonly x0: number;
  readonly y0: number;
  readonly size: number;
  readonly cols: number;
  readonly rows: number;
  readonly start: Int32Array;
  readonly items: Int32Array;
}

function buildVertexHash(poly: readonly Vec2[]): VertexHash {
  const r = VERTEX_RADIUS_M;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of poly) {
    x0 = Math.min(x0, x - r);
    y0 = Math.min(y0, y - r);
    x1 = Math.max(x1, x + r);
    y1 = Math.max(y1, y + r);
  }
  // 格子は 1,024 × 1,024 まで(大きなポリゴンでも表を小さく保つ)。
  const size = Math.max(2 * r, (x1 - x0) / 1024, (y1 - y0) / 1024);
  const cols = Math.max(1, Math.ceil((x1 - x0) / size));
  const rows = Math.max(1, Math.ceil((y1 - y0) / size));
  const lists = new Map<number, number[]>();
  poly.forEach(([x, y], v) => {
    const c0 = Math.max(0, Math.floor((x - r - x0) / size));
    const c1 = Math.min(cols - 1, Math.floor((x + r - x0) / size));
    const r0 = Math.max(0, Math.floor((y - r - y0) / size));
    const r1 = Math.min(rows - 1, Math.floor((y + r - y0) / size));
    for (let rr = r0; rr <= r1; rr++) for (let cc = c0; cc <= c1; cc++) lists.set(rr * cols + cc, [...(lists.get(rr * cols + cc) ?? []), v]);
  });
  const start = new Int32Array(cols * rows + 1);
  for (const [k, l] of lists) start[k + 1] = l.length;
  for (let i = 0; i < cols * rows; i++) start[i + 1]! += start[i]!;
  const items = new Int32Array(start[cols * rows]!);
  const fillAt = start.slice(0, cols * rows);
  for (const [k, l] of lists) for (const v of l) items[fillAt[k]!++] = v;
  return { x0, y0, size, cols, rows, start, items };
}

export class VolumeAccumulator {
  readonly #setup: AccumulatorSetup;
  readonly #weights: CellWeights;
  readonly #hash: VertexHash;
  readonly #vx: Float64Array;
  readonly #vy: Float64Array;
  readonly #candidates: Float32Array[];
  readonly #candidateCount: Int32Array;
  readonly #rows: (RowChunk[] | null)[];
  /** 振り分けの時点で決まる上限(Infinity は上限なし、null は確定で当てる)。 */
  readonly #fixedLimit: number | null;
  #heldBytes = 0;
  #excluded = 0;

  constructor(setup: AccumulatorSetup) {
    this.#setup = setup;
    this.#weights = cellWeights(setup.grid, setup.polygon);
    this.#hash = buildVertexHash(setup.polygon);
    this.#vx = Float64Array.from(setup.polygon.map((p) => p[0]));
    this.#vy = Float64Array.from(setup.polygon.map((p) => p[1]));
    this.#candidates = setup.polygon.map(() => new Float32Array(64));
    this.#candidateCount = new Int32Array(setup.polygon.length);
    this.#rows = Array.from({ length: setup.grid.rows }, () => null);
    this.#fixedLimit = fixedCeiling(setup.base, setup.ceiling);
  }

  get heldBytes(): number {
    return this.#heldBytes;
  }

  get weights(): CellWeights {
    return this.#weights;
  }

  /** 持つ点が上限に達したか。 */
  get full(): boolean {
    return this.#heldBytes >= this.#setup.maxBytes;
  }

  /**
   * ノードの点を振り分ける。positions はノードの箱の最小の角 nodeMin(データセット座標)からの相対。ポリゴンの内に持った点の数を返す。
   * データセットの番号が無ければ null。
   */
  addNode(dataset: number, nodeMin: readonly [number, number, number], points: number, positions: Float32Array): number | null {
    const m = this.#setup.matrices[dataset];
    if (m === undefined || positions.length < points * 3) return null;
    const [ox, oy, oz] = this.#setup.origin;
    // サイト = R (nodeMin + l) + t。R nodeMin + t − O を先に倍精度で求める。
    const tx = m[0] * nodeMin[0] + m[1] * nodeMin[1] + m[2] * nodeMin[2] + m[3] - ox;
    const ty = m[4] * nodeMin[0] + m[5] * nodeMin[1] + m[6] * nodeMin[2] + m[7] - oy;
    const tz = m[8] * nodeMin[0] + m[9] * nodeMin[1] + m[10] * nodeMin[2] + m[11] - oz;
    const { grid, polygon } = this.#setup;
    const status = this.#weights.status;
    const hash = this.#hash;
    const r2 = VERTEX_RADIUS_M * VERTEX_RADIUS_M;
    const limit = this.#fixedLimit ?? Infinity;
    let inside = 0;
    for (let i = 0; i < points; i++) {
      const lx = positions[i * 3]!;
      const ly = positions[i * 3 + 1]!;
      const lz = positions[i * 3 + 2]!;
      const x = m[0] * lx + m[1] * ly + m[2] * lz + tx;
      const y = m[4] * lx + m[5] * ly + m[6] * lz + ty;
      const z = m[8] * lx + m[9] * ly + m[10] * lz + tz;
      // 頂点の候補(ポリゴンの内外によらない)。
      const hc = Math.floor((x - hash.x0) / hash.size);
      const hr = Math.floor((y - hash.y0) / hash.size);
      if (hc >= 0 && hr >= 0 && hc < hash.cols && hr < hash.rows && z <= limit) {
        const k = hr * hash.cols + hc;
        for (let s = hash.start[k]!; s < hash.start[k + 1]!; s++) {
          const v = hash.items[s]!;
          const dx = x - this.#vx[v]!;
          const dy = y - this.#vy[v]!;
          if (dx * dx + dy * dy <= r2) this.#pushCandidate(v, z);
        }
      }
      const cell = cellOfPoint(grid, status, polygon, x, y);
      if (cell < 0) continue;
      if (z > limit) {
        this.#excluded++;
        continue;
      }
      this.#pushPoint(cell, z);
      inside++;
    }
    return inside;
  }

  #pushCandidate(v: number, z: number): void {
    let a = this.#candidates[v]!;
    const n = this.#candidateCount[v]!;
    if (n === a.length) {
      const b = new Float32Array(a.length * 2);
      b.set(a);
      this.#candidates[v] = a = b;
    }
    a[n] = z;
    this.#candidateCount[v] = n + 1;
    this.#heldBytes += 4;
  }

  #pushPoint(cell: number, z: number): void {
    const { cols } = this.#setup.grid;
    const col = cell % cols;
    const row = (cell - col) / cols;
    let chunks = this.#rows[row];
    if (chunks === null || chunks === undefined) this.#rows[row] = chunks = [];
    let last = chunks[chunks.length - 1];
    if (last === undefined || last.length === last.cols.length) {
      if (last !== undefined && last.cols.length < ROW_CHUNK_POINTS) {
        // 伸ばす(倍にして ROW_CHUNK_POINTS まで)。
        const size = Math.min(ROW_CHUNK_POINTS, last.cols.length * 2);
        const grown: RowChunk = { cols: new Uint32Array(size), zs: new Float32Array(size), length: last.length };
        grown.cols.set(last.cols);
        grown.zs.set(last.zs);
        chunks[chunks.length - 1] = last = grown;
      } else {
        last = { cols: new Uint32Array(ROW_CHUNK_FIRST), zs: new Float32Array(ROW_CHUNK_FIRST), length: 0 };
        chunks.push(last);
      }
    }
    last.cols[last.length] = col;
    last.zs[last.length] = z;
    last.length++;
    this.#heldBytes += HELD_BYTES_PER_POINT;
  }

  /** 頂点ごとの候補の写し(試験用)。 */
  candidates(v: number): Float32Array {
    return this.#candidates[v]!.slice(0, this.#candidateCount[v]!);
  }

  /** 確定する。onRows は行を終えるたびに終えた行の数を渡す。持っている点はここで捨てる。 */
  finish(onRows: (done: number) => void = () => undefined): VolumeOutcome {
    const { grid, polygon, base, ceiling } = this.#setup;
    const xs = Array.from(this.#vx);
    const ys = Array.from(this.#vy);
    const candidates = this.#candidates.map((a, v) => a.subarray(0, this.#candidateCount[v]!));
    const resolved = resolveBase(xs, ys, candidates, base, ceiling);
    if (!resolved.ok) return { ok: false, reason: resolved.reason, vertex: resolved.vertex };
    const plane = resolved.plane;
    const { cols, rows, x0, y0, cellSize: cs } = grid;
    const status = this.#weights.status;
    const top = new Float32Array(cols * rows).fill(Number.NaN);
    const has = new Uint8Array(cols * rows);
    const filled = new Uint8Array(cols * rows);
    // 上限を確定で当てる(底面が頂点の高さで決まる base)。格子の底面の高さは重みの重心で取る。
    const deferred = this.#fixedLimit === null;
    const edge = this.#weights;
    let edgeAt = 0;
    const counts = new Int32Array(cols);
    const offsets = new Int32Array(cols + 1);
    const limits = new Float64Array(cols);
    let points = 0;
    let excluded = this.#excluded;
    for (let r = 0; r < rows; r++) {
      // その行の格子の上限(重みの重心の底面 + 高さ)。
      if (deferred) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          let cx = x0 + (c + 0.5) * cs;
          let cy = y0 + (r + 0.5) * cs;
          if (status[i] === CELL_EDGE) {
            while (edge.edgeCells[edgeAt]! < i) edgeAt++;
            cx = edge.edgeCx[edgeAt]!;
            cy = edge.edgeCy[edgeAt]!;
          }
          limits[c] = ceilingFor(ceiling, planeAt(plane, cx, cy));
        }
      }
      const chunks = this.#rows[r];
      this.#rows[r] = null;
      if (chunks !== null && chunks !== undefined) {
        counts.fill(0);
        for (const ch of chunks) {
          for (let k = 0; k < ch.length; k++) {
            const c = ch.cols[k]!;
            if (deferred && ch.zs[k]! > limits[c]!) continue;
            counts[c]!++;
          }
        }
        offsets[0] = 0;
        for (let c = 0; c < cols; c++) offsets[c + 1] = offsets[c]! + counts[c]!;
        const total = offsets[cols]!;
        const zs = new Float32Array(total);
        const at = offsets.slice(0, cols);
        for (const ch of chunks) {
          for (let k = 0; k < ch.length; k++) {
            const c = ch.cols[k]!;
            const z = ch.zs[k]!;
            if (deferred && z > limits[c]!) {
              excluded++;
              continue;
            }
            zs[at[c]!++] = z;
          }
        }
        for (let c = 0; c < cols; c++) {
          const n = counts[c]!;
          if (n === 0) continue;
          const i = r * cols + c;
          if (status[i] === CELL_OUT) continue;
          top[i] = quantile(zs, TOP_PERCENT, offsets[c]!, offsets[c + 1]!) as number;
          has[i] = 1;
          points += n;
        }
      }
      onRows(r + 1);
    }
    this.#heldBytes = 0;
    if (points === 0) return { ok: false, reason: 'noPoints' };
    const used = new Uint8Array(cols * rows);
    for (let i = 0; i < used.length; i++) used[i] = status[i] === CELL_OUT ? 0 : 1;
    if (!fillGaps(grid, used, has, top, filled)) return { ok: false, reason: 'invalid' };
    const sums = sumVolume(grid, this.#weights, plane, top, filled);
    return {
      ok: true,
      value: {
        fill: sums.fill,
        cut: sums.cut,
        area: polygonArea(polygon),
        weightSum: sums.weight,
        maxHeight: sums.maxHeight,
        points,
        excluded,
        filledRatio: sums.usedCells === 0 ? 0 : sums.filledCells / sums.usedCells,
        plane,
        vertexZ: resolved.vertexZ,
        top,
        filled,
      },
    };
  }
}

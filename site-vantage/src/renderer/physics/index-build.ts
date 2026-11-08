// worker の中の索引の構築(詳細設計 §65.4.2)。箱で切る・v で間引く・粗いセルへ並べる。three も Angular も知らない。
// 点ごとに l → サイト(行列 S と nodeMin を倍精度で合わせる)とし、範囲(広げた有向の箱)の外の点とスペースクリアの立体の中の点(hiddenByShapes。§62.6 と同じ順と式)を捨て、
// 残りを I へ移して方式の溜め先へ足す。points は VoxelAccumulator(色は 0)、bitmap はセルごとの数えの配列(1 B/ボクセル・255 で飽和)。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { REPRESENTATIVE_CHUNK_POINTS, VoxelAccumulator } from '../mesh/mesh-voxel.ts';
import { type HideShape, hiddenByShapes } from '../view/hide-volume.ts';
import { PHYSICS_POINTS_MAX } from './physics-constants.ts';
import { type IndexGrid, blockWords, indexGrid, indexRange, insideOrientedBox, sortIntoCells, voxelsPerCell } from './occupancy-index.ts';

/** 構築の条件。 */
export interface IndexBuildParams {
  /** 索引の方式。 */
  readonly mode: PhysicsIndexMode;
  /** 原点 o(サイト座標)= 箱の中心。 */
  readonly origin: Vec3;
  readonly box: CropBox;
  /** 箱の外へ広げる幅(m)。 */
  readonly margin: number;
  /** 粗いセルの一辺(m)。 */
  readonly cell: number;
  /** ボクセルの大きさ v(m)。 */
  readonly voxel: number;
  /** 占有とみなす点の数。 */
  readonly occupancyMin: number;
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
  /** 除く立体。 */
  readonly hide: readonly HideShape[];
  /** 構築の途中の表の上限(バイト。points は間引きの表、bitmap は数えの配列の合計)。 */
  readonly tableLimitBytes: number;
  /** 索引のバイト数の上限(bitmap の bits + cellBlock。超えれば tooLarge。既定 PHYSICS_INDEX_MAX_BYTES)。 */
  readonly indexBytesLimit?: number;
}

/** 構築の結果の配列(I)。 */
interface BuiltBase {
  readonly grid: IndexGrid;
  /** ボクセルの数(points は代表点の数、bitmap は立っているビットの数)。 */
  readonly count: number;
  /** 広げた箱の中で足した点の数。 */
  readonly points: number;
}
export type BuiltIndex = (BuiltBase & { readonly kind: 'points'; readonly cellStart: Uint32Array; readonly positions: Float32Array }) | (BuiltBase & { readonly kind: 'bitmap'; readonly cellBlock: Int32Array; readonly bits: Uint32Array });

export type IndexAddResult = 'ok' | 'memory' | 'invalid';
export type IndexFinishResult = { readonly ok: true; readonly index: BuiltIndex } | { readonly ok: false; readonly reason: 'memory' | 'tooMany' | 'tooLarge' };

/** 数えの飽和の値(occupancyMin の上限 100 より大きいので、飽和しても判定は変わらない)。 */
const COUNT_SATURATE = 255;

/**
 * ビットマップの溜め先(詳細設計 §65.4.2)。セルの番号 → 数えの配列(m³ の Uint8Array)を、セルに最初の点が来たときに確保する。
 * 点のボクセルの番号は格子全体のボクセルの番号から求め、セルとセルの中の番号に分ける(ボクセルはセルの境をまたがない)。
 */
export class BitmapAccumulator {
  readonly #grid: IndexGrid;
  readonly #voxel: number;
  readonly #m: number;
  readonly #limitBytes: number;
  readonly #counts = new Map<number, Uint8Array>();
  #bytes = 0;

  /** cell / v が整数でなければ RangeError。 */
  constructor(grid: IndexGrid, voxel: number, limitBytes: number) {
    const m = voxelsPerCell(grid.cell, voxel);
    if (m === null) throw new RangeError('セルの一辺が v の整数倍でない');
    this.#grid = grid;
    this.#voxel = voxel;
    this.#m = m;
    this.#limitBytes = limitBytes;
  }

  /** 確保した数えの配列の合計(バイト)。 */
  get bytes(): number {
    return this.#bytes;
  }

  /** 1 点を数える(I)。確保で合計が上限を超えるなら確保せず memory。 */
  add(x: number, y: number, z: number): 'ok' | 'memory' {
    const g = this.#grid;
    const m = this.#m;
    const gx = this.#voxelOf(x - g.min[0], g.nx * m);
    const gy = this.#voxelOf(y - g.min[1], g.ny * m);
    const gz = this.#voxelOf(z - g.min[2], g.nz * m);
    const i = Math.floor(gx / m);
    const j = Math.floor(gy / m);
    const k = Math.floor(gz / m);
    const c = i + g.nx * (j + g.ny * k);
    let counts = this.#counts.get(c);
    if (counts === undefined) {
      const size = m * m * m;
      if (this.#bytes + size > this.#limitBytes) return 'memory';
      counts = new Uint8Array(size);
      this.#counts.set(c, counts);
      this.#bytes += size;
    }
    const q = gx - i * m + m * (gy - j * m + m * (gz - k * m));
    if (counts[q]! < COUNT_SATURATE) counts[q]!++;
    return 'ok';
  }

  /** その軸の格子全体のボクセルの番号(格子の外は端へ寄せる)。 */
  #voxelOf(d: number, n: number): number {
    const v = Math.floor(d / this.#voxel);
    return v < 0 ? 0 : v >= n ? n - 1 : v;
  }

  /**
   * 数えが occupancyMin 以上のボクセルのビットを立てる。確保したセルをセルの番号の昇順に辿ってブロックの番号を振り、立つビットが無いセルは −1 にする。
   * bits + cellBlock のバイト数が maxBytes を超えれば tooLarge。数えの配列は書き終えたセルから手放す。
   */
  finish(occupancyMin: number, maxBytes: number): { readonly ok: true; readonly cellBlock: Int32Array; readonly bits: Uint32Array; readonly count: number } | { readonly ok: false; readonly reason: 'tooLarge' } {
    const g = this.#grid;
    const cells = g.nx * g.ny * g.nz;
    const w = blockWords(this.#m);
    const order = [...this.#counts.keys()].sort((a, b) => a - b);
    const occupied = order.filter((c) => this.#counts.get(c)!.some((n) => n >= occupancyMin));
    if (occupied.length * w * 4 + cells * 4 > maxBytes) {
      this.#release();
      return { ok: false, reason: 'tooLarge' };
    }
    const cellBlock = new Int32Array(cells).fill(-1);
    const bits = new Uint32Array(occupied.length * w);
    let count = 0;
    occupied.forEach((c, block) => {
      cellBlock[c] = block;
      const counts = this.#counts.get(c)!;
      const base = block * w;
      for (let q = 0; q < counts.length; q++) {
        if (counts[q]! < occupancyMin) continue;
        bits[base + (q >>> 5)]! |= 1 << (q & 31);
        count++;
      }
      this.#counts.delete(c);
    });
    this.#release();
    return { ok: true, cellBlock, bits, count };
  }

  #release(): void {
    this.#counts.clear();
    this.#bytes = 0;
  }
}

/** 方式ごとの溜め先。 */
type Store = { readonly kind: 'points'; readonly voxels: VoxelAccumulator } | { readonly kind: 'bitmap'; readonly cells: BitmapAccumulator };

export class IndexBuilder {
  readonly #p: IndexBuildParams;
  readonly #grid: IndexGrid;
  #store: Store | null;
  #points = 0;
  #memory = false;

  /** v が正でない・bitmap でセルの一辺が v の整数倍でないなど作れない条件は RangeError。 */
  constructor(params: IndexBuildParams) {
    if (!(params.voxel > 0) || !Number.isSafeInteger(params.occupancyMin) || params.occupancyMin < 1 || (params.mode !== 'points' && params.mode !== 'bitmap')) throw new RangeError('索引の条件が正しくない');
    this.#p = params;
    const range: Box3 = indexRange(params.box, params.margin);
    this.#grid = indexGrid(range, params.cell);
    if (params.mode === 'bitmap') {
      this.#store = { kind: 'bitmap', cells: new BitmapAccumulator(this.#grid, params.voxel, params.tableLimitBytes) };
      return;
    }
    const voxels = new VoxelAccumulator(params.voxel, range.min, params.tableLimitBytes);
    this.#store = { kind: 'points', voxels };
    if (voxels.failed) this.#fail();
  }

  /** 表が上限に達したか。 */
  get memory(): boolean {
    return this.#memory;
  }

  #fail(): void {
    this.#memory = true;
    this.#store = null;
  }

  /** 1 ノードの点を足す。行列の無いデータセット・形の合わない配列は invalid、表が上限に達したら memory(以後は足さない)。 */
  addNode(dataset: number, nodeMin: Vec3, positions: Float32Array, points: number): IndexAddResult {
    if (this.#memory) return 'memory';
    const m = this.#p.matrices[String(dataset)];
    if (m === undefined || !Number.isSafeInteger(points) || points < 0 || !(positions instanceof Float32Array) || positions.length !== points * 3) return 'invalid';
    const store = this.#store!;
    const { origin, box, margin, hide } = this.#p;
    // サイト − o = A · l + b(A は S の 3×3、b = S · nodeMin + S の平行移動 − o)
    const b = [0, 1, 2].map((i) => m[i * 4]! * nodeMin[0] + m[i * 4 + 1]! * nodeMin[1] + m[i * 4 + 2]! * nodeMin[2] + m[i * 4 + 3]! - origin[i]!);
    for (let i = 0; i < points; i++) {
      const lx = positions[i * 3]!;
      const ly = positions[i * 3 + 1]!;
      const lz = positions[i * 3 + 2]!;
      const x = m[0] * lx + m[1] * ly + m[2] * lz + b[0]!;
      const y = m[4] * lx + m[5] * ly + m[6] * lz + b[1]!;
      const z = m[8] * lx + m[9] * ly + m[10] * lz + b[2]!;
      if (!insideOrientedBox(box, margin, x, y, z)) continue;
      if (hide.length > 0 && hiddenByShapes(hide, [x + origin[0], y + origin[1], z + origin[2]])) continue;
      this.#points++;
      const full = store.kind === 'points' ? store.voxels.add(x, y, z, 0, 0, 0) === 'voxelMemory' : store.cells.add(x, y, z) === 'memory';
      if (full) {
        this.#fail();
        return 'memory';
      }
    }
    return 'ok';
  }

  /**
   * 索引の配列を作る。表が上限に達していれば memory。points は代表点を得てセルへ並べ、代表点が pointsMax を超えれば tooMany。
   * bitmap はビットへ落とし、bits + cellBlock が indexBytesLimit を超えれば tooLarge(点の数の上限は当てない)。
   */
  finish(pointsMax: number = PHYSICS_POINTS_MAX): IndexFinishResult {
    const store = this.#store;
    if (store === null) return { ok: false, reason: 'memory' };
    this.#store = null;
    if (store.kind === 'bitmap') {
      const r = store.cells.finish(this.#p.occupancyMin, this.#p.indexBytesLimit ?? PHYSICS_INDEX_MAX_BYTES);
      if (!r.ok) return r;
      return { ok: true, index: { kind: 'bitmap', grid: this.#grid, cellBlock: r.cellBlock, bits: r.bits, count: r.count, points: this.#points } };
    }
    const voxels = store.voxels;
    const chunks = voxels.finish(REPRESENTATIVE_CHUNK_POINTS, this.#p.occupancyMin);
    const n = chunks.reduce((s, c) => s + c.count, 0);
    if (n > pointsMax) return { ok: false, reason: 'tooMany' };
    const all = new Float32Array(n * 3);
    let at = 0;
    for (const c of chunks) {
      all.set(c.positions, at);
      at += c.positions.length;
    }
    const sorted = sortIntoCells(this.#grid, all);
    return { ok: true, index: { kind: 'points', grid: this.#grid, cellStart: sorted.cellStart, positions: sorted.positions, count: n, points: this.#points } };
  }
}

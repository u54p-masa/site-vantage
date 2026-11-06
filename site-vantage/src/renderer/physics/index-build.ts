// worker の中の索引の構築(詳細設計 §65.4.2)。箱で切る・v で間引く・粗いセルへ並べる。three も Angular も知らない。
// 点ごとに l → サイト(行列 S と nodeMin を倍精度で合わせる)とし、範囲(広げた有向の箱)の外の点とスペースクリアの立体の中の点(hiddenByShapes。§62.6 と同じ順と式)を捨て、
// 残りを I へ移して VoxelAccumulator へ足す(色は 0)。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { REPRESENTATIVE_CHUNK_POINTS, VoxelAccumulator } from '../mesh/mesh-voxel.ts';
import { type HideShape, hiddenByShapes } from '../view/hide-volume.ts';
import { PHYSICS_POINTS_MAX } from './physics-constants.ts';
import { type IndexGrid, indexGrid, indexRange, insideOrientedBox, sortIntoCells } from './occupancy-index.ts';

/** 構築の条件。 */
export interface IndexBuildParams {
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
  /** 間引きの表の確保の上限(バイト)。 */
  readonly tableLimitBytes: number;
}

/** 構築の結果の配列(I)。 */
export interface BuiltIndex {
  readonly grid: IndexGrid;
  readonly cellStart: Uint32Array;
  readonly positions: Float32Array;
  /** 広げた箱の中で足した点の数。 */
  readonly points: number;
}

export type IndexAddResult = 'ok' | 'memory' | 'invalid';
export type IndexFinishResult = { readonly ok: true; readonly index: BuiltIndex } | { readonly ok: false; readonly reason: 'memory' | 'tooMany' };

export class IndexBuilder {
  readonly #p: IndexBuildParams;
  readonly #grid: IndexGrid;
  #voxels: VoxelAccumulator | null;
  #points = 0;
  #memory = false;

  /** v が正でないなど作れない条件は RangeError。 */
  constructor(params: IndexBuildParams) {
    if (!(params.voxel > 0) || !Number.isSafeInteger(params.occupancyMin) || params.occupancyMin < 1) throw new RangeError('索引の条件が正しくない');
    this.#p = params;
    const range = indexRange(params.box, params.margin);
    this.#grid = indexGrid(range, params.cell);
    this.#voxels = new VoxelAccumulator(params.voxel, range.min, params.tableLimitBytes);
    if (this.#voxels.failed) this.#fail();
  }

  /** 表が上限に達したか。 */
  get memory(): boolean {
    return this.#memory;
  }

  #fail(): void {
    this.#memory = true;
    this.#voxels = null;
  }

  /** 1 ノードの点を足す。行列の無いデータセット・形の合わない配列は invalid、表が上限に達したら memory(以後は足さない)。 */
  addNode(dataset: number, nodeMin: Vec3, positions: Float32Array, points: number): IndexAddResult {
    if (this.#memory) return 'memory';
    const m = this.#p.matrices[String(dataset)];
    if (m === undefined || !Number.isSafeInteger(points) || points < 0 || !(positions instanceof Float32Array) || positions.length !== points * 3) return 'invalid';
    const voxels = this.#voxels!;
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
      if (voxels.add(x, y, z, 0, 0, 0) === 'voxelMemory') {
        this.#fail();
        return 'memory';
      }
    }
    return 'ok';
  }

  /** 代表点を得てセルへ並べる。表が上限に達していれば memory、代表点が上限を超えれば tooMany。 */
  finish(pointsMax: number = PHYSICS_POINTS_MAX): IndexFinishResult {
    const voxels = this.#voxels;
    if (voxels === null) return { ok: false, reason: 'memory' };
    this.#voxels = null;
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
    return { ok: true, index: { grid: this.#grid, cellStart: sorted.cellStart, positions: sorted.positions, points: this.#points } };
  }
}

// worker の中の索引の構築(詳細設計 §65.4.2)。タイルごとに箱で切る・v で間引く・粗いセルへ並べる。three も Angular も知らない。
// 点ごとに l → サイト(行列 S と nodeMin を倍精度で合わせる)→ I とし、タイルの外の点、範囲(広げた有向の箱)の外の点、スペースクリアの立体の中の点(hiddenByShapes。§62.6 と同じ順と式)を捨て、
// 残りをタイルの溜め先へ足す。points はタイルごとの VoxelAccumulator(色は 0)、bitmap はタイルのセルごとの数えの配列(1 B/ボクセル・255 で飽和)。
// 溜め先は tileBegin で作り tileEnd で片付ける(points は代表点を全体の並びへ、bitmap はビットのブロックを索引の bits の末尾へ足す)。finish で全体を締める。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Box3, Vec3 } from '../../shared/node-box.ts';
import { Q_SCALE, REPRESENTATIVE_CHUNK_POINTS, VoxelAccumulator, quantize } from '../mesh/mesh-voxel.ts';
import { type HideShape, hiddenByShapes } from '../view/hide-volume.ts';
import { PHYSICS_POINTS_MAX } from './physics-constants.ts';
import { type IndexGrid, blockWords, indexGrid, indexRange, insideOrientedBox, rangeVoxels, sortIntoCells, voxelsPerCell } from './occupancy-index.ts';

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
  /** 構築の途中の表の上限(バイト。タイル 1 つ分の、points は間引きの表、bitmap は数えの配列の合計)。 */
  readonly tableLimitBytes: number;
  /** 代表点の数の上限(points。超えれば tooMany。既定 PHYSICS_POINTS_MAX)。 */
  readonly pointsMax?: number;
  /** 索引のバイト数の上限(bitmap の bits + cellBlock。超えれば tooLarge。既定 PHYSICS_INDEX_MAX_BYTES)。 */
  readonly indexBytesLimit?: number;
}

/** worker が受けるタイル(詳細設計 §65.4.2)。lo はタイルの最小の角のボクセルの番号の 3 つ組、size は一辺のボクセルの数。各軸の番号の半開区間 [lo, lo + size) を受け持つ。 */
export interface PhysicsTileSpec {
  readonly index: number;
  readonly lo: readonly [number, number, number];
  readonly size: number;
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

export type IndexTileBeginResult = 'ok' | 'invalid';
export type IndexAddResult = 'ok' | 'memory' | 'invalid';
export type IndexTileEndResult = 'ok' | 'invalid' | 'memory' | 'tooMany' | 'tooLarge';
export type IndexFinishResult = { readonly ok: true; readonly index: BuiltIndex } | { readonly ok: false; readonly reason: 'invalid' | 'tooLarge' };

/** 数えの飽和の値(occupancyMin の上限 100 より大きいので、飽和しても判定は変わらない)。 */
const COUNT_SATURATE = 255;

/** 伸ばせる ArrayBuffer(lib の es2024 の型を持たないので、使う口だけを書く)。 */
interface ResizableBuffer extends ArrayBuffer {
  resize(byteLength: number): void;
}
type ResizableBufferConstructor = new (byteLength: number, options: { readonly maxByteLength: number }) => ResizableBuffer;

/**
 * 索引の bits を置く語の列(詳細設計 §65.4.2)。伸ばせる ArrayBuffer(maxByteLength は上限)に置き、足す分だけ resize で伸ばす(写し直さない)。
 * 伸ばせる ArrayBuffer を作れない実行環境では、倍に広げて写す配列にする。
 */
class GrowableWords {
  readonly #maxWords: number;
  #buffer: ArrayBuffer | null = null;
  #resizable = false;
  #words = new Uint32Array(0);
  #length = 0;

  constructor(maxBytes: number) {
    this.#maxWords = Math.max(0, Math.floor(maxBytes / 4));
  }

  get length(): number {
    return this.#length;
  }

  /** 末尾へ n 語を足せるよう伸ばす(上限を超えるなら偽)。足した語の先頭の番号は length。 */
  grow(n: number): boolean {
    const need = this.#length + n;
    if (need > this.#maxWords) return false;
    if (this.#buffer === null) this.#create(need);
    else if (this.#resizable) {
      (this.#buffer as ResizableBuffer).resize(need * 4);
      this.#words = new Uint32Array(this.#buffer, 0, need);
    } else if (need > this.#words.length) {
      const next = new Uint32Array(Math.min(this.#maxWords, Math.max(need, this.#words.length * 2)));
      next.set(this.#words.subarray(0, this.#length));
      this.#buffer = next.buffer;
      this.#words = next;
    }
    this.#length = need;
    return true;
  }

  #create(need: number): void {
    try {
      const buffer = new (ArrayBuffer as unknown as ResizableBufferConstructor)(need * 4, { maxByteLength: this.#maxWords * 4 });
      if ((buffer as { readonly resizable?: boolean }).resizable === true) {
        this.#buffer = buffer;
        this.#resizable = true;
        this.#words = new Uint32Array(buffer, 0, need);
        return;
      }
    } catch {
      // 伸ばせる ArrayBuffer を作れない(上限の予約に失敗した)ときは倍に広げる配列にする。
    }
    this.#words = new Uint32Array(need);
    this.#buffer = this.#words.buffer;
  }

  /** 今の語の列(長さ length の view)。 */
  view(): Uint32Array {
    return this.#buffer === null ? new Uint32Array(0) : new Uint32Array(this.#buffer, 0, this.#length);
  }
}

/**
 * bitmap の索引の配列(詳細設計 §65.4.2)。cellBlock(−1 で埋める)と bits を begin で用意し、タイルの終わりにブロックを末尾へ足す。
 * finish でブロックの番号をセルの番号の順に振り直し、bits のブロックをその場で巡回の置換で並べ替える。
 */
export class BitmapBlocks {
  readonly #cellBlock: Int32Array;
  readonly #w: number;
  readonly #limitBytes: number;
  readonly #bits: GrowableWords;
  #blocks = 0;
  #count = 0;

  /** cells はセルの数、w は 1 ブロックの語数、limitBytes は bits + cellBlock のバイト数の上限。 */
  constructor(cells: number, w: number, limitBytes: number) {
    this.#cellBlock = new Int32Array(cells).fill(-1);
    this.#w = w;
    this.#limitBytes = limitBytes;
    this.#bits = new GrowableWords(limitBytes - cells * 4);
  }

  /** bits + cellBlock のバイト数が上限の中か。 */
  get fits(): boolean {
    return this.#cellBlock.length * 4 + this.#blocks * this.#w * 4 <= this.#limitBytes;
  }

  /** セル c のブロックを末尾へ足す(words は w 語・立っているビットの数 set)。上限を超えるなら偽(tooLarge)。 */
  append(c: number, words: Uint32Array, set: number): boolean {
    const at = this.#bits.length;
    if (!this.#bits.grow(this.#w)) return false;
    this.#bits.view().set(words, at);
    this.#cellBlock[c] = this.#blocks++;
    this.#count += set;
    return true;
  }

  /** ブロックの番号をセルの番号の順に振り直して並べ替えた配列。 */
  finish(): { readonly cellBlock: Int32Array; readonly bits: Uint32Array; readonly count: number } {
    const cellBlock = this.#cellBlock;
    const bits = this.#bits.view();
    const w = this.#w;
    const blocks = this.#blocks;
    // 振り直し: to[足した順の番号] = セルの番号の順の番号。
    const to = new Int32Array(blocks);
    let next = 0;
    for (let c = 0; c < cellBlock.length; c++) {
      const b = cellBlock[c]!;
      if (b < 0) continue;
      to[b] = next;
      cellBlock[c] = next++;
    }
    // 巡回の置換: ブロック b を位置 to[b] へ移す。印は済んだブロックの to を −1 にして持つ(一時の量はブロック 1 つ分 × 2)。
    let carry = new Uint32Array(w);
    let spare = new Uint32Array(w);
    for (let start = 0; start < blocks; start++) {
      if (to[start]! < 0 || to[start] === start) {
        to[start] = -1;
        continue;
      }
      carry.set(bits.subarray(start * w, start * w + w));
      let cur = start;
      for (;;) {
        const dest = to[cur]!;
        to[cur] = -1;
        if (dest === start) {
          bits.set(carry, dest * w);
          break;
        }
        spare.set(bits.subarray(dest * w, dest * w + w));
        bits.set(carry, dest * w);
        [carry, spare] = [spare, carry];
        cur = dest;
      }
    }
    return { cellBlock, bits, count: this.#count };
  }
}

/**
 * タイル 1 つ分のビットマップの溜め先(詳細設計 §65.4.2)。セルの番号 → 数えの配列(m³ の Uint8Array)を、セルに最初の点が来たときに確保する。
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
   * 数えが occupancyMin 以上のボクセルのビットを立てたブロックを、確保したセルの番号の昇順に out の末尾へ足す(立つビットが無いセルは足さない)。
   * bits + cellBlock のバイト数が上限を超えれば tooLarge。数えの配列はどちらでも手放す。
   */
  flushInto(occupancyMin: number, out: BitmapBlocks): 'ok' | 'tooLarge' {
    const words = new Uint32Array(blockWords(this.#m));
    const order = [...this.#counts.keys()].sort((a, b) => a - b);
    let result: 'ok' | 'tooLarge' = 'ok';
    for (const c of order) {
      const counts = this.#counts.get(c)!;
      this.#counts.delete(c);
      words.fill(0);
      let set = 0;
      for (let q = 0; q < counts.length; q++) {
        if (counts[q]! < occupancyMin) continue;
        words[q >>> 5]! |= 1 << (q & 31);
        set++;
      }
      if (set > 0 && !out.append(c, words, set)) {
        result = 'tooLarge';
        break;
      }
    }
    this.#counts.clear();
    this.#bytes = 0;
    return result === 'ok' && !out.fits ? 'tooLarge' : result;
  }
}

/** 開いているタイルの溜め先。 */
type TileStore = { readonly kind: 'points'; readonly voxels: VoxelAccumulator } | { readonly kind: 'bitmap'; readonly cells: BitmapAccumulator };
interface OpenTile {
  readonly lo: readonly [number, number, number];
  readonly hi: readonly [number, number, number];
  readonly store: TileStore;
  /** 溜め先が上限に達した(以後の node を捨て、tileEnd で memory を返す)。 */
  memory: boolean;
}

const isVoxelIndex = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

export class IndexBuilder {
  readonly #p: IndexBuildParams;
  readonly #grid: IndexGrid;
  readonly #rangeMin: Vec3;
  /** 範囲の外接箱を覆う各軸のボクセルの数(タイルの内外の番号を端へ寄せる範囲)。 */
  readonly #voxels: Vec3;
  /** points のボクセルの番号の式(VoxelAccumulator と同じ 0.1 mm の整数)。 */
  readonly #qStep: number;
  readonly #qOrigin: Vec3;
  readonly #blocks: BitmapBlocks | null;
  #tile: OpenTile | null = null;
  #points = 0;
  /** points: タイルの終わりに足した代表点の並びとその数。 */
  #reps: Float32Array[] = [];
  #repCount = 0;

  /** v が正でない・bitmap でセルの一辺が v の整数倍でないなど作れない条件は RangeError。 */
  constructor(params: IndexBuildParams) {
    if (!(params.voxel > 0) || !Number.isSafeInteger(params.occupancyMin) || params.occupancyMin < 1 || (params.mode !== 'points' && params.mode !== 'bitmap')) throw new RangeError('索引の条件が正しくない');
    this.#p = params;
    const range: Box3 = indexRange(params.box, params.margin);
    this.#grid = indexGrid(range, params.cell);
    this.#rangeMin = range.min;
    this.#voxels = rangeVoxels(range, params.voxel);
    this.#qStep = Math.round(params.voxel * Q_SCALE);
    this.#qOrigin = [quantize(range.min[0]), quantize(range.min[1]), quantize(range.min[2])];
    if (params.mode === 'bitmap') {
      const m = voxelsPerCell(this.#grid.cell, params.voxel);
      if (m === null) throw new RangeError('セルの一辺が v の整数倍でない');
      const g = this.#grid;
      this.#blocks = new BitmapBlocks(g.nx * g.ny * g.nz, blockWords(m), params.indexBytesLimit ?? PHYSICS_INDEX_MAX_BYTES);
    } else {
      this.#blocks = null;
    }
  }

  /** 開いているタイルの溜め先が上限に達したか。 */
  get memory(): boolean {
    return this.#tile?.memory ?? false;
  }

  /** タイルを開いて溜め先を作る。開いている間・形の合わないタイルは invalid。 */
  tileBegin(tile: PhysicsTileSpec): IndexTileBeginResult {
    if (this.#tile !== null || typeof tile !== 'object' || tile === null || !Array.isArray(tile.lo) || tile.lo.length !== 3 || !tile.lo.every(isVoxelIndex) || !Number.isSafeInteger(tile.size) || tile.size < 1) return 'invalid';
    const lo: [number, number, number] = [tile.lo[0], tile.lo[1], tile.lo[2]];
    const p = this.#p;
    let store: TileStore;
    let memory = false;
    if (p.mode === 'bitmap') {
      store = { kind: 'bitmap', cells: new BitmapAccumulator(this.#grid, p.voxel, p.tableLimitBytes) };
    } else {
      const voxels = new VoxelAccumulator(p.voxel, this.#rangeMin, p.tableLimitBytes);
      store = { kind: 'points', voxels };
      memory = voxels.failed;
    }
    this.#tile = { lo, hi: [lo[0] + tile.size, lo[1] + tile.size, lo[2] + tile.size], store, memory };
    return 'ok';
  }

  /** その軸のボクセルの番号(方式の溜め先と同じ式。外接箱を覆う番号の範囲へ端を寄せる)。 */
  #voxelOf(axis: number, v: number): number {
    const k = this.#p.mode === 'points' ? Math.floor((quantize(v) - this.#qOrigin[axis]!) / this.#qStep) : Math.floor((v - this.#rangeMin[axis]!) / this.#p.voxel);
    const n = this.#voxels[axis]!;
    return k < 0 ? 0 : k >= n ? n - 1 : k;
  }

  #inTile(tile: OpenTile, x: number, y: number, z: number): boolean {
    const gx = this.#voxelOf(0, x);
    if (gx < tile.lo[0] || gx >= tile.hi[0]) return false;
    const gy = this.#voxelOf(1, y);
    if (gy < tile.lo[1] || gy >= tile.hi[1]) return false;
    const gz = this.#voxelOf(2, z);
    return gz >= tile.lo[2] && gz < tile.hi[2];
  }

  /**
   * 1 ノードの点を開いているタイルの溜め先へ足す。タイルを開いていない・行列の無いデータセット・形の合わない配列は invalid、
   * 溜め先が上限に達したら memory(そのタイルの以後の点は足さない)。
   */
  addNode(dataset: number, nodeMin: Vec3, positions: Float32Array, points: number): IndexAddResult {
    const tile = this.#tile;
    if (tile === null) return 'invalid';
    const m = this.#p.matrices[String(dataset)];
    if (m === undefined || !Number.isSafeInteger(points) || points < 0 || !(positions instanceof Float32Array) || positions.length !== points * 3) return 'invalid';
    if (tile.memory) return 'memory';
    const store = tile.store;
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
      if (!this.#inTile(tile, x, y, z)) continue;
      if (!insideOrientedBox(box, margin, x, y, z)) continue;
      if (hide.length > 0 && hiddenByShapes(hide, [x + origin[0], y + origin[1], z + origin[2]])) continue;
      this.#points++;
      const full = store.kind === 'points' ? store.voxels.add(x, y, z, 0, 0, 0) === 'voxelMemory' : store.cells.add(x, y, z) === 'memory';
      if (full) {
        tile.memory = true;
        return 'memory';
      }
    }
    return 'ok';
  }

  /**
   * タイルを閉じて溜め先を片付ける。開いていなければ invalid、溜め先が上限に達していれば memory。
   * points は代表点を全体の並びへ足し、合計が pointsMax を超えれば tooMany。bitmap はブロックを bits の末尾へ足し、bits + cellBlock が上限を超えれば tooLarge。
   */
  tileEnd(): IndexTileEndResult {
    const tile = this.#tile;
    if (tile === null) return 'invalid';
    this.#tile = null;
    if (tile.memory) return 'memory';
    const store = tile.store;
    if (store.kind === 'bitmap') return store.cells.flushInto(this.#p.occupancyMin, this.#blocks!);
    const chunks = store.voxels.finish(REPRESENTATIVE_CHUNK_POINTS, this.#p.occupancyMin);
    for (const c of chunks) {
      this.#repCount += c.count;
      this.#reps.push(c.positions);
    }
    return this.#repCount > (this.#p.pointsMax ?? PHYSICS_POINTS_MAX) ? 'tooMany' : 'ok';
  }

  /**
   * 索引の配列を作る。タイルを開いている間は invalid。points は全体の代表点をセルの番号で数え上げの並べ替えをし、
   * bitmap はブロックをセルの番号の順に並べ替える(bits + cellBlock が上限を超えれば tooLarge)。
   */
  finish(): IndexFinishResult {
    if (this.#tile !== null) return { ok: false, reason: 'invalid' };
    const blocks = this.#blocks;
    if (blocks !== null) {
      if (!blocks.fits) return { ok: false, reason: 'tooLarge' };
      const r = blocks.finish();
      return { ok: true, index: { kind: 'bitmap', grid: this.#grid, cellBlock: r.cellBlock, bits: r.bits, count: r.count, points: this.#points } };
    }
    const n = this.#repCount;
    const all = new Float32Array(n * 3);
    let at = 0;
    for (const c of this.#reps) {
      all.set(c, at);
      at += c.length;
    }
    // 継いだら塊を手放す(並べ替えの一時は positions の写しがもう 1 本)。
    this.#reps = [];
    const sorted = sortIntoCells(this.#grid, all);
    return { ok: true, index: { kind: 'points', grid: this.#grid, cellStart: sorted.cellStart, positions: sorted.positions, count: n, points: this.#points } };
  }
}

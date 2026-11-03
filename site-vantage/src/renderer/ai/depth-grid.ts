// 奥行きの格子と見えの分類(詳細設計 §15.7.2、機能設計 §14.9.3)。ラベルの worker の中で使う純粋な計算で、Angular と worker の口を知らない。
// 点は計算の原点 O からの単精度の位置で受け、パノラマの位置 p(O からの倍精度)と向き q で局所の方向 v = R(q)⁻¹ (x − p) にする。
// 奥行きの格子は 2,048 × 1,024、切り出しの格子は 4,096 × 2,048 の正距円筒(どちらも equirectPosition の床)。
import { createBitGrid, getBit, setBit, type BitGrid } from '../../shared/bit-grid.ts';
import { DEPTH_GRID_HEIGHT, DEPTH_GRID_WIDTH, EQUIRECT_HEIGHT, EQUIRECT_WIDTH, equirectPosition, rotateByQuat, wrapEquirectPixel, type Quat, type Vec3 } from '../../shared/pano-geometry.ts';

/** 機器と三脚の点を外す近すぎの距離(m。仮置き。詳細設計 §15.12)。 */
export const NEAR_LIMIT_M = 0.5;
/** 近傍の点の数の和がこれ未満なら不明。 */
export const MIN_NEIGHBOR_POINTS = 3;
/** 奥行きの幅の下限(mm)と、near に掛ける割合の逆数(5%)。 */
export const SPREAD_MIN_MM = 300;
const SPREAD_DIVISOR = 20;
/** 隠れの余裕の下限(mm)と、d に掛ける割合の逆数(1%)。 */
export const HIDDEN_MIN_MM = 100;
const HIDDEN_DIVISOR = 100;
/** dmin・near の上限(Uint16)。点の無い格子の near もこの値。 */
export const DEPTH_MAX_MM = 0xffff;
/** 点の数の頭打ち(Uint8)。 */
const COUNT_MAX = 0xff;

export const DEPTH_CELLS = DEPTH_GRID_WIDTH * DEPTH_GRID_HEIGHT;
/** 奥行きの格子 1 枚のバイト数(dmin・点の数・near・unknown)。 */
export const DEPTH_GRID_BYTES = DEPTH_CELLS * 2 + DEPTH_CELLS + DEPTH_CELLS * 2 + DEPTH_CELLS / 8;

/** 見えの分類。 */
export const VIS_UNKNOWN = 0;
export const VIS_HIDDEN = 1;
export const VIS_HIT = 2;
export const VIS_MISS = 3;
export type Visibility = typeof VIS_UNKNOWN | typeof VIS_HIDDEN | typeof VIS_HIT | typeof VIS_MISS;

/** 分類に要る格子の値(作業のファイルに残すのはこの 2 つ)。 */
export interface DepthCells {
  /** 近傍の dmin の最小(mm、Uint16)。 */
  readonly near: Uint16Array;
  /** 近傍の点が足りない、または奥行きの幅が広い格子(1 ビット)。 */
  readonly unknown: BitGrid;
}

/** 四元数の逆(共役を長さの 2 乗で割る)。長さ 0 なら恒等。 */
export function inverseQuat(q: Quat): Quat {
  const n = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3];
  if (!(n > 0)) return [1, 0, 0, 0];
  // 単位でない四元数は rotateByQuat が回転にならないので、正規化した共役にする。
  const s = 1 / Math.sqrt(n);
  return [q[0] * s, -q[1] * s, -q[2] * s, -q[3] * s];
}

/**
 * 1 枚のパノラマの写し。project が真のとき d・depthCell・cutX・cutY に結果を置く(点ごとに配列を作らない)。
 * position は O からの相対(倍精度)。
 */
export class Projector {
  readonly #px: number;
  readonly #py: number;
  readonly #pz: number;
  readonly #inverse: Quat;
  readonly radius: number;
  /** 距離(m)。 */
  d = 0;
  /** 奥行きの格子の番号(y × 2,048 + x)。 */
  depthCell = 0;
  /** 切り出しの格子の画素。 */
  cutX = 0;
  cutY = 0;

  constructor(position: Vec3, quaternion: Quat, radius: number) {
    this.#px = position[0];
    this.#py = position[1];
    this.#pz = position[2];
    this.#inverse = inverseQuat(quaternion);
    this.radius = radius;
  }

  /** 点 (x, y, z)(O からの相対)を写す。0.5 m 未満と r より遠い点は偽。 */
  project(x: number, y: number, z: number): boolean {
    const v = rotateByQuat(this.#inverse, [x - this.#px, y - this.#py, z - this.#pz]);
    const d = Math.hypot(v[0], v[1], v[2]);
    if (!(d >= NEAR_LIMIT_M && d <= this.radius)) return false;
    const [ex, ey] = equirectPosition(DEPTH_GRID_WIDTH, DEPTH_GRID_HEIGHT, v);
    const gx = Math.min(DEPTH_GRID_WIDTH - 1, Math.floor(ex));
    const gy = Math.min(DEPTH_GRID_HEIGHT - 1, Math.floor(ey));
    this.d = d;
    this.depthCell = gy * DEPTH_GRID_WIDTH + gx;
    // 切り出しの格子は奥行きの格子のちょうど 2 倍なので、equirectPosition(4,096, 2,048, v) は位置の 2 倍と等しい(2 倍は丸めを生まない)。
    this.cutX = Math.min(EQUIRECT_WIDTH - 1, Math.floor(ex * 2));
    this.cutY = Math.min(EQUIRECT_HEIGHT - 1, Math.floor(ey * 2));
    return true;
  }
}

/** 奥行きの格子 1 枚。add で点を足し、finish で near と unknown を求める。 */
export class DepthGrid implements DepthCells {
  readonly dmin = new Uint16Array(DEPTH_CELLS).fill(DEPTH_MAX_MM);
  readonly count = new Uint8Array(DEPTH_CELLS);
  readonly near = new Uint16Array(DEPTH_CELLS);
  readonly unknown: BitGrid = createBitGrid(DEPTH_GRID_WIDTH, DEPTH_GRID_HEIGHT);

  /** 距離 d(m)の点を格子 cell に足す。dmin は mm の整数(65,535 で頭打ち)、点の数は 255 で頭打ち。 */
  add(cell: number, d: number): void {
    const mm = Math.min(DEPTH_MAX_MM, Math.round(d * 1000));
    if (mm < this.dmin[cell]!) this.dmin[cell] = mm;
    if (this.count[cell]! < COUNT_MAX) this.count[cell] = this.count[cell]! + 1;
  }

  /** 格子ごとに 3 × 3 の近傍(横は輪、上下の端は wrapEquirectPixel)から near と unknown を求める。 */
  finish(): void {
    const W = DEPTH_GRID_WIDTH;
    const H = DEPTH_GRID_HEIGHT;
    const neighbors = new Int32Array(9);
    for (let y = 0; y < H; y++) {
      const edgeRow = y === 0 || y === H - 1;
      for (let x = 0; x < W; x++) {
        if (edgeRow) {
          let k = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const [nx, ny] = wrapEquirectPixel(W, H, x + dx, y + dy);
              neighbors[k++] = ny * W + nx;
            }
          }
        } else {
          const xl = x === 0 ? W - 1 : x - 1;
          const xr = x === W - 1 ? 0 : x + 1;
          let k = 0;
          for (let ny = y - 1; ny <= y + 1; ny++) {
            const row = ny * W;
            neighbors[k++] = row + xl;
            neighbors[k++] = row + x;
            neighbors[k++] = row + xr;
          }
        }
        this.#settle(y * W + x, neighbors);
      }
    }
  }

  #settle(cell: number, neighbors: Int32Array): void {
    let sum = 0;
    let lo = DEPTH_MAX_MM;
    let hi = 0;
    for (let k = 0; k < 9; k++) {
      const n = neighbors[k]!;
      const c = this.count[n]!;
      if (c === 0) continue;
      sum += c;
      const m = this.dmin[n]!;
      if (m < lo) lo = m;
      if (m > hi) hi = m;
    }
    this.near[cell] = lo;
    const unknown = sum < MIN_NEIGHBOR_POINTS || hi - lo > Math.max(SPREAD_MIN_MM, lo / SPREAD_DIVISOR);
    if (unknown) setBit(this.unknown, cell % DEPTH_GRID_WIDTH, Math.floor(cell / DEPTH_GRID_WIDTH));
  }
}

/** 格子 cell の unknown のビット。 */
export function isUnknownCell(cells: DepthCells, cell: number): boolean {
  return getBit(cells.unknown, cell % DEPTH_GRID_WIDTH, Math.floor(cell / DEPTH_GRID_WIDTH));
}

/**
 * 見えの分類(機能設計 §14.9.3 の表の順)。unknown → 不明、d > near + max(0.1 m, d × 1%) → 隠れた、onEdge → 不明、inMask → 当たり、他 → 当たらない。
 * 1 回目と 2 回目は同じこの関数を使う。d は m。
 */
export function classify(cells: DepthCells, cell: number, d: number, inMask: boolean, onEdge: boolean): Visibility {
  if (isUnknownCell(cells, cell)) return VIS_UNKNOWN;
  const dmm = d * 1000;
  if (dmm > cells.near[cell]! + Math.max(HIDDEN_MIN_MM, dmm / HIDDEN_DIVISOR)) return VIS_HIDDEN;
  if (onEdge) return VIS_UNKNOWN;
  return inMask ? VIS_HIT : VIS_MISS;
}

/** 写した点の分類(切り出しの和と縁の格子を引く)。 */
export function classifyProjected(cells: DepthCells, projector: Projector, union: BitGrid, edge: BitGrid): Visibility {
  return classify(cells, projector.depthCell, projector.d, getBit(union, projector.cutX, projector.cutY), getBit(edge, projector.cutX, projector.cutY));
}

/** O からの相対の位置の列(x, y, z の繰り返し)を格子に足す。写した点の数を返す。 */
export function addPositions(grid: DepthGrid, projector: Projector, positions: Float32Array): number {
  let n = 0;
  for (let i = 0; i + 2 < positions.length; i += 3) {
    if (!projector.project(positions[i]!, positions[i + 1]!, positions[i + 2]!)) continue;
    grid.add(projector.depthCell, projector.d);
    n++;
  }
  return n;
}

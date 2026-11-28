// パノラマの格子の画素 ↔ サイトの軸の方向の式、3 × 3 の近傍、視野 110° の 6 面の方向(詳細設計 §17.1.3・§17.7.5、機能設計 §16.4.3)。
// 格子は 2,048 × 1,024 で中心はパノラマの位置。列 j の方位はサイトの +X から +Y へ回る向きで (j + 0.5) ÷ 2,048 × 360° − 180°、
// 行 i の仰角は 90° − (i + 0.5) ÷ 1,024 × 180°。画素は (i, j) = (行, 列)。renderer の worker・main の worker thread・推論の部品(mesh/grid.py)が同じ式を使う。
import { wideFaceDirection } from './pano-geometry.ts';
import type { Vec3 } from './node-box.ts';

export const GRID_WIDTH = 2048;
export const GRID_HEIGHT = 1024;
export const GRID_PIXELS = GRID_WIDTH * GRID_HEIGHT;
/** 見比べの面の一辺(画素)。 */
export const MESH_FACE_PIXELS = 1008;

const DEG = Math.PI / 180;

/** 方位(度、(−180, 180])と仰角(度)→ 単位方向。 */
export function azElDirection(azDeg: number, elDeg: number): Vec3 {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  const c = Math.cos(el);
  return [c * Math.cos(az), c * Math.sin(az), Math.sin(el)];
}

/** 格子の連続の位置 (y, x)(左上が原点、画素 i の中心は i + 0.5)→ 単位方向。 */
export function gridPositionDirection(y: number, x: number): Vec3 {
  return azElDirection((x / GRID_WIDTH) * 360 - 180, 90 - (y / GRID_HEIGHT) * 180);
}

/** 画素 (i, j) の中心の方向。 */
export const gridDirection = (i: number, j: number): Vec3 => gridPositionDirection(i + 0.5, j + 0.5);

/** 方向(正規化しなくてよい。長さ 0 は除く)→ 格子の連続の位置 [y, x]。x は [0, 2,048) にそろえる。 */
export function gridPosition(d: Vec3): readonly [number, number] {
  const az = Math.atan2(d[1], d[0]) / DEG;
  const el = Math.atan2(d[2], Math.hypot(d[0], d[1])) / DEG;
  let x = ((az + 180) / 360) * GRID_WIDTH;
  if (x >= GRID_WIDTH) x -= GRID_WIDTH;
  if (x < 0) x += GRID_WIDTH;
  return [((90 - el) / 180) * GRID_HEIGHT, x];
}

/** 方向 → 画素 [i, j]。列は輪(2,048 は 0)、行は 0〜1,023 に収める。 */
export function gridPixel(d: Vec3): readonly [number, number] {
  const [y, x] = gridPosition(d);
  const i = Math.min(GRID_HEIGHT - 1, Math.max(0, Math.floor(y)));
  const j = Math.floor(x) % GRID_WIDTH;
  return [i, j];
}

/** 格子の外の画素を中へ引く: 横は輪、上下の端の外は行を折り返して経度を半周ずらす。 */
export function wrapGridPixel(i: number, j: number): readonly [number, number] {
  let row = i;
  let col = j;
  if (row < 0) {
    row = -1 - row;
    col += GRID_WIDTH / 2;
  } else if (row >= GRID_HEIGHT) {
    row = 2 * GRID_HEIGHT - 1 - row;
    col += GRID_WIDTH / 2;
  }
  col %= GRID_WIDTH;
  if (col < 0) col += GRID_WIDTH;
  return [row, col];
}

/** 3 × 3 の近傍(自分を含む 9 画素)。上の行から左→右の順。 */
export function gridNeighbors(i: number, j: number): (readonly [number, number])[] {
  const out: (readonly [number, number])[] = [];
  for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) out.push(wrapGridPixel(i + di, j + dj));
  return out;
}

/** 格子の画素の番号(行優先)。 */
export const gridIndex = (i: number, j: number): number => i * GRID_WIDTH + j;

/** 視野 110° の面 face の位置 (a, b)(a が横・b が縦の連続の座標)のサイトの軸の方向。パノラマの向きを当てない。 */
export const meshFaceDirection = (face: number, a: number, b: number): Vec3 => wideFaceDirection(MESH_FACE_PIXELS, face, a, b);

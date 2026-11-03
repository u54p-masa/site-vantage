// タイル化メッシュの格子(詳細設計 §19.2.1、機能設計 §18.2.2)。範囲の局所の座標 R とサイト座標の行き来、格子(列と行・芯・広げた範囲)、
// 名前の付け方と読み、蛇行の順、点の属するタイル tileAt、出力の原点 outputOrigin を持つ。main・renderer・試験ベクトル(inference/tests/vectors/tile-grid.json)で
// Python の試験の側の格子(inference/tests/tile_grid.py)と同じ式を使う。shared は Node も electron も import しない。
import type { Vec3 } from './node-box.ts';

/** 広げた範囲の上下(m)。 */
export const TILE_RANGE_VERTICAL = 1;
/** 出力の原点の丸め(m。0.1 mm)。 */
export const TILE_ORIGIN_STEP = 1e-4;

/** 範囲のフレーム。center は R の原点のサイト座標(底面の中心)、yaw は鉛直の軸の周りの角(ラジアン)。 */
export interface TileFrame {
  readonly center: Vec3;
  readonly yaw: number;
}

/** R の軸にそろった箱。 */
export interface TileBox {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface GridTile {
  readonly name: string;
  readonly col: number;
  readonly row: number;
  /** 芯(R)。X・Y は下の端を含み上の端を含まない(最後の列と行だけ上の端を含む)。Z は [0, H]。 */
  readonly core: TileBox;
  /** 広げた範囲(R)。芯を水平へ重なりの幅、上下へ 1 m 広げた箱。 */
  readonly range: TileBox;
}

export interface TileGrid {
  /** 範囲の W・D・H(m)。 */
  readonly size: Vec3;
  readonly tileSize: number;
  readonly overlap: number;
  readonly cols: number;
  readonly rows: number;
  /** 格子の行優先の順(row 0 の col 0, 1, …、row 1 の …)。 */
  readonly tiles: readonly GridTile[];
}

// ---- 座標の行き来 ----

/** サイト座標 → R(鉛直の軸の周りに −yaw 回して c を引く)。 */
export function siteToTile(p: Vec3, frame: TileFrame): Vec3 {
  const dx = p[0] - frame.center[0];
  const dy = p[1] - frame.center[1];
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  return [c * dx + s * dy, -s * dx + c * dy, p[2] - frame.center[2]];
}

/** R → サイト座標(yaw 回して c を足す)。 */
export function tileToSite(p: Vec3, frame: TileFrame): Vec3 {
  const c = Math.cos(frame.yaw);
  const s = Math.sin(frame.yaw);
  return [c * p[0] - s * p[1] + frame.center[0], s * p[0] + c * p[1] + frame.center[1], p[2] + frame.center[2]];
}

// ---- 格子 ----

/** 辺の長さ ÷ s の切り上げ(ちょうど倍なら増やさない)。1 以上。 */
export function tileCount(length: number, tileSize: number): number {
  return Math.max(1, Math.ceil(length / tileSize));
}

/** 列 i の芯の下の端と上の端。 */
function coreSpan(i: number, length: number, tileSize: number): readonly [number, number] {
  // 式と演算の順は inference/tests/tile_grid.py と同じ(倍精度で同じ値にする)。
  return [-length / 2 + i * tileSize, Math.min(-length / 2 + (i + 1) * tileSize, length / 2)];
}

/** 列と行の芯。 */
export function tileCore(size: Vec3, tileSize: number, col: number, row: number): TileBox {
  const [x0, x1] = coreSpan(col, size[0], tileSize);
  const [y0, y1] = coreSpan(row, size[1], tileSize);
  return { min: [x0, y0, 0], max: [x1, y1, size[2]] };
}

/** 芯から広げた範囲。 */
export function tileRange(core: TileBox, overlap: number): TileBox {
  return {
    min: [core.min[0] - overlap, core.min[1] - overlap, core.min[2] - TILE_RANGE_VERTICAL],
    max: [core.max[0] + overlap, core.max[1] + overlap, core.max[2] + TILE_RANGE_VERTICAL],
  };
}

/** 範囲 W・D・H を s で区切った格子。 */
export function buildTileGrid(size: Vec3, tileSize: number, overlap: number): TileGrid {
  const cols = tileCount(size[0], tileSize);
  const rows = tileCount(size[1], tileSize);
  const tiles: GridTile[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const core = tileCore(size, tileSize, col, row);
      tiles.push({ name: tileName(col, row), col, row, core, range: tileRange(core, overlap) });
    }
  }
  return { size, tileSize, overlap, cols, rows, tiles };
}

// ---- 名前 ----

/** 列(0 から)の文字。0 → A、25 → Z、26 → AA(0 を持たない 26 進)。 */
export function columnLetters(col: number): string {
  let n = col + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** 列と行(どちらも 0 から)の名前。行は 1 から数える。 */
export const tileName = (col: number, row: number): string => `${columnLetters(col)}${row + 1}`;

// 列は 4 字まで、行は 6 桁まで。計画のタイルは 400 までなので、見出しに載る名前は推論の部品の検証(列 3 字・行 5 桁まで)に収まる。
const NAME_RE = /^([A-Z]{1,4})([1-9][0-9]{0,5})$/;

/** 名前 → 列と行(0 から)。大文字の列と 1 以上の行だけを受け、他は null。 */
export function parseTileName(v: unknown): { readonly col: number; readonly row: number } | null {
  if (typeof v !== 'string') return null;
  const m = NAME_RE.exec(v);
  if (m === null) return null;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

// ---- 蛇行の順 ----

/** 蛇行の順の列と行の列。行 1(row 0)は列の小さい順、行 2 は大きい順、と交互にする。 */
export function serpentineOrder(cols: number, rows: number): readonly { readonly col: number; readonly row: number }[] {
  const out: { col: number; row: number }[] = [];
  for (let row = 0; row < rows; row++) {
    for (let k = 0; k < cols; k++) out.push({ col: row % 2 === 0 ? k : cols - 1 - k, row });
  }
  return out;
}

// ---- 点の属するタイル ----

/** 1 つの軸の番号。⌊(v + L/2) ÷ s⌋ を 0〜count − 1 で頭打ちにする。境の上の点は大きい側に入る。 */
function axisIndex(v: number, length: number, tileSize: number, count: number): number {
  const i = Math.floor((v + length / 2) / tileSize);
  return Math.min(count - 1, Math.max(0, i));
}

/** R の点 (x, y) が属する芯の列と行。浮動小数の境の判定はこの式だけで行う。 */
export function tileAt(grid: Pick<TileGrid, 'size' | 'tileSize' | 'cols' | 'rows'>, x: number, y: number): { readonly col: number; readonly row: number } {
  return { col: axisIndex(x, grid.size[0], grid.tileSize, grid.cols), row: axisIndex(y, grid.size[1], grid.tileSize, grid.rows) };
}

// ---- 出力の原点 ----

/** 0.1 mm の整数への 0 から遠い側への四捨五入(sign(v) · ⌊|v · 10,000| + 0.5⌋。Python の quantize と同じ)。 */
export function quantizeOrigin(v: number): number {
  const scaled = v * 10_000;
  const q = Math.floor(Math.abs(scaled) + 0.5);
  return scaled < 0 ? (q === 0 ? 0 : -q) : q;
}

/** 0.1 mm の格子への丸め(整数 ÷ 10,000 の値)。 */
export const roundOrigin = (v: number): number => quantizeOrigin(v) / 10_000;

/** 出力の原点を 0.1 mm の整数で表したもの(ボクセルの代表の点から引く値)。芯の中心の各成分を丸める。 */
export function outputOriginUnits(core: TileBox): Vec3 {
  return [quantizeOrigin((core.min[0] + core.max[0]) / 2), quantizeOrigin((core.min[1] + core.max[1]) / 2), quantizeOrigin((core.min[2] + core.max[2]) / 2)];
}

/** 出力の原点 o_t: 芯の中心を 0.1 mm の格子へ丸めた R の点。 */
export function outputOrigin(core: TileBox): Vec3 {
  const q = outputOriginUnits(core);
  return [q[0] / 10_000, q[1] / 10_000, q[2] / 10_000];
}

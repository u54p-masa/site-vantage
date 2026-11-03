// プレートの正面向きの切り出し(詳細設計 §16.5.4、機能設計 §15.5.3)。パノラマの worker thread の中で動く。
// .nvr の最も深い段(正距円筒の横の画素が最も大きい段)の要るタイルだけを復号し、平らな面は c + u·e1 + v·e2、円筒は開いた格子
// (plate-frame.ts の planeGridPoint・cylinderGridPoint)の点の方向 R(q)⁻¹(X − p) を段の位置へ写して双線形で補う。
// 周りの見えはプレートの中心の方向を軸・ロール 0 の横 60°・640 × 480 の透視で、輪郭(平らな面は 4 隅、円筒は範囲の縁の 16 点)を添える。
// 画像は JPEG(品質 85・4:2:0)のバイト列で返し、作業の置き場へ書くのは main(plate-work.ts)。
import type { PlateShape, QuatTuple, Unreadable, Vec3Tuple } from '../../shared/plate-api.ts';
import { cylinderGridPoint, planeGridPoint } from '../../shared/plate-frame.ts';
import { cubePosition, equirectPosition, rotateByQuat, wrapCubePixel, wrapEquirectPixel, type Vec3 } from '../../shared/pano-geometry.ts';
import type { DecodedTile, JpegEncoder, TileDecoder } from './image-decode.ts';
import { deepestLevel, levelEntryIndex, type NvrArchive, type NvrFormat } from './nvr.ts';

/** 範囲を広げる倍率(15% の余白)。 */
export const CROP_MARGIN = 1.15;
/** 切り出しの長辺の上限と短辺の下限(画素)。 */
export const CROP_LONG_MAX = 1600;
export const CROP_SHORT_MIN = 32;
/** 見かけの画素がこれ未満なら far。 */
export const APPARENT_PX_MIN = 16;
/** 見る角がこれを超えれば oblique(度)。 */
export const VIEW_ANGLE_MAX_DEG = 70;
/** 要るタイルを調べる内側の点の間隔(画素)。 */
export const PROBE_STEP_PX = 16;
/** 周りの見えの大きさと横の視野。 */
export const CONTEXT_WIDTH = 640;
export const CONTEXT_HEIGHT = 480;
export const CONTEXT_FOV_DEG = 60;
/** 円筒の輪郭の点の数。 */
export const CYLINDER_OUTLINE_POINTS = 16;
/** 1 回の要求の中で持ち越す復号したタイルの数の上限(超えたら今の切り出しに要らないものを捨てる)。 */
const TILE_CACHE_MAX = 16;

const DEG = Math.PI / 180;
/** ceil の丸めの許し(1.15 × w / s がちょうど整数のときに浮動小数で 1 増えないため)。 */
const CEIL_EPS = 1e-9;
/** 読めない判定の境の許し。 */
const LIMIT_EPS = 1e-9;

/** 切り出しの 1 件(§16.5.5 の plateCrop の列の要素)。 */
export interface PlateCropItem {
  readonly cropId: string;
  readonly shape: PlateShape;
  /** パノラマの位置 p(サイト座標 m)。 */
  readonly panoPosition: Vec3Tuple;
  /** 局所 → サイトの回転 q([w, x, y, z])。 */
  readonly q: QuatTuple;
}

/** 切り出しの 1 件の結果。unreadable なら画像と輪郭は null。 */
export interface PlateCropResult {
  readonly cropId: string;
  readonly apparentPx: number;
  readonly viewAngleDeg: number;
  /** パノラマの位置からプレートの中心までの距離(m)。 */
  readonly distance: number;
  readonly unreadable: Unreadable | null;
  /** 切り出しの格子の大きさ(画素)。unreadable なら 0。 */
  readonly width: number;
  readonly height: number;
  /** 切り出しの JPEG。 */
  readonly crop: Uint8Array | null;
  /** 周りの見えの JPEG(640 × 480)。 */
  readonly context: Uint8Array | null;
  /** 周りの見えの上のプレートの輪郭(画素の整数 [列, 行])。平らな面は 4 点(左上から時計回り)、円筒は 16 点。 */
  readonly outline: readonly (readonly [number, number])[] | null;
}

export type PlateCropOutcome = { readonly ok: true; readonly crops: readonly PlateCropResult[] } | { readonly ok: false; readonly reason: 'panoCorrupt' | 'workFile' };

// ---- 小さなベクトル ----

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Vec3): Vec3 => {
  const l = len(a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** サイトの点 X をパノラマの局所の方向 R(q)⁻¹(X − p) にする(q は単位四元数)。 */
export function toLocalDirection(q: QuatTuple, p: Vec3Tuple, x: Vec3): Vec3 {
  return rotateByQuat([q[0], -q[1], -q[2], -q[3]], sub(x, p));
}

// ---- 大きさ ----

/** 格子の範囲の幅・高さ(m)と、格子の中心の面の上のずれ(円筒は範囲の中央を中心にする)。 */
export interface ShapeExtent {
  readonly w: number;
  readonly h: number;
  /** 格子の中心の u・v(平らな面は 0、円筒は tRange・ρ × phiRange の中央)。 */
  readonly u0: number;
  readonly v0: number;
}

export function shapeExtent(shape: PlateShape): ShapeExtent {
  if (shape.kind === 'plane') return { w: shape.w, h: shape.h, u0: 0, v0: 0 };
  const [t0, t1] = shape.tRange;
  const [p0, p1] = shape.phiRange;
  return { w: Math.abs(t1 - t0), h: shape.radius * Math.abs(p1 - p0), u0: (t0 + t1) / 2, v0: (shape.radius * (p0 + p1)) / 2 };
}

/** 見かけの画素・見る角・距離と、読めない理由(§16.5.4)。alpha は最も深い段の 1 画素の角(rad)。 */
export function apparentOf(shape: PlateShape, panoPosition: Vec3Tuple, alpha: number): { readonly apparentPx: number; readonly viewAngleDeg: number; readonly distance: number; readonly unreadable: Unreadable | null } {
  const toPano = sub(panoPosition, shape.center);
  const distance = len(toPano);
  const { w, h } = shapeExtent(shape);
  if (!(distance > 0)) return { apparentPx: 0, viewAngleDeg: 90, distance: 0, unreadable: 'oblique' };
  const apparentPx = Math.min(w, h) / (distance * alpha);
  const viewAngleDeg = Math.acos(Math.min(1, Math.abs(dot(shape.n, toPano)) / distance)) / DEG;
  // 境ちょうど(16.0 px・70.0°)が浮動小数の丸めで読めない側へ落ちないよう、比較に許しを持たせる。
  const unreadable: Unreadable | null = apparentPx < APPARENT_PX_MIN - LIMIT_EPS ? 'far' : viewAngleDeg > VIEW_ANGLE_MAX_DEG + LIMIT_EPS ? 'oblique' : null;
  return { apparentPx, viewAngleDeg, distance, unreadable };
}

/** 格子の大きさと、横・縦の 1 画素の長さ(m)。 */
export interface CropGrid {
  readonly width: number;
  readonly height: number;
  readonly su: number;
  readonly sv: number;
}

const ceilCount = (x: number): number => Math.max(1, Math.ceil(x - CEIL_EPS));

/**
 * 格子の大きさ(§16.5.4)。s = 距離 × α で ceil(1.15 × w / s)・ceil(1.15 × h / s)。長辺が 1,600 を超えれば s を長辺が 1,600 になるまで大きくし、
 * その後に短辺が 32 未満なら短辺が 32 になるまで s を小さくする。小さくして長辺が 1,600 を超えるときは長辺を 1,600 のまま短辺だけを 32 にする(横と縦の s が違う)。
 */
export function cropGridSize(w: number, h: number, s0: number): CropGrid {
  const wide = w >= h;
  const long = wide ? w : h;
  const short = wide ? h : w;
  let sLong = s0;
  let sShort = s0;
  let nLong = ceilCount((CROP_MARGIN * long) / s0);
  let nShort = ceilCount((CROP_MARGIN * short) / s0);
  if (nLong > CROP_LONG_MAX) {
    sLong = sShort = (CROP_MARGIN * long) / CROP_LONG_MAX;
    nLong = CROP_LONG_MAX;
    nShort = ceilCount((CROP_MARGIN * short) / sShort);
  }
  if (nShort < CROP_SHORT_MIN) {
    sShort = (CROP_MARGIN * short) / CROP_SHORT_MIN;
    nShort = CROP_SHORT_MIN;
    const n = ceilCount((CROP_MARGIN * long) / sShort);
    if (n <= CROP_LONG_MAX) {
      sLong = sShort;
      nLong = n;
    } else {
      sLong = (CROP_MARGIN * long) / CROP_LONG_MAX;
      nLong = CROP_LONG_MAX;
    }
  }
  return wide ? { width: nLong, height: nShort, su: sLong, sv: sShort } : { width: nShort, height: nLong, su: sShort, sv: sLong };
}

/** 格子の画素 (i, j) の中心のサイトの点。u = (i + 0.5 − W/2)·su、v = (H/2 − j − 0.5)·sv。 */
export function cropGridPoint(shape: PlateShape, extent: ShapeExtent, grid: CropGrid, i: number, j: number): Vec3 {
  const u = extent.u0 + (i + 0.5 - grid.width / 2) * grid.su;
  const v = extent.v0 + (grid.height / 2 - j - 0.5) * grid.sv;
  return shape.kind === 'plane' ? planeGridPoint(shape, u, v) : cylinderGridPoint(shape, u, v);
}

// ---- 周りの見え ----

/** 周りの見えの透視の軸(サイト座標の単位ベクトル)。前はプレートの中心の方向、右は 前 × ẑ、上は 右 × 前(ロール 0)。 */
export interface ContextCamera {
  readonly forward: Vec3;
  readonly right: Vec3;
  readonly up: Vec3;
  /** 焦点距離(画素)。 */
  readonly focal: number;
}

export function contextCamera(center: Vec3Tuple, panoPosition: Vec3Tuple): ContextCamera {
  const forward = unit(sub(center, panoPosition));
  let r = cross(forward, [0, 0, 1]);
  // 真上・真下を向くときはロールを決められないので、+x の向きから前の成分を除いたものを上とみなす(右 = 前 × 上の代わり)。
  if (len(r) < 1e-9) r = cross(forward, sub([1, 0, 0], [forward[0] * forward[0], forward[0] * forward[1], forward[0] * forward[2]]));
  const right = unit(r);
  return { forward, right, up: cross(right, forward), focal: CONTEXT_WIDTH / 2 / Math.tan((CONTEXT_FOV_DEG / 2) * DEG) };
}

/** 周りの見えの画素 (i, j) の中心のサイトの方向(正規化しない)。 */
export function contextDirection(cam: ContextCamera, i: number, j: number): Vec3 {
  const x = (i + 0.5 - CONTEXT_WIDTH / 2) / cam.focal;
  const y = (CONTEXT_HEIGHT / 2 - j - 0.5) / cam.focal;
  return [cam.forward[0] + x * cam.right[0] + y * cam.up[0], cam.forward[1] + x * cam.right[1] + y * cam.up[1], cam.forward[2] + x * cam.right[2] + y * cam.up[2]];
}

/** サイトの点を周りの見えの画素(整数、その点を含む画素)へ写す。カメラの後ろなら null。 */
export function contextPixel(cam: ContextCamera, panoPosition: Vec3Tuple, x: Vec3): readonly [number, number] | null {
  const d = sub(x, panoPosition);
  const z = dot(d, cam.forward);
  if (!(z > 0)) return null;
  return [Math.floor(CONTEXT_WIDTH / 2 + (cam.focal * dot(d, cam.right)) / z), Math.floor(CONTEXT_HEIGHT / 2 - (cam.focal * dot(d, cam.up)) / z)];
}

/** 輪郭の点(サイト座標)。平らな面は外接矩形の 4 隅(左上・右上・右下・左下)、円筒は範囲の縁の 16 点(各辺 4 点、左上から時計回り)。 */
export function outlinePoints(shape: PlateShape): Vec3[] {
  if (shape.kind === 'plane') {
    const hw = shape.w / 2;
    const hh = shape.h / 2;
    return [
      [-hw, hh],
      [hw, hh],
      [hw, -hh],
      [-hw, -hh],
    ].map(([u, v]) => planeGridPoint(shape, u as number, v as number));
  }
  const [t0, t1] = shape.tRange;
  const [p0, p1] = shape.phiRange;
  const per = CYLINDER_OUTLINE_POINTS / 4;
  const out: Vec3[] = [];
  const at = (t: number, phi: number): Vec3 => cylinderGridPoint(shape, t, shape.radius * phi);
  for (let k = 0; k < per; k++) out.push(at(t0 + ((t1 - t0) * k) / per, p1));
  for (let k = 0; k < per; k++) out.push(at(t1, p1 + ((p0 - p1) * k) / per));
  for (let k = 0; k < per; k++) out.push(at(t1 + ((t0 - t1) * k) / per, p0));
  for (let k = 0; k < per; k++) out.push(at(t0, p0 + ((p1 - p0) * k) / per));
  return out;
}

// ---- 段のタイル ----

/** 最も深い段の読みの道具。タイルは要るものだけを復号して持つ。 */
export interface LevelTiles {
  readonly format: NvrFormat;
  readonly level: number;
  readonly tileWidth: number;
  readonly tileHeight: number;
  /** 段の正距円筒の横 Wf(1 画素の角 α = 2π / Wf)。 */
  readonly equirectWidth: number;
  /** キューブの型の面の一辺(正距円筒の型は 0)。 */
  readonly faceSize: number;
}

export function levelTilesOf(archive: NvrArchive): LevelTiles | null {
  const deepest = deepestLevel(archive);
  if (deepest === null) return null;
  return { format: archive.format, ...deepest, faceSize: archive.format === 'cubemap' ? 2 * deepest.tileWidth : 0 };
}

/** 段の画素(整数。外は段の中へ引く)を含むタイルの段の中の番号 m と、タイルの中の画素の位置。 */
function texelOf(t: LevelTiles, face: number, x: number, y: number): readonly [number, number] {
  if (t.format === 'equirect') {
    const W = t.equirectWidth;
    const [px, py] = wrapEquirectPixel(W, W / 2, x, y);
    const m = Math.floor(py / t.tileHeight) * 8 + Math.floor(px / t.tileWidth);
    return [m, ((py % t.tileHeight) * t.tileWidth + (px % t.tileWidth)) * 3];
  }
  const p = wrapCubePixel(t.faceSize, face, x, y);
  const m = p.face * 8 + Math.floor(p.b / t.tileHeight) * 2 + Math.floor(p.a / t.tileWidth);
  return [m, ((p.b % t.tileHeight) * t.tileWidth + (p.a % t.tileWidth)) * 3];
}

/** 方向の段の上の位置(面と連続の座標)。 */
function levelPosition(t: LevelTiles, d: Vec3): readonly [number, number, number] {
  if (t.format === 'equirect') {
    const [x, y] = equirectPosition(t.equirectWidth, t.equirectWidth / 2, d);
    return [0, x, y];
  }
  const p = cubePosition(t.faceSize, d);
  return [p.face, p.a, p.b];
}

/** 方向が当たるタイルと、その隣(1 タイル分ずらした 8 方向の位置のタイル)を need に足す。 */
export function addNeededTiles(t: LevelTiles, d: Vec3, need: Set<number>): void {
  const [face, x, y] = levelPosition(t, d);
  const px = Math.floor(x);
  const py = Math.floor(y);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) need.add(texelOf(t, face, px + dx * t.tileWidth, py + dy * t.tileHeight)[0]);
  }
}

/** 格子の縁の全部の点と内側の PROBE_STEP_PX ごとの点の方向を順に渡す。 */
export function probeGrid(width: number, height: number, visit: (i: number, j: number) => void): void {
  for (let i = 0; i < width; i++) {
    visit(i, 0);
    if (height > 1) visit(i, height - 1);
  }
  for (let j = 1; j < height - 1; j++) {
    visit(0, j);
    if (width > 1) visit(width - 1, j);
  }
  for (let j = PROBE_STEP_PX; j < height - 1; j += PROBE_STEP_PX) for (let i = PROBE_STEP_PX; i < width - 1; i += PROBE_STEP_PX) visit(i, j);
}

/** 復号したタイルの控え(段の中の番号 m → RGB)。 */
export type TileCache = Map<number, DecodedTile>;

/** 段の位置を双線形で補う。要るタイルが控えに無ければ missing に足して偽を返す。 */
function sampleLevel(t: LevelTiles, cache: TileCache, d: Vec3, out: Uint8Array, offset: number, missing: Set<number>): boolean {
  const [face, x, y] = levelPosition(t, d);
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const w = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const acc = [0, 0, 0];
  let ok = true;
  for (let k = 0; k < 4; k++) {
    const [m, i] = texelOf(t, face, x0 + (k & 1), y0 + (k >> 1));
    const tile = cache.get(m);
    if (tile === undefined) {
      missing.add(m);
      ok = false;
      continue;
    }
    const wk = w[k] as number;
    acc[0] = (acc[0] as number) + (tile.rgb[i] as number) * wk;
    acc[1] = (acc[1] as number) + (tile.rgb[i + 1] as number) * wk;
    acc[2] = (acc[2] as number) + (tile.rgb[i + 2] as number) * wk;
  }
  if (!ok) return false;
  out[offset] = Math.round(acc[0] as number);
  out[offset + 1] = Math.round(acc[1] as number);
  out[offset + 2] = Math.round(acc[2] as number);
  return true;
}

/** need のうち控えに無いタイルを復号して足す。復号できない・大きさが段と違えば偽。 */
async function decodeTiles(archive: NvrArchive, t: LevelTiles, need: ReadonlySet<number>, cache: TileCache, decoder: TileDecoder): Promise<boolean> {
  for (const m of [...need].sort((a, b) => a - b)) {
    if (cache.has(m)) continue;
    const tile = await decoder.decode(archive.entries[levelEntryIndex(t.format, t.level, m)] as Uint8Array);
    if (tile === null || tile.width !== t.tileWidth || tile.height !== t.tileHeight) return false;
    cache.set(m, tile);
  }
  return true;
}

/**
 * 方向の関数 dirOf の width × height の画像を作る。先に縁と内側の点で要るタイルを求めて復号し、補いで控えに無いタイルに当たったら
 * (隣の 1 タイルの外へ出た場合)それを復号して作り直す。復号できなければ null。
 */
export async function renderImage(
  archive: NvrArchive,
  t: LevelTiles,
  cache: TileCache,
  decoder: TileDecoder,
  width: number,
  height: number,
  dirOf: (i: number, j: number) => Vec3,
): Promise<Uint8Array | null> {
  const need = new Set<number>();
  probeGrid(width, height, (i, j) => addNeededTiles(t, dirOf(i, j), need));
  // 持ち越す控えが多すぎれば、今の画像に要らないものを捨てる。
  if (cache.size + need.size > TILE_CACHE_MAX) for (const m of [...cache.keys()]) if (!need.has(m)) cache.delete(m);
  if (!(await decodeTiles(archive, t, need, cache, decoder))) return null;
  const out = new Uint8Array(width * height * 3);
  for (let pass = 0; pass < 2; pass++) {
    const missing = new Set<number>();
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) sampleLevel(t, cache, dirOf(i, j), out, (j * width + i) * 3, missing);
    if (missing.size === 0) return out;
    if (!(await decodeTiles(archive, t, missing, cache, decoder))) return null;
  }
  return null;
}

/**
 * 切り出しの列を作る(§16.5.4)。between は切り出しの間に呼び、偽を返したら(世代が変わった)null でやめる。
 * タイルを復号できなければ panoCorrupt、符号化に失敗すれば workFile(実行を止める)。
 */
export async function cropPlates(
  archive: NvrArchive,
  items: readonly PlateCropItem[],
  decoder: TileDecoder,
  encoder: JpegEncoder,
  between: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<PlateCropOutcome | null> {
  const t = levelTilesOf(archive);
  if (t === null) return { ok: false, reason: 'panoCorrupt' };
  const alpha = (2 * Math.PI) / t.equirectWidth;
  const cache: TileCache = new Map();
  const crops: PlateCropResult[] = [];
  for (const item of items) {
    if (!(await between())) return null;
    const { shape, panoPosition: p, q } = item;
    const measure = apparentOf(shape, p, alpha);
    if (measure.unreadable !== null) {
      crops.push({ cropId: item.cropId, ...measure, width: 0, height: 0, crop: null, context: null, outline: null });
      continue;
    }
    const extent = shapeExtent(shape);
    const grid = cropGridSize(extent.w, extent.h, measure.distance * alpha);
    const cropRgb = await renderImage(archive, t, cache, decoder, grid.width, grid.height, (i, j) => toLocalDirection(q, p, cropGridPoint(shape, extent, grid, i, j)));
    if (cropRgb === null) return { ok: false, reason: 'panoCorrupt' };
    const cam = contextCamera(shape.center, p);
    const qc: QuatTuple = [q[0], -q[1], -q[2], -q[3]];
    const contextRgb = await renderImage(archive, t, cache, decoder, CONTEXT_WIDTH, CONTEXT_HEIGHT, (i, j) => rotateByQuat(qc, contextDirection(cam, i, j)));
    if (contextRgb === null) return { ok: false, reason: 'panoCorrupt' };
    const outline: [number, number][] = [];
    for (const x of outlinePoints(shape)) {
      const px = contextPixel(cam, p, x);
      if (px !== null) outline.push([px[0], px[1]]);
    }
    let crop: Uint8Array;
    let context: Uint8Array;
    try {
      crop = await encoder.encode(cropRgb, grid.width, grid.height);
      context = await encoder.encode(contextRgb, CONTEXT_WIDTH, CONTEXT_HEIGHT);
    } catch {
      return { ok: false, reason: 'workFile' };
    }
    crops.push({ cropId: item.cropId, ...measure, width: grid.width, height: grid.height, crop, context, outline });
  }
  return { ok: true, crops };
}

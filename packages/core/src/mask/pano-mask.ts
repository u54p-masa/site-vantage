// パノラマのマスク(詳細設計 §4.15・§5.9)。nvr を解析し、深度で隠れを求め、段ごと・タイルごとに対象の画素を決めて、
// 変えるタイルだけを tile-blur.ts でぼかして差し替え、梱包する。worker の中でも主スレッドでも同じに動く純粋な計算にする
// (受けるのは計画が作った値だけ。§1.1)。
import type { Quat, Vec3 } from '../bundle/transform.ts';
import { NVR_IMAGE_COUNT, slotOf, type NvrFormat } from '../nvr/layout.ts';
import { NvrArchive } from '../nvr/nvr-archive.ts';
import { fromLocal, toLocal } from './frame.ts';
import { equirectPixelLatLon, inCone, latLonOf, mask2dContains, pointInPrism, rayEntry, sphereCone, type Cone } from './geometry.ts';
import {
  checkDepthTiles,
  cubeDirection,
  depthPixelOf,
  equirectDirection,
  LEVEL_COUNT,
  LevelSizes,
  levelGeometry,
  rotateByQuat,
  type DepthGeometry,
  type LevelGeometry,
  type TileSize,
} from './projection.ts';
import { blurTilePixels, encodeTile, loadSharp, TileDecoder, wrapLevelPixel, type DecodedTile, type Sharp } from './tile-blur.ts';
import { comparePanoramaProcess, FILL_SECRET, fillColorRgb, overlapRanks } from './settings.ts';
import type {
  ChangedTile,
  ExportSettings,
  PanoFill,
  PanoMaskJob,
  PanoMaskOutcome,
  PanoramaProcess,
  PlannedMask2d,
  PlannedMask2dShape,
  PlannedVolume,
  Rgb8,
} from './types.ts';

/** 重なりの規則で選ぶマスク 1 つ(順位 r の項目は PanoRanking.byRank[r − 1])。 */
export interface RankedMask {
  readonly kind: 'volume' | 'mask2d';
  /** volumes・masks2d の中の位置。 */
  readonly index: number;
  readonly process: PanoramaProcess;
}

/** 重なりの規則(機能設計 §3.12)の順位(1 始まり。大きいほど優先)。 */
export interface PanoRanking {
  /** volumes の位置ごとの順位。 */
  readonly volumeRanks: readonly number[];
  /** masks2d の位置ごとの順位。 */
  readonly maskRanks: readonly number[];
  readonly byRank: readonly RankedMask[];
}

/**
 * 順位を振る(§4.15)。一覧はボリュームをプロジェクトの並びに並べ、その後に 2D マスクを並べたもの。ボリューム・2D マスクはそれぞれの panorama で比べ、
 * 方式と強さで決まらなければ一覧の後ろを上にする。
 */
export function panoRanking(volumes: readonly Pick<PlannedVolume, 'panorama'>[], masks2d: readonly Pick<PlannedMask2d, 'panorama'>[]): PanoRanking {
  const items: RankedMask[] = [
    ...volumes.map((v, index): RankedMask => ({ kind: 'volume', index, process: v.panorama })),
    ...masks2d.map((m, index): RankedMask => ({ kind: 'mask2d', index, process: m.panorama })),
  ];
  const ranks = overlapRanks(items, (a, b) => comparePanoramaProcess(a.process, b.process));
  const byRank = new Array<RankedMask>(items.length);
  items.forEach((item, i) => {
    byRank[(ranks[i] as number) - 1] = item;
  });
  return { volumeRanks: ranks.slice(0, volumes.length), maskRanks: ranks.slice(volumes.length), byRank };
}

/**
 * 隠れの判定(§4.15・機能設計 §3.11)。深度 s(mm)が 0 でなく s < t_in − τ なら隠れる。
 * 境目ちょうど(s = t_in − τ)と深度 0(距離なし)は見える。
 */
export function isHidden(depthMm: number, tIn: number, toleranceM: number): boolean {
  return depthMm !== 0 && depthMm / 1000 < tIn - toleranceM;
}

/** 面の数(正距円筒 1、キューブ 6)。深度・段の画素は面ごとに width × height を面の順に並べる。 */
function faceCount(format: NvrFormat): number {
  return format === 'equirect' ? 1 : 6;
}

/**
 * 見える深度の画素を marginPx 回、8 近傍で広げる(§4.15)。深度の外は §4.13 の引き方で輪・極の向こう・隣の面へ広げる。
 * visible は面の順に width × height を並べたもの(0 でなければ見える)。入力は書き換えない。
 */
export function dilateVisible(depth: Pick<DepthGeometry, 'format' | 'width' | 'height'>, visible: Uint8Array, marginPx: number): Uint8Array {
  const { width, height } = depth;
  const plane = width * height;
  let current = visible;
  for (let pass = 0; pass < marginPx; pass++) {
    const next = Uint8Array.from(current);
    for (let f = 0; f < faceCount(depth.format); f++) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (current[f * plane + y * width + x] === 0) continue;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const p = wrapLevelPixel(depth, f, x + dx, y + dy);
              next[p.face * plane + p.y * width + p.x] = 1;
            }
          }
        }
      }
    }
    current = next;
  }
  return current;
}

/** 深度(全タイルを並べた mm の値。面の順に width × height)。 */
export interface DepthImage {
  readonly geometry: DepthGeometry;
  readonly values: Uint32Array;
}

/** 深度タイルを全部復号し、大きさを検査して 1 枚(キューブは面ごと)に並べる(§5.9 の 1)。 */
export function assembleDepth(archive: NvrArchive, entry: string): DepthImage {
  const format = archive.format;
  const maps = archive.entries.slice(NVR_IMAGE_COUNT[format]).map((e) => ({ slot: e.slot, map: archive.decodeDepth(e) }));
  const sizes: TileSize[] = maps.map(({ map }, i) => ({ index: NVR_IMAGE_COUNT[format] + i, width: map.width, height: map.height }));
  const geometry = checkDepthTiles(format, entry, sizes);
  const { width, height, tileWidth, tileHeight } = geometry;
  const values = new Uint32Array(faceCount(format) * width * height);
  for (const { slot, map } of maps) {
    const base = (slot.face ?? 0) * width * height;
    for (let y = 0; y < tileHeight; y++) {
      const row = base + (slot.row * tileHeight + y) * width + slot.col * tileWidth;
      values.set(map.values.subarray(y * tileWidth, (y + 1) * tileWidth), row);
    }
  }
  return { geometry, values };
}

/** 段の大きさの仮定(段 0 のタイルの幅・高さ)。 */
export interface BaseTile {
  readonly tileWidth: number;
  readonly tileHeight: number;
}

/**
 * 段の大きさの仮定を、読める最初の画像タイルの見出し(画素は復号しない)から決める。対象を求めるには段の大きさが要るが、
 * 画像タイルの大きさの検査は変えるタイルを復号した時に行う(§4.13)ため、検査の前の仮定として使う。
 * 最初に変えるタイルを復号して決まった大きさが仮定と違えば、その大きさで初めからやり直す。読めるタイルが無ければ深度の大きさを使う。
 */
export async function assumeBaseTile(decoder: TileDecoder, format: NvrFormat, depth: DepthGeometry): Promise<BaseTile> {
  for (let k = 0; k < NVR_IMAGE_COUNT[format]; k++) {
    const size = await decoder.headerSize(k);
    if (size === null) continue;
    const tileWidth = size.width / 2 ** (slotOf(format, k).level as number);
    if (!Number.isInteger(tileWidth) || (format === 'cubemap' && tileWidth % 2 !== 0)) continue;
    return { tileWidth, tileHeight: format === 'equirect' ? tileWidth : tileWidth / 2 };
  }
  return { tileWidth: depth.tileWidth, tileHeight: depth.tileHeight };
}

export function levelOf(format: NvrFormat, base: BaseTile, level: number): LevelGeometry {
  const scale = 2 ** level;
  return levelGeometry(format, level, base.tileWidth * scale, base.tileHeight * scale);
}

/** 段の画素の中心の局所座標の方向。 */
export function pixelDirection(geometry: LevelGeometry, face: number, x: number, y: number): Vec3 {
  return geometry.format === 'equirect'
    ? equirectDirection(geometry.width, geometry.height, x + 0.5, y + 0.5)
    : cubeDirection(geometry.width, face, x + 0.5, y + 0.5);
}

/** 段の画素 → その中心を含む深度の画素の番号(面の順に並べた深度の上)。 */
export function depthIndexOf(geometry: LevelGeometry, depth: DepthGeometry, face: number, x: number, y: number): number {
  const dx = depthPixelOf(geometry.width, depth.width, x);
  const dy = depthPixelOf(geometry.height, depth.height, y);
  return (face * depth.height + dy) * depth.width + dx;
}

// ---- 画素の範囲の外接円による間引き(§4.15)。結果を変えずに、当たり得ない範囲の画素ごとの判定を飛ばす ----

/** 間引きの判定に足す余裕(ラジアン)。浮動小数の誤差(1e−8 程度)より十分に大きく、間引く範囲はほとんど変えない値。 */
const FOOTPRINT_SLACK_RAD = 1e-6;
const FOOTPRINT_SLACK_DEG = FOOTPRINT_SLACK_RAD / (Math.PI / 180);
/** 外接円の格子の目の一辺の目安(画素)と、1 辺の目の数の上限。 */
const FOOTPRINT_CELL_PX = 4;
const FOOTPRINT_GRID_MAX = 64;
/** 隠れを求める最上段の区画の一辺(画素)。 */
export const VISIBILITY_BLOCK = 32;
/** 区画の外接円の格子の目の一辺(画素)。区画は最上段で 10 万近くあり、タイル用の目だと外接円を求めるだけで視線の判定と同じほどかかるため粗くする(半径が少し増えるだけで結果は変わらない)。 */
export const BLOCK_FOOTPRINT_CELL_PX = 16;

/** 画素の範囲の方向がすべて入る円(局所座標の単位方向 center から角 radius ラジアン以内)。 */
export interface PixelFootprint {
  readonly center: Vec3;
  readonly radius: number;
}

/** 2 つの方向(正規化しなくてよい)のなす角(ラジアン)。 */
function angleBetween(a: Vec3, b: Vec3): number {
  const cx = a[1] * b[2] - a[2] * b[1];
  const cy = a[2] * b[0] - a[0] * b[2];
  const cz = a[0] * b[1] - a[1] * b[0];
  return Math.atan2(Math.hypot(cx, cy, cz), a[0] * b[0] + a[1] * b[1] + a[2] * b[2]);
}

/** 段の上の連続な位置 (x, y)(画素の左上の角が整数)の局所座標の方向。キューブの面の外は面の平面を延ばす。 */
function positionDirection(geometry: LevelGeometry, face: number, x: number, y: number): Vec3 {
  return geometry.format === 'equirect' ? equirectDirection(geometry.width, geometry.height, x, y) : cubeDirection(geometry.width, face, x, y);
}

/**
 * 段 geometry の面 face の連続な範囲 [x0, x1] × [y0, y1] の外接円(§4.15)。範囲の中の点の方向は、格子の点のどれかから
 * 「1 画素あたりの角の上限 × 格子の目の一辺」以内にある(方向の写像の 1 画素あたりの変化は、正距円筒は 2π / W、キューブは 2 / N 以下)。
 * そこで半径を「中心から格子の点までの角の最大 + 格子の目の一辺ぶんの角 + 4 画素ぶんの角(タイルの周り 1 px を隣の面・極の向こうから
 * 引いた画素が延ばした平面の位置とずれる分)+ 余裕」にする。
 */
export function pixelFootprint(geometry: LevelGeometry, face: number, x0: number, y0: number, x1: number, y1: number, cellPx = FOOTPRINT_CELL_PX): PixelFootprint {
  const step = geometry.format === 'equirect' ? (2 * Math.PI) / geometry.width : 2 / geometry.width;
  const nx = Math.max(1, Math.min(FOOTPRINT_GRID_MAX, Math.ceil((x1 - x0) / cellPx)));
  const ny = Math.max(1, Math.min(FOOTPRINT_GRID_MAX, Math.ceil((y1 - y0) / cellPx)));
  const cell = Math.max((x1 - x0) / nx, (y1 - y0) / ny);
  const center = positionDirection(geometry, face, (x0 + x1) / 2, (y0 + y1) / 2);
  let farthest = 0;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const d = positionDirection(geometry, face, x0 + ((x1 - x0) * i) / nx, y0 + ((y1 - y0) * j) / ny);
      farthest = Math.max(farthest, angleBetween(center, d));
    }
  }
  return { center, radius: farthest + step * (cell + 4) + FOOTPRINT_SLACK_RAD };
}

/** 外接円の中の方向が円錐に入り得るか(入り得ないときだけ false)。center はサイト座標へ回した外接円の中心。 */
export function footprintMayEnterCone(cone: Cone, center: Vec3, radius: number): boolean {
  if (cone.all) return true;
  const half = Math.acos(Math.min(1, Math.max(-1, cone.cosHalf)));
  return angleBetween(center, cone.axis) - radius <= half + FOOTPRINT_SLACK_RAD;
}

/** カメラと柱の間にこれより近いと、見込みの面で間引かない(メートル。視線の当たる点がカメラのごく近くだと面の誤差が角で効くため)。 */
const SILHOUETTE_MARGIN_M = 1e-3;
/** 頂点が見込みの面の上とみなす内積の幅(単位ベクトルの内積の誤差 1e−16 程度より十分大きく、間引きの余裕 1e−6 に効かない値)。 */
const SILHOUETTE_DOT_EPS = 1e-13;

/**
 * カメラから柱を見込む面(§4.15)。カメラを通る面のうち、柱の頂点がすべて片側にあるものの法線(単位ベクトル。頂点の側を向く)を返す。
 * 柱の点は頂点の凸包の中にあるので、柱に当たる視線の向きはどの法線とも内積が 0 以上になる。カメラが柱の局所の外接箱の中(+ 余裕)か、
 * 頂点の凸包の中なら、面は無い(空を返す。間引かない)。外接球の円錐と違い、背の高い柱の外接球の中にカメラがあっても見込む範囲を狭められる。
 */
export function silhouettePlanes(volume: PlannedVolume, origin: Vec3): readonly Vec3[] {
  const frame = volume.frame ?? null;
  const { min, max } = volume.bounds ?? volume.box;
  const [lx, ly, lz] = toLocal(frame, origin);
  const margin = SILHOUETTE_MARGIN_M;
  const zLow = Math.min(min[2], volume.zBottom);
  const zHigh = Math.max(max[2], volume.zTop);
  if (lx >= min[0] - margin && lx <= max[0] + margin && ly >= min[1] - margin && ly <= max[1] + margin && lz >= zLow - margin && lz <= zHigh + margin) return [];
  const directions: Vec3[] = [];
  for (const [u, v] of volume.polygon) {
    for (const w of [volume.zBottom, volume.zTop]) {
      const p = fromLocal(frame, [u, v, w]);
      const [dx, dy, dz] = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
      const n = Math.hypot(dx, dy, dz);
      directions.push([dx / n, dy / n, dz / n]);
    }
  }
  const planes: Vec3[] = [];
  for (let i = 0; i < directions.length; i++) {
    const a = directions[i] as Vec3;
    for (let j = i + 1; j < directions.length; j++) {
      const b = directions[j] as Vec3;
      const cx = a[1] * b[2] - a[2] * b[1];
      const cy = a[2] * b[0] - a[0] * b[2];
      const cz = a[0] * b[1] - a[1] * b[0];
      const length = Math.hypot(cx, cy, cz);
      if (length < 1e-9) continue;
      const [nx, ny, nz] = [cx / length, cy / length, cz / length];
      let above = false;
      let below = false;
      for (const d of directions) {
        const dot = d[0] * nx + d[1] * ny + d[2] * nz;
        if (dot > SILHOUETTE_DOT_EPS) above = true;
        else if (dot < -SILHOUETTE_DOT_EPS) below = true;
        if (above && below) break;
      }
      if (above === below) continue;
      const normal: Vec3 = above ? [nx, ny, nz] : [-nx, -ny, -nz];
      if (!planes.some((q) => q[0] * normal[0] + q[1] * normal[1] + q[2] * normal[2] > 1 - 1e-12)) planes.push(normal);
    }
  }
  return planes;
}

/** 外接円の中の方向が、見込む面のすべての側に入り得るか(入り得ないときだけ false)。center はサイト座標へ回した外接円の中心(正規化しなくてよい)。 */
export function footprintMayEnterSilhouette(planes: readonly Vec3[], center: Vec3, radius: number): boolean {
  if (planes.length === 0) return true;
  const reach = radius + FOOTPRINT_SLACK_RAD;
  if (reach >= Math.PI / 2) return true;
  const limit = -Math.sin(reach) * Math.hypot(center[0], center[1], center[2]);
  for (const n of planes) {
    if (center[0] * n[0] + center[1] * n[1] + center[2] * n[2] < limit) return false;
  }
  return true;
}

/** 経度の区間 [a, b] と [c, d](度。360° 周期で同じとみなす)が重なり得るか。 */
function longitudesMayOverlap(a: number, b: number, c: number, d: number): boolean {
  if (b - a >= 360 || d - c >= 360) return true;
  for (let k = -2; k <= 2; k++) {
    if (a <= d + 360 * k && c + 360 * k <= b) return true;
  }
  return false;
}

/**
 * 外接円の中の方向の緯度・経度が 2D マスクの形の中に入り得るか(入り得ないときだけ false)。緯度は中心の緯度 ± 半径の中にあり、
 * 外接円が極に届かなければ経度は中心の経度 ± asin(sin 半径 / cos 中心の緯度) の中にある。多角形は頂点の緯度・(ほどいた)経度の範囲で見る。
 */
export function footprintMayEnterMask2d(mask: PlannedMask2dShape, footprint: PixelFootprint): boolean {
  const [lat, lon] = latLonOf(footprint.center);
  const r = footprint.radius / (Math.PI / 180) + FOOTPRINT_SLACK_DEG;
  let latMin: number;
  let latMax: number;
  let lonMin: number;
  let lonMax: number;
  if (mask.type === 'rect') {
    latMin = mask.latMin;
    latMax = mask.latMax;
    lonMin = mask.lonMin;
    lonMax = mask.lonMin <= mask.lonMax ? mask.lonMax : mask.lonMax + 360;
  } else {
    latMin = Math.min(...mask.points.map((p) => p[0]));
    latMax = Math.max(...mask.points.map((p) => p[0]));
    lonMin = Math.min(...mask.points.map((p) => p[1]));
    lonMax = Math.max(...mask.points.map((p) => p[1]));
  }
  if (lat + r < latMin || lat - r > latMax) return false;
  if (Math.abs(lat) + r >= 89) return true;
  const spread = Math.asin(Math.min(1, Math.sin(footprint.radius) / Math.cos(lat * (Math.PI / 180)))) / (Math.PI / 180) + FOOTPRINT_SLACK_DEG;
  return longitudesMayOverlap(lon - spread, lon + spread, lonMin, lonMax);
}

/** ボリュームの見え(広げた後)。 */
export interface VolumeVisibility {
  /** job.volumes の中の位置。 */
  readonly index: number;
  readonly volume: PlannedVolume;
  readonly cone: Cone;
  readonly visible: Uint8Array;
}

/** パノラマの姿勢(サイト座標)。 */
export interface PanoPose {
  readonly sitePosition: Vec3;
  readonly siteQuaternion: Quat;
}

/**
 * 見えの段(機能設計 §3.16)。ボリュームごとに隠れと見えを求める(詳細設計 §4.15)。段 top の円錐の中の画素の t_in を深度の画素ごとに最小で集め、
 * 隠れでなければ見えるとして marginPx 回広げる。円錐の中に画素が無いボリュームは飛ばす(§5.9 の 2)。
 * 書き出しは top に最上段を渡す。重ね表示の粗い要求は最下段を渡す(詳細設計 §3.12)。
 */
export function computeVisibility(
  pose: PanoPose,
  sourceVolumes: readonly PlannedVolume[],
  occlusion: ExportSettings['occlusion'],
  top: LevelGeometry,
  depth: DepthImage,
  hooks: Pick<PanoMaskHooks, 'onExamined'> = {},
): VolumeVisibility[] {
  const origin = pose.sitePosition;
  const volumes = sourceVolumes.map((volume) => ({ volume, cone: sphereCone(volume.sphere, origin) }));
  if (volumes.length === 0) return [];
  const count = depth.values.length;
  const nearest = volumes.map(() => new Float32Array(count).fill(Number.POSITIVE_INFINITY));
  const seen = volumes.map(() => false);
  const { toleranceM, marginPx } = occlusion;
  const lookup = depthLookup(top, depth.geometry);
  // カメラを囲むボリューム(円錐が全周でカメラが柱の中)は、どの視線も t_in = 0 なので、段の画素が入る深度の画素の最小を 0 にして画素ごとに求めない(§4.15)。
  const surrounding = volumes.map((v) => cameraInside(v, origin));
  volumes.forEach((_, i) => {
    if (!surrounding[i]) return;
    seen[i] = true;
    fillCovered(top, lookup, nearest[i] as Float32Array, 0);
  });
  const planes = volumes.map((v, i) => (surrounding[i] ? [] : silhouettePlanes(v.volume, origin)));
  const noCulling = volumes.every((v, i) => v.cone.all && (planes[i] as readonly Vec3[]).length === 0);
  const everyVolume = volumes.map((_, i) => i);
  // 段を VISIBILITY_BLOCK 四方の区画に分け、外接円が円錐か見込む面に入り得ないボリュームは区画ごと飛ばす(その画素の視線は柱に当たらず記録しないので結果は同じ)。
  for (let f = 0; f < faceCount(top.format); f++) {
    for (let by = 0; by < top.height; by += VISIBILITY_BLOCK) {
      for (let bx = 0; bx < top.width; bx += VISIBILITY_BLOCK) {
        const ex = Math.min(top.width, bx + VISIBILITY_BLOCK);
        const ey = Math.min(top.height, by + VISIBILITY_BLOCK);
        // どのボリュームも間引けないなら外接円を求めない(結果は同じ)。
        const active = noCulling ? everyVolume : activeVolumes(volumes, planes, seen, pose, top, f, bx, by, ex, ey);
        hooks.onExamined?.('visibility', active.length === 0 ? 0 : (ex - bx) * (ey - by));
        const pending = active.filter((i) => !surrounding[i]);
        if (pending.length === 0) continue;
        visibilityBlock({ pose, top, depth, volumes, active: pending, nearest, seen, toleranceM, lookup }, f, bx, by, ex, ey);
      }
    }
  }
  const out: VolumeVisibility[] = [];
  volumes.forEach(({ volume, cone }, i) => {
    if (!seen[i]) return;
    const table = nearest[i] as Float32Array;
    const visible = new Uint8Array(count);
    for (let n = 0; n < count; n++) {
      const t = table[n] as number;
      if (t !== Number.POSITIVE_INFINITY && !isHidden(depth.values[n] as number, t, toleranceM)) visible[n] = 1;
    }
    out.push({ index: i, volume, cone, visible: dilateVisible(depth.geometry, visible, marginPx) });
  });
  return out;
}

/**
 * 区画 [bx, ex) × [by, ey) の外接円が円錐に入り得て、見込む面にも入り得るボリュームの番号。「円錐の中に画素があるか」(seen)は
 * 見えを出すかを決めるので、まだ立っていないボリュームは見込む面で落とさない(立てば以後は落とす。立つまでの区画は視線を求めるだけで結果は変わらない)。
 */
function activeVolumes(
  volumes: readonly { readonly cone: Cone }[],
  planes: readonly (readonly Vec3[])[],
  seen: readonly boolean[],
  pose: PanoPose,
  top: LevelGeometry,
  f: number,
  bx: number,
  by: number,
  ex: number,
  ey: number,
): number[] {
  const footprint = pixelFootprint(top, f, bx, by, ex, ey, BLOCK_FOOTPRINT_CELL_PX);
  const center = rotateByQuat(pose.siteQuaternion, footprint.center);
  return volumes.flatMap((v, i) =>
    footprintMayEnterCone(v.cone, center, footprint.radius) && (!seen[i] || footprintMayEnterSilhouette(planes[i] as readonly Vec3[], center, footprint.radius)) ? [i] : [],
  );
}

/** タイル 1 枚の対象(試験で段全体の対象を組むために渡す)。 */
/** 見えの区画 1 つ分の入力(computeVisibility の中の値)。 */
interface VisibilityScratch {
  readonly pose: PanoPose;
  readonly top: LevelGeometry;
  readonly depth: DepthImage;
  readonly volumes: readonly { readonly volume: PlannedVolume; readonly cone: Cone }[];
  readonly active: readonly number[];
  readonly nearest: readonly Float32Array[];
  readonly seen: boolean[];
  readonly toleranceM: number;
  readonly lookup: DepthLookup;
}

/**
 * 区画 [bx, ex) × [by, ey) の画素の t_in を深度の画素ごとの最小へ集める(§4.15)。画素の 2 重の繰り返しを区画ごとに呼ぶ関数に分けるのは、
 * 1 度だけ呼ぶ computeVisibility の中に置くと V8 が内側の繰り返しだけを途中から最適化し(OSR)、その繰り返しを出るたびに最適化を捨てて
 * 遅くなる(VLX のカメラを囲むボリュームで 1 回の計算で 150 万回。前に何を求めたかで 20 倍まで変わる)ため。
 * 深度の画素が既に見えると決まったボリューム(記録した最小で隠れない)は、その深度の画素の残りの画素の t_in を求めない。最小は小さくなる
 * ほうへしか動かず、隠れは t_in が小さいほど成り立たないので、見えの印は全画素を求めた場合と同じになる。
 */
function visibilityBlock(s: VisibilityScratch, f: number, bx: number, by: number, ex: number, ey: number): void {
  const { pose, top, depth, volumes, active, nearest, seen, toleranceM } = s;
  const origin = pose.sitePosition;
  const { faceSize, rows, columns } = s.lookup;
  for (let y = by; y < ey; y++) {
    const row = f * faceSize + (rows[y] as number);
    for (let x = bx; x < ex; x++) {
      const at = row + (columns[x] as number);
      const depthMm = depth.values[at] as number;
      let pending = false;
      for (const i of active) {
        if (!seen[i] || !settled((nearest[i] as Float32Array)[at] as number, depthMm, toleranceM)) {
          pending = true;
          break;
        }
      }
      if (!pending) continue;
      const dir = rotateByQuat(pose.siteQuaternion, pixelDirection(top, f, x, y));
      for (const i of active) {
        const { volume, cone } = volumes[i] as (typeof volumes)[number];
        if (!inCone(cone, dir)) continue;
        seen[i] = true;
        const table = nearest[i] as Float32Array;
        if (settled(table[at] as number, depthMm, toleranceM)) continue;
        const t = rayEntry(volume, origin, dir);
        if (t === null) continue;
        if (t < (table[at] as number)) table[at] = t;
      }
    }
  }
}

/**
 * カメラがボリュームの柱の中(底面と上面の間で、多角形の内側か辺の上)で、外接球の円錐が全周か。このとき rayEntry はどの視線でも
 * z の板の始まり lo = max(min(t_a, t_b), 0) = 0 を返す(カメラが中なので t_a ≤ 0 ≤ t_b。多角形の中の区間に t = 0 が入る)。
 * 視線ごとの判定を省く近道に使う(詳細設計 §4.15。結果が近道の前とビット単位で同じことは VLX の 5 ボリュームで確かめた)。
 */
export function cameraInside(v: { readonly volume: PlannedVolume; readonly cone: Cone }, origin: Vec3): boolean {
  return v.cone.all && pointInPrism(v.volume, origin);
}

/** 段 geometry の画素が入る深度の画素(全面の行の表 × 列の表の組)の table を value にする。 */
function fillCovered(geometry: LevelGeometry, lookup: DepthLookup, table: Float32Array, value: number): void {
  const rows = new Set(lookup.rows);
  const columns = new Set(lookup.columns);
  for (let f = 0; f < faceCount(geometry.format); f++) {
    for (const r of rows) for (const c of columns) table[f * lookup.faceSize + r + c] = value;
  }
}

/** 段の画素 → 深度の画素の番号の表(depthIndexOf を列の分・行の分・面の分に分けたもの)。 */
export interface DepthLookup {
  /** 深度の 1 面の画素の数。 */
  readonly faceSize: number;
  /** 段の行 y → 深度の行の頭の番号(面の中)。 */
  readonly rows: Int32Array;
  /** 段の列 x → 深度の列。 */
  readonly columns: Int32Array;
}

/**
 * 段 geometry の画素 → 深度の画素の番号の表。depthIndexOf は列と行で別々に決まる((面 × 高さ + 行) × 幅 + 列)ので、段ごとに 1 度だけ
 * 表にして、画素ごとの番号を faceSize × 面 + rows[y] + columns[x] で引く(値は depthIndexOf と同じ)。画素ごとに幾何の値の欄を読むと
 * V8 が区画の関数の最適化を捨て続けて遅くなるためでもある(2026-10-30 の FT-109 の観察の対処。詳細設計 §4.15)。
 */
export function depthLookup(geometry: LevelGeometry, depth: DepthGeometry): DepthLookup {
  const rows = new Int32Array(geometry.height);
  for (let y = 0; y < geometry.height; y++) rows[y] = depthPixelOf(geometry.height, depth.height, y) * depth.width;
  const columns = new Int32Array(geometry.width);
  for (let x = 0; x < geometry.width; x++) columns[x] = depthPixelOf(geometry.width, depth.width, x);
  return { faceSize: depth.width * depth.height, rows, columns };
}

/** 深度の画素の t_in の最小 t で、見えると決まっているか(当たりがあり隠れない)。 */
function settled(t: number, depthMm: number, toleranceM: number): boolean {
  return t !== Number.POSITIVE_INFINITY && !isHidden(depthMm, t, toleranceM);
}

export interface TileTargets {
  readonly index: number;
  readonly level: number;
  /** キューブの面(正距円筒は null)。 */
  readonly face: number | null;
  readonly row: number;
  readonly col: number;
  readonly geometry: LevelGeometry;
  /** タイルの左上(段・面の上の画素)。 */
  readonly left: number;
  readonly top: number;
  /** 1 px 広げる前の対象(タイルの幅 × 高さ。1 が対象)。 */
  readonly before: Uint8Array;
  /** 1 px 広げた後の対象。 */
  readonly after: Uint8Array;
}

/** TileTargets に、1 px 広げた後の画素ごとに選んだマスクの順位(0 は対象でない)を添えたもの。 */
export interface TileChoice extends TileTargets {
  readonly choice: Uint16Array;
}

/** maskPanoramaWith の差し替え口(試験用)。 */
export interface PanoMaskHooks {
  /** 復号したタイルの保持の上限(既定 TILE_CACHE_BYTES)。 */
  readonly tileCacheBytes?: number;
  /** タイルごと(段の昇順、段の中は番号の昇順)に対象を渡す。変えないタイルも渡す。 */
  readonly onTile?: (tile: TileTargets) => void;
  /** 変えるタイルの、再符号化する前の RGB の画素。 */
  readonly onPixels?: (index: number, pixels: Buffer) => void;
  /** sharp で画素を復号するたびに呼ぶ。 */
  readonly onDecode?: (index: number) => void;
  /**
   * 外接円で間引いた後に画素ごとに判定する画素の数(§4.15)。隠れの最上段は区画ごと、段ごとの対象はタイル(周り 1 px を含む)ごとに呼ぶ。
   * 間引いて画素ごとに見なかった区画・タイルは 0。
   */
  readonly onExamined?: (stage: 'visibility' | 'tile', pixels: number) => void;
}

/** 段の大きさの仮定が、最初に変えるタイルを復号して決まった大きさと違った(その大きさでやり直す)。 */
export class Restart {
  readonly base: BaseTile;
  constructor(base: BaseTile) {
    this.base = base;
  }
}

/** nvr を開いた状態(§5.9 の 1 と §4.13 の仮定まで)。書き出しと PanoramaMaskSession が同じ手順で作る。 */
export interface OpenedPanorama {
  readonly sharp: Sharp;
  readonly archive: NvrArchive;
  readonly format: NvrFormat;
  readonly entry: string;
  readonly depth: DepthImage;
  /** 元のバイト列の並び(setEntry の前に取る。縁にはいつもこれを使う)。 */
  readonly sources: readonly Uint8Array[];
  readonly sizes: LevelSizes;
  readonly decoder: TileDecoder;
}

/** nvr を解析し(NvrArchive.parse)、深度タイルを全部復号して大きさを検査し(checkDepthTiles)、タイルの復号器を作る。 */
export async function openPanorama(
  bytes: Uint8Array,
  format: NvrFormat,
  entry: string,
  hooks: Pick<PanoMaskHooks, 'tileCacheBytes' | 'onDecode'> = {},
): Promise<OpenedPanorama> {
  const sharp = await loadSharp();
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const archive = NvrArchive.parse(buffer, format, { entry });
  const depth = assembleDepth(archive, entry);
  const sources = archive.entries.map((e) => e.data);
  const sizes = new LevelSizes(archive.format, entry, depth.geometry);
  const decoder = new TileDecoder(sharp, sources, entry, sizes, {
    ...(hooks.tileCacheBytes === undefined ? {} : { cacheBytes: hooks.tileCacheBytes }),
    ...(hooks.onDecode === undefined ? {} : { onDecode: hooks.onDecode }),
  });
  return { sharp, archive, format: archive.format, entry, depth, sources, sizes, decoder };
}

/** 対象の段の入力(§4.15)。volumeHit・maskHit は record の画素で当たった印を立てる(呼ぶ側が持つ)。 */
export interface TargetStage {
  readonly pose: PanoPose;
  readonly format: NvrFormat;
  readonly depth: DepthImage;
  readonly volumes: readonly VolumeVisibility[];
  readonly masks2d: readonly PlannedMask2d[];
  /** 重なりの規則の順位(VolumeVisibility.index と masks2d の位置で引く)。 */
  readonly ranking: PanoRanking;
  readonly volumeHit: boolean[];
  readonly maskHit: boolean[];
}

/**
 * 段の画素 (face, x, y) を対象にするマスクのうち、順位の最も大きいものの順位を返す(対象でなければ 0)。
 * record なら当たった印を立てる(広げる前の対象。順位によらず当たったマスクの全部。§4.15)。
 * 見るのはタイルの外接円で間引いた後の 2D マスク(masks。stage.masks2d の位置)とボリュームだけ(間引いたものはその画素に当たらない)。
 * masks・candidates は順位の大きい順に並べて渡す(当たった後の順位の小さいものは、印が要らなければ判定しない)。
 */
function evaluatePixel(
  stage: TargetStage,
  geometry: LevelGeometry,
  face: number,
  x: number,
  y: number,
  record: boolean,
  masks: readonly number[],
  candidates: readonly VolumeVisibility[],
): number {
  const { volumeHit, maskHit, ranking } = stage;
  let best = 0;
  if (masks.length > 0) {
    const [lat, lon] =
      stage.format === 'equirect' ? equirectPixelLatLon(geometry.width, geometry.height, x, y) : latLonOf(pixelDirection(geometry, face, x, y));
    for (const m of masks) {
      const rank = ranking.maskRanks[m] as number;
      if (rank <= best && (!record || maskHit[m])) continue;
      if (mask2dContains(stage.masks2d[m] as PlannedMask2d, lat, lon)) {
        if (rank > best) best = rank;
        if (record) maskHit[m] = true;
      }
    }
  }
  if (candidates.length > 0) {
    const at = depthIndexOf(geometry, stage.depth.geometry, face, x, y);
    let dir: Vec3 | null = null;
    for (const v of candidates) {
      const rank = ranking.volumeRanks[v.index] as number;
      if ((rank <= best && (!record || volumeHit[v.index])) || v.visible[at] === 0) continue;
      dir ??= rotateByQuat(stage.pose.siteQuaternion, pixelDirection(geometry, face, x, y));
      if (inCone(v.cone, dir) && rayEntry(v.volume, stage.pose.sitePosition, dir) !== null) {
        if (rank > best) best = rank;
        if (record) volumeHit[v.index] = true;
      }
    }
  }
  return best;
}

/** タイル 1 枚の対象と、変えるタイルか(1 px 広げた後に対象を持つか)。 */
export interface TileTargetResult extends TileChoice {
  readonly any: boolean;
  /** 画素ごとの判定に入ったか(外接円で間引いて見なかったタイルは偽)。 */
  readonly examined: boolean;
}

/**
 * 対象の段(機能設計 §3.16)。タイル k の周り 1 px を含めて対象を求め、8 近傍で広げてからタイルの範囲を取る(詳細設計 §4.15)。
 * 当たりの印は内側の画素(広げる前)だけで立てる。画素ごとに選ぶマスク(choice)は、8 近傍の画素の順位の最大とする
 * (マスクごとに 1 px 広げてから重なりの規則で選ぶのと同じ。順位は全順序なので、和集合の最大は各画素の最大の最大)。
 */
export function tileTargets(stage: TargetStage, base: BaseTile, k: number, hooks: Pick<PanoMaskHooks, 'onExamined'> = {}): TileTargetResult {
  const format = stage.format;
  const slot = slotOf(format, k);
  // 画像のエントリなので段を持つ。
  const level = slot.level as number;
  const geometry = levelOf(format, base, level);
  const face = slot.face ?? 0;
  const tw = geometry.tileWidth;
  const th = geometry.tileHeight;
  const left = slot.col * tw;
  const top = slot.row * th;
  const ew = tw + 2;
  const extended = new Uint16Array(ew * (th + 2));
  // タイルの周り 1 px を含む範囲の外接円に入り得ない 2D マスク・ボリュームは、このタイルでは画素ごとに見ない。
  const footprint = pixelFootprint(geometry, face, left - 1, top - 1, left + tw + 1, top + th + 1);
  const center = rotateByQuat(stage.pose.siteQuaternion, footprint.center);
  const { volumeRanks, maskRanks } = stage.ranking;
  const masks = stage.masks2d
    .flatMap((mask, m) => (footprintMayEnterMask2d(mask, footprint) ? [m] : []))
    .sort((a, b) => (maskRanks[b] as number) - (maskRanks[a] as number));
  const candidates = stage.volumes
    .filter((v) => footprintMayEnterCone(v.cone, center, footprint.radius))
    .sort((a, b) => (volumeRanks[b.index] as number) - (volumeRanks[a.index] as number));
  const examined = masks.length > 0 || candidates.length > 0;
  hooks.onExamined?.('tile', examined ? ew * (th + 2) : 0);
  if (examined) {
    for (let j = 0; j < th + 2; j++) {
      for (let i = 0; i < ew; i++) {
        const inner = i >= 1 && i <= tw && j >= 1 && j <= th;
        const p = wrapLevelPixel(geometry, face, left - 1 + i, top - 1 + j);
        extended[j * ew + i] = evaluatePixel(stage, geometry, p.face, p.x, p.y, inner, masks, candidates);
      }
    }
  }
  const before = new Uint8Array(tw * th);
  const after = new Uint8Array(tw * th);
  const choice = new Uint16Array(tw * th);
  let any = false;
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      before[y * tw + x] = extended[(y + 1) * ew + x + 1]! === 0 ? 0 : 1;
      const near = Math.max(
        extended[y * ew + x]!, extended[y * ew + x + 1]!, extended[y * ew + x + 2]!,
        extended[(y + 1) * ew + x]!, extended[(y + 1) * ew + x + 1]!, extended[(y + 1) * ew + x + 2]!,
        extended[(y + 2) * ew + x]!, extended[(y + 2) * ew + x + 1]!, extended[(y + 2) * ew + x + 2]!,
      );
      if (near !== 0) {
        after[y * tw + x] = 1;
        choice[y * tw + x] = near;
        any = true;
      }
    }
  }
  return { index: k, level, face: slot.face, row: slot.row, col: slot.col, geometry, left, top, before, after, choice, any, examined };
}

/**
 * 変えるタイルを復号し、段の大きさの仮定を確かめる(§4.13)。仮定と違えば Restart を返す(その大きさで初めからやり直す)。
 * 復号できなければ TileDecoder の誤り(TILE_FORMAT など)を投げる。
 */
export async function decodeChecked(opened: OpenedPanorama, tile: TileTargets): Promise<DecodedTile | Restart> {
  const decoded = await opened.decoder.decode(tile.index);
  if (decoded.geometry.tileWidth !== tile.geometry.tileWidth || decoded.geometry.tileHeight !== tile.geometry.tileHeight) {
    const accepted = opened.sizes.levelOf(0) as LevelGeometry;
    return new Restart({ tileWidth: accepted.tileWidth, tileHeight: accepted.tileHeight });
  }
  return decoded;
}

/** 平均色の対象の画素が最上段に 1 つも無いときの色(灰色 #808080)。 */
const FILL_FALLBACK_RGB: Rgb8 = [128, 128, 128];

/** 平均色を求める組の鍵: ボリュームはそれぞれ、2D マスクは全部で 1 つ。 */
function averageGroupOf(item: RankedMask): string {
  return item.kind === 'volume' ? `v${item.index}` : 'm';
}

/**
 * べた塗りの塗る色を順位ごとに決める(§4.16・§5.9 の手順 3)。返す配列は byRank と同じ並びで、fill でない順位は null。
 * `#rrggbb` はそのまま 8 ビットにする。`average` は、ボリュームはそれぞれ、平均色の 2D マスクは全部で 1 組として、最上段のタイルを番号の順に見て、
 * その組のマスクを当てる画素(1 px 広げた後に選んだマスク。塗る画素と同じ)の元の色を 8 ビットの整数で足し、チャネルごとに四捨五入する。
 * 対象が最上段に 1 つも無い組は灰色。平均色の組が無ければタイルを復号しない。段の大きさの仮定と違えば Restart を返す。
 * 書き出し(maskPanoramaWith)とプレビュー(PanoramaMaskSession.preview)が同じ関数で同じ色を求める。
 */
export async function panoFillColors(opened: OpenedPanorama, stage: TargetStage, base: BaseTile): Promise<(Rgb8 | null)[] | Restart> {
  const byRank = stage.ranking.byRank;
  const out: (Rgb8 | null)[] = byRank.map((item) => (item.process.method === 'fill' ? fillColorRgb(item.process.fillColor) : null));
  /** 順位(1 始まり)ごとの平均色の組の番号(平均色でなければ −1)。 */
  const groupOfRank = [-1];
  const groups: string[] = [];
  byRank.forEach((item) => {
    if (item.process.method !== 'fill' || item.process.fillColor !== 'average') {
      groupOfRank.push(-1);
      return;
    }
    const key = averageGroupOf(item);
    let g = groups.indexOf(key);
    if (g < 0) g = groups.push(key) - 1;
    groupOfRank.push(g);
  });
  if (groups.length === 0) return out;
  const sums = groups.map(() => ({ r: 0, g: 0, b: 0, n: 0 }));
  const topLevel = LEVEL_COUNT - 1;
  for (let k = 0; k < NVR_IMAGE_COUNT[opened.format]; k++) {
    if (slotOf(opened.format, k).level !== topLevel) continue;
    const tile = tileTargets(stage, base, k);
    if (!tile.any || !tile.choice.some((rank) => (groupOfRank[rank] as number) >= 0)) continue;
    const decoded = await decodeChecked(opened, tile);
    if (decoded instanceof Restart) return decoded;
    for (let p = 0; p < tile.choice.length; p++) {
      const g = groupOfRank[tile.choice[p] as number] as number;
      if (g < 0) continue;
      const sum = sums[g] as { r: number; g: number; b: number; n: number };
      sum.r += decoded.data[p * 3] as number;
      sum.g += decoded.data[p * 3 + 1] as number;
      sum.b += decoded.data[p * 3 + 2] as number;
      sum.n++;
    }
  }
  const averages = sums.map((sum): Rgb8 => {
    if (sum.n === 0) return FILL_FALLBACK_RGB;
    // 四捨五入(0.5 は切り上げ)を整数で: ⌊(2 × 和 + n) / 2n⌋。
    const round = (value: number): number => Math.floor((2 * value + sum.n) / (2 * sum.n));
    return [round(sum.r), round(sum.g), round(sum.b)];
  });
  return out.map((rgb, i) => {
    const g = groupOfRank[i + 1] as number;
    return g < 0 ? rgb : (averages[g] as Rgb8);
  });
}

/** 同じ処理で当てる画素の組(方式と強さ、べた塗りは塗る色が同じもの)。 */
interface ProcessGroup {
  readonly method: PanoramaProcess['method'];
  readonly strengthDeg: number;
  readonly fillRgb: Rgb8 | null;
  readonly secret: boolean;
  readonly target: Uint8Array;
}

/**
 * ぼかしの段(機能設計 §3.16・詳細設計 §4.15)。復号したタイルの対象(1 px 広げた後)を、画素ごとに選んだマスクの処理でぼかして符号化し直す。
 * 処理の組(方式・強さ・べた塗りの色)ごとに tile-blur.ts の blurTilePixels を 1 回ずつ呼び(縁付きのキャンバスは組ごとに作って捨てる)、
 * 組の対象の画素だけを 1 枚に合わせる。組が 1 つなら 1 回だけ呼ぶ。fills は panoFillColors の結果(順位 − 1 で引く)。
 * 符号化し直したバイト列が元と同じなら null(変えていないとする)。
 */
export async function blurTile(
  opened: OpenedPanorama,
  ranking: PanoRanking,
  tile: TileChoice,
  decoded: DecodedTile,
  hooks: Pick<PanoMaskHooks, 'onPixels'> = {},
  fills: readonly (Rgb8 | null)[] = [],
): Promise<Buffer | null> {
  const groups = new Map<string, ProcessGroup>();
  for (let p = 0; p < tile.choice.length; p++) {
    const rank = tile.choice[p] as number;
    if (rank === 0) continue;
    const { process } = ranking.byRank[rank - 1] as RankedMask;
    const fillRgb = process.method === 'fill' ? (fills[rank - 1] ?? FILL_FALLBACK_RGB) : null;
    const secret = process.method === 'fill' && process.fillColor === FILL_SECRET;
    const key = secret ? 'fill:secret' : fillRgb === null ? `${process.method}:${process.strengthDeg}` : `fill:${fillRgb.join(',')}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = { method: process.method, strengthDeg: process.strengthDeg, fillRgb, secret, target: new Uint8Array(tile.choice.length) };
      groups.set(key, group);
    }
    group.target[p] = 1;
  }
  let pixels: Buffer | null = null;
  for (const group of groups.values()) {
    if (group.method === 'none') continue;
    const blurred = await blurTilePixels(opened.sharp, opened.decoder, {
      index: tile.index,
      geometry: tile.geometry,
      face: tile.face ?? 0,
      left: tile.left,
      top: tile.top,
      target: group.target,
      method: group.method,
      strengthDeg: group.method === 'fill' ? null : group.strengthDeg,
      ...(group.fillRgb === null ? {} : { fillRgb: group.fillRgb }),
      ...(group.secret ? { secret: true } : {}),
    });
    if (pixels === null) {
      pixels = blurred.blurred;
      continue;
    }
    for (let p = 0; p < group.target.length; p++) {
      if (group.target[p] === 0) continue;
      pixels[p * 3] = blurred.blurred[p * 3] as number;
      pixels[p * 3 + 1] = blurred.blurred[p * 3 + 1] as number;
      pixels[p * 3 + 2] = blurred.blurred[p * 3 + 2] as number;
    }
  }
  if (pixels === null) pixels = Buffer.from(decoded.data);
  hooks.onPixels?.(tile.index, pixels);
  const encoded = await encodeTile(opened.sharp, pixels, decoded);
  return encoded.equals(opened.sources[tile.index] as Uint8Array) ? null : encoded;
}

/**
 * レポートの塗った色(§4.18): べた塗りを当てたマスク(変えたタイルで選ばれた順位のもの)を、ボリュームはプロジェクトの並びに 1 つずつ、
 * 続けて 2D マスクを色の設定の組(fillColor が同じもの。最初に現れた順)ごとに id を並べて 1 色にまとめる。
 */
export function panoFillsOf(
  ranking: PanoRanking,
  fills: readonly (Rgb8 | null)[],
  applied: ReadonlySet<number>,
  volumes: readonly Pick<PlannedVolume, 'id'>[],
  masks2d: readonly Pick<PlannedMask2d, 'id' | 'panorama'>[],
): PanoFill[] {
  const out: PanoFill[] = [];
  volumes.forEach((v, i) => {
    const rank = ranking.volumeRanks[i] as number;
    const rgb = fills[rank - 1] ?? null;
    if (rgb !== null && applied.has(rank)) out.push({ ids: [v.id], rgb });
  });
  const groups = new Map<string, { ids: string[]; rgb: Rgb8 }>();
  masks2d.forEach((m, i) => {
    const rank = ranking.maskRanks[i] as number;
    const rgb = fills[rank - 1] ?? null;
    if (rgb === null || !applied.has(rank)) return;
    const group = groups.get(m.panorama.fillColor);
    if (group === undefined) groups.set(m.panorama.fillColor, { ids: [m.id], rgb });
    else group.ids.push(m.id);
  });
  for (const group of groups.values()) out.push({ ids: group.ids, rgb: group.rgb });
  return out;
}

/**
 * nvrMask の本体(§5.9)。
 * 1. nvr を解析し(NvrArchive.parse)、深度タイルを全部復号して大きさを検査する(projection.ts の checkDepthTiles)。
 * 2. ボリュームごとに隠れと見えを求める。3. 段ごと・タイルごとに対象を求め、変えるタイルをぼかして setEntry する。
 * 4. 変えたタイルが無ければ changed: false と当たりを返し、あれば pack したバイト列と変えたタイル(index の昇順)を返す。
 */
export async function maskPanorama(bytes: Uint8Array, job: PanoMaskJob): Promise<PanoMaskOutcome> {
  return maskPanoramaWith(bytes, job);
}

/** maskPanorama に試験用の差し替え口を足したもの。見え・対象・ぼかしの 3 段(詳細設計 §3.12)を続けて呼ぶ。 */
export async function maskPanoramaWith(bytes: Uint8Array, job: PanoMaskJob, hooks: PanoMaskHooks = {}): Promise<PanoMaskOutcome> {
  const opened = await openPanorama(bytes, job.format, job.entry, hooks);
  const { format, depth, archive } = opened;
  if (job.volumes.length === 0 && job.masks2d.length === 0) return { changed: false, hits: { volumes: [], masks2d: [] } };

  let base = await assumeBaseTile(opened.decoder, format, depth.geometry);
  const ranking = panoRanking(job.volumes, job.masks2d);
  for (;;) {
    const top = levelOf(format, base, LEVEL_COUNT - 1);
    const stage: TargetStage = {
      pose: job,
      format,
      depth,
      volumes: computeVisibility(job, job.volumes, job.settings.occlusion, top, depth, hooks),
      masks2d: job.masks2d,
      ranking,
      volumeHit: job.volumes.map(() => false),
      maskHit: job.masks2d.map(() => false),
    };

    // べた塗りの塗る色を先に決める(平均色は最上段の対象から組ごとに 1 色。§5.9 の手順 3)。
    const fills = await panoFillColors(opened, stage, base);
    if (fills instanceof Restart) {
      base = fills.base;
      continue;
    }
    const changed: ChangedTile[] = [];
    const applied = new Set<number>();
    let restart: Restart | null = null;
    for (let k = 0; k < NVR_IMAGE_COUNT[format]; k++) {
      const tile = tileTargets(stage, base, k, hooks);
      hooks.onTile?.(withoutFlags(tile));
      if (!tile.any) continue;
      // 変えるタイルを復号する(段の大きさの検査)。最初の 1 枚で決まった大きさが仮定と違えば、その大きさでやり直す。
      const decoded = await decodeChecked(opened, tile);
      if (decoded instanceof Restart) {
        restart = decoded;
        break;
      }
      const encoded = await blurTile(opened, ranking, tile, decoded, hooks, fills);
      // 符号化し直したバイト列が元と同じなら変えていないとする(差し替えず、変えたタイルに載せない。当たりは残す。§4.15)。
      if (encoded === null) continue;
      for (const rank of tile.choice) if (rank !== 0) applied.add(rank);
      archive.setEntry(k, encoded);
      changed.push({ index: k, level: tile.level, face: tile.face, row: tile.row, col: tile.col });
    }
    if (restart !== null) {
      base = restart.base;
      continue;
    }

    const hits = {
      volumes: job.volumes.filter((_, i) => stage.volumeHit[i]).map((v) => v.id),
      masks2d: job.masks2d.filter((_, i) => stage.maskHit[i]).map((m) => m.id),
    };
    if (changed.length === 0) return { changed: false, hits };
    return { changed: true, hits, bytes: archive.pack(), tiles: changed, fills: panoFillsOf(ranking, fills, applied, job.volumes, job.masks2d) };
  }
}

/** onTile へ渡す形(TileTargets だけ。試験の比較に any・examined・choice を混ぜない)。 */
function withoutFlags(tile: TileTargetResult): TileTargets {
  const { any: _any, examined: _examined, choice: _choice, ...rest } = tile;
  return rest;
}

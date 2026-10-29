// パノラマのマスク(詳細設計 §4.15・§5.9)。nvr を解析し、深度で隠れを求め、段ごと・タイルごとに対象の画素を決めて、
// 変えるタイルだけを tile-blur.ts でぼかして差し替え、梱包する。worker の中でも主スレッドでも同じに動く純粋な計算にする
// (受けるのは計画が作った値だけ。§1.1)。
import type { Vec3 } from '../bundle/transform.ts';
import { NVR_IMAGE_COUNT, slotOf, type NvrFormat } from '../nvr/layout.ts';
import { NvrArchive } from '../nvr/nvr-archive.ts';
import { equirectPixelLatLon, inCone, latLonOf, mask2dContains, rayEntry, sphereCone, type Cone } from './geometry.ts';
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
import { blurTilePixels, encodeTile, loadSharp, TileDecoder, wrapLevelPixel } from './tile-blur.ts';
import type { ChangedTile, PanoMaskJob, PanoMaskOutcome, PlannedVolume } from './types.ts';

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
interface DepthImage {
  readonly geometry: DepthGeometry;
  readonly values: Uint32Array;
}

/** 深度タイルを全部復号し、大きさを検査して 1 枚(キューブは面ごと)に並べる(§5.9 の 1)。 */
function assembleDepth(archive: NvrArchive, entry: string): DepthImage {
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
interface BaseTile {
  readonly tileWidth: number;
  readonly tileHeight: number;
}

/**
 * 段の大きさの仮定を、読める最初の画像タイルの見出し(画素は復号しない)から決める。対象を求めるには段の大きさが要るが、
 * 画像タイルの大きさの検査は変えるタイルを復号した時に行う(§4.13)ため、検査の前の仮定として使う。
 * 最初に変えるタイルを復号して決まった大きさが仮定と違えば、その大きさで初めからやり直す。読めるタイルが無ければ深度の大きさを使う。
 */
async function assumeBaseTile(decoder: TileDecoder, format: NvrFormat, depth: DepthGeometry): Promise<BaseTile> {
  for (let k = 0; k < NVR_IMAGE_COUNT[format]; k++) {
    const size = await decoder.headerSize(k);
    if (size === null) continue;
    const tileWidth = size.width / 2 ** (slotOf(format, k).level as number);
    if (!Number.isInteger(tileWidth) || (format === 'cubemap' && tileWidth % 2 !== 0)) continue;
    return { tileWidth, tileHeight: format === 'equirect' ? tileWidth : tileWidth / 2 };
  }
  return { tileWidth: depth.tileWidth, tileHeight: depth.tileHeight };
}

function levelOf(format: NvrFormat, base: BaseTile, level: number): LevelGeometry {
  const scale = 2 ** level;
  return levelGeometry(format, level, base.tileWidth * scale, base.tileHeight * scale);
}

/** 段の画素の中心の局所座標の方向。 */
function pixelDirection(geometry: LevelGeometry, face: number, x: number, y: number): Vec3 {
  return geometry.format === 'equirect'
    ? equirectDirection(geometry.width, geometry.height, x + 0.5, y + 0.5)
    : cubeDirection(geometry.width, face, x + 0.5, y + 0.5);
}

/** 段の画素 → その中心を含む深度の画素の番号(面の順に並べた深度の上)。 */
function depthIndexOf(geometry: LevelGeometry, depth: DepthGeometry, face: number, x: number, y: number): number {
  const dx = depthPixelOf(geometry.width, depth.width, x);
  const dy = depthPixelOf(geometry.height, depth.height, y);
  return (face * depth.height + dy) * depth.width + dx;
}

/** ボリュームの見え(広げた後)。 */
interface VolumeVisibility {
  /** job.volumes の中の位置。 */
  readonly index: number;
  readonly volume: PlannedVolume;
  readonly cone: Cone;
  readonly visible: Uint8Array;
}

/**
 * ボリュームごとに隠れと見えを求める(§4.15)。最上段の円錐の中の画素の t_in を深度の画素ごとに最小で集め、
 * 隠れでなければ見えるとして marginPx 回広げる。円錐の中に画素が無いボリュームは飛ばす(§5.9 の 2)。
 */
function computeVisibility(job: PanoMaskJob, top: LevelGeometry, depth: DepthImage): VolumeVisibility[] {
  const origin = job.sitePosition;
  const volumes = job.volumes.map((volume) => ({ volume, cone: sphereCone(volume.sphere, origin) }));
  if (volumes.length === 0) return [];
  const count = depth.values.length;
  const nearest = volumes.map(() => new Float32Array(count).fill(Number.POSITIVE_INFINITY));
  const seen = volumes.map(() => false);
  for (let f = 0; f < faceCount(top.format); f++) {
    for (let y = 0; y < top.height; y++) {
      for (let x = 0; x < top.width; x++) {
        const dir = rotateByQuat(job.siteQuaternion, pixelDirection(top, f, x, y));
        let at = -1;
        volumes.forEach(({ volume, cone }, i) => {
          if (!inCone(cone, dir)) return;
          seen[i] = true;
          const t = rayEntry(volume, origin, dir);
          if (t === null) return;
          if (at < 0) at = depthIndexOf(top, depth.geometry, f, x, y);
          const table = nearest[i] as Float32Array;
          if (t < (table[at] as number)) table[at] = t;
        });
      }
    }
  }
  const { toleranceM, marginPx } = job.settings.occlusion;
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

/** タイル 1 枚の対象(試験で段全体の対象を組むために渡す)。 */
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
}

/** 段の大きさの仮定が、最初に変えるタイルを復号して決まった大きさと違った(その大きさでやり直す)。 */
class Restart {
  readonly base: BaseTile;
  constructor(base: BaseTile) {
    this.base = base;
  }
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

/** maskPanorama に試験用の差し替え口を足したもの。 */
export async function maskPanoramaWith(bytes: Uint8Array, job: PanoMaskJob, hooks: PanoMaskHooks = {}): Promise<PanoMaskOutcome> {
  const sharp = await loadSharp();
  const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const archive = NvrArchive.parse(buffer, job.format, { entry: job.entry });
  const format = archive.format;
  const depth = assembleDepth(archive, job.entry);
  if (job.volumes.length === 0 && job.masks2d.length === 0) return { changed: false, hits: { volumes: [], masks2d: [] } };

  // 縁にはいつも元のバイト列を使う(setEntry の前に並びを取っておく)。
  const sources = archive.entries.map((e) => e.data);
  const sizes = new LevelSizes(format, job.entry, depth.geometry);
  const decoder = new TileDecoder(sharp, sources, job.entry, sizes, {
    ...(hooks.tileCacheBytes === undefined ? {} : { cacheBytes: hooks.tileCacheBytes }),
    ...(hooks.onDecode === undefined ? {} : { onDecode: hooks.onDecode }),
  });
  let base = await assumeBaseTile(decoder, format, depth.geometry);

  for (;;) {
    const top = levelOf(format, base, LEVEL_COUNT - 1);
    const volumes = computeVisibility(job, top, depth);
    const volumeHit = job.volumes.map(() => false);
    const maskHit = job.masks2d.map(() => false);

    /** 段の画素 (face, x, y) が対象か。record なら当たった id を記録する(広げる前の対象。§4.15)。 */
    const evaluate = (geometry: LevelGeometry, face: number, x: number, y: number, record: boolean): boolean => {
      let hit = false;
      if (job.masks2d.length > 0) {
        const [lat, lon] =
          format === 'equirect' ? equirectPixelLatLon(geometry.width, geometry.height, x, y) : latLonOf(pixelDirection(geometry, face, x, y));
        for (let m = 0; m < job.masks2d.length; m++) {
          if (hit && (!record || maskHit[m])) continue;
          if (mask2dContains(job.masks2d[m] as PanoMaskJob['masks2d'][number], lat, lon)) {
            hit = true;
            if (record) maskHit[m] = true;
          }
        }
      }
      if (volumes.length > 0) {
        const at = depthIndexOf(geometry, depth.geometry, face, x, y);
        let dir: Vec3 | null = null;
        for (const v of volumes) {
          if ((hit && (!record || volumeHit[v.index])) || v.visible[at] === 0) continue;
          dir ??= rotateByQuat(job.siteQuaternion, pixelDirection(geometry, face, x, y));
          if (inCone(v.cone, dir) && rayEntry(v.volume, job.sitePosition, dir) !== null) {
            hit = true;
            if (record) volumeHit[v.index] = true;
          }
        }
      }
      return hit;
    };

    const changed: ChangedTile[] = [];
    let restart: Restart | null = null;
    for (let k = 0; k < NVR_IMAGE_COUNT[format] && restart === null; k++) {
      const slot = slotOf(format, k);
      // 画像のエントリなので段を持つ。
      const level = slot.level as number;
      const geometry = levelOf(format, base, level);
      const face = slot.face ?? 0;
      const tw = geometry.tileWidth;
      const th = geometry.tileHeight;
      const left = slot.col * tw;
      const top = slot.row * th;
      // タイルの周り 1 px を含めて対象を求め、8 近傍で広げてからタイルの範囲を取る(§4.15)。
      const ew = tw + 2;
      const extended = new Uint8Array(ew * (th + 2));
      for (let j = 0; j < th + 2; j++) {
        for (let i = 0; i < ew; i++) {
          const inner = i >= 1 && i <= tw && j >= 1 && j <= th;
          const p = wrapLevelPixel(geometry, face, left - 1 + i, top - 1 + j);
          if (evaluate(geometry, p.face, p.x, p.y, inner)) extended[j * ew + i] = 1;
        }
      }
      const before = new Uint8Array(tw * th);
      const after = new Uint8Array(tw * th);
      let any = false;
      for (let y = 0; y < th; y++) {
        for (let x = 0; x < tw; x++) {
          before[y * tw + x] = extended[(y + 1) * ew + x + 1] as number;
          const near =
            extended[y * ew + x]! | extended[y * ew + x + 1]! | extended[y * ew + x + 2]! |
            extended[(y + 1) * ew + x]! | extended[(y + 1) * ew + x + 1]! | extended[(y + 1) * ew + x + 2]! |
            extended[(y + 2) * ew + x]! | extended[(y + 2) * ew + x + 1]! | extended[(y + 2) * ew + x + 2]!;
          if (near !== 0) {
            after[y * tw + x] = 1;
            any = true;
          }
        }
      }
      hooks.onTile?.({ index: k, level, face: slot.face, row: slot.row, col: slot.col, geometry, left, top, before, after });
      if (!any) continue;

      // 変えるタイルを復号する(段の大きさの検査)。最初の 1 枚で決まった大きさが仮定と違えば、その大きさでやり直す。
      const decoded = await decoder.decode(k);
      if (decoded.geometry.tileWidth !== tw || decoded.geometry.tileHeight !== th) {
        const accepted = sizes.levelOf(0) as LevelGeometry;
        restart = new Restart({ tileWidth: accepted.tileWidth, tileHeight: accepted.tileHeight });
        break;
      }
      const blurred = await blurTilePixels(sharp, decoder, {
        index: k,
        geometry,
        face,
        left,
        top,
        target: after,
        method: job.settings.panorama.method,
        strengthDeg: job.settings.panorama.strengthDeg,
      });
      hooks.onPixels?.(k, blurred.blurred);
      const encoded = await encodeTile(sharp, blurred.blurred, decoded);
      // 符号化し直したバイト列が元と同じなら変えていないとする(差し替えず、変えたタイルに載せない。当たりは残す。§4.15)。
      if (encoded.equals(sources[k] as Uint8Array)) continue;
      archive.setEntry(k, encoded);
      changed.push({ index: k, level, face: slot.face, row: slot.row, col: slot.col });
    }
    if (restart !== null) {
      base = restart.base;
      continue;
    }

    const hits = {
      volumes: job.volumes.filter((_, i) => volumeHit[i]).map((v) => v.id),
      masks2d: job.masks2d.filter((_, i) => maskHit[i]).map((m) => m.id),
    };
    if (changed.length === 0) return { changed: false, hits };
    return { changed: true, hits, bytes: archive.pack(), tiles: changed };
  }
}

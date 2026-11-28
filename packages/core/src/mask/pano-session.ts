// 編集から使うパノラマのマスクの口(詳細設計 §3.12・機能設計 §3.16)。書き出しと同じ見え・対象・ぼかしの 3 段(pano-mask.ts)を、
// 重ね表示・当たりの数え上げ・プレビューの 3 つの口に分けて出す。重ね表示と数え上げはパノラマへの処理を見ず、渡されたボリュームを
// 当てるものとして扱う。プレビューは書き出しと同じく、それぞれのパノラマへの処理で当て、「無し」のボリュームを除く。
// sharp を辿るので Electron の中では呼ばない(呼ぶのは CLI の mask-service だけ。詳細設計 §1.8 の不変条件)。
import { throwIfAborted } from '../errors.ts';
import { NVR_IMAGE_COUNT, slotOf, type NvrFormat } from '../nvr/layout.ts';
import { inCone, rayEntry } from './geometry.ts';
import {
  assumeBaseTile,
  BLOCK_FOOTPRINT_CELL_PX,
  blurTile,
  panoFillColors,
  panoRanking,
  cameraInside,
  computeVisibility,
  decodeChecked,
  depthLookup,
  footprintMayEnterCone,
  footprintMayEnterSilhouette,
  levelOf,
  openPanorama,
  pixelDirection,
  pixelFootprint,
  Restart,
  silhouettePlanes,
  tileTargets,
  VISIBILITY_BLOCK,
  type BaseTile,
  type DepthLookup,
  type OpenedPanorama,
  type PanoPose,
  type TargetStage,
  type VolumeVisibility,
} from './pano-mask.ts';
import { LEVEL_COUNT, rotateByQuat, type LevelGeometry } from './projection.ts';
import type { ExportSettings, PlannedMask2d, PlannedVolume } from './types.ts';

/** 区分の矩形(段の上の画素。classes は width × height の行優先で 0 当たらない・1 当たって見えている・2 当たって隠れる)。 */
export interface OverlayRect {
  /** キューブの面(正距円筒は 0)。 */
  readonly face: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly classes: Uint8Array;
}

export interface OverlayResult {
  readonly format: NvrFormat;
  /** 区分を出した段の大きさ(キューブは面の一辺)。 */
  readonly width: number;
  readonly height: number;
  /** 渡したボリュームの順。当たる画素が 1 つも無いボリュームは rects が空。 */
  readonly volumes: readonly { readonly id: string; readonly rects: readonly OverlayRect[] }[];
}

export interface OverlayOptions {
  /** 区分を出す段(0〜3)。 */
  readonly level: number;
  /** 見えの段を最下段の画素で求める(ドラッグの追従用)。 */
  readonly coarse: boolean;
}

export interface HitsResult {
  /** 当たったボリュームの id(渡した順)。 */
  readonly volumes: readonly string[];
  /** 判定に入ったタイルの数(打ち切りが効いたかを試験で観測するための診断。当たりには関わらない)。 */
  readonly examinedTiles: number;
}

export interface PreviewTile {
  readonly index: number;
  readonly mime: 'image/jpeg' | 'image/webp';
  readonly data: Buffer;
}

/** パノラマ 1 枚の nvr を開いた状態。深度と段の大きさの仮定を持ち、3 つの口で使い回す。 */
export class PanoramaMaskSession {
  readonly #opened: OpenedPanorama;
  readonly #pose: PanoPose;
  #base: BaseTile;

  private constructor(opened: OpenedPanorama, pose: PanoPose, base: BaseTile) {
    this.#opened = opened;
    this.#pose = pose;
    this.#base = base;
  }

  /**
   * §5.9 の手順 1 と §4.13 の仮定まで。失敗は書き出しと同じコード(NVR_FORMAT・DEPTH_FORMAT など)。
   * pose はパノラマのサイト座標の姿勢(書き出しの PanoMaskJob の sitePosition・siteQuaternion と同じ値)。
   */
  static async open(bytes: Uint8Array, format: NvrFormat, entry: string, pose: PanoPose): Promise<PanoramaMaskSession> {
    const opened = await openPanorama(bytes, format, entry);
    const base = await assumeBaseTile(opened.decoder, opened.format, opened.depth.geometry);
    return new PanoramaMaskSession(opened, { sitePosition: pose.sitePosition, siteQuaternion: pose.siteQuaternion }, base);
  }

  get format(): NvrFormat {
    return this.#opened.format;
  }

  /** 重ね表示の口(機能設計 §3.16)。区分は対象の段と同じ判定(画素の中心の視線と、余裕で広げた後の見えの印)で、1 px の広げは入れない。 */
  async overlay(volumes: readonly PlannedVolume[], occlusion: ExportSettings['occlusion'], options: OverlayOptions): Promise<OverlayResult> {
    const { format, depth } = this.#opened;
    const visibilityLevel = options.coarse ? 0 : LEVEL_COUNT - 1;
    const visibility = computeVisibility(this.#pose, volumes, occlusion, levelOf(format, this.#base, visibilityLevel), depth);
    const geometry = levelOf(format, this.#base, options.level);
    const byIndex = new Map(visibility.map((v) => [v.index, v]));
    return {
      format,
      width: geometry.width,
      height: geometry.height,
      volumes: volumes.map((volume, i) => {
        const v = byIndex.get(i);
        return { id: volume.id, rects: v === undefined ? [] : classify(this.#pose, geometry, depth.geometry, v) };
      }),
    };
  }

  /**
   * 当たりの数え上げの口。対象の段の判定をタイルの順(書き出しと同じ)に行い、全ボリュームが当たった時点で打ち切る。
   * 対象を持った最初のタイルだけは書き出しと同じく復号し、段の大きさの仮定と違えばやり直す(画素は見ない)。
   */
  async hits(volumes: readonly PlannedVolume[], occlusion: ExportSettings['occlusion']): Promise<HitsResult> {
    const { format, depth } = this.#opened;
    if (volumes.length === 0) return { volumes: [], examinedTiles: 0 };
    for (;;) {
      const top = levelOf(format, this.#base, LEVEL_COUNT - 1);
      const stage: TargetStage = {
        pose: this.#pose,
        format,
        depth,
        volumes: computeVisibility(this.#pose, volumes, occlusion, top, depth),
        masks2d: [],
        // 数え上げは処理を見ないので、順位は一覧の並び(当たりの印は順位によらず立つ)。
        ranking: { volumeRanks: volumes.map((_, i) => i + 1), maskRanks: [], byRank: volumes.map((v, index) => ({ kind: 'volume' as const, index, process: v.panorama })) },
        volumeHit: volumes.map(() => false),
        maskHit: [],
      };
      let examinedTiles = 0;
      let checked = false;
      let restart: Restart | null = null;
      for (let k = 0; k < NVR_IMAGE_COUNT[format]; k++) {
        const tile = tileTargets(stage, this.#base, k);
        if (tile.examined) examinedTiles++;
        if (tile.any && !checked) {
          checked = true;
          const decoded = await decodeChecked(this.#opened, tile);
          if (decoded instanceof Restart) {
            restart = decoded;
            break;
          }
        }
        if (stage.volumeHit.every(Boolean)) break;
      }
      if (restart !== null) {
        this.#base = restart.base;
        continue;
      }
      return { volumes: volumes.filter((_, i) => stage.volumeHit[i]).map((v) => v.id), examinedTiles };
    }
  }

  /**
   * プレビューの口。最上段のタイルだけを書き出しと同じ順と処理で作り、符号化し直して元と同じバイト列のタイルは返さない(§4.15)。
   * signal はタイルの区切りごとに見て、中断なら ABORTED。
   */
  async preview(
    allVolumes: readonly PlannedVolume[],
    masks2d: readonly PlannedMask2d[],
    settings: ExportSettings,
    options: { readonly signal?: AbortSignal } = {},
  ): Promise<PreviewTile[]> {
    const { format, depth } = this.#opened;
    throwIfAborted(options.signal);
    const volumes = allVolumes.filter((v) => v.panorama.method !== 'none');
    if (volumes.length === 0 && masks2d.length === 0) return [];
    const topLevel = LEVEL_COUNT - 1;
    const ranking = panoRanking(volumes, masks2d);
    for (;;) {
      const top = levelOf(format, this.#base, topLevel);
      const stage: TargetStage = {
        pose: this.#pose,
        format,
        depth,
        volumes: computeVisibility(this.#pose, volumes, settings.occlusion, top, depth),
        masks2d,
        ranking,
        volumeHit: volumes.map(() => false),
        maskHit: masks2d.map(() => false),
      };
      // べた塗りの塗る色は書き出しと同じ関数で同じ色を求める(プレビューのタイルを書き出しの同じ番号のタイルとバイト一致させるため。§4.16)。
      const fills = await panoFillColors(this.#opened, stage, this.#base);
      throwIfAborted(options.signal);
      if (fills instanceof Restart) {
        this.#base = fills.base;
        continue;
      }
      const out: PreviewTile[] = [];
      let restart: Restart | null = null;
      for (let k = 0; k < NVR_IMAGE_COUNT[format]; k++) {
        if (slotOf(format, k).level !== topLevel) continue;
        throwIfAborted(options.signal);
        const tile = tileTargets(stage, this.#base, k);
        if (!tile.any) continue;
        const decoded = await decodeChecked(this.#opened, tile);
        if (decoded instanceof Restart) {
          restart = decoded;
          break;
        }
        const encoded = await blurTile(this.#opened, ranking, tile, decoded, {}, fills);
        throwIfAborted(options.signal);
        if (encoded === null) continue;
        out.push({ index: k, mime: decoded.format === 'webp' ? 'image/webp' : 'image/jpeg', data: encoded });
      }
      if (restart !== null) {
        this.#base = restart.base;
        continue;
      }
      return out;
    }
  }
}

/** 区分の画素の集まり(面ごと、区画ごとに持つ)。 */
interface FaceBlocks {
  readonly face: number;
  /** 区画の左上の画素と、区画の幅・高さの区分。 */
  readonly blocks: { readonly bx: number; readonly by: number; readonly w: number; readonly h: number; readonly classes: Uint8Array }[];
}

/** ボリューム 1 つの区分を段 geometry で求め、当たる範囲を囲む矩形にする。 */
function classify(pose: PanoPose, geometry: LevelGeometry, depth: TargetStage['depth']['geometry'], v: VolumeVisibility): OverlayRect[] {
  const faces: FaceBlocks[] = [];
  const faceCount = geometry.format === 'equirect' ? 1 : 6;
  const lookup = depthLookup(geometry, depth);
  // カメラを囲むボリュームはどの視線も当たる(rayEntry が 0。§4.15)ので、視線を求めずに全画素を当たりとする。
  const surrounding = cameraInside(v, pose.sitePosition);
  // 見込む面の外の区画の画素はどれも視線が柱に当たらない(§4.15)ので、外接円で飛ばしても区分は同じ。
  const planes = surrounding ? [] : silhouettePlanes(v.volume, pose.sitePosition);
  for (let f = 0; f < faceCount; f++) {
    const found: FaceBlocks = { face: f, blocks: [] };
    for (let by = 0; by < geometry.height; by += VISIBILITY_BLOCK) {
      for (let bx = 0; bx < geometry.width; bx += VISIBILITY_BLOCK) {
        const ex = Math.min(geometry.width, bx + VISIBILITY_BLOCK);
        const ey = Math.min(geometry.height, by + VISIBILITY_BLOCK);
        if (!v.cone.all || planes.length > 0) {
          const footprint = pixelFootprint(geometry, f, bx, by, ex, ey, BLOCK_FOOTPRINT_CELL_PX);
          const center = rotateByQuat(pose.siteQuaternion, footprint.center);
          if (!footprintMayEnterCone(v.cone, center, footprint.radius) || !footprintMayEnterSilhouette(planes, center, footprint.radius)) continue;
        }
        const classes = classifyBlock(pose, geometry, lookup, v, surrounding, f, bx, by, ex, ey);
        if (classes !== null) found.blocks.push({ bx, by, w: ex - bx, h: ey - by, classes });
      }
    }
    if (found.blocks.length > 0) faces.push(found);
  }
  const rects: OverlayRect[] = [];
  for (const face of faces) {
    const ranges = geometry.format === 'equirect' ? columnRanges(face, geometry.width) : [[0, geometry.width - 1] as const];
    for (const [c0, c1] of ranges) {
      const rect = boundsWithin(face, c0, c1);
      if (rect !== null) rects.push(rect);
    }
  }
  return rects;
}

/**
 * 区画 [bx, ex) × [by, ey) の区分(当たる画素が無ければ null)。画素の 2 重の繰り返しを区画ごとに呼ぶ関数に分けるのは、1 度だけ呼ぶ
 * classify の中に置くと V8 が内側の繰り返しだけを途中から最適化し(OSR)、出るたびに最適化を捨てて遅くなるため(computeVisibility と同じ。詳細設計 §4.15)。
 */
function classifyBlock(
  pose: PanoPose,
  geometry: LevelGeometry,
  lookup: DepthLookup,
  v: VolumeVisibility,
  surrounding: boolean,
  f: number,
  bx: number,
  by: number,
  ex: number,
  ey: number,
): Uint8Array | null {
  const w = ex - bx;
  const classes = new Uint8Array(w * (ey - by));
  let any = false;
  const { faceSize, rows, columns } = lookup;
  for (let y = by; y < ey; y++) {
    const row = f * faceSize + (rows[y] as number);
    for (let x = bx; x < ex; x++) {
      if (!surrounding) {
        const dir = rotateByQuat(pose.siteQuaternion, pixelDirection(geometry, f, x, y));
        if (!inCone(v.cone, dir) || rayEntry(v.volume, pose.sitePosition, dir) === null) continue;
      }
      classes[(y - by) * w + (x - bx)] = v.visible[row + (columns[x] as number)] === 0 ? 2 : 1;
      any = true;
    }
  }
  return any ? classes : null;
}

/**
 * 正距円筒の列の範囲: 当たる列を輪として見て、最も長い空きの列で切る。空きが継ぎ目(列 W − 1 と 0 の間)をまたがなければ
 * 継ぎ目で 2 つに分ける(±180° をまたぐ範囲。詳細設計 §3.12)。
 */
function columnRanges(face: FaceBlocks, width: number): (readonly [number, number])[] {
  const used = new Uint8Array(width);
  for (const b of face.blocks) {
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) if (b.classes[y * b.w + x] !== 0) used[b.bx + x] = 1;
    }
  }
  // 最も長い空きの輪の区間 [start, start + length)。
  let bestStart = -1;
  let bestLength = 0;
  const first = used.indexOf(1);
  if (first < 0) return [];
  for (let i = 0; i < width; i++) {
    const at = (first + i) % width;
    if (used[at] !== 0) continue;
    let length = 0;
    while (length < width && used[(at + length) % width] === 0) length++;
    if (length > bestLength) {
      bestLength = length;
      bestStart = at;
    }
    i += length - 1;
  }
  if (bestLength === 0) return [[0, width - 1]];
  const gapEnd = bestStart + bestLength - 1;
  // 空きが継ぎ目をまたぐ(または端に接する)なら 1 つ。
  if (gapEnd >= width - 1 || bestStart === 0) return [[0, width - 1]];
  return [
    [0, bestStart - 1],
    [gapEnd + 1, width - 1],
  ];
}

/** 面の区分のうち列 [c0, c1] にある画素を囲む矩形(無ければ null)。 */
function boundsWithin(face: FaceBlocks, c0: number, c1: number): OverlayRect | null {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = -1;
  let y1 = -1;
  for (const b of face.blocks) {
    for (let y = 0; y < b.h; y++) {
      for (let x = 0; x < b.w; x++) {
        const gx = b.bx + x;
        if (gx < c0 || gx > c1 || b.classes[y * b.w + x] === 0) continue;
        x0 = Math.min(x0, gx);
        x1 = Math.max(x1, gx);
        y0 = Math.min(y0, b.by + y);
        y1 = Math.max(y1, b.by + y);
      }
    }
  }
  if (x1 < 0) return null;
  const width = x1 - x0 + 1;
  const height = y1 - y0 + 1;
  const classes = new Uint8Array(width * height);
  for (const b of face.blocks) {
    for (let y = 0; y < b.h; y++) {
      const gy = b.by + y;
      if (gy < y0 || gy > y1) continue;
      for (let x = 0; x < b.w; x++) {
        const gx = b.bx + x;
        if (gx < x0 || gx > x1) continue;
        const c = b.classes[y * b.w + x] as number;
        if (c !== 0) classes[(gy - y0) * width + (gx - x0)] = c;
      }
    }
  }
  return { face: face.face, x: x0, y: y0, width, height, classes };
}

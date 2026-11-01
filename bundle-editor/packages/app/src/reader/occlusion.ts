// マーカーの隠れ(詳細設計 §4.21・機能設計 §4.12)。円盤の中心と縁の 4 点(サイト座標の ±x・±y に 0.25 m)を見て、
// cam_head から点への方向を siteQuaternion の逆回転で局所座標へ移し、深度の画素 s を引く。s が 0 か s ≥ d − 0.3 m なら見えている。
import type { DepthMap, NvrArchive } from '@bundle-editor/core';
import type { PanoDepthImage } from '../shared/protocol.ts';
import {
  pixelOfDirection,
  regionCell,
  REGION_COUNT,
  rotateByQuatInverse,
  type PanoFormat,
  type Quat,
  type Vec3,
} from '../shared/pano-geometry.ts';

export const MARKER_RADIUS_M = 0.25;
export const OCCLUSION_TOLERANCE_M = 0.3;

/** 円盤の中心と縁の 4 点。 */
export function markerSamplePoints(footprint: Vec3): Vec3[] {
  const [x, y, z] = footprint;
  const r = MARKER_RADIUS_M;
  return [
    [x, y, z],
    [x + r, y, z],
    [x - r, y, z],
    [x, y + r, z],
    [x, y - r, z],
  ];
}

/** 深度の最初の番号(正距円筒 128、キューブ 192)。 */
const DEPTH_BASE = { equirect: 128, cubemap: 192 } as const satisfies Record<PanoFormat, number>;

/** 1 地点の深度を、当たったタイルだけ復号して引く。 */
export class DepthLookup {
  readonly #format: PanoFormat;
  readonly #archive: NvrArchive;
  readonly #tiles = new Map<number, DepthMap>();

  constructor(format: PanoFormat, archive: NvrArchive) {
    this.#format = format;
    this.#archive = archive;
  }

  #tile(region: number): DepthMap {
    let tile = this.#tiles.get(region);
    if (tile === undefined) {
      tile = this.#archive.decodeDepth(DEPTH_BASE[this.#format] + region);
      this.#tiles.set(region, tile);
    }
    return tile;
  }

  /** 局所座標の方向 d の深度(m。0 は距離なし)。 */
  depthAt(d: Vec3): number {
    // まず大きさに依らない区画を求め、そのタイルの大きさで画素を引き直す(境目で区画が変われば、そちらを使う)。
    // タイルを替えるたびに、そのタイルの大きさで画素の位置を求め直す(前のタイルの大きさの位置を使わない)。区画が変わるのは 2 回までで打ち切る。
    let region = pixelOfDirection(this.#format, d, 64, this.#format === 'equirect' ? 64 : 32).region;
    let tile = this.#tile(region);
    let p = pixelOfDirection(this.#format, d, tile.width, tile.height);
    for (let changes = 0; p.region !== region && changes < 2; changes++) {
      region = p.region;
      tile = this.#tile(region);
      p = pixelOfDirection(this.#format, d, tile.width, tile.height);
    }
    // p はこのタイルの大きさで求めたので、画素はいつもタイルの中にある(pixelOfDirection が端で範囲に丸める)。
    return tile.values[p.py * tile.width + p.px]! / 1000;
  }

  /** 全区画のタイルを 1 枚に並べた画像(詳細設計 §4.72)。大きさの違うタイルは最近傍で広げる。復号できなければ投げる。 */
  image(): PanoDepthImage {
    const format = this.#format;
    const tiles = Array.from({ length: REGION_COUNT[format] }, (_, m) => this.#tile(m));
    const maxW = Math.max(...tiles.map((t) => t.width));
    const maxH = Math.max(...tiles.map((t) => t.height));
    const cube = format === 'cubemap';
    // キューブは面が正方形になるよう tileH = tileW / 2 にそろえる。
    const tileW = cube ? Math.max(maxW, maxH * 2) : maxW;
    const tileH = cube ? tileW / 2 : maxH;
    const width = cube ? 6 * 2 * tileW : 8 * tileW;
    const height = 4 * tileH;
    const values = new Float32Array(width * height);
    tiles.forEach((tile, m) => {
      const c = regionCell(format, m);
      const x0 = (c.face === null ? 0 : c.face * 2 * tileW) + c.col * tileW;
      const y0 = c.row * tileH;
      for (let y = 0; y < tileH; y++) {
        const sy = Math.floor((y * tile.height) / tileH);
        for (let x = 0; x < tileW; x++) {
          const sx = Math.floor((x * tile.width) / tileW);
          values[(y0 + y) * width + x0 + x] = tile.values[sy * tile.width + sx]! / 1000;
        }
      }
    });
    return { format, width, height, values };
  }
}

/** 点 p が cam_head から見えているか。 */
export function isPointVisible(camPosition: Vec3, camQuaternion: Quat, p: Vec3, lookup: DepthLookup): boolean {
  const v: Vec3 = [p[0] - camPosition[0], p[1] - camPosition[1], p[2] - camPosition[2]];
  const d = Math.hypot(v[0], v[1], v[2]);
  if (d === 0) return true;
  const s = lookup.depthAt(rotateByQuatInverse(camQuaternion, v));
  return s === 0 || s >= d - OCCLUSION_TOLERANCE_M;
}

/** マーカーが見えているか(5 点のどれかが見えていれば真)。5 点とも引く(当たるタイルの集合を地点ごとに一定にするため)。 */
export function isMarkerVisible(camPosition: Vec3, camQuaternion: Quat, footprint: Vec3, lookup: DepthLookup): boolean {
  return markerSamplePoints(footprint)
    .map((p) => isPointVisible(camPosition, camQuaternion, p, lookup))
    .some((v) => v);
}

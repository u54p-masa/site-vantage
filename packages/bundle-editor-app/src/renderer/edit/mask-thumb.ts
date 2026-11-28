// マスクのサムネイルの純関数(機能設計 §2.33・詳細設計 §4.74.1)。形の鍵、Panoマスクの切り出しの範囲と画素の対応を持つ。DOM・WebGL を持たない。
import type { Mask2d, Volume } from '@bundle-editor/core/geometry';
import { volumeShapeKey } from '../../shared/edit-keys.ts';
import { cubePosition, equirectPosition, type PanoFormat } from '../../shared/pano-geometry.ts';
import type { ThumbEntry } from '../../shared/protocol.ts';
import type { ProjectValue } from './mask-ops.ts';
import { latLonDirection } from './pano-mask-raster.ts';

/** 画像の一辺(px。枠 48 px の 2 倍)。 */
export const THUMB_SIZE = 96;
/** 切り出しに読むタイルの段(中段。最上段は読まない)。 */
export const THUMB_TILE_LEVEL = 1;
/** 範囲の長い方の辺に足す余白の比(片側)と、正方形の辺の最小(度)。 */
export const THUMB_MARGIN = 0.15;
export const THUMB_MIN_SPAN_DEG = 10;

/** 緯度経度の範囲(度)。経度は lonMin < lonMax に続けた値で、180 を超えてよい。 */
export interface LatLonRange {
  readonly latMin: number;
  readonly latMax: number;
  readonly lonMin: number;
  readonly lonMax: number;
}

/** 点群マスクの形の鍵(遮蔽の設定は既定で固定する)。 */
export function volumeThumbKey(volume: Pick<Volume, 'shape' | 'zBottom' | 'zTop' | 'orientation' | 'plane'>): string {
  return volumeShapeKey(volume, undefined);
}

/** Panoマスクの形の鍵(対象と形)。 */
export function mask2dThumbKey(mask: Pick<Mask2d, 'target' | 'shape'>): string {
  const s = mask.shape;
  const form = s.type === 'rect' ? ['rect', s.latMin, s.latMax, s.lonMin, s.lonMax] : ['polygon', ...s.points.flatMap((p) => [p[0], p[1]])];
  return JSON.stringify([mask.target.dataset, mask.target.index, form]);
}

/** 今の値の全マスクの id → 形の鍵。 */
export function currentThumbKeys(value: Pick<ProjectValue, 'volumes' | 'masks2d'>): Map<string, string> {
  const keys = new Map<string, string>();
  for (const v of value.volumes) keys.set(v.id, volumeThumbKey(v));
  for (const m of value.masks2d) keys.set(m.id, mask2dThumbKey(m));
  return keys;
}

/** キャッシュのうち id と形の鍵が今の値に合うものだけ。 */
export function usableThumbs(entries: readonly ThumbEntry[], keys: ReadonlyMap<string, string>): ThumbEntry[] {
  return entries.filter((e) => keys.get(e.id) === e.key);
}

/** マスクの外接の範囲。±180° をまたぐ矩形と多角形は経度を続けた値にする。 */
export function mask2dBounds(mask: Pick<Mask2d, 'shape'>): LatLonRange {
  const s = mask.shape;
  if (s.type === 'rect') return { latMin: s.latMin, latMax: s.latMax, lonMin: s.lonMin, lonMax: s.lonMin <= s.lonMax ? s.lonMax : s.lonMax + 360 };
  let prev = s.points[0]?.[1] ?? 0;
  let latMin = 90;
  let latMax = -90;
  let lonMin = Infinity;
  let lonMax = -Infinity;
  for (const p of s.points) {
    let lon = p[1];
    while (lon - prev > 180) lon -= 360;
    while (lon - prev < -180) lon += 360;
    prev = lon;
    latMin = Math.min(latMin, p[0]);
    latMax = Math.max(latMax, p[0]);
    lonMin = Math.min(lonMin, lon);
    lonMax = Math.max(lonMax, lon);
  }
  return { latMin, latMax, lonMin, lonMax };
}

/** 切り出す範囲: 外接の範囲に余白を足した正方形。緯度は −90°〜90° に収める(幅は 180° まで、経度の幅は 360° まで)。 */
export function thumbCropRange(bounds: LatLonRange): LatLonRange {
  const side = Math.max(THUMB_MIN_SPAN_DEG, Math.max(bounds.latMax - bounds.latMin, bounds.lonMax - bounds.lonMin) * (1 + 2 * THUMB_MARGIN));
  const latSpan = Math.min(side, 180);
  const lonSpan = Math.min(side, 360);
  const lonCenter = (bounds.lonMin + bounds.lonMax) / 2;
  const latCenter = Math.max(-90 + latSpan / 2, Math.min(90 - latSpan / 2, (bounds.latMin + bounds.latMax) / 2));
  return { latMin: latCenter - latSpan / 2, latMax: latCenter + latSpan / 2, lonMin: lonCenter - lonSpan / 2, lonMax: lonCenter + lonSpan / 2 };
}

/** 画像の位置 (x, y)(px。小数可)の方向 [緯度, 経度]。経度は左 → 右へ減る(正距円筒の向き)。 */
export function cropPixelLatLon(range: LatLonRange, size: number, x: number, y: number): readonly [number, number] {
  return [range.latMax - (y / size) * (range.latMax - range.latMin), range.lonMax - (x / size) * (range.lonMax - range.lonMin)];
}

export interface TileSample {
  readonly region: number;
  /** 区画の中の画素。 */
  readonly x: number;
  readonly y: number;
}

/** 方向 → 区画と区画の中の画素。タイルの幅は tileWidth、高さは正距円筒で同じ・キューブで半分。 */
export function tileSampleAt(format: PanoFormat, lat: number, lon: number, tileWidth: number): TileSample {
  const d = latLonDirection(lat, lon);
  if (format === 'equirect') {
    const [px, py] = equirectPosition(8 * tileWidth, 4 * tileWidth, d);
    const col = Math.min(7, Math.floor(px / tileWidth));
    const row = Math.min(3, Math.floor(py / tileWidth));
    return { region: row * 8 + col, x: Math.min(tileWidth - 1, Math.floor(px - col * tileWidth)), y: Math.min(tileWidth - 1, Math.floor(py - row * tileWidth)) };
  }
  const tileHeight = tileWidth / 2;
  const p = cubePosition(2 * tileWidth, d);
  const col = Math.max(0, Math.min(1, Math.floor(p.a / tileWidth)));
  const row = Math.max(0, Math.min(3, Math.floor(p.b / tileHeight)));
  return {
    region: p.face * 8 + row * 2 + col,
    x: Math.max(0, Math.min(tileWidth - 1, Math.floor(p.a - col * tileWidth))),
    y: Math.max(0, Math.min(tileHeight - 1, Math.floor(p.b - row * tileHeight))),
  };
}

/** 1 画素を作る方向の並び(2 × 2)。 */
const SUBPIXELS = [0.25, 0.75] as const;

/** 切り出しに要る区画(昇順)。区画の決まり方はタイルの幅によらない。 */
export function cropRegions(format: PanoFormat, range: LatLonRange, size: number): number[] {
  const found = new Set<number>();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      for (const dy of SUBPIXELS) {
        for (const dx of SUBPIXELS) {
          const [lat, lon] = cropPixelLatLon(range, size, x + dx, y + dy);
          found.add(tileSampleAt(format, lat, lon, 512).region);
        }
      }
    }
  }
  return [...found].sort((a, b) => a - b);
}

/** 切り出した画像(RGBA。行は上から)。read は区画の画素の [r, g, b]。読めない区画は黒。 */
export function composeCrop(
  format: PanoFormat,
  range: LatLonRange,
  size: number,
  tileWidth: number,
  read: (region: number, x: number, y: number) => readonly [number, number, number] | null,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const dy of SUBPIXELS) {
        for (const dx of SUBPIXELS) {
          const [lat, lon] = cropPixelLatLon(range, size, x + dx, y + dy);
          const s = tileSampleAt(format, lat, lon, tileWidth);
          const c = read(s.region, s.x, s.y);
          if (c !== null) {
            r += c[0];
            g += c[1];
            b += c[2];
          }
        }
      }
      const at = (y * size + x) * 4;
      out[at] = r / 4;
      out[at + 1] = g / 4;
      out[at + 2] = b / 4;
      out[at + 3] = 255;
    }
  }
  return out;
}

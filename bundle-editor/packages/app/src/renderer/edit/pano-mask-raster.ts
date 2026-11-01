// 2D マスクの塗りの画素と輪郭の分割(詳細設計 §4.26・§4.27・機能設計 §2.20)。塗りは core の mask2dContains の画素の中心の判定で、
// 書き出しの範囲と同じ画素にする。輪郭は緯度経度の平面の直線(書き出しの形)を細かく分けた方向の列にする。
import {
  cubePixelLatLon,
  equirectDirection,
  equirectPixelLatLon,
  mask2dContains,
  normalizeMask2dShape,
  type Mask2d,
  type Point2,
  type Vec3,
} from '@bundle-editor/core/geometry';
import { lonDelta, wrapLon } from './placement.ts';

/** 輪郭の分割の目安(度)。 */
export const OUTLINE_STEP_DEG = 1;

/**
 * 塗りの画素。正距円筒は width × height の 1 枚、キューブは面ごとに size × size を 6 枚(face の順)。1 が中。
 * 形が正規化できない(極・自己交差)ときは空の画素を返す。
 */
export function rasterMask2d(mask: Pick<Mask2d, 'id' | 'shape'>, format: 'equirect' | 'cubemap', width: number, height = width): Uint8Array[] {
  let planned: ReturnType<typeof normalizeMask2dShape> | null;
  try {
    planned = normalizeMask2dShape(mask);
  } catch {
    planned = null;
  }
  if (format === 'equirect') {
    const out = new Uint8Array(width * height);
    if (planned !== null) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const [lat, lon] = equirectPixelLatLon(width, height, x, y);
          if (mask2dContains(planned, lat, lon)) out[y * width + x] = 1;
        }
      }
    }
    return [out];
  }
  return Array.from({ length: 6 }, (_, face) => {
    const out = new Uint8Array(width * width);
    if (planned === null) return out;
    for (let b = 0; b < width; b++) {
      for (let a = 0; a < width; a++) {
        const [lat, lon] = cubePixelLatLon(width, face, a, b);
        if (mask2dContains(planned, lat, lon)) out[b * width + a] = 1;
      }
    }
    return out;
  });
}

/** 辺 p → q(緯度経度の直線。経度は短い方の弧)を分けた点の列(端の 2 点を含み、3 点以上)。 */
export function splitEdge(p: Point2, q: Point2, stepDeg = OUTLINE_STEP_DEG): Point2[] {
  const dLon = lonDelta(p[1], q[1]);
  const dLat = q[0] - p[0];
  const n = Math.max(2, Math.ceil(Math.max(Math.abs(dLon), Math.abs(dLat)) / stepDeg));
  const out: Point2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([p[0] + dLat * t, i === n ? q[1] : wrapLon(p[1] + dLon * t)]);
  }
  return out;
}

/** 輪郭の辺ごとの点の列([緯度, 経度])。矩形は 4 辺、多角形は頂点の数の辺。 */
export function outlineMask2d(mask: Pick<Mask2d, 'shape'>, stepDeg = OUTLINE_STEP_DEG): Point2[][] {
  const s = mask.shape;
  const corners: Point2[] =
    s.type === 'rect'
      ? [
          [s.latMin, s.lonMin],
          [s.latMin, s.lonMax],
          [s.latMax, s.lonMax],
          [s.latMax, s.lonMin],
        ]
      : s.points.map((p): Point2 => [p[0], p[1]]);
  if (s.type === 'rect') {
    // 矩形の経度の辺は lonMin から lonMax へ東向き(lonMin > lonMax は ±180° をまたぐ)に分ける。
    const span = s.lonMin <= s.lonMax ? s.lonMax - s.lonMin : s.lonMax + 360 - s.lonMin;
    const along = (lat: number, from: number, sign: 1 | -1): Point2[] => {
      const n = Math.max(2, Math.ceil(span / stepDeg));
      return Array.from({ length: n + 1 }, (_, i): Point2 => [lat, wrapLon(from + (sign * span * i) / n)]);
    };
    return [along(s.latMin, s.lonMin, 1), splitEdge(corners[1] as Point2, corners[2] as Point2, stepDeg), along(s.latMax, s.lonMax, -1), splitEdge(corners[3] as Point2, corners[0] as Point2, stepDeg)];
  }
  return corners.map((p, i) => splitEdge(p, corners[(i + 1) % corners.length] as Point2, stepDeg));
}

/** 緯度経度 → cam_head の局所座標の単位方向(core の正距円筒の式を使う)。 */
export function latLonDirection(lat: number, lon: number): Vec3 {
  return equirectDirection(360, 180, 180 - lon, 90 - lat);
}

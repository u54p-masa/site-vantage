// ボリュームと 2D マスクの正規化(詳細設計 §1.9・§4.12)。書き出しの計画(plan.ts)と幾何の入口(geometry.ts)の両方が使う。
// Node の API・zod を値で辿らない(入口の不変条件)。
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import type { Mask2d, Volume } from '../project/schema.ts';
import { frameOf, fromLocal, localPolygon, volumeOrientation } from './frame.ts';
import { boundingSphere, checkMask2dPolygon, isSelfIntersecting, prismBox, toCounterClockwise } from './geometry.ts';
import { resolveVolumePanorama, resolveVolumePointCloud } from './settings.ts';
import type { Box3, PlannedMask2d, PlannedMask2dShape, PlannedVolume, Point2 } from './types.ts';

/**
 * ボリュームを正規化する: 形(局所座標)の rect は反時計回りの 4 頂点、polygon は反時計回りにそろえ、自己交差を見る。
 * 局所座標の外接箱 bounds と、柱の頂点をサイト座標へ戻した外接箱 box・外接球 sphere、写像 frame を持たせる(詳細設計 §4.55。水平は frame が null で
 * bounds と box が同じ)。パノラマへの処理と点群への処理は既定値で埋める(settings.ts の resolveVolumePanorama・resolveVolumePointCloud)。
 */
export function normalizeVolume(volume: Volume): PlannedVolume {
  const raw: Point2[] = localPolygon(volume);
  if (isSelfIntersecting(raw)) throw new BundleEditorError(ERROR_CODES.VOLUME_SELF_INTERSECT, { id: volume.id, name: volume.name });
  const polygon = toCounterClockwise(raw);
  const frame = frameOf(volume);
  const bounds = prismBox(polygon, volume.zBottom, volume.zTop);
  const box = frame === null ? bounds : siteBox(polygon, volume.zBottom, volume.zTop, frame);
  return {
    id: volume.id,
    name: volume.name,
    orientation: volumeOrientation(volume),
    pointCloud: resolveVolumePointCloud(volume.pointCloud),
    panorama: resolveVolumePanorama(volume.panorama),
    polygon,
    zBottom: volume.zBottom,
    zTop: volume.zTop,
    box,
    bounds,
    sphere: boundingSphere(box),
    frame,
  };
}

/** 柱の頂点(局所座標の多角形 × 下端・上端)をサイト座標へ戻した外接箱。 */
function siteBox(polygon: readonly Point2[], zBottom: number, zTop: number, frame: NonNullable<ReturnType<typeof frameOf>>): Box3 {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (const [u, v] of polygon) {
    for (const w of [zBottom, zTop]) {
      const p = fromLocal(frame, [u, v, w]);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i] as number, p[i] as number);
        max[i] = Math.max(max[i] as number, p[i] as number);
      }
    }
  }
  return { min, max };
}

/** 2D マスクを正規化する。形は normalizeMask2dShape、パノラマへの処理は既定値で埋める(settings.ts の resolveVolumePanorama)。 */
export function normalizeMask2d(mask: Pick<Mask2d, 'id' | 'name' | 'shape' | 'panorama'>): PlannedMask2d {
  return { ...normalizeMask2dShape(mask), ...(mask.name === undefined ? {} : { name: mask.name }), panorama: resolveVolumePanorama(mask.panorama) };
}

/** 2D マスクの形を正規化する。多角形は経度を連続にほどき、極・自己交差を見る(geometry.ts の checkMask2dPolygon)。 */
export function normalizeMask2dShape(mask: Pick<Mask2d, 'id' | 'shape'>): PlannedMask2dShape {
  const shape = mask.shape;
  if (shape.type === 'rect') {
    return { id: mask.id, type: 'rect', latMin: shape.latMin, latMax: shape.latMax, lonMin: shape.lonMin, lonMax: shape.lonMax };
  }
  return { id: mask.id, type: 'polygon', points: checkMask2dPolygon(mask.id, shape.points) };
}

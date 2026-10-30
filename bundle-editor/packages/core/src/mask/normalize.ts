// ボリュームと 2D マスクの正規化(詳細設計 §1.9・§4.12)。書き出しの計画(plan.ts)と幾何の入口(geometry.ts)の両方が使う。
// Node の API・zod を値で辿らない(入口の不変条件)。
import { BundleEditorError, ERROR_CODES } from '../errors.ts';
import type { Mask2d, Volume } from '../project/schema.ts';
import { boundingSphere, checkMask2dPolygon, isSelfIntersecting, prismBox, rectPolygon, toCounterClockwise } from './geometry.ts';
import type { PlannedMask2d, PlannedVolume, Point2 } from './types.ts';

/** ボリュームを正規化する: rect は反時計回りの 4 頂点、polygon は反時計回りにそろえ、自己交差を見て外接箱と外接球を持たせる。 */
export function normalizeVolume(volume: Volume): PlannedVolume {
  const shape = volume.shape;
  const raw: Point2[] =
    shape.type === 'rect'
      ? rectPolygon([shape.center[0], shape.center[1]], shape.width, shape.depth, shape.rotationDeg)
      : shape.points.map((p) => [p[0], p[1]] as const);
  if (isSelfIntersecting(raw)) throw new BundleEditorError(ERROR_CODES.VOLUME_SELF_INTERSECT, { id: volume.id, name: volume.name });
  const polygon = toCounterClockwise(raw);
  const box = prismBox(polygon, volume.zBottom, volume.zTop);
  return {
    id: volume.id,
    name: volume.name,
    pointCloud: volume.pointCloud,
    panorama: volume.panorama,
    polygon,
    zBottom: volume.zBottom,
    zTop: volume.zTop,
    box,
    sphere: boundingSphere(box),
  };
}

/** 2D マスクを正規化する。多角形は経度を連続にほどき、極・自己交差を見る(geometry.ts の checkMask2dPolygon)。 */
export function normalizeMask2d(mask: Pick<Mask2d, 'id' | 'shape'>): PlannedMask2d {
  const shape = mask.shape;
  if (shape.type === 'rect') {
    return { id: mask.id, type: 'rect', latMin: shape.latMin, latMax: shape.latMax, lonMin: shape.lonMin, lonMax: shape.lonMax };
  }
  return { id: mask.id, type: 'polygon', points: checkMask2dPolygon(mask.id, shape.points) };
}

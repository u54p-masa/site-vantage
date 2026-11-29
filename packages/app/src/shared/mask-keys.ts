// マスクの区画の鍵(詳細設計 §73.12.1。bundle-editor の shared/edit-keys.ts の volumeShapeKey と、cloud-preview.service.ts の cloudPaintKey を移したもの)。
// main(数え上げの台帳・ヘルパーへ渡す区画の鍵)とレンダラ(数の行・点群の塗りの控え)が同じ関数で作るので、両側の鍵は食い違わない。
// core は be-core.ts だけを通して読む(Node・Electron に依らない)。
import { resolveExportSettings, resolveVolumePointCloud, volumeOrientation, type ProjectExport, type Volume } from './be-core.ts';

type ShapeFields = Pick<Volume, 'shape' | 'zBottom' | 'zTop' | 'orientation' | 'plane'>;

/** 形(shape の型と数値)を決まった順で並べる(キーの順に依らない)。 */
function shapeForm(volume: ShapeFields): unknown[] {
  const shape = volume.shape;
  return shape.type === 'rect'
    ? ['rect', shape.center[0], shape.center[1], shape.width, shape.depth, shape.rotationDeg]
    : ['polygon', ...shape.points.flatMap((p) => [p[0], p[1]])];
}

/** 面(垂直は ['vertical', 面の点の x, y, 向き]、自由は ['free', origin, u, w の各成分])。水平(向きを省いたものを含む)は null。 */
function planeForm(volume: ShapeFields): unknown[] | null {
  const plane = volume.plane;
  if (volumeOrientation(volume) === 'horizontal' || plane === undefined) return null;
  return plane.headingDeg === undefined ? ['free', ...plane.origin, ...plane.u, ...plane.w] : ['vertical', plane.origin[0], plane.origin[1], plane.headingDeg];
}

/**
 * 区画の形の鍵(§73.12.1): 形・zBottom・zTop と、解決した隠れの設定(marginPx・toleranceM)を決まった順で並べた文字列。垂直・自由の区画は末尾に面を足す
 * (水平の鍵は bundle-editor の volumeShapeKey と同じ文字列)。名前・id・処理・キーの順・知らない項目は含めない。
 * 数え上げの台帳と重ね表示の使い回しをこの鍵で引く(形が変わったものだけを求め直す)。
 */
export function maskShapeKey(volume: ShapeFields, occlusion: ProjectExport['occlusion']): string {
  const resolved = resolveExportSettings(occlusion === undefined ? {} : { occlusion }).occlusion;
  const key: unknown[] = [shapeForm(volume), volume.zBottom, volume.zTop, resolved.marginPx, resolved.toleranceM];
  const plane = planeForm(volume);
  if (plane !== null) key.push(plane);
  return JSON.stringify(key);
}

/**
 * 点群の塗りの鍵(形 + 点群の方式と、強さ(cm)か色。§73.12.1): ぼかす・モザイクは強さ、べた塗りは色(小文字にそろえる)、切り取りは値なし。
 * 名前・id・パノラマへの処理・使わない強さと色は含めない(変えても求め直さない)。向きを省いたものと horizontal は同じ鍵。
 */
export function maskPaintKey(volume: Volume): string {
  const pc = resolveVolumePointCloud(volume.pointCloud);
  const value = pc.method === 'fill' ? pc.fillColor : pc.method === 'cut' ? null : pc.strengthCm;
  return JSON.stringify([shapeForm(volume), volume.zBottom, volume.zTop, planeForm(volume), pc.method, value]);
}

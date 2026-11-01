// 編集の鍵(詳細設計 §2.11・§2.12・§5.24)。レンダラと読み取りプロセスが同じ関数で作るので、両側の鍵は食い違わない。
// shared/ は自分と幾何の入口だけを import する。
import { resolveExportSettings, volumeOrientation, type Mask2dTarget, type ProjectExport, type Volume } from '@bundle-editor/core/geometry';
import { panoKey, type BundleSummary } from './summary.ts';

/**
 * ボリュームの形の鍵: 形(shape の型と数値)・zBottom・zTop と、解決した隠れの設定(marginPx・toleranceM)を決まった順で並べた文字列。
 * 垂直のボリュームは末尾に ['vertical', 面の点の x, y, 向き]、自由は ['free', origin, u, w の各成分] を足す(水平の鍵は変えない。詳細設計 §2.22・§4.71)。
 * 名前・処理・キーの順・知らない項目は含めない。数え上げと見えの段の結果をこの鍵で引く(形が変わったものだけを求め直す)。
 */
export function volumeShapeKey(volume: Pick<Volume, 'shape' | 'zBottom' | 'zTop' | 'orientation' | 'plane'>, occlusion: ProjectExport['occlusion']): string {
  const shape = volume.shape;
  const form =
    shape.type === 'rect'
      ? ['rect', shape.center[0], shape.center[1], shape.width, shape.depth, shape.rotationDeg]
      : ['polygon', ...shape.points.flatMap((p) => [p[0], p[1]])];
  const resolved = resolveExportSettings(occlusion === undefined ? {} : { occlusion }).occlusion;
  const key: unknown[] = [form, volume.zBottom, volume.zTop, resolved.marginPx, resolved.toleranceM];
  const plane = volume.plane;
  const orientation = volumeOrientation(volume);
  if (orientation !== 'horizontal' && plane !== undefined) {
    key.push(plane.headingDeg === undefined ? ['free', ...plane.origin, ...plane.u, ...plane.w] : ['vertical', plane.origin[0], plane.origin[1], plane.headingDeg]);
  }
  return JSON.stringify(key);
}

/** 2D マスクの対象(データセットのフォルダ名と番号)→ 地点の鍵。無いデータセット・番号は null。 */
export function panoKeyOfTarget(summary: Pick<BundleSummary, 'datasets' | 'panoramas'>, target: Pick<Mask2dTarget, 'dataset' | 'index'>): string | null {
  const dataset = summary.datasets.find((d) => d.folder === target.dataset);
  if (dataset === undefined) return null;
  const pano = summary.panoramas.find((p) => p.dataset === dataset.position && p.index === target.index);
  return pano === undefined ? null : panoKey(pano.dataset, pano.name);
}

/** 地点の鍵 → 2D マスクの対象。無い鍵は null。 */
export function targetOfPanoKey(summary: Pick<BundleSummary, 'datasets' | 'panoramas'>, key: string): { readonly dataset: string; readonly index: number } | null {
  const pano = summary.panoramas.find((p) => p.key === key);
  if (pano === undefined) return null;
  const dataset = summary.datasets.find((d) => d.position === pano.dataset);
  return dataset === undefined ? null : { dataset: dataset.folder, index: pano.index };
}

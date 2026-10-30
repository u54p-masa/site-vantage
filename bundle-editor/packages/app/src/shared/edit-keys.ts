// 編集の鍵(詳細設計 §2.11・§2.12・§5.24)。レンダラと読み取りプロセスが同じ関数で作るので、両側の鍵は食い違わない。
// shared/ は自分と幾何の入口だけを import する。
import { resolveExportSettings, type Mask2dTarget, type ProjectExport, type Volume } from '@bundle-editor/core/geometry';
import { panoKey, type BundleSummary } from './summary.ts';

/**
 * ボリュームの形の鍵: 形(shape の型と数値)・zBottom・zTop と、解決した隠れの設定(marginPx・toleranceM)を決まった順で並べた文字列。
 * 名前・処理・キーの順・知らない項目は含めない。数え上げと見えの段の結果をこの鍵で引く(形が変わったものだけを求め直す)。
 */
export function volumeShapeKey(volume: Pick<Volume, 'shape' | 'zBottom' | 'zTop'>, occlusion: ProjectExport['occlusion']): string {
  const shape = volume.shape;
  const form =
    shape.type === 'rect'
      ? ['rect', shape.center[0], shape.center[1], shape.width, shape.depth, shape.rotationDeg]
      : ['polygon', ...shape.points.flatMap((p) => [p[0], p[1]])];
  const resolved = resolveExportSettings(occlusion === undefined ? {} : { occlusion }).occlusion;
  return JSON.stringify([form, volume.zBottom, volume.zTop, resolved.marginPx, resolved.toleranceM]);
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

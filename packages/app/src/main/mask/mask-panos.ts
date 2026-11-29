// マスクのヘルパーが数える・送る地点の一覧(詳細設計 §73.12.4)。bundle の要約から作る純粋な関数。
// imageId は表示の一覧(bundle-rows.ts の buildBundleRows)と同じ決まりで作り、捨てる地点も同じ(.nvr が無い・番号が IMAGE_ID_STRIDE 以上・同じ番号の 2 つ目)。
// 表示の一覧と違い、点群の無いデータセットの地点も捨てない(数える地点は .nvr を持つ全地点。隠した地点を含む)。
import type { BundleSummary } from '../bundle/reader-protocol.ts';
import { IMAGE_ID_STRIDE, datasetIdOf } from '../bundle/bundle-rows.ts';
import type { MaskHostPano } from './service-host.ts';

/**
 * 要約 → ヘルパーの地点(§73.12.4)。並びはデータセットの位置の順、その中は info.list の順(数え上げの台帳の地点の順)。
 * dataset はデータセットのフォルダ名(main の中だけで使う)。パノラマの型を core が知らないデータセット(panoramaFormat が null)の地点も入れる:
 * ヘルパーが読めずに「読めない」と数えるので、使う人には「当たらない」と区別して見える。format はタイルの番号を直すためだけに使い、読めない地点では使わないので equirect を置く。
 */
export function maskPanosOf(summary: BundleSummary): MaskHostPano[] {
  const out: MaskHostPano[] = [];
  summary.datasets.forEach((d, dataset) => {
    const seen = new Set<number>();
    for (const p of d.panoramas) {
      if (p.size === null || !Number.isSafeInteger(p.index) || p.index < 0 || p.index >= IMAGE_ID_STRIDE || seen.has(p.index)) continue;
      seen.add(p.index);
      out.push({ imageId: datasetIdOf(dataset) * IMAGE_ID_STRIDE + p.index, dataset: d.folder, index: p.index, format: d.panoramaFormat ?? 'equirect', position: p.position });
    }
  });
  return out;
}

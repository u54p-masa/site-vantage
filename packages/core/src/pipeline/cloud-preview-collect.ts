// 点群のプレビューの塗り方の集計(詳細設計 §4.51。使い手は SiteVantage 詳細設計 §73.16)。マスクのヘルパー(CLI の mask-service の worker)が呼ぶ。
// 書き出しと同じ計画(planMask)と色の集計(aggregateCloudColors)をそのまま通し、ボリュームごとの塗り方(VolumePaint)を返す。
// 書き出しと違うのは、集計を今のスレッドで行う(InlinePool。ヘルパーの worker がすでに別スレッドのため)ことと、パノラマ・2D マスクを計画に入れないことだけ。
import type { Bundle } from '../bundle/bundle.ts';
import { isCollectVolume, planMask } from '../mask/plan.ts';
import type { VolumePaint } from '../mask/types.ts';
import type { MaskProjectData, ProjectSource, Volume } from '../project/schema.ts';
import { InlinePool, type WorkerPool } from '../workers/pool.ts';
import { aggregateCloudColors } from './cloud-group.ts';
import { ProgressReporter } from './progress.ts';

/** 集計で同時に持つ仕事の数(InlinePool は 1 つずつ走らせるので、解凍のストリームを先へ読ませる分だけ)。 */
const COLLECT_WINDOW = 2;

export interface CloudPreviewCollectOptions {
  readonly signal?: AbortSignal;
  /** 集計を走らせるプール(既定は今のスレッドで走らせる InlinePool)。 */
  readonly pool?: WorkerPool;
}

/** ボリューム 1 つの塗り方(id は渡したボリュームの id)。 */
export interface CloudPreviewPaintOf {
  readonly id: string;
  readonly paint: VolumePaint;
}

/**
 * 渡したボリュームのうち集計の要るもの(ぼかす・モザイク・平均色のべた塗り。plan.ts の isCollectVolume)の塗り方を、書き出しと同じ求め方で返す(渡した並び)。
 * ほかのボリュームは返さない(点を見ずに決まるので、レンダラが cloud-preview.ts の localCloudPaint で決める)。
 * 正規化できないボリュームは planMask と同じ誤り(VOLUME_SELF_INTERSECT)、ボクセルが上限を超えれば VOXEL_LIMIT、中断は ABORTED で止まる。
 */
export async function collectCloudPreview(bundle: Bundle, volumes: readonly Volume[], options: CloudPreviewCollectOptions = {}): Promise<CloudPreviewPaintOf[]> {
  // パノラマへの処理は計画に要らない(none にすると planPanoramas がパノラマを選ばない)。
  const project: MaskProjectData = {
    version: 3,
    source: {} as ProjectSource,
    volumes: volumes.map((v) => ({ ...v, panorama: { method: 'none' } })),
    masks2d: [],
    export: {},
  };
  const plan = await planMask(bundle, project, () => undefined);
  const wanted = plan.volumes.map((v) => isCollectVolume(v));
  if (!wanted.some((w) => w)) return [];
  const pool = options.pool ?? new InlinePool();
  try {
    const { paints } = await aggregateCloudColors({
      bundle,
      plan,
      pool: () => pool,
      window: COLLECT_WINDOW,
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      progress: new ProgressReporter(),
    });
    return plan.volumes.flatMap((v, i) => (wanted[i] === true ? [{ id: v.id, paint: paints[i] as VolumePaint }] : []));
  } finally {
    if (options.pool === undefined) await pool.close();
  }
}

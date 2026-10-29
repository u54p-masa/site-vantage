// マスクの計画(詳細設計 §4.12)。主スレッドで 1 度だけ作る。入力はプロジェクトの値と Bundle(と各点群の metadata.json・hierarchy.bin)、
// 出力は worker へ渡せる値(数・配列・文字列だけ)にする。Bundle を受けるのは mask/ の中でこのモジュールだけ。
// 誤りはすべて書き始める前(作業領域を作る前)に出す。プロジェクトの並びで最初に見つかった 1 件だけを投げる(ボリューム → 2D マスク)。
import type { Bundle } from '../bundle/bundle.ts';
import type { WarningListener } from '../errors.ts';
import type { MaskProjectData, ProjectExport } from '../project/schema.ts';
import type { CloudMaskContext, ExportSettings, MaskVolumesContext, PanoMaskJob, PlannedMask2d, PlannedVolume } from './types.ts';

/** 書き出し設定の既定値(機能設計 §3.8。仮の値で、実物レビューで決め直す)。strengthDeg は方式ごと(fill は持たない)。 */
export const EXPORT_DEFAULTS = {
  panorama: { method: 'gaussian', strengthDeg: { gaussian: 0.5, mosaic: 1.0 } },
  pointCloud: { color: 'average' },
  occlusion: { marginPx: 2, toleranceM: 0.1 },
} as const;

/** 書き出し設定を既定値で埋める。strengthDeg を省いたら方式ごとの既定、fill では値があっても null。 */
export function resolveExportSettings(value: ProjectExport): ExportSettings {
  const method = value.panorama?.method ?? EXPORT_DEFAULTS.panorama.method;
  const strengthDeg = method === 'fill' ? null : (value.panorama?.strengthDeg ?? EXPORT_DEFAULTS.panorama.strengthDeg[method]);
  return {
    panorama: { method, strengthDeg },
    pointCloud: { color: value.pointCloud?.color ?? EXPORT_DEFAULTS.pointCloud.color },
    occlusion: {
      marginPx: value.occlusion?.marginPx ?? EXPORT_DEFAULTS.occlusion.marginPx,
      toleranceM: value.occlusion?.toleranceM ?? EXPORT_DEFAULTS.occlusion.toleranceM,
    },
  };
}

/** 開くパノラマ 1 枚。 */
export interface PanoramaPlan {
  /** データセットの位置(DatasetInfo.position)とフォルダ名。 */
  readonly dataset: number;
  readonly folder: string;
  /** パノラマの番号(PanoramaInfo.index)。 */
  readonly panorama: number;
  /** nvr のエントリの番号(ZipEntry.index。pipeline/plan.ts の仕分けで引く)。 */
  readonly entryIndex: number;
  /** nvrMask に渡す値(job.entry は nvr のエントリ名)。 */
  readonly job: PanoMaskJob;
}

/** 点群の候補ノード(交わる実ノード)。 */
export interface CandidateNode {
  readonly name: string;
  /** octree.bin の中の範囲と点数(hierarchy.bin の記録の値)。 */
  readonly offset: number;
  readonly size: number;
  readonly pointCount: number;
}

/** 候補ノードを持つデータセット 1 つ(候補の無いデータセットは載せず、cloud/ を写す)。 */
export interface CloudPlan {
  readonly dataset: number;
  readonly folder: string;
  readonly context: CloudMaskContext;
  /** 候補ノード(hierarchy.bin の記録の順)。 */
  readonly candidates: readonly CandidateNode[];
  /** 平均色の集計の候補(candidates のうち average の色のぼかしのボリュームと交わるもの)。 */
  readonly aggregate: readonly CandidateNode[];
}

/** 処理する PLY 1 つ(ボリュームが 1 つでもあれば全データセットの PLY)。 */
export interface PlyPlan {
  readonly dataset: number;
  readonly folder: string;
  readonly entryIndex: number;
  readonly context: MaskVolumesContext;
}

/** マスクの計画。ボリュームも 2D マスクも無ければ panoramas・clouds・plys が空。 */
export interface MaskPlan {
  readonly settings: ExportSettings;
  /** 全部のボリューム(プロジェクトの並び)。 */
  readonly volumes: readonly PlannedVolume[];
  /** 全部の 2D マスク(プロジェクトの並び。nvr が無くて外したものも含む。当てるかはパノラマの job が決める)。 */
  readonly masks2d: readonly PlannedMask2d[];
  /** 開くパノラマ(zip の中の nvr の順)。 */
  readonly panoramas: readonly PanoramaPlan[];
  /** データセットの並び。 */
  readonly clouds: readonly CloudPlan[];
  readonly plys: readonly PlyPlan[];
}

/**
 * 計画を作る(§4.12)。警告 MASK2D_NVR_MISSING は onWarning へ出す。
 * 点群の metadata.json・hierarchy.bin は bundle から解凍して読む(boundingBox が無ければ POTREE_FORMAT の reason boundingBox)。
 */
export async function planMask(bundle: Bundle, project: MaskProjectData, onWarning: WarningListener): Promise<MaskPlan> {
  void bundle;
  void project;
  void onWarning;
  throw new Error('TODO(C): planMask は未実装(詳細設計 §4.12)');
}

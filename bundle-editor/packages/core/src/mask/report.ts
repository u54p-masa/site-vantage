// 書き出しのレポート(詳細設計 §4.18・§3.6)。組み立ては worker の結果と計画から主スレッドで行う。
// 書き方はプロジェクトファイルと同じ(UTF-8・2 字下げ・LF・末尾に改行 1 つ)。CLI の --json はこの文字列と同じものを出す。
import { WARNING_CODES, type BundleWarning } from '../errors.ts';
import type { MaskPlan, PanoramaPlan } from './plan.ts';
import type {
  ExportReport,
  PanoMaskOutcome,
  PlyMaskOutcome,
  ReportNode,
  ReportPanorama,
  ReportPointCloud,
  ReportMask2d,
  ReportVolume,
  VolumeColors,
  VolumeCount,
} from './types.ts';

const BUNDLE_SUFFIX = /\.(?:bundle|nvd)$/i;

/** レポートの書き先: 出力名が .bundle か .nvd(大文字小文字を問わない)で終わればその部分を .report.json に替え、そうでなければ .report.json を足す。 */
export function reportPathFor(output: string): string {
  return BUNDLE_SUFFIX.test(output) ? output.replace(BUNDLE_SUFFIX, '.report.json') : `${output}.report.json`;
}

/** レポートの文字列(2 字下げ・LF・末尾に改行 1 つ)。 */
export function serializeReport(report: ExportReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** パノラマ 1 枚の nvrMask の結果。 */
export interface PanoramaResult {
  readonly plan: PanoramaPlan;
  readonly outcome: PanoMaskOutcome;
}

/** 候補ノードを持つデータセット 1 つの結果(pipeline/cloud-group.ts の processMaskedCloudGroup の nodes・counts)。 */
export interface CloudResult {
  /** データセットの位置。 */
  readonly dataset: number;
  readonly folder: string;
  /** 変えたノード(元の offset の順)。 */
  readonly nodes: readonly ReportNode[];
  /** ボリュームごとの数(plan.volumes と同じ並び。全候補ノードの和)。 */
  readonly counts: readonly VolumeCount[];
}

/** PLY 1 つの plyMask の結果。 */
export interface PlyResult {
  readonly dataset: number;
  readonly folder: string;
  readonly outcome: PlyMaskOutcome;
}

/** worker の結果を書き出しのループが集めたもの(レポートと書き終えた後の警告の入力)。 */
export interface MaskResults {
  /** 開いたパノラマ(zip の中の nvr の順)。 */
  readonly panoramas: readonly PanoramaResult[];
  readonly clouds: readonly CloudResult[];
  readonly plys: readonly PlyResult[];
  /** fill のボリュームに決めた色(plan.volumes と同じ並び。ほかは null)。 */
  readonly colors: VolumeColors;
  /**
   * 色の集計で数えた中の点の数(plan.volumes と同じ並び。平均色の fill のボリュームだけが持ち、ほかは null)。
   * rgb の無い点群の点は数えないので、平均色の灰色の判定(VOLUME_NO_POINTS_GRAY)はこの数で行う(§4.17)。省けば八分木の中の点の数で判定する。
   */
  readonly points?: readonly (number | null)[];
}

/** レポートの入力(計画と worker の結果と、書き出しの流れが知る値)。 */
export interface ReportInput {
  readonly source: ExportReport['source'];
  readonly project: ExportReport['project'];
  readonly output: ExportReport['output'];
  readonly startedAt: string;
  readonly elapsedMs: number;
  readonly plan: MaskPlan;
  readonly results: MaskResults;
  /** export の間に出た全部の警告(書き終えた後の分を含む)。 */
  readonly warnings: readonly BundleWarning[];
}

/** ボリュームごとの集計(volumes と同じ並び)。 */
interface VolumeTally {
  panoramas: number;
  /** 八分木の中の点の数(優先によらず数える)。 */
  inside: number;
  removedPoints: number;
  paintedPoints: number;
  removedPlyVertices: number;
  paintedPlyVertices: number;
}

function tallyVolumes(plan: MaskPlan, results: MaskResults): VolumeTally[] {
  const tallies = plan.volumes.map(
    (): VolumeTally => ({ panoramas: 0, inside: 0, removedPoints: 0, paintedPoints: 0, removedPlyVertices: 0, paintedPlyVertices: 0 }),
  );
  const indexOf = new Map(plan.volumes.map((v, i) => [v.id, i] as const));
  for (const p of results.panoramas) {
    for (const id of p.outcome.hits.volumes) {
      // 当たりの id は計画のボリュームから来るので、必ず引ける。
      tallies[indexOf.get(id)!]!.panoramas++;
    }
  }
  // 点群・PLY の数は context.volumes(= plan.volumes)と同じ並び。
  const add = (counts: readonly VolumeCount[], into: (tally: VolumeTally, c: VolumeCount) => void): void => {
    counts.forEach((c, i) => into(tallies[i]!, c));
  };
  for (const cloud of results.clouds) {
    add(cloud.counts, (tally, c) => {
      tally.inside += c.inside;
      tally.removedPoints += c.removed;
      tally.paintedPoints += c.painted;
    });
  }
  for (const ply of results.plys) {
    add(ply.outcome.counts, (tally, c) => {
      tally.removedPlyVertices += c.removed;
      tally.paintedPlyVertices += c.painted;
    });
  }
  return tallies;
}

/**
 * 書き終えた後の警告(§3.3)。ボリューム(プロジェクトの並び)→ 2D マスクの順で、同じボリュームの中では VOLUME_NOT_VISIBLE → VOLUME_NO_POINTS(_GRAY)。
 * 2D マスクは当てたもの(nvr が無くて外したものを除く)のうち、どのパノラマにも当たらなかったものだけ。
 */
export function maskWarnings(plan: MaskPlan, results: MaskResults): BundleWarning[] {
  const tallies = tallyVolumes(plan, results);
  const warnings: BundleWarning[] = [];
  plan.volumes.forEach((v, i) => {
    const tally = tallies[i] as VolumeTally;
    const params = { id: v.id, name: v.name };
    if (v.panorama.method !== 'none' && tally.panoramas === 0) warnings.push({ code: WARNING_CODES.VOLUME_NOT_VISIBLE, params });
    const average = v.pointCloud.method === 'fill' && v.pointCloud.fillColor === 'average';
    // 平均色の fill は、色を持つ点が 1 つも無ければ灰色で塗る(rgb の無い点群の点しか無いときも。§4.17)。
    const counted = average ? (results.points?.[i] ?? tally.inside) : tally.inside;
    if (counted === 0) warnings.push({ code: average ? WARNING_CODES.VOLUME_NO_POINTS_GRAY : WARNING_CODES.VOLUME_NO_POINTS, params });
  });
  const applied = new Set(plan.panoramas.flatMap((p) => p.job.masks2d.map((m) => m.id)));
  const hit = new Set(results.panoramas.flatMap((p) => p.outcome.hits.masks2d));
  for (const m of plan.masks2d) {
    if (applied.has(m.id) && !hit.has(m.id)) warnings.push({ code: WARNING_CODES.MASK2D_NOT_VISIBLE, params: { id: m.id } });
  }
  return warnings;
}

/**
 * レポートを組む(§3.6 の並びと帰属)。載せるのは変えたものだけ: panoramas[] は zip の中の nvr の順、pointClouds[] はデータセットの並びで
 * ノードか PLY のどちらかを変えたもの(nodes[] は元の offset の順)。volumes[] は全部のボリュームをプロジェクトの並びで載せる。
 * キーの並びは version・source・project・output・settings・startedAt・elapsedMs・panoramas・pointClouds・volumes・masks2d・warnings。
 */
export function buildReport(input: ReportInput): ExportReport {
  const { plan, results } = input;
  const panoramas: ReportPanorama[] = [...results.panoramas]
    .sort((a, b) => a.plan.entryIndex - b.plan.entryIndex)
    .flatMap(({ plan: p, outcome }) =>
      outcome.changed
        ? [
            {
              dataset: p.folder,
              index: p.panorama,
              entry: p.job.entry,
              volumes: [...outcome.hits.volumes],
              masks2d: [...outcome.hits.masks2d],
              tiles: [...outcome.tiles].sort((a, b) => a.index - b.index).map((t) => ({ ...t })),
              fills: outcome.fills.map((f) => ({ ids: [...f.ids], rgb: [f.rgb[0], f.rgb[1], f.rgb[2]] as const })),
            },
          ]
        : [],
    );

  const datasets = new Map<number, { folder: string; nodes: ReportNode[]; ply: PlyMaskOutcome | null }>();
  const datasetOf = (position: number, folder: string) => {
    let found = datasets.get(position);
    if (found === undefined) {
      found = { folder, nodes: [], ply: null };
      datasets.set(position, found);
    }
    return found;
  };
  for (const c of results.clouds) datasetOf(c.dataset, c.folder).nodes.push(...c.nodes);
  for (const p of results.plys) if (p.outcome.bytes !== null) datasetOf(p.dataset, p.folder).ply = p.outcome;
  const pointClouds: ReportPointCloud[] = [...datasets.entries()]
    .filter(([, d]) => d.nodes.length > 0 || d.ply !== null)
    .sort(([a], [b]) => a - b)
    .map(([, d]) => ({
      dataset: d.folder,
      nodes: d.nodes.map((n) => ({ ...n })),
      ply:
        d.ply === null
          ? null
          : {
              verticesBefore: d.ply.verticesBefore,
              verticesAfter: d.ply.verticesAfter,
              paintedVertices: d.ply.counts.reduce((s, c) => s + c.painted, 0),
            },
    }));

  const tallies = tallyVolumes(plan, results);
  const volumes: ReportVolume[] = plan.volumes.map((v, i) => {
    const tally = tallies[i] as VolumeTally;
    const color = results.colors[i] ?? null;
    return {
      id: v.id,
      name: v.name,
      orientation: v.orientation ?? 'horizontal',
      panorama: { ...v.panorama },
      pointCloud: { ...v.pointCloud },
      panoramas: tally.panoramas,
      removedPoints: tally.removedPoints,
      paintedPoints: tally.paintedPoints,
      removedPlyVertices: tally.removedPlyVertices,
      paintedPlyVertices: tally.paintedPlyVertices,
      // fill だけが 1 色を持つ(blur・mosaic は点ごとに色が違う。§3.6)。
      color: v.pointCloud.method !== 'fill' || color === null ? null : [color[0], color[1], color[2]],
    };
  });

  const hitsOfMask = new Map<string, number>();
  for (const p of results.panoramas) for (const id of p.outcome.hits.masks2d) hitsOfMask.set(id, (hitsOfMask.get(id) ?? 0) + 1);
  const masks2d: ReportMask2d[] = plan.masks2d.map((m) => ({ id: m.id, ...(m.name === undefined ? {} : { name: m.name }), panorama: { ...m.panorama }, panoramas: hitsOfMask.get(m.id) ?? 0 }));

  return {
    version: 3,
    source: input.source,
    project: input.project,
    output: input.output,
    settings: { occlusion: { ...plan.settings.occlusion } },
    startedAt: input.startedAt,
    elapsedMs: input.elapsedMs,
    panoramas,
    pointClouds,
    volumes,
    masks2d,
    warnings: [...input.warnings],
  };
}

// export(詳細設計 §4.11・機能設計 §2.1)。完了を表示して 0 を返す。bundle を省けばプロジェクトファイルの隣から探す(core が行う)。
// 識別の食い違いは core が決める(serial は PROJECT_SOURCE_MISMATCH で 2、ファイル名・大きさは警告)。警告は標準エラーへ。
import { exportBundle, type BundleWarning, type ExportResult } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import { writeJson, writeWarning, type CommandContext, type WriteCommandOptions } from '../output/json.ts';
import { ProgressPrinter } from '../output/progress.ts';
import { formatNumber, renderTable } from '../output/table.ts';
import { secondsOf } from './roundtrip.ts';

export interface ExportCommandOptions extends WriteCommandOptions {
  readonly project: string;
  readonly output: string;
  readonly json: boolean;
}

/** 1 MB(1,048,576 バイト)。 */
const MEGABYTE = 1_048_576;

/**
 * 人が読む完了の表示(改行で終わる行の列。詳細設計 §3.7・機能設計 §2.5)。結果の report・reportPath・maxRssBytes から組む。
 * 書いた bundle、変えたパノラマの数と段ごとの変えたタイルの数、変えたノード・切り取った点・塗った点の数、PLY の変えた頂点の数(切り取り + 塗り)、
 * ボリュームの表、レポートのパス、所要時間、最大メモリ。無い値(cut のボリュームの色)は '-'(roundtrip と同じ)。
 */
export function renderExport(result: ExportResult): string {
  const { report } = result;
  const tilesByLevel = new Map<number, number>();
  for (const p of report.panoramas) for (const tile of p.tiles) tilesByLevel.set(tile.level, (tilesByLevel.get(tile.level) ?? 0) + 1);
  const sum = (pick: (v: (typeof report.volumes)[number]) => number): number => report.volumes.reduce((s, v) => s + pick(v), 0);
  const lines = [
    t('export.done', { path: report.output.fileName, size: formatNumber(report.output.size) }),
    t('export.panoramas', { count: formatNumber(report.panoramas.length) }),
    ...[...tilesByLevel.entries()]
      .sort(([a], [b]) => a - b)
      .map(([level, count]) => t('export.tiles', { level, count: formatNumber(count) })),
    t('export.nodes', { count: formatNumber(report.pointClouds.reduce((s, c) => s + c.nodes.length, 0)) }),
    t('export.removedPoints', { count: formatNumber(sum((v) => v.removedPoints)) }),
    t('export.paintedPoints', { count: formatNumber(sum((v) => v.paintedPoints)) }),
    t('export.plyVertices', { count: formatNumber(sum((v) => v.removedPlyVertices + v.paintedPlyVertices)) }),
  ];
  if (report.volumes.length > 0) {
    lines.push(
      t('export.volumes'),
      ...renderTable(
        [t('export.colName'), t('export.colPanoramas'), t('export.colRemoved'), t('export.colPainted'), t('export.colPly'), t('export.colColor')],
        report.volumes.map((v) => [
          v.name,
          formatNumber(v.panoramas),
          formatNumber(v.removedPoints),
          formatNumber(v.paintedPoints),
          formatNumber(v.removedPlyVertices + v.paintedPlyVertices),
          v.color === null ? t('export.none') : t('export.color', { r: v.color[0], g: v.color[1], b: v.color[2] }),
        ]),
      ),
    );
  }
  lines.push(
    t('export.report', { path: result.reportPath }),
    t('export.elapsed', { seconds: secondsOf(report.elapsedMs) }),
    t('export.maxRss', { megabytes: formatNumber(Math.round(result.maxRssBytes / MEGABYTE)) }),
  );
  return lines.map((line) => `${line}\n`).join('');
}

export async function exportCommand(
  bundle: string | undefined,
  options: ExportCommandOptions,
  context: CommandContext,
): Promise<number> {
  const { stdout, stderr } = context.io;
  const progress = new ProgressPrinter(stderr);
  const onWarning = (warning: BundleWarning): void => {
    progress.finish();
    writeWarning(stderr, warning);
  };
  let result: ExportResult;
  try {
    result = await exportBundle({
      ...(bundle === undefined ? {} : { input: bundle }),
      project: options.project,
      output: options.output,
      ...(options.workDir === undefined ? {} : { workDir: options.workDir }),
      ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
      force: options.force,
      signal: context.signal,
      onProgress: progress.onProgress,
      onWarning,
    });
  } finally {
    progress.finish();
  }
  // --json はレポートと同じ値(ファイルとバイト一致。詳細設計 §3.6)。
  if (options.json) writeJson(stdout, result.report);
  else stdout.write(renderExport(result));
  return 0;
}

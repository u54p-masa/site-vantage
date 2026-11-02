// export(詳細設計 §4.11・機能設計 §2.1)。完了を表示して 0 を返す。bundle を省けばプロジェクトファイルの隣から探す(core が行う)。
// 識別の食い違いは core が決める(serial は PROJECT_SOURCE_MISMATCH で 2、ファイル名・大きさは警告)。警告は標準エラーへ。
import { WARNING_CODES, exportBundle, type BundleWarning, type CloudProcessValues, type ExportResult, type PanoramaProcess } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import { writeJson, writeWarning, type CommandContext, type WriteCommandOptions } from '../output/json.ts';
import { ProgressPrinter } from '../output/progress.ts';
import { ProgressJsonWriter } from '../output/progress-json.ts';
import { formatNumber, renderTable } from '../output/table.ts';
import { secondsOf } from './roundtrip.ts';

export interface ExportCommandOptions extends WriteCommandOptions {
  readonly project: string;
  readonly output: string;
  readonly json: boolean;
  /** 標準エラーへ人が読む文言の代わりに --progress-json の行を出す(詳細設計 §3.5.1)。 */
  readonly progressJson?: boolean;
}

/** 1 MB(1,048,576 バイト)。 */
const MEGABYTE = 1_048_576;

/** べた塗りの色の表記(average は「平均色」)。 */
function fillText(fillColor: string): string {
  return fillColor === 'average' ? t('export.average') : fillColor === 'secret' ? t('export.secret') : fillColor;
}

/** パノラマへの処理の表記: ぼかす・モザイクは強さ(度、小数 1 桁)、べた塗りは色、無しは方式だけ(機能設計 §2.5)。 */
export function panoramaProcessText(p: PanoramaProcess): string {
  const method = t(`export.panoramaMethod.${p.method}`);
  if (p.method === 'gaussian' || p.method === 'mosaic') return t('export.strengthDeg', { method, value: p.strengthDeg.toFixed(1) });
  if (p.method === 'fill') return t('export.fillValue', { method, color: fillText(p.fillColor) });
  return method;
}

/** 点群への処理の表記: ぼかす・モザイクは強さ(cm)、べた塗りは色、切り取りは方式だけ(機能設計 §2.5)。 */
export function cloudProcessText(p: CloudProcessValues): string {
  const method = t(`export.cloudMethod.${p.method}`);
  if (p.method === 'blur' || p.method === 'mosaic') return t('export.strengthCm', { method, value: p.strengthCm });
  if (p.method === 'fill') return t('export.fillValue', { method, color: fillText(p.fillColor) });
  return method;
}

/**
 * 人が読む完了の表示(改行で終わる行の列。詳細設計 §3.7・機能設計 §2.5)。結果の report・reportPath・maxRssBytes から組む。
 * 書いた bundle、変えたパノラマの数と段ごとの変えたタイルの数、変えたノード・切り取った点・塗った点の数、PLY の変えた頂点の数(切り取り + 塗り)、
 * ボリュームの表(名前・パノラマへの処理・点群への処理・写ったパノラマ・数・塗った色)、2D マスクの表(id・パノラマへの処理・写ったパノラマ)、レポートのパス、所要時間、最大メモリ、NVD の注記。
 * 無い値(cut のボリュームの色)は '-'(roundtrip と同じ)。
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
        [
          t('export.colName'),
          t('export.colOrientation'),
          t('export.colPanoramaProcess'),
          t('export.colCloudProcess'),
          t('export.colPanoramas'),
          t('export.colRemoved'),
          t('export.colPainted'),
          t('export.colPly'),
          t('export.colColor'),
        ],
        report.volumes.map((v) => [
          v.name,
          v.orientation === 'free' ? t('export.orientationFree') : v.orientation === 'vertical' ? t('export.orientationVertical') : t('export.orientationHorizontal'),
          panoramaProcessText(v.panorama),
          cloudProcessText(v.pointCloud),
          formatNumber(v.panoramas),
          formatNumber(v.removedPoints),
          formatNumber(v.paintedPoints),
          formatNumber(v.removedPlyVertices + v.paintedPlyVertices),
          v.color === null ? t('export.none') : t('export.color', { r: v.color[0], g: v.color[1], b: v.color[2] }),
        ]),
      ),
    );
  }
  if (report.masks2d.length > 0) {
    lines.push(
      t('export.masks2d'),
      ...renderTable(
        [t('export.colId'), t('export.colPanoramaProcess'), t('export.colPanoramas')],
        report.masks2d.map((m) => [m.id, panoramaProcessText(m.panorama), formatNumber(m.panoramas)]),
      ),
    );
  }
  lines.push(
    t('export.report', { path: result.reportPath }),
    t('export.elapsed', { seconds: secondsOf(report.elapsedMs) }),
    t('export.maxRss', { megabytes: formatNumber(Math.round(result.maxRssBytes / MEGABYTE)) }),
  );
  // NVD の注記(詳細設計 §4.75.3)。入力の種類を引数に増やさず、レポートの値だけで決める。
  if (report.warnings.some((w) => w.code === WARNING_CODES.NVD_TOP_IMAGES_COPIED)) lines.push(t(`warning.${WARNING_CODES.NVD_TOP_IMAGES_COPIED}`));
  return lines.map((line) => `${line}\n`).join('');
}

export async function exportCommand(
  bundle: string | undefined,
  options: ExportCommandOptions,
  context: CommandContext,
): Promise<number> {
  const { stdout, stderr } = context.io;
  if (options.progressJson === true) return exportWithProgressJson(bundle, options, context);
  const progress = new ProgressPrinter(stderr);
  const onWarning = (warning: BundleWarning): void => {
    progress.finish();
    writeWarning(stderr, warning);
  };
  let result: ExportResult;
  try {
    result = await exportBundle({
      ...exportInputOf(bundle, options, context),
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

/** progressJson と表示の口を除いた exportBundle の引数。 */
function exportInputOf(bundle: string | undefined, options: ExportCommandOptions, context: CommandContext) {
  return {
    ...(bundle === undefined ? {} : { input: bundle }),
    project: options.project,
    output: options.output,
    ...(options.workDir === undefined ? {} : { workDir: options.workDir }),
    ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
    force: options.force,
    signal: context.signal,
  };
}

/**
 * --progress-json の export(詳細設計 §3.5.1)。進捗・警告・改名を標準エラーへ行で出し、終了コード 0 の直前に result を 1 度出す。
 * error の行は main が出す(終了コード 2 の直前。中断の 130 では出さない)。
 */
async function exportWithProgressJson(bundle: string | undefined, options: ExportCommandOptions, context: CommandContext): Promise<number> {
  const writer = new ProgressJsonWriter(context.io.stderr);
  const result = await exportBundle({
    ...exportInputOf(bundle, options, context),
    onProgress: writer.progress,
    onWarning: writer.warning,
    onCommitted: writer.renamed,
  });
  if (options.json) writeJson(context.io.stdout, result.report);
  else context.io.stdout.write(renderExport(result));
  writer.result(result.maxRssBytes, result.report.elapsedMs);
  return 0;
}

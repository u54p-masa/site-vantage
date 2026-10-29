// export(詳細設計 §4.11・機能設計 §2.1)。完了を表示して 0 を返す。bundle を省けばプロジェクトファイルの隣から探す(core が行う)。
// 識別の食い違いは core が決める(serial は PROJECT_SOURCE_MISMATCH で 2、ファイル名・大きさは警告)。警告は標準エラーへ。
import { exportBundle, type BundleWarning, type ExportResult } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import { writeJson, writeWarning, type CommandContext, type WriteCommandOptions } from '../output/json.ts';
import { ProgressPrinter } from '../output/progress.ts';
import { formatNumber } from '../output/table.ts';
import { secondsOf } from './roundtrip.ts';

export interface ExportCommandOptions extends WriteCommandOptions {
  readonly project: string;
  readonly output: string;
  readonly json: boolean;
}

/** 人が読む完了の表示(改行で終わる行の列)。 */
export function renderExport(result: ExportResult): string {
  return [
    t('export.done', { path: result.output.path, size: formatNumber(result.output.size) }),
    t('export.kinds', {
      copied: formatNumber(result.kinds.copied),
      nvr: formatNumber(result.kinds.nvr),
      octree: formatNumber(result.kinds.octree),
      ply: formatNumber(result.kinds.ply),
    }),
    t('export.elapsed', { seconds: secondsOf(result.elapsedMs) }),
  ]
    .map((line) => `${line}\n`)
    .join('');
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
  if (options.json) writeJson(stdout, result);
  else stdout.write(renderExport(result));
  return 0;
}

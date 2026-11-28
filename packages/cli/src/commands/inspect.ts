// inspect(詳細設計 §4.11・機能設計 §2.2)。結果の表を標準出力へ、警告を標準エラーへ出す(表には混ぜない)。
// 終了コードを返すだけで process.exit を呼ばない。BundleEditorError は投げたまま main.ts が表示する。
import { inspectBundle, type InspectDataset, type InspectResult } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import { writeJson, writeWarning, type CommandContext } from '../output/json.ts';
import { formatNumber, renderTable } from '../output/table.ts';

export interface InspectCommandOptions {
  readonly json: boolean;
}

/** パノラマの型の表示名(dataset.json の値。知らない値はそのまま出す)。 */
function formatName(value: string | null): string {
  if (value === null) return t('inspect.formatDefault');
  if (value === 'equirect') return t('inspect.formatEquirect');
  if (value === 'cubemap') return t('inspect.formatCubemap');
  return value;
}

const countOrNone = (value: number | null): string => (value === null ? t('inspect.none') : formatNumber(value));

const rowOf = (d: InspectDataset): string[] => [
  d.folder,
  d.datasetId,
  d.name,
  d.device ?? t('inspect.none'),
  formatName(d.panoramaFormat),
  formatNumber(d.panoramaCount),
  formatNumber(d.hiddenCount),
  countOrNone(d.points),
  countOrNone(d.plyVertices),
];

/** 人が読む表(改行で終わる行の列)。 */
export function renderInspect(result: InspectResult): string {
  const headers = [
    t('inspect.colFolder'),
    t('inspect.colDatasetId'),
    t('inspect.colName'),
    t('inspect.colDevice'),
    t('inspect.colFormat'),
    t('inspect.colPanoramas'),
    t('inspect.colHidden'),
    t('inspect.colPoints'),
    t('inspect.colPlyVertices'),
  ];
  const lines = [
    t('inspect.site', { name: result.site.name }),
    t('inspect.serial', { serial: result.site.serial }),
    t('inspect.file', { path: result.file.path, size: formatNumber(result.file.size), entries: formatNumber(result.file.entries) }),
    '',
    ...renderTable(headers, result.datasets.map(rowOf)),
    '',
    t('inspect.totals', {
      datasets: formatNumber(result.totals.datasets),
      panoramas: formatNumber(result.totals.panoramas),
      points: formatNumber(result.totals.points),
    }),
  ];
  return lines.map((line) => `${line}\n`).join('');
}

export async function inspectCommand(bundle: string, options: InspectCommandOptions, context: CommandContext): Promise<number> {
  const { stdout, stderr } = context.io;
  const result = await inspectBundle(bundle, { onWarning: (warning) => writeWarning(stderr, warning) });
  if (options.json) writeJson(stdout, result);
  else stdout.write(renderInspect(result));
  return 0;
}

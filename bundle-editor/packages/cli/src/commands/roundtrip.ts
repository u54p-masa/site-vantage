// roundtrip(詳細設計 §4.11・機能設計 §2.3)。不一致 0 件で 0、1 件以上で 1 を返す。
// 進捗と警告は標準エラーへ(--json のときも)。BundleEditorError は投げたまま main.ts が表示する。
import { roundtrip, type BundleWarning, type Mismatch, type RoundtripResult, type VerifyReason } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import { writeJson, writeWarning, type CommandContext, type WriteCommandOptions } from '../output/json.ts';
import { ProgressPrinter } from '../output/progress.ts';
import { formatNumber, renderTable } from '../output/table.ts';

export interface RoundtripCommandOptions extends WriteCommandOptions {
  readonly output?: string;
  readonly json: boolean;
  readonly recompress: boolean;
}

/** 検証の理由の辞書キー。 */
const REASON_KEYS: Readonly<Record<VerifyReason, string>> = {
  name: 'roundtrip.reasonName',
  order: 'roundtrip.reasonOrder',
  size: 'roundtrip.reasonSize',
  crc: 'roundtrip.reasonCrc',
  missing: 'roundtrip.reasonMissing',
  extra: 'roundtrip.reasonExtra',
  content: 'roundtrip.reasonContent',
};

/** nvr のエントリ以外の箇所の辞書キー。 */
const NVR_PART_KEYS = { magic: 'roundtrip.locNvrMagic', sizeTable: 'roundtrip.locNvrSizeTable', footer: 'roundtrip.locNvrFooter' } as const;

/** null の段・面(キューブでない・深度でない等)は '-' で出す。 */
const orDash = (value: number | null): string => (value === null ? '-' : String(value));

/** 不一致の箇所(location)を文言にする(詳細設計 §3.6 の location の形)。 */
export function formatLocation(mismatch: Mismatch): string {
  switch (mismatch.kind) {
    case 'nvr': {
      const loc = mismatch.location;
      if (loc.part !== 'entry') return t(NVR_PART_KEYS[loc.part]);
      return t('roundtrip.locNvrEntry', {
        index: loc.index,
        type: loc.type === 'depth' ? t('roundtrip.tileDepth') : t('roundtrip.tileImage'),
        level: orDash(loc.level),
        face: orDash(loc.face),
        row: loc.row,
        col: loc.col,
      });
    }
    case 'octree': {
      const loc = mismatch.location;
      if ('node' in loc) return t('roundtrip.locNode', { node: loc.node, byteOffset: formatNumber(loc.byteOffset) });
      return t('roundtrip.locFile', { file: loc.file, byteOffset: formatNumber(loc.byteOffset) });
    }
    case 'ply': {
      const loc = mismatch.location;
      if (loc.part === 'vertex') return t('roundtrip.locPlyVertex', { vertex: formatNumber(loc.vertex) });
      if (loc.part === 'header') return t('roundtrip.locPlyHeader', { byteOffset: formatNumber(loc.byteOffset) });
      return t('roundtrip.locPlyTrailer', { byteOffset: formatNumber(loc.byteOffset) });
    }
    case 'copied':
      return t('roundtrip.locBytes', { byteOffset: formatNumber(mismatch.location.byteOffset) });
  }
}

/** 所要時間(秒、小数 1 桁)。 */
export const secondsOf = (elapsedMs: number): string => (elapsedMs / 1000).toFixed(1);

/** 人が読む結果(改行で終わる行の列)。 */
export function renderRoundtrip(result: RoundtripResult): string {
  const lines: string[] = [
    t('roundtrip.input', {
      path: result.input.path,
      size: formatNumber(result.input.size),
      entries: formatNumber(result.input.entries),
    }),
    result.output.path === null
      ? t('roundtrip.outputNone')
      : t('roundtrip.output', { path: result.output.path, size: formatNumber(result.output.size) }),
  ];
  if (result.recompress) lines.push(t('roundtrip.recompress'));
  lines.push('');
  const kinds = [
    ['roundtrip.kindNvr', result.kinds.nvr],
    ['roundtrip.kindOctree', result.kinds.octree],
    ['roundtrip.kindPly', result.kinds.ply],
    ['roundtrip.kindCopied', result.kinds.copied],
  ] as const;
  lines.push(
    ...renderTable(
      [t('roundtrip.colKind'), t('roundtrip.colTotal'), t('roundtrip.colMatch'), t('roundtrip.colMismatch')],
      kinds.map(([key, count]) => [t(key), formatNumber(count.total), formatNumber(count.match), formatNumber(count.mismatch)]),
    ),
  );
  if (result.mismatches.length > 0) {
    lines.push('', t('roundtrip.mismatches'));
    for (const m of result.mismatches) lines.push(t('roundtrip.mismatchLine', { entry: m.entry, location: formatLocation(m) }));
  }
  lines.push(
    '',
    t('roundtrip.verify', {
      entries: formatNumber(result.verify.entries),
      match: formatNumber(result.verify.match),
      mismatch: formatNumber(result.verify.mismatch),
    }),
  );
  for (const v of result.verify.mismatches) {
    lines.push(t('roundtrip.verifyLine', { index: v.index, entry: v.entry, reason: t(REASON_KEYS[v.reason]) }));
  }
  lines.push(
    '',
    t('roundtrip.elapsed', { seconds: secondsOf(result.elapsedMs) }),
    t('roundtrip.maxRss', { megabytes: formatNumber(Math.round(result.maxRssBytes / (1024 * 1024))) }),
    result.result === 'match' ? t('roundtrip.resultMatch') : t('roundtrip.resultMismatch'),
  );
  return lines.map((line) => `${line}\n`).join('');
}

export async function roundtripCommand(
  bundle: string,
  options: RoundtripCommandOptions,
  context: CommandContext,
): Promise<number> {
  const { stdout, stderr } = context.io;
  const progress = new ProgressPrinter(stderr);
  const onWarning = (warning: BundleWarning): void => {
    // 進捗の行を消してから警告を書く(上書きの行に混ざらないように)。
    progress.finish();
    writeWarning(stderr, warning);
  };
  let result: RoundtripResult;
  try {
    result = await roundtrip({
      input: bundle,
      ...(options.output === undefined ? {} : { output: options.output }),
      ...(options.workDir === undefined ? {} : { workDir: options.workDir }),
      ...(options.jobs === undefined ? {} : { jobs: options.jobs }),
      force: options.force,
      recompress: options.recompress,
      signal: context.signal,
      onProgress: progress.onProgress,
      onWarning,
    });
  } finally {
    progress.finish();
  }
  if (options.json) writeJson(stdout, result);
  else stdout.write(renderRoundtrip(result));
  // 不一致 0 件で 0、1 件以上で 1(詳細設計 §3.5)。
  return result.result === 'match' ? 0 : 1;
}

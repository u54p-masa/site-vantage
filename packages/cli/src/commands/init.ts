// init(詳細設計 §4.11・§5.6)。完了の文言と書き先のパスを表示して 0 を返す。
// 書き先の既定(<bundle 名>.mask.json)と書き先の検査は core の initProject が行う。
import { initProject } from '@bundle-editor/core';
import { t } from '../i18n/t.ts';
import type { CommandContext } from '../output/json.ts';

export interface InitCommandOptions {
  readonly output?: string;
  readonly force: boolean;
}

export async function initCommand(bundle: string, options: InitCommandOptions, context: CommandContext): Promise<number> {
  const result = await initProject(bundle, options.output ?? null, { force: options.force });
  context.io.stdout.write(`${t('init.done', { path: result.path })}\n`);
  return 0;
}

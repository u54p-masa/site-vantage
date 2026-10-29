// init(詳細設計 §4.11・§5.6)。完了の文言と書き先のパスを表示して 0 を返す。
import type { CommandContext } from '../output/json.ts';

export interface InitCommandOptions {
  readonly output?: string;
  readonly force: boolean;
}

export async function initCommand(bundle: string, options: InitCommandOptions, context: CommandContext): Promise<number> {
  throw new Error('未実装: initCommand');
}

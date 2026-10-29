// export(詳細設計 §4.11・機能設計 §2.1)。完了を表示して 0 を返す。bundle を省けばプロジェクトファイルの隣から探す(core が行う)。
import type { CommandContext, WriteCommandOptions } from '../output/json.ts';

export interface ExportCommandOptions extends WriteCommandOptions {
  readonly project: string;
  readonly output: string;
  readonly json: boolean;
}

export async function exportCommand(
  bundle: string | undefined,
  options: ExportCommandOptions,
  context: CommandContext,
): Promise<number> {
  throw new Error('未実装: exportCommand');
}

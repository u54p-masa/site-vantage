// inspect(詳細設計 §4.11・機能設計 §2.2)。結果の表を標準出力へ、警告を標準エラーへ出す(表には混ぜない)。
// 終了コードを返すだけで process.exit を呼ばない。BundleEditorError は投げたまま main.ts が表示する。
import type { CommandContext } from '../output/json.ts';

export interface InspectCommandOptions {
  readonly json: boolean;
}

export async function inspectCommand(bundle: string, options: InspectCommandOptions, context: CommandContext): Promise<number> {
  throw new Error('未実装: inspectCommand');
}

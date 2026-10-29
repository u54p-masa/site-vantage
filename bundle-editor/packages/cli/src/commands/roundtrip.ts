// roundtrip(詳細設計 §4.11・機能設計 §2.3)。不一致 0 件で 0、1 件以上で 1 を返す。
import type { CommandContext, WriteCommandOptions } from '../output/json.ts';

export interface RoundtripCommandOptions extends WriteCommandOptions {
  readonly output?: string;
  readonly json: boolean;
  readonly recompress: boolean;
}

export async function roundtripCommand(
  bundle: string,
  options: RoundtripCommandOptions,
  context: CommandContext,
): Promise<number> {
  throw new Error('未実装: roundtripCommand');
}

// 永続化のファイルの読み書き(詳細設計 §1.2)。一時ファイルへ書いてから rename で置き換える。
import { renameSync, rmSync, writeFileSync } from 'node:fs';

/** value を JSON で path へ書く。途中で落ちても元のファイルを壊さない。 */
export function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.tmp-${process.pid}`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

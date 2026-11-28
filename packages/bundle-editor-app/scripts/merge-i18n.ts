// 辞書の合成(詳細設計 §3.11)。アプリの辞書へ CLI の辞書の error・warning を足し、.generated/i18n/ja.json に書く。
// アプリの辞書が error・warning を持っていたら止める(2 か所に持たないため)。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const SHARED_NAMESPACES = ['error', 'warning'] as const;

type Dict = Record<string, unknown>;

/** 合成した辞書を返す。 */
export function mergeDictionaries(app: Dict, cli: Dict): Dict {
  for (const ns of SHARED_NAMESPACES) {
    if (ns in app) throw new Error(`アプリの辞書が ${ns} を持っている(CLI の辞書を使う)`);
  }
  const merged: Dict = { ...app };
  for (const ns of SHARED_NAMESPACES) {
    if (!(ns in cli)) throw new Error(`CLI の辞書に ${ns} が無い`);
    merged[ns] = cli[ns];
  }
  return merged;
}

/** packages/bundle-editor-app を起点にファイルを読み書きする。書いたパスを返す。 */
export function mergeI18n(appRoot: string): string {
  const app = JSON.parse(readFileSync(join(appRoot, 'src', 'renderer', 'i18n', 'ja.json'), 'utf8')) as Dict;
  const cli = JSON.parse(readFileSync(join(appRoot, '..', 'cli', 'src', 'i18n', 'ja.json'), 'utf8')) as Dict;
  const out = join(appRoot, '.generated', 'i18n', 'ja.json');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(mergeDictionaries(app, cli), null, 2) + '\n');
  return out;
}

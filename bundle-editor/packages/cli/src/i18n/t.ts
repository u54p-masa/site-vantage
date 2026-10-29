// 表示文言の辞書を引く(詳細設計 §3.7)。キーは '<名前空間>.<キー>'、差し込みは {name} の形。
// 辞書に無いキー(名前空間だけのものを含む)を引いたら例外にする。
import ja from './ja.json' with { type: 'json' };

type Dictionary = { readonly [key: string]: string | Dictionary };

const dictionary: Dictionary = ja;

/** 差し込みの値(文字列にして入れる)。 */
export type TParams = { readonly [name: string]: unknown };

/** 辞書を引いて {name} を params の値で置き換える。params に無い名前はそのまま残す。 */
export function t(key: string, params: TParams = {}): string {
  let node: string | Dictionary | undefined = dictionary;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || !Object.hasOwn(node, part)) throw new Error(`辞書に無いキーです: ${key}`);
    node = node[part];
  }
  if (typeof node !== 'string') throw new Error(`辞書に無いキーです: ${key}`);
  return node.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

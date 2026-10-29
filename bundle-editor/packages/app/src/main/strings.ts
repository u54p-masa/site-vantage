// メインの文言(詳細設計 §3.11)。起動時に合成済みの辞書を読んで confirm と app を引く。読めなければ起動を止める。
import { readFileSync } from 'node:fs';

export interface MainStrings {
  t(key: string, params?: Readonly<Record<string, unknown>>): string;
}

type Dict = { readonly [key: string]: unknown };

/** 辞書を読む。読めない・confirm か app が無ければ例外。 */
export function loadStrings(path: string, read: (path: string) => string = (p) => readFileSync(p, 'utf8')): MainStrings {
  const dict = JSON.parse(read(path)) as unknown;
  if (typeof dict !== 'object' || dict === null) throw new Error(`辞書が読めない: ${path}`);
  for (const ns of ['confirm', 'app']) {
    const v = (dict as Dict)[ns];
    if (typeof v !== 'object' || v === null) throw new Error(`辞書に ${ns} が無い: ${path}`);
  }
  return {
    t(key, params = {}) {
      let cur: unknown = dict;
      for (const part of key.split('.')) cur = typeof cur === 'object' && cur !== null ? (cur as Dict)[part] : undefined;
      if (typeof cur !== 'string') return key;
      return cur.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name] ?? ''));
    },
  };
}

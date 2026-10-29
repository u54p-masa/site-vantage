// metadata.json の points の字句での置換(詳細設計 §2.4)。hash は double に収まらないため、
// 書き戻しは元の文字列に対する最上位のオブジェクトの points の数字だけの置換で行う(入れ子の同名キーには当てない)。

import { BundleEditorError, ERROR_CODES } from '../errors.ts';

/** 文字列の中の範囲(start 以上 end 未満)。 */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** 最上位のオブジェクトの points キーの値の数字の範囲を字句で特定する。見つからなければ POTREE_FORMAT。 */
export function findTopLevelPointsRange(text: string): TextRange {
  let found: TextRange | null = null;
  // 入れ子の深さ。{ と [ で 1 つ深くなる。最上位のオブジェクトの直下は 1。
  let depth = 0;
  let topIsObject = false;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const end = skipString(text, i);
      if (depth === 1 && topIsObject) {
        // キーなら直後(空白を挟む)に : が来る。
        let k = skipSpace(text, end);
        if (text[k] === ':' && JSON.parse(text.slice(i, end)) === 'points') {
          k = skipSpace(text, k + 1);
          const m = NUMBER_RE.exec(text.slice(k));
          if (m === null) throw formatError();
          // 同じキーが重なれば JSON.parse と同じく最後のものに当てる。
          found = { start: k, end: k + m[0].length };
        }
      }
      i = end;
      continue;
    }
    if (ch === '{' || ch === '[') {
      if (depth === 0) topIsObject = ch === '{';
      depth++;
    } else if (ch === '}' || ch === ']') {
      depth--;
    }
    i++;
  }
  if (found === null) throw formatError();
  return found;
}

/** 最上位の points の数字だけを置き換えた文字列を返す。同じ値なら元の文字列と同一。 */
export function replaceTopLevelPoints(text: string, points: number): string {
  const range = findTopLevelPointsRange(text);
  if (Number(text.slice(range.start, range.end)) === points) return text;
  return text.slice(0, range.start) + String(points) + text.slice(range.end);
}

/** JSON の数(先頭に一致させる)。 */
const NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/;

/** start の " から始まる文字列の閉じ " の次の位置を返す(\ の次の 1 文字は飛ばす)。閉じが無ければ POTREE_FORMAT。 */
function skipString(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') i += 2;
    else if (ch === '"') return i + 1;
    else i++;
  }
  throw formatError();
}

function skipSpace(text: string, start: number): number {
  let i = start;
  while (i < text.length && (text[i] === ' ' || text[i] === '\t' || text[i] === '\n' || text[i] === '\r')) i++;
  return i;
}

function formatError(): BundleEditorError {
  return new BundleEditorError(ERROR_CODES.POTREE_FORMAT, { entry: '', reason: 'points' });
}

// プレートの文字列の正規化・照合の鍵・近さ(詳細設計 §16.6.1、機能設計 §15.6.4)。
// main の照合(plate-collate.ts)と renderer の worker のまとめ(plate-cluster.ts)と保存の合わせ(plate-merge.ts)が同じものを使う。

/** 鍵の長さの上限(コードポイント)。距離の計算を有界にするため。 */
export const KEY_MAX_CHARS = 1_000;

/** 英数字に挟まれたとき `-` に寄せるハイフン類(U+2010〜U+2015・U+2212・U+30FC・U+FF70・U+2043・U+FE63)。 */
const HYPHENS = '‐-―−ーｰ⁃﹣';
const HYPHEN_BETWEEN_RE = new RegExp(`(?<=[A-Za-z0-9])[${HYPHENS}](?=[A-Za-z0-9])`, 'gu');
const SPACES_RE = /[\s　]+/gu;

/** 取り違えやすい字の寄せ(英数字が 2 字以上続く並びの中でだけ当てる)。 */
export const CONFUSABLES: Readonly<Record<string, string>> = { O: '0', I: '1', S: '5', B: '8', Z: '2' };

/** 正規化した 1 行。NFKC → 前後の空白を除く → 空白の詰め → ASCII の英字を大文字 → 英数字の間のハイフン類を `-`。 */
function normalizeLine(line: string): string {
  return line
    .normalize('NFKC')
    .trim()
    .replace(SPACES_RE, ' ')
    .replace(/[a-z]/g, (c) => c.toUpperCase())
    .replace(HYPHEN_BETWEEN_RE, '-');
}

/** 行の列を正規化し、空の行を除いて `\n` でつなぐ。 */
export function normalizeText(lines: readonly string[]): string {
  return lines.map(normalizeLine).filter((l) => l.length > 0).join('\n');
}

/** 照合の鍵: 空白・改行・中黒(U+30FB・U+00B7)を除き、英数字が 2 字以上続く並びの中で取り違えやすい字を寄せ、1,000 コードポイントで切る。 */
export function matchKey(normalized: string): string {
  const packed = normalized.replace(/[\s　・·]/gu, '');
  const folded = packed.replace(/[A-Za-z0-9]{2,}/g, (run) => run.replace(/[OISBZ]/g, (c) => CONFUSABLES[c]!));
  const chars = [...folded];
  return chars.length > KEY_MAX_CHARS ? chars.slice(0, KEY_MAX_CHARS).join('') : folded;
}

/** 行を辞書順に並べてから作った鍵(行の順の違いに備える)。 */
export const sortedMatchKey = (normalized: string): string => matchKey([...normalized.split('\n')].sort().join('\n'));

/** コードポイントの列の Levenshtein の距離(2 行の表で O(|a|·|b|))。 */
export function levenshtein(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const sub = prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1);
      cur[j] = Math.min(sub, prev[j]! + 1, cur[j - 1]! + 1);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length]!;
}

/** 2 つの鍵の近さ 1 − d / max(|a|, |b|)。どちらも空なら 0(空どうしを一致とみなさない)。 */
export function keySimilarity(a: string, b: string): number {
  const ca = [...a];
  const cb = [...b];
  const longer = Math.max(ca.length, cb.length);
  return longer === 0 ? 0 : 1 - levenshtein(ca, cb) / longer;
}

/** 正規化した 2 つの文字列の近さ。そのままの鍵と、行を並べ替えた鍵の大きいほう。 */
export function similarity(a: string, b: string): number {
  return Math.max(keySimilarity(matchKey(a), matchKey(b)), keySimilarity(sortedMatchKey(a), sortedMatchKey(b)));
}

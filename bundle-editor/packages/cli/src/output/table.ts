// 表の組み立て(詳細設計 §4.11)。全角を幅 2 として列をそろえる。

/** 列と列の間の空白。 */
const COLUMN_GAP = '  ';

/** 東アジアの全角(Wide・Fullwidth)とみなす符号位置の範囲。 */
const WIDE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f], // ハングル字母(初声)
  [0x2e80, 0x303e], // CJK 部首・記号と句読点
  [0x3041, 0x33ff], // ひらがな・カタカナ・CJK 互換
  [0x3400, 0x4dbf], // CJK 統合漢字拡張 A
  [0x4e00, 0x9fff], // CJK 統合漢字
  [0xa000, 0xa4cf], // イ文字
  [0xac00, 0xd7a3], // ハングル音節
  [0xf900, 0xfaff], // CJK 互換漢字
  [0xfe30, 0xfe4f], // CJK 互換形
  [0xff00, 0xff60], // 全角英数・記号
  [0xffe0, 0xffe6], // 全角記号
  [0x1f300, 0x1f64f], // 絵文字
  [0x1f900, 0x1f9ff], // 絵文字(補助)
  [0x20000, 0x3fffd], // CJK 統合漢字拡張 B 以降
];

const COMBINING = /\p{Mn}|\p{Me}|\p{Cf}/u;

const isWide = (codePoint: number): boolean => WIDE_RANGES.some(([from, to]) => codePoint >= from && codePoint <= to);

/** 1 文字(符号位置)の表示幅。制御文字と結合文字は 0。 */
const charWidth = (char: string): number => {
  const codePoint = char.codePointAt(0) ?? 0;
  if (codePoint < 0x20 || (codePoint >= 0x7f && codePoint < 0xa0)) return 0;
  if (COMBINING.test(char)) return 0;
  return isWide(codePoint) ? 2 : 1;
};

/** 表示幅(全角 2・半角 1)。 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += charWidth(char);
  return width;
}

/** 表示幅が width になるまで右に空白を足す。 */
const padEnd = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - displayWidth(text)));

/** 見出しと行から、列をそろえた行の配列(改行を含まない)を作る。 */
export function renderTable(headers: readonly string[], rows: readonly (readonly string[])[]): string[] {
  const all = [headers, ...rows];
  const columns = Math.max(0, ...all.map((row) => row.length));
  const widths = Array.from({ length: columns }, (_, i) => Math.max(0, ...all.map((row) => displayWidth(row[i] ?? ''))));
  // 最後の列は埋めない(行末に空白を残さない)。
  return all.map((row) =>
    widths
      .map((width, i) => (i === columns - 1 ? (row[i] ?? '') : padEnd(row[i] ?? '', width)))
      .join(COLUMN_GAP)
      .trimEnd(),
  );
}

const NUMBER_FORMAT = new Intl.NumberFormat('en-US');

/** 件数・バイト数を 3 桁区切りで書く。 */
export function formatNumber(value: number): string {
  return NUMBER_FORMAT.format(value);
}

// ラベルの色の 12 色の並びと割り当て(詳細設計 §15.10.3、機能設計 §14.5.4)。記録の color はこの並びの番号(0〜11)。
// 割り当ては、サイトの記録が使っていない番号を先頭から選び、全部使っていれば作った数の剰余とする。

/** 12 色の並び(点群の元の色の上で見分けやすい彩度の高い色から)。 */
export const LABEL_COLORS: readonly string[] = [
  '#e53935', '#1e88e5', '#43a047', '#fdd835', '#8e24aa', '#fb8c00',
  '#00acc1', '#d81b60', '#7cb342', '#3949ab', '#6d4c41', '#00897b',
];

export const LABEL_COLOR_COUNT = LABEL_COLORS.length;

/** 番号の色(範囲の外は剰余で丸める)。 */
export function labelColorHex(index: number): string {
  const n = LABEL_COLOR_COUNT;
  return LABEL_COLORS[((Math.trunc(index) % n) + n) % n]!;
}

/** 番号の色の 0〜255 の RGB。 */
export function labelColorRgb(index: number): readonly [number, number, number] {
  const hex = labelColorHex(index);
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** 新しいラベルの色の番号。used はサイトの記録の color の列、created はサイトで作ったラベルの数。 */
export function pickLabelColor(used: readonly number[], created: number): number {
  const taken = new Set(used);
  for (let i = 0; i < LABEL_COLOR_COUNT; i++) if (!taken.has(i)) return i;
  return ((created % LABEL_COLOR_COUNT) + LABEL_COLOR_COUNT) % LABEL_COLOR_COUNT;
}

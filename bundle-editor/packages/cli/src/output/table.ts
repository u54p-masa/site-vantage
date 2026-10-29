// 表の組み立て(詳細設計 §4.11)。全角を幅 2 として列をそろえる。

/** 表示幅(全角 2・半角 1)。 */
export function displayWidth(text: string): number {
  throw new Error('未実装: displayWidth');
}

/** 見出しと行から、列をそろえた行の配列(改行を含まない)を作る。 */
export function renderTable(headers: readonly string[], rows: readonly (readonly string[])[]): string[] {
  throw new Error('未実装: renderTable');
}

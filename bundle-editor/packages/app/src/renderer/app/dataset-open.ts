// 一覧のデータセットの開閉(機能設計 §2.8・詳細設計 §4.22)。既定は畳み、今の地点が替わるたびにその地点を含むデータセットを広げる。
// 開閉は一覧の元(要約)ごとに持ち、元が替われば(別の bundle を開けば)全部畳んだ状態に戻る。Angular に依存しない(vitest で試すため)。

export interface DatasetOpenState {
  /** この開閉を決めた一覧の元(要約)。 */
  readonly source: unknown;
  /** 広げているデータセットの位置。 */
  readonly open: ReadonlySet<number>;
}

export const NO_OPEN: DatasetOpenState = { source: null, open: new Set() };

/** 地点の鍵(`<データセットの位置>/<番号>`)のデータセットの位置。 */
export function datasetOfKey(key: string): number {
  return Number(key.split('/')[0]);
}

/** 元 source のときに広げているデータセット(元が替わっていれば無し)。 */
export function openOf(state: DatasetOpenState, source: unknown): ReadonlySet<number> {
  return state.source === source ? state.open : NO_OPEN.open;
}

/** 今の地点が key になったときの開閉。その地点を含むデータセットを広げ、他は変えない。key が null なら変えない。 */
export function withCurrent(state: DatasetOpenState, source: unknown, key: string | null): DatasetOpenState {
  if (key === null) return state;
  const open = openOf(state, source);
  const position = datasetOfKey(key);
  if (state.source === source && open.has(position)) return state;
  return { source, open: new Set([...open, position]) };
}

/** 見出しを押したときの開閉(広げていれば畳み、畳んでいれば広げる)。 */
export function toggled(state: DatasetOpenState, source: unknown, position: number): DatasetOpenState {
  const open = new Set(openOf(state, source));
  if (open.has(position)) open.delete(position);
  else open.add(position);
  return { source, open };
}

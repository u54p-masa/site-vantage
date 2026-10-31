// 一覧のデータセットの開閉と階(機能設計 §2.8・詳細設計 §4.22)。既定は畳み、今の地点が替わるたびにその地点を含むデータセットを広げる。
// 1 つの階を選んでいるときは、他の階の地点の行を薄くし、選んだ階の地点を持たず今の地点も含まないデータセットを薄くして、選択が変わった時点で畳む。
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

/** 地点の行を薄くするか(1 つの階を選んでいて、地点の階がその階でない)。 */
export function isRowDimmed(floor: number | null, panoramaFloor: number | null): boolean {
  return floor !== null && panoramaFloor !== floor;
}

/**
 * 見出しを薄くするデータセット: 1 つの階を選んでいるとき、選んだ階の地点を持たず今の地点も含まないもの(全階なら無し)。
 */
export function offFloorDatasets(
  floor: number | null,
  panoramas: readonly { readonly key: string; readonly dataset: number; readonly floor: number | null }[],
  datasets: readonly number[],
  currentKey: string | null,
): Set<number> {
  if (floor === null) return new Set();
  const keep = new Set(panoramas.filter((p) => p.floor === floor).map((p) => p.dataset));
  if (currentKey !== null) keep.add(datasetOfKey(currentKey));
  return new Set(datasets.filter((d) => !keep.has(d)));
}

/** 選択が変わった時点の開閉: 見出しを薄くするデータセットを畳み、他は変えない。 */
export function withFloor(state: DatasetOpenState, source: unknown, offFloor: ReadonlySet<number>): DatasetOpenState {
  const open = openOf(state, source);
  return { source, open: new Set([...open].filter((d) => !offFloor.has(d))) };
}

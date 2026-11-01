// 一覧の選ぶデータセットと階(機能設計 §2.8・詳細設計 §4.46)。上の枠で選んだデータセットは今の地点が替わるまで保ち、
// それ以外は今の地点のデータセットを選ぶ。1 つの階を選んでいるときは、他の階の地点の行と、選んだ階の地点を持たないデータセットの行を薄くする。
// 選択は一覧の元(要約)と選んだ時点の今の地点の鍵ごとに持ち、どちらかが替われば今の地点のデータセットへ戻る。Angular に依存しない(vitest で試すため)。

/** 上の枠で選んだデータセット(詳細設計 §2.20)。 */
export interface DatasetChoice {
  /** 選んだときの一覧の元(要約)。 */
  readonly source: unknown;
  /** 選んだ時点の今の地点の鍵。 */
  readonly key: string | null;
  /** 選んだデータセットの位置。 */
  readonly position: number;
}

/** 地点の鍵(`<データセットの位置>/<番号>`)のデータセットの位置。 */
export function datasetOfKey(key: string): number {
  return Number(key.split('/')[0]);
}

/**
 * 選んでいるデータセット: 上の枠で選んだもの(元と今の地点が選んだ時点と同じで、位置が要約にあるとき)、
 * そうでなければ今の地点のデータセット、それも無ければ先頭。データセットが無ければ null。
 */
export function chosenDataset(choice: DatasetChoice | null, source: unknown, currentKey: string | null, positions: readonly number[]): number | null {
  if (choice !== null && choice.source === source && choice.key === currentKey && positions.includes(choice.position)) return choice.position;
  if (currentKey !== null) {
    const current = datasetOfKey(currentKey);
    if (positions.includes(current)) return current;
  }
  return positions[0] ?? null;
}

/** 地点の行を薄くするか(階名を選んでいて、地点の階が選択の階に無い)。 */
export function isRowDimmed(floors: readonly number[] | null, panoramaFloor: number | null): boolean {
  return floors !== null && (panoramaFloor === null || !floors.includes(panoramaFloor));
}

/** 行を薄くするデータセット: 階名を選んでいるとき、選択の階の地点を 1 つも持たないもの(全階なら無し)。 */
export function offFloorDatasets(
  floors: readonly number[] | null,
  panoramas: readonly { readonly dataset: number; readonly floor: number | null }[],
  positions: readonly number[],
): Set<number> {
  if (floors === null) return new Set();
  const keep = new Set(panoramas.filter((p) => p.floor !== null && floors.includes(p.floor)).map((p) => p.dataset));
  return new Set(positions.filter((d) => !keep.has(d)));
}

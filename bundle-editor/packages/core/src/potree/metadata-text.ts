// metadata.json の points の字句での置換(詳細設計 §2.4)。hash は double に収まらないため、
// 書き戻しは元の文字列に対する最上位のオブジェクトの points の数字だけの置換で行う(入れ子の同名キーには当てない)。

/** 文字列の中の範囲(start 以上 end 未満)。 */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

/** 最上位のオブジェクトの points キーの値の数字の範囲を字句で特定する。見つからなければ POTREE_FORMAT。 */
export function findTopLevelPointsRange(text: string): TextRange {
  throw new Error('未実装: findTopLevelPointsRange');
}

/** 最上位の points の数字だけを置き換えた文字列を返す。同じ値なら元の文字列と同一。 */
export function replaceTopLevelPoints(text: string, points: number): string {
  throw new Error('未実装: replaceTopLevelPoints');
}

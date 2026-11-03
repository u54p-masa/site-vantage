// .nvr の奥行きのタイルの有無と読み(詳細設計 §17.1.2・§17.13)。タイルの形が実データで確かめられるまで、どの .nvr にも「無い」を返す
// (呼び手は点群から作る奥行きの格子に替える)。例外を投げない。

/** 読めた奥行きのタイル(パノラマの向きの正距円筒、m)。 */
export interface NvrDepthTile {
  readonly width: number;
  readonly height: number;
  readonly depth: Float32Array;
}

/** 奥行きのタイル。無ければ null(今はいつも null)。 */
export function readNvrDepth(_nvr: Uint8Array): NvrDepthTile | null {
  return null;
}

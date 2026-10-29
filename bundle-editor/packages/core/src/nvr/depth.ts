// 深度 png の復号(詳細設計 §2.3)。8 ビット・3 チャンネル以外は DEPTH_FORMAT。
// 画素の値は R + G × 256 + B × 65,536(mm)、0 は距離なし。

/** 深度(mm)。値は行優先の並び。 */
export interface DepthMap {
  readonly width: number;
  readonly height: number;
  readonly values: Uint32Array;
}

/**
 * 深度 png を復号する。8 ビット RGB でない・png として読めないときは DEPTH_FORMAT。
 * params には context の値(エントリ名など)を入れる。
 */
export function decodeDepthPng(png: Uint8Array, context?: { readonly entry?: string; readonly index?: number }): DepthMap {
  throw new Error('未実装: decodeDepthPng');
}

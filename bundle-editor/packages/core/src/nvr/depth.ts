// 深度 png の復号(詳細設計 §2.3)。8 ビット RGB はそのまま、インデックスカラー(ビット深度 1・2・4・8)はパレットで RGB に展開する
// (パレットに α があれば捨てる)。それ以外の色の形式と、png として壊れているものは DEPTH_FORMAT。
// 画素の値は R + G × 256 + B × 65,536(mm)、0 は距離なし。
import { convertIndexedToRgb, decode } from 'fast-png';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';

/** 深度(mm)。値は行優先の並び。 */
export interface DepthMap {
  readonly width: number;
  readonly height: number;
  readonly values: Uint32Array;
}

/**
 * 深度 png を復号する。8 ビット RGB でもインデックスカラーでもない・png として読めないときは DEPTH_FORMAT。
 * params には context の値(エントリ名など)を入れる。
 */
export function decodeDepthPng(png: Uint8Array, context?: { readonly entry?: string; readonly index?: number }): DepthMap {
  // index が分からないときは -1(params の名前は省かない約束。errors.ts の ErrorParamsByCode)。
  const fail = (cause?: unknown): BundleEditorError =>
    new BundleEditorError(ERROR_CODES.DEPTH_FORMAT, { entry: context?.entry ?? '', index: context?.index ?? -1 }, { cause });
  let decoded: ReturnType<typeof decode>;
  try {
    decoded = decode(png);
  } catch (error) {
    // png として読めない(壊れた深度 png)も DEPTH_FORMAT に寄せる(タスクの決定事項)。
    throw fail(error);
  }
  const { width, height, depth, channels, palette } = decoded;
  let data: ArrayLike<number> = decoded.data;
  /** 1 画素の要素数(RGB は 3、α 付きのパレットを展開したものは 4)。 */
  let stride = 3;
  if (palette !== undefined) {
    // インデックスカラー(実物の深度タイルに混じる。§2.3)。展開した要素数はパレットの 1 色の長さ(tRNS があれば 4)。
    try {
      data = convertIndexedToRgb(decoded);
    } catch (error) {
      // パレットの外を指す番号・空のパレットなど。
      throw fail(error);
    }
    // 展開できたならパレットは 1 色以上ある。
    stride = (palette[0] as readonly number[]).length;
  } else if (depth !== 8 || channels !== 3) {
    throw fail();
  }
  const values = new Uint32Array(width * height);
  // data は幅 × 高さ × stride の長さ(fast-png が保証する)。α は捨てる。
  for (let i = 0; i < values.length; i++) {
    const o = i * stride;
    values[i] = data[o]! + data[o + 1]! * 256 + data[o + 2]! * 65_536;
  }
  return { width, height, values };
}

// 深度 png の復号(詳細設計 §2.3)。8 ビット・3 チャンネル以外は DEPTH_FORMAT。
// 画素の値は R + G × 256 + B × 65,536(mm)、0 は距離なし。
import { decode } from 'fast-png';
import { BundleEditorError, ERROR_CODES } from '../errors.ts';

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
  // パレットの png は channels が 1 で返るので、ここで弾かれる。
  const { width, height, data, depth, channels } = decoded;
  if (depth !== 8 || channels !== 3) throw fail();
  const values = new Uint32Array(width * height);
  // 8 ビット RGB なら data は幅 × 高さ × 3 の長さ(fast-png が保証する)。
  for (let i = 0; i < values.length; i++) {
    const o = i * 3;
    values[i] = data[o]! + data[o + 1]! * 256 + data[o + 2]! * 65_536;
  }
  return { width, height, values };
}

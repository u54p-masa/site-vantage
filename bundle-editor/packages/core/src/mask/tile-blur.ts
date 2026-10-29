// タイルのぼかし(詳細設計 §4.16)。sharp に依存するのはこのモジュールだけ(§1.1)。
// sharp は静的に import しない(inspect・roundtrip・init はネイティブのモジュールを読まない。§1.2)。loadSharp で初めて読み込む。
import type sharpModule from 'sharp';

/** sharp の既定の export の型。 */
export type Sharp = typeof sharpModule;

/** 復号したタイルの保持の上限(worker ごと)。超えたら最も前に使ったものから捨てる。 */
export const TILE_CACHE_BYTES = 48 * 1_048_576;

/** fill の色。 */
export const FILL_RGB = [128, 128, 128] as const;

/**
 * sharp を読み込む(2 度目からは同じものを返す)。読み込んだ時に sharp.concurrency(1)・sharp.cache(false) にする。
 * worker の中では最初のパノラマの仕事のときに、主スレッドでは export でパノラマを開くときにプールを作る前に呼ぶ(§4.16)。
 */
export async function loadSharp(): Promise<Sharp> {
  throw new Error('TODO(A): loadSharp は未実装(詳細設計 §4.16)');
}

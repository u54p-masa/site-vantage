// パノラマのマスク(詳細設計 §4.15・§5.9)。nvr を解析し、深度で隠れを求め、段ごと・タイルごとに対象の画素を決めて、
// 変えるタイルだけを tile-blur.ts でぼかして差し替え、梱包する。worker の中でも主スレッドでも同じに動く純粋な計算にする
// (受けるのは計画が作った値だけ。§1.1)。
import type { PanoMaskJob, PanoMaskOutcome } from './types.ts';

/**
 * nvrMask の本体(§5.9)。
 * 1. nvr を解析し(NvrArchive.parse)、深度タイルを全部復号して大きさを検査する(projection.ts の checkDepthTiles)。
 * 2. ボリュームごとに隠れと見えを求める。3. 段ごと・タイルごとに対象を求め、変えるタイルをぼかして setEntry する。
 * 4. 変えたタイルが無ければ changed: false と当たりを返し、あれば pack したバイト列と変えたタイル(index の昇順)を返す。
 */
export async function maskPanorama(bytes: Uint8Array, job: PanoMaskJob): Promise<PanoMaskOutcome> {
  void bytes;
  void job;
  throw new Error('TODO(A): maskPanorama は未実装(詳細設計 §4.15・§5.9)');
}

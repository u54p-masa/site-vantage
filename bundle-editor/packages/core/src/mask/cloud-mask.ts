// 点群のマスク(詳細設計 §4.17・§5.10)。八分木のノード・PLY の点ごとに柱の内外を判定して、切り取り・塗りを当てる。
// 点のサイト座標は 整数座標 × scale + offset を site_transform の行列で写したもの。判定は geometry.ts の pointInPrism。
// worker の中でも主スレッドでも同じに動く純粋な計算にする(受けるのは計画が作った値だけ。§1.1)。
import type {
  ColorSum,
  MaskVolumesContext,
  OctreeNodeCollectOutcome,
  OctreeNodeInput,
  OctreeNodeMaskOutcome,
  PlyMaskOutcome,
  Rgb8,
  VolumeColors,
} from './types.ts';

/** 点の無い average のボリュームと gray の色(8 ビット)。 */
export const GRAY_RGB: Rgb8 = [128, 128, 128];

/**
 * octreeNodeMask の本体。compressed は octree.bin から読んだノードの圧縮済みのバイト列(範囲の検査は workers/tasks.ts が済ませる)。
 * 切り取るか塗る点が 1 つでもあれば残った点で encodeNode → compressNode にして返し、残りが 0 なら元の並びの先頭の 1 点を元のまま残す(keptOne)。
 * 塗る値は 8 ビットの色 × context.colorScale。rgb の属性が無い点群では塗らない。
 */
export function maskOctreeNode(compressed: Uint8Array, input: OctreeNodeInput, colors: VolumeColors): OctreeNodeMaskOutcome {
  void compressed;
  void input;
  void colors;
  throw new Error('TODO(B): maskOctreeNode は未実装(詳細設計 §4.17)');
}

/** octreeNodeCollect の本体。input.context.volumes(average のものだけ)ごとに、中の点の色の和(16 ビットのまま)と点の数を返す。 */
export function collectOctreeNode(compressed: Uint8Array, input: OctreeNodeInput): OctreeNodeCollectOutcome {
  void compressed;
  void input;
  throw new Error('TODO(B): collectOctreeNode は未実装(詳細設計 §4.17・§5.10)');
}

/** plyMask の本体。同じ判定を PLY に当て、色は 8 ビットのまま書く。全部落ちるときは先頭の 1 頂点を残す。変えなければ bytes は null。 */
export function maskPly(bytes: Uint8Array, entry: string, context: MaskVolumesContext, colors: VolumeColors): PlyMaskOutcome {
  void bytes;
  void entry;
  void context;
  void colors;
  throw new Error('TODO(B): maskPly は未実装(詳細設計 §4.17)');
}

/** 色の倍率ごとに分けた色の和(データセットの colorScale)。 */
export interface ScaledColorSum {
  readonly colorScale: 1 | 256;
  readonly sum: ColorSum;
}

/** ボリューム 1 つの平均色: Σ(和 ÷ 倍率)÷ 点の数を四捨五入する。点が 0 なら GRAY_RGB(§4.17)。 */
export function averageColor(parts: readonly ScaledColorSum[]): Rgb8 {
  void parts;
  throw new Error('TODO(B): averageColor は未実装(詳細設計 §4.17)');
}

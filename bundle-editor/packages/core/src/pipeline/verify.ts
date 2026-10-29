// 検証(段 5。roundtrip のみ。詳細設計 §5.4)。出力を開き直してエントリ数・名前・順・CRC-32・大きさを元と比べる。
import type { ProgressReporter } from './progress.ts';
import type { ZipReader } from '../zip/reader.ts';

export type VerifyReason = 'name' | 'order' | 'size' | 'crc' | 'missing' | 'extra' | 'content';

export interface VerifyMismatch {
  /** 元(missing 以外)か出力(extra)のエントリの番号。 */
  readonly index: number;
  readonly entry: string;
  readonly reason: VerifyReason;
  /** 元と出力を並べて解凍して最初に食い違ったバイト位置(求めたときだけ)。 */
  readonly byteOffset?: number;
}

export interface VerifyResult {
  readonly entries: number;
  readonly match: number;
  readonly mismatch: number;
  readonly mismatches: readonly VerifyMismatch[];
}

/** recompress のときの点群の検査(CRC で比べず、ノードの解凍後の中身と pointCount で比べる)。 */
export interface DeferredCloudCheck {
  /** 元の hierarchy.bin・octree.bin のエントリの番号(手順 2 で元と比べない)。 */
  readonly hierarchyEntry: number;
  readonly octreeEntry: number;
  /** 出力の側を作業領域へ解凍して比べる。一致なら true、違えばその理由。 */
  check(output: ZipReader): Promise<{ readonly match: true } | { readonly match: false; readonly reason: VerifyReason; readonly byteOffset?: number }>;
}

export interface VerifyOptions {
  readonly deferredClouds?: readonly DeferredCloudCheck[];
  readonly signal?: AbortSignal;
  readonly progress?: ProgressReporter;
}

/** 元と出力を比べる。 */
export async function verifyOutput(original: ZipReader, output: ZipReader, options?: VerifyOptions): Promise<VerifyResult> {
  throw new Error('未実装: verifyOutput');
}

// 点群のまとまり(詳細設計 §5.3)。cloud/ の 3 エントリを 1 つのまとまりとして、最初のエントリの番に
// octree.bin を作業領域の cloud-<データセットの位置>/ へ解凍し、ノードごとに仕事を配って詰め直す。
import type { Bundle } from '../bundle/bundle.ts';
import type { WorkerPool } from '../workers/pool.ts';
import type { KindCount } from './pipeline.ts';
import type { Mismatch } from './compare.ts';
import type { ProgressReporter } from './progress.ts';

/** 作業領域の中のまとまりのフォルダ名。 */
export function cloudDirName(dataset: number): string {
  return `cloud-${dataset}`;
}

export interface CloudGroupContext {
  readonly bundle: Bundle;
  /** データセットの位置(DatasetInfo.position)。 */
  readonly dataset: number;
  /** 作業領域(この下に cloud-<n>/ を作る)。 */
  readonly workRoot: string;
  readonly pool: WorkerPool;
  /** 未完了の仕事の上限(jobs × 2)。 */
  readonly window: number;
  readonly recompress: boolean;
  readonly signal?: AbortSignal;
  readonly progress: ProgressReporter;
}

/** まとまりを処理した結果。3 エントリはそれぞれの番に、一致なら写し、違えば deflate で書く。 */
export interface CloudGroupOutcome {
  /** cloud-<n>/ のパス。 */
  readonly dir: string;
  readonly metadataText: string;
  readonly hierarchy: Buffer;
  /** 詰め直した octree.bin(作業領域の中)。 */
  readonly octreePath: string;
  readonly octreeSize: number;
  readonly octreeCrc32: number;
  /** 作業領域の解凍済みの元の octree.bin(recompress の検証で使う)。 */
  readonly originalOctreePath: string;
  /** 3 エントリのそれぞれが元と一致したか(一致なら写す)。 */
  readonly same: { readonly metadata: boolean; readonly hierarchy: boolean; readonly octree: boolean };
  /** ノードを単位に数えた件数(ファイルとしての不一致も同じ種類に数える)。 */
  readonly counts: KindCount;
  readonly mismatches: readonly Mismatch[];
  /** cloud-<n>/ を消す。2 度呼んでもよい。 */
  release(): Promise<void>;
}

/** まとまりを処理する(§5.3 の手順 1〜4)。 */
export async function processCloudGroup(context: CloudGroupContext): Promise<CloudGroupOutcome> {
  throw new Error('未実装: processCloudGroup');
}

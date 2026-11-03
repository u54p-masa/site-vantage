// ラベルの worker との受け渡し(詳細設計 §15.7.4)。型と上限の既定だけを持ち、1 通の処理は label-core.ts。
// どの通知も世代を持ち、worker は今の世代(最後の begin)と違う通知を捨てる。応答も世代を持ち、AiRun は古い世代の応答を捨てる。
import type { LabelBounds, QuatTuple, Vec3Tuple } from '../../shared/ai-api.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { LabelPoints } from '../../shared/label-codec.ts';

/** worker が持つものの上限(機能設計 §14.9.2 の仮置きの値)。 */
export interface LabelLimits {
  /** 点の保持のバイト数(1 点 16 バイト)。 */
  readonly heldBytes: number;
  /** 候補の点の数。 */
  readonly candidates: number;
  /** 今のパノラマの格子と作業のバイト数。 */
  readonly workBytes: number;
}

export const DEFAULT_LABEL_LIMITS: LabelLimits = {
  heldBytes: 1.2 * 1024 ** 3,
  candidates: 20_000_000,
  workBytes: 0.4 * 1024 ** 3,
};

/** ノードの指し(データセットの ID とノードの名前)。 */
export interface LabelNodeRef {
  readonly dataset: number;
  readonly name: string;
}

export interface LabelBegin {
  readonly type: 'begin';
  readonly generation: number;
  /** 作業の置き場 ai-work/<runId>/ の名前。 */
  readonly runId: string;
  /** 計算の原点 O(サイト座標。最初のパノラマの位置を 1 m に丸めた点)。 */
  readonly origin: Vec3Tuple;
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
  /** 当たりの割合(0〜1)。 */
  readonly ratio: number;
  readonly limits: LabelLimits;
}

export interface LabelNeed {
  readonly type: 'need';
  readonly generation: number;
  /** これから写すパノラマの順番。持っているノードはこの番号で使ったことにする(LRU)。 */
  readonly order: number;
  readonly nodes: readonly LabelNodeRef[];
}

export interface LabelNode {
  readonly type: 'node';
  readonly generation: number;
  readonly dataset: number;
  readonly name: string;
  /** ノードの箱の最小の角(データセット座標・倍精度)。 */
  readonly nodeMin: Vec3Tuple;
  /** ノードの最小の角からの単精度の x, y, z の繰り返し(transfer)。 */
  readonly positions: Float32Array;
  /** 残した点の元の番号(transfer)。マスクで落としていなければ null(並びの番号が元の番号)。 */
  readonly indices: Uint32Array | null;
}

export interface LabelPano {
  readonly type: 'pano';
  readonly generation: number;
  readonly order: number;
  readonly imageId: number;
  /** パノラマの位置(サイト座標)。 */
  readonly position: Vec3Tuple;
  /** [w, x, y, z]。局所 → サイトの回転。 */
  readonly quaternion: QuatTuple;
  /** そのパノラマの距離 r(m。縮めた後)。 */
  readonly radius: number;
  /** 4,096 × 2,048 の 1 ビットの格子(各 1 MiB。transfer)。 */
  readonly union: Uint8Array;
  readonly edge: Uint8Array;
}

export interface LabelFinish {
  readonly type: 'finish';
  readonly generation: number;
}

export type LabelRequest = LabelBegin | LabelNeed | LabelNode | LabelPano | LabelFinish;

/** 見えの分類ごとの点の数。 */
export interface LabelClassCounts {
  readonly hit: number;
  readonly miss: number;
  readonly hidden: number;
  readonly unknown: number;
}

export type LabelFailureReason = 'memory' | 'tooBroad' | 'workFile';

export interface LabelMissing {
  readonly type: 'missing';
  readonly generation: number;
  readonly order: number;
  readonly nodes: readonly LabelNodeRef[];
}

export interface LabelPanoDone {
  readonly type: 'panoDone';
  readonly generation: number;
  readonly order: number;
  readonly counts: LabelClassCounts;
  /** その時点の候補の点の数(全パノラマの合計)。 */
  readonly candidates: number;
  /** worker が持つバイト数(保持 + 候補 + 格子と作業)。 */
  readonly heldBytes: number;
}

export interface LabelResult {
  readonly type: 'result';
  readonly generation: number;
  /** §15.8.2 の符号化の前の点の指し(データセットの ID・ノードの名前・番号の昇順。番号の列は transfer)。 */
  readonly points: LabelPoints;
  readonly pointCount: number;
  /** サイト座標の軸にそろえた範囲。点が無ければ null。 */
  readonly bounds: LabelBounds | null;
}

export interface LabelFailure {
  readonly type: 'failure';
  readonly generation: number;
  readonly reason: LabelFailureReason;
}

export type LabelResponse = LabelMissing | LabelPanoDone | LabelResult | LabelFailure;

/** 応答と、transfer する ArrayBuffer の列。 */
export type LabelPost = (message: LabelResponse, transfer?: Transferable[]) => void;

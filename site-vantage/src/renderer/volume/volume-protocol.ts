// 体積の worker との受け渡しと 1 通の処理(詳細設計 §11.5)。worker の入口は handleVolumeMessage を呼ぶだけ。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { BaseCondition, Ceiling, Plane } from './base-surface.ts';
import type { Vec2 } from './polygon.ts';
import { VolumeAccumulator, type VolumeFailureReason } from './volume-accumulator.ts';
import type { GridSpec } from './volume-grid.ts';

export interface VolumeBegin {
  readonly type: 'begin';
  readonly generation: number;
  readonly origin: readonly [number, number, number];
  /** O からの相対。 */
  readonly polygon: readonly Vec2[];
  readonly grid: GridSpec;
  readonly base: BaseCondition;
  readonly ceiling: Ceiling;
  readonly matrices: readonly AffineMatrix12[];
  readonly maxBytes: number;
}

export interface VolumeNode {
  readonly type: 'node';
  readonly generation: number;
  readonly node: number;
  readonly dataset: number;
  /** ノードの箱の最小の角(データセット座標・倍精度)。 */
  readonly nodeMin: readonly [number, number, number];
  readonly points: number;
  readonly positions: Float32Array;
}

export interface VolumeFinish {
  readonly type: 'finish';
  readonly generation: number;
}

export type VolumeRequest = VolumeBegin | VolumeNode | VolumeFinish;

export interface VolumeResultMessage {
  readonly type: 'result';
  readonly generation: number;
  readonly fill: number;
  readonly cut: number;
  readonly area: number;
  readonly weightSum: number;
  readonly maxHeight: number;
  readonly points: number;
  readonly excluded: number;
  readonly filledRatio: number;
  readonly plane: Plane;
  readonly vertexZ: readonly (number | null)[];
  readonly top: Float32Array;
  readonly filled: Uint8Array;
}

export type VolumeResponse =
  | { readonly type: 'ack'; readonly generation: number; readonly node: number; readonly inside: number }
  | { readonly type: 'progress'; readonly generation: number; readonly rows: number }
  | VolumeResultMessage
  | { readonly type: 'failure'; readonly generation: number; readonly reason: VolumeFailureReason; readonly vertex?: number };

/** worker の状態(今の世代と集計)。 */
export interface VolumeWorkerState {
  generation: number;
  accumulator: VolumeAccumulator | null;
}

export const createVolumeWorkerState = (): VolumeWorkerState => ({ generation: -1, accumulator: null });

export type VolumePost = (message: VolumeResponse, transfer?: Transferable[]) => void;

/** 1 通を処理する。世代が今の計算と違う通知は捨てる。例外は failure(invalid)にして点を捨てる。 */
export function handleVolumeMessage(state: VolumeWorkerState, message: VolumeRequest, post: VolumePost): void {
  if (message.type === 'begin') {
    state.generation = message.generation;
    state.accumulator = null;
    try {
      state.accumulator = new VolumeAccumulator(message);
    } catch {
      post({ type: 'failure', generation: message.generation, reason: 'invalid' });
    }
    return;
  }
  if (message.generation !== state.generation || state.accumulator === null) return;
  const acc = state.accumulator;
  const generation = state.generation;
  const fail = (reason: VolumeFailureReason, vertex?: number): void => {
    state.accumulator = null;
    post(vertex === undefined ? { type: 'failure', generation, reason } : { type: 'failure', generation, reason, vertex });
  };
  try {
    if (message.type === 'node') {
      const inside = acc.addNode(message.dataset, message.nodeMin, message.points, message.positions);
      if (inside === null) return fail('invalid');
      if (acc.full) return fail('tooLarge');
      post({ type: 'ack', generation, node: message.node, inside });
      return;
    }
    const outcome = acc.finish((rows) => post({ type: 'progress', generation, rows }));
    state.accumulator = null;
    if (!outcome.ok) return fail(outcome.reason, outcome.vertex);
    const v = outcome.value;
    post({ type: 'result', generation, fill: v.fill, cut: v.cut, area: v.area, weightSum: v.weightSum, maxHeight: v.maxHeight, points: v.points, excluded: v.excluded, filledRatio: v.filledRatio, plane: v.plane, vertexZ: v.vertexZ, top: v.top, filled: v.filled }, [
      v.top.buffer as ArrayBuffer,
      v.filled.buffer as ArrayBuffer,
    ]);
  } catch {
    fail('invalid');
  }
}

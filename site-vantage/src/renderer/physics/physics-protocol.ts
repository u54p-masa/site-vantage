// 簡易物理の worker との受け渡しと 1 通の処理 handlePhysicsMessage(詳細設計 §65.1・§65.4.2)。入口(physics.worker.ts)は処理を呼ぶだけ。
// どの通も世代を持ち、今の世代(最後の begin)と違う通は捨てる。cancel はその世代を捨てる。途中の進み具合は返さない(§65.4.1)。
// 順は begin → (tileBegin → node × n → tileEnd) × タイルの数 → finish。順の外れは invalid、tileEnd の失敗はその場で返し、以後の通を受けない。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import type { CropBox } from '../../shared/crop.ts';
import type { PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import type { HideShape } from '../view/hide-volume.ts';
import { IndexBuilder, type PhysicsTileSpec } from './index-build.ts';
import type { IndexGrid } from './occupancy-index.ts';

export interface PhysicsBegin {
  readonly type: 'begin';
  readonly generation: number;
  /** 索引の方式。 */
  readonly mode: PhysicsIndexMode;
  /** 原点 o(サイト座標)= 箱の中心。 */
  readonly origin: Vec3;
  readonly box: CropBox;
  readonly margin: number;
  readonly cell: number;
  readonly voxel: number;
  readonly occupancyMin: number;
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
  /** 入っているスペースクリアの立体の形(サイト座標)。 */
  readonly hide: readonly HideShape[];
  readonly tableLimitBytes: number;
  /** 代表点の数の上限(points)。 */
  readonly pointsMax: number;
  /** 索引のバイト数の上限(bitmap。bits + cellBlock)。 */
  readonly indexBytesLimit: number;
}

export interface PhysicsNode {
  readonly type: 'node';
  readonly generation: number;
  readonly dataset: number;
  /** ノードの箱の最小の角(データセット座標・倍精度)。 */
  readonly nodeMin: Vec3;
  readonly points: number;
  /** ノードの最小の角からの単精度の x, y, z の繰り返し(transfer)。 */
  readonly positions: Float32Array;
}

/** タイルの始まり(詳細設計 §65.4.2)。タイルを浮動小数の箱で運ばず、ボクセルの番号で運ぶ。 */
export interface PhysicsTileBegin {
  readonly type: 'tileBegin';
  readonly generation: number;
  readonly tile: PhysicsTileSpec;
}

/** タイルの終わり(溜め先を片付ける。失敗はその場で PhysicsFailure を返す)。 */
export interface PhysicsTileEnd {
  readonly type: 'tileEnd';
  readonly generation: number;
}

export interface PhysicsFinish {
  readonly type: 'finish';
  readonly generation: number;
}

export interface PhysicsCancel {
  readonly type: 'cancel';
  readonly generation: number;
}

export type PhysicsRequest = PhysicsBegin | PhysicsTileBegin | PhysicsNode | PhysicsTileEnd | PhysicsFinish | PhysicsCancel;

interface PhysicsDoneBase {
  readonly type: 'done';
  readonly generation: number;
  readonly grid: IndexGrid;
  /** ボクセルの数。 */
  readonly count: number;
  /** 範囲の中で足した点の数。 */
  readonly points: number;
}

/** 索引の配列はどれも transfer。 */
export type PhysicsDone =
  | (PhysicsDoneBase & { readonly kind: 'points'; readonly cellStart: Uint32Array; readonly positions: Float32Array })
  | (PhysicsDoneBase & { readonly kind: 'bitmap'; readonly cellBlock: Int32Array; readonly bits: Uint32Array });

export interface PhysicsFailure {
  readonly type: 'failure';
  readonly generation: number;
  readonly reason: 'invalid' | 'memory' | 'tooMany' | 'tooLarge';
}

export type PhysicsResponse = PhysicsDone | PhysicsFailure;

export type PhysicsPost = (message: PhysicsResponse, transfer: ArrayBuffer[]) => void;

/** worker の中の状態(世代ごとに begin で作り直す)。 */
export interface PhysicsWorkerState {
  generation: number | null;
  builder: IndexBuilder | null;
  /** failure を返した後は通を受けない。 */
  failed: boolean;
}

export function newPhysicsWorkerState(): PhysicsWorkerState {
  return { generation: null, builder: null, failed: false };
}

function fail(state: PhysicsWorkerState, post: PhysicsPost, reason: PhysicsFailure['reason']): void {
  state.failed = true;
  state.builder = null;
  post({ type: 'failure', generation: state.generation ?? -1, reason }, []);
}

/** 1 通の処理。世代の違う通は捨てる。begin は世代を替えて状態を作り直す。 */
export function handlePhysicsMessage(state: PhysicsWorkerState, message: PhysicsRequest, post: PhysicsPost): void {
  if (message.type === 'begin') {
    Object.assign(state, newPhysicsWorkerState(), { generation: message.generation });
    try {
      state.builder = new IndexBuilder(message);
    } catch {
      fail(state, post, 'invalid');
    }
    return;
  }
  if (message.generation !== state.generation || state.failed) return;
  const builder = state.builder;
  if (message.type === 'cancel') {
    Object.assign(state, newPhysicsWorkerState());
    return;
  }
  if (builder === null) return;
  switch (message.type) {
    case 'tileBegin':
      if (builder.tileBegin(message.tile) === 'invalid') fail(state, post, 'invalid');
      return;
    case 'node':
      // memory はそのタイルの以後の点を捨て、tileEnd で返す。
      if (builder.addNode(message.dataset, message.nodeMin, message.positions, message.points) === 'invalid') fail(state, post, 'invalid');
      return;
    case 'tileEnd': {
      const r = builder.tileEnd();
      if (r !== 'ok') fail(state, post, r);
      return;
    }
    case 'finish': {
      state.builder = null;
      const r = builder.finish();
      if (!r.ok) {
        fail(state, post, r.reason);
        return;
      }
      const ix = r.index;
      const { grid, count, points } = ix;
      const generation = message.generation;
      state.generation = null;
      if (ix.kind === 'points') post({ type: 'done', generation, kind: 'points', grid, cellStart: ix.cellStart, positions: ix.positions, count, points }, [ix.cellStart.buffer as ArrayBuffer, ix.positions.buffer as ArrayBuffer]);
      else post({ type: 'done', generation, kind: 'bitmap', grid, cellBlock: ix.cellBlock, bits: ix.bits, count, points }, [ix.cellBlock.buffer as ArrayBuffer, ix.bits.buffer as ArrayBuffer]);
      return;
    }
  }
}

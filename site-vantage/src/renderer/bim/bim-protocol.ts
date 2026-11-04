// 部材の worker との受け渡しと 1 通の処理 handleBimMessage(詳細設計 §18.5.3)。入口(bim.worker.ts)は処理を呼ぶだけ。
// どの通知も世代を持ち、今の世代(最後の begin)と違う通知は捨てる。壊れた通知・begin の前・finish の後の node は failure(invalid)。
import type { Vec3Tuple } from '../../shared/bim-api.ts';
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { type BimNodeLabel, type BimPackRange, type BimPackedChunk, type BimPointFormat, BimPacker } from './bim-pack.ts';

export type { BimNodeLabel, BimPackRange, BimPointFormat };

export interface BimWorkerBegin {
  readonly type: 'begin';
  readonly generation: number;
  /** 点の形(1 は x・y・z と種類の 13 バイト。§18.3.4。2 は x・y・z と元の色とラベルの番号の 16 バイト。§20.3.4)。 */
  readonly format: BimPointFormat;
  /** 原点(サイト座標・倍精度)。 */
  readonly origin: Vec3Tuple;
  /** 範囲の箱(原点からの相対)。 */
  readonly range: BimPackRange;
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
}

export interface BimWorkerNode {
  readonly type: 'node';
  readonly generation: number;
  readonly dataset: number;
  /** ノードの箱の最小の角(データセット座標・倍精度)。 */
  readonly nodeMin: Vec3Tuple;
  readonly points: number;
  /** ノードの最小の角からの単精度の x・y・z(transfer)。 */
  readonly positions: Float32Array;
  /** マスクで点を落としたときの残した点の元の番号(落とさなければ null)。 */
  readonly indices: Uint32Array | null;
  /** ラベルの種類の番号(形 2 はラベルの番号)と昇順の元の番号の列を、優先の高い順に(transfer)。 */
  readonly labels: readonly BimNodeLabel[];
  /** 形 2 の元の色の R・G・B(長さ points × 3。transfer)。形 1 は null。 */
  readonly colors: Uint8Array | null;
}

export interface BimWorkerFinish {
  readonly type: 'finish';
  readonly generation: number;
}

export type BimWorkerRequest = BimWorkerBegin | BimWorkerNode | BimWorkerFinish;

export interface BimWorkerChunk {
  readonly type: 'chunk';
  readonly generation: number;
  readonly seq: number;
  readonly count: number;
  /** §18.3.4 の形(x・y・z の float32 × count の後に種類の u8 × count。transfer)。 */
  readonly bytes: Uint8Array;
}

export interface BimWorkerAck {
  readonly type: 'ack';
  readonly generation: number;
  /** その世代で受けたノードの数。 */
  readonly nodes: number;
  /** このノードで範囲の中に残した点の数。 */
  readonly points: number;
}

export interface BimWorkerDone {
  readonly type: 'done';
  readonly generation: number;
  readonly chunks: number;
  readonly points: number;
}

export interface BimWorkerFailure {
  readonly type: 'failure';
  readonly generation: number;
  readonly reason: 'invalid';
}

export type BimWorkerReply = BimWorkerChunk | BimWorkerAck | BimWorkerDone | BimWorkerFailure;

export type BimPost = (message: BimWorkerReply, transfer: ArrayBuffer[]) => void;

/** worker の中の状態(世代ごとに begin で作り直す)。 */
export interface BimWorkerState {
  generation: number | null;
  packer: BimPacker | null;
  nodes: number;
  /** finish を受けた。 */
  finished: boolean;
  /** failure を返した後は通知を足さない。 */
  failed: boolean;
}

export function newBimWorkerState(): BimWorkerState {
  return { generation: null, packer: null, nodes: 0, finished: false, failed: false };
}

function fail(state: BimWorkerState, post: BimPost, generation: number): void {
  state.failed = true;
  state.packer = null;
  post({ type: 'failure', generation, reason: 'invalid' }, []);
}

function postChunk(state: BimWorkerState, post: BimPost, c: BimPackedChunk): void {
  post({ type: 'chunk', generation: state.generation!, seq: c.seq, count: c.count, bytes: c.bytes }, [c.bytes.buffer as ArrayBuffer]);
}

/** 形 1 は種類の番号 1〜7、形 2 はラベルの番号 1〜255。 */
const isLabels = (v: unknown, format: BimPointFormat): v is readonly BimNodeLabel[] =>
  Array.isArray(v) && v.every((l) => typeof l === 'object' && l !== null && Number.isInteger(l.kind) && l.kind >= 1 && l.kind <= (format === 2 ? 255 : 7) && l.indices instanceof Uint32Array);

function handleNode(state: BimWorkerState, m: BimWorkerNode, post: BimPost): void {
  const packer = state.packer;
  const valid =
    packer !== null &&
    !state.finished &&
    packer.hasDataset(m.dataset) &&
    Number.isSafeInteger(m.points) &&
    m.points >= 0 &&
    m.positions instanceof Float32Array &&
    m.positions.length === m.points * 3 &&
    (m.indices === null || (m.indices instanceof Uint32Array && m.indices.length === m.points)) &&
    Array.isArray(m.nodeMin) &&
    m.nodeMin.length === 3 &&
    m.nodeMin.every(Number.isFinite) &&
    isLabels(m.labels, packer.format) &&
    (packer.format === 1 ? m.colors === null || m.colors === undefined : m.colors instanceof Uint8Array && m.colors.length === m.points * 3);
  if (!valid) {
    fail(state, post, m.generation);
    return;
  }
  const { kept, chunks } = packer.add(m.dataset, m.nodeMin, m.points, m.positions, m.indices, m.labels, packer.format === 2 ? m.colors : null);
  for (const c of chunks) postChunk(state, post, c);
  state.nodes++;
  post({ type: 'ack', generation: state.generation!, nodes: state.nodes, points: kept }, []);
}

/** 1 通の処理。begin は世代を替えて状態を作り直す。begin の前の通知・知らない種類は failure。 */
export function handleBimMessage(state: BimWorkerState, message: BimWorkerRequest, post: BimPost): void {
  const type = (message as { type?: unknown }).type;
  if (type === 'begin') {
    const b = message as BimWorkerBegin;
    Object.assign(state, newBimWorkerState(), { generation: b.generation });
    if (b.format !== 1 && b.format !== 2) {
      fail(state, post, b.generation);
      return;
    }
    try {
      state.packer = new BimPacker(b.origin, b.range, b.matrices, undefined, b.format);
    } catch {
      fail(state, post, b.generation);
    }
    return;
  }
  const generation = typeof message.generation === 'number' ? message.generation : -1;
  if (state.generation === null) {
    fail(state, post, generation);
    return;
  }
  if (generation !== state.generation || state.failed) return;
  switch (type) {
    case 'node':
      handleNode(state, message as BimWorkerNode, post);
      return;
    case 'finish': {
      const packer = state.packer;
      if (packer === null || state.finished) {
        fail(state, post, generation);
        return;
      }
      state.finished = true;
      const r = packer.finish();
      if (r.chunk !== null) postChunk(state, post, r.chunk);
      post({ type: 'done', generation, chunks: r.chunks, points: r.points }, []);
      return;
    }
    default:
      fail(state, post, generation);
  }
}

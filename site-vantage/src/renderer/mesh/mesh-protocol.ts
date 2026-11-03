// メッシュの worker との受け渡しと 1 通の処理 handleMeshMessage(詳細設計 §17.5.3)。入口(mesh.worker.ts)は処理を呼ぶだけ。
// 点ごとに nodeMin を足して行列 12 項を倍精度で当ててサイト座標にし、o を引いて −yaw 回して L にする(three の行列を通さない。§11.2 と同じ理由)。
// 行き先 voxel の点は広げた範囲の中(境を含む)だけをボクセルへ足し、行き先 depth の点は今のパノラマの奥行きの格子へ足す。
// どの通知も世代を持ち、今の世代(最後の begin)と違う通知は捨てる。応答も世代を持つ。
import type { AffineMatrix12 } from '../../shared/bridge-api.ts';
import { type MeshBoxL, type MeshFrame, containsLocal, siteToLocal } from '../../shared/mesh-box.ts';
import type { Vec3 } from '../../shared/node-box.ts';
import { DepthGridBuilder } from './mesh-depth.ts';
import { REPRESENTATIVE_CHUNK_POINTS, type RepresentativeChunk, VOXEL_TABLE_LIMIT_BYTES, VoxelAccumulator } from './mesh-voxel.ts';

export { VOXEL_TABLE_LIMIT_BYTES };

export interface MeshBegin {
  readonly type: 'begin';
  readonly generation: number;
  /** フレーム L の o(サイト座標)と yaw。 */
  readonly frame: MeshFrame;
  /** 箱と広げた範囲(L)。 */
  readonly box: MeshBoxL;
  readonly range: MeshBoxL;
  /** ボクセルの大きさ(m)と原点(L)。outputOrigin は代表の点から引く出力の原点(タイル化メッシュの o_t。無ければ 0。詳細設計 §19.2.1)。 */
  readonly voxel: { readonly size: number; readonly origin: Vec3; readonly outputOrigin?: Vec3 };
  /** データセットの ID(10 進の文字列)→ データセット座標からサイト座標への行列 12 項。 */
  readonly matrices: Readonly<Record<string, AffineMatrix12>>;
  /** ボクセルの表の確保の上限(バイト)。 */
  readonly tableLimitBytes: number;
}

export interface MeshNode {
  readonly type: 'node';
  readonly generation: number;
  readonly target: 'voxel' | 'depth';
  /** データセットの ID。 */
  readonly dataset: number;
  /** ノードの箱の最小の角(データセット座標・倍精度)。 */
  readonly nodeMin: Vec3;
  readonly points: number;
  /** ノードの最小の角からの単精度の x, y, z の繰り返し(transfer)。 */
  readonly positions: Float32Array;
  /** u8 × 3 × 点の数(transfer)。行き先 depth では null でよい。 */
  readonly colors: Uint8Array | null;
}

export interface MeshDepthBegin {
  readonly type: 'depthBegin';
  readonly generation: number;
  /** 使うパノラマの列の番号。 */
  readonly index: number;
  /** パノラマの位置(サイト座標・倍精度)。 */
  readonly position: Vec3;
  readonly radius: number;
}

export interface MeshDepthEnd {
  readonly type: 'depthEnd';
  readonly generation: number;
  readonly index: number;
}

export interface MeshFinish {
  readonly type: 'finish';
  readonly generation: number;
}

/** 代表の点の塊を 1 つ求める(renderer は mesh:points の答えのたびに送る。持つ塊を送り途中の 2 つまでにするため。§17.5.2 の 4)。 */
export interface MeshNext {
  readonly type: 'next';
  readonly generation: number;
}

export type MeshRequest = MeshBegin | MeshNode | MeshDepthBegin | MeshDepthEnd | MeshFinish | MeshNext;

/** finish で先に送る塊の数(送り途中の上限と同じ)。 */
export const CHUNKS_AHEAD = 2;

export interface MeshAck {
  readonly type: 'ack';
  readonly generation: number;
  /** その世代で受けたノードの数(行き先を問わない)。 */
  readonly nodes: number;
}

export interface MeshDepthGrid {
  readonly type: 'depth';
  readonly generation: number;
  readonly index: number;
  /** float32 × 2,048 × 1,024(m、0 は無い画素。transfer)。 */
  readonly depth: Float32Array;
  /** u8 × 2,048 × 1,024(transfer)。 */
  readonly count: Uint8Array;
}

export interface MeshChunk {
  readonly type: 'chunk';
  readonly generation: number;
  readonly seq: number;
  readonly count: number;
  /** float32 × 3 × count(L。transfer)。 */
  readonly positions: Float32Array;
  /** u8 × 3 × count(transfer)。 */
  readonly colors: Uint8Array;
}

export interface MeshDone {
  readonly type: 'done';
  readonly generation: number;
  readonly chunks: number;
  readonly representatives: number;
  /** 広げた範囲の中の全点の数(全解像度)。 */
  readonly rangePoints: number;
  /** 箱の中の全点の数(全解像度)。 */
  readonly boxPoints: number;
}

export interface MeshFailure {
  readonly type: 'failure';
  readonly generation: number;
  readonly reason: 'voxelMemory' | 'invalid';
}

export type MeshResponse = MeshAck | MeshDepthGrid | MeshChunk | MeshDone | MeshFailure;

export type MeshPost = (message: MeshResponse, transfer: ArrayBuffer[]) => void;

/** worker の中の状態(世代ごとに begin で作り直す)。 */
export interface MeshWorkerState {
  generation: number | null;
  begin: MeshBegin | null;
  voxels: VoxelAccumulator | null;
  depth: { readonly index: number; readonly grid: DepthGridBuilder } | null;
  nodes: number;
  rangePoints: number;
  boxPoints: number;
  /** failure を返した後は通知を足さない。 */
  failed: boolean;
  /** finish の後のまだ送っていない塊と、done の値(全部送ったら done を送って null にする)。 */
  pending: { readonly chunks: RepresentativeChunk[]; readonly done: Omit<MeshDone, 'type' | 'generation'> } | null;
}

export function newMeshWorkerState(): MeshWorkerState {
  return { generation: null, begin: null, voxels: null, depth: null, nodes: 0, rangePoints: 0, boxPoints: 0, failed: false, pending: null };
}

/** 行列 12 項(行優先の 3 行 4 列)をデータセット座標の点に当てる。 */
function apply(m: AffineMatrix12, x: number, y: number, z: number): [number, number, number] {
  return [m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]];
}

function fail(state: MeshWorkerState, post: MeshPost, reason: MeshFailure['reason']): void {
  state.failed = true;
  state.voxels = null;
  state.depth = null;
  post({ type: 'failure', generation: state.generation ?? -1, reason }, []);
}

function handleNode(state: MeshWorkerState, m: MeshNode, post: MeshPost): void {
  const begin = state.begin!;
  const matrix = begin.matrices[String(m.dataset)];
  const validShape =
    Number.isSafeInteger(m.points) &&
    m.points >= 0 &&
    m.positions instanceof Float32Array &&
    m.positions.length === m.points * 3 &&
    (m.target === 'depth' ? m.colors === null || (m.colors instanceof Uint8Array && m.colors.length === m.points * 3) : m.colors instanceof Uint8Array && m.colors.length === m.points * 3);
  if (matrix === undefined || !validShape || (m.target !== 'voxel' && m.target !== 'depth')) {
    fail(state, post, 'invalid');
    return;
  }
  const [mx, my, mz] = m.nodeMin;
  const p = m.positions;
  if (m.target === 'depth') {
    const d = state.depth;
    if (d === null) {
      fail(state, post, 'invalid');
      return;
    }
    for (let i = 0; i < m.points; i++) {
      const s = apply(matrix, mx + p[i * 3]!, my + p[i * 3 + 1]!, mz + p[i * 3 + 2]!);
      d.grid.add(s[0], s[1], s[2]);
    }
  } else {
    const voxels = state.voxels;
    // finish の後の node は受けない。
    if (voxels === null) {
      fail(state, post, 'invalid');
      return;
    }
    const c = m.colors!;
    for (let i = 0; i < m.points; i++) {
      const l = siteToLocal(begin.frame, apply(matrix, mx + p[i * 3]!, my + p[i * 3 + 1]!, mz + p[i * 3 + 2]!));
      if (!containsLocal(begin.range, l)) continue;
      state.rangePoints++;
      if (containsLocal(begin.box, l)) state.boxPoints++;
      if (voxels.add(l[0], l[1], l[2], c[i * 3]!, c[i * 3 + 1]!, c[i * 3 + 2]!) === 'voxelMemory') {
        fail(state, post, 'voxelMemory');
        return;
      }
    }
  }
  state.nodes++;
  post({ type: 'ack', generation: state.generation!, nodes: state.nodes }, []);
}

/** 1 通の処理。世代の違う通知は捨てる。begin は世代を替えて状態を作り直す。 */
export function handleMeshMessage(state: MeshWorkerState, message: MeshRequest, post: MeshPost): void {
  if (message.type === 'begin') {
    Object.assign(state, newMeshWorkerState(), { generation: message.generation, begin: message });
    try {
      state.voxels = new VoxelAccumulator(message.voxel.size, message.voxel.origin, message.tableLimitBytes, message.voxel.outputOrigin);
    } catch {
      fail(state, post, 'invalid');
      return;
    }
    if (state.voxels.failed) fail(state, post, 'voxelMemory');
    return;
  }
  if (state.begin === null || message.generation !== state.generation || state.failed) return;
  switch (message.type) {
    case 'node':
      handleNode(state, message, post);
      return;
    case 'depthBegin':
      state.depth = { index: message.index, grid: new DepthGridBuilder(message.position, message.radius) };
      return;
    case 'depthEnd': {
      const d = state.depth;
      if (d === null || d.index !== message.index) {
        fail(state, post, 'invalid');
        return;
      }
      state.depth = null;
      post({ type: 'depth', generation: state.generation, index: d.index, depth: d.grid.depth, count: d.grid.count }, [d.grid.depth.buffer as ArrayBuffer, d.grid.count.buffer as ArrayBuffer]);
      return;
    }
    case 'finish': {
      const voxels = state.voxels;
      if (voxels === null) return;
      const chunks = voxels.finish(REPRESENTATIVE_CHUNK_POINTS);
      const representatives = chunks.reduce((n, c) => n + c.count, 0);
      state.voxels = null;
      state.pending = { chunks, done: { chunks: chunks.length, representatives, rangePoints: state.rangePoints, boxPoints: state.boxPoints } };
      if (chunks.length === 0) sendNextChunk(state, post);
      for (let i = 0; i < CHUNKS_AHEAD; i++) sendNextChunk(state, post);
      return;
    }
    case 'next':
      sendNextChunk(state, post);
      return;
  }
}

/** まだ送っていない塊を 1 つ送り、最後の塊を送ったら done を続けて送る。finish の前・done の後は何もしない。 */
function sendNextChunk(state: MeshWorkerState, post: MeshPost): void {
  const p = state.pending;
  if (p === null || state.generation === null) return;
  const c = p.chunks.shift();
  if (c !== undefined) post({ type: 'chunk', generation: state.generation, seq: c.seq, count: c.count, positions: c.positions, colors: c.colors }, [c.positions.buffer as ArrayBuffer, c.colors.buffer as ArrayBuffer]);
  if (p.chunks.length === 0) {
    state.pending = null;
    post({ type: 'done', generation: state.generation, ...p.done }, []);
  }
}

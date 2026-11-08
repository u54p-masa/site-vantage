// 簡易物理の索引の 1 回の構築の実行(詳細設計 §65.4.1)。Angular を知らない。
// 全解像度の読み取り(FullResReader)を索引の範囲(箱を広げた有向の箱)の交わりで走らせ、ノードを worker へ流す。表示の写しと共有の予算は使わない(§61.5 と同じ)。
// 読めない・復号できないノードは失敗にせず数え、口の包みで点 0 のノードにして流す(collision-run.ts と同じ作り)。
import type { CropBox } from '../../shared/crop.ts';
import { PHYSICS_INDEX_MAX_BYTES, type PhysicsIndexMode } from '../../shared/model-physics.ts';
import type { Result } from '../../shared/result.ts';
import { COLLISION_BUDGET_BYTES, boxFilter, quaternionMatrix, type JudgeBox } from '../model-collision/collision-judge.ts';
import type { HideShape } from '../view/hide-volume.ts';
import type { DecodedNode } from '../view/node-decode.ts';
import { FullResReader, failureOf, type FullResDeps, type FullResSource } from '../volume/full-res-reader.ts';
import type { OccupancyIndex } from './occupancy-index.ts';
import { PHYSICS_POINTS_MAX, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from './physics-constants.ts';
import type { PhysicsRequest, PhysicsResponse } from './physics-protocol.ts';

/** worker の口(実物の Worker の一部)。 */
export type PhysicsWorkerPort = Pick<Worker, 'postMessage' | 'addEventListener' | 'removeEventListener'>;

export interface IndexRunInput {
  /** 索引の方式(begin へそのまま渡す)。 */
  readonly mode: PhysicsIndexMode;
  readonly sources: readonly FullResSource[];
  readonly box: CropBox;
  readonly margin: number;
  readonly cell: number;
  readonly voxel: number;
  readonly occupancyMin: number;
  readonly hide: readonly HideShape[];
  /** worker へ送る世代(呼び手が実行ごとに替える)。 */
  readonly generation: number;
}

export interface IndexRunStats {
  /** 読んだノード(読めないノードを含まない)。 */
  readonly nodes: number;
  /** 読んだ点の数。 */
  readonly points: number;
  /** ボクセルの数(points は代表点の数、bitmap は立っているビットの数)。 */
  readonly representatives: number;
  readonly unreadable: number;
  readonly elapsedMs: number;
}

export type IndexRunFailure = 'hierarchy' | 'invalid' | 'tooMany' | 'tooLarge' | 'memory' | 'aborted';
export type IndexRunOutcome = { readonly ok: true; readonly index: OccupancyIndex; readonly stats: IndexRunStats } | { readonly ok: false; readonly reason: IndexRunFailure };

export interface IndexRunProgress {
  readonly stage: 'hierarchy' | 'points' | 'voxel';
  readonly done: number;
  readonly total: number;
}

export interface IndexRunDeps {
  readonly loadProxy: FullResDeps['loadProxy'];
  readonly readNodeBytes: FullResDeps['readNodeBytes'];
  readonly decode: FullResDeps['decode'];
  readonly sleep: FullResDeps['sleep'];
  readonly now: () => number;
  readonly worker: PhysicsWorkerPort;
  /** 途中の表の上限・代表点の上限・索引のバイト数の上限(試験で差し替える)。 */
  readonly tableLimitBytes?: number;
  readonly pointsMax?: number;
  readonly indexBytesLimit?: number;
}

/** 読めないノードの印(長さ 0 のバイト列。同じ実体で見分ける)。 */
const UNREADABLE = new Uint8Array(0);
const EMPTY_NODE: DecodedNode = { points: 0, positions: new Float32Array(0), colors: new Uint8Array(0), indices: null } as DecodedNode;

/** 索引の範囲を有向の箱の判定の形にする(ノードの交わりは §61.4 の boxFilter と同じ判定)。 */
export function rangeJudgeBox(box: CropBox, margin: number): JudgeBox {
  const h = [box.size[0] / 2 + margin, box.size[1] / 2 + margin, box.size[2] / 2 + margin] as const;
  return {
    origin: box.center,
    rotation: quaternionMatrix([0, 0, Math.sin(box.yaw / 2), Math.cos(box.yaw / 2)]),
    box: { min: [-h[0], -h[1], -h[2]], max: [h[0], h[1], h[2]] },
    groundTop: -Infinity,
  };
}

/** worker から今の世代の答えを 1 通待つ。worker の異常終了は memory。 */
function awaitResponse(worker: PhysicsWorkerPort, generation: number, signal: AbortSignal): { readonly promise: Promise<PhysicsResponse | 'crashed' | 'aborted'>; readonly dispose: () => void } {
  let dispose = (): void => undefined;
  const promise = new Promise<PhysicsResponse | 'crashed' | 'aborted'>((resolve) => {
    const onMessage = (e: Event): void => {
      const m = (e as MessageEvent<PhysicsResponse>).data;
      if (m.generation !== generation) return;
      dispose();
      resolve(m);
    };
    const onError = (): void => {
      dispose();
      resolve('crashed');
    };
    const onAbort = (): void => {
      dispose();
      resolve('aborted');
    };
    dispose = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort);
  });
  return { promise, dispose: () => dispose() };
}

/** 1 回の構築。取り消しは signal(worker へ cancel を送る)。 */
export async function runPhysicsIndex(input: IndexRunInput, deps: IndexRunDeps, signal: AbortSignal, progress: (p: IndexRunProgress) => void): Promise<IndexRunOutcome> {
  const started = deps.now();
  const { sources, box, generation } = input;
  const post = (m: PhysicsRequest, transfer: Transferable[] = []): void => deps.worker.postMessage(m, transfer);
  const matrices = Object.fromEntries(sources.map((s, i) => [String(i), s.matrix]));
  // 失敗の答えは finish の前にも来うるので、始めから待つ。
  const answer = awaitResponse(deps.worker, generation, signal);
  post({
    type: 'begin',
    generation,
    mode: input.mode,
    origin: box.center,
    box,
    margin: input.margin,
    cell: input.cell,
    voxel: input.voxel,
    occupancyMin: input.occupancyMin,
    matrices,
    hide: input.hide,
    tableLimitBytes: deps.tableLimitBytes ?? PHYSICS_VOXEL_TABLE_LIMIT_BYTES,
    pointsMax: deps.pointsMax ?? PHYSICS_POINTS_MAX,
    indexBytesLimit: deps.indexBytesLimit ?? PHYSICS_INDEX_MAX_BYTES,
  });
  let early: PhysicsResponse | 'crashed' | 'aborted' | null = null;
  void answer.promise.then((r) => {
    early = r;
  });
  let nodes = 0;
  let points = 0;
  let unreadable = 0;
  const reader = new FullResReader(
    sources,
    boxFilter(rangeJudgeBox(box, input.margin)),
    {
      loadProxy: deps.loadProxy,
      readNodeBytes: async (d, n, p, s): Promise<Result<{ bytes: Uint8Array; mask: Uint8Array | null }>> => {
        const r = await deps.readNodeBytes(d, n, p, s);
        if (r.ok || r.error.kind === 'aborted' || r.error.kind === 'busy') return r;
        unreadable++;
        return { ok: true, value: { bytes: UNREADABLE, mask: null } };
      },
      decode: async (i, s): Promise<Result<DecodedNode>> => {
        if (i.bytes === UNREADABLE) return { ok: true, value: EMPTY_NODE };
        const r = await deps.decode(i, s);
        if (r.ok || r.error.kind === 'aborted') return r;
        unreadable++;
        return { ok: true, value: EMPTY_NODE };
      },
      retained: () => null,
      budget: { reserve: () => true, release: () => undefined },
      sleep: deps.sleep,
      sink: async (node) => {
        if (node.points === 0) return true;
        post({ type: 'node', generation, dataset: node.dataset, nodeMin: node.nodeMin, points: node.points, positions: node.positions }, [node.positions.buffer]);
        nodes++;
        points += node.points;
        return true;
      },
      progress: (p) => progress(p.stage === 'hierarchy' ? { stage: 'hierarchy', done: p.chunksDone, total: p.chunksTotal } : { stage: 'points', done: p.pointsSent, total: p.estimate }),
    },
    signal,
    { budgetBytes: COLLISION_BUDGET_BYTES },
  );
  const cancel = (): void => post({ type: 'cancel', generation });
  try {
    const planned = await reader.plan();
    const estimate = planned.reduce((s, n) => s + n.plan.points * n.fraction, 0);
    await reader.read(planned, estimate);
  } catch (e) {
    const f = failureOf(e, signal);
    answer.dispose();
    cancel();
    return { ok: false, reason: f.reason === 'read' ? 'hierarchy' : f.reason };
  }
  if (signal.aborted) {
    answer.dispose();
    cancel();
    return { ok: false, reason: 'aborted' };
  }
  if (early === null) {
    progress({ stage: 'voxel', done: 0, total: 1 });
    post({ type: 'finish', generation });
  }
  const r = await answer.promise;
  if (r === 'aborted') {
    cancel();
    return { ok: false, reason: 'aborted' };
  }
  if (r === 'crashed') return { ok: false, reason: 'memory' };
  if (r.type === 'failure') return { ok: false, reason: r.reason };
  progress({ stage: 'voxel', done: 1, total: 1 });
  const common = { origin: box.center, box, margin: input.margin, grid: r.grid, count: r.count, unreadable };
  const index: OccupancyIndex = r.kind === 'points' ? { ...common, kind: 'points', cellStart: r.cellStart, positions: r.positions } : { ...common, kind: 'bitmap', voxel: input.voxel, cellBlock: r.cellBlock, bits: r.bits };
  return { ok: true, index, stats: { nodes, points, representatives: r.count, unreadable, elapsedMs: deps.now() - started } };
}

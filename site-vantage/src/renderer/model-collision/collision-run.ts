// 3D モデルと点群の干渉チェックの 1 回の実行(詳細設計 §61.5)。Angular を知らない。
// 全解像度の読み取り(FullResReader)を判定の箱の交わりで走らせ、受け手でノードごとに点を判定する。
// 読めない・復号できないノードは失敗にせず数え、口の包みで点 0 のノードにして流す(FullResReader は最初の失敗で止まるため)。
// 高精度(判定の箱が MeshJudgeBox で表面の口があるとき)は点ごとにメッシュの表面までの距離で判定し、間引きは 2 cm の升目(詳細設計 §61.12)。
import type { Vec3 } from '../../shared/node-box.ts';
import type { Result } from '../../shared/result.ts';
import type { DecodedNode } from '../view/node-decode.ts';
import { FullResReader, failureOf, type FullResDeps, type FullResSource } from '../volume/full-res-reader.ts';
import { clusterPoints, type CollisionCluster } from './collision-clusters.ts';
import { COLLISION_BUDGET_BYTES, COLLISION_DRAW_MAX, HitSampler, boxFilter, boxSize, judgePoints, nodeToJudge, type JudgeBox } from './collision-judge.ts';
import { HitThinner, isMeshJudge, judgeMeshPoints, type HitSink, type MeshSurfacePort } from './collision-mesh-judge.ts';

export interface CollisionRunInput {
  readonly sources: readonly FullResSource[];
  /** 簡易は JudgeBox、高精度は MeshJudgeBox。 */
  readonly judge: JudgeBox;
  /** 高精度のメッシュの表面(高精度の判定の箱のときだけ使う)。 */
  readonly surface?: MeshSurfacePort | null;
}

/** 高精度の判定でノードの点を区切る数と、区切りごとに描画へ譲る時間(ms。melco の 12 ms の譲り)。 */
export const MESH_CHUNK_POINTS = 16_384;
export const MESH_YIELD_MS = 12;

export interface CollisionResult {
  /** 干渉した点の数。 */
  readonly hits: number;
  /** 描く点(origin からの相対のサイト座標)。 */
  readonly shown: Float32Array;
  readonly origin: Vec3;
  /** 描く点を間引いた(簡易: 上限を超えて一様に抽出した。高精度: 2 cm の升目の間引きの上限で打ち切った)。 */
  readonly sampled: boolean;
  /** 高精度で判定した。 */
  readonly mesh: boolean;
  /** 描く点のクラスター(点の多い順。詳細設計 §61.13)。 */
  readonly clusters: readonly CollisionCluster[];
  /** 余裕を当てた箱の 3 辺(m)。 */
  readonly size: Vec3;
  /** 読んだノード(読めないノードを含まない)。 */
  readonly nodes: number;
  /** 判定した点の数。 */
  readonly points: number;
  /** 読めない・復号できないノード。 */
  readonly unreadable: number;
  readonly elapsedMs: number;
}

export type CollisionFailure = 'hierarchy' | 'invalid' | 'aborted';
export type CollisionOutcome = { readonly ok: true; readonly result: CollisionResult } | { readonly ok: false; readonly reason: CollisionFailure };

export interface CollisionProgress {
  readonly stage: 'hierarchy' | 'points';
  readonly done: number;
  readonly total: number;
  /** 判定した点の数。 */
  readonly points: number;
}

export interface CollisionRunDeps {
  readonly loadProxy: FullResDeps['loadProxy'];
  readonly readNodeBytes: FullResDeps['readNodeBytes'];
  readonly decode: FullResDeps['decode'];
  readonly sleep: FullResDeps['sleep'];
  readonly now: () => number;
  readonly random: () => number;
}

/** 読めないノードの印(長さ 0 のバイト列。同じ実体で見分ける)。 */
const UNREADABLE = new Uint8Array(0);
const EMPTY_NODE: DecodedNode = { points: 0, positions: new Float32Array(0), colors: new Uint8Array(0), indices: null } as DecodedNode;

/** 1 回の判定。取り消しは signal。 */
export async function runCollision(input: CollisionRunInput, deps: CollisionRunDeps, signal: AbortSignal, progress: (p: CollisionProgress) => void, drawMax = COLLISION_DRAW_MAX): Promise<CollisionOutcome> {
  const started = deps.now();
  const { judge, sources } = input;
  const mesh = isMeshJudge(judge) && input.surface != null ? { judge, surface: input.surface } : null;
  const sampler: HitSink = mesh === null ? new HitSampler(drawMax, deps.random) : new HitThinner(drawMax);
  let hits = 0;
  let nodes = 0;
  let points = 0;
  let unreadable = 0;
  const reader = new FullResReader(
    sources,
    boxFilter(judge),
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
        const m = nodeToJudge(judge, sources[node.dataset]!.matrix, node.nodeMin);
        if (mesh === null) hits += judgePoints(node.positions, m, judge, sampler as HitSampler);
        else {
          // 1 点ごとに BVH を引くので、区切って描画へ譲る(中止されたら読み取りを止める)。
          let last = deps.now();
          const step = MESH_CHUNK_POINTS * 3;
          for (let from = 0; from < node.positions.length; from += step) {
            hits += judgeMeshPoints(node.positions, m, mesh.judge, mesh.surface, sampler, from, Math.min(node.positions.length, from + step));
            if (deps.now() - last > MESH_YIELD_MS) {
              await deps.sleep(0, signal);
              last = deps.now();
            }
            if (signal.aborted) return false;
          }
        }
        nodes++;
        points += node.points;
        return true;
      },
      progress: (p) =>
        progress(p.stage === 'hierarchy' ? { stage: 'hierarchy', done: p.chunksDone, total: p.chunksTotal, points } : { stage: 'points', done: p.pointsSent, total: p.estimate, points }),
    },
    signal,
    { budgetBytes: COLLISION_BUDGET_BYTES },
  );
  try {
    const planned = await reader.plan();
    const estimate = planned.reduce((s, n) => s + n.plan.points * n.fraction, 0);
    await reader.read(planned, estimate);
  } catch (e) {
    const f = failureOf(e, signal);
    return { ok: false, reason: f.reason === 'read' ? 'hierarchy' : f.reason };
  }
  if (signal.aborted) return { ok: false, reason: 'aborted' };
  const shown = sampler.positions();
  return {
    ok: true,
    result: { hits, shown, origin: judge.origin, sampled: sampler.sampled, mesh: mesh !== null, clusters: clusterPoints(shown), size: boxSize(judge), nodes, points, unreadable, elapsedMs: deps.now() - started },
  };
}

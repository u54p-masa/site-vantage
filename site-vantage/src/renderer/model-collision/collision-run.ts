// 3D モデルと点群の干渉チェックの 1 回の実行(詳細設計 §61.5)。Angular を知らない。
// 全解像度の読み取り(FullResReader)を判定の箱の交わりで走らせ、受け手でノードごとに点を判定する。
// 読めない・復号できないノードは失敗にせず数え、口の包みで点 0 のノードにして流す(FullResReader は最初の失敗で止まるため)。
import type { Vec3 } from '../../shared/node-box.ts';
import type { Result } from '../../shared/result.ts';
import type { DecodedNode } from '../view/node-decode.ts';
import { FullResReader, failureOf, type FullResDeps, type FullResSource } from '../volume/full-res-reader.ts';
import { COLLISION_BUDGET_BYTES, COLLISION_DRAW_MAX, HitSampler, boxFilter, boxSize, judgePoints, nodeToJudge, type JudgeBox } from './collision-judge.ts';

export interface CollisionRunInput {
  readonly sources: readonly FullResSource[];
  readonly judge: JudgeBox;
}

export interface CollisionResult {
  /** 干渉した点の数。 */
  readonly hits: number;
  /** 描く点(origin からの相対のサイト座標)。 */
  readonly shown: Float32Array;
  readonly origin: Vec3;
  /** 描く点を間引いた。 */
  readonly sampled: boolean;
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
  const sampler = new HitSampler(drawMax, deps.random);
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
        hits += judgePoints(node.positions, m, judge, sampler);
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
  return {
    ok: true,
    result: { hits, shown: sampler.positions(), origin: judge.origin, sampled: sampler.sampled, size: boxSize(judge), nodes, points, unreadable, elapsedMs: deps.now() - started },
  };
}

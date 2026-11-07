// 干渉チェックの 1 回の実行(詳細設計 §61.5。単体試験仕様 test-unit/model-collision.yml)。偽の木と偽の読み取りの口で試す。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { err, ok } from '../../../src/shared/result.ts';
import type { HierarchyChunk, HierarchyNode } from '../../../src/shared/potree-hierarchy.ts';
import { DEFAULT_COLLISION_CONDITIONS, judgeBox } from '../../../src/renderer/model-collision/collision-judge.ts';
import { MESH_CHUNK_POINTS, MESH_YIELD_MS, runCollision, type CollisionProgress, type CollisionRunDeps } from '../../../src/renderer/model-collision/collision-run.ts';
import { meshJudgeBox } from '../../../src/renderer/model-collision/collision-mesh-judge.ts';
import { NodeTree } from '../../../src/renderer/view/node-tree.ts';
import type { FullResSource } from '../../../src/renderer/volume/full-res-reader.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const NAMES = ['r', 'r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
const row = (name: string, points = 4, offset = 0, size = 10): HierarchyNode => ({ name, points, offset, size });
/** 各ノードの 4 点(ノードの最小の角からの相対): 中・地面の帯・外・中。 */
const FOUR = [2, 2, 2, 2, 2, 1.02, 6, 6, 6, 2.5, 2, 2];

function source(cloud: HierarchyChunk = { nodes: NAMES.map((n) => row(n)), proxies: [] }): FullResSource {
  return { id: 1, name: 'd1', tree: new NodeTree(cloud, null), rootBox: { min: [0, 0, 0], max: [8, 8, 8] }, matrix: I12, attributes: [{ name: 'position', size: 12 }] as never, scale: [0.001, 0.001, 0.001], offset: [0, 0, 0], colorDivisor: 256, pointBytes: 12 };
}

const judge = judgeBox({ min: [-1, -1, -1], max: [1, 1, 1] }, { position: [2, 2, 2], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, DEFAULT_COLLISION_CONDITIONS)!;

function deps(over: Partial<CollisionRunDeps> = {}, reads: string[] = []): CollisionRunDeps {
  const times = [1000, 1500];
  return {
    loadProxy: async () => err('notFound'),
    readNodeBytes: async (_d, name) => {
      reads.push(name);
      return ok({ bytes: new Uint8Array([NAMES.indexOf(name)]), mask: null });
    },
    decode: async (input) => ok({ points: 4, positions: new Float32Array(input.bytes[0] === 99 ? [] : FOUR), colors: new Uint8Array(0) }),
    sleep: async () => undefined,
    now: () => times.shift() ?? 2000,
    random: () => 0,
    ...over,
  };
}

describe('UT-6806 runCollision は箱と交わるノードだけを読み、数と大きさと時間を返す', () => {
  it('r と r0 だけを読む', async () => {
    const reads: string[] = [];
    const progress: CollisionProgress[] = [];
    const out = await runCollision({ sources: [source()], judge }, deps({}, reads), new AbortController().signal, (p) => progress.push(p));
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(reads.sort()).toEqual(['r', 'r0']);
    expect(out.result).toMatchObject({ hits: 4, nodes: 2, points: 8, size: [2, 2, 2], elapsedMs: 500, unreadable: 0, sampled: false, origin: [2, 2, 2] });
    expect(out.result.shown.length).toBe(12);
    expect(progress.some((p) => p.stage === 'hierarchy')).toBe(true);
    expect(progress.some((p) => p.stage === 'points')).toBe(true);
  });
});

describe('UT-6807 読めないノードを数えて続け、階層の失敗・形の崩れ・取り消しを分ける', () => {
  it('a 読めないノード', async () => {
    const out = await runCollision({ sources: [source()], judge }, deps({ readNodeBytes: async (_d, name) => (name === 'r0' ? err('offline') : ok({ bytes: new Uint8Array([0]), mask: null })) }), new AbortController().signal, () => undefined);
    expect(out.ok && out.result.unreadable).toBe(1);
    expect(out.ok && out.result.nodes).toBe(1);
  });
  it('b 復号できないノード', async () => {
    const out = await runCollision({ sources: [source()], judge }, deps({ decode: async (i) => (i.bytes[0] === 0 ? err('invalid') : ok({ points: 4, positions: new Float32Array(FOUR), colors: new Uint8Array(0) })) }), new AbortController().signal, () => undefined);
    expect(out.ok && out.result.unreadable).toBe(1);
  });
  it('c proxy の失敗は hierarchy', async () => {
    const cloud: HierarchyChunk = { nodes: [row('r')], proxies: [{ name: 'r0', offset: 0, size: 22 }] };
    const out = await runCollision({ sources: [source(cloud)], judge }, deps({ loadProxy: async () => err('network') }), new AbortController().signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'hierarchy' });
  });
  it('d 形の崩れは invalid', async () => {
    const cloud: HierarchyChunk = { nodes: [row('r', 4, 0, 0)], proxies: [] };
    const out = await runCollision({ sources: [source(cloud)], judge }, deps(), new AbortController().signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'invalid' });
  });
  it('e 取り消し', async () => {
    const ac = new AbortController();
    const out = await runCollision({ sources: [source()], judge }, deps({ readNodeBytes: async () => (ac.abort(), err('aborted')) }), ac.signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'aborted' });
  });
});

describe('UT-6827 高精度の実行は表面の口で判定し、2 cm の升目で間引き、区切って譲り、クラスターを返す', () => {
  const mesh = meshJudgeBox({ min: [-1, -1, -1], max: [1, 1, 1] }, { position: [2, 2, 2], quaternion: [0, 0, 0, 1], scale: [1, 1, 1] }, { ...DEFAULT_COLLISION_CONDITIONS, meshMode: true })!;
  // J の x が 0.4 より大きい点だけ表面に近いとする偽の口
  const surface = { near: (x: number) => x > 0.4 };
  it('a 2 つのノードの同じ位置の当たりは数えて 1 点だけ描き、mesh と clusters を返す', async () => {
    const out = await runCollision({ sources: [source()], judge: mesh, surface }, deps(), new AbortController().signal, () => undefined);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.result).toMatchObject({ hits: 2, nodes: 2, points: 8, mesh: true, sampled: false, origin: [2, 2, 2] });
    expect([...out.result.shown]).toEqual([0.5, 0, 0]);
    expect(out.result.clusters.map((c) => [c.id, c.count])).toEqual([[1, 1]]);
    // 簡易の結果もクラスターを持ち(0 と 0.5 は 2 升目離れるので 2 つ)、mesh は偽
    const box = await runCollision({ sources: [source()], judge }, deps(), new AbortController().signal, () => undefined);
    expect(box.ok && box.result.mesh).toBe(false);
    expect(box.ok && box.result.clusters.length).toBe(2);
  });
  it('b 区切りごとに 12 ms を超えたら譲り、譲る間に取り消されたら aborted', async () => {
    let t = 0;
    let sleeps = 0;
    const now = (): number => (t += 20);
    await runCollision({ sources: [source()], judge: mesh, surface }, deps({ now, sleep: async () => void sleeps++ }), new AbortController().signal, () => undefined);
    expect(sleeps).toBeGreaterThanOrEqual(2);
    expect(MESH_CHUNK_POINTS).toBe(16_384);
    expect(MESH_YIELD_MS).toBe(12);
    const ac = new AbortController();
    const out = await runCollision({ sources: [source()], judge: mesh, surface }, deps({ now, sleep: async () => ac.abort() }), ac.signal, () => undefined);
    expect(out).toEqual({ ok: false, reason: 'aborted' });
  });
});

describe('UT-6808 上限を超えた干渉は描く点を間引く', () => {
  it('8 点を上限 10 と 3 で', async () => {
    const all = Array.from({ length: 4 }, () => [2, 2, 2]).flat();
    const out = await runCollision({ sources: [source()], judge }, deps({ decode: async () => ok({ points: 4, positions: new Float32Array(all), colors: new Uint8Array(0) }) }), new AbortController().signal, () => undefined, 10);
    // r と r0 だけが交わるので 8 点。上限 3 で間引く。
    expect(out.ok && out.result.hits).toBe(8);
    const out2 = await runCollision({ sources: [source()], judge }, deps({ decode: async () => ok({ points: 4, positions: new Float32Array(all), colors: new Uint8Array(0) }) }), new AbortController().signal, () => undefined, 3);
    expect(out2.ok && out2.result.shown.length).toBe(9);
    expect(out2.ok && out2.result.sampled).toBe(true);
    expect(out2.ok && out2.result.hits).toBe(8);
  });
});

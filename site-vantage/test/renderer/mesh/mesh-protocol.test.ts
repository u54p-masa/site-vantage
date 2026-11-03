// renderer/mesh/mesh-protocol.ts の handleMeshMessage(詳細設計 §17.5.3)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { type MeshDone, type MeshResponse, handleMeshMessage, newMeshWorkerState } from '../../../src/renderer/mesh/mesh-protocol.ts';
import { begin, collector, node } from './mesh-fakes.ts';

const frame = { origin: [0, 0, 0] as Vec3, yaw: 0 };
const box = { center: [0, 0, 0] as Vec3, half: [1, 1, 1] as Vec3 };
const range = { center: [0, 0, 0] as Vec3, half: [2, 2, 2] as Vec3 };

describe('UT-2098 handleMeshMessage は begin・node・depthBegin・depthEnd・finish を受け、世代の違う通知を捨てる', () => {
  it('a: node ごとに ack、depthEnd で depth(transfer)、finish で chunk と done', () => {
    const st = newMeshWorkerState();
    const out: { m: MeshResponse; t: ArrayBuffer[] }[] = [];
    const post = (m: MeshResponse, t: ArrayBuffer[]): void => void out.push({ m, t });
    handleMeshMessage(st, begin({ frame, box, range }), post);
    handleMeshMessage(st, node([0, 0, 0], [[0.5, 0.5, 0.5]], [[1, 2, 3]]), post);
    handleMeshMessage(st, node([0, 0, 0], [[1.5, 0, 0]], [[4, 5, 6]]), post);
    handleMeshMessage(st, { type: 'depthBegin', generation: 1, index: 0, position: [0, 0, 0], radius: 15 }, post);
    handleMeshMessage(st, node([0, 0, 0], [[3, 0, 0]], null, 'depth'), post);
    handleMeshMessage(st, { type: 'depthEnd', generation: 1, index: 0 }, post);
    handleMeshMessage(st, { type: 'finish', generation: 1 }, post);
    expect(out.map((o) => o.m.type)).toEqual(['ack', 'ack', 'ack', 'depth', 'chunk', 'done']);
    expect(out.slice(0, 3).map((o) => (o.m as { nodes: number }).nodes)).toEqual([1, 2, 3]);
    const depth = out[3]!;
    expect(depth.t.length).toBe(2);
    expect(depth.t[0]).toBe((depth.m as { depth: Float32Array }).depth.buffer);
    expect(out[4]!.t.length).toBe(2);
    expect(out[5]!.m).toEqual({ type: 'done', generation: 1, chunks: 1, representatives: 2, rangePoints: 2, boxPoints: 1 });
  });
  it('b: 世代の違う node は足さず ack しない', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box, range, generation: 2 }), c.post);
    handleMeshMessage(st, node([0, 0, 0], [[0.5, 0.5, 0.5]], [[1, 2, 3]], 'voxel', 1), c.post);
    expect(c.out).toEqual([]);
    handleMeshMessage(st, { type: 'finish', generation: 2 }, c.post);
    expect(c.out.find((m): m is MeshDone => m.type === 'done')!.representatives).toBe(0);
  });
  it('c: 点数と位置の長さが合わない node は failure invalid', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box, range }), c.post);
    const n = node([0, 0, 0], [[0.5, 0.5, 0.5]], [[1, 2, 3]]);
    handleMeshMessage(st, { ...n, points: 2 }, c.post);
    expect(c.out).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
});

describe('UT-2098 finish は塊を送り途中の上限の 2 つまで送り、残りは next ごとに 1 つずつ送って、最後の塊の後に done', () => {
  it('d: 代表の点 2,500,001 の 3 塊(1,000,000 点ごと)', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box: { center: [0, 0, 0], half: [400, 400, 1] }, range: { center: [0, 0, 0], half: [400, 400, 1] }, voxelSize: 0.3 }), c.post);
    // 2,500,001 のボクセルに 1 点ずつ(x 方向に 0.3 m 間隔の格子)。
    const n = 2_500_001;
    const side = Math.ceil(Math.sqrt(n));
    const pts: [number, number, number][] = [];
    for (let i = 0; i < n; i++) pts.push([-399.9 + (i % side) * 0.3, -399.9 + Math.floor(i / side) * 0.3, 0]);
    handleMeshMessage(st, node([0, 0, 0], pts, pts.map(() => [1, 2, 3] as [number, number, number])), c.post);
    c.out.length = 0;
    handleMeshMessage(st, { type: 'finish', generation: 1 }, c.post);
    expect(c.out.map((m) => m.type)).toEqual(['chunk', 'chunk']);
    handleMeshMessage(st, { type: 'next', generation: 1 }, c.post);
    expect(c.out.map((m) => m.type)).toEqual(['chunk', 'chunk', 'chunk', 'done']);
    expect(c.out.slice(0, 3).map((m) => (m as { seq: number }).seq)).toEqual([0, 1, 2]);
    expect((c.out[3] as MeshDone).chunks).toBe(3);
    // done の後の next と別の世代の next は何も送らない。
    handleMeshMessage(st, { type: 'next', generation: 1 }, c.post);
    handleMeshMessage(st, { type: 'next', generation: 2 }, c.post);
    expect(c.out).toHaveLength(4);
  }, 120_000);
});

describe('UT-2099 done の広げた範囲の点の数は範囲の中の全点、箱の中の点の数は箱の中の全点を数える', () => {
  it('箱の中 1,200・範囲の中で箱の外 300・範囲の外 50(同じボクセルに重なる点を含む)', () => {
    const st = newMeshWorkerState();
    const c = collector();
    handleMeshMessage(st, begin({ frame, box, range }), c.post);
    const inside: Vec3[] = Array.from({ length: 1200 }, (_, i) => [0.001 * (i % 10), 0.1, 0.1]);
    const ring: Vec3[] = Array.from({ length: 300 }, (_, i) => [1.5, 0.003 * i, 0]);
    const outside: Vec3[] = Array.from({ length: 50 }, () => [2.5, 0, 0]);
    const all = [...inside, ...ring, ...outside];
    handleMeshMessage(st, node([0, 0, 0], all, all.map(() => [0, 0, 0] as [number, number, number])), c.post);
    handleMeshMessage(st, { type: 'finish', generation: 1 }, c.post);
    const done = c.out.find((m): m is MeshDone => m.type === 'done')!;
    expect(done.rangePoints).toBe(1500);
    expect(done.boxPoints).toBe(1200);
    expect(done.representatives).toBeLessThan(1500);
  });
});

// renderer/bim/bim-protocol.ts の handleBimMessage と詰め(詳細設計 §18.5.3)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import {
  type BimWorkerBegin,
  type BimWorkerNode,
  type BimWorkerReply,
  handleBimMessage,
  newBimWorkerState,
} from '../../../src/renderer/bim/bim-protocol.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

const begin = (generation: number): BimWorkerBegin => ({ type: 'begin', generation, format: 1, origin: [0, 0, 0], range: { center: [0, 0, 0], size: [2, 2, 2], yaw: 0 }, matrices: { '1': IDENTITY } });

/** inside 点を範囲の中(原点)、残りを外(x = 5)に置いたノード。 */
function node(generation: number, points: number, inside: number): BimWorkerNode {
  const positions = new Float32Array(points * 3);
  for (let i = inside; i < points; i++) positions[i * 3] = 5;
  return { type: 'node', generation, dataset: 1, nodeMin: [0, 0, 0], points, positions, indices: null, labels: [] };
}

const collector = (): { out: { m: BimWorkerReply; t: ArrayBuffer[] }[]; post: (m: BimWorkerReply, t: ArrayBuffer[]) => void } => {
  const out: { m: BimWorkerReply; t: ArrayBuffer[] }[] = [];
  return { out, post: (m, t) => void out.push({ m, t }) };
};

describe('UT-2292 詰めは 200 万点で塊を transfer し、finish で残りの短い塊と done を返す', () => {
  it('1,500,000・1,000,000 の 2 ノードで chunk 2 つと done', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(1), post);
    const a = node(1, 1_500_000, 1_500_000);
    for (let i = 0; i < 1_500_000; i++) a.positions[i * 3] = (i % 1000) * 0.001;
    handleBimMessage(st, a, post);
    handleBimMessage(st, node(1, 1_000_000, 1_000_000), post);
    handleBimMessage(st, { type: 'finish', generation: 1 }, post);
    const chunks = out.filter((o) => o.m.type === 'chunk');
    expect(chunks.length).toBe(2);
    const c0 = chunks[0]!.m as Extract<BimWorkerReply, { type: 'chunk' }>;
    const c1 = chunks[1]!.m as Extract<BimWorkerReply, { type: 'chunk' }>;
    expect([c0.seq, c0.count, c1.seq, c1.count]).toEqual([0, 2_000_000, 1, 500_000]);
    expect(c0.bytes.byteLength).toBe(2_000_000 * 13);
    expect(c1.bytes.byteLength).toBe(500_000 * 13);
    expect(chunks[0]!.t).toContain(c0.bytes.buffer);
    // 前の点数 × 12 バイトが x・y・z の float32(little-endian)、後ろが種類の u8。
    const view = new DataView(c0.bytes.buffer, c0.bytes.byteOffset, c0.bytes.byteLength);
    expect(view.getFloat32((123 * 3) * 4, true)).toBeCloseTo(0.123, 6);
    expect(view.getFloat32((123 * 3 + 1) * 4, true)).toBe(0);
    expect(c0.bytes[2_000_000 * 12]).toBe(0);
    expect(out[out.length - 1]!.m).toEqual({ type: 'done', generation: 1, chunks: 2, points: 2_500_000 });
  });
});

describe('UT-2293 ack はノードの数と残した点の数を返し、世代の違う通知は捨て、壊れた通知は failure', () => {
  it('a: 世代 2 の node は ack(ノード 1・点 7)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(2), post);
    handleBimMessage(st, node(2, 10, 7), post);
    expect(out.map((o) => o.m)).toEqual([{ type: 'ack', generation: 2, nodes: 1, points: 7 }]);
  });

  it('b: 世代 1 の node は何も返さず数えない', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(2), post);
    handleBimMessage(st, node(1, 10, 7), post);
    expect(out).toEqual([]);
    expect(st.nodes).toBe(0);
  });

  it('c: 点数と位置の配列の長さが合わない node は failure(invalid)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(2), post);
    handleBimMessage(st, { ...node(2, 10, 7), points: 11 }, post);
    expect(out.map((o) => o.m)).toEqual([{ type: 'failure', generation: 2, reason: 'invalid' }]);
  });

  it('d: begin の前の node は failure(invalid)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, node(2, 10, 7), post);
    expect(out.map((o) => o.m.type)).toEqual(['failure']);
  });
});

describe('UT-W1230 handleBimMessage の種類ごとの分岐と finish の後の node', () => {
  it('a: 知らない type は failure', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(1), post);
    handleBimMessage(st, { type: 'swap', generation: 1 } as never, post);
    expect(out.map((o) => o.m.type)).toEqual(['failure']);
  });

  it('b: 2 回目の begin は状態を新しい世代で作り直す', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(1), post);
    handleBimMessage(st, node(1, 3, 3), post);
    handleBimMessage(st, begin(2), post);
    expect(st.generation).toBe(2);
    expect(st.nodes).toBe(0);
    handleBimMessage(st, { type: 'finish', generation: 2 }, post);
    expect(out[out.length - 1]!.m).toEqual({ type: 'done', generation: 2, chunks: 0, points: 0 });
  });

  it('c: finish の後の node は failure', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(1), post);
    handleBimMessage(st, { type: 'finish', generation: 1 }, post);
    handleBimMessage(st, node(1, 3, 3), post);
    expect(out.map((o) => o.m.type)).toEqual(['done', 'failure']);
  });

  it('d: 範囲の中が 0 点の node は ack(点 0)、点 0 で finish は chunk を出さず done(塊 0・点 0)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin(1), post);
    handleBimMessage(st, node(1, 4, 0), post);
    handleBimMessage(st, { type: 'finish', generation: 1 }, post);
    expect(out.map((o) => o.m)).toEqual([
      { type: 'ack', generation: 1, nodes: 1, points: 0 },
      { type: 'done', generation: 1, chunks: 0, points: 0 },
    ]);
  });

  it('形 2 の begin は failure', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, { ...begin(1), format: 2 } as never, post);
    expect(out.map((o) => o.m.type)).toEqual(['failure']);
  });
});

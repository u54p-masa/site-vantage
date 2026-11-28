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
  return { type: 'node', generation, dataset: 1, nodeMin: [0, 0, 0], points, positions, indices: null, labels: [], colors: null };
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

  it('知らない形の番号の begin は failure(形 2 はオブジェクト化で受ける。UT-W1432)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, { ...begin(1), format: 0 } as never, post);
    expect(out.map((o) => o.m.type)).toEqual(['failure']);
  });
});

const begin2 = (generation: number): BimWorkerBegin => ({ ...begin(generation), format: 2 });

/** 形 2 のノード(inside 点を中、色と番号を決めた値で)。 */
function node2(generation: number, points: number): BimWorkerNode {
  const positions = new Float32Array(points * 3);
  for (let i = 0; i < points; i++) positions[i * 3] = (i % 1000) * 0.001;
  const colors = new Uint8Array(points * 3);
  for (let i = 0; i < points; i++) colors.set([i % 256, (i * 7) % 256, (i * 13) % 256], i * 3);
  return { type: 'node', generation, dataset: 1, nodeMin: [0, 0, 0], points, positions, indices: null, labels: [{ kind: 9, indices: Uint32Array.from([0, 5]) }], colors };
}

describe('UT-2698 形 2 の詰めは位置・色・ラベルの番号を 200 万点で持ち、x・y・z の float32、RGB、番号の順に並べる', () => {
  it('UT-2698 1,500,000・1,000,000 の 2 ノードで chunk 2 つ(2,000,000 点と 500,000 点、長さ × 16)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin2(1), post);
    handleBimMessage(st, node2(1, 1_500_000), post);
    handleBimMessage(st, node2(1, 1_000_000), post);
    handleBimMessage(st, { type: 'finish', generation: 1 }, post);
    const chunks = out.filter((o) => o.m.type === 'chunk').map((o) => o.m as Extract<BimWorkerReply, { type: 'chunk' }>);
    expect(chunks.map((c) => [c.seq, c.count, c.bytes.byteLength])).toEqual([
      [0, 2_000_000, 2_000_000 * 16],
      [1, 500_000, 500_000 * 16],
    ]);
    const c0 = chunks[0]!;
    const n = c0.count;
    const view = new DataView(c0.bytes.buffer, c0.bytes.byteOffset, c0.bytes.byteLength);
    // 位置(点 123)、色(点 123)、番号(点 0・5 が 9、点 1 が 0)。
    expect(view.getFloat32(123 * 3 * 4, true)).toBeCloseTo(0.123, 6);
    expect([...c0.bytes.subarray(n * 12 + 123 * 3, n * 12 + 123 * 3 + 3)]).toEqual([123, (123 * 7) % 256, (123 * 13) % 256]);
    expect([c0.bytes[n * 15]!, c0.bytes[n * 15 + 1]!, c0.bytes[n * 15 + 5]!]).toEqual([9, 0, 9]);
    // 2 つ目のノードの最初の点は塊の 1,500,000 番目(送った点の順)。
    expect(c0.bytes[n * 15 + 1_500_000]).toBe(9);
    expect([...c0.bytes.subarray(n * 12 + 1_500_000 * 3, n * 12 + 1_500_000 * 3 + 3)]).toEqual([0, 0, 0]);
    // 短い塊も位置・色・番号の順に詰め直す。
    const c1 = chunks[1]!;
    expect([...c1.bytes.subarray(500_000 * 12, 500_000 * 12 + 3)]).toEqual([(500_000) % 256, (500_000 * 7) % 256, (500_000 * 13) % 256]);
    expect(c1.bytes[500_000 * 15]).toBe(0);
    expect(out[out.length - 1]!.m).toEqual({ type: 'done', generation: 1, chunks: 2, points: 2_500_000 });
  });

  it('UT-2698 形 2 で色の無い・長さの合わない node は failure(invalid)、番号は 255 まで受ける', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin2(1), post);
    handleBimMessage(st, { ...node2(1, 4), labels: [{ kind: 255, indices: Uint32Array.from([0]) }] }, post);
    expect(out.map((o) => o.m.type)).toEqual(['ack']);
    handleBimMessage(st, { ...node2(1, 4), colors: new Uint8Array(11) }, post);
    expect(out.map((o) => o.m.type)).toEqual(['ack', 'failure']);
  });
});

describe('UT-W1432 BimPacker の形の切り替え(begin の世代)と形の番号の分岐', () => {
  it('UT-W1432 a 形 2 の begin の後の形 1 の begin(新しい世代)の塊は点数 × 13', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, begin2(1), post);
    handleBimMessage(st, begin(2), post);
    handleBimMessage(st, node(2, 10, 10), post);
    handleBimMessage(st, { type: 'finish', generation: 2 }, post);
    const c = out.find((o) => o.m.type === 'chunk')!.m as Extract<BimWorkerReply, { type: 'chunk' }>;
    expect(c.bytes.byteLength).toBe(10 * 13);
  });
  it('UT-W1432 b 形の番号 3 の begin は failure(invalid)', () => {
    const st = newBimWorkerState();
    const { out, post } = collector();
    handleBimMessage(st, { ...begin(1), format: 3 as unknown as 1 }, post);
    expect(out.map((o) => o.m)).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
});

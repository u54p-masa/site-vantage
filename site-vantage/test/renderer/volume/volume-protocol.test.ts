// 体積の worker との受け渡し(詳細設計 §11.5)。handleVolumeMessage を直接呼び、返す通知と transfer を集める。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import type { Vec2 } from '../../../src/renderer/volume/polygon.ts';
import { gridSpec } from '../../../src/renderer/volume/volume-grid.ts';
import { createVolumeWorkerState, handleVolumeMessage, type VolumeBegin, type VolumeRequest, type VolumeResponse } from '../../../src/renderer/volume/volume-protocol.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

function harness() {
  const state = createVolumeWorkerState();
  const out: { message: VolumeResponse; transfer: Transferable[] | undefined }[] = [];
  const send = (m: VolumeRequest): void => handleVolumeMessage(state, m, (message, transfer) => void out.push({ message, transfer }));
  return { state, out, send };
}

const begin = (generation: number, polygon: Vec2[], cs: number, over: Partial<VolumeBegin> = {}): VolumeBegin => ({
  type: 'begin',
  generation,
  origin: [0, 0, 0],
  polygon,
  grid: gridSpec(polygon, cs),
  base: { kind: 'horizontal', height: 0 },
  ceiling: null,
  matrices: [I12],
  maxBytes: 1e9,
  ...over,
});

const node = (generation: number, id: number, pts: [number, number, number][]): VolumeRequest => ({ type: 'node', generation, node: id, dataset: 0, nodeMin: [0, 0, 0], points: pts.length, positions: Float32Array.from(pts.flat()) });

const TRI: Vec2[] = [
  [0, 0],
  [4, 0],
  [0, 3],
];

describe('UT-918 体積の worker は begin・node・finish を受け、ack・progress・result を返す', () => {
  it('ack・progress・result と transfer', () => {
    const h = harness();
    h.send(begin(1, TRI, 1));
    h.send(node(1, 0, [
      [0.5, 0.5, 1],
      [1.5, 0.5, 2],
      [10, 10, 3],
    ]));
    h.send(node(1, 1, [[0.5, 1.5, 4]]));
    h.send({ type: 'finish', generation: 1 });
    const acks = h.out.filter((o) => o.message.type === 'ack').map((o) => o.message);
    expect(acks).toEqual([
      { type: 'ack', generation: 1, node: 0, inside: 2 },
      { type: 'ack', generation: 1, node: 1, inside: 1 },
    ]);
    const rows = h.out.filter((o) => o.message.type === 'progress').map((o) => (o.message as { rows: number }).rows);
    expect(rows).toEqual([1, 2, 3]);
    const res = h.out.find((o) => o.message.type === 'result')!;
    const m = res.message as Extract<VolumeResponse, { type: 'result' }>;
    expect(m.top).toHaveLength(12);
    expect(m.filled).toHaveLength(12);
    expect(Number.isNaN(m.top[11])).toBe(true);
    expect([m.top[0], m.top[1], m.top[4]]).toEqual([1, 2, 4]);
    expect(m.plane).toEqual({ a: 0, b: 0, c: 0 });
    expect(m.vertexZ).toHaveLength(3);
    expect(m.area).toBe(6);
    expect(res.transfer).toEqual([m.top.buffer, m.filled.buffer]);
  });
});

describe('UT-919 世代が今の計算と違う通知は捨てる', () => {
  it('世代 1 の通知に何も返さず、点も数えない', () => {
    const h = harness();
    h.send(begin(2, TRI, 1));
    h.send(node(1, 0, [[0.5, 0.5, 9]]));
    h.send({ type: 'finish', generation: 1 });
    expect(h.out).toEqual([]);
    h.send(node(2, 0, [[0.5, 0.5, 1]]));
    h.send({ type: 'finish', generation: 2 });
    const m = h.out.find((o) => o.message.type === 'result')!.message as Extract<VolumeResponse, { type: 'result' }>;
    expect(m.points).toBe(1);
    expect(m.top[0]).toBe(1);
  });
});

describe('UT-920 持つ点のバイト数が上限に達したら tooLarge を返して点を捨てる', () => {
  it('796 バイトまでは ack、800 バイトで failure', () => {
    const h = harness();
    const sq: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    h.send(begin(1, sq, 1, { maxBytes: 800 }));
    const inside = Array.from({ length: 98 }, (_, i): [number, number, number] => [5 + (i % 7) * 0.1, 5 + Math.floor(i / 7) * 0.1 - 0.5, 1]);
    const candidate: [number, number, number] = [-0.1, -0.1, 0];
    h.send(node(1, 0, [...inside, candidate, candidate, candidate]));
    expect(h.out.map((o) => o.message.type)).toEqual(['ack']);
    h.send(node(1, 1, [candidate]));
    expect(h.out.map((o) => o.message)).toEqual([
      { type: 'ack', generation: 1, node: 0, inside: 98 },
      { type: 'failure', generation: 1, reason: 'tooLarge' },
    ]);
    h.send(node(1, 2, [[5, 5, 1]]));
    h.send({ type: 'finish', generation: 1 });
    expect(h.out).toHaveLength(2);
    expect(h.state.accumulator).toBeNull();
  });
});

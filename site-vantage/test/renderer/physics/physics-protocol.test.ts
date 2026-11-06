// worker との受け渡しと 1 通の処理(詳細設計 §65.1・§65.4.2。単体試験仕様 test-unit/model-physics.yml)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { type PhysicsBegin, type PhysicsResponse, handlePhysicsMessage, newPhysicsWorkerState } from '../../../src/renderer/physics/physics-protocol.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M, PHYSICS_POINTS_MAX, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from '../../../src/renderer/physics/physics-constants.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const begin = (generation: number, over: Partial<PhysicsBegin> = {}): PhysicsBegin => ({
  type: 'begin',
  generation,
  origin: [0, 0, 0],
  box: { center: [0, 0, 0], size: [4, 4, 4], yaw: 0 },
  margin: PHYSICS_INDEX_MARGIN_M,
  cell: PHYSICS_CELL_M,
  voxel: 0.05,
  occupancyMin: 1,
  matrices: { '0': I12 },
  hide: [],
  tableLimitBytes: PHYSICS_VOXEL_TABLE_LIMIT_BYTES,
  pointsMax: PHYSICS_POINTS_MAX,
  ...over,
});
const node = (generation: number, xs: readonly number[]) => ({ type: 'node' as const, generation, dataset: 0, nodeMin: [0, 0, 0] as const, points: xs.length, positions: new Float32Array(xs.flatMap((x) => [x, 0, 0])) });

function harness() {
  const state = newPhysicsWorkerState();
  const sent: { message: PhysicsResponse; transfer: ArrayBuffer[] }[] = [];
  const send = (m: Parameters<typeof handlePhysicsMessage>[1]): void => handlePhysicsMessage(state, m, (message, transfer) => sent.push({ message, transfer }));
  return { send, sent };
}

describe('UT-7006 handlePhysicsMessage は begin・node・finish・cancel を振り分け、別の世代を捨て、finish でバッファを移す', () => {
  it('a. 成功の通が 1 つで、positions と cellStart のバッファを移す', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(node(1, [0.1, 0.2]));
    send(node(1, [1.0]));
    send({ type: 'finish', generation: 1 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    expect(m.type === 'done' && m.generation).toBe(1);
    if (m.type !== 'done') return;
    expect(m.positions.length / 3).toBe(3);
    expect(sent[0]!.transfer).toEqual([m.cellStart.buffer, m.positions.buffer]);
  });
  it('b. finish が memory・tooMany に終わる列', () => {
    const mem = harness();
    mem.send(begin(1, { tableLimitBytes: 16 * 36 + 1 }));
    mem.send(node(1, Array.from({ length: 40 }, (_, i) => i * 0.06)));
    mem.send({ type: 'finish', generation: 1 });
    expect(mem.sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
    const many = harness();
    many.send(begin(1, { pointsMax: 1 }));
    many.send(node(1, [0.1, 0.5]));
    many.send({ type: 'finish', generation: 1 });
    expect(many.sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'tooMany' }]);
  });
  it('c. 別の世代の begin で前を捨て、世代 1 の通に応じない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(node(1, [0.1]));
    send(begin(2));
    send(node(1, [0.5]));
    send({ type: 'finish', generation: 1 });
    send(node(2, [1.5]));
    send({ type: 'finish', generation: 2 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    expect(m.generation).toBe(2);
    if (m.type !== 'done') throw new Error('done でない');
    expect(Array.from(m.positions.filter((_, i) => i % 3 === 0)).map((x) => Math.round(x * 100) / 100)).toEqual([1.5]);
  });
  it('d. cancel の後の通に応じない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send({ type: 'cancel', generation: 1 });
    send(node(1, [0.1]));
    send({ type: 'finish', generation: 1 });
    expect(sent).toEqual([]);
  });
});

describe('UT-7006 の分岐: 作れない begin・形の崩れた node・あふれた後の node', () => {
  it('v 0 の begin は invalid の失敗', () => {
    const { send, sent } = harness();
    send(begin(1, { voxel: 0 }));
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
  it('点の数と配列が合わない node は invalid の失敗で、以後に応じない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send({ ...node(1, [0.1]), points: 2 });
    send({ type: 'finish', generation: 1 });
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
  it('始めから表が確保できないと node を捨て、finish が memory', () => {
    const { send, sent } = harness();
    send(begin(1, { tableLimitBytes: 16 }));
    send(node(1, [0.1]));
    send({ type: 'finish', generation: 1 });
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
  });
});

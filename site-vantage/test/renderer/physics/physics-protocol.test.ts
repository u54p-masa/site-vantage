// worker との受け渡しと 1 通の処理(詳細設計 §65.1・§65.4.2。単体試験仕様 test-unit/model-physics.yml・model-physics-4.yml)。
// 断りの無い限り、範囲の外接箱全体を覆う 1 タイルを tileBegin・tileEnd で挟んで点を流す。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { type PhysicsBegin, type PhysicsResponse, handlePhysicsMessage, newPhysicsWorkerState } from '../../../src/renderer/physics/physics-protocol.ts';
import { PHYSICS_INDEX_MAX_BYTES } from '../../../src/shared/model-physics.ts';
import { PHYSICS_CELL_M, PHYSICS_INDEX_MARGIN_M, PHYSICS_POINTS_MAX, PHYSICS_VOXEL_TABLE_LIMIT_BYTES } from '../../../src/renderer/physics/physics-constants.ts';

const I12: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const begin = (generation: number, over: Partial<PhysicsBegin> = {}): PhysicsBegin => ({
  type: 'begin',
  generation,
  mode: 'points',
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
  indexBytesLimit: PHYSICS_INDEX_MAX_BYTES,
  ...over,
});
/** 範囲の外接箱全体を覆う 1 タイルの始まりと終わり。 */
const tb = (generation: number) => ({ type: 'tileBegin' as const, generation, tile: { index: 0, lo: [0, 0, 0] as const, size: 1_000_000_000 } });
const te = (generation: number) => ({ type: 'tileEnd' as const, generation });
const node = (generation: number, xs: readonly number[]) => ({ type: 'node' as const, generation, dataset: 0, nodeMin: [0, 0, 0] as const, points: xs.length, positions: new Float32Array(xs.flatMap((x) => [x, 0, 0])) });

function harness() {
  const state = newPhysicsWorkerState();
  const sent: { message: PhysicsResponse; transfer: ArrayBuffer[] }[] = [];
  const send = (m: Parameters<typeof handlePhysicsMessage>[1]): void => handlePhysicsMessage(state, m, (message, transfer) => sent.push({ message, transfer }));
  return { send, sent };
}

describe('UT-7006 handlePhysicsMessage は begin・tileBegin・node・tileEnd・finish・cancel を振り分け、別の世代を捨て、finish でバッファを移す', () => {
  it('a. 成功の通が 1 つで、positions と cellStart のバッファを移す', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send(node(1, [0.1, 0.2]));
    send(node(1, [1.0]));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    expect(m.type === 'done' && m.generation).toBe(1);
    if (m.type !== 'done' || m.kind !== 'points') throw new Error('points の done でない');
    expect(m.positions.length / 3).toBe(3);
    expect(sent[0]!.transfer).toEqual([m.cellStart.buffer, m.positions.buffer]);
  });
  it('b. tileEnd が memory・tooMany に終わる列', () => {
    const mem = harness();
    mem.send(begin(1, { tableLimitBytes: 16 * 36 + 1 }));
    mem.send(tb(1));
    mem.send(node(1, Array.from({ length: 40 }, (_, i) => i * 0.06)));
    mem.send(te(1));
    expect(mem.sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
    mem.send({ type: 'finish', generation: 1 });
    expect(mem.sent).toHaveLength(1);
    const many = harness();
    many.send(begin(1, { pointsMax: 1 }));
    many.send(tb(1));
    many.send(node(1, [0.1, 0.5]));
    many.send(te(1));
    expect(many.sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'tooMany' }]);
  });
  it('c. 別の世代の begin で前を捨て、世代 1 の通に応じない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send(node(1, [0.1]));
    send(begin(2));
    send(tb(2));
    send(node(1, [0.5]));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    send(node(2, [1.5]));
    send(te(2));
    send({ type: 'finish', generation: 2 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    expect(m.generation).toBe(2);
    if (m.type !== 'done' || m.kind !== 'points') throw new Error('points の done でない');
    expect(Array.from(m.positions.filter((_, i) => i % 3 === 0)).map((x) => Math.round(x * 100) / 100)).toEqual([1.5]);
  });
  it('d. cancel の後の通に応じない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send({ type: 'cancel', generation: 1 });
    send(node(1, [0.1]));
    send(te(1));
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
    send(tb(1));
    send({ ...node(1, [0.1]), points: 2 });
    send(te(1));
    send({ type: 'finish', generation: 1 });
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'invalid' }]);
  });
  it('始めから表が確保できないと node を捨て、tileEnd が memory', () => {
    const { send, sent } = harness();
    send(begin(1, { tableLimitBytes: 16 }));
    send(tb(1));
    send(node(1, [0.1]));
    send(te(1));
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
  });
});

describe('UT-7067 handlePhysicsMessage は begin の方式を構築へ渡し、bitmap の finish の通に cellBlock と bits のバッファを移し、tooLarge を失敗の理由にする', () => {
  it('a. 方式 bitmap の begin → node → finish は kind bitmap で、cellBlock と bits のバッファを移す', () => {
    const { send, sent } = harness();
    send(begin(1, { mode: 'bitmap' }));
    send(tb(1));
    send(node(1, [0.1, 0.12, 1.0]));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    if (m.type !== 'done' || m.kind !== 'bitmap') throw new Error('bitmap の done でない');
    expect(m.count).toBe(2);
    expect(sent[0]!.transfer).toEqual([m.cellBlock.buffer, m.bits.buffer]);
  });
  it('b. 索引のバイト数の上限を超える bitmap の列は tooLarge の失敗', () => {
    const { send, sent } = harness();
    send(begin(1, { mode: 'bitmap', indexBytesLimit: 16 }));
    send(tb(1));
    send(node(1, [0.1]));
    send(te(1));
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'tooLarge' }]);
  });
  it('c. 方式 points は kind points で、positions と cellStart のバッファを移す', () => {
    const { send, sent } = harness();
    send(begin(1, { mode: 'points' }));
    send(tb(1));
    send(node(1, [0.1]));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    const m = sent[0]!.message;
    if (m.type !== 'done' || m.kind !== 'points') throw new Error('points の done でない');
    expect(sent[0]!.transfer).toEqual([m.cellStart.buffer, m.positions.buffer]);
  });
});

describe('UT-7067 の分岐: 世代の無い失敗と、構築の無い finish', () => {
  it('補 1. 世代を持たない(形の崩れた)begin が作れないとき、失敗の通の世代は −1', () => {
    const { send, sent } = harness();
    send({ ...begin(1, { voxel: 0 }), generation: undefined as unknown as number });
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: -1, reason: 'invalid' }]);
  });
  it('補 2. begin の前の状態(世代 null・構築なし)に同じ世代 null の finish が来ても何も返さない', () => {
    const { send, sent } = harness();
    send({ type: 'finish', generation: null as unknown as number });
    expect(sent).toEqual([]);
  });
});

describe('UT-7081 worker はタイルを開いていない間の node・tileEnd と開いている間の tileBegin・finish を invalid にし、tileEnd の失敗をその場で返して以後の通に応じず、古い世代のタイルの通を捨てる', () => {
  const invalid = [{ type: 'failure', generation: 1, reason: 'invalid' }];
  it('a. begin の後の node は invalid', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(node(1, [0.1]));
    expect(sent.map((s) => s.message)).toEqual(invalid);
  });
  it('b. begin の後の tileEnd は invalid', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(te(1));
    expect(sent.map((s) => s.message)).toEqual(invalid);
  });
  it('c. tileBegin → tileBegin は invalid', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send(tb(1));
    expect(sent.map((s) => s.message)).toEqual(invalid);
  });
  it('d. tileBegin → finish は invalid', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send({ type: 'finish', generation: 1 });
    expect(sent.map((s) => s.message)).toEqual(invalid);
  });
  it('e. tileBegin → tileEnd を 2 度の後の finish は成功の通が 1 つ', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(tb(1));
    send(te(1));
    send(tb(1));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.message.type).toBe('done');
  });
  it('f. 表のあふれた 1 つ目の tileEnd の直後に memory、以後は応答の通を返さない', () => {
    const { send, sent } = harness();
    send(begin(1, { tableLimitBytes: 16 * 36 + 1 }));
    send(tb(1));
    send(node(1, Array.from({ length: 40 }, (_, i) => i * 0.06)));
    expect(sent).toHaveLength(0);
    send(te(1));
    expect(sent.map((s) => s.message)).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
    send(tb(1));
    send(node(1, [0.1]));
    send(te(1));
    send({ type: 'finish', generation: 1 });
    expect(sent).toHaveLength(1);
  });
  it('g. 世代 2 の begin の後の世代 1 のタイルの通に応じず、世代 2 の成功は世代 1 の点を含まない', () => {
    const { send, sent } = harness();
    send(begin(1));
    send(begin(2));
    send(tb(1));
    send(node(1, [0.5]));
    send(te(1));
    send(tb(2));
    send(node(2, [1.5]));
    send(te(2));
    send({ type: 'finish', generation: 2 });
    expect(sent).toHaveLength(1);
    const m = sent[0]!.message;
    if (m.type !== 'done' || m.kind !== 'points') throw new Error('points の done でない');
    expect(m.generation).toBe(2);
    expect(Array.from(m.positions.filter((_, i) => i % 3 === 0)).map((x) => Math.round(x * 100) / 100)).toEqual([1.5]);
  });
  it('補. 形の崩れた tileBegin は invalid', () => {
    const { send, sent } = harness();
    send(begin(1));
    send({ type: 'tileBegin', generation: 1, tile: { index: 0, lo: [0, 0, 0], size: 0 } });
    expect(sent.map((s) => s.message)).toEqual(invalid);
  });
});

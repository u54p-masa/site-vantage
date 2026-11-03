// renderer/ai/label-core.ts のラベルの worker の 1 通の処理と点の保持(詳細設計 §15.7.1・§15.7.4)。
import { describe, expect, it } from 'vitest';
import { HELD_BYTES_PER_POINT, LabelCore, PANO_WORK_BYTES } from '../../../src/renderer/ai/label-core.ts';
import type { LabelLimits } from '../../../src/renderer/ai/label-protocol.ts';
import { MemoryWorkFiles, begin, fullGrid, nodeMessage, panoMessage, recorder, row } from './label-scene.ts';

const BIG: LabelLimits = { heldBytes: 1024 ** 3, candidates: 20_000_000, workBytes: 0.4 * 1024 ** 3 };
const need = (generation: number, order: number, names: readonly string[]) => ({ type: 'need' as const, generation, order, nodes: names.map((name) => ({ dataset: 1, name })) });

/** 点 n 個(どれも見えて和の中)のノードを持たせて 1 枚写す。 */
async function runPano(limits: Partial<LabelLimits>, points: number, withPano = true) {
  const rec = recorder();
  const core = new LabelCore(new MemoryWorkFiles(), rec.post);
  await core.handle(begin(1, { limits: { ...BIG, ...limits } }));
  await core.handle(need(1, 0, ['r0']));
  await core.handle(nodeMessage(1, 'r0', row(1000, 1000, points)));
  if (withPano) await core.handle(panoMessage(1, 0, fullGrid()));
  return { core, rec };
}

describe('label-core', () => {
  describe('UT-1750 上限を超えたら候補は tooBroad、他は memory で持つものを捨てる', () => {
    // 上限は件ごとに試す 1 つだけを小さくする(保持 1,600 バイト・候補 100 点・格子と作業 1,000 バイト)。
    it('a. 候補 100 点は続く', async () => {
      const { core, rec } = await runPano({ candidates: 100 }, 100);
      expect(rec.of('failure')).toEqual([]);
      expect(rec.of('panoDone')[0]).toMatchObject({ order: 0, candidates: 100, counts: { hit: 100, miss: 0, hidden: 0, unknown: 0 } });
      expect(core.candidateCount).toBe(100);
    });
    it('b. 候補 101 点は tooBroad', async () => {
      const { core, rec } = await runPano({ candidates: 100 }, 101);
      expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'tooBroad' }]);
      expect(rec.of('panoDone')).toEqual([]);
      expect(core.heldBytes).toBe(0);
    });
    it('c. 保持 100 点は続く', async () => {
      const { core, rec } = await runPano({ heldBytes: 1600 }, 100, false);
      expect(rec.of('failure')).toEqual([]);
      expect(core.heldBytes).toBe(1600);
    });
    it('d. 保持 101 点は memory', async () => {
      const { core, rec } = await runPano({ heldBytes: 1600 }, 101, false);
      expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
      expect(core.heldBytes).toBe(0);
      expect(core.heldNodes()).toEqual([]);
    });
    it('e. 格子が上限を超えると memory', async () => {
      const { core, rec } = await runPano({ workBytes: 1000 }, 10);
      expect(PANO_WORK_BYTES).toBeGreaterThan(1000);
      expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'memory' }]);
      expect(core.heldBytes).toBe(0);
    });
    it('失敗の後の同じ世代の通知は受けず、次の begin で受け直す', async () => {
      const { core, rec } = await runPano({ heldBytes: 1600 }, 101, false);
      await core.handle(need(1, 1, ['r0']));
      expect(rec.of('missing')).toHaveLength(1);
      await core.handle(begin(2));
      await core.handle(need(2, 0, ['r0']));
      expect(rec.of('missing')).toHaveLength(2);
    });
  });

  it('UT-1751 need は持っていないノードだけを返し、保持は最後に使ったパノラマの番号で LRU', async () => {
    const rec = recorder();
    const core = new LabelCore(new MemoryWorkFiles(), rec.post);
    await core.handle(begin(1, { limits: { ...BIG, heldBytes: 3 * HELD_BYTES_PER_POINT } }));
    const one = [[1, 0, 0]];
    await core.handle(need(1, 1, ['r0', 'r1', 'r2']));
    for (const name of ['r0', 'r1', 'r2']) await core.handle(nodeMessage(1, name, one));
    await core.handle(need(1, 2, ['r1', 'r2', 'r3']));
    expect(rec.of('missing')[1]).toEqual({ type: 'missing', generation: 1, order: 2, nodes: [{ dataset: 1, name: 'r3' }] });
    await core.handle(nodeMessage(1, 'r3', one));
    expect(core.heldNodes().map((n) => n.name).sort()).toEqual(['r1', 'r2', 'r3']);
    await core.handle(need(1, 3, ['r0', 'r2', 'r3']));
    expect(rec.of('missing')[2]?.nodes).toEqual([{ dataset: 1, name: 'r0' }]);
    expect(rec.of('failure')).toEqual([]);
  });

  it('UT-1752 node の点は行列を倍精度で当て、O からの単精度で 16 バイトずつ持つ', async () => {
    for (const indices of [Uint32Array.of(4, 9), null]) {
      const core = new LabelCore(new MemoryWorkFiles(), recorder().post);
      await core.handle(begin(1, { origin: [10_000_000, 0, 0], matrices: { '1': [1, 0, 0, 10_000_000, 0, 1, 0, 0, 0, 0, 1, 0] } }));
      await core.handle({ type: 'node', generation: 1, dataset: 1, name: 'r0', nodeMin: [0.5, 0, 0], positions: Float32Array.of(0.25, 0, 0, 0.25, 0, 0), indices });
      const held = core.heldNode(1, 'r0')!;
      expect(held.positions[0]).toBeCloseTo(0.75, 6);
      expect(Math.abs(held.positions[0]! - 0.75)).toBeLessThan(1e-6);
      expect([held.positions[1], held.positions[2]]).toEqual([0, 0]);
      expect([...held.indices]).toEqual(indices === null ? [0, 1] : [4, 9]);
      expect(core.heldBytes).toBe(32);
    }
  });

  it('UT-1753 ラベルの worker は世代の違う通知を捨てる', async () => {
    const rec = recorder();
    const core = new LabelCore(new MemoryWorkFiles(), rec.post);
    await core.handle(begin(2));
    await core.handle(nodeMessage(1, 'r0', row(1000, 1000, 10)));
    await core.handle(panoMessage(1, 0, fullGrid()));
    await core.handle({ type: 'finish', generation: 1 });
    await core.handle(need(1, 0, ['r0']));
    expect(core.heldBytes).toBe(0);
    expect(core.candidateCount).toBe(0);
    expect(rec.messages).toEqual([]);
    // 今の世代の通知は受ける。
    await core.handle(need(2, 0, ['r0']));
    expect(rec.messages).toHaveLength(1);
  });
});

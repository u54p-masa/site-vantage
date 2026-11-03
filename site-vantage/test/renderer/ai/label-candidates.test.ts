// renderer/ai/label-candidates.ts の候補と合算の 2 回(詳細設計 §15.7.3、機能設計 §14.9.4)と、LabelCore の 2 回目の分岐。
import { describe, expect, it } from 'vitest';
import { Candidates, Tally, firstPass, tallyResult, type HeldPoints } from '../../../src/renderer/ai/label-candidates.ts';
import { Projector, VIS_HIT, VIS_MISS, classifyProjected } from '../../../src/renderer/ai/depth-grid.ts';
import { LabelCore } from '../../../src/renderer/ai/label-core.ts';
import type { Vec3 } from '../../../src/shared/pano-geometry.ts';
import { IDENTITY, MemoryWorkFiles, begin, cellsFor, emptyGrid, fullGrid, nodeMessage, panoMessage, pointAtCut, recorder, row, unionAt, type Klass, type PanoCells } from './label-scene.ts';

const held = (name: string, pts: readonly (readonly number[])[], dataset = 1, indices?: readonly number[]): HeldPoints => ({
  dataset,
  name,
  positions: Float32Array.from(pts.flat()),
  indices: Uint32Array.from(indices ?? pts.map((_, i) => i)),
});
const asVec = (p: ArrayLike<number>, i: number): Vec3 => [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
const candidatesOf = (node: HeldPoints): Candidates => {
  const c = new Candidates();
  for (let i = 0; i < node.indices.length; i++) c.add(node, i);
  return c;
};
/** 候補 k を、パノラマごとの分類の並びで数える(パノラマは全部 p = 0)。 */
function tallyWith(node: HeldPoints, plan: readonly (readonly Klass[])[], ratio = 0.5): { tally: Tally; labels: number[] } {
  const c = candidatesOf(node);
  const tally = new Tally(c);
  const panos = plan[0]!.length;
  for (let j = 0; j < panos; j++) {
    const pano = cellsFor([0, 0, 0], 15, plan.map((klasses, k) => ({ point: asVec(node.positions, k), klass: klasses[j]! })));
    tally.addPano(pano);
  }
  return { tally, labels: plan.map((_, k) => k).filter((k) => tally.isLabel(k, ratio)) };
}

describe('label-candidates', () => {
  it('UT-1745 1 回目は見えて当たった点を重複なく候補に足す', () => {
    // r0 の 10 点(切り出しの画素 (2,000〜2,009, 1,000) の方向、5 m)。r1 に隠れた点と近傍の足りない点を置く。
    const r0 = held('r0', row(2000, 1000, 10));
    const r1 = held('r1', [pointAtCut(2004, 1000, 8), pointAtCut(100, 100, 5)]);
    const c = new Candidates();
    const pixel = (i: number): [number, number] => [2000 + i, 1000];
    const first = firstPass([r0, r1], { position: [0, 0, 0], quaternion: IDENTITY, radius: 15, union: unionAt([0, 1, 2].map(pixel).concat([[2004, 1000], [100, 100]])), edge: emptyGrid() }, c);
    // 2004 の方向は r0 の 4 番が手前にあるので、その画素も和の中にすると 4 番は当たり、r1 の 0 番は隠れた。
    expect(first.counts).toEqual({ hit: 4, miss: 6, hidden: 1, unknown: 1 });
    firstPass([r0, r1], { position: [0, 0, 0], quaternion: IDENTITY, radius: 15, union: unionAt([1, 2, 3].map(pixel)), edge: emptyGrid() }, c);
    // 1 枚目の 0・1・2・4 と 2 枚目の 1・2・3 の和で 5 点(1・2 は重ならない)。
    expect(c.count).toBe(5);
    const origs = Array.from({ length: c.count }, (_, k) => c.origOf(k));
    expect(origs).toEqual([0, 1, 2, 4, 3]);
    for (let k = 0; k < c.count; k++) {
      const i = c.origOf(k);
      expect([c.x(k), c.y(k), c.z(k)]).toEqual([...r0.positions.subarray(i * 3, i * 3 + 3)]);
      expect(c.nodeAt(c.nodeIdOf(k)).name).toBe('r0');
    }
  });

  it('UT-1745 候補はちょうど 10 点のうち 3 点ずつ・2 点重なると 4 点', () => {
    const r0 = held('r0', row(2000, 1000, 10));
    const c = new Candidates();
    const pixel = (i: number): [number, number] => [2000 + i, 1000];
    firstPass([r0], { position: [0, 0, 0], quaternion: IDENTITY, radius: 15, union: unionAt([0, 1, 2].map(pixel)), edge: emptyGrid() }, c);
    firstPass([r0], { position: [0, 0, 0], quaternion: IDENTITY, radius: 15, union: unionAt([1, 2, 3].map(pixel)), edge: emptyGrid() }, c);
    expect(c.count).toBe(4);
    expect(c.bytes).toBe(4 * 20 + 2);
  });

  it('UT-1746 2 回目の割合の分母は当たりと当たらないだけで、割合ちょうどはラベル', () => {
    const node = held('r0', [pointAtCut(500, 500, 5), pointAtCut(1500, 500, 5), pointAtCut(2500, 500, 5), pointAtCut(3500, 500, 5)]);
    const { tally, labels } = tallyWith(node, [
      ['hit', 'miss', 'unknown', 'unknown'],
      ['hit', 'miss', 'miss', 'hidden'],
      ['unknown', 'unknown', 'unknown', 'hidden'],
      ['hit', 'unknown', 'unknown', 'unknown'],
    ]);
    expect([...tally.hits]).toEqual([1, 1, 0, 1]);
    expect([...tally.totals]).toEqual([2, 3, 0, 1]);
    expect(labels).toEqual([0, 3]);
  });

  it('UT-1747 2 回目は飛ばしたパノラマと、候補から 0.5 m 未満・r より遠いパノラマを数えない', () => {
    const point: Vec3 = [0, 0, 0];
    const node = held('r0', [point]);
    const c = candidatesOf(node);
    const tally = new Tally(c);
    const r = 15;
    const at = (position: Vec3, klass: Klass): PanoCells => cellsFor(position, r, [{ point, klass }]);
    // 当たらないと分類される格子を、位置だけ変えて作る(写らない位置では全部の格子を当たらないにする)。
    const missEverywhere = (position: Vec3): PanoCells => ({ ...at([0, 0, 5], 'miss'), position });
    tally.addPano(at([0, 0, 5], 'hit'));
    // a. 飛ばしたパノラマは addPano に来ない。
    tally.addPano(missEverywhere([0.49, 0, 0])); // b
    tally.addPano(missEverywhere([0, r + 0.01, 0])); // c
    tally.addPano(at([0, 0, r], 'miss')); // d(r ちょうど)
    expect(tally.totals[0]).toBe(2);
    expect(tally.hits[0]).toBe(1);
  });

  it('UT-1747 作業のファイルは済んだパノラマごとに 1 回だけ読み、飛ばしたものは読まない', async () => {
    const work = new MemoryWorkFiles();
    const rec = recorder();
    const core = new LabelCore(work, rec.post);
    await core.handle(begin(1));
    await core.handle({ type: 'need', generation: 1, order: 0, nodes: [{ dataset: 1, name: 'r0' }] });
    await core.handle(nodeMessage(1, 'r0', row(2000, 1000, 10)));
    for (const order of [0, 2, 3]) {
      await core.handle({ type: 'need', generation: 1, order, nodes: [{ dataset: 1, name: 'r0' }] });
      await core.handle(panoMessage(1, order, fullGrid()));
    }
    await core.handle({ type: 'finish', generation: 1 });
    expect(work.reads).toEqual(['run1/0', 'run1/2', 'run1/3']);
    expect(rec.of('result')[0]?.pointCount).toBe(10);
  });

  it('UT-1748 4 m の束での絞り込みは全候補を調べた結果と同じ', () => {
    let seed = 12_345;
    const rand = (): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;
      return seed / 2_147_483_648;
    };
    const pts: number[][] = [];
    for (let i = 0; i < 10_000; i++) {
      // 1 割は束の境(4 の倍数)に乗せる。
      const v = (): number => (rand() < 0.1 ? Math.round(rand() * 15) * 4 - 28 : rand() * 60 - 30);
      pts.push([v(), v(), v()]);
    }
    const node = held('r0', pts);
    const c = candidatesOf(node);
    const tally = new Tally(c);
    const hits = new Uint32Array(c.count);
    const totals = new Uint32Array(c.count);
    for (let j = 0; j < 30; j++) {
      const position: Vec3 = [rand() * 40 - 20, rand() * 40 - 20, rand() * 40 - 20];
      const assign = pts.map((p) => ({ point: p as unknown as Vec3, klass: (['hit', 'miss', 'hidden', 'unknown'] as const)[Math.floor(rand() * 4)]! }));
      const pano = cellsFor(position, 15, assign);
      tally.addPano(pano);
      // 期待: 束を使わずに全候補を 1 つずつ写して分類する。
      const projector = new Projector(position, IDENTITY, 15);
      for (let k = 0; k < c.count; k++) {
        if (!projector.project(c.x(k), c.y(k), c.z(k))) continue;
        const v = classifyProjected(pano.cells, projector, pano.union, pano.edge);
        if (v === VIS_HIT) hits[k] = hits[k]! + 1;
        if (v === VIS_HIT || v === VIS_MISS) totals[k] = totals[k]! + 1;
      }
    }
    expect([...tally.hits]).toEqual([...hits]);
    expect([...tally.totals]).toEqual([...totals]);
    const expected = new Set(Array.from({ length: c.count }, (_, k) => k).filter((k) => totals[k]! > 0 && hits[k]! >= 0.5 * totals[k]!).map((k) => c.origOf(k)));
    const result = tallyResult(c, tally, 0.5, [0, 0, 0]);
    expect(new Set(result.points.flatMap((d) => d.nodes.flatMap((n) => [...n.indices])))).toEqual(expected);
    expect(expected.size).toBeGreaterThan(100);
  });

  it('UT-1749 結果はデータセット・ノードの名前(文字列の比較)・番号の昇順で、範囲は O を倍精度で足し戻す', () => {
    const c = new Candidates();
    const rel = [0.25, -0.5, 1];
    const add = (dataset: number, name: string, orig: readonly number[], positions: readonly (readonly number[])[]): void => {
      const n = held(name, positions, dataset, orig);
      for (let i = 0; i < orig.length; i++) c.add(n, i);
    };
    add(7, 'r2', [9, 1], [rel, [2, 0, 0]]);
    add(3, 'r2', [9, 1], [[1, 1, 0], [1, 2, 0]]);
    add(3, 'r10', [9, 1], [[0, 3, 0], [0, 4, 0]]);
    const tally = new Tally(c);
    tally.addPano({ position: [0, 0, 5], quaternion: IDENTITY, radius: 15, cells: cellsFor([0, 0, 5], 15, []).cells, union: fullGrid(), edge: emptyGrid() });
    const origin: Vec3 = [1_000_000, 2_000_000, 30];
    const result = tallyResult(c, tally, 0.5, origin);
    expect(result.points.map((d) => [d.dataset, d.nodes.map((n) => [n.name, [...n.indices]])])).toEqual([
      [3, [['r10', [1, 9]], ['r2', [1, 9]]]],
      [7, [['r2', [1, 9]]]],
    ]);
    expect(result.pointCount).toBe(6);
    expect(result.bounds?.min).toEqual([1_000_000, 1_999_999.5, 30]);
    expect(result.bounds?.max).toEqual([1_000_002, 2_000_004, 31]);
    // (0.25, −0.5, 1) の点は範囲に含まれ、O を足した値に単精度の丸めが無い。
    expect(result.bounds!.min[0] <= 1_000_000.25 && result.bounds!.max[2] === 31).toBe(true);
    expect(tallyResult(c, new Tally(c), 0.5, origin)).toEqual({ points: [], pointCount: 0, bounds: null });
  });

  describe('UT-W951 label-candidates と label-core の分岐', () => {
    it('候補 0 個で finish は作業のファイルを読まずに 0 点の結果', async () => {
      const work = new MemoryWorkFiles();
      const rec = recorder();
      const core = new LabelCore(work, rec.post);
      await core.handle(begin(1));
      await core.handle({ type: 'need', generation: 1, order: 0, nodes: [{ dataset: 1, name: 'r0' }] });
      await core.handle(nodeMessage(1, 'r0', row(2000, 1000, 10)));
      await core.handle(panoMessage(1, 0, emptyGrid()));
      await core.handle({ type: 'finish', generation: 1 });
      expect(work.reads).toEqual([]);
      expect(rec.of('result')).toEqual([{ type: 'result', generation: 1, points: [], pointCount: 0, bounds: null }]);
    });
    it('パノラマ 0 枚で finish', async () => {
      const rec = recorder();
      const core = new LabelCore(new MemoryWorkFiles(), rec.post);
      await core.handle(begin(1));
      await core.handle({ type: 'finish', generation: 1 });
      expect(rec.of('result')[0]?.pointCount).toBe(0);
      expect(core.heldBytes).toBe(0);
    });
    it('同じノードの node を 2 回は置き換えて数え直す', async () => {
      const core = new LabelCore(new MemoryWorkFiles(), recorder().post);
      await core.handle(begin(1));
      await core.handle(nodeMessage(1, 'r0', row(0, 0, 3)));
      await core.handle(nodeMessage(1, 'r0', row(0, 0, 5)));
      expect(core.heldBytes).toBe(5 * 16);
      expect(core.heldNodes()).toEqual([{ dataset: 1, name: 'r0' }]);
      // 行列の無いデータセットと、番号の数が合わない node は受けない。
      await core.handle(nodeMessage(1, 'r1', row(0, 0, 2), 9));
      await core.handle(nodeMessage(1, 'r2', row(0, 0, 2), 1, Uint32Array.of(1)));
      expect(core.heldNodes()).toEqual([{ dataset: 1, name: 'r0' }]);
    });
    it('作業のファイルの書き・読みの失敗は workFile で、持つものを捨てる', async () => {
      for (const side of ['write', 'read'] as const) {
        const work = new MemoryWorkFiles();
        const rec = recorder();
        const core = new LabelCore(work, rec.post);
        await core.handle(begin(1));
        await core.handle({ type: 'need', generation: 1, order: 0, nodes: [{ dataset: 1, name: 'r0' }] });
        await core.handle(nodeMessage(1, 'r0', row(2000, 1000, 10)));
        work.failWrite = side === 'write';
        await core.handle(panoMessage(1, 0, fullGrid()));
        work.failRead = side === 'read';
        await core.handle({ type: 'finish', generation: 1 });
        expect(rec.of('failure')).toEqual([{ type: 'failure', generation: 1, reason: 'workFile' }]);
        expect(rec.of('result')).toEqual([]);
        expect(core.heldBytes).toBe(0);
      }
    });
    it('和と縁の格子の大きさが違う pano は例外(worker の失敗)', async () => {
      const core = new LabelCore(new MemoryWorkFiles(), recorder().post);
      await core.handle(begin(1));
      await expect(core.handle({ ...panoMessage(1, 0, emptyGrid()), union: new Uint8Array(10) })).rejects.toThrow(RangeError);
    });
    it('点の並びの外の番号は候補に足さない', () => {
      const node = held('r0', [[1, 0, 0]]);
      const c = new Candidates();
      expect(c.add(node, 8)).toBe(false);
      expect(c.add(node, 0)).toBe(true);
      expect(c.add(node, 0)).toBe(false);
    });
  });
});

// 重なりの整理が入のとき、AI のラベル付け・BIM・メッシュ化・プレートに渡す点から負けの点を除く(詳細設計 §72.10.5。UT-9870〜UT-9873)。
import { describe, expect, it } from 'vitest';
import type { AffineMatrix12 } from '../../../src/shared/bridge-api.ts';
import { planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import type { WinnerTable } from '../../../src/shared/overlap-table.ts';
import type { OverlapJudge } from '../../../src/renderer/view/cloud-overlap.ts';
import type { FullResNode } from '../../../src/renderer/volume/full-res-reader.ts';
import { withoutOverlapLosers } from '../../../src/renderer/volume/overlap-drop.ts';

const IDENTITY: AffineMatrix12 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
const SOURCE = { id: 1, matrix: IDENTITY };

/** x が 0〜1 の升にある点は、別のデータセット(99)が勝つ升の負けの点になる。 */
const JUDGE: OverlapJudge = {
  generation: 1,
  grid: planOverlapGrid([{ min: [0, -1, -1], max: [1, 1, 1] }])!,
  table: { size: 1, get: () => 99, keeps: () => false, heightsAt: () => 0xffff_ffff } as unknown as WinnerTable,
};

/** x = 0.2・5.0・0.8・6.0 の 4 点(1 つ目と 3 つ目が負け)。 */
function node(over: Partial<FullResNode> = {}): FullResNode {
  const xs = [0.2, 5.0, 0.8, 6.0];
  return {
    node: 0,
    dataset: 0,
    name: 'r0',
    nodeMin: [0, 0, 0],
    points: 4,
    positions: new Float32Array(xs.flatMap((x) => [x, 0, 0])),
    indices: null,
    colors: Uint8Array.from(xs.flatMap((_, i) => [10 + i, 100, 200])),
    ...over,
  };
}

describe('UT-9870 判定が無い・負けが無いときは、ノードをそのまま返す', () => {
  it('判定が null なら同じ物', () => {
    const n = node();
    expect(withoutOverlapLosers(n, SOURCE, null)).toBe(n);
  });
  it('負けの点が無い(全部が格子の外)なら同じ物', () => {
    const n = node({ positions: new Float32Array([5, 0, 0, 6, 0, 0]), points: 2, colors: null });
    expect(withoutOverlapLosers(n, SOURCE, JUDGE)).toBe(n);
  });
});

describe('UT-9871 負けの点は位置・色・点の数から除かれ、元の番号が残る', () => {
  it('4 点のうち負け 2 点を除き、元の番号は 1・3(マスクが無かったので点の並びの番号)', () => {
    const out = withoutOverlapLosers(node(), SOURCE, JUDGE);
    expect(out.points).toBe(2);
    expect([...out.positions]).toEqual([5, 0, 0, 6, 0, 0]);
    expect([...out.colors!]).toEqual([11, 100, 200, 13, 100, 200]);
    expect([...out.indices!]).toEqual([1, 3]);
  });
  it('色が無ければ色は無いまま', () => {
    const out = withoutOverlapLosers(node({ colors: undefined }), SOURCE, JUDGE);
    expect(out.points).toBe(2);
    expect(out.colors).toBeUndefined();
  });
});

describe('UT-9872 マスクで落とした後のノードでも、残した点の元の番号を保つ', () => {
  it('元の番号 [10, 20, 30, 40] のうち負けの 1・3 番目を除くと [20, 40]', () => {
    const out = withoutOverlapLosers(node({ indices: Uint32Array.from([10, 20, 30, 40]) }), SOURCE, JUDGE);
    expect([...out.indices!]).toEqual([20, 40]);
  });
});

describe('UT-9873 元のノードの配列は書き換えない(表示が保持している配列を共有しても壊れない)', () => {
  it('除いた後も元の positions・colors は 4 点のまま', () => {
    const n = node();
    withoutOverlapLosers(n, SOURCE, JUDGE);
    expect(n.positions).toHaveLength(12);
    expect(n.colors).toHaveLength(12);
    expect(n.points).toBe(4);
  });
});

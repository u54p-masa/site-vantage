// measure-section.ts(詳細設計 §13.7、帯の定義は機能設計 §12.9)。
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { SECTION_MAX_POINTS, type SectionResult, SectionScan, type SectionView, fitSectionView, nearestSectionPoint, tickStep, toPx } from '../../../src/renderer/view/measure-section.ts';
import type { DrawnNode } from '../../../src/renderer/view/pick.ts';
import { nodeOf } from './measure-fakes.ts';

const finish = (scan: SectionScan, budget = 1e9): SectionResult => {
  for (;;) {
    const r = scan.step(budget);
    if (r !== null) return r;
  }
};
const pairs = (r: SectionResult) => Array.from(r.t, (t, i) => [t, r.z[i]]);

/** t が添字の順に増える n 点のノード(x 軸の上、A は原点)。 */
function lineNode(n: number, length: number): DrawnNode {
  const positions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) positions[i * 3] = (i / n) * length;
  return { transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], min: [0, 0, 0], box: { min: [0, -1, -1], max: [length, 1, 1] }, count: n, positions, colors: new Uint8Array(n * 3) };
}

describe('SectionScan', () => {
  it('UT-1171 断面は帯の中の点だけを集め、高さの向きには限りを置かない', () => {
    const pts: Vec3[] = [[0, 0, 1], [10, 0.5, 2], [5, -0.5, 1000], [-0.01, 0, 0], [10.01, 0, 0], [5, 0.51, 0]];
    const node = nodeOf(pts);
    (node.colors as Uint8Array).set([1, 2, 3, 4, 5, 6, 7, 8, 9], 0);
    const a = finish(new SectionScan([node], [0, 0, 0], [10, 0, 0], 1));
    expect(pairs(a)).toEqual([[0, 1], [5, 1000], [10, 2]]);
    expect(Array.from(a.colors)).toEqual([1, 2, 3, 7, 8, 9, 4, 5, 6]);
    expect(a.total).toBe(3);
    const b = finish(new SectionScan([nodeOf([[1.5, 2, 100]])], [0, 0, 5], [3, 4, 9], 0.2));
    expect(b.t[0]).toBeCloseTo(2.5, 6);
    expect(b.z[0]).toBe(100);
    const c = finish(new SectionScan([node], [0, 0, 0], [10, 0, 0], 1, { accept: (p) => p[2] !== 1000 }));
    expect(c.t).toHaveLength(2);
  });

  it('UT-1172 帯と x・y で交わらないノードは点を見ない(分離軸の 4 軸)', () => {
    const scan = (min: Vec3, max: Vec3) => {
      // 帯の中の点 (5, 5, 0) を、箱と食い違えて入れる。
      const node = nodeOf([[5, 5, 0]], { min, box: { min, max } });
      return finish(new SectionScan([node], [0, 0, 0], [10, 10, 0], 1)).t.length;
    };
    expect(scan([4, 4, -1], [6, 6, 1])).toBe(1);
    expect(scan([9, 0, -1], [10, 1, 1])).toBe(0);
    expect(scan([20, 20, -1], [21, 21, 1])).toBe(0);
  });

  it('UT-1173 step(budget) は走査した点の数で止まり、分け方によらず同じ結果を返す', () => {
    const nodes = [nodeOf([[1, 0, 1], [2, 0, 2], [3, 0, 3]]), nodeOf([[4, 0, 4], [5, 0, 5], [6, 0, 6], [7, 0, 7]]), nodeOf([[8, 0, 8], [9, 0, 9], [9.5, 0, 9.5]])];
    const steps = (budget: number) => {
      const s = new SectionScan(nodes, [0, 0, 0], [10, 0, 0], 1);
      const seen: (SectionResult | null)[] = [];
      for (let i = 0; i < 10 && (seen.length === 0 || seen.at(-1) === null); i++) seen.push(s.step(budget));
      return seen;
    };
    const a = steps(3);
    expect(a.map((r) => r === null)).toEqual([true, true, true, false]);
    const b = steps(10);
    const c = steps(100);
    expect(b).toHaveLength(1);
    expect(c).toHaveLength(1);
    expect(a.at(-1)).toEqual(b[0]);
    expect(b[0]).toEqual(c[0]);
    // d. 走査の途中で view からノードを外しても、始めの列を読み終える。
    const live = [...nodes];
    const s = new SectionScan(live, [0, 0, 0], [10, 0, 0], 1);
    s.step(3);
    live.splice(1, 2);
    expect(finish(s)).toEqual(b[0]);
  });

  it('UT-1174 帯の中が 50 万点を超えたら種を固定した貯留抽出で 50 万点を一様に残す', () => {
    const run = (n: number) => finish(new SectionScan([lineNode(n, 1000)], [0, 0, 0], [1000, 0, 0], 1));
    const a = run(500_000);
    expect([a.t.length, a.total, a.truncated]).toEqual([500_000, 500_000, false]);
    const b = run(500_001);
    expect([b.t.length, b.total, b.truncated]).toEqual([500_000, 500_001, true]);
    const c = run(1_000_000);
    expect([c.t.length, c.total, c.truncated]).toEqual([SECTION_MAX_POINTS, 1_000_000, true]);
    const front = c.t.filter((t) => t < 500).length;
    expect(Math.abs(front - 250_000)).toBeLessThanOrEqual(2000);
    expect(run(1_000_000)).toEqual(c);
  }, 60_000);

  it('UT-1175 結果は t の昇順で、同じ t は集めた順', () => {
    const r = finish(new SectionScan([nodeOf([[5, 0, 1], [1, 0, 2], [5, 0, 3], [3, 0, 4]])], [0, 0, 0], [10, 0, 0], 1));
    expect(pairs(r)).toEqual([[1, 2], [3, 4], [5, 1], [5, 3]]);
  });

  it('UT-W711 SectionScan のノードが無い・点が 0・帯の中が 0 の分岐', () => {
    const empty = { total: 0, truncated: false };
    for (const nodes of [[], [nodeOf([])], [nodeOf([[50, 50, 0]], { box: { min: [0, -1, -1], max: [100, 100, 1] } })]]) {
      const r = new SectionScan(nodes, [0, 0, 0], [10, 0, 0], 1).step(1);
      expect(r).toMatchObject(empty);
      expect(r!.t).toHaveLength(0);
    }
    const nodes = [nodeOf([[1, 0, 1], [2, 0, 2], [3, 0, 3]])];
    const s = new SectionScan(nodes, [0, 0, 0], [10, 0, 0], 1);
    expect([s.step(1), s.step(1)]).toEqual([null, null]);
    expect(s.step(1)).toEqual(finish(new SectionScan(nodes, [0, 0, 0], [10, 0, 0], 1), 100));
    expect(s.done).toBe(true);
    expect(s.step(1)).not.toBeNull();
  });
});

describe('図の割り付け', () => {
  it('UT-1177 図の変換は点の範囲に 5% の余白を足して収め、縦横をそろえると 1 m の px を小さい方に合わせる', () => {
    const r = { t: Float64Array.from([0, 10]), z: Float64Array.from([0, 5]), length: 10, zA: 0, zB: 5 };
    const a = fitSectionView(r, 440, 110, false);
    expect([a.sx, a.sy]).toEqual([40, 20]);
    expect(toPx(a, -0.5, -0.25)).toEqual([0, 110]);
    expect(toPx(a, 10.5, 5.25)[0]).toBeCloseTo(440, 9);
    expect(toPx(a, 10.5, 5.25)[1]).toBeCloseTo(0, 9);
    const b = fitSectionView(r, 440, 110, true);
    expect([b.sx, b.sy]).toEqual([20, 20]);
    const c = fitSectionView({ t: new Float64Array(0), z: new Float64Array(0), length: 10, zA: 2, zB: 4 }, 440, 110, false);
    expect(toPx(c, -0.5, 1.9)[0]).toBeCloseTo(0, 9);
    expect(toPx(c, -0.5, 1.9)[1]).toBeCloseTo(110, 9);
    expect(toPx(c, 10.5, 4.1)[0]).toBeCloseTo(440, 9);
    expect(toPx(c, 10.5, 4.1)[1]).toBeCloseTo(0, 9);
  });

  it('UT-1178 目盛りの間隔は約 80 px ごとに割る 1・2・5 × 10ⁿ m', () => {
    expect(tickStep(400 / 10)).toBe(2);
    expect(tickStep(800 / 100)).toBe(10);
    expect(tickStep(400 / 0.5)).toBeCloseTo(0.1, 12);
    // 生の間隔以上で最も小さいものへ切り上げる。
    expect(tickStep(80 / 2.1)).toBe(5);
    expect(tickStep(80 / 5.5)).toBe(10);
  });

  it('UT-1179 最寄りの点はカーソルの横 ± 8 px の t の範囲から画面の距離が最小の点', () => {
    const v: SectionView = { t0: 0, z0: 0, sx: 10, sy: 10, ox: 0, oy: 100 };
    const at = (pts: [number, number][]) => {
      const r = { t: Float64Array.from(pts.map((p) => p[0])), z: Float64Array.from(pts.map((p) => p[1])) };
      const i = nearestSectionPoint(r, v, 50, 100);
      return i === null ? null : pts[i];
    };
    expect(at([[5.8, 0]])).toEqual([5.8, 0]);
    expect(at([[5.81, 0]])).toBeNull();
    // c. 横の範囲の中で画面の距離が最小の点(t 4.5・z 0.2 が 5.39 px、t 5.5・z 0.1 が 5.10 px、t 5・z 3 が 30 px)。
    expect(at([[4.5, 0.2], [5, 3], [5.5, 0.1]])).toEqual([5.5, 0.1]);
    expect(at([[4.5, 0], [5, 3], [5.5, 0.1]])).toEqual([4.5, 0]);
    expect(at([])).toBeNull();
  });
});

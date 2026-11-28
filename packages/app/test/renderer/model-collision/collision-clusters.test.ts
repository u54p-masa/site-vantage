// 干渉した点のクラスター分け・判定の帯・視点の距離(詳細設計 §61.13。単体試験仕様 test-unit/model-collision.yml)。
import { describe, expect, it } from 'vitest';
import { CLUSTER_VOXEL_M, clusterFocusRadius, clusterPoints, preferredViewingDistance, verdictKind, verdictLine } from '../../../src/renderer/model-collision/collision-clusters.ts';

describe('UT-6822 clusterPoints は 0.25 m の升目の 26 近傍でまとめ、点の多い順に番号を振る', () => {
  it('a 斜めの隣の升目もつながり、離れた組は別になる', () => {
    const pts = new Float32Array([5, 5, 5, 0, 0, 0, 0.1, 0, 0, 0.3, 0.3, 0.3, 5.05, 5, 5]);
    const c = clusterPoints(pts);
    expect(CLUSTER_VOXEL_M).toBe(0.25);
    expect(c.map((x) => [x.id, x.count])).toEqual([
      [1, 3],
      [2, 2],
    ]);
    expect(c[0]!.centroid.map((v) => +v.toFixed(4))).toEqual([0.1333, 0.1, 0.1]);
    expect(c[1]!.centroid.map((v) => +v.toFixed(4))).toEqual([5.025, 5, 5]);
    expect([...c[1]!.points]).toEqual([5, 5, 5, 5.05, 5, 5].map((v) => Math.fround(v)));
    expect(c[0]!.points.length).toBe(9);
  });
  it('b 2 升目離れるとつながらない。点が無ければ空', () => {
    expect(clusterPoints(new Float32Array([0, 0, 0, 0.5, 0, 0])).length).toBe(2);
    expect(clusterPoints(new Float32Array(0))).toEqual([]);
  });
});

describe('UT-6823 判定の帯と視点の距離', () => {
  const t = (key: string, p?: Record<string, string>): string => `${key.replace('model3d.collision.', '')}${p ? JSON.stringify(p) : ''}`;
  const n = (v: number): string => v.toLocaleString('en-US');
  it('a verdictKind はクラスター → 読めないノードの順', () => {
    expect(verdictKind(2, 0)).toBe('hit');
    expect(verdictKind(1, 5)).toBe('hit');
    expect(verdictKind(0, 3)).toBe('incomplete');
    expect(verdictKind(0, 0)).toBe('ok');
  });
  it('b verdictLine は hit に N を、打ち切りに全数と描いた数を続ける', () => {
    const base = { hits: 2500, shown: new Float32Array(6), sampled: false, unreadable: 0, clusters: [1, 2, 3] };
    expect(verdictLine(base, t, n)).toBe('verdictHit{"N":"3"}');
    expect(verdictLine({ ...base, sampled: true }, t, n)).toBe('verdictHit{"N":"3"}verdictCapped{"total":"2,500","shown":"2"}');
    expect(verdictLine({ ...base, clusters: [], unreadable: 1 }, t, n)).toBe('verdictIncomplete');
    expect(verdictLine({ ...base, clusters: [] }, t, n)).toBe('verdictNone');
  });
  it('c 見る距離は外接球の半径 × 1.6 を 2.5〜10 m に収め、収める球の半径はその半分', () => {
    expect(preferredViewingDistance(null)).toBe(2.5);
    expect(preferredViewingDistance(0)).toBe(2.5);
    expect(preferredViewingDistance(1)).toBe(2.5);
    expect(preferredViewingDistance(3)).toBeCloseTo(4.8);
    expect(preferredViewingDistance(10)).toBe(10);
    expect(clusterFocusRadius(3)).toBeCloseTo(2.4);
    expect(clusterFocusRadius(null)).toBe(1.25);
  });
});

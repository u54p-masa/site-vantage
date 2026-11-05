// poi-sight.ts の候補の並べ・遮りの判定・選び方(詳細設計 §39.2。単体試験仕様 test-unit/poi-jump.yml)。
import { describe, expect, it, vi } from 'vitest';
import type { Vec3 } from '../../../src/shared/node-box.ts';
import { POI_JUMP_CANDIDATES, type SightNode, type SightVerdict, choosePoiPano, poiPanoCandidates, sightLine } from '../../../src/renderer/view/poi-sight.ts';

const P = (imageId: number, x: number, y: number, z = 0) => ({ imageId, position: [x, y, z] as const });
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const translate = (x: number, y: number, z: number): number[] => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** 局所の点(min からの位置)を持つノード。箱は min〜max(データセット座標)。 */
function node(points: readonly Vec3[], opts: { transform?: number[]; min?: Vec3; max?: Vec3 } = {}): SightNode {
  const min = opts.min ?? [0, -2, -2];
  const max = opts.max ?? [8, 2, 2];
  const positions = new Float32Array(points.length * 3);
  points.forEach((p, i) => positions.set([p[0] - min[0], p[1] - min[1], p[2] - min[2]], i * 3));
  return { transform: opts.transform ?? IDENTITY, min, box: { min, max }, count: points.length, positions };
}

// 線分は (0, 0, 0) → (4, 0, 0)。
const A: Vec3 = [0, 0, 0];
const B: Vec3 = [4, 0, 0];

describe('UT-4900 poiPanoCandidates は 30 m 以内を 3 次元の距離の昇順(同じなら画像 ID の昇順)で 12 件まで返し、入力を変えない', () => {
  it('上下の差・境・同点・上限', () => {
    const panos = [P(5, 0, 0, 10), P(4, 30, 0), P(3, 30.01, 0), P(2, 3, 0), P(1, -3, 0)];
    const before = panos.map((p) => p.imageId);
    expect(poiPanoCandidates(panos, [0, 0, 0]).map((p) => p.imageId)).toEqual([1, 2, 5, 4]);
    expect(panos.map((p) => p.imageId)).toEqual(before);
    const many = Array.from({ length: 20 }, (_, i) => P(i + 1, i, 0));
    const got = poiPanoCandidates(many, [0, 0, 0]);
    expect(got).toHaveLength(POI_JUMP_CANDIDATES);
    expect(got.map((p) => p.imageId)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
  });
});

describe('UT-4901 sightLine は筒の中の点が 3 点以上で blocked、2 点で clear', () => {
  it('2 点と 3 点', () => {
    expect(sightLine([node([[2, 0, 0], [2, 0.1, 0]])], A, B)).toBe('clear');
    expect(sightLine([node([[2, 0, 0], [2, 0.1, 0], [2, 0, 0.1]])], A, B)).toBe('blocked');
  });
});

describe('UT-4902 sightLine は撮影位置から 0.3 m 未満・POI まで 0.5 m 未満・線分から 0.2 m を超える点を数えない', () => {
  const three = (f: (k: number) => Vec3): Vec3[] => [f(0), f(1), f(2)];
  it('除く点', () => {
    expect(sightLine([node(three((k) => [0.29, k * 0.01, 0]))], A, B)).toBe('clear');
    expect(sightLine([node(three((k) => [3.51, k * 0.01, 0]))], A, B)).toBe('clear');
    expect(sightLine([node(three((k) => [1 + k * 0.1, 0.21, 0]))], A, B)).toBe('clear');
  });
  it('ちょうどの点は数える', () => {
    expect(sightLine([node(three((k) => [0.3 + k * 0.001, 0, 0]))], A, B)).toBe('blocked');
    expect(sightLine([node(three((k) => [3.5 - k * 0.001, 0, 0]))], A, B)).toBe('blocked');
    expect(sightLine([node(three((k) => [1 + k * 0.1, 0.1999, 0]))], A, B)).toBe('blocked');
  });
});

describe('UT-4903 sightLine は線分に届かないノードを飛ばし、飛ばさなかったノードが無ければ unknown', () => {
  it('無し・遠い・届く空', () => {
    expect(sightLine([], A, B)).toBe('unknown');
    // 箱は (100, 100, 100)〜(101, 101, 101)。点は線分の上にあるかのように置いても、箱が遠ければ見ない。
    const far = node([[2, 0, 0], [2, 0, 0], [2, 0, 0]], { min: [100, 100, 100], max: [101, 101, 101] });
    expect(sightLine([far], A, B)).toBe('unknown');
    expect(sightLine([node([])], A, B)).toBe('clear');
  });
});

describe('UT-4904 sightLine はノードの transform と min で点をサイト座標へ写す', () => {
  it('平行移動', () => {
    const from: Vec3 = [50, 60, 0];
    const to: Vec3 = [54, 60, 0];
    // データセット座標の (2, 0, 0) 付近 → サイト座標の (52, 60, 0) 付近。
    const opts = { transform: translate(50, 60, 0), min: [1, 0, 0] as Vec3, max: [5, 1, 1] as Vec3 };
    expect(sightLine([node([[2, 0, 0], [2, 0.05, 0], [2, 0, 0.05]], opts)], from, to)).toBe('blocked');
    expect(sightLine([node([[2, 0.5, 0], [2, 0.55, 0], [2, 0.5, 0.05]], opts)], from, to)).toBe('clear');
  });
});

describe('UT-4905 sightLine は数える区間の無い短い線分(0.8 m 以下)を clear にする', () => {
  it('0.8 m と 0 m', () => {
    const pts: Vec3[] = [[0.4, 0, 0], [0.4, 0, 0], [0.4, 0, 0]];
    expect(sightLine([node(pts)], [0, 0, 0], [0.8, 0, 0])).toBe('clear');
    expect(sightLine([node(pts)], [0, 0, 0], [0, 0, 0])).toBe('clear');
  });
});

describe('UT-4906 choosePoiPano は近い順に判定し blocked でない最初のものを判定と組で返し、無ければ null', () => {
  const panos = [P(1, 1, 0), P(2, 2, 0), P(3, 3, 0)];
  it('最も近いものだけ遮られる', () => {
    const judge = vi.fn((from: Vec3) => (from[0] === 1 ? 'blocked' : 'clear') as SightVerdict);
    const got = choosePoiPano(panos, [0, 0, 0], judge);
    expect(got?.pano.imageId).toBe(2);
    expect(got?.verdict).toBe('clear');
    expect(judge).toHaveBeenCalledTimes(2);
    expect(judge.mock.calls[0]).toEqual([[1, 0, 0], [0, 0, 0]]);
  });
  it('判定できないものも選ぶ', () => {
    const got = choosePoiPano(panos, [0, 0, 0], () => 'unknown');
    expect(got).toEqual({ pano: panos[0], verdict: 'unknown' });
  });
  it('全部遮られる・候補なし', () => {
    expect(choosePoiPano(panos, [0, 0, 0], () => 'blocked')).toBeNull();
    expect(choosePoiPano([], [0, 0, 0], () => 'clear')).toBeNull();
  });
});

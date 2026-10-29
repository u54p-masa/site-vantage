// shared/floors.ts(詳細設計 §2.9・§4.21。test-unit/app-shared.yml の UT-427〜UT-430)。
import { describe, expect, it } from 'vitest';
import { datasetMapFloor, floorIndexOf, markerCandidates, type MarkerPoint } from '../../src/shared/floors.ts';
import type { Vec3 } from '../../src/shared/pano-geometry.ts';

const F = [{ zMin: 0, zMax: 3 }, { zMin: 3, zMax: 6 }, { zMin: 6, zMax: 9 }];

describe('UT-427 階の判定は下端を含み上端を含まず、どれにも入らなければ範囲までの距離が最小の階、同じなら下の階', () => {
  it('UT-427 a〜c', () => {
    expect([0, 2.999, 3, 5.999, 6, 9, 12, -0.5].map((z) => floorIndexOf(F, z))).toEqual([0, 0, 1, 1, 2, 2, 2, 0]);
    const G = [{ zMin: 0, zMax: 3 }, { zMin: 5, zMax: 8 }];
    expect([3, 3.9, 4, 4.5].map((z) => floorIndexOf(G, z))).toEqual([0, 0, 0, 1]);
    expect(floorIndexOf([], 1)).toBeNull();
  });
});

describe('UT-428 データセットの地図の階は、その地点の階の最頻値(同数なら下、地点が無ければ最も下の階)', () => {
  it('UT-428 a〜e', () => {
    expect([[0, 1, 1], [0, 1], [], [2, 2, 0]].map((fs) => datasetMapFloor(3, fs))).toEqual([1, 0, 0, 2]);
    expect(datasetMapFloor(0, [null, null])).toBeNull();
  });
});

function point(key: string, footprint: Vec3, extra: Partial<MarkerPoint> = {}): MarkerPoint {
  return { key, footprint, hidden: false, hasNvr: true, ...extra };
}

describe('UT-429 マーカーの候補は水平 10 m 以内・同じ階の地点で、今の地点・hidden・nvr の無い地点を除く', () => {
  it('UT-429 候補の集合', () => {
    const P0 = point('0/P0', [0, 0, 0]);
    const others = [
      P0,
      point('0/P1', [6, 8, 0]),
      point('0/P2', [6, 8.000001, 0]),
      point('0/P3', [3, 0, 2.9]),
      point('0/P4', [3, 0, 3]),
      point('0/P5', [1, 0, 0], { hidden: true }),
      point('0/P6', [1, 0, 0], { hasNvr: false }),
      point('1/P7', [2, 0, 0]),
    ];
    const floors = [{ zMin: 0, zMax: 3 }, { zMin: 3, zMax: 6 }];
    expect(new Set(markerCandidates(P0, others, floors).map((p) => p.key))).toEqual(new Set(['0/P1', '0/P3', '1/P7']));
  });
});

describe('UT-430 階の情報が無い bundle では、footprint の高さの差 1.5 m 以内を同じ階とみなす', () => {
  it('UT-430 候補の集合', () => {
    const P0 = point('P0', [0, 0, 0]);
    const others = [point('P1', [1, 0, 1.5]), point('P2', [1, 0, 1.500001]), point('P3', [1, 0, -1.5]), point('P4', [6, 8, 0]), point('P5', [10, 0.0001, 0])];
    expect(new Set(markerCandidates(P0, others, []).map((p) => p.key))).toEqual(new Set(['P1', 'P3', 'P4']));
  });
});

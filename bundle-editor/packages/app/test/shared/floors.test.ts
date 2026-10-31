// shared/floors.ts(詳細設計 §2.9・§4.21・§4.22・§5.14・§5.15。test-unit/app-shared.yml の UT-427〜UT-430・UT-434・UT-435、test-unit/app-floors.yml の UT-750・UT-752・UT-754・UT-755)。
import { describe, expect, it } from 'vitest';
import { cloudPrepareOrder, datasetMapFloor, displayFloor, floorIndexOf, floorOptions, followFloor, markerCandidates, nearestOnFloor, prefetchTargets, type FloorPoint, type MarkerPoint } from '../../src/shared/floors.ts';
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

  it('UT-428 f 階の無い地点(null)は数えない', () => {
    expect([[null, 1, null], [null, null], [2, null, 0, 0]].map((fs) => datasetMapFloor(3, fs))).toEqual([1, 0, 0]);
  });
});

function point(key: string, footprint: Vec3, extra: Partial<MarkerPoint> = {}): MarkerPoint {
  return { key, footprint, hidden: false, hasNvr: true, ...extra };
}

describe('UT-429 マーカーの候補は水平 10 m 以内の地点で、階では絞らず、今の地点・hidden・nvr の無い地点を除く', () => {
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
      point('0/P8', [0, 1, 20]),
    ];
    expect(new Set(markerCandidates(P0, others).map((p) => p.key))).toEqual(new Set(['0/P1', '0/P3', '0/P4', '1/P7', '0/P8']));
  });
});

describe('UT-430 階の情報が無い bundle でも、マーカーの候補は水平の距離だけで決め、高さの差では絞らない', () => {
  it('UT-430 候補の集合', () => {
    const P0 = point('P0', [0, 0, 0]);
    const others = [point('P1', [1, 0, 1.5]), point('P2', [1, 0, 1.500001]), point('P3', [1, 0, -1.5]), point('P4', [6, 8, 0]), point('P5', [10, 0.0001, 0])];
    expect(new Set(markerCandidates(P0, others).map((p) => p.key))).toEqual(new Set(['P1', 'P2', 'P3', 'P4']));
  });
});

describe('UT-434 先読みはマーカーの地点を今の地点から水平の距離の近い順に 4 つ(同じ距離なら渡した順)', () => {
  const m = (key: string, footprint: Vec3) => ({ key, footprint });
  it('UT-434 a 5 つから 4 つ・同じ距離は渡した順・高さは見ない', () => {
    const markers = [m('A', [3, 4, 0]), m('B', [1, 0, 9]), m('C', [0, -5, 0]), m('D', [2, 0, 0]), m('E', [0, 0.5, -3])];
    expect(prefetchTargets([0, 0, 0], markers)).toEqual(['E', 'B', 'D', 'A']);
    expect(prefetchTargets([0, 0, 0], [m('C', [0, -5, 0]), m('A', [3, 4, 0]), m('B', [1, 0, 0])])).toEqual(['B', 'C', 'A']);
  });
  it('UT-434 b ちょうど 4 つ・3 つ・0 個', () => {
    const four = [m('W', [4, 0, 0]), m('X', [3, 0, 0]), m('Y', [2, 0, 0]), m('Z', [1, 0, 0])];
    expect(prefetchTargets([0, 0, 0], four)).toEqual(['Z', 'Y', 'X', 'W']);
    expect(prefetchTargets([0, 0, 0], four.slice(0, 3))).toEqual(['Y', 'X', 'W']);
    expect(prefetchTargets([0, 0, 0], [])).toEqual([]);
  });
});

describe('UT-435 点群の準備の順は地点の footprint との水平の距離の最小の昇順(同じなら位置の順)で、地点の無いデータセットと今の地点が無いときは位置の順で後ろ', () => {
  const datasets = [
    { position: 2, footprints: [[0, 3, 5]] as Vec3[] },
    { position: 0, footprints: [[10, 0, 0], [3, 0, 0]] as Vec3[] },
    { position: 4, footprints: [] as Vec3[] },
    { position: 3, footprints: [[1, 0, -2]] as Vec3[] },
    { position: 1, footprints: [] as Vec3[] },
  ];
  it('UT-435 a 今の地点あり', () => {
    expect(cloudPrepareOrder([0, 0, 0], datasets)).toEqual([3, 0, 2, 1, 4]);
  });
  it('UT-435 b 今の地点なし・データセットなし', () => {
    expect(cloudPrepareOrder(null, datasets)).toEqual([0, 1, 2, 3, 4]);
    expect(cloudPrepareOrder([0, 0, 0], [])).toEqual([]);
  });
});

/** 階 F1 [0, 3)・F2 [3, 6)・F3 [6, 9) の地点(階は footprint の高さで決める)。 */
function fp(key: string, footprint: Vec3, extra: Partial<FloorPoint> = {}): FloorPoint {
  return { key, footprint, hidden: false, hasNvr: true, floor: floorIndexOf(F, footprint[2]), ...extra };
}

describe('UT-750 選択肢は先頭に全階、続いて floors の順で、パノラマ表示の間は移れる地点を持たない階を選べなくする', () => {
  it('UT-750 a・b', () => {
    const points = [fp('A', [0, 0, 1]), fp('B', [0, 0, 4], { hidden: true }), fp('C', [1, 0, 5], { hasNvr: false }), fp('D', [0, 0, 7])];
    const pairs = (pano: boolean) => floorOptions(3, points, pano).map((o) => [o.floor, !o.disabled]);
    expect(pairs(true)).toEqual([[null, true], [0, true], [1, false], [2, true]]);
    expect(pairs(false)).toEqual([[null, true], [0, true], [1, true], [2, true]]);
  });
});

describe('UT-752 移動先は、その階の移れる地点のうち今の地点の footprint から水平の距離が最小のもので、同じなら一覧の順で先', () => {
  it('UT-752 a〜c', () => {
    const P: Vec3 = [0, 0, 1];
    const list = [fp('H', [0.5, 0, 4], { hidden: true }), fp('N', [0.2, 0, 4], { hasNvr: false }), fp('A', [3, 4, 5]), fp('E', [6, 0, 3]), fp('B', [0, 5, 3])];
    expect(nearestOnFloor(P, list, 1)?.key).toBe('A');
    expect(nearestOnFloor(P, list.filter((p) => p.key !== 'A'), 1)?.key).toBe('B');
    expect(nearestOnFloor(P, list, 2)).toBeNull();
  });
});

describe('UT-754 追従は、選択が全階でなければ移動先の地点の階にし、全階か移動先の階が null なら変えない', () => {
  it('UT-754 a〜d', () => {
    expect([followFloor(null, 1), followFloor(0, 1), followFloor(0, null), followFloor(0, 0)]).toEqual([null, 1, 0, 0]);
  });
});

describe('UT-755 2D 地図の表示中の階は、選択があれば選択、全階なら基準の地点の階、それも無ければ floors があるとき 0、無いとき null', () => {
  it('UT-755 a〜e', () => {
    expect([displayFloor(1, 2, 3), displayFloor(null, 2, 3), displayFloor(null, null, 3), displayFloor(null, null, 0), displayFloor(null, null, 0)]).toEqual([1, 2, 0, null, null]);
  });
});

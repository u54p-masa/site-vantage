// shared/floors.ts(詳細設計 §2.9・§4.21・§4.60・§5.14・§5.15。test-unit/app-shared.yml の UT-427〜UT-430・UT-434・UT-435、test-unit/app-floors.yml の UT-750・UT-752・UT-754・UT-755、app-floor-names.yml の UT-1301〜UT-1308)。
import { describe, expect, it } from 'vitest';
import { cloudPrepareOrder, datasetMapFloor, displayFloor, floorIndexOf, floorLabel, floorMarkerPoints, floorNames, floorOptions, floorRangeOf, floorsNamed, followFloor, initialFloor, markerCandidates, nearestOnFloor, prefetchTargets, type FloorPoint, type MarkerPoint } from '../../src/shared/floors.ts';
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

const NAMED = [{ name: 'F1' }, { name: 'F2' }, { name: 'F3' }];

describe('UT-750 選択肢は先頭に全階、続いて階名の順で、パノラマ表示の間は移れる地点を持たない階名を選べなくする', () => {
  it('UT-750 a・b', () => {
    const points = [fp('A', [0, 0, 1]), fp('B', [0, 0, 4], { hidden: true }), fp('C', [1, 0, 5], { hasNvr: false }), fp('D', [0, 0, 7])];
    const pairs = (pano: boolean) => floorOptions(NAMED, points, pano).map((o) => [o.name, !o.disabled]);
    expect(pairs(true)).toEqual([[null, true], ['F1', true], ['F2', false], ['F3', true]]);
    expect(pairs(false)).toEqual([[null, true], ['F1', true], ['F2', true], ['F3', true]]);
  });
});

describe('UT-752 移動先は、渡した階の移れる地点のうち今の地点の footprint から水平の距離が最小のもので、同じなら一覧の順で先', () => {
  it('UT-752 a〜c', () => {
    const P: Vec3 = [0, 0, 1];
    const list = [fp('H', [0.5, 0, 4], { hidden: true }), fp('N', [0.2, 0, 4], { hasNvr: false }), fp('A', [3, 4, 5]), fp('E', [6, 0, 3]), fp('B', [0, 5, 3])];
    expect(nearestOnFloor(P, list, [1])?.key).toBe('A');
    expect(nearestOnFloor(P, list.filter((p) => p.key !== 'A'), [1])?.key).toBe('B');
    expect(nearestOnFloor(P, list, [2])).toBeNull();
  });
});

describe('UT-754 追従は、選択が全階でなければ移動先の地点の階の名前にし、全階か移動先の階名が null なら変えない(空文字は 1 つの名前)', () => {
  it('UT-754 a〜g', () => {
    expect([followFloor(null, 'F2'), followFloor('F1', 'F2'), followFloor('F1', null), followFloor('F1', 'F1'), followFloor('', 'F2'), followFloor('F1', ''), followFloor(null, '')]).toEqual([null, 'F2', 'F1', 'F1', 'F2', '', null]);
  });
});

describe('UT-755 2D 地図の表示中の階名は、選択があれば選択、全階なら基準の地点の階の名前、それも無ければ先頭の階の名前、階が無ければ null', () => {
  it('UT-755 a〜e', () => {
    expect([displayFloor('F2', 2, NAMED), displayFloor(null, 2, NAMED), displayFloor(null, null, NAMED), displayFloor(null, null, []), displayFloor(null, null, [])]).toEqual(['F2', 'F3', 'F1', null, null]);
  });

  it('UT-755 f・g 空文字を全階と取り違えない', () => {
    const withEmpty = [{ name: 'F1' }, { name: 'F2' }, { name: 'F3' }, { name: '' }];
    expect([displayFloor('', 2, withEmpty), displayFloor(null, 3, withEmpty)]).toEqual(['', '']);
  });
});

// 共通の階(app-floor-names.yml): A1 1F [0, 3)・B1 1F [0.5, 4)・A2 2F [3, 6)・N '' [6, 9)。位置は A1 0・B1 1・A2 2・N 3。
const COMMON = [
  { name: '1F', building: 'A', zMin: 0, zMax: 3 },
  { name: '1F', building: 'B', zMin: 0.5, zMax: 4 },
  { name: '2F', building: 'A', zMin: 3, zMax: 6 },
  { name: '', building: null, zMin: 6, zMax: 9 },
];
const at = (key: string, floor: number | null, footprint: Vec3 = [0, 0, 0], extra: Partial<FloorPoint> = {}): FloorPoint => ({ key, footprint, hidden: false, hasNvr: true, floor, ...extra });
const nameList = (...names: string[]) => names.map((name) => ({ name }));

describe('UT-1301 floorNames は階名を重複なく最初に現れた順に返し、名前の一致は完全一致で、並びの同値は階の並びで先の名', () => {
  it('UT-1301 a〜g', () => {
    const cases = [['1F', '1F', '2F', '2F'], ['X', 'Y'], ['Y', 'X'], ['X', 'Y', 'X'], ['', '1F', ''], ['1f', '1F'], []];
    expect(cases.map((c) => floorNames(nameList(...c)))).toEqual([['1F', '2F'], ['X', 'Y'], ['Y', 'X'], ['X', 'Y'], ['', '1F'], ['1f', '1F'], []]);
  });
});

describe('UT-1302 floorsNamed はその名の階の位置を昇順で返す', () => {
  it('UT-1302 a〜e', () => {
    expect(['1F', '2F', '', '3F', '1f'].map((n) => floorsNamed(COMMON, n))).toEqual([[0, 1], [2], [3], [], []]);
  });
});

describe('UT-1303 floorRangeOf は位置の階の zMin の最小と zMax の最大の 1 つの範囲で、null か空なら null', () => {
  it('UT-1303 a〜g', () => {
    const cases = [[0], [0, 1], [1, 0], [0, 2], [0, 3], [], null];
    expect(cases.map((c) => floorRangeOf(COMMON, c))).toEqual([{ zMin: 0, zMax: 3 }, { zMin: 0, zMax: 4 }, { zMin: 0, zMax: 4 }, { zMin: 0, zMax: 6 }, { zMin: 0, zMax: 9 }, null, null]);
  });
});

describe('UT-1304 floorLabel は building があれば「建物名 / 階名」、無ければ階名', () => {
  it('UT-1304 a〜d', () => {
    const cases: [string, string | null][] = [['1F', 'B1'], ['1F', null], ['', 'B1'], ['', null]];
    expect(cases.map(([name, building]) => floorLabel({ name, building }))).toEqual(['B1 / 1F', '1F', 'B1 / ', '']);
  });
});

describe('UT-1305 floorOptions は階が 2 つ以上のとき全階と階名ごとに 1 項目を返し、パノラマ表示の間は移れる地点がその名の階のどれにも無い名前だけを disabled にする', () => {
  const points = [at('b1', 1), at('a2h', 2, [0, 0, 0], { hidden: true }), at('a2n', 2, [0, 0, 0], { hasNvr: false })];
  const pairs = (floors: readonly { name: string }[], pano: boolean) => floorOptions(floors, points, pano).map((o) => [o.name, o.disabled]);
  it('UT-1305 a・b', () => {
    expect(pairs(COMMON, true)).toEqual([[null, false], ['1F', false], ['2F', true], ['', true]]);
    expect(pairs(COMMON, false)).toEqual([[null, false], ['1F', false], ['2F', false], ['', false]]);
  });
  it('UT-1305 c〜e', () => {
    expect(pairs(nameList('1F', '1F'), false)).toEqual([[null, false], ['1F', false]]);
    expect(pairs(nameList('1F'), false)).toEqual([]);
    expect(pairs([], false)).toEqual([]);
  });
});

describe('UT-1306 initialFloor は階が 2 つ以上なら最初に表示する地点の階の名前、その地点が無い・階が 1 つ以下なら null', () => {
  it('UT-1306 a〜e', () => {
    expect([
      initialFloor(COMMON, [at('h', 0, [0, 0, 0], { hidden: true }), at('p', 1)]),
      initialFloor(COMMON, [at('p', 3)]),
      initialFloor(COMMON, [at('h', 0, [0, 0, 0], { hidden: true })]),
      initialFloor(nameList('1F'), [at('p', 0)]),
      initialFloor([], []),
    ]).toEqual(['1F', '', null, null, null]);
  });
});

describe('UT-1307 nearestOnFloor は渡した階すべての移れる地点から最も近いものを選び、建物をまたぐ', () => {
  it('UT-1307 a〜d', () => {
    const list = [at('p', 0, [5, 0, 0]), at('q', 1, [3, 0, 0]), at('r', 0, [0, 3, 0]), at('h', 1, [1, 0, 0], { hidden: true }), at('s', 2, [2, 0, 3])];
    const from: Vec3 = [0, 0, 1];
    expect([[0, 1], [0], [1], []].map((c) => nearestOnFloor(from, list, c)?.key ?? null)).toEqual(['q', 'r', 'q', null]);
  });
});

describe('UT-1308 floorMarkerPoints は移れる地点のうち、positions が null なら全部、そうでなければその階のものを一覧の順で返す', () => {
  it('UT-1308 a〜e', () => {
    const list = [at('a1', 0), at('b1', 1), at('h', 1, [0, 0, 0], { hidden: true }), at('n', 0, [0, 0, 0], { hasNvr: false }), at('a2', 2), at('x', null)];
    const keys = (c: readonly number[] | null) => floorMarkerPoints(list, c).map((p) => p.key);
    expect([keys(null), keys([0, 1]), keys([2]), keys([3]), keys([])]).toEqual([['a1', 'b1', 'a2', 'x'], ['a1', 'b1'], ['a2'], [], []]);
  });
});

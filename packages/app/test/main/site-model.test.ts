// main/site-model.ts(詳細設計 §12.2.1)。IVION の site_model の応答を階の列へ読む。
import { describe, expect, it } from 'vitest';
import { MAX_FLOORS, MAX_REGION_VERTICES, parseSiteModel } from '../../src/main/site-model.ts';

const MODEL = [
  {
    name: 'B1',
    children: [
      { name: '1F', scs_z_min: 0, scs_z_max: 3 },
      { name: '2F', scs_z_min: 3, scs_z_max: 6 },
    ],
  },
  { name: 'B2', children: [{ name: 'GF', scs_z_min: -1, scs_z_max: null }] },
];
const floorWith = (extra: Record<string, unknown>) => parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 3, ...extra }] }]);

const F = (name: string, building: string | null, floor: number, top: number | null) => ({ name, building, floor, top, id: null, region: null });

describe('UT-1044 建物の children を階として、応答の順に 6 項目で返す', () => {
  it('2 つの建物の 3 つの階', () => {
    const floors = parseSiteModel(MODEL);
    expect(floors).toEqual([F('1F', 'B1', 0, 3), F('2F', 'B1', 3, 6), F('GF', 'B2', -1, null)]);
    for (const f of floors!) expect(Object.keys(f).sort()).toEqual(['building', 'floor', 'id', 'name', 'region', 'top']);
  });
});

describe('UT-1045 children の無い最上位の要素は建物の無い階で、床の無い要素と孫は読まない', () => {
  it('a〜e', () => {
    expect(parseSiteModel([{ name: 'Yard', scs_z_min: 0 }])).toEqual([F('Yard', null, 0, null)]);
    expect(parseSiteModel([{ name: 'Shed', children: [], scs_z_min: 2 }])).toEqual([F('Shed', null, 2, null)]);
    expect(parseSiteModel([{ name: 'B', children: [{ name: 'x', scs_z_min: '3' }, { name: 'y', scs_z_min: null }, { name: 'z' }] }])).toEqual([]);
    expect(parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 1, children: [{ name: 'room', scs_z_min: 1.5 }] }] }])).toEqual([F('F', 'B', 1, null)]);
    expect(parseSiteModel([{ name: 'B', scs_z_min: -2, children: [{ name: 'F', scs_z_min: 1 }] }])).toEqual([F('F', 'B', 1, null)]);
  });
});

describe('UT-1046 上端は床より大きい有限の数だけを持ち、名前は文字列だけを 200 字で切る', () => {
  it.each([
    [{ scs_z_max: 3 }, null],
    [{ scs_z_max: 2 }, null],
    [{ scs_z_max: '6' }, null],
    [{}, null],
    [{ scs_z_max: 3.01 }, 3.01],
  ])('scs_z_max %j', (extra, top) => {
    expect(floorWith(extra)![0]!.top).toBe(top);
  });
  it('名前', () => {
    expect(parseSiteModel([{ name: 5, scs_z_min: 0 }])![0]!.name).toBe('');
    expect(parseSiteModel([{ name: 'a'.repeat(200), scs_z_min: 0 }])![0]!.name).toBe('a'.repeat(200));
    expect(parseSiteModel([{ name: 'b'.repeat(200) + 'c', scs_z_min: 0 }])![0]!.name).toBe('b'.repeat(200));
  });
});

describe('UT-1047 配列でない応答は invalid で、階は 1,000 件で打ち切る', () => {
  const building = (name: string, n: number) => ({ name, children: Array.from({ length: n }, (_, i) => ({ name: `${name}-${i}`, scs_z_min: i })) });
  it('a〜d', () => {
    for (const v of [{}, null, 'x']) expect(parseSiteModel(v)).toBeNull();
    expect(parseSiteModel([])).toEqual([]);
  });
  it('e. 600 件ずつの 2 つの建物 f. 1,000 件ちょうど', () => {
    expect(MAX_FLOORS).toBe(1000);
    const e = parseSiteModel([building('P', 600), building('Q', 600)])!;
    expect(e).toHaveLength(1000);
    expect(e.filter((f) => f.building === 'P')).toHaveLength(600);
    expect(e.filter((f) => f.building === 'Q').map((f) => f.name)).toEqual(Array.from({ length: 400 }, (_, i) => `Q-${i}`));
    expect(parseSiteModel([building('P', 1000)])).toHaveLength(1000);
  });
});

describe('UT-1048 type・中心・属性・面積・体積は結果に影響せず、多角形そのものを返さない', () => {
  it('目印を足しても同じ結果', () => {
    const marks = (o: Record<string, unknown>): Record<string, unknown> => ({ ...o, type: 'MARK-type', scs_center: 'MARK-center', attributes: { a: 'MARK-attr' }, area: 'MARK-area', volume: 'MARK-volume' });
    const marked = MODEL.map((b) => marks({ ...b, children: b.children.map((c) => marks(c)) }));
    const floors = parseSiteModel(marked);
    expect(floors).toEqual(parseSiteModel(MODEL));
    expect(JSON.stringify(floors)).not.toContain('MARK');
  });
  it('1F に scs_polygon を足すと 1F の region だけが変わり、頂点の列は返さない', () => {
    const withPoly = [{ ...MODEL[0]!, children: [{ ...MODEL[0]!.children[0]!, scs_polygon: [[0, 0], [4, 0], [4, 3]] }, MODEL[0]!.children[1]!] }, MODEL[1]!];
    const floors = parseSiteModel(withPoly)!;
    expect(floors).toEqual([{ ...F('1F', 'B1', 0, 3), region: { xMin: 0, yMin: 0, xMax: 4, yMax: 3 } }, F('2F', 'B1', 3, 6), F('GF', 'B2', -1, null)]);
    for (const f of floors) expect(Object.keys(f).sort()).toEqual(['building', 'floor', 'id', 'name', 'region', 'top']);
    expect(JSON.stringify(floors)).not.toMatch(/\[\[|\[0,|scs_polygon/);
  });
});

describe('UT-W602 parseSiteModel の型の違う値の全分岐', () => {
  it('null・数値・配列の要素、建物の途中で 1,000 件に達する列', () => {
    expect(() => parseSiteModel([null, 3, [1], { name: 'B', children: [null, 3, [{ scs_z_min: 1 }], { name: 'F', scs_z_min: 1 }] }])).not.toThrow();
    expect(parseSiteModel([null, 3, [1], { name: 'B', children: [null, 3, [{ scs_z_min: 1 }], { name: 'F', scs_z_min: 1 }] }])).toEqual([F('F', 'B', 1, null)]);
    const loose = Array.from({ length: 999 }, (_, i) => ({ name: `L${i}`, scs_z_min: i }));
    const r = parseSiteModel([...loose, { name: 'B', children: [{ name: 'x', scs_z_min: 0 }, { name: 'y', scs_z_min: 1 }] }, { name: 'Z', scs_z_min: 5 }])!;
    expect(r).toHaveLength(1000);
    expect(r.at(-1)).toEqual(F('x', 'B', 0, null));
    expect(parseSiteModel([...loose, { name: 'Z', scs_z_min: 5 }, { name: 'W', scs_z_min: 6 }])!.at(-1)!.name).toBe('Z');
    expect(parseSiteModel([{ name: 7, children: [{ name: 'F', scs_z_min: 0 }] }])).toEqual([F('F', '', 0, null)]);
  });
});

// ---- 階の id と区画(タイル化メッシュの階の範囲。詳細設計 §12.2.1) ----

const oneFloor = (floor: Record<string, unknown>) => parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 0, scs_z_max: 3, ...floor }] }])![0]!;

describe('UT-2415 階の区画は階の scs_polygon の頂点を囲む矩形で、頂点は数の配列と {x, y} の両方を受ける', () => {
  it('a. 数の配列 b. {x, y} c. 有限でない頂点を捨てる', () => {
    const a = [[0, 0, 3], [30, 0, 3], [30, 20, 3], [0, 20, 3]];
    expect(oneFloor({ scs_polygon: a }).region).toEqual({ xMin: 0, yMin: 0, xMax: 30, yMax: 20 });
    expect(oneFloor({ scs_polygon: [{ x: -5, y: 2 }, { x: 10, y: 2 }, { x: 10, y: 8 }] }).region).toEqual({ xMin: -5, yMin: 2, xMax: 10, yMax: 8 });
    expect(oneFloor({ scs_polygon: [...a, [NaN, 1], { x: 1e9, y: 'a' }] }).region).toEqual({ xMin: 0, yMin: 0, xMax: 30, yMax: 20 });
  });
});

describe('UT-2416 階が区画を持たなければ子の要素の頂点の全部を囲み、どちらも無い・幅か奥行きが 0 なら null', () => {
  const rooms = [{ name: 'r1', scs_polygon: [[0, 0], [5, 0], [5, 4]] }, { name: 'r2', scs_polygon: [[8, -1], [12, 3]] }];
  it('a〜d', () => {
    const parsed = parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 0, children: rooms }] }])!;
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.region).toEqual({ xMin: 0, yMin: -1, xMax: 12, yMax: 4 });
    expect(oneFloor({ children: [{ name: 'r' }] }).region).toBeNull();
    expect(oneFloor({}).region).toBeNull();
    expect(oneFloor({ scs_polygon: [[0, 0], [0, 5]] }).region).toBeNull();
    const d = parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 0, scs_polygon: [], children: rooms }] }])!;
    expect(d).toHaveLength(1);
    expect(d[0]!.region).toEqual({ xMin: 0, yMin: -1, xMax: 12, yMax: 4 });
  });
});

describe('UT-2417 1 つの階で読む区画の頂点は 100,000 個まで', () => {
  it('a. 100,000 個ちょうど b. 100,001 個', () => {
    expect(MAX_REGION_VERTICES).toBe(100_000);
    const inside = (n: number) => Array.from({ length: n }, (_, i) => [i % 2 === 0 ? 0 : 10, i % 3 === 0 ? 0 : 10]);
    const a = [{ scs_polygon: inside(50_000) }, { scs_polygon: [...inside(49_999), [500, 500]] }];
    expect(oneFloor({ children: a }).region).toEqual({ xMin: 0, yMin: 0, xMax: 500, yMax: 500 });
    const b = [{ scs_polygon: inside(50_000) }, { scs_polygon: [...inside(50_000), [500, 500]] }];
    expect(oneFloor({ children: b }).region).toEqual({ xMin: 0, yMin: 0, xMax: 10, yMax: 10 });
  });
});

describe('UT-2418 階の id は数か 200 字までの空でない文字列を文字列にし、他は null。201 字以上の階は区画も null', () => {
  const poly = [[0, 0], [4, 0], [4, 3]];
  const rect = { xMin: 0, yMin: 0, xMax: 4, yMax: 3 };
  it.each([
    ['a', 12, '12'],
    ['b', 'f-1', 'f-1'],
    ['c', 'x'.repeat(200), 'x'.repeat(200)],
    ['d', '', null],
    ['e', true, null],
    ['f', {}, null],
  ])('%s', (_, id, expected) => {
    const f = oneFloor({ id, scs_polygon: poly });
    expect(f.id).toBe(expected);
    expect(f.region).toEqual(rect);
  });
  it('g. 欠落 h. 201 字', () => {
    expect(oneFloor({ scs_polygon: poly })).toMatchObject({ id: null, region: rect });
    expect(oneFloor({ id: 'y'.repeat(201), scs_polygon: poly })).toMatchObject({ id: null, region: null });
  });
});

describe('UT-W1302 parseSiteModel の id と区画の分岐', () => {
  it('型の違う scs_polygon・頂点・children の要素、階の途中で上限に達する列', () => {
    for (const p of [null, 5, 'x', [null, 3, 'a', [[0, 0], [1, 1]], [5]], [[[[0]]]]]) {
      expect(() => oneFloor({ scs_polygon: p })).not.toThrow();
      expect(oneFloor({ scs_polygon: p }).region).toBeNull();
    }
    expect(oneFloor({ children: [null, 3, { scs_polygon: [[1, 1], [2, 2]] }] }).region).toEqual({ xMin: 1, yMin: 1, xMax: 2, yMax: 2 });
    // 受けない頂点も上限に数える。階の頂点(受けたものは無い)が上限の途中まで進んでいる。
    const own = Array.from({ length: MAX_REGION_VERTICES - 1 }, () => 'bad');
    expect(oneFloor({ scs_polygon: own, children: [{ scs_polygon: [[0, 0], [1, 1]] }] }).region).toBeNull();
    expect(oneFloor({ scs_polygon: own.slice(1), children: [{ scs_polygon: [[0, 0], [1, 1]] }, { scs_polygon: [[9, 9]] }] }).region).toEqual({ xMin: 0, yMin: 0, xMax: 1, yMax: 1 });
  });
});

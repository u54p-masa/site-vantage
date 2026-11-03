// main/site-model.ts(詳細設計 §12.2.1)。IVION の site_model の応答を階の列へ読む。
import { describe, expect, it } from 'vitest';
import { MAX_FLOORS, parseSiteModel } from '../../src/main/site-model.ts';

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

describe('UT-1044 建物の children を階として、応答の順に 4 項目で返す', () => {
  it('2 つの建物の 3 つの階', () => {
    const floors = parseSiteModel(MODEL);
    expect(floors).toEqual([
      { name: '1F', building: 'B1', floor: 0, top: 3 },
      { name: '2F', building: 'B1', floor: 3, top: 6 },
      { name: 'GF', building: 'B2', floor: -1, top: null },
    ]);
    for (const f of floors!) expect(Object.keys(f).sort()).toEqual(['building', 'floor', 'name', 'top']);
  });
});

describe('UT-1045 children の無い最上位の要素は建物の無い階で、床の無い要素と孫は読まない', () => {
  it('a〜e', () => {
    expect(parseSiteModel([{ name: 'Yard', scs_z_min: 0 }])).toEqual([{ name: 'Yard', building: null, floor: 0, top: null }]);
    expect(parseSiteModel([{ name: 'Shed', children: [], scs_z_min: 2 }])).toEqual([{ name: 'Shed', building: null, floor: 2, top: null }]);
    expect(parseSiteModel([{ name: 'B', children: [{ name: 'x', scs_z_min: '3' }, { name: 'y', scs_z_min: null }, { name: 'z' }] }])).toEqual([]);
    expect(parseSiteModel([{ name: 'B', children: [{ name: 'F', scs_z_min: 1, children: [{ name: 'room', scs_z_min: 1.5 }] }] }])).toEqual([{ name: 'F', building: 'B', floor: 1, top: null }]);
    expect(parseSiteModel([{ name: 'B', scs_z_min: -2, children: [{ name: 'F', scs_z_min: 1 }] }])).toEqual([{ name: 'F', building: 'B', floor: 1, top: null }]);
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

describe('UT-1048 type・輪郭・中心・属性・面積・体積・id は結果に影響しない', () => {
  it('目印を足しても同じ結果', () => {
    const marks = (o: Record<string, unknown>): Record<string, unknown> => ({ ...o, type: 'MARK-type', scs_polygon: ['MARK-poly'], scs_center: 'MARK-center', attributes: { a: 'MARK-attr' }, area: 'MARK-area', volume: 'MARK-volume', id: 'MARK-id' });
    const marked = MODEL.map((b) => marks({ ...b, children: b.children.map((c) => marks(c)) }));
    const floors = parseSiteModel(marked);
    expect(floors).toEqual(parseSiteModel(MODEL));
    expect(JSON.stringify(floors)).not.toContain('MARK');
  });
});

describe('UT-W602 parseSiteModel の型の違う値の全分岐', () => {
  it('null・数値・配列の要素、建物の途中で 1,000 件に達する列', () => {
    expect(() => parseSiteModel([null, 3, [1], { name: 'B', children: [null, 3, [{ scs_z_min: 1 }], { name: 'F', scs_z_min: 1 }] }])).not.toThrow();
    expect(parseSiteModel([null, 3, [1], { name: 'B', children: [null, 3, [{ scs_z_min: 1 }], { name: 'F', scs_z_min: 1 }] }])).toEqual([{ name: 'F', building: 'B', floor: 1, top: null }]);
    const loose = Array.from({ length: 999 }, (_, i) => ({ name: `L${i}`, scs_z_min: i }));
    const r = parseSiteModel([...loose, { name: 'B', children: [{ name: 'x', scs_z_min: 0 }, { name: 'y', scs_z_min: 1 }] }, { name: 'Z', scs_z_min: 5 }])!;
    expect(r).toHaveLength(1000);
    expect(r.at(-1)).toEqual({ name: 'x', building: 'B', floor: 0, top: null });
    expect(parseSiteModel([...loose, { name: 'Z', scs_z_min: 5 }, { name: 'W', scs_z_min: 6 }])!.at(-1)!.name).toBe('Z');
    expect(parseSiteModel([{ name: 7, children: [{ name: 'F', scs_z_min: 0 }] }])).toEqual([{ name: 'F', building: '', floor: 0, top: null }]);
  });
});

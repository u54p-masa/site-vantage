// reader/site-model.ts(詳細設計 §2.9・§2.23。test-unit/app-reader.yml の UT-453・UT-454、app-floor-names.yml の UT-1300)。
import { afterEach, describe, expect, it } from 'vitest';
import { parseSiteModel, parseSiteModelFloors } from '../../src/reader/site-model.ts';
import { makeSiteModel } from '../synth/viewer.ts';
import { openViewer, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

const TREE_A = makeSiteModel([
  {
    name: 'B1',
    floors: [
      { id: 2, name: '2F', zMin: 3, zMax: 6, scsGeometryHash: 22 },
      { id: 1, name: '1F', zMin: 0, zMax: 3, geometryHash: 11, scsGeometryHash: 21 },
      { id: 9, name: 'RF' },
      { id: 7, name: 'B1F', zMin: -3, zMax: 0, nested: true },
    ],
  },
]);

describe('UT-453 site_model.json を深さ優先で辿り、範囲を持つ FLOOR だけを階にし、name は階名だけで、建物が 2 つ以上なら building に建物名を持ち、階との対応に使う hash を保つ', () => {
  it('UT-453 a 階の並びと値', async () => {
    opened = await openViewer({ siteModel: TREE_A });
    expect(opened.summary.floors.map((f) => [f.id, f.name, f.zMin, f.zMax])).toEqual([
      ['7', 'B1F', -3, 0],
      ['1', '1F', 0, 3],
      ['2', '2F', 3, 6],
    ]);
    expect(opened.summary.floors.map((f) => f.building)).toEqual([null, null, null]);
    expect(opened.summary.floors[0]!.polygon).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
    // 階との対応に使う hash(要約には出さず、読み取りプロセスの中で使う)。
    expect(parseSiteModelFloors(TREE_A).map((f) => [f.floor.name, f.geometryHash, f.scsGeometryHash])).toEqual([
      ['B1F', null, null],
      ['1F', 11, 21],
      ['2F', null, 22],
    ]);
  });

  it('UT-453 b 建物が 2 つ', async () => {
    opened = await openViewer({
      siteModel: makeSiteModel([
        { name: 'B1', floors: [{ name: '1F', zMin: 0, zMax: 3 }] },
        { name: 'B2', floors: [{ name: '1F', zMin: 0.5, zMax: 4 }] },
      ]),
    });
    expect(opened.summary.floors.map((f) => [f.name, f.building])).toEqual([['1F', 'B1'], ['1F', 'B2']]);
  });

  it('UT-453 c metadata-backup/ の木を読まない', async () => {
    opened = await openViewer({ siteModel: TREE_A, backupSiteModel: makeSiteModel([{ name: 'X', floors: [{ name: 'Z', zMin: 100, zMax: 200 }] }]) });
    expect(opened.summary.floors.map((f) => f.name)).toEqual(['B1F', '1F', '2F']);
  });
});

describe('UT-454 site_model.json が無ければ階なしで警告なし、読めない・形が崩れていれば階なしで SITE_MODEL_UNREADABLE', () => {
  it('UT-454 a〜d', async () => {
    const warned: string[] = [];
    const cases: [string, string | null][] = [
      ['a', null],
      ['b', '{'],
      ['c', '[]'],
      ['d', makeSiteModel([{ name: 'B', floors: [{ name: 'F' }] }])],
    ];
    for (const [label, siteModel] of cases) {
      const o = await openViewer({ siteModel });
      try {
        expect(o.summary.floors).toEqual([]);
        expect(o.summary.panoramas.every((p) => p.floor === null)).toBe(true);
        if (o.summary.warnings.some((w) => w.code === 'SITE_MODEL_UNREADABLE')) warned.push(label);
      } finally {
        await o.dispose();
      }
    }
    expect(warned).toEqual(['b', 'c']);
  });
});

describe('UT-W121 site_model.json の形の揺れ: BOM・最上位が 1 つのオブジェクト・名前や識別子の無いノード・崩れた外周を読み、形の崩れは例外にする', () => {
  it('UT-W121 a BOM 付きで最上位が 1 つの BUILDING、名前の無い FLOOR は識別子を名前にする', () => {
    const text = '\ufeff' + JSON.stringify({ type: 'BUILDING', children: [{ type: 'FLOOR', id: 3, scs_z_min: 0, scs_z_max: 3 }] });
    expect(parseSiteModelFloors(text)).toEqual([{ floor: { id: '3', name: '3', building: null, zMin: 0, zMax: 3, polygon: [], siteMap: null }, geometryHash: null, scsGeometryHash: null }]);
  });

  it('UT-W121 b 識別子の無い建物 2 つ・同じ下端の階は来た順・外周は数の組だけ', () => {
    const tree = [
      { type: 'BUILDING', name: 'A', children: [{ type: 'FLOOR', id: 1, name: 'F1', scs_z_min: 0, scs_z_max: 3, scs_polygon: { coordinates: [[[0, 0], [1, 'x'], [2, 2], 7]] } }] },
      {
        type: 'BUILDING',
        name: 'B',
        children: [
          { type: 'FLOOR', scs_z_min: 0, scs_z_max: 2, scs_polygon: { coordinates: 'x' } },
          { type: 'FLOOR', name: 'G', scs_z_min: -1, scs_z_max: 0, scs_polygon: [] },
          { type: 'FLOOR', name: 'H', scs_z_min: 5, scs_z_max: 6, scs_polygon: { coordinates: [5] } },
        ],
      },
    ];
    expect(parseSiteModel(JSON.stringify(tree))).toEqual([
      { id: '', name: 'G', building: 'B', zMin: -1, zMax: 0, polygon: [], siteMap: null },
      { id: '1', name: 'F1', building: 'A', zMin: 0, zMax: 3, polygon: [[0, 0], [2, 2]], siteMap: null },
      { id: '', name: '', building: 'B', zMin: 0, zMax: 2, polygon: [], siteMap: null },
      { id: '', name: 'H', building: 'B', zMin: 5, zMax: 6, polygon: [], siteMap: null },
    ]);
  });

  it('UT-W121 c 形の崩れは例外、FLOOR の無い 1 つのオブジェクトは階なし', () => {
    const thrown = ['5', '"x"', JSON.stringify([{ type: 'BUILDING', children: 'x' }]), '[1]', '[[]]', '[]'].filter((t) => {
      try {
        parseSiteModel(t);
        return false;
      } catch {
        return true;
      }
    });
    expect(thrown).toEqual(['5', '"x"', JSON.stringify([{ type: 'BUILDING', children: 'x' }]), '[1]', '[[]]', '[]']);
    expect(parseSiteModel('{}')).toEqual([]);
  });
});

describe('UT-1300 読み取りプロセスは階名の前後の空白(全角を含む)を除き、空の階名は空文字のまま、文字列でない階名は識別子にする', () => {
  it('UT-1300 a〜g', () => {
    const named = (name: unknown, id?: string) => parseSiteModel(JSON.stringify([{ type: 'BUILDING', children: [{ type: 'FLOOR', id, name, scs_z_min: 0, scs_z_max: 3 }] }]))[0]!.name;
    expect([named(' 1F '), named('\u30001F\u3000'), named('\t1F\n'), named('1 F'), named(''), named(' \u3000 '), named(5, 'x')]).toEqual(['1F', '1F', '1F', '1 F', '', '', 'x']);
  });
});

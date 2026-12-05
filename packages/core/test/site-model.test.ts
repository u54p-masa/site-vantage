// site/site-model.ts(詳細設計 §1.37・§2.9。test-unit/core-site-reader.yml の UT-453・UT-454、core-floor-names.yml の UT-1300)。
// もとはアプリの test/reader/site-model.test.ts。core の関数を直接呼ぶ形に写した(断言の値は変えない)。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { parseSiteModelFloors, readSiteModel, type SiteFloor } from '../src/site/site-model.ts';
import { makeSiteBundle, makeSiteModel } from './synth/site.ts';
import { makeTempDir, type TempDir } from './synth/util.ts';

let tmp: TempDir;
beforeEach(async () => {
  tmp = await makeTempDir('be-site-model-');
});
afterEach(async () => {
  await tmp.dispose();
});

/** 合成 bundle を書いて開き、readSiteModel の結果を返す。 */
async function readFrom(options: Parameters<typeof makeSiteBundle>[0]): ReturnType<typeof readSiteModel> {
  const path = await tmp.write('site.bundle', makeSiteBundle(options).bytes);
  const bundle = await Bundle.open(path);
  try {
    return await readSiteModel(bundle);
  } finally {
    await bundle.close();
  }
}

/** 階だけ(アプリの parseSiteModel と同じ見え方)。 */
const floorsOf = (text: string): SiteFloor[] => parseSiteModelFloors(text).map((f) => f.floor);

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
  it('UT-453 a 階の並びと値', () => {
    const floors = floorsOf(TREE_A);
    expect(floors.map((f) => [f.id, f.name, f.zMin, f.zMax])).toEqual([
      ['7', 'B1F', -3, 0],
      ['1', '1F', 0, 3],
      ['2', '2F', 3, 6],
    ]);
    expect(floors.map((f) => f.building)).toEqual([null, null, null]);
    expect(floors[0]!.polygon).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
    // 階との対応に使う hash(要約には出さず、読み取りプロセスの中で使う)。
    expect(parseSiteModelFloors(TREE_A).map((f) => [f.floor.name, f.geometryHash, f.scsGeometryHash])).toEqual([
      ['B1F', null, null],
      ['1F', 11, 21],
      ['2F', null, 22],
    ]);
  });

  it('UT-453 b 建物が 2 つ', () => {
    const floors = floorsOf(
      makeSiteModel([
        { name: 'B1', floors: [{ name: '1F', zMin: 0, zMax: 3 }] },
        { name: 'B2', floors: [{ name: '1F', zMin: 0.5, zMax: 4 }] },
      ]),
    );
    expect(floors.map((f) => [f.name, f.building])).toEqual([['1F', 'B1'], ['1F', 'B2']]);
  });

  it('UT-453 c metadata-backup/ の木を読まない', async () => {
    const read = await readFrom({ siteModel: TREE_A, backupSiteModel: makeSiteModel([{ name: 'X', floors: [{ name: 'Z', zMin: 100, zMax: 200 }] }]) });
    expect(read.floors.map((f) => f.floor.name)).toEqual(['B1F', '1F', '2F']);
    expect(read.unreadable).toBeNull();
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
      const read = await readFrom({ siteModel });
      expect(read.floors).toEqual([]);
      // 警告はアプリの型で返さず、読めなかったエントリ名だけを返す(包む側が SITE_MODEL_UNREADABLE に替える)。
      if (read.unreadable !== null) {
        expect(read.unreadable).toBe('bundle_123/site_model.json');
        warned.push(label);
      }
    }
    expect(warned).toEqual(['b', 'c']);
  });
});

describe('UT-W121 site_model.json の形の揺れ: BOM・最上位が 1 つのオブジェクト・名前や識別子の無いノード・崩れた外周を読み、形の崩れは例外にする', () => {
  it('UT-W121 a BOM 付きで最上位が 1 つの BUILDING、名前の無い FLOOR は識別子を名前にする', () => {
    const text = '\uFEFF' + JSON.stringify({ type: 'BUILDING', children: [{ type: 'FLOOR', id: 3, scs_z_min: 0, scs_z_max: 3 }] });
    expect(floorsOf(text)).toEqual([{ id: '3', name: '3', building: null, zMin: 0, zMax: 3, polygon: [] }]);
    expect(parseSiteModelFloors(text).map((f) => [f.geometryHash, f.scsGeometryHash])).toEqual([[null, null]]);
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
    expect(floorsOf(JSON.stringify(tree))).toEqual([
      { id: '', name: 'G', building: 'B', zMin: -1, zMax: 0, polygon: [] },
      { id: '1', name: 'F1', building: 'A', zMin: 0, zMax: 3, polygon: [[0, 0], [2, 2]] },
      { id: '', name: '', building: 'B', zMin: 0, zMax: 2, polygon: [] },
      { id: '', name: 'H', building: 'B', zMin: 5, zMax: 6, polygon: [] },
    ]);
  });

  it('UT-W121 c 形の崩れは例外、FLOOR の無い 1 つのオブジェクトは階なし', () => {
    const thrown = ['5', '"x"', JSON.stringify([{ type: 'BUILDING', children: 'x' }]), '[1]', '[[]]', '[]'].filter((t) => {
      try {
        parseSiteModelFloors(t);
        return false;
      } catch {
        return true;
      }
    });
    expect(thrown).toEqual(['5', '"x"', JSON.stringify([{ type: 'BUILDING', children: 'x' }]), '[1]', '[[]]', '[]']);
    expect(floorsOf('{}')).toEqual([]);
  });
});

describe('UT-1300 読み取りプロセスは階名の前後の空白(全角を含む)を除き、空の階名は空文字のまま、文字列でない階名は識別子にする', () => {
  it('UT-1300 a〜g', () => {
    const named = (name: unknown, id?: string) => floorsOf(JSON.stringify([{ type: 'BUILDING', children: [{ type: 'FLOOR', id, name, scs_z_min: 0, scs_z_max: 3 }] }]))[0]!.name;
    expect([named(' 1F '), named('　1F　'), named('\t1F\n'), named('1 F'), named(''), named(' 　 '), named(5, 'x')]).toEqual(['1F', '1F', '1F', '1 F', '', '', 'x']);
  });
});

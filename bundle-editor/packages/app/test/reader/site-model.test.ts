// reader/site-model.ts(詳細設計 §2.9。test-unit/app-reader.yml の UT-453・UT-454)。
import { afterEach, describe, expect, it } from 'vitest';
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
      { id: 2, name: '2F', zMin: 3, zMax: 6 },
      { id: 1, name: '1F', zMin: 0, zMax: 3 },
      { id: 9, name: 'RF' },
      { id: 7, name: 'B1F', zMin: -3, zMax: 0, nested: true },
    ],
  },
]);

describe('UT-453 site_model.json を深さ優先で辿り、範囲を持つ FLOOR だけを階にし、建物が 2 つ以上なら「建物名 / 階名」と名付ける', () => {
  it('UT-453 a 階の並びと値', async () => {
    opened = await openViewer({ siteModel: TREE_A });
    expect(opened.summary.floors.map((f) => [f.id, f.name, f.zMin, f.zMax])).toEqual([
      ['7', 'B1F', -3, 0],
      ['1', '1F', 0, 3],
      ['2', '2F', 3, 6],
    ]);
    expect(opened.summary.floors[0]!.polygon).toEqual([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]);
  });

  it('UT-453 b 建物が 2 つ', async () => {
    opened = await openViewer({
      siteModel: makeSiteModel([
        { name: 'B1', floors: [{ name: '1F', zMin: 0, zMax: 3 }] },
        { name: 'B2', floors: [{ name: '1F', zMin: 0.5, zMax: 4 }] },
      ]),
    });
    expect(opened.summary.floors.map((f) => f.name)).toEqual(['B1 / 1F', 'B2 / 1F']);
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

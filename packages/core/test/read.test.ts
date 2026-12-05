// 読むだけの入口 @bundle-editor/core/read と階の読み手(詳細設計 §1.37。単体試験仕様 test-unit/core-edit-entry.yml の UT-2079〜UT-2081)。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as r from '../src/read.ts';
import * as bundle from '../src/bundle/bundle.ts';
import * as errors from '../src/errors.ts';
import * as nvrArchive from '../src/nvr/nvr-archive.ts';
import * as potreeCloud from '../src/potree/potree-cloud.ts';
import * as transform from '../src/bundle/transform.ts';
import * as zipReader from '../src/zip/reader.ts';
import * as mapAssets from '../src/site/map-assets.ts';
import * as quadtree from '../src/site/quadtree.ts';
import * as siteMap from '../src/site/site-map.ts';
import * as siteModel from '../src/site/site-model.ts';
import { trace } from './trace-imports.ts';

const src = join(process.cwd(), 'packages/core/src');

describe('UT-2079 読むだけの入口から値の import で辿れるモジュールは sharp を import しない', () => {
  it('UT-2079 1. 辿った禁じた指定子は 0 件で、bundle・zip・site/ の読み手を含み、書き出しの流れを含まない', () => {
    const { files, forbidden } = trace(join(src, 'read.ts'), ['sharp']);
    expect(forbidden).toEqual([]);
    for (const m of ['bundle/bundle.ts', 'zip/reader.ts', 'site/site-model.ts', 'site/site-map.ts', 'site/map-assets.ts']) expect(files.has(join(src, m)), m).toBe(true);
    expect(files.has(join(src, 'pipeline/pipeline.ts'))).toBe(false);
  });
});

describe('UT-2080 buildingName は建物が 1 つでも名前を持ち、floor.building は null のまま', () => {
  it('UT-2080 1. 建物 1 つ・階 1 つの木', () => {
    const [f] = r.parseSiteModelFloors(
      JSON.stringify([{ type: 'BUILDING', id: 1, name: 'A 棟', children: [{ type: 'FLOOR', id: 2, name: '1F', scs_z_min: 0, scs_z_max: 3 }] }]),
    );
    expect(f).toMatchObject({ buildingName: 'A 棟', floor: { building: null, id: '2', name: '1F', zMin: 0, zMax: 3 } });
  });

  it('UT-2080 2. 建物が 2 つなら各階の buildingName はそれぞれの建物の名前(floor.building も建物名になる)', () => {
    const floors = r.parseSiteModelFloors(
      JSON.stringify([
        { type: 'BUILDING', id: 1, name: 'A 棟', children: [{ type: 'FLOOR', id: 2, name: '1F', scs_z_min: 0, scs_z_max: 3 }] },
        { type: 'BUILDING', id: 3, name: 'B 棟', children: [{ type: 'FLOOR', id: 4, name: '1F', scs_z_min: 0.5, scs_z_max: 4 }] },
      ]),
    );
    expect(floors.map((f) => [f.buildingName, f.floor.building])).toEqual([['A 棟', 'A 棟'], ['B 棟', 'B 棟']]);
  });

  it('UT-2080 3. 建物の無い木(最上位が FLOOR)なら buildingName は null', () => {
    const [f] = r.parseSiteModelFloors(JSON.stringify([{ type: 'FLOOR', id: 2, name: '1F', scs_z_min: 0, scs_z_max: 3 }]));
    expect(f).toMatchObject({ buildingName: null, floor: { building: null, id: '2', name: '1F' } });
  });
});

/** §1.37 の表の値の名前と元のモジュール。 */
const EXPECTED: Record<string, Record<string, unknown>> = {
  Bundle: bundle,
  ZipReader: zipReader,
  NvrArchive: nvrArchive,
  PotreeCloud: potreeCloud,
  siteTransformOf: transform,
  toSitePose: transform,
  BundleEditorError: errors,
  ERROR_CODES: errors,
  WARNING_CODES: errors,
  parseQuadtree: quadtree,
  parseSiteModelFloors: siteModel,
  readSiteModel: siteModel,
  parseInfoXml: siteMap,
  matchInfoFloor: siteMap,
  matchInfoFloors: siteMap,
  readSiteMaps: siteMap,
  parseMapYaml: mapAssets,
  mapEntries: mapAssets,
};

describe('UT-2081 入口が出す値の名前は §1.37 の表と一致し、どれも元のモジュールと同じ参照', () => {
  it('UT-2081 1. 値の名前の並びが §1.37 の表の 18 個と一致する', () => {
    expect(Object.keys(r).sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  it('UT-2081 2. 各値が元のモジュールの値と === で等しい', () => {
    for (const [name, mod] of Object.entries(EXPECTED)) expect((r as Record<string, unknown>)[name], name).toBe(mod[name]);
  });
});

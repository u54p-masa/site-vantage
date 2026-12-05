// site/map-assets.ts(詳細設計 §1.37・§2.9。test-unit/core-site-reader.yml の UT-455)。
// もとはアプリの test/reader/map-assets.test.ts。アプリの mapAssets(MAP_UNREADABLE の警告・hasMap)は core の外なので、
// core の mapEntries・parseMapYaml で「png のバイト列と yaml の resolution・origin」「yaml が読めなければ地図なし」を断言する。
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Bundle } from '../src/bundle/bundle.ts';
import { mapEntries, parseMapYaml, type MapYaml } from '../src/site/map-assets.ts';
import { makeMapPng, makeMapYaml, makeSiteBundle } from './synth/site.ts';
import { makeTempDir, type TempDir } from './synth/util.ts';

let tmp: TempDir;
beforeEach(async () => {
  tmp = await makeTempDir('be-map-assets-');
});
afterEach(async () => {
  await tmp.dispose();
});

describe('UT-455 mapAssets は png のバイト列と yaml の resolution・origin を返し、yaml が読めなければ地図なし', () => {
  it('UT-455 a〜f', async () => {
    const yamlLines = (origin: string | null): string =>
      ['image: map.2cm.png', 'resolution: 0.02', ...(origin === null ? [] : [`origin: ${origin}`])].join('\n');
    const maps = [
      { yaml: makeMapYaml({ resolution: 0.02, origin: [-1.5, 2.25, 0] }) },
      { yaml: makeMapYaml({ resolution: 0.02, origin: [1, 2, 0.5] }) },
      { yaml: yamlLines(null) },
      { yaml: yamlLines('[1, 2]') },
      { yaml: null },
      { png: null },
    ];
    const path = await tmp.write('site.bundle', makeSiteBundle({ datasets: maps.map((map, i) => ({ folder: `m${i}`, map })) }).bytes);
    const bundle = await Bundle.open(path);
    try {
      const assets: ({ png: Buffer; yaml: MapYaml | null } | null)[] = [];
      for (const dataset of bundle.datasets) {
        const entries = mapEntries(bundle, dataset);
        assets.push(entries === null ? null : { png: await bundle.reader.readBuffer(entries.png), yaml: parseMapYaml((await bundle.reader.readBuffer(entries.yaml)).toString('utf8')) });
      }
      expect(assets).toHaveLength(6);
      expect(assets[0]!.png).toEqual(makeMapPng());
      expect(assets[0]!.yaml!.resolution).toBe(0.02);
      expect(assets[0]!.yaml!.origin).toEqual([-1.5, 2.25, 0]);
      expect(assets[1]!.yaml!.origin).toEqual([1, 2, 0.5]);
      // c・d は yaml が読めない(origin が無い・要素が 2 つ)、e・f は 2 エントリがそろわない。
      expect([assets[2]!.yaml, assets[3]!.yaml, assets[4], assets[5]]).toEqual([null, null, null, null]);
      expect(assets.map((a) => a?.yaml != null)).toEqual([true, true, false, false, false, false]);
    } finally {
      await bundle.close();
    }
  });
});

describe('UT-455 g resolution は正の有限な数だけを採り、それ以外の yaml は読めないとする', () => {
  it('UT-455 g resolution の境界', () => {
    const yaml = (r: string): string => `resolution: ${r}\norigin: [1, 2, 0]`;
    const read = ['0.02', '1e-9', '0', '-0.02', 'abc', 'Infinity'].map((r) => parseMapYaml(yaml(r))?.resolution ?? null);
    expect(read).toEqual([0.02, 1e-9, null, null, null, null]);
  });
});

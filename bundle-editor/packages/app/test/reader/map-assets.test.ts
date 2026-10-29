// reader/map-assets.ts・ReaderService の mapAssets(詳細設計 §2.9。test-unit/app-reader.yml の UT-455)。
import { afterEach, describe, expect, it } from 'vitest';
import { parseMapYaml } from '../../src/reader/map-assets.ts';
import type { MapAssets } from '../../src/shared/protocol.ts';
import { makeMapPng, makeMapYaml } from '../synth/viewer.ts';
import { openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  await opened?.dispose();
  opened = null;
});

describe('UT-455 mapAssets は png のバイト列と yaml の resolution・origin を返し、yaml が読めなければ MAP_UNREADABLE で地図なし', () => {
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
    opened = await openViewer({
      siteModel: null,
      datasets: maps.map((map, i) => ({ folder: `m${i}`, panoramas: [{ name: '00000' }], map })),
    });
    const assets: (MapAssets | null)[] = [];
    for (let i = 0; i < maps.length; i++) assets.push(await valueOf<MapAssets | null>(opened.reader.request('mapAssets', { dataset: i }, 'map').response));
    expect(Buffer.from(assets[0]!.png)).toEqual(makeMapPng());
    expect(assets[0]!.resolution).toBe(0.02);
    expect(assets[0]!.origin).toEqual([-1.5, 2.25, 0]);
    expect(assets[1]!.origin).toEqual([1, 2, 0.5]);
    expect(assets.slice(2)).toEqual([null, null, null, null]);
    expect(opened.summary.datasets.map((d) => d.hasMap)).toEqual([true, true, false, false, false, false]);
    const warned = opened.summary.warnings.filter((w) => w.code === 'MAP_UNREADABLE').map((w) => w.params['dataset']);
    expect(warned).toEqual(['m2', 'm3']);
  });
});

describe('UT-455 g resolution は正の有限な数だけを採り、それ以外の yaml は読めないとする', () => {
  it('UT-455 g resolution の境界', () => {
    const yaml = (r: string): string => `resolution: ${r}\norigin: [1, 2, 0]`;
    const read = ['0.02', '1e-9', '0', '-0.02', 'abc', 'Infinity'].map((r) => parseMapYaml(yaml(r))?.resolution ?? null);
    expect(read).toEqual([0.02, 1e-9, null, null, null, null]);
  });
});

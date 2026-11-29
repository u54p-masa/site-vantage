// 試験用の見本の bundle(詳細設計 §72.9)。core で開けて、偽の IVION の地図棟と同じ場所を指すこと。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_PANOS, MAP_TILED, mapPanoSite, panoMapSite } from '../../../e2e/fake-ivion/pano-map-site.ts';
import { SAMPLE_NAME, SAMPLE_SERIAL, makeSampleBundle } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { Bundle, mapEntries, readSiteMaps, readSiteModel } from '../../../src/main/bundle/reader/be-read.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const writeTemp = (bytes: Buffer): string => {
  const path = join(tmp(), 'sample.bundle');
  writeFileSync(path, bytes);
  return path;
};

describe('UT-9262 見本の bundle は core で開けて、階と地図が対応する', () => {
  it('開いて読む', { timeout: 120_000 }, async () => {
    const sample = await makeSampleBundle();
    const bundle = await Bundle.open(writeTemp(sample.bytes));
    try {
      expect(bundle.site).toMatchObject({ kind: 'bundle', serial: SAMPLE_SERIAL, name: SAMPLE_NAME });
      expect(bundle.datasets).toHaveLength(1);
      expect(bundle.datasets[0]!.panoramas).toHaveLength(MAP_PANOS.length);
      expect(bundle.datasets[0]!.cloud).not.toBeNull();
      expect(bundle.warnings).toEqual([]);
      const model = await readSiteModel(bundle);
      expect(model.unreadable).toBeNull();
      const maps = await readSiteMaps(bundle, model.floors);
      expect(model.floors).toHaveLength(1);
      expect(maps.unreadable).toEqual([]);
      expect(maps.maps[0]).toMatchObject({ tileSize: MAP_TILED.sizeM, tileSizePx: MAP_TILED.tilePx, depth: MAP_TILED.depth, quadtree: MAP_TILED.quadtree });
      expect(mapEntries(bundle, bundle.datasets[0]!)).not.toBeNull();
      // パノラマの位置はサイト座標で、偽の IVION の images の scs_location と同じ。向きは scs_orientation と(符号を除いて)同じ。
      const site = await panoMapSite();
      const tiled = site.tiledMaps![0]!;
      expect(maps.maps[0]!.offset).toEqual([tiled.center[0], tiled.center[1]]);
      for (const [i, def] of MAP_PANOS.entries()) {
        const pano = bundle.datasets[0]!.panoramas[i]!;
        expect(pano.index).toBe(def.number);
        expect(pano.sitePosition).toEqual(mapPanoSite(def.number));
        const expected = site.panoramas!.find((p) => p.number === def.number)!.pose.scs_orientation!;
        const dot = pano.siteQuaternion.reduce((s, v, k) => s + v * expected[k]!, 0);
        expect(Math.abs(dot)).toBeCloseTo(1, 9);
        // .nvr は偽の IVION が配るのと同じバイト列。
        expect(sample.files.get(pano.nvrEntry!.name)).toEqual(site.panoramas!.find((p) => p.number === def.number)!.bytes);
      }
    } finally {
      await bundle.close();
    }
  });

  it('nvd は bundle_<serial>.json と bundle_<serial>/ を入れず、omit は名前の一致するエントリを入れない', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleBundle({ nvd: true });
    expect([...nvd.files.keys()].some((n) => n.startsWith('bundle_'))).toBe(false);
    const opened = await Bundle.open(writeTemp(nvd.bytes));
    try {
      expect(opened.site.kind).toBe('nvd');
    } finally {
      await opened.close();
    }
    const omitted = await makeSampleBundle({ serial: 'other-1', omit: [`${nvd.datasetFolder}/maps/map.2cm.png`] });
    expect(omitted.serial).toBe('other-1');
    expect(omitted.files.has(`${nvd.datasetFolder}/maps/map.2cm.png`)).toBe(false);
    expect(omitted.files.has('bundle_other-1.json')).toBe(true);
  });
});

// bundle の要約 → IVION と同じ形の本文(詳細設計 §72.5.2)。見本の bundle を BundleReader で実際に開いた要約から作り、今の読み手で解く。
import { beforeAll, describe, expect, it } from 'vitest';
import type { SiteDef } from '../../../e2e/fake-ivion/catalog.ts';
import { MAP_PANOS, MAP_TILED, mapPanoSite, panoMapSite } from '../../../e2e/fake-ivion/pano-map-site.ts';
import { type SampleBundle, makeSampleBundle } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { parseImageRow } from '../../../src/main/ai/pano-source.ts';
import { BUNDLE_SITE_ID, IMAGE_ID_STRIDE, buildBundleRows, datasetIdOf } from '../../../src/main/bundle/bundle-rows.ts';
import { BundleReaderClient } from '../../../src/main/bundle/reader-client.ts';
import type { BundleSummary, BundleSummaryPano } from '../../../src/main/bundle/reader-protocol.ts';
import { BUNDLE_WORK_LIMIT_BYTES } from '../../../src/main/bundle/reader/work-store.ts';
import { isPanoPath } from '../../../src/main/cache/pin-job.ts';
import { parseSiteModel } from '../../../src/main/site-model.ts';
import { parseTiledMaps, tiledMapPrefix } from '../../../src/main/viewer/tiled-map.ts';
import { useTmp } from '../helpers.ts';
import { ReaderBackedChild, placeSample } from './reader-harness.ts';

const tmp = useTmp();
let sample: SampleBundle;
let site: SiteDef;
let summary: BundleSummary;

/** 見本を開いた要約(1 度だけ。開いた読み手は閉じ、後始末が済むのを待つ)。 */
beforeAll(async () => {
  sample = await makeSampleBundle();
  site = await panoMapSite();
  const where = placeSample(tmp(), sample);
  const child = new ReaderBackedChild();
  const client = new BundleReaderClient(child, () => undefined);
  summary = await client.open(where.path, where.workRoot, BUNDLE_WORK_LIMIT_BYTES);
  client.close();
  await child.closed;
}, 120_000);

const json = (body: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(body));

describe('UT-9281 images の本文を今の読み手が全部の行について解け、位置が偽の IVION と一致する', () => {
  it('parseImageRow が全部の行を解き、id・dataset_id・位置・床が合う', () => {
    const rows = buildBundleRows(summary);
    const body = json(rows.imagesBody) as unknown[];
    expect(body).toHaveLength(MAP_PANOS.length);
    const images = body.map((r) => parseImageRow(r));
    expect(images.every((i) => i !== null)).toBe(true);
    for (const [i, image] of images.entries()) {
      const number = MAP_PANOS[i]!.number;
      const pose = site.panoramas!.find((p) => p.number === number)!.pose;
      expect(image!.imageId).toBe(datasetIdOf(0) * IMAGE_ID_STRIDE + number);
      expect(image!.datasetId).toBe(datasetIdOf(0));
      expect(image!.storagePath).toBe(`d0/pano/${number}.nvr`);
      expect(image!.position).toEqual(mapPanoSite(number));
      expect(image!.position).toEqual([...pose.scs_location]);
      expect(image!.quaternion[0]).toBeCloseTo(pose.scs_orientation[0], 9);
      expect(image!.quaternion[3]).toBeCloseTo(pose.scs_orientation[3], 9);
      expect(image!.hidden).toBe(false);
      expect(image!.floorZ).toBe(pose.scs_floor_location![2]);
    }
  });
});

describe('UT-9282 tiled_maps の本文を parseTiledMaps が解け、偽の IVION の同じ地図と一致する', () => {
  it('1 行で、center の xy・yaw・sizeM・tilePx・depth・quadtree が合い、floorId が site_model の階の id', () => {
    const rows = buildBundleRows(summary);
    const maps = parseTiledMaps(rows.tiledMapsBody, BUNDLE_SITE_ID);
    expect(maps).toHaveLength(1);
    const map = maps[0]!;
    const ivion = site.tiledMaps![0]!;
    // 偽の IVION の行(server.ts の tiled_maps)を同じ読み手に通した値。
    const half = (ivion.yawDeg * Math.PI) / 360;
    const ivionRow = parseTiledMaps(new TextEncoder().encode(JSON.stringify([{ id: ivion.id, scs_location: [...ivion.center], scs_orientation: [Math.cos(half), 0, 0, Math.sin(half)], storage_file_path: `${BUNDLE_SITE_ID}/a/b/${MAP_TILED.file.replaceAll('/', '-')}`, type: 'TILED_PYRAMID', map_size_m: ivion.sizeM, tile_size_px: ivion.tilePx, max_depth: ivion.depth, quadtree: ivion.quadtree, outdoor: false, floor_id: ivion.floorId }])), BUNDLE_SITE_ID)[0]!;
    expect(map.center.slice(0, 2)).toEqual(ivionRow.center.slice(0, 2));
    expect(map.yaw).toBeCloseTo(ivionRow.yaw, 12);
    expect(map.sizeM).toBe(MAP_TILED.sizeM);
    expect(map.sizeM).toBe(ivionRow.sizeM);
    expect(map.tilePx).toBe(MAP_TILED.tilePx);
    expect(map.depth).toBe(MAP_TILED.depth);
    expect(map.quadtree).toBe(MAP_TILED.quadtree);
    expect(map.nodeCount).toBe(ivionRow.nodeCount);
    expect(map.floorId).toBe(ivionRow.floorId);
    // z は階の床(zMin)。偽の IVION の z(部屋の床 0)とは違う(§72.5.2。center の z はどこも読まない)。
    expect(map.center[2]).toBe(summary.floors[0]!.zMin);
    const floors = parseSiteModel(json(rows.siteModelBody))!;
    expect(map.floorId).toBe(floors[0]!.id);
  });

  it('向きは orientation の半角の四元数で、yaw に戻る', () => {
    const s = withMap(0.7);
    const map = parseTiledMaps(buildBundleRows(s).tiledMapsBody, BUNDLE_SITE_ID)[0]!;
    expect(map.yaw).toBeCloseTo(0.7, 12);
  });
});

describe('UT-9283 site_model の本文を parseSiteModel が解ける', () => {
  it('階が 1 件で、floor・top・id・building・name・区画が見本の値', () => {
    const floors = parseSiteModel(json(buildBundleRows(summary).siteModelBody))!;
    expect(floors).toHaveLength(1);
    expect(floors[0]).toEqual({ name: '1F', building: 'Building', floor: -0.5, top: 3.5, id: String(MAP_TILED.floorId), region: { xMin: 50, yMin: 60, xMax: 62, yMax: 68 } });
  });

  it('建物ごとにまとめ、building が null の階は最上位に置く', () => {
    const floor = (id: string, building: string | null) => ({ id, name: id, building, zMin: 0, zMax: 1, polygon: [] });
    const s: BundleSummary = { ...EMPTY, floors: [floor('a', 'A'), floor('x', null), floor('b', 'A'), floor('c', 'C')] };
    const floors = parseSiteModel(json(buildBundleRows(s).siteModelBody))!;
    expect(floors.map((f) => [f.id, f.building])).toEqual([
      ['a', 'A'],
      ['b', 'A'],
      ['x', null],
      ['c', 'C'],
    ]);
  });
});

const EMPTY: BundleSummary = { serial: 's', name: 'n', datasets: [], floors: [], tiledMaps: [], warnings: [] };
const PANO: BundleSummaryPano = { index: 1, size: 10, position: [1, 2, 3], quaternion: [1, 0, 0, 0], hidden: false, floor: null };
const TRANSFORM = { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 };

/** 階 1 つと地図 1 つの要約。 */
function withMap(orientation: number, floorId = 'f1'): BundleSummary {
  return {
    ...EMPTY,
    floors: [{ id: floorId, name: '1F', building: null, zMin: 0, zMax: 3, polygon: [] }],
    tiledMaps: [{ floor: 0, offset: [5, 6], orientation, tileSize: 16, tileSizePx: 256, depth: 2, quadtree: 'fffff', size: 100 }],
  };
}

describe('UT-9284 行にしないもの', () => {
  it('.nvr の無いパノラマと、index が IMAGE_ID_STRIDE 以上のパノラマは行にならない', () => {
    const s: BundleSummary = {
      ...EMPTY,
      datasets: [{ name: 'd', siteTransform: TRANSFORM, cloud: null, gridmap: null, panoramas: [{ ...PANO, index: 1, size: null }, { ...PANO, index: IMAGE_ID_STRIDE }, { ...PANO, index: IMAGE_ID_STRIDE - 1 }, { ...PANO, index: 7, floor: [1, 2, 0] }] }],
    };
    const rows = buildBundleRows(s);
    const body = json(rows.imagesBody) as Record<string, unknown>[];
    expect(body.map((r) => r['id'])).toEqual([IMAGE_ID_STRIDE + IMAGE_ID_STRIDE - 1, IMAGE_ID_STRIDE + 7]);
    // floor が null の行は scs_floor_location を置かない。
    expect('scs_floor_location' in body[0]!).toBe(false);
    expect(body[1]!['scs_floor_location']).toEqual([1, 2, 0]);
    expect([...rows.panoByPath.entries()]).toEqual([
      [`d0/pano/${IMAGE_ID_STRIDE - 1}.nvr`, { dataset: 0, pano: 2 }],
      ['d0/pano/7.nvr', { dataset: 0, pano: 3 }],
    ]);
  });

  it('階の id が空の地図は行にならない', () => {
    const rows = buildBundleRows(withMap(0, ''));
    expect(json(rows.tiledMapsBody)).toEqual([]);
    expect(rows.mapByPath.size).toBe(0);
  });

  it('点群の無いデータセットは streamable が false(notPotree2)、在れば true。ID は位置 + 1、label は name', () => {
    const cloud = { metadata: new Uint8Array(), hierarchySize: 1, octreeSize: 1, ready: true };
    const s: BundleSummary = {
      ...EMPTY,
      datasets: [
        { name: 'a', siteTransform: TRANSFORM, cloud: null, gridmap: null, panoramas: [] },
        { name: 'b', siteTransform: TRANSFORM, cloud, gridmap: null, panoramas: [] },
      ],
    };
    expect(buildBundleRows(s).datasets).toEqual([
      { id: 1, label: 'a', streamable: false, reason: 'notPotree2' },
      { id: 2, label: 'b', streamable: true },
    ]);
  });
});

describe('UT-9285 panoByPath と mapByPath の鍵は今の読み手のパスの検査を通る', () => {
  it('isPanoPath・tiledMapPrefix を通り、行の storage_file_path と同じ', () => {
    const rows = buildBundleRows(summary);
    expect(rows.panoByPath.size).toBe(MAP_PANOS.length);
    for (const [path, ref] of rows.panoByPath) {
      expect(isPanoPath(path)).toBe(true);
      expect(summary.datasets[ref.dataset]!.panoramas[ref.pano]!.size).not.toBeNull();
    }
    expect((json(rows.imagesBody) as Record<string, unknown>[]).map((r) => r['storage_file_path'])).toEqual([...rows.panoByPath.keys()]);
    expect([...rows.mapByPath.entries()]).toEqual([[`${BUNDLE_SITE_ID}/maps/b/0.nvr`, 0]]);
    for (const path of rows.mapByPath.keys()) expect(tiledMapPrefix(path, BUNDLE_SITE_ID)).not.toBeNull();
    expect((json(rows.tiledMapsBody) as Record<string, unknown>[]).map((r) => r['storage_file_path'])).toEqual([...rows.mapByPath.keys()]);
  });
});

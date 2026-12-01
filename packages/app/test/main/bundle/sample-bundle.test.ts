// 試験用の見本の bundle と NVD(詳細設計 §72.9・§74.6・§75.1)。core で開けて、偽の IVION の地図棟と同じ場所を指すこと。
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_PANOS, MAP_SHIFT, MAP_TILED, ROOM, mapPanoSite, panoMapSite } from '../../../e2e/fake-ivion/pano-map-site.ts';
import { SAMPLE_DATASET_FOLDER, SAMPLE_NAME, SAMPLE_NVD_FOLDER, SAMPLE_NVD_NAME, SAMPLE_NVD_UUID, SAMPLE_OVERLAP_FOLDER, SAMPLE_SERIAL, makeSampleBundle, makeSampleNvd } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { Bundle, PotreeCloud, decodeNode, mapEntries, readSiteMaps, readSiteModel } from '../../../src/main/bundle/reader/be-read.ts';
import { OverlapEngine, siteBoxOf, type OverlapDataset, type OverlapUpdate } from '../../../src/main/bundle/reader/overlap-engine.ts';
import { OVERLAP_MARK, planOverlapGrid } from '../../../src/shared/overlap-grid.ts';
import { WinnerTable } from '../../../src/shared/overlap-table.ts';
import { overlapPointMarks } from '../../../src/renderer/view/cloud-overlap.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const writeTemp = (bytes: Buffer): string => {
  const path = join(tmp(), 'sample.bundle');
  writeFileSync(path, bytes);
  return path;
};

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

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

  it('omit は名前の一致するエントリを入れない', { timeout: 120_000 }, async () => {
    const omitted = await makeSampleBundle({ serial: 'other-1', omit: [`${SAMPLE_DATASET_FOLDER}/maps/map.2cm.png`] });
    expect(omitted.serial).toBe('other-1');
    expect(omitted.files.has(`${SAMPLE_DATASET_FOLDER}/maps/map.2cm.png`)).toBe(false);
    expect(omitted.files.has('bundle_other-1.json')).toBe(true);
  });
});

describe('UT-9795 見本の NVD は core で NVD として開けて、データセット 1 つにパノラマ 3 枚と点群を持ち、bundle にしか無いものを持たない(詳細設計 §75.1)', () => {
  it('開いて読む。gridmap はあるときだけ', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    expect(nvd).toMatchObject({ serial: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME, datasetFolder: SAMPLE_NVD_FOLDER });
    const names = [...nvd.files.keys()];
    expect(names.every((n) => n.startsWith(`${SAMPLE_NVD_FOLDER}/`))).toBe(true);
    expect(names.some((n) => n.startsWith('bundle_'))).toBe(false);
    expect(names.some((n) => n.endsWith('/alignment.json') || n.endsWith('/panorama_visibility.json') || n.includes('/maps/'))).toBe(false);
    const opened = await Bundle.open(writeTemp(nvd.bytes));
    try {
      expect(opened.site).toMatchObject({ kind: 'nvd', serial: SAMPLE_NVD_UUID, name: SAMPLE_NVD_NAME });
      expect(opened.datasets).toHaveLength(1);
      expect(opened.datasets[0]!.folder).toBe(SAMPLE_NVD_FOLDER);
      expect(opened.datasets[0]!.panoramas).toHaveLength(MAP_PANOS.length);
      expect(opened.datasets[0]!.cloud).not.toBeNull();
      expect(opened.warnings).toEqual([]);
      expect(mapEntries(opened, opened.datasets[0]!)).toBeNull();
    } finally {
      await opened.close();
    }
    const withMap = await makeSampleNvd({ gridmap: true });
    expect(withMap.files.has(`${SAMPLE_NVD_FOLDER}/maps/map.2cm.png`)).toBe(true);
    expect(withMap.files.has(`${SAMPLE_NVD_FOLDER}/maps/map.2cm.yaml`)).toBe(true);
    const openedWithMap = await Bundle.open(writeTemp(withMap.bytes));
    try {
      expect(openedWithMap.site.kind).toBe('nvd');
      expect(openedWithMap.warnings).toEqual([]);
      expect(mapEntries(openedWithMap, openedWithMap.datasets[0]!)).not.toBeNull();
    } finally {
      await openedWithMap.close();
    }
  });
});

describe('UT-9794 重なりの見本の bundle は 2 つ目のデータセットが点群だけで、2 つの点群を数えると 2 つ目の壁の点が負ける', () => {
  it('開いて数え、点ごとの印を求める', { timeout: 120_000 }, async () => {
    const sample = await makeSampleBundle({ overlap: true });
    const bundle = await Bundle.open(writeTemp(sample.bytes));
    const clouds: PotreeCloud[] = [];
    try {
      expect(bundle.datasets).toHaveLength(2);
      expect(bundle.datasets[0]!.panoramas).toHaveLength(MAP_PANOS.length);
      expect(bundle.datasets[1]!.panoramas).toHaveLength(0);
      expect(bundle.datasets[1]!.cloud).not.toBeNull();
      expect(bundle.warnings).toEqual([]);
      const model = await readSiteModel(bundle);
      // 読み取りプロセスと同じ材料: 点群の 3 つのファイル、平行移動だけの site_transform、要約の階で格子を作る(詳細設計 §74.2.2)。
      const positions: Float64Array[] = [];
      const datasets: OverlapDataset[] = [];
      for (const [position, folder] of [SAMPLE_DATASET_FOLDER, SAMPLE_OVERLAP_FOLDER].entries()) {
        const octreePath = join(tmp(), `${folder}.octree.bin`);
        writeFileSync(octreePath, sample.files.get(`${folder}/cloud/octree.bin`)!);
        const metadataText = sample.files.get(`${folder}/cloud/metadata.json`)!.toString('utf8');
        const cloud = await PotreeCloud.open(metadataText, sample.files.get(`${folder}/cloud/hierarchy.bin`)!, octreePath);
        clouds.push(cloud);
        const read = async (name: string): Promise<Float64Array> => {
          const node = cloud.node(name);
          const ints = decodeNode(await cloud.readDecompressed(node), cloud.metadata.attributes, node.pointCount, name).positions;
          const [sx, sy, sz] = cloud.metadata.scale;
          const [ox, oy, oz] = cloud.metadata.offset;
          const out = new Float64Array(ints.length);
          for (let i = 0; i < ints.length; i += 3) [out[i], out[i + 1], out[i + 2]] = [ints[i]! * sx + ox, ints[i + 1]! * sy + oy, ints[i + 2]! * sz + oz];
          return out;
        };
        const all = await Promise.all(cloud.nodes.map((n) => read(n.name)));
        positions.push(Float64Array.from(all.flatMap((a) => [...a])));
        const bb = (JSON.parse(metadataText) as { boundingBox: { min: [number, number, number]; max: [number, number, number] } }).boundingBox;
        datasets.push({ position, rotation: IDENTITY, translation: [...MAP_SHIFT], box: bb, nodes: cloud.nodes.map((n) => ({ name: n.name, points: n.pointCount })), readPositions: read });
      }
      const floors = model.floors.map((f) => ({ zMin: f.floor.zMin, zMax: f.floor.zMax, polygon: f.floor.polygon }));
      const grid = planOverlapGrid(
        datasets.map((d) => siteBoxOf(d.box, d.rotation, d.translation)),
        undefined,
        floors,
      )!;
      const updates: OverlapUpdate[] = [];
      const engine = new OverlapEngine({
        grid,
        source: { fileName: 'sample.bundle', size: sample.bytes.length, serial: sample.serial },
        datasets,
        cachePath: null,
        send: (u) => updates.push(u),
        readFile: async () => {
          throw new Error('無い');
        },
        writeFile: async () => undefined,
      });
      await engine.run();
      const last = updates.at(-1)!;
      expect(last.counting).toBe(false);
      expect(last.percent).toBe(100);
      const winners = updates.filter((u) => u.winners !== null).at(-1)!.winners!;
      expect(winners.size).toBeGreaterThan(0);
      // レンダラと同じく wire から作り直した表で、点ごとの印を求める(§74.4.1)。
      const judge = { generation: 1, grid: last.grid, table: new WinnerTable(winners.wire) };
      const matrix = [1, 0, 0, MAP_SHIFT[0], 0, 1, 0, MAP_SHIFT[1], 0, 0, 1, MAP_SHIFT[2]] as const;
      const count = (marks: Uint8Array | null, mark: number): number => (marks ?? new Uint8Array()).reduce((n: number, m: number) => n + (m === mark ? 1 : 0), 0);
      const first = overlapPointMarks(judge, 1, matrix, positions[0]!, [0, 0, 0]);
      const second = overlapPointMarks(judge, 2, matrix, positions[1]!, [0, 0, 0]);
      expect(count(first, OVERLAP_MARK.drop)).toBe(0);
      expect(count(first, OVERLAP_MARK.winner)).toBeGreaterThan(0);
      expect(count(second, OVERLAP_MARK.winner)).toBe(0);
      // 2 つ目の負けの点は壁の四角柱の点だけ(床の内側は四角柱 1 本に 1 点で、勝ちの無い升)。格子は箱の外接箱の上の端を含まないので、
      // +x(x = 12)・+y(y = 8)の壁は格子の外で印が付かず(bundle-editor と同じ)、−x・−y の壁の四角柱の点(壁の点と、その下の床の点)が全部負ける。
      const p2 = positions[1]!;
      const near = (v: number, to: number): boolean => Math.abs(v - to) < 0.025;
      const lowWall = (i: number): boolean => !near(p2[i * 3]!, ROOM.x) && !near(p2[i * 3 + 1]!, ROOM.y) && (near(p2[i * 3]!, 0) || near(p2[i * 3 + 1]!, 0));
      const dropped = [...second!.keys()].filter((i) => second![i] === OVERLAP_MARK.drop);
      const wall = [...second!.keys()].filter(lowWall);
      expect(wall.length).toBeGreaterThan(0);
      expect(dropped).toEqual(wall);
    } finally {
      for (const c of clouds) await c.close();
      await bundle.close();
    }
  });
});

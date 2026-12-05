// bundle 用のサイトの読み込み(詳細設計 §72.5.3)。見本の bundle と本物の BundleReader を、偽の ReaderChild で BundleReaderClient につなぐ。
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MAP_PANOS, MAP_TILED } from '../../../e2e/fake-ivion/pano-map-site.ts';
import { SAMPLE_SERIAL, type SampleBundle, makeSampleBundle } from '../../../e2e/fake-ivion/sample-bundle.ts';
import { fetchNvr, listPanoramas } from '../../../src/main/ai/pano-source.ts';
import { BUNDLE_SITE_ID } from '../../../src/main/bundle/bundle-rows.ts';
import { BundleSession, GRIDMAP_PATH, bundleVersionSeed } from '../../../src/main/bundle/bundle-session.ts';
import { CloudVersions, cloudVersionsFile } from '../../../src/main/ai/cloud-version.ts';
import { BundleReaderClient, type ExtractEvent } from '../../../src/main/bundle/reader-client.ts';
import type { BundleSummary } from '../../../src/main/bundle/reader-protocol.ts';
import type { BundleReaderDeps } from '../../../src/main/bundle/reader/bundle-reader.ts';
import { BUNDLE_WORK_LIMIT_BYTES } from '../../../src/main/bundle/reader/work-store.ts';
import { parseCloudMetadata } from '../../../src/main/dataset-compat.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { ReadGate } from '../../../src/main/node-fetcher.ts';
import type { ByteSink } from '../../../src/main/site-session.ts';
import { gridmapYamlPath, onlineGridmapReader } from '../../../src/main/viewer/gridmap.ts';
import { fetchTiledEntry, readTiledIndex, readTiledMapList, splitTiledMap } from '../../../src/main/viewer/tiled-map.ts';
import { BUNDLE_CAPABILITIES } from '../../../src/shared/bridge-api.ts';
import { readHierarchyChunk } from '../../../src/shared/potree-hierarchy.ts';
import { useTmp } from '../helpers.ts';
import { ReaderBackedChild, placeSample, stallExtract } from './reader-harness.ts';

const tmp = useTmp();
let sample: SampleBundle;
beforeAll(async () => {
  sample = await makeSampleBundle();
}, 120_000);

const file = (name: string): Buffer => sample.files.get(`${sample.datasetFolder}/${name}`)!;
const T = { timeout: 30_000 };
const signal = (): AbortSignal => new AbortController().signal;

/** 試験の終わりに閉じて、読み取りの側の後始末(closed)を待つもの。 */
let cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

type Where = ReturnType<typeof placeSample>;

interface Opened {
  readonly session: BundleSession;
  readonly child: ReaderBackedChild;
  readonly summary: BundleSummary;
  readonly gate: ReadGate;
}

/** 見本を開いて BundleSession を作る。where を渡せば同じファイルを同じ作業フォルダで開き直す。release は閉じた後に止めた解凍を放す。 */
async function openSession(opts: { readonly deps?: BundleReaderDeps; readonly where?: Where; readonly release?: () => void; readonly onDecompressed?: () => void; readonly versionSeed?: string | null } = {}): Promise<Opened & { readonly where: Where }> {
  const where = opts.where ?? placeSample(tmp(), sample);
  const child = new ReaderBackedChild(opts.deps);
  let session: BundleSession | null = null;
  // 要約が届いてからセッションを作るまでに来た通知は、作った後に渡す。
  const early: ExtractEvent[] = [];
  const client = new BundleReaderClient(
    child,
    (e) => (session === null ? early.push(e) : session.noteExtract(e)),
    () => session?.noteReaderExit(),
  );
  cleanups.push(async () => {
    if (session !== null) session.close();
    else client.close();
    opts.release?.();
    await child.closed;
  });
  const summary = await client.open(where.path, where.workRoot, BUNDLE_WORK_LIMIT_BYTES);
  const gate = new ReadGate();
  const s = new BundleSession({ handle: 7, summary, reader: client, gate, ...(opts.onDecompressed === undefined ? {} : { onDecompressed: opts.onDecompressed }), ...(opts.versionSeed === undefined ? {} : { versionSeed: opts.versionSeed }) });
  session = s;
  for (const e of early) s.noteExtract(e);
  return { session: s, child, summary, gate, where };
}

const kindOf = async (p: Promise<unknown>): Promise<string> => {
  const e = await p.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(e instanceof IvionError)) throw new Error(`IvionError でない: ${String(e)}`);
  return e.kind;
};

/** 受けたものを繋げる受け手。 */
function collect(): ByteSink & { bytes(): Buffer } {
  let chunks: Uint8Array[] = [];
  return {
    async write(chunk) {
      chunks.push(chunk);
    },
    async reset() {
      chunks = [];
    },
    bytes: () => Buffer.concat(chunks),
  };
}

const hierarchyRequest = (size: number, requestId: number) => ({ handle: 7, datasetId: 1, layer: 'cloud' as const, offset: 0, size, requestId });

describe('UT-9290 listDatasets は 1 件。openDataset は解凍が済んでから返り、metadata と matrix が見本の値', () => {
  it('解凍の done の後に返る', T, async () => {
    const { session, child, summary } = await openSession();
    expect(session.siteId).toBe(BUNDLE_SITE_ID);
    expect(session.capabilities).toBe(BUNDLE_CAPABILITIES);
    expect(session.handle).toBe(7);
    expect(await session.listDatasets()).toEqual([{ id: 1, label: 'map-room', streamable: true }]);
    expect(session.datasetViews()).toEqual([{ id: 1, label: 'map-room', streamable: true }]);
    expect(summary.datasets[0]!.cloud!.ready).toBe(false);
    let doneBefore: boolean | null = null;
    const opened = await session.openDataset(1).then((v) => {
      doneBefore = child.received.some((m) => m.t === 'extract' && m.state === 'done');
      return v;
    });
    expect(doneBefore).toBe(true);
    const metadata = parseCloudMetadata(JSON.parse(file('cloud/metadata.json').toString('utf8')));
    expect(opened.metadata.points).toBe(metadata.points);
    expect(opened.metadata).toEqual(metadata);
    expect(opened.contentBox).toEqual(metadata.boundingBox);
    expect(opened.visibility).toBeNull();
    expect(opened.matrix).toEqual([1, 0, 0, 50, 0, 1, 0, 60, 0, 0, 1, 0]);
    expect(session.datasetVersionOf(1)).toBeNull();
  });

  it('解凍済み(ready)の要約なら通知を待たずに返る。知らない ID は invalidArgument', T, async () => {
    const first = await openSession();
    await first.session.openDataset(1);
    first.session.close();
    await first.child.closed;
    const again = await openSession({ where: first.where });
    expect(again.summary.datasets[0]!.cloud!.ready).toBe(true);
    expect((await again.session.openDataset(1)).matrix).toEqual([1, 0, 0, 50, 0, 1, 0, 60, 0, 0, 1, 0]);
    expect(again.child.received.some((m) => m.t === 'extract')).toBe(false);
    expect(await kindOf(again.session.openDataset(2))).toBe('invalidArgument');
    expect(await kindOf(again.session.openDataset(0))).toBe('invalidArgument');
  });
});

describe('UT-9874 点群の metadata.json の probe・fetchTo は要約の中身を返す(点群の版の求めが読む。詳細設計 §72.10.5)', () => {
  it('大きさ・範囲の読み・外の範囲(invalid)・点群の無いデータセット(notFound)', async () => {
    const { session } = await openSession();
    const metadata = file('cloud/metadata.json');
    const ref = { prefixPath: 'cloud/metadata.json' };
    expect(await session.probe(1, ref)).toEqual({ size: metadata.length, etag: null });
    const whole = collect();
    const got = await session.fetchTo(1, ref, 0, metadata.length, whole, signal());
    expect(whole.bytes()).toEqual(metadata);
    expect(got).toEqual({ length: metadata.length, sha256: createHash('sha256').update(metadata).digest('hex'), etag: null, total: metadata.length });
    const part = collect();
    await session.fetchTo(1, ref, 2, 5, part, signal());
    expect(part.bytes()).toEqual(metadata.subarray(2, 7));
    expect(await kindOf(session.fetchTo(1, ref, 0, metadata.length + 1, collect(), signal()))).toBe('invalid');
    expect(await kindOf(session.probe(2, ref))).toBe('notFound');
  }, T.timeout);
});

describe('UT-9290(続き)点群の無いデータセット', () => {
  it('openDataset と点群の読みは invalidArgument、グリッドマップも無い。close は読み取りプロセスを 1 度だけ閉じる', async () => {
    const reader = { read: vi.fn(), close: vi.fn(), topView: vi.fn() };
    const transform = { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 };
    const summary: BundleSummary = { kind: 'bundle', serial: 's', datasets: [{ name: 'a', folder: 'a', panoramaFormat: 'equirect', siteTransform: transform, cloud: null, panoramas: [], gridmap: null, topView: false }], floors: [], tiledMaps: [], warnings: [] };
    const session = new BundleSession({ handle: 1, summary, reader, gate: new ReadGate() });
    expect(session.datasetViews()).toEqual([{ id: 1, label: 'a', streamable: false, reason: 'notPotree2' }]);
    expect(await kindOf(session.openDataset(1))).toBe('invalidArgument');
    expect(await kindOf(session.readHierarchy(hierarchyRequest(22, 1)))).toBe('invalidArgument');
    expect(await kindOf(session.probe(1, { layer: 'cloud', file: 'hierarchy' }))).toBe('notFound');
    expect(session.gridmapPath(1)).toBeNull();
    expect(reader.read).not.toHaveBeenCalled();
    session.close();
    session.close();
    expect(reader.close).toHaveBeenCalledTimes(1);
  });
});

describe('UT-9291readHierarchy・readNode は点群のファイルの範囲を返す', () => {
  it('階層は hierarchy.bin の同じ範囲、ノードは octree.bin の範囲を解凍した値', T, async () => {
    const onDecompressed = vi.fn();
    const { session, gate } = await openSession({ onDecompressed });
    const opened = await session.openDataset(1);
    const size = opened.metadata.firstChunkSize;
    const root = await session.readHierarchy(hierarchyRequest(size, 1));
    expect(Buffer.from(root)).toEqual(file('cloud/hierarchy.bin').subarray(0, size));
    const node = readHierarchyChunk(root, 'r', false).nodes.find((n) => n.size !== null && n.size > 0)!;
    const compressed = file('cloud/octree.bin').subarray(node.offset!, node.offset! + node.size!);
    const expected = brotliDecompressSync(compressed);
    const out = await session.readNode({ ...hierarchyRequest(node.size!, 2), offset: node.offset!, expectedBytes: expected.byteLength });
    expect(Buffer.from(out)).toEqual(expected);
    expect(onDecompressed).toHaveBeenCalledTimes(1);
    expect(gate.active).toBe(0);
    expect(await kindOf(session.readHierarchy({ ...hierarchyRequest(size, 3), layer: 'visibility' }))).toBe('invalidArgument');
    expect(await kindOf(session.readNode({ ...hierarchyRequest(size, 4), layer: 'visibility', expectedBytes: 1 }))).toBe('invalidArgument');
    expect(await kindOf(session.readHierarchy({ ...hierarchyRequest(size, 5), datasetId: 9 }))).toBe('invalidArgument');
  });

  it('cancel で切った読みは aborted', T, async () => {
    const { session } = await openSession();
    await session.openDataset(1);
    const reading = session.readHierarchy(hierarchyRequest(22, 11));
    session.cancel([11]);
    expect(await kindOf(reading)).toBe('aborted');
  });
});

describe('UT-9292 今の読み手をそのまま通せる(パノラマ)', () => {
  it('listPanoramas が全部のパノラマを返し、fetchNvr が pano/<n>.nvr と一致する', T, async () => {
    const { session } = await openSession();
    const listed = await listPanoramas(session);
    if (!listed.ok) throw new Error(JSON.stringify(listed.error));
    expect(listed.value.dropped).toBe(0);
    expect(listed.value.images.map((i) => i.imageId % 1_000_000)).toEqual(MAP_PANOS.map((p) => p.number));
    for (const image of listed.value.images) {
      const got = await fetchNvr(session, image, signal());
      if (!got.ok) throw new Error(JSON.stringify(got.error));
      const number = image.imageId % 1_000_000;
      expect(Buffer.from(got.value)).toEqual(file(`pano/${String(number).padStart(5, '0')}.nvr`));
    }
    expect(await kindOf(session.probe(1, { storagePath: 'd0/pano/99.nvr' }))).toBe('notFound');
  });
});

describe('UT-9293 グリッドマップを probe・fetchTo で読める', () => {
  it('gridmapPath の先が map.2cm.png、yaml も読め、今の読み手(onlineGridmapReader)が通る', T, async () => {
    const { session } = await openSession();
    expect(session.gridmapPath(1)).toBe(GRIDMAP_PATH);
    expect(session.gridmapPath(2)).toBeNull();
    const png = file('maps/map.2cm.png');
    expect(await session.probe(1, { prefixPath: GRIDMAP_PATH })).toEqual({ size: png.length, etag: null });
    const sink = collect();
    const got = await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, png.length, sink, signal());
    expect(sink.bytes()).toEqual(png);
    expect(got).toEqual({ length: png.length, sha256: createHash('sha256').update(png).digest('hex'), etag: null, total: png.length });
    const part = collect();
    const range = await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 8, 16, part, signal());
    expect(part.bytes()).toEqual(png.subarray(8, 24));
    expect(range.total).toBe(png.length);
    const yaml = file('maps/map.2cm.yaml');
    expect(await session.probe(1, { prefixPath: gridmapYamlPath(GRIDMAP_PATH) })).toEqual({ size: yaml.length, etag: null });
    const read = await onlineGridmapReader(session, signal()).read(1);
    if (typeof read === 'string') throw new Error(read);
    expect(Buffer.from(read.png)).toEqual(png);
    expect(Buffer.from(read.yaml)).toEqual(yaml);
    expect(await kindOf(session.probe(1, { prefixPath: 'maps/other.png' }))).toBe('notFound');
    expect(await kindOf(session.probe(2, { prefixPath: GRIDMAP_PATH }))).toBe('notFound');
  });
});

describe('UT-9294 カラーの地図を今の読み手で読める', () => {
  it('readTiledMapList が 1 件を返し、readTiledIndex と fetchTiledEntry でタイルが読める', T, async () => {
    const { session } = await openSession();
    const rows = await readTiledMapList(session, null, false, BUNDLE_SITE_ID);
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    const index = await readTiledIndex(session, row, signal());
    expect(index).not.toBeNull();
    const nvr = sample.files.get(`bundle_${SAMPLE_SERIAL}/${MAP_TILED.file}`)!;
    expect(index!.probe).toEqual({ size: nvr.length, etag: null });
    const entries = splitTiledMap(nvr, row.nodeCount)!;
    for (let k = 0; k < row.nodeCount; k++) {
      const tile = await fetchTiledEntry(session, row, index!, k, signal());
      expect(Buffer.from(tile)).toEqual(Buffer.from(entries[k]!));
    }
    expect(await kindOf(session.probe(-1, { sitePath: `${BUNDLE_SITE_ID}/maps/b/1.nvr` }))).toBe('notFound');
  });
});

describe('UT-9295 POI・地理座標・ほかの一覧', () => {
  it('listPois は空、readGeoRef は null、readApi の POI の 3 つは [] の本文、アイコンは notFound、階は 1 件', T, async () => {
    const { session } = await openSession();
    expect(await session.listPois()).toEqual({ pois: [], types: [], groups: [], typesError: null, groupsError: null });
    expect(await session.readGeoRef()).toBeNull();
    for (const kind of ['pois', 'poi_types', 'poi_type_groups'] as const) expect(new TextDecoder().decode(await session.readApi(kind))).toBe('[]');
    expect(await kindOf(session.readPoiIcon(1))).toBe('notFound');
    const model = await session.readSiteModel();
    expect(model.floors.map((f) => [f.name, f.building, f.id])).toEqual([['1F', 'Building', String(MAP_TILED.floorId)]]);
  });
});

describe('UT-9296 解凍が failed で終わると openDataset が失敗し、ほかの口は使える', () => {
  it('openDataset は invalid、listPanoramas と地図は読める', T, async () => {
    const deps: BundleReaderDeps = {
      extract: async (zip, entry, dest) => {
        if (entry.name.endsWith('octree.bin')) throw new Error('壊れた');
        return zip.extractToFile(entry, dest);
      },
    };
    const { session } = await openSession({ deps });
    expect(await kindOf(session.openDataset(1))).toBe('invalid');
    // 失敗の後に開いても同じ誤り(待たない)。
    expect(await kindOf(session.openDataset(1))).toBe('invalid');
    const listed = await listPanoramas(session);
    expect(listed.ok && listed.value.images.length).toBe(MAP_PANOS.length);
    expect(await readTiledMapList(session, null, false, BUNDLE_SITE_ID)).toHaveLength(1);
  });
});

describe('UT-9326 解凍の途中で読み取りプロセスが落ちると、待っている openDataset が invalid で終わる', () => {
  it('落ちた後の openDataset も invalid', T, async () => {
    const stall = stallExtract('octree.bin');
    const { session, child } = await openSession({ deps: { extract: stall.extract }, release: stall.release });
    await stall.started;
    const opening = session.openDataset(1);
    const reading = session.readHierarchy(hierarchyRequest(22, 1));
    child.crash();
    expect(await kindOf(opening)).toBe('invalid');
    expect(await kindOf(reading)).toBe('invalid');
    expect(await kindOf(session.openDataset(1))).toBe('invalid');
  });
});

describe('UT-9297 close すると、待っている openDataset と read が aborted で終わり、その後の呼び出しも aborted', () => {
  it('解凍を止めた間に close する', T, async () => {
    const stall = stallExtract('octree.bin');
    const { session, gate } = await openSession({ deps: { extract: stall.extract }, release: stall.release });
    await stall.started;
    const opening = session.openDataset(1);
    const reading = session.readHierarchy(hierarchyRequest(22, 1));
    await vi.waitFor(() => expect(gate.active).toBe(1));
    session.close();
    session.close();
    expect(await kindOf(opening)).toBe('aborted');
    expect(await kindOf(reading)).toBe('aborted');
    expect(gate.active).toBe(0);
    const sink = collect();
    const after: Promise<unknown>[] = [
      session.openDataset(1),
      session.readHierarchy(hierarchyRequest(22, 2)),
      session.readNode({ ...hierarchyRequest(22, 3), expectedBytes: 1 }),
      session.listDatasets(),
      session.readApi('images'),
      session.probe(1, { prefixPath: GRIDMAP_PATH }),
      session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, 1, sink, signal()),
      session.readSiteModel(),
      session.readGeoRef(),
      session.listPois(),
    ];
    for (const p of after) expect(await kindOf(p)).toBe('aborted');
  });
});

/** 上面図のデータセットを 1 つ持つ要約(点群は解凍済み)。topView が偽なら占有地図も上面図も無い。 */
function topViewSummary(topView: boolean): BundleSummary {
  const transform = { r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 };
  return {
    kind: 'nvd',
    serial: 's',
    datasets: [{ name: 'a', folder: 'a', panoramaFormat: 'equirect', siteTransform: transform, cloud: { metadata: new Uint8Array(), hierarchySize: 1, octreeSize: 1, ready: true }, panoramas: [], gridmap: null, topView }],
    floors: [],
    tiledMaps: [],
    warnings: [],
  };
}

const TOP_VIEW_FILES = { png: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5, 6]), yaml: new TextEncoder().encode('resolution: 0.04\norigin: [-2, 3.5, 0]\n') };

/** 上面図の答えを外から決める読み取りプロセスの代役。 */
function topViewReader() {
  let answer!: (files: typeof TOP_VIEW_FILES | null) => void;
  const answered = new Promise<typeof TOP_VIEW_FILES | null>((resolve) => (answer = resolve));
  const reader = { read: vi.fn(), close: vi.fn(), topView: vi.fn((_dataset: number, _signal: AbortSignal) => answered) };
  return { reader, answer };
}

describe('UT-9848 要約の topView のデータセットは GRIDMAP_PATH を返し、probe・fetchTo を読み取りプロセスに 1 度だけ頼んだ上面図で答える(詳細設計 §76.2.5)', () => {
  it('UT-9848 大きさ・バイト列・範囲・今の読み手(onlineGridmapReader)', async () => {
    const { reader, answer } = topViewReader();
    const session = new BundleSession({ handle: 1, summary: topViewSummary(true), reader, gate: new ReadGate() });
    expect(session.gridmapPath(1)).toBe(GRIDMAP_PATH);
    expect(session.gridmapPath(2)).toBeNull();
    // 答えが来るまで probe は待つ(地図は全部を読み終えてから出る)。
    let probed = false;
    const probing = session.probe(1, { prefixPath: GRIDMAP_PATH }).then((p) => ((probed = true), p));
    // 答えない間は、間を置いても(20 ms)終わらない。
    await new Promise<void>((r) => setTimeout(r, 20));
    expect(probed).toBe(false);
    answer(TOP_VIEW_FILES);
    expect(await probing).toEqual({ size: TOP_VIEW_FILES.png.length, etag: null });
    expect(await session.probe(1, { prefixPath: gridmapYamlPath(GRIDMAP_PATH) })).toEqual({ size: TOP_VIEW_FILES.yaml.length, etag: null });
    const sink = collect();
    const got = await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, TOP_VIEW_FILES.png.length, sink, signal());
    expect(sink.bytes()).toEqual(Buffer.from(TOP_VIEW_FILES.png));
    expect(got).toEqual({ length: TOP_VIEW_FILES.png.length, sha256: createHash('sha256').update(TOP_VIEW_FILES.png).digest('hex'), etag: null, total: TOP_VIEW_FILES.png.length });
    const part = collect();
    expect((await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 4, 3, part, signal())).total).toBe(TOP_VIEW_FILES.png.length);
    expect(part.bytes()).toEqual(Buffer.from([1, 2, 3]));
    expect(await kindOf(session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 8, 3, collect(), signal()))).toBe('invalid');
    expect(await kindOf(session.probe(1, { prefixPath: 'maps/other.png' }))).toBe('notFound');
    const read = await onlineGridmapReader(session, signal()).read(1);
    if (typeof read === 'string') throw new Error(read);
    expect(Buffer.from(read.png)).toEqual(Buffer.from(TOP_VIEW_FILES.png));
    expect(Buffer.from(read.yaml)).toEqual(Buffer.from(TOP_VIEW_FILES.yaml));
    // 位置(0)で 1 度だけ、セッションの signal で頼む(呼び手の signal ではない)。
    expect(reader.topView).toHaveBeenCalledTimes(1);
    expect(reader.topView.mock.calls[0]![0]).toBe(0);
    expect(reader.topView.mock.calls[0]![1].aborted).toBe(false);
    expect(reader.read).not.toHaveBeenCalled();
  });
});

describe('UT-9849 上面図が null なら probe は notFound。topView も占有地図も無ければ gridmapPath は null。呼び手が切っても控えは残り、閉じた後は aborted(詳細設計 §76.2.5)', () => {
  it('UT-9849 a null の答え', async () => {
    const { reader, answer } = topViewReader();
    const session = new BundleSession({ handle: 1, summary: topViewSummary(true), reader, gate: new ReadGate() });
    answer(null);
    expect(await kindOf(session.probe(1, { prefixPath: GRIDMAP_PATH }))).toBe('notFound');
    expect(await kindOf(session.fetchTo(1, { prefixPath: gridmapYamlPath(GRIDMAP_PATH) }, 0, 1, collect(), signal()))).toBe('notFound');
    expect(reader.topView).toHaveBeenCalledTimes(1);
  });

  it('UT-9849 b topView も占有地図も無い', async () => {
    const { reader } = topViewReader();
    const session = new BundleSession({ handle: 1, summary: topViewSummary(false), reader, gate: new ReadGate() });
    expect(session.gridmapPath(1)).toBeNull();
    expect(await kindOf(session.probe(1, { prefixPath: GRIDMAP_PATH }))).toBe('notFound');
    expect(reader.topView).not.toHaveBeenCalled();
  });

  it('UT-9849 c 待っている fetchTo を呼び手が切ると aborted で、次の読みは同じ控えで答える。閉じると待ちも後も aborted', async () => {
    const { reader, answer } = topViewReader();
    const session = new BundleSession({ handle: 1, summary: topViewSummary(true), reader, gate: new ReadGate() });
    const controller = new AbortController();
    const cut = session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, 1, collect(), controller.signal);
    controller.abort();
    expect(await kindOf(cut)).toBe('aborted');
    expect(reader.topView.mock.calls[0]![1].aborted).toBe(false);
    answer(TOP_VIEW_FILES);
    expect(await session.probe(1, { prefixPath: GRIDMAP_PATH })).toEqual({ size: TOP_VIEW_FILES.png.length, etag: null });
    expect(reader.topView).toHaveBeenCalledTimes(1);

    const other = topViewReader();
    const closing = new BundleSession({ handle: 1, summary: topViewSummary(true), reader: other.reader, gate: new ReadGate() });
    const waiting = closing.probe(1, { prefixPath: GRIDMAP_PATH });
    closing.close();
    expect(await kindOf(waiting)).toBe('aborted');
    expect(other.reader.topView.mock.calls[0]![1].aborted).toBe(true);
    expect(await kindOf(closing.probe(1, { prefixPath: GRIDMAP_PATH }))).toBe('aborted');
    expect(await kindOf(closing.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, 1, collect(), signal()))).toBe('aborted');
  });
});

describe('UT-9970 上面図の頼みが失敗(拒否)したら控えを捨て、次の読みで頼み直す。null の答えは控えたまま(詳細設計 §76.2.5)', () => {
  it('UT-9970 invalid の後に頼み直して答える', async () => {
    const answers: (() => Promise<typeof TOP_VIEW_FILES | null>)[] = [() => Promise.reject(new IvionError('invalid')), () => Promise.resolve(TOP_VIEW_FILES)];
    const reader = { read: vi.fn(), close: vi.fn(), topView: vi.fn((_dataset: number, _signal: AbortSignal) => answers.shift()!()) };
    const session = new BundleSession({ handle: 1, summary: topViewSummary(true), reader, gate: new ReadGate() });
    expect(await kindOf(session.probe(1, { prefixPath: GRIDMAP_PATH }))).toBe('invalid');
    expect(await session.probe(1, { prefixPath: GRIDMAP_PATH })).toEqual({ size: TOP_VIEW_FILES.png.length, etag: null });
    expect(await session.probe(1, { prefixPath: gridmapYamlPath(GRIDMAP_PATH) })).toEqual({ size: TOP_VIEW_FILES.yaml.length, etag: null });
    expect(reader.topView).toHaveBeenCalledTimes(2);
  });
});

describe('UT-9971 上面図の fetchTo は範囲を確かめてから sink を空ける(外の範囲・知らないパスでは reset を呼ばない。詳細設計 §76.2.5)', () => {
  it('UT-9971 外の範囲・知らないパス・正しい範囲', async () => {
    const { reader, answer } = topViewReader();
    const session = new BundleSession({ handle: 1, summary: topViewSummary(true), reader, gate: new ReadGate() });
    answer(TOP_VIEW_FILES);
    const outside = collect();
    const resetOutside = vi.spyOn(outside, 'reset');
    expect(await kindOf(session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 8, 3, outside, signal()))).toBe('invalid');
    expect(resetOutside).not.toHaveBeenCalled();
    const unknown = collect();
    const resetUnknown = vi.spyOn(unknown, 'reset');
    expect(await kindOf(session.fetchTo(1, { prefixPath: 'maps/other.png' }, 0, 1, unknown, signal()))).toBe('notFound');
    expect(resetUnknown).not.toHaveBeenCalled();
    const inside = collect();
    const resetInside = vi.spyOn(inside, 'reset');
    await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 4, 3, inside, signal());
    expect(resetInside).toHaveBeenCalledTimes(1);
    expect(inside.bytes()).toEqual(Buffer.from([1, 2, 3]));
  });
});

describe('UT-9910 bundleVersionSeed は大きさ・更新の時刻・serial から種を作り、stat の失敗は null(詳細設計 §72.5.3)', () => {
  it('同じ値は同じ種、大きさ・時刻・serial のどれかが違えば違う種', () => {
    const stat = { size: 1234, mtimeMs: 1_700_000_000_123.5 };
    const seed = bundleVersionSeed('sv-1', stat);
    expect(typeof seed).toBe('string');
    expect(bundleVersionSeed('sv-1', { ...stat })).toBe(seed);
    expect(bundleVersionSeed('sv-1', { ...stat, size: 1235 })).not.toBe(seed);
    expect(bundleVersionSeed('sv-1', { ...stat, mtimeMs: stat.mtimeMs + 1 })).not.toBe(seed);
    expect(bundleVersionSeed('sv-2', stat)).not.toBe(seed);
    expect(bundleVersionSeed('sv-1', null)).toBeNull();
  });
});

const HEX64 = /^[0-9a-f]{64}$/;

describe('UT-9911 種を渡すと datasetVersionOf は点群のデータセットの版を返し、同じ種なら開き直しても同じ(詳細設計 §72.5.3)', () => {
  it('64 桁の 16 進。同じ種で開き直すと同じ、違う種は違う、種が null・知らない ID・点群の無いデータセットは null', T, async () => {
    const first = await openSession({ versionSeed: 'seed-a' });
    const version = first.session.datasetVersionOf(1);
    expect(version).toMatch(HEX64);
    expect(first.session.datasetVersionOf(1)).toBe(version);
    expect(first.session.datasetVersionOf(0)).toBeNull();
    expect(first.session.datasetVersionOf(2)).toBeNull();
    expect(first.session.datasetVersionOf(1.5)).toBeNull();
    const again = await openSession({ where: first.where, versionSeed: 'seed-a' });
    expect(again.session.datasetVersionOf(1)).toBe(version);
    const other = await openSession({ where: first.where, versionSeed: 'seed-b' });
    expect(other.session.datasetVersionOf(1)).toMatch(HEX64);
    expect(other.session.datasetVersionOf(1)).not.toBe(version);
    const none = await openSession({ where: first.where, versionSeed: null });
    expect(none.session.datasetVersionOf(1)).toBeNull();
    // 点群の無いデータセット。
    const reader = { read: vi.fn(), close: vi.fn(), topView: vi.fn() };
    const noCloud = new BundleSession({ handle: 9, summary: { ...first.summary, datasets: [{ ...first.summary.datasets[0]!, cloud: null }] }, reader, gate: new ReadGate(), versionSeed: 'seed-a' });
    expect(noCloud.datasetVersionOf(1)).toBeNull();
  });
});

describe('UT-9912 版があれば点群の 3 つのファイルの probe・fetchTo の etag は bv-<版>、ほかのファイルは null(詳細設計 §72.5.3)', () => {
  it('hierarchy・octree・cloud/metadata.json は bv-<版>、グリッドマップ・パノラマは null。種が null なら点群も null', T, async () => {
    const { session, where } = await openSession({ versionSeed: 'seed-a' });
    await session.openDataset(1);
    const etag = `bv-${session.datasetVersionOf(1)!}`;
    const refs = [{ layer: 'cloud', file: 'hierarchy' }, { layer: 'cloud', file: 'octree' }, { prefixPath: 'cloud/metadata.json' }] as const;
    for (const ref of refs) {
      const probe = await session.probe(1, ref);
      expect(probe.etag, JSON.stringify(ref)).toBe(etag);
      const got = await session.fetchTo(1, ref, 0, Math.min(probe.size, 16), collect(), signal());
      expect(got.etag, JSON.stringify(ref)).toBe(etag);
    }
    expect((await session.probe(1, { prefixPath: GRIDMAP_PATH })).etag).toBeNull();
    expect((await session.fetchTo(1, { prefixPath: GRIDMAP_PATH }, 0, 8, collect(), signal())).etag).toBeNull();
    const listed = await listPanoramas(session);
    if (!listed.ok) throw new Error(JSON.stringify(listed.error));
    expect((await session.probe(1, { storagePath: listed.value.images[0]!.storagePath })).etag).toBeNull();
    const plain = await openSession({ where });
    for (const ref of refs) expect((await plain.session.probe(1, ref)).etag, JSON.stringify(ref)).toBeNull();
    expect((await plain.session.fetchTo(1, refs[0], 0, 8, collect(), signal())).etag).toBeNull();
  });
});

describe('UT-9913 版のある BundleSession では点群の版の覚え(§15.8.3)が効き、種が変われば求め直す(詳細設計 §72.10.5)', () => {
  it('同じ種で開き直すと hierarchy.bin を読まずに同じ版、違う種では読み直す。覚えのファイルが書かれる', T, async () => {
    const userData = tmp();
    const versions = new CloudVersions(cloudVersionsFile(userData));
    const scope = { instanceUrl: 'https://bundle.invalid/bundle-x', siteId: BUNDLE_SITE_ID };
    const first = await openSession({ versionSeed: 'seed-a' });
    await first.session.openDataset(1);
    const computed = await versions.compute(scope, first.session, [1], signal());
    expect(computed['1']).not.toBeNull();
    expect(existsSync(cloudVersionsFile(userData))).toBe(true);
    const again = await openSession({ where: first.where, versionSeed: 'seed-a' });
    const fetchTo = vi.spyOn(again.session, 'fetchTo');
    // 覚えのファイルから読み直す(別の CloudVersions)。
    const reread = new CloudVersions(cloudVersionsFile(userData));
    expect(await reread.compute(scope, again.session, [1], signal())).toEqual(computed);
    expect(fetchTo).not.toHaveBeenCalled();
    const other = await openSession({ where: first.where, versionSeed: 'seed-b' });
    const otherFetch = vi.spyOn(other.session, 'fetchTo');
    expect(await reread.compute(scope, other.session, [1], signal())).toEqual(computed);
    expect(otherFetch.mock.calls.some((c) => 'layer' in c[1] && c[1].file === 'hierarchy')).toBe(true);
    // 覚えのファイルのディレクトリは userData/ai。
    expect(existsSync(join(userData, 'ai'))).toBe(true);
  });
});

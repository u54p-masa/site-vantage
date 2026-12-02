// bundle の読み取りプロセスの中身(詳細設計 §72.3・§72.4・§72.8・§74.2・§75.1)。見本の bundle を一時フォルダへ書き、BundleReader をメッセージで動かす。
import { EventEmitter } from 'node:events';
import { createWriteStream, existsSync, readdirSync, readlinkSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { ESM_REQUIRE_BANNER } from '../../../scripts/esm-require.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zipSync } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MAP_PANOS, mapPanoSite } from '../../../e2e/fake-ivion/pano-map-site.ts';
import { SAMPLE_NVD_FOLDER, SAMPLE_NVD_UUID, SAMPLE_SERIAL, type SampleBundle, makeSampleBundle, makeSampleNvd } from '../../../e2e/fake-ivion/sample-bundle.ts';
import type { BundleFileRef, BundleSummary, FromReader, ReaderError } from '../../../src/main/bundle/reader-protocol.ts';
import { Bundle } from '../../../src/main/bundle/reader/be-read.ts';
import { BundleReader, type BundleReaderDeps } from '../../../src/main/bundle/reader/bundle-reader.ts';
import type { OverlapToWorker, OverlapWorkerData, OverlapWorkerLike } from '../../../src/main/bundle/reader/overlap-host.ts';
import type { TopViewFromWorker, TopViewToWorker, TopViewWorkerData, TopViewWorkerLike } from '../../../src/main/bundle/reader/top-view-host.ts';
import { encodeRgbaPng, topViewFloorZ, topViewYaml } from '../../../src/main/bundle/reader/top-view.ts';
import { BUNDLE_WORK_LIMIT_BYTES, WORK_FREE_MARGIN_BYTES, WorkStore } from '../../../src/main/bundle/reader/work-store.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
let sample: SampleBundle;
beforeAll(async () => {
  sample = await makeSampleBundle();
}, 120_000);

const folder = (): string => sample.datasetFolder;
const file = (name: string): Buffer => sample.files.get(`${folder()}/${name}`)!;
const T = { timeout: 30_000 };

/** 見本を書いた一時フォルダ(bundle のパスと作業フォルダの根)。 */
function place(bytes: Buffer = sample.bytes, fileName = 'sample.bundle'): { readonly path: string; readonly workRoot: string; readonly root: string } {
  const root = tmp();
  const path = join(root, fileName);
  writeFileSync(path, bytes);
  return { path, workRoot: join(root, 'work'), root };
}

/** send を記録する BundleReader と、メッセージを待つ口。 */
function harness(deps?: BundleReaderDeps) {
  const messages: FromReader[] = [];
  const reader = new BundleReader((m) => messages.push(m), deps);
  const waitFor = <M extends FromReader>(pred: (m: FromReader) => m is M): Promise<M> =>
    vi.waitFor(
      () => {
        const found = messages.find(pred);
        if (found === undefined) throw new Error('まだ来ない');
        return found;
      },
      { timeout: 20_000, interval: 5 },
    );
  const reply = (id: number) => waitFor((m): m is Extract<FromReader, { id: number }> => 'id' in m && m.id === id);
  const open = async (where: { path: string; workRoot: string }, id = 1): Promise<Extract<FromReader, { id: number }>> => {
    await reader.handle({ t: 'open', id, path: where.path, workRoot: where.workRoot, workLimitBytes: BUNDLE_WORK_LIMIT_BYTES });
    return reply(id);
  };
  const summaryOf = async (where: { path: string; workRoot: string }): Promise<BundleSummary> => {
    const m = await open(where);
    if (m.t !== 'opened') throw new Error(`開けない: ${JSON.stringify(m)}`);
    return m.summary;
  };
  let nextId = 100;
  const read = async (ref: BundleFileRef, offset: number, length: number): Promise<Extract<FromReader, { id: number }>> => {
    const id = nextId++;
    await reader.handle({ t: 'read', id, file: ref, offset, length });
    return reply(id);
  };
  const bytes = async (ref: BundleFileRef, offset: number, length: number): Promise<Buffer> => {
    const m = await read(ref, offset, length);
    if (m.t !== 'bytes') throw new Error(`読めない: ${JSON.stringify(m)}`);
    return Buffer.from(m.bytes);
  };
  const extractDone = () => waitFor((m): m is Extract<FromReader, { t: 'extract' }> => m.t === 'extract' && m.state === 'done');
  const close = async (): Promise<void> => {
    await reader.handle({ t: 'close' });
    expect(messages.at(-1)).toEqual({ t: 'closed' });
  };
  return { reader, messages, waitFor, reply, open, summaryOf, read, bytes, extractDone, close };
}

/** 作業フォルダの根の下の全部のファイル(フォルダ/名前)。 */
function workFiles(workRoot: string): string[] {
  if (!existsSync(workRoot)) return [];
  return readdirSync(workRoot).flatMap((d) => readdirSync(join(workRoot, d)).map((n) => `${d}/${n}`));
}

/** このプロセスが開いているファイルのうち、dir の下のもの(Linux だけ。ほかでは空)。 */
function openFilesUnder(dir: string): string[] {
  if (process.platform !== 'linux') return [];
  return readdirSync('/proc/self/fd').flatMap((fd) => {
    try {
      const target = readlinkSync(`/proc/self/fd/${fd}`);
      return target.startsWith(dir) ? [target] : [];
    } catch {
      return [];
    }
  });
}

/**
 * octree.bin の解凍を最初の塊を書いたところで止める差し込み口(.part は作る)。bundle を閉じると元のストリームが壊れ(close)、書きかけを閉じて失敗で終わる。
 * 止めた変換を pipeline に挟むと、元が壊れても pipeline が終わらないので、元の close を自分で待つ。
 */
const stallOctree: BundleReaderDeps['extract'] = async (zip, entry, dest) => {
  if (!entry.name.endsWith('octree.bin')) return zip.extractToFile(entry, dest);
  const source = await zip.openReadStream(entry);
  const out = createWriteStream(dest);
  return new Promise<never>((_resolve, reject) => {
    source.once('data', (chunk: Buffer) => {
      source.pause();
      out.write(chunk);
    });
    source.once('close', () => out.end(() => reject(new Error('閉じた'))));
  });
};

const failedError = (m: FromReader): ReaderError => {
  if (m.t !== 'failed') throw new Error(`failed でない: ${JSON.stringify(m)}`);
  return m.error;
};

describe('UT-9267 開くと要約が返る', () => {
  it('serial・データセット・パノラマ・階・地図', T, async () => {
    const h = harness();
    const s = await h.summaryOf(place());
    expect(s).toMatchObject({ serial: SAMPLE_SERIAL, warnings: [] });
    expect(s).not.toHaveProperty('name');
    expect(s.datasets).toHaveLength(1);
    const ds = s.datasets[0]!;
    expect(ds.name).toBe('map-room');
    expect(ds.siteTransform).toMatchObject({ r11: 1, r22: 1, r33: 1, tx: 50, ty: 60, tz: 0 });
    expect(ds.cloud).toMatchObject({ ready: false, hierarchySize: file('cloud/hierarchy.bin').length, octreeSize: file('cloud/octree.bin').length });
    expect(Buffer.from(ds.cloud!.metadata)).toEqual(file('cloud/metadata.json'));
    expect(ds.gridmap).toEqual({ pngSize: file('maps/map.2cm.png').length, yamlSize: file('maps/map.2cm.yaml').length });
    expect(ds.panoramas.map((p) => p.index)).toEqual(MAP_PANOS.map((p) => p.number));
    for (const [i, p] of ds.panoramas.entries()) {
      expect(p.position).toEqual(mapPanoSite(MAP_PANOS[i]!.number));
      expect(p.size).toBe(file(`pano/0000${MAP_PANOS[i]!.number}.nvr`).length);
      expect(p.hidden).toBe(false);
      expect(p.floor).toEqual([p.position[0], p.position[1], 0]);
      expect(p.quaternion).toHaveLength(4);
    }
    expect(s.floors).toHaveLength(1);
    expect(s.floors[0]).toMatchObject({ name: '1F', building: 'Building', zMin: -0.5, zMax: 3.5 });
    expect(s.tiledMaps).toHaveLength(1);
    expect(s.tiledMaps[0]).toMatchObject({ floor: 0, offset: [56, 64], tileSize: 16, tileSizePx: 256, depth: 2, quadtree: 'fffff', orientation: 0, size: sample.files.get(`bundle_${SAMPLE_SERIAL}/maps/building_1/maps-1.nvr`)!.length });
    await h.close();
  });
});

describe('UT-9268 解凍が済むと extract が done になり、cloud の範囲が zip の中身と一致する', () => {
  it('hierarchy の先頭・octree の途中・末尾', T, async () => {
    const where = place();
    const h = harness();
    await h.summaryOf(where);
    const done = await h.extractDone();
    const total = file('cloud/hierarchy.bin').length + file('cloud/octree.bin').length;
    expect(done).toEqual({ t: 'extract', dataset: 0, done: total, total, state: 'done' });
    const hierarchy = file('cloud/hierarchy.bin');
    const octree = file('cloud/octree.bin');
    expect(await h.bytes({ kind: 'cloud', dataset: 0, file: 'hierarchy' }, 0, 10)).toEqual(hierarchy.subarray(0, 10));
    expect(await h.bytes({ kind: 'cloud', dataset: 0, file: 'octree' }, 1000, 5000)).toEqual(octree.subarray(1000, 6000));
    expect(await h.bytes({ kind: 'cloud', dataset: 0, file: 'octree' }, octree.length - 100, 100)).toEqual(octree.subarray(-100));
    // running は 1 度以上来て、done は書いたバイト数を越えない。
    const running = h.messages.filter((m) => m.t === 'extract' && m.state === 'running');
    expect(running.length).toBeGreaterThan(0);
    for (const m of running) if (m.t === 'extract') expect(m.done).toBeLessThanOrEqual(total);
    await h.close();
    expect(openFilesUnder(where.workRoot)).toEqual([]);
  });
});

describe('UT-9269 pano・tiledMap・gridmap の範囲が zip の中身と一致する', () => {
  it('範囲で読む', T, async () => {
    const h = harness();
    await h.summaryOf(place());
    const pano1 = file('pano/00001.nvr');
    const pano3 = file('pano/00003.nvr');
    expect(await h.bytes({ kind: 'pano', dataset: 0, pano: 0 }, 100, 1000)).toEqual(pano1.subarray(100, 1100));
    expect(await h.bytes({ kind: 'pano', dataset: 0, pano: 2 }, pano3.length - 50, 50)).toEqual(pano3.subarray(-50));
    // 同じ .nvr を 2 度目に読んでも同じ。
    expect(await h.bytes({ kind: 'pano', dataset: 0, pano: 0 }, 0, 16)).toEqual(pano1.subarray(0, 16));
    const tiled = sample.files.get(`bundle_${SAMPLE_SERIAL}/maps/building_1/maps-1.nvr`)!;
    expect(await h.bytes({ kind: 'tiledMap', map: 0 }, 0, 500)).toEqual(tiled.subarray(0, 500));
    expect(await h.bytes({ kind: 'gridmap', dataset: 0, file: 'png' }, 0, file('maps/map.2cm.png').length)).toEqual(file('maps/map.2cm.png'));
    expect(await h.bytes({ kind: 'gridmap', dataset: 0, file: 'yaml' }, 5, 10)).toEqual(file('maps/map.2cm.yaml').subarray(5, 15));
    await h.close();
  });
});

describe('UT-9270 範囲がファイルの外・知らない位置は failed(invalid)', () => {
  it('外・負・知らない位置', T, async () => {
    const h = harness();
    await h.summaryOf(place());
    await h.extractDone();
    const octree = file('cloud/octree.bin').length;
    const pano = file('pano/00001.nvr').length;
    const cases: [BundleFileRef, number, number][] = [
      [{ kind: 'cloud', dataset: 0, file: 'octree' }, octree, 1],
      [{ kind: 'cloud', dataset: 0, file: 'octree' }, octree - 10, 11],
      [{ kind: 'cloud', dataset: 0, file: 'hierarchy' }, -1, 2],
      [{ kind: 'cloud', dataset: 0, file: 'hierarchy' }, 0.5, 2],
      [{ kind: 'cloud', dataset: 1, file: 'hierarchy' }, 0, 1],
      [{ kind: 'pano', dataset: 0, pano: 0 }, pano, 1],
      [{ kind: 'pano', dataset: 0, pano: 3 }, 0, 1],
      [{ kind: 'pano', dataset: 2, pano: 0 }, 0, 1],
      [{ kind: 'tiledMap', map: 1 }, 0, 1],
      [{ kind: 'gridmap', dataset: 0, file: 'png' }, 0, file('maps/map.2cm.png').length + 1],
      [{ kind: 'gridmap', dataset: 1, file: 'yaml' }, 0, 1],
    ];
    for (const [ref, offset, length] of cases) expect(failedError(await h.read(ref, offset, length)), JSON.stringify([ref, offset, length])).toEqual({ kind: 'invalid' });
    await h.close();
  });
});

describe('UT-9271 2 回目に開くと解凍済みを使い回す', () => {
  it('cloud.ready が true で、running が来ない', T, async () => {
    const where = place();
    const first = harness();
    await first.summaryOf(where);
    await first.extractDone();
    await first.close();
    const second = harness();
    const s = await second.summaryOf(where);
    expect(s.datasets[0]!.cloud!.ready).toBe(true);
    const octree = file('cloud/octree.bin');
    expect(await second.bytes({ kind: 'cloud', dataset: 0, file: 'octree' }, 0, octree.length)).toEqual(octree);
    expect(second.messages.filter((m) => m.t === 'extract' && m.state === 'running')).toEqual([]);
    await second.close();
    expect(readdirSync(where.workRoot)).toHaveLength(1);
  });
});

describe('UT-9272 更新時刻が変わると別の作業フォルダで解凍し直す', () => {
  it('ready が false で、フォルダが 2 つになる', T, async () => {
    const where = place();
    const first = harness();
    await first.summaryOf(where);
    await first.extractDone();
    await first.close();
    utimesSync(where.path, new Date(2_000_000_000_000), new Date(2_000_000_000_000));
    const second = harness();
    const s = await second.summaryOf(where);
    expect(s.datasets[0]!.cloud!.ready).toBe(false);
    await second.extractDone();
    expect(await second.bytes({ kind: 'cloud', dataset: 0, file: 'hierarchy' }, 0, 4)).toEqual(file('cloud/hierarchy.bin').subarray(0, 4));
    await second.close();
    expect(readdirSync(where.workRoot)).toHaveLength(2);
  });
});

describe('UT-9273 解凍の途中で閉じると書きかけが残らず、開き直すと解凍をやり直す', () => {
  it('close → closed、*.part なし、開いたファイルなし → 開き直して読める', T, async () => {
    const where = place();
    const h = harness({ extract: stallOctree });
    await h.summaryOf(where);
    await vi.waitFor(() => expect(workFiles(where.workRoot).some((n) => n.endsWith('.part'))).toBe(true), { timeout: 20_000, interval: 5 });
    await h.close();
    expect(workFiles(where.workRoot).filter((n) => n.endsWith('.part'))).toEqual([]);
    expect(openFilesUnder(where.workRoot)).toEqual([]);
    expect(h.messages.some((m) => m.t === 'extract' && m.state === 'done')).toBe(false);

    const again = harness();
    const s = await again.summaryOf(where);
    expect(s.datasets[0]!.cloud!.ready).toBe(false);
    await again.extractDone();
    const octree = file('cloud/octree.bin');
    expect(await again.bytes({ kind: 'cloud', dataset: 0, file: 'octree' }, 0, octree.length)).toEqual(octree);
    await again.close();
  });
});

describe('UT-9274 空きが足りないと failed(noSpace)で、何も解凍しない', () => {
  it('needBytes と freeBytes', T, async () => {
    const where = place();
    const h = harness({ store: (root) => new WorkStore(root, { freeBytes: async () => 1000 }) });
    const m = await h.open(where);
    const need = file('cloud/hierarchy.bin').length + file('cloud/octree.bin').length + WORK_FREE_MARGIN_BYTES;
    expect(failedError(m)).toEqual({ kind: 'noSpace', needBytes: need, freeBytes: 1000 });
    expect(workFiles(where.workRoot).filter((n) => n.endsWith('.bin') || n.endsWith('.part'))).toEqual([]);
    expect(h.messages.some((x) => x.t === 'extract')).toBe(false);
    await h.close();
  });
});

describe('UT-9275 NVD は opened で、要約は kind nvd・階と地図なし・サイトの変換は恒等。その後に点群を解凍する(詳細設計 §75.1)', () => {
  it('開いて解凍し、gridmap はあるときだけ', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = harness();
    const s = await h.summaryOf(place(nvd.bytes, 'site.nvd'));
    expect(s).toMatchObject({ kind: 'nvd', serial: SAMPLE_NVD_UUID, floors: [], tiledMaps: [], warnings: [] });
    expect(s.datasets).toHaveLength(1);
    const ds = s.datasets[0]!;
    expect(ds.folder).toBe(SAMPLE_NVD_FOLDER);
    expect(ds.siteTransform).toEqual({ r11: 1, r12: 0, r13: 0, r21: 0, r22: 1, r23: 0, r31: 0, r32: 0, r33: 1, tx: 0, ty: 0, tz: 0 });
    expect(ds.gridmap).toBeNull();
    expect(ds.panoramas).toHaveLength(MAP_PANOS.length);
    expect(ds.cloud).not.toBeNull();
    await h.extractDone();
    await h.close();

    const withMap = await makeSampleNvd({ gridmap: true });
    const g = harness();
    expect((await g.summaryOf(place(withMap.bytes, 'site.nvd'))).datasets[0]!.gridmap).not.toBeNull();
    await g.close();
  });
});

describe('UT-9796 見本の bundle の要約は kind bundle', () => {
  it('kind', T, async () => {
    const h = harness();
    expect((await h.summaryOf(place())).kind).toBe('bundle');
    await h.close();
  });
});

describe('UT-9797 中身が NVD なら名前が site.zip でも kind nvd で開く(拡張子でなく中身で決める。詳細設計 §75.1)', () => {
  it('site.zip', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = harness();
    expect(await h.summaryOf(place(nvd.bytes, 'site.zip'))).toMatchObject({ kind: 'nvd', serial: SAMPLE_NVD_UUID });
    await h.close();
  });
});

describe('UT-9798 NVD も空きが足りないと failed(noSpace)で、needBytes と freeBytes を持ち、何も解凍しない(詳細設計 §75.1)', () => {
  it('needBytes と freeBytes', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const where = place(nvd.bytes, 'site.nvd');
    const h = harness({ store: (root) => new WorkStore(root, { freeBytes: async () => 1000 }) });
    const m = await h.open(where);
    const of = (name: string): number => nvd.files.get(`${SAMPLE_NVD_FOLDER}/${name}`)!.length;
    const need = of('cloud/hierarchy.bin') + of('cloud/octree.bin') + WORK_FREE_MARGIN_BYTES;
    expect(failedError(m)).toEqual({ kind: 'noSpace', needBytes: need, freeBytes: 1000 });
    expect(workFiles(where.workRoot).filter((n) => n.endsWith('.bin') || n.endsWith('.part'))).toEqual([]);
    expect(h.messages.some((x) => x.t === 'extract')).toBe(false);
    await h.close();
  });
});

describe('UT-9276 zip でないファイルは invalid、無いパスは notFound。どちらも例外を投げない', () => {
  it('断る', T, async () => {
    const h = harness();
    const where = place(Buffer.from('これは zip ではない'));
    expect(failedError(await h.open(where, 1))).toEqual({ kind: 'invalid', code: 'ZIP_CORRUPT' });
    expect(failedError(await h.open({ path: join(where.root, 'none.bundle'), workRoot: where.workRoot }, 2))).toEqual({ kind: 'notFound', code: 'INPUT_NOT_FOUND' });
    // 開いていないときの read も failed で返る。
    expect(failedError(await h.read({ kind: 'tiledMap', map: 0 }, 0, 1))).toEqual({ kind: 'invalid' });
    await h.close();
  });
});

describe('UT-9277 エントリの名前に ../ を含む zip を開いても、作業フォルダの外にファイルができない', () => {
  it('../evil.bin', T, async () => {
    const input: Record<string, Uint8Array> = {};
    for (const [name, bytes] of sample.files) input[name] = new Uint8Array(bytes);
    input['../evil.bin'] = new Uint8Array([1, 2, 3]);
    const where = place(Buffer.from(zipSync(input)));
    const h = harness();
    const m = await h.open(where);
    // yauzl は decodeStrings: false で開くので名前を検査しない。開けて、解凍は workFileName の名前だけに書く。
    expect(m.t).toBe('opened');
    await h.extractDone();
    await h.close();
    const evil = (dir: string): boolean => existsSync(join(dir, 'evil.bin'));
    expect([where.root, where.workRoot, join(where.root, '..'), tmpdir(), ...readdirSync(where.workRoot).map((d) => join(where.workRoot, d))].filter(evil)).toEqual([]);
    expect(workFiles(where.workRoot).map((n) => n.split('/')[1]).sort()).toEqual(['d0-hierarchy.bin', 'd0-octree.bin', 'meta.json']);
  });
});

describe('UT-9278 cancel した read は failed(aborted)で返る', () => {
  it('解凍を待つ cloud と、読み込み中の pano', T, async () => {
    const h = harness({ extract: stallOctree });
    await h.summaryOf(place());
    // handle は応答を送り終えるまで返らないので、解凍を待つ読みは待たずに次を送る。
    const waiting = h.reader.handle({ t: 'read', id: 5, file: { kind: 'cloud', dataset: 0, file: 'octree' }, offset: 0, length: 10 });
    await h.reader.handle({ t: 'cancel', id: 5 });
    expect(failedError(await h.reply(5))).toEqual({ kind: 'aborted' });
    const reading = h.reader.handle({ t: 'read', id: 6, file: { kind: 'pano', dataset: 0, pano: 1 }, offset: 0, length: 10 });
    await h.reader.handle({ t: 'cancel', id: 6 });
    await reading;
    expect(failedError(await h.reply(6))).toEqual({ kind: 'aborted' });
    await h.close();
    await waiting;
    // 取り消した番号には応答が 1 つだけ。
    for (const id of [5, 6]) expect(h.messages.filter((m) => 'id' in m && m.id === id)).toHaveLength(1);
  });
});

describe('UT-9279 解凍を待つ cloud の読みがあっても、pano の読みは先に返る', () => {
  it('pano が先', T, async () => {
    const h = harness({ extract: stallOctree });
    await h.summaryOf(place());
    const waiting = h.reader.handle({ t: 'read', id: 10, file: { kind: 'cloud', dataset: 0, file: 'octree' }, offset: 0, length: 10 });
    await h.reader.handle({ t: 'read', id: 11, file: { kind: 'pano', dataset: 0, pano: 0 }, offset: 0, length: 10 });
    const pano = await h.reply(11);
    expect(pano.t).toBe('bytes');
    expect(h.messages.some((m) => 'id' in m && m.id === 10)).toBe(false);
    await h.close();
    await waiting;
    // 閉じると、待っていた読みは aborted で返る。
    expect(failedError(await h.reply(10))).toEqual({ kind: 'aborted' });
  });
});

describe('UT-9324 open を cancel すると bundle を閉じて状態を残さず、解凍を始めない', () => {
  it('aborted → extract なし・開いたファイルなし → もう一度開ける', T, async () => {
    const where = place();
    const h = harness();
    // handle は応答を送り終えるまで返らないので、待たずに cancel を送る。
    const opening = h.reader.handle({ t: 'open', id: 1, path: where.path, workRoot: where.workRoot, workLimitBytes: BUNDLE_WORK_LIMIT_BYTES });
    await h.reader.handle({ t: 'cancel', id: 1 });
    await opening;
    expect(failedError(await h.reply(1))).toEqual({ kind: 'aborted' });
    expect(h.messages.filter((m) => 'id' in m && m.id === 1)).toHaveLength(1);
    expect(h.messages.some((m) => m.t === 'extract')).toBe(false);
    // bundle(zip)も作業フォルダの下のファイルも開いたままにしない。
    expect(openFilesUnder(where.root)).toEqual([]);
    const m = await h.open(where, 2);
    expect(m.t).toBe('opened');
    await h.extractDone();
    await h.close();
  });
});

describe('UT-9348 同じ作業フォルダで前の読み手の後始末が新しい読み手の解凍の後に走っても、新しい読み手の解凍は済む(詳細設計 §72.4)', () => {
  it('2 つ目の解凍が done になり、読める', T, async () => {
    const where = place();
    const first = harness({ extract: stallOctree });
    await first.summaryOf(where);
    await vi.waitFor(() => expect(workFiles(where.workRoot).some((n) => n.endsWith('.part'))).toBe(true), { timeout: 20_000, interval: 5 });
    // 2 つ目の octree は .part へ書き終えた後、1 つ目を閉じて(後始末が済むまで)から rename へ進む。
    let firstClosed = false;
    const second = harness({
      extract: async (zip, entry, dest) => {
        const result = await zip.extractToFile(entry, dest);
        if (entry.name.endsWith('octree.bin')) {
          await first.close();
          firstClosed = true;
        }
        return result;
      },
    });
    const s = await second.summaryOf(where);
    expect(s.datasets[0]!.cloud!.ready).toBe(false);
    const done = await second.extractDone();
    expect(done.state).toBe('done');
    expect(firstClosed).toBe(true);
    const octree = file('cloud/octree.bin');
    expect(await second.bytes({ kind: 'cloud', dataset: 0, file: 'octree' }, 0, octree.length)).toEqual(octree);
    await second.close();
    expect(workFiles(where.workRoot).filter((n) => n.endsWith('.part'))).toEqual([]);
  });
});

describe('UT-9349 製品の解凍の道のまま、解凍の途中で閉じると closed が来て .part が残らない(詳細設計 §72.3.3)', () => {
  it('opened の直後に close', T, async () => {
    const where = place();
    const h = harness();
    await h.summaryOf(where);
    // opened を送った直後に解凍が始まる(.part を作る前に close が届く)。
    await h.close();
    expect(h.messages.some((m) => m.t === 'extract' && m.state === 'done')).toBe(false);
    expect(workFiles(where.workRoot).filter((n) => n.endsWith('.part'))).toEqual([]);
    expect(openFilesUnder(where.workRoot)).toEqual([]);
  });
});

describe('UT-9350 空きが足りないとき、開くフォルダ以外の作業フォルダを古い順に消して空きを作る(詳細設計 §72.4)', () => {
  /** 作業の根に、ほかの bundle の解凍済みのフォルダを lastUsed つきで作る。 */
  const oldDir = async (workRoot: string, size: number, lastUsed: number): Promise<string> => {
    const dir = await new WorkStore(workRoot, { now: () => lastUsed }).prepare({ path: `/other/${size}.bundle`, size, mtimeMs: 1 });
    writeFileSync(join(dir, 'd0-octree.bin'), Buffer.alloc(size));
    return dir;
  };

  it('一番古いフォルダを消して足りれば、次に古いフォルダは残して開く', T, async () => {
    const where = place();
    const oldest = await oldDir(where.workRoot, 100, 10);
    const older = await oldDir(where.workRoot, 200, 20);
    // 一番古いフォルダが残っている間だけ空きが足りない。
    const h = harness({ store: (root) => new WorkStore(root, { freeBytes: async () => (existsSync(oldest) ? 1000 : 1e15) }) });
    const m = await h.open(where);
    expect(m.t).toBe('opened');
    expect(existsSync(oldest)).toBe(false);
    expect(existsSync(older)).toBe(true);
    await h.extractDone();
    await h.close();
  });

  it('全部消しても足りなければ noSpace(数は最後に確かめた値)で、開こうとしたフォルダも残らない', T, async () => {
    const where = place();
    const a = await oldDir(where.workRoot, 100, 10);
    const b = await oldDir(where.workRoot, 200, 20);
    let checks = 0;
    const h = harness({ store: (root) => new WorkStore(root, { freeBytes: async () => 1000 + checks++ }) });
    const m = await h.open(where);
    const need = file('cloud/hierarchy.bin').length + file('cloud/octree.bin').length + WORK_FREE_MARGIN_BYTES;
    // 消す前・a を消した後・b を消した後の 3 回確かめる。
    expect(failedError(m)).toEqual({ kind: 'noSpace', needBytes: need, freeBytes: 1002 });
    expect([existsSync(a), existsSync(b)]).toEqual([false, false]);
    expect(workFiles(where.workRoot)).toEqual([]);
    expect(readdirSync(where.workRoot)).toEqual([]);
    await h.close();
  });
});

describe('UT-9351 serial が空の bundle は failed(invalid、code は SERIAL)で、作業フォルダへ何も解凍しない(詳細設計 §72.3.3)', () => {
  it('空の文字列と空白だけ', T, async () => {
    for (const serial of ['', '  ']) {
      // bundle_<serial>.json の名前は見本のまま、中の serial だけを替える(core は中の serial が文字列ならそれを使う)。
      const input: Record<string, Uint8Array> = {};
      for (const [name, bytes] of sample.files) input[name] = new Uint8Array(bytes);
      const site = `bundle_${SAMPLE_SERIAL}.json`;
      input[site] = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(sample.files.get(site)!.toString('utf8')), serial }));
      const where = place(Buffer.from(zipSync(input)));
      const h = harness();
      expect(failedError(await h.open(where)), JSON.stringify(serial)).toEqual({ kind: 'invalid', code: 'SERIAL' });
      expect(h.messages.some((m) => m.t === 'extract')).toBe(false);
      expect(workFiles(where.workRoot)).toEqual([]);
      await h.close();
    }
  });
});

describe('UT-9352 cloud・gridmap の file が知らない値の read は failed(invalid)(詳細設計 §72.3.3)', () => {
  it('constructor・png・toString・hierarchy', T, async () => {
    const h = harness();
    await h.summaryOf(place());
    await h.extractDone();
    const cases = [
      { kind: 'cloud', dataset: 0, file: 'constructor' },
      { kind: 'cloud', dataset: 0, file: 'png' },
      { kind: 'gridmap', dataset: 0, file: 'toString' },
      { kind: 'gridmap', dataset: 0, file: 'hierarchy' },
    ] as unknown as BundleFileRef[];
    for (const ref of cases) expect(failedError(await h.read(ref, 0, 1)), JSON.stringify(ref)).toEqual({ kind: 'invalid' });
    await h.close();
  });
});

describe('UT-9518 要約のデータセットに、bundle の中のフォルダ名と、ヘルパーが読めるパノラマの型が入る(詳細設計 §73.12.4)', () => {
  /** dataset.json の panorama_format だけを替えた見本(null は項目を消す)。 */
  const withFormat = (format: string | null): Buffer => {
    const input: Record<string, Uint8Array> = {};
    for (const [name, bytes] of sample.files) input[name] = new Uint8Array(bytes);
    const json = JSON.parse(Buffer.from(input[`${folder()}/dataset.json`]!).toString('utf8')) as { artifacts: Record<string, unknown> };
    if (format === null) delete json.artifacts['panorama_format'];
    else json.artifacts['panorama_format'] = format;
    input[`${folder()}/dataset.json`] = new Uint8Array(Buffer.from(JSON.stringify(json)));
    return Buffer.from(zipSync(input));
  };
  it.each<[string, string | null, 'equirect' | 'cubemap' | null]>([
    ['equirectangular', 'equirectangular', 'equirect'],
    ['cubemap', 'cubemap', 'cubemap'],
    ['項目なし(core は equirect に読む)', null, 'equirect'],
    ['知らない型', 'fisheye', null],
  ])('%s', T, async (_name, format, expected) => {
    const h = harness();
    const s = await h.summaryOf(place(format === 'equirectangular' ? sample.bytes : withFormat(format)));
    expect(s.datasets.map((d) => [d.folder, d.panoramaFormat])).toEqual([[folder(), expected]]);
    await h.close();
  });
});

/** 見本のデータセットのフォルダを map-room-b へ写して、点群を 2 つにした bundle(重なりの整理。§74.2)。drop が真のエントリ(と写し)は入れない。 */
function twoClouds(drop: (name: string) => boolean = () => false): Buffer {
  const input: Record<string, Uint8Array> = {};
  const b = `${folder()}-b`;
  for (const [name, bytes] of sample.files) {
    if (drop(name)) continue;
    input[name] = new Uint8Array(bytes);
    if (name.startsWith(`${folder()}/`)) input[`${b}/${name.slice(folder().length + 1)}`] = new Uint8Array(bytes);
  }
  const site = `bundle_${SAMPLE_SERIAL}.json`;
  input[site] = new TextEncoder().encode(JSON.stringify({ ...JSON.parse(sample.files.get(site)!.toString('utf8')), datasets: [folder(), b] }));
  const ds = JSON.parse(sample.files.get(`${folder()}/dataset.json`)!.toString('utf8')) as { dataset: Record<string, unknown> };
  input[`${b}/dataset.json`] = new TextEncoder().encode(JSON.stringify({ ...ds, dataset: { ...ds.dataset, dataset_id: b } }));
  return Buffer.from(zipSync(input));
}

/** 重なりの整理の作り物の worker。stop で止まる(stuck なら止まらず、terminate でも exit を出さない)。 */
class StubWorker extends EventEmitter {
  readonly posted: OverlapToWorker[] = [];
  terminated = false;
  readonly stuck: boolean;
  readonly log: string[];
  constructor(stuck = false, log: string[] = []) {
    super();
    this.stuck = stuck;
    this.log = log;
  }
  postMessage(message: OverlapToWorker): void {
    this.posted.push(message);
    this.log.push(message.t);
    if (message.t === 'stop' && !this.stuck) this.emit('exit', 0);
  }
  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }
}

function overlapHarness(worker: StubWorker, deps: BundleReaderDeps = {}) {
  const spawned: OverlapWorkerData[] = [];
  const h = harness({ ...deps, overlapSpawn: (d) => (spawned.push(d), worker as unknown as OverlapWorkerLike) });
  const extracted = (n: number) => vi.waitFor(() => expect(h.messages.filter((m) => m.t === 'extract' && m.state === 'done')).toHaveLength(n), { timeout: 20_000 });
  return { ...h, spawned, extracted };
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 50));

describe('UT-9753 overlapStart で重なりの整理の worker を 1 度だけ起こし、解凍済みの点群の材料と識別を渡す(詳細設計 §74.2)', () => {
  it('開く前・overlapStart の前(隠すだけ)は起こさない。2 度の overlapStart で 1 度起こし、隠し方と知らせを中継する', T, async () => {
    const worker = new StubWorker();
    const h = overlapHarness(worker);
    await h.reader.handle({ t: 'overlapStart' });
    const bytes = twoClouds();
    const where = place(bytes);
    const s = await h.summaryOf(where);
    expect(s.datasets.map((d) => d.cloud !== null)).toEqual([true, true]);
    await h.reader.handle({ t: 'overlapHidden', datasets: [1] });
    await h.extracted(2);
    await settle();
    expect(h.spawned).toEqual([]);
    expect(h.messages.some((m) => m.t === 'overlap')).toBe(false);
    await h.reader.handle({ t: 'overlapStart' });
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(h.spawned).toHaveLength(1));
    await settle();
    expect(h.spawned).toHaveLength(1);
    const data = h.spawned[0]!;
    expect(data.source).toEqual({ fileName: 'sample.bundle', size: bytes.length, serial: SAMPLE_SERIAL });
    expect(data.cachePath).toBe(join(where.root, 'sample.overlap.bin'));
    expect(data.datasets.map((d) => d.position)).toEqual([0, 1]);
    const metadata = JSON.parse(file('cloud/metadata.json').toString('utf8')) as { boundingBox: { min: number[]; max: number[] } };
    for (const [position, d] of data.datasets.entries()) {
      expect(d.box).toEqual(metadata.boundingBox);
      expect(Buffer.from(d.hierarchyBytes).equals(file('cloud/hierarchy.bin'))).toBe(true);
      expect(d.octreePath.startsWith(where.workRoot)).toBe(true);
      expect(d.octreePath.endsWith(`d${position}-octree.bin`)).toBe(true);
      const t = s.datasets[position]!.siteTransform;
      expect([d.rotation, d.translation]).toEqual([[t.r11, t.r12, t.r13, t.r21, t.r22, t.r23, t.r31, t.r32, t.r33], [t.tx, t.ty, t.tz]]);
    }
    expect(data.grid.floors).toEqual(s.floors.map((f) => ({ zMin: f.zMin, zMax: f.zMax, polygon: f.polygon })));
    expect(worker.posted).toEqual([{ t: 'hidden', datasets: [1] }]);
    await h.reader.handle({ t: 'overlapHidden', datasets: [] });
    expect(worker.posted.at(-1)).toEqual({ t: 'hidden', datasets: [] });
    worker.emit('message', { t: 'update', update: { grid: data.grid, winners: null, levelsDone: 0, levelsTotal: 2, percent: 0, counting: true } });
    expect(h.messages.filter((m) => m.t === 'overlap').map((m) => m.t === 'overlap' && m.state)).toEqual(['preparing', 'counting']);
    await h.close();
    expect(worker.posted.at(-1)).toEqual({ t: 'stop' });
  });

  it('点群が 1 つの bundle は起こさず done を送る', T, async () => {
    const worker = new StubWorker();
    const h = overlapHarness(worker);
    await h.summaryOf(place());
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(h.messages.some((m) => m.t === 'overlap')).toBe(true));
    expect(h.messages.filter((m) => m.t === 'overlap')).toEqual([{ t: 'overlap', generation: 0, state: 'done', percent: 100, levelsDone: 0, levelsTotal: 0, table: null }]);
    expect(h.spawned).toEqual([]);
    await h.close();
  });
});

describe('UT-9754 close は重なりの整理を止めてから bundle を閉じる(詳細設計 §74.2.5)', () => {
  it('stop が bundle の close より先', T, async () => {
    const log: string[] = [];
    const worker = new StubWorker(false, log);
    const h = overlapHarness(worker);
    await h.summaryOf(place(twoClouds()));
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(h.spawned).toHaveLength(1), { timeout: 20_000 });
    const original = Bundle.prototype.close;
    const spy = vi.spyOn(Bundle.prototype, 'close').mockImplementation(function (this: Bundle) {
      log.push('bundle.close');
      return original.call(this);
    });
    try {
      await h.close();
    } finally {
      spy.mockRestore();
    }
    expect(log).toEqual(['stop', 'bundle.close']);
  });
});

describe('UT-9755 worker が止まらなくても、解凍の途中でも、close は 3 秒の内に closed を送る(詳細設計 §74.2.5)', () => {
  it('止まらない作り物の worker', { timeout: 30_000 }, async () => {
    const worker = new StubWorker(true);
    const h = overlapHarness(worker);
    await h.summaryOf(place(twoClouds()));
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(h.spawned).toHaveLength(1), { timeout: 20_000 });
    const at = Date.now();
    await h.close();
    expect(Date.now() - at).toBeLessThan(3000);
    expect(worker.terminated).toBe(true);
  });

  it('解凍を待っている間に閉じると、起動を待たずに閉じ、後で起こさない', T, async () => {
    const worker = new StubWorker();
    const h = overlapHarness(worker, { extract: stallOctree });
    await h.summaryOf(place(twoClouds()));
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(h.messages.some((m) => m.t === 'overlap')).toBe(true));
    const at = Date.now();
    await h.close();
    expect(Date.now() - at).toBeLessThan(3000);
    await settle();
    expect(h.spawned).toEqual([]);
    expect(h.messages.at(-1)).toEqual({ t: 'closed' });
    expect(h.messages.filter((m) => m.t === 'overlap').map((m) => m.t === 'overlap' && m.state)).toEqual(['preparing']);
  });
});

describe('UT-9758 束ねた実物の worker で数え終え、.overlap.bin を 1 度書き、開き直すと続きの段から読んで書き直さない(詳細設計 §74.2.3・§74.2.4)', () => {
  it('scripts/build.ts と同じ設定で束ねた overlap-worker.mjs', { timeout: 90_000 }, async () => {
    const outfile = join(tmp(), 'overlap-worker.mjs');
    await build({ entryPoints: [join(process.cwd(), 'src/main/bundle/reader/overlap-worker.ts')], bundle: true, outfile, external: ['electron'], platform: 'node', target: 'node24', format: 'esm', banner: { js: ESM_REQUIRE_BANNER }, logLevel: 'silent' });
    const where = place(twoClouds());
    const cache = join(where.root, 'sample.overlap.bin');
    const run = async () => {
      const h = harness({ overlapSpawn: (data) => new Worker(outfile, { workerData: data }) });
      await h.summaryOf(where);
      await h.reader.handle({ t: 'overlapHidden', datasets: [1] });
      await h.reader.handle({ t: 'overlapStart' });
      await vi.waitFor(() => expect(h.messages.some((m) => m.t === 'overlap' && m.state === 'done')).toBe(true), { timeout: 60_000, interval: 20 });
      // 数え終えたときの保存の返事を待ってから閉じる(閉じるときは書き直さない)。
      await vi.waitFor(() => expect(existsSync(cache)).toBe(true), { timeout: 10_000 });
      await settle();
      const overlap = h.messages.flatMap((m) => (m.t === 'overlap' ? [m] : []));
      await h.close();
      return overlap;
    };
    const first = await run();
    expect(first[0]!.state).toBe('preparing');
    const total = first.at(-1)!.levelsTotal;
    expect(total).toBeGreaterThan(0);
    expect(first.find((m) => m.state === 'counting')!.levelsDone).toBe(0);
    expect(first.at(-1)).toMatchObject({ state: 'done', percent: 100, levelsDone: total });
    const written = statSync(cache).mtimeMs;
    expect(readdirSync(where.root).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    const second = await run();
    // キャッシュの全部の段を読んだので、最初の結果から数え終えた段が総数で、書き直さない。
    expect(second.find((m) => m.state === 'counting' || m.state === 'done')!.levelsDone).toBe(total);
    expect(statSync(cache).mtimeMs).toBe(written);
  });
});

/** 上面図の worker の同じスレッドの代役(§76.2)。reply で結果を返して終わる。stuck なら stop でも terminate でも終わらない。 */
class TopViewStub extends EventEmitter {
  readonly posted: TopViewToWorker[] = [];
  terminated = false;
  readonly data: TopViewWorkerData;
  readonly stuck: boolean;
  constructor(data: TopViewWorkerData, stuck: boolean) {
    super();
    this.data = data;
    this.stuck = stuck;
  }
  postMessage(message: TopViewToWorker): void {
    this.posted.push(message);
    if (message.t === 'stop' && !this.stuck) queueMicrotask(() => this.emit('exit', 0));
  }
  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(1);
  }
  reply(outcome: TopViewFromWorker): void {
    this.emit('message', outcome);
    queueMicrotask(() => this.emit('exit', 0));
  }
}

/** 代役の PNG(1 画素の黒。PNG の印を確かめるためだけで、図の中身の証にはしない。実物の worker は UT-9833)。 */
const STUB_DONE: TopViewFromWorker = { t: 'done', png: encodeRgbaPng(1, 1, new Uint8Array([0, 0, 0, 255])), resolution: 0.04, origin: [-2, 3.5, 0] };
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 上面図の代役を差し込んだ harness。auto を渡せば起こされた代役がすぐ答える。 */
function topViewHarness(opts: { readonly auto?: TopViewFromWorker; readonly stuck?: boolean; readonly deps?: BundleReaderDeps } = {}) {
  const workers: TopViewStub[] = [];
  const h = harness({
    ...opts.deps,
    topViewSpawn: (data) => {
      const worker = new TopViewStub(data, opts.stuck === true);
      workers.push(worker);
      if (opts.auto !== undefined) {
        const outcome = opts.auto;
        queueMicrotask(() => worker.reply(outcome));
      }
      return worker as unknown as TopViewWorkerLike;
    },
  });
  let nextId = 500;
  const topView = async (dataset: number): Promise<Extract<FromReader, { id: number }>> => {
    const id = nextId++;
    void h.reader.handle({ t: 'topView', id, dataset });
    return h.reply(id);
  };
  const spawned = () => vi.waitFor(() => expect(workers).toHaveLength(1), { timeout: 20_000 }).then(() => workers[0]!);
  return { ...h, workers, topView, spawned };
}

/** 占有地図を除いた見本の bundle の名前。 */
const GRIDMAP_ENTRIES = ['map-room/maps/map.2cm.png', 'map-room/maps/map.2cm.yaml'];

describe('UT-9839 要約の topView は、占有地図が無く点群とパノラマがあるデータセットだけ真(詳細設計 §76.2.1)', () => {
  it('UT-9839 見本の NVD は真、占有地図のある NVD と見本の bundle は偽', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const a = topViewHarness();
    expect((await a.summaryOf(place(nvd.bytes, 'site.nvd'))).datasets.map((d) => d.topView)).toEqual([true]);
    await a.close();
    const withMap = await makeSampleNvd({ gridmap: true });
    const b = topViewHarness();
    expect((await b.summaryOf(place(withMap.bytes, 'site.nvd'))).datasets.map((d) => d.topView)).toEqual([false]);
    await b.extractDone();
    await b.close();
    expect(b.workers).toEqual([]);
    const c = topViewHarness();
    expect((await c.summaryOf(place())).datasets.map((d) => d.topView)).toEqual([false]);
    await c.close();
    // 点群はあるがパノラマの無いデータセット(重なりの 2 つ目)は偽。
    const overlap = await makeSampleBundle({ overlap: true, omit: GRIDMAP_ENTRIES });
    const d = topViewHarness();
    expect((await d.summaryOf(place(overlap.bytes))).datasets.map((x) => x.topView)).toEqual([true, false]);
    await d.close();
  });
});

describe('UT-9840 topView の要求に、解凍が済んでから作った PNG と YAML が届き、作っている間も点群の read は答える(詳細設計 §76.2.2)', () => {
  it('UT-9840 見本の NVD', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = topViewHarness();
    const where = place(nvd.bytes, 'site.nvd');
    await h.summaryOf(where);
    const asking = h.topView(0);
    const worker = await h.spawned();
    // 起こすのは解凍が済んだ後で、材料は作業フォルダのファイル。
    expect(h.messages.some((m) => m.t === 'extract' && m.state === 'done')).toBe(true);
    expect(worker.data.metadataText).toBe(nvd.files.get(`${SAMPLE_NVD_FOLDER}/cloud/metadata.json`)!.toString('utf8'));
    expect(Buffer.from(worker.data.hierarchyBytes).equals(nvd.files.get(`${SAMPLE_NVD_FOLDER}/cloud/hierarchy.bin`)!)).toBe(true);
    expect(worker.data.octreePath.startsWith(where.workRoot)).toBe(true);
    expect(worker.data.octreePath.endsWith('d0-octree.bin')).toBe(true);
    // 作っている間(代役が答えない)も点群の読みは答える。
    expect(await h.bytes({ kind: 'cloud', dataset: 0, file: 'hierarchy' }, 0, 8)).toEqual(nvd.files.get(`${SAMPLE_NVD_FOLDER}/cloud/hierarchy.bin`)!.subarray(0, 8));
    expect(h.messages.some((m) => m.t === 'topView')).toBe(false);
    worker.reply(STUB_DONE);
    const m = await asking;
    if (m.t !== 'topView' || m.files === null) throw new Error(`上面図でない: ${JSON.stringify(m)}`);
    expect(Array.from(m.files.png.subarray(0, 8))).toEqual(PNG_SIGNATURE);
    expect(new TextDecoder().decode(m.files.yaml)).toBe(topViewYaml(0.04, [-2, 3.5, 0]));
    // 2 度目は作り直さずに同じものを返す。
    const again = await h.topView(0);
    expect(again.t === 'topView' && again.files !== null && Buffer.from(again.files.png).equals(Buffer.from(m.files.png))).toBe(true);
    expect(h.workers).toHaveLength(1);
    expect(h.messages.some((x) => x.t === 'topViewFailed')).toBe(false);
    await h.close();
  });
});

describe('UT-9841 topView の印の無い位置・知らない位置・開いていないときの topView は failed(invalid)(詳細設計 §76.2.2)', () => {
  it('UT-9841 見本の bundle の 0・NVD の 1・開く前', { timeout: 120_000 }, async () => {
    const before = topViewHarness();
    expect(failedError(await before.topView(0))).toEqual({ kind: 'invalid' });
    const h = topViewHarness();
    await h.summaryOf(place());
    expect(failedError(await h.topView(0))).toEqual({ kind: 'invalid' });
    await h.close();
    const nvd = await makeSampleNvd();
    const n = topViewHarness({ auto: STUB_DONE });
    await n.summaryOf(place(nvd.bytes, 'site.nvd'));
    expect(failedError(await n.topView(1))).toEqual({ kind: 'invalid' });
    expect(failedError(await n.topView(-1))).toEqual({ kind: 'invalid' });
    expect(failedError(await n.topView(0.5))).toEqual({ kind: 'invalid' });
    await n.close();
  });
});

describe('UT-9842 作っている途中で close すると、代役に stop が届き、待っている topView は failed(aborted)で、closed が届く(詳細設計 §76.2.3)', () => {
  it('UT-9842 見本の NVD', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = topViewHarness();
    await h.summaryOf(place(nvd.bytes, 'site.nvd'));
    const asking = h.topView(0);
    const worker = await h.spawned();
    await h.close();
    expect(worker.posted).toEqual([{ t: 'stop' }]);
    expect(failedError(await asking)).toEqual({ kind: 'aborted' });
    await settle();
    expect(h.messages.at(-1)).toEqual({ t: 'closed' });
    expect(h.messages.some((m) => m.t === 'topViewFailed' || m.t === 'topView')).toBe(false);
  });
});

describe('UT-9843 代役が failed・empty を返すと topViewFailed が届き、答えは files: null(詳細設計 §76.2.2)', () => {
  it.each<[TopViewFromWorker, 'failed' | 'empty']>([
    [{ t: 'failed' }, 'failed'],
    [{ t: 'empty' }, 'empty'],
  ])('UT-9843 %j', { timeout: 120_000 }, async (outcome, reason) => {
    const nvd = await makeSampleNvd();
    const h = topViewHarness({ auto: outcome });
    await h.summaryOf(place(nvd.bytes, 'site.nvd'));
    const m = await h.topView(0);
    expect(m).toEqual({ t: 'topView', id: m.id, files: null });
    const failedAt = h.messages.findIndex((x) => x.t === 'topViewFailed');
    expect(h.messages[failedAt]).toEqual({ t: 'topViewFailed', dataset: 0, reason });
    // 記録の知らせは答えより先。
    expect(failedAt).toBeLessThan(h.messages.indexOf(h.messages.find((x) => x.t === 'topView')!));
    await h.close();
  });

  it('UT-9843 解凍に失敗したデータセットは cloud で、worker を起こさない', { timeout: 120_000 }, async () => {
    const nvd = await makeSampleNvd();
    const h = topViewHarness({
      deps: {
        extract: async (zip, entry, dest) => {
          if (entry.name.endsWith('octree.bin')) throw new Error('壊れた');
          return zip.extractToFile(entry, dest);
        },
      },
    });
    await h.summaryOf(place(nvd.bytes, 'site.nvd'));
    expect(await h.topView(0)).toMatchObject({ t: 'topView', files: null });
    expect(h.messages.filter((x) => x.t === 'topViewFailed')).toEqual([{ t: 'topViewFailed', dataset: 0, reason: 'cloud' }]);
    expect(h.workers).toEqual([]);
    await h.close();
  });
});

describe('UT-9844 床の高さは core のデータセット座標の全パノラマから決め、サイト座標の要約の地点を使わない(詳細設計 §76.2.1)', () => {
  it('UT-9844 占有地図を除いた見本の bundle と、それを tz = 7 に動かしたもの', { timeout: 120_000 }, async () => {
    const plain = await makeSampleBundle({ omit: GRIDMAP_ENTRIES });
    const alignment = `${plain.datasetFolder}/alignment.json`;
    const shifted = Buffer.from(
      zipSync(
        Object.fromEntries(
          [...plain.files].map(([name, bytes]) => {
            if (name !== alignment) return [name, new Uint8Array(bytes)];
            const json = JSON.parse(bytes.toString('utf8')) as { site_transform: Record<string, number> };
            return [name, new TextEncoder().encode(JSON.stringify({ site_transform: { ...json.site_transform, tz: 7 } }))];
          }),
        ),
      ),
    );
    for (const bytes of [plain.bytes, shifted]) {
      const where = place(bytes);
      const core = await Bundle.open(where.path);
      const expected = topViewFloorZ(core.datasets[0]!.panoramas);
      await core.close();
      expect(expected).not.toBeNull();
      const h = topViewHarness({ auto: STUB_DONE });
      const s = await h.summaryOf(where);
      expect(s.datasets[0]!.topView).toBe(true);
      expect(await h.topView(0)).toMatchObject({ t: 'topView', files: { png: expect.any(Uint8Array) } });
      expect(h.workers[0]!.data.floorZ).toBe(expected);
      await h.close();
    }
    // tz を動かした方は、サイト座標の要約の足元の z がデータセット座標の床の高さと違う(取り違えれば上の断言が落ちる)。
    const h = topViewHarness();
    const s = await h.summaryOf(place(shifted));
    expect(s.datasets[0]!.panoramas.every((p) => p.floor !== null && p.floor[2] === 7)).toBe(true);
    await h.close();
  });
});

describe('UT-9845 close は重なりの整理と上面図の worker を並べて止め、どちらも止まらなくても 3 秒の内に closed を送る(詳細設計 §76.2.3)', () => {
  it('UT-9845 止まらない 2 つの代役', { timeout: 30_000 }, async () => {
    const overlapWorker = new StubWorker(true);
    const spawnedOverlap: OverlapWorkerData[] = [];
    const h = topViewHarness({ stuck: true, deps: { overlapSpawn: (d) => (spawnedOverlap.push(d), overlapWorker as unknown as OverlapWorkerLike) } });
    const s = await h.summaryOf(place(twoClouds((name) => name.endsWith('maps/map.2cm.png') || name.endsWith('maps/map.2cm.yaml'))));
    expect(s.datasets.map((d) => d.topView)).toEqual([true, true]);
    const topView = await h.spawned();
    await h.reader.handle({ t: 'overlapStart' });
    await vi.waitFor(() => expect(spawnedOverlap).toHaveLength(1), { timeout: 20_000 });
    const at = Date.now();
    await h.close();
    // 1 つずつ待てば 2 秒 + 2 秒になる。
    expect(Date.now() - at).toBeLessThan(3000);
    expect(topView.posted).toEqual([{ t: 'stop' }]);
    expect(topView.terminated).toBe(true);
    expect(overlapWorker.terminated).toBe(true);
    expect(h.workers).toHaveLength(1);
  });
});

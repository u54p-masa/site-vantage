// ReaderService(詳細設計 §3.10・§4.21。test-unit/app-reader.yml の UT-450・UT-452・UT-456・UT-457・UT-461・UT-462・UT-472・UT-W118・UT-W119・UT-W122・UT-W124・UT-W128)。
import { promises as fsp, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bundle, PotreeCloud, ZipReader } from '@bundle-editor/core';
import { makeBundle } from '../../../core/test/synth/bundle.ts';
import { makeNvr } from '../../../core/test/synth/nvr.ts';
import { makeTempDir } from '../../../core/test/synth/util.ts';
import { AppError, toProtocolError } from '../../src/reader/errors.ts';
import { WorkDir } from '../../src/reader/work-dir.ts';
import type { PanoTile } from '../../src/shared/protocol.ts';
import { connectReader, makeDepthScene, markedTile, type ViewerDataset } from '../synth/viewer.ts';
import { errorOf, openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await opened?.dispose();
  opened = null;
});

describe('UT-450 open は進捗(zip・structure)を送ってから構造の要約を返し、データセット・地点・階の並びが設計どおり', () => {
  it('UT-450 進捗と要約の並び', async () => {
    opened = await openViewer();
    const { reader, summary, path } = opened;
    const resIndex = reader.received.findIndex((m) => m.t === 'res');
    const phases = new Set(reader.received.slice(0, resIndex).filter((m) => m.t === 'progress').map((m) => (m as { phase: string }).phase));
    expect(phases).toEqual(new Set(['zip', 'structure']));
    expect(summary.bundle.path).toBe(path);
    expect(summary.bundle.fileName).toBe('site.bundle');
    expect(summary.bundle.serial).toBe('123');
    expect(summary.bundle.siteName).toBe('S');
    expect(summary.bundle.size).toBeGreaterThan(0);
    expect(summary.datasets.map((d) => d.folder)).toEqual(['ds-a', 'ds-b']);
    expect(summary.panoramas.map((p) => p.key)).toEqual(['0/00000', '0/00001', '1/00000', '1/00001']);
    expect(summary.floors.map((f) => f.name)).toEqual(['1F', '2F']);
  });
});

describe('UT-452 open の前に bundle の要る op は NOT_OPEN、2 回目の open は INTERNAL、開けない bundle は core のエラーをそのまま返す', () => {
  it('UT-452 a open の前', async () => {
    const reader = connectReader();
    try {
      const ops = [
        reader.request('panoLevel', { pano: '0/00000', level: 0, regions: null }),
        reader.request('markers', { pano: '0/00000' }),
        reader.request('prefetch', { panos: [] }),
        reader.request('cloudPrepare', { dataset: 0 }),
        reader.request('cloudNode', { dataset: 0, node: 'r' }),
        reader.request('mapAssets', { dataset: 0 }),
        reader.request('projectProbe', {}),
        reader.request('projectOpen', { path: '/x' }),
      ];
      for (const op of ops) expect(await errorOf(op.response)).toEqual({ code: 'NOT_OPEN', params: {} });
    } finally {
      reader.close();
    }
  });

  it('UT-452 b 2 回目の open', async () => {
    opened = await openViewer();
    const second = await errorOf(opened.reader.request('open', { path: opened.path }).response);
    expect(second.code).toBe('INTERNAL');
    const tiles = await valueOf<PanoTile[]>(opened.reader.request('panoLevel', { pano: '0/00000', level: 0, regions: [0] }).response);
    expect(tiles).toHaveLength(1);
  });

  it('UT-452 c bundle_<serial>.json が無い', async () => {
    const tmp = await makeTempDir('be-app-open-');
    const reader = connectReader();
    try {
      const path = await tmp.write('broken.bundle', makeBundle({ bundleJson: 'absent' }).bytes);
      const error = await errorOf(reader.request('open', { path }).response);
      expect(error.code).toBe('STRUCTURE_MISSING');
      expect(error.params).toHaveProperty('missing');
    } finally {
      reader.close();
      await tmp.dispose();
    }
  });
});

const TILE_DATASETS: ViewerDataset[] = [
  { folder: 'eq', panoramas: [{ name: '00000', nvr: makeDepthScene({ format: 'equirect', depth: () => 0, image: markedTile }) }] },
  { folder: 'cube', format: 'cubemap', panoramas: [{ name: '00000', nvr: makeDepthScene({ format: 'cubemap', depth: () => 0, image: markedTile }) }] },
];

describe('UT-456 panoLevel は求めた段・区画の画像のエントリを、先頭の印で決めた MIME と写したバイト列で返す', () => {
  it('UT-456 a〜c', async () => {
    opened = await openViewer({ datasets: TILE_DATASETS, siteModel: null });
    const req = (pano: string, level: number, regions: number[] | null) =>
      valueOf<PanoTile[]>(opened!.reader.request('panoLevel', { pano, level, regions }).response);
    const check = (tiles: PanoTile[], kOf: (m: number) => number) => {
      for (const t of tiles) {
        const k = kOf(t.region);
        expect(Buffer.from(t.bytes)).toEqual(markedTile(k));
        expect(t.mime).toBe(k % 2 === 0 ? 'image/jpeg' : 'image/webp');
        expect(t.bytes.buffer.byteLength).toBe(markedTile(k).length);
      }
    };
    const a = await req('0/00000', 0, null);
    expect(new Set(a.map((t) => t.region))).toEqual(new Set(Array.from({ length: 32 }, (_, i) => i)));
    check(a, (m) => m);
    const b = await req('0/00000', 3, [5, 30]);
    expect(b.map((t) => t.region)).toEqual([5, 30]);
    check(b, (m) => 96 + m);
    const c = await req('1/00000', 1, null);
    expect(new Set(c.map((t) => t.region))).toEqual(new Set(Array.from({ length: 48 }, (_, i) => i)));
    check(c, (m) => 48 + m);
  });
});

describe('UT-457 タイルの印が jpeg・webp のどちらでもなければ TILE_FORMAT、nvr が壊れていれば core のコードで失敗する', () => {
  it('UT-457 a〜d', async () => {
    const bad = makeDepthScene({ format: 'equirect', depth: () => 0, image: (k) => (k === 3 ? Buffer.from('tile') : markedTile(k)) });
    opened = await openViewer({
      siteModel: null,
      datasets: [
        {
          folder: 'ds',
          panoramas: [
            { name: '00000', nvr: bad },
            { name: '00001', nvr: makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes },
            { name: '00002', nvr: makeNvr({ format: 'equirect', corrupt: 'magic' }).bytes },
            { name: '00003' },
          ],
        },
      ],
    });
    const req = (pano: string) => opened!.reader.request('panoLevel', { pano, level: 0, regions: null }).response;
    expect((await errorOf(req('0/00000'))).code).toBe('TILE_FORMAT');
    expect((await errorOf(req('0/00001'))).code).toBe('NVR_HASH');
    expect((await errorOf(req('0/00002'))).code).toBe('NVR_FORMAT');
    expect((await req('0/00003')).ok).toBe(true);
  });
});

/** nvr の解凍(readBuffer)を止められるようにする。 */
function holdNvrReads(): { release: () => void; nvrReads: () => string[] } {
  const original = ZipReader.prototype.readBuffer;
  const names: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  vi.spyOn(ZipReader.prototype, 'readBuffer').mockImplementation(async function (this: ZipReader, entry) {
    const name = (entry as { name: string }).name;
    if (name.endsWith('.nvr')) {
      names.push(name);
      await gate;
    }
    return original.call(this, entry);
  });
  return { release, nvrReads: () => names };
}

const FOUR = { siteModel: null, datasets: [{ folder: 'ds', panoramas: ['00000', '00001', '00002', '00003', '00004'].map((name) => ({ name })) }] };

describe('UT-461 取り消しは列にあれば外し、走っていれば結果を捨て、どちらも ABORTED で 1 回だけ応答する。応答済み・知らない id は無視する', () => {
  it('UT-461 a〜d', async () => {
    opened = await openViewer(FOUR);
    const { reader } = opened;
    const hold = holdNvrReads();
    // 走る 2 つ(枠を埋める)と、列で待つ 1 つ。
    const running = reader.request('panoLevel', { pano: '0/00000', level: 0, regions: [0] });
    const other = reader.request('panoLevel', { pano: '0/00001', level: 0, regions: [0] });
    const queued = reader.request('panoLevel', { pano: '0/00002', level: 0, regions: [0] });
    await new Promise((r) => setTimeout(r, 20));
    reader.cancel(queued.id);
    expect((await errorOf(queued.response)).code).toBe('ABORTED');
    reader.cancel(running.id);
    expect((await errorOf(running.response)).code).toBe('ABORTED');
    hold.release();
    await other.response;
    await new Promise((r) => setTimeout(r, 20));
    expect(reader.responsesFor(running.id)).toBe(1);
    expect(reader.responsesFor(queued.id)).toBe(1);
    expect(hold.nvrReads()).not.toContain('ds/pano/00002.nvr');
    const before = reader.received.length;
    reader.cancel(other.id);
    reader.cancel(999);
    await new Promise((r) => setTimeout(r, 20));
    expect(reader.received.length).toBe(before);
    const again = await reader.request('panoLevel', { pano: '0/00000', level: 0, regions: [0] }).response;
    expect(again.ok).toBe(true);
    expect(hold.nvrReads().filter((n) => n === 'ds/pano/00000.nvr')).toHaveLength(1);
  });
});

describe('UT-462 prefetch は前の prefetch の未着手分を置き換える', () => {
  it('UT-462 解凍した地点は {A, D}', async () => {
    opened = await openViewer(FOUR);
    const { reader } = opened;
    const hold = holdNvrReads();
    const first = reader.request('prefetch', { panos: ['0/00000', '0/00001', '0/00002'] }, 'prefetch');
    await new Promise((r) => setTimeout(r, 20));
    const second = reader.request('prefetch', { panos: ['0/00003'] }, 'prefetch');
    await new Promise((r) => setTimeout(r, 20));
    hold.release();
    expect((await first.response).ok).toBe(true);
    expect((await second.response).ok).toBe(true);
    expect(new Set(hold.nvrReads())).toEqual(new Set(['ds/pano/00000.nvr', 'ds/pano/00003.nvr']));
    expect(reader.responsesFor(first.id)).toBe(1);
    expect(reader.responsesFor(second.id)).toBe(1);
  });
});

describe('UT-W118 cloudPrepare は優先度の列とは別の、同時に 1 つの来た順の列で行い、列の枠を使わない', () => {
  it('UT-W118 0 の準備が止まっている間も panoLevel は応答する', async () => {
    opened = await openViewer({
      siteModel: null,
      datasets: [
        { folder: 'c0', panoramas: [{ name: '00000' }], cloud: {} },
        { folder: 'c1', panoramas: [{ name: '00000' }], cloud: {} },
      ],
    });
    const { reader } = opened;
    const original = Bundle.prototype.openCloud;
    const calls: number[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    vi.spyOn(Bundle.prototype, 'openCloud').mockImplementation(async function (this: Bundle, ds, dir) {
      const position = typeof ds === 'number' ? ds : ds.position;
      calls.push(position);
      if (position === 0) await gate;
      return original.call(this, ds, dir);
    });
    const p0 = reader.request('cloudPrepare', { dataset: 0 });
    const p1 = reader.request('cloudPrepare', { dataset: 1 });
    await new Promise((r) => setTimeout(r, 20));
    const a = await reader.request('panoLevel', { pano: '0/00000', level: 0, regions: [0] }).response;
    const b = await reader.request('panoLevel', { pano: '1/00000', level: 0, regions: [0] }).response;
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toEqual([0]);
    release();
    await p0.response;
    await p1.response;
    expect(calls).toEqual([0, 1]);
  });
});

describe('UT-W119 ReaderService は Electron に依存せず、open は 1 プロセスで 1 回だけ受ける', () => {
  it('UT-W119 electron を import するのは reader-entry.ts だけ', () => {
    const dir = join(process.cwd(), 'packages/bundle-editor-app/src/reader');
    const importers = readdirSync(dir)
      .filter((n) => n.endsWith('.ts'))
      .filter((n) => /from\s+['"]electron['"]/.test(readFileSync(join(dir, n), 'utf8')));
    expect(importers).toEqual(['reader-entry.ts']);
  });
});

describe('UT-472 知らない地点・範囲外の段と区画・知らない op・点群の無いデータセットは INTERNAL、地図は null、prefetch は知らない地点を飛ばす', () => {
  it('UT-472 a〜h', async () => {
    opened = await openViewer({
      siteModel: null,
      datasets: [
        { folder: 'p', panoramas: [{ name: '00000' }, { name: '00001' }] },
        { folder: 'c', format: 'cubemap', panoramas: [{ name: '00000' }], cloud: {} },
      ],
    });
    const { reader } = opened;
    const codes = async (res: ReturnType<typeof reader.request>['response']) => (await errorOf(res)).code;
    const hold = holdNvrReads();
    hold.release();
    // a・b 知らない地点、c nvr のエントリの外を指す段(段 9)。
    expect(await codes(reader.request('panoLevel', { pano: '0/99999', level: 0, regions: [0] }).response)).toBe('INTERNAL');
    expect(await codes(reader.request('markers', { pano: '5/00000' }, 'markers').response)).toBe('INTERNAL');
    expect(await codes(reader.request('panoLevel', { pano: '0/00000', level: 9, regions: [0] }).response)).toBe('INTERNAL');
    expect((await reader.request('panoLevel', { pano: '0/00000', level: 3, regions: [31] }).response).ok).toBe(true);
    // h 段と区画の境目のちょうどとその外(正距円筒 32・キューブ 48)。段 0・区画 32 が段 1・区画 0 を返さない。
    const level = (pano: string, lv: number, regions: number[]) => reader.request('panoLevel', { pano, level: lv, regions }).response;
    const oks = async (pano: string, cases: [number, number[]][]) => Promise.all(cases.map(async ([lv, r]) => (await level(pano, lv, r)).ok));
    expect(await oks('0/00000', [[0, [0]], [0, [31]], [3, [0]], [0, [32]], [0, [-1]], [-1, [0]], [4, [0]], [0, [0, 32]], [0.5, [0]], [0, [1.5]]])).toEqual([
      true, true, true, false, false, false, false, false, false, false,
    ]);
    expect(await oks('1/00000', [[0, [47]], [3, [47]], [0, [48]], [4, [0]]])).toEqual([true, true, false, false]);
    expect(await codes(level('0/00000', 0, [32]))).toBe('INTERNAL');
    expect(await codes(level('1/00000', 0, [48]))).toBe('INTERNAL');
    expect(await codes(level('0/00000', 4, [0]))).toBe('INTERNAL');
    // d 知らない op。
    const bogus = reader.request('bogus' as never, {} as never);
    expect(await codes(bogus.response)).toBe('INTERNAL');
    // e 範囲外のデータセットの地図は null。
    expect(await valueOf(reader.request('mapAssets', { dataset: 2 }, 'map').response)).toBeNull();
    // f prefetch は知らない地点を飛ばして残りを解凍する。
    expect((await reader.request('prefetch', { panos: ['9/00000', '0/00001'] }, 'prefetch').response).ok).toBe(true);
    expect(hold.nvrReads().filter((n) => n.startsWith('p/pano/'))).toEqual(['p/pano/00000.nvr', 'p/pano/00001.nvr']);
    // g 点群の無い・範囲外のデータセットの準備は INTERNAL で、CLOUD_UNREADABLE を出さない。
    expect(await codes(reader.request('cloudPrepare', { dataset: 0 }).response)).toBe('INTERNAL');
    expect(await codes(reader.request('cloudPrepare', { dataset: 7 }).response)).toBe('INTERNAL');
    expect(await codes(reader.request('cloudNode', { dataset: 0, node: 'r' }, 'cloudNode').response)).toBe('INTERNAL');
    await new Promise((r) => setTimeout(r, 10));
    expect(reader.received.filter((m) => m.t === 'warning')).toEqual([]);
  });
});

describe('UT-W122 core とアプリのエラー以外の例外は INTERNAL にし、message に Error の message か文字列にした値を入れる', () => {
  it('UT-W122 4 通り', () => {
    expect([
      toProtocolError(new AppError('ABORTED', { n: 1 })),
      toProtocolError(new TypeError('boom')),
      toProtocolError('text'),
      toProtocolError(42),
    ]).toEqual([
      { code: 'ABORTED', params: { n: 1 } },
      { code: 'INTERNAL', params: { message: 'boom' } },
      { code: 'INTERNAL', params: { message: 'text' } },
      { code: 'INTERNAL', params: { message: '42' } },
    ]);
  });
});

describe('UT-W124 優先度の列の外の仕事(cloudPrepare)も取り消せば ABORTED で 1 回だけ応答し、後で済んだ結果を捨てる', () => {
  it('UT-W124 準備の途中で取り消す', async () => {
    opened = await openViewer({ siteModel: null, datasets: [{ folder: 'c', panoramas: [{ name: '00000' }], cloud: {} }] });
    const { reader } = opened;
    const original = Bundle.prototype.openCloud;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let finished = false;
    vi.spyOn(Bundle.prototype, 'openCloud').mockImplementation(async function (this: Bundle, ds, dir) {
      await gate;
      const cloud = await original.call(this, ds, dir);
      finished = true;
      return cloud;
    });
    const p = reader.request('cloudPrepare', { dataset: 0 });
    await new Promise((r) => setTimeout(r, 20));
    reader.cancel(p.id);
    expect((await errorOf(p.response)).code).toBe('ABORTED');
    release();
    await vi.waitFor(() => expect(finished).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(reader.responsesFor(p.id)).toBe(1);
    // 準備は済んでいるので、次の要求は同じ結果を返す。
    expect((await reader.request('cloudPrepare', { dataset: 0 }).response).ok).toBe(true);
  });
});

describe('UT-W128 shutdown は準備の済んだ点群と準備中の点群を閉じてから作業領域を消し、準備に失敗したものは飛ばして拒否しない', () => {
  it('UT-W128 成功 2・失敗 1(済んだもの)・準備中 2(成功 1・失敗 1)で shutdown する', async () => {
    let workPath: string | null = null;
    const workDir = new WorkDir({ onCreated: (path) => (workPath = path) });
    const datasets: ViewerDataset[] = [0, 1, 2, 3, 4].map((i) => ({ folder: `c${i}`, panoramas: [{ name: '00000' }], cloud: {} }));
    opened = await openViewer({ siteModel: null, datasets }, { workDir });
    const { reader } = opened;
    const original = Bundle.prototype.openCloud;
    let release3!: () => void;
    const gate3 = new Promise<void>((r) => (release3 = r));
    let release4!: () => void;
    const gate4 = new Promise<void>((r) => (release4 = r));
    const started = new Set<number>();
    vi.spyOn(Bundle.prototype, 'openCloud').mockImplementation(async function (this: Bundle, ds, dir) {
      const position = typeof ds === 'number' ? ds : ds.position;
      started.add(position);
      if (position === 2) throw new Error('準備に失敗');
      if (position === 3) await gate3;
      if (position === 4) {
        await gate4;
        throw new Error('準備中に失敗');
      }
      return original.call(this, ds, dir);
    });
    const log: string[] = [];
    const originalClose = PotreeCloud.prototype.close;
    vi.spyOn(PotreeCloud.prototype, 'close').mockImplementation(async function (this: PotreeCloud) {
      log.push('close');
      return originalClose.call(this);
    });
    const originalRm = fsp.rm;
    vi.spyOn(fsp, 'rm').mockImplementation(async (path, options) => {
      log.push(path === workPath ? 'rm:work' : 'rm:other');
      return originalRm(path, options);
    });

    // 0・1 は済み、2 は失敗が応答されてから shutdown する(cloudPrepare は来た順に 1 つずつ)。
    const p0 = reader.request('cloudPrepare', { dataset: 0 });
    const p1 = reader.request('cloudPrepare', { dataset: 1 });
    const p2 = reader.request('cloudPrepare', { dataset: 2 });
    const p3 = reader.request('cloudPrepare', { dataset: 3 });
    expect((await p0.response).ok).toBe(true);
    expect((await p1.response).ok).toBe(true);
    expect((await p2.response).ok).toBe(false);
    // 4 は列の外(cloudNode)から準備を始め、shutdown の間に失敗させる。
    const n4 = reader.request('cloudNode', { dataset: 4, node: 'r' });
    await vi.waitFor(() => expect(started).toEqual(new Set([0, 1, 2, 3, 4])));
    expect(workPath).not.toBeNull();

    let settled = false;
    const shutdown = reader.service.shutdown().then(
      () => (settled = true),
      (error: unknown) => {
        settled = true;
        throw error;
      },
    );
    await new Promise((r) => setTimeout(r, 20));
    // 1. 準備中が済むまでは作業領域を消さず、shutdown も済まない。
    expect(log.filter((e) => e === 'rm:work')).toEqual([]);
    expect(settled).toBe(false);

    release4();
    release3();
    // 2. 準備中の失敗(4)があっても拒否せずに済み、close は 0・1・3 の 3 回。
    await expect(shutdown).resolves.toBe(true);
    expect(log.filter((e) => e === 'close')).toHaveLength(3);
    // 3. close の 3 回はどれも作業領域を消す rm より前。
    const rmIndex = log.indexOf('rm:work');
    expect(rmIndex).toBeGreaterThan(-1);
    expect(log.lastIndexOf('close')).toBeLessThan(rmIndex);
    expect((await errorOf(n4.response)).code).toBe('INTERNAL');
    await p3.response;
  });
});

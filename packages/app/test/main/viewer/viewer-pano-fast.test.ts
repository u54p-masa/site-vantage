// ViewerService の写真の段の取り寄せ(詳細設計 §43.4.2・§43.4.3。単体試験仕様 test-unit/pano-fast.yml)。通信の口・ディスクキャッシュ・PIN の読み手を偽物にする。
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { NVR_HEAD_GUESS_BYTES } from '../../../src/main/viewer/pano-nvr-index.ts';
import { VIEWER_PANO_PART_BYTES, ViewerService, type ViewerDiskPart, type ViewerDiskStore, type ViewerPinStore, type ViewerSource } from '../../../src/main/viewer/viewer-service.ts';
import { headerEntries, makeNvr } from '../ai/pano-fixtures.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const row = (id: number) => ({ id, dataset_id: 1, storage_file_path: `7/datasets_web/p/pano/${id}.nvr`, hidden: false, scs_location: [id, 2, 1.5], scs_orientation: [1, 0, 0, 0] });
/** kke と同じ段の形(段 0〜3 が一辺 128・256・512・1,024 px。見出しだけの JPEG)の正距円筒の .nvr。 */
const EQ = makeNvr(headerEntries('equirect', [128, 256, 512, 1024]));
/** 段 0 が先頭の 64 KiB に収まらない .nvr(段 0 のタイルを 3 KiB に膨らませる)。 */
const BIG = makeNvr(headerEntries('equirect', [128, 256, 512, 1024]).map((e, i) => (i < 32 ? new Uint8Array([...e, ...new Uint8Array(3000)]) : e)));

function source(files: Record<string, Uint8Array>, etag: string | null = '"e1"') {
  const calls: string[] = [];
  const pathOf = (ref: DataRef): string => ('storagePath' in ref ? ref.storagePath : 'sitePath' in ref ? ref.sitePath : 'prefixPath' in ref ? ref.prefixPath : '');
  const src: ViewerSource = {
    readApi: async () => enc(JSON.stringify(Object.keys(files).map((p) => row(Number(/(\d+)\.nvr$/.exec(p)![1]))))),
    probe: async (_d, ref) => {
      calls.push(`probe ${pathOf(ref).split('/').at(-1)}`);
      return { size: files[pathOf(ref)]!.byteLength, etag };
    },
    fetchTo: async (_d, ref, offset, size, sink: ByteSink) => {
      calls.push(`range ${pathOf(ref).split('/').at(-1)} ${offset}+${size}`);
      await sink.write(files[pathOf(ref)]!.subarray(offset, offset + size));
      return { length: size, sha256: '', etag, total: files[pathOf(ref)]!.byteLength };
    },
    datasetViews: () => [{ id: 1, label: 'a', streamable: true }],
    gridmapPath: () => null,
  };
  return { src, calls };
}

function disk(): ViewerDiskStore & { readonly records: Map<string, Uint8Array>; readonly reads: string[] } {
  const records = new Map<string, Uint8Array>();
  const reads: string[] = [];
  const key = (side: string, p: ViewerDiskPart): string => `${side}|${p.path}|${p.etag}|${p.size}|${p.offset}+${p.length}`;
  return {
    records,
    reads,
    read: async (side, p) => {
      reads.push(key(side, p));
      return records.get(key(side, p)) ?? null;
    },
    write: (side, p, bytes) => void records.set(key(side, p), bytes.slice()),
  };
}

const noWorker = (): PanoWorkerPort => {
  throw new Error('正距円筒の型で worker を使った');
};
const pinned = (over: Partial<ViewerPinStore> = {}): ViewerPinStore => ({ images: async () => null, pano: async () => null, gridmap: async () => null, tiledMaps: async () => null, tiledMap: async () => null, ...over });
const P1 = '7/datasets_web/p/pano/1.nvr';

describe('UT-5510 正距円筒の型は probe・末尾と先頭(同時)で目次と段 0 を読み、段のタイルの列を返す', () => {
  it('粗いは段 0(一辺 128)を先頭の当て推量から返し、中くらい・細かいは段 1・段 2 を範囲で 1 本ずつ読む。worker を使わない', async () => {
    const { src, calls } = source({ [P1]: EQ });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const coarse = await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    expect(coarse.ok && coarse.value.kind === 'tiles' && [coarse.value.level, coarse.value.tileWidth, coarse.value.columns, coarse.value.rows, coarse.value.tiles.length]).toEqual([0, 128, 8, 4, 32]);
    const medium = await s.panoImage({ handle: 5, imageId: 1, stage: 'medium' });
    const fine = await s.panoImage({ handle: 5, imageId: 1, stage: 'fine' });
    expect(medium.ok && medium.value.kind === 'tiles' && [medium.value.level, medium.value.tileWidth]).toEqual([1, 256]);
    expect(fine.ok && fine.value.kind === 'tiles' && [fine.value.level, fine.value.tileWidth]).toEqual([2, 512]);
    expect(calls[0]).toBe('probe 1.nvr');
    expect(calls.slice(1, 3).sort()).toEqual([`range 1.nvr 0+${Math.min(EQ.byteLength, NVR_HEAD_GUESS_BYTES)}`, `range 1.nvr ${EQ.byteLength - 2048}+2048`].sort());
    expect(calls).toHaveLength(5);
    expect(calls.filter((c) => c.startsWith('probe'))).toHaveLength(1);
    expect(s.stats().pano).toMatchObject({ requests: 5, memory: 3 });
  });
  it('段 0 が先頭に収まらなければ段 0 を範囲で読む', async () => {
    const { src, calls } = source({ [P1]: BIG });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    expect((await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).ok).toBe(true);
    expect(calls.filter((c) => c.startsWith('range 1.nvr 4+'))).toHaveLength(1);
  });
});

describe('UT-5511 段はメモリ → PIN の全体 → ディスクキャッシュ → IVION の順に引き、IVION から読んだ範囲をディスクキャッシュへ書く', () => {
  it('a 1 回目に書いた末尾と段を、開き直した 2 回目は probe だけで引く', async () => {
    const d = disk();
    const first = source({ [P1]: EQ });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: first.src, pinned: null, offline: false, disk: d });
    for (const stage of ['coarse', 'medium', 'fine'] as const) expect((await s.panoImage({ handle: 5, imageId: 1, stage })).ok).toBe(true);
    expect([...d.records.keys()].every((k) => k.startsWith(`pano|${P1}|"e1"|${EQ.byteLength}|`))).toBe(true);
    expect(d.records.size).toBe(4);
    const second = source({ [P1]: EQ });
    s.siteOpened({ siteId: 7, handle: 6, source: second.src, pinned: null, offline: false, disk: d });
    for (const stage of ['coarse', 'medium', 'fine'] as const) expect((await s.panoImage({ handle: 6, imageId: 1, stage })).ok).toBe(true);
    expect(second.calls).toEqual(['probe 1.nvr']);
    expect(s.stats().pano.disk).toBe(4);
  });
  it('b ETag が替わると前の記録に当たらず IVION から読む', async () => {
    const d = disk();
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: source({ [P1]: EQ }).src, pinned: null, offline: false, disk: d });
    await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    const changed = source({ [P1]: EQ }, '"e2"');
    s.siteOpened({ siteId: 7, handle: 6, source: changed.src, pinned: null, offline: false, disk: d });
    await s.panoImage({ handle: 6, imageId: 1, stage: 'coarse' });
    expect(changed.calls.filter((c) => c.startsWith('range'))).toHaveLength(2);
  });
  it('c PIN の全体があれば通信せず、ディスクキャッシュへ書かない。オフラインでも PIN から読む', async () => {
    const d = disk();
    const { src, calls } = source({ [P1]: EQ });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ pano: async () => EQ, images: async () => enc(JSON.stringify([row(1)])) }), offline: true, disk: d });
    const fine = await s.panoImage({ handle: 5, imageId: 1, stage: 'fine' });
    expect(fine.ok && fine.value.kind === 'tiles' && fine.value.level).toBe(2);
    expect(calls).toEqual([]);
    expect(d.records.size).toBe(0);
    expect(s.stats().pano.pin).toBe(2);
  });
  it('d オフラインで PIN に無ければ offline', async () => {
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: source({ [P1]: EQ }).src, pinned: pinned({ images: async () => enc(JSON.stringify([row(1)])) }), offline: true, disk: disk() });
    expect(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'offline' } });
  });
});

describe('UT-5512 読めない目次・段の見出しの違いは skipped(panoCorrupt)、同じ段を同時に 2 本読まない', () => {
  it('a RVN の無い .nvr・段 1 の一辺が 2 倍でない .nvr', async () => {
    const broken = EQ.slice();
    broken[broken.byteLength - 1] = 0;
    const odd = makeNvr(headerEntries('equirect', [128, 200, 512, 1024]));
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: source({ [P1]: broken, '7/datasets_web/p/pano/2.nvr': odd }).src, pinned: null, offline: false });
    expect(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect((await s.panoImage({ handle: 5, imageId: 2, stage: 'coarse' })).ok).toBe(true);
    expect(await s.panoImage({ handle: 5, imageId: 2, stage: 'medium' })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
  });
  it('b 細かい段を同時に 2 回求めても段 2 の範囲は 1 本', async () => {
    const { src, calls } = source({ [P1]: EQ });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    const [a, b] = await Promise.all([s.panoImage({ handle: 5, imageId: 1, stage: 'fine' }), s.panoImage({ handle: 5, imageId: 1, stage: 'fine' })]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls.filter((c) => c.startsWith('range'))).toHaveLength(3);
  });
  it('c メモリの段は合計 64 MiB まで', () => {
    expect(VIEWER_PANO_PART_BYTES).toBe(64 * 1024 * 1024);
  });
});

/** 2 × 2 の 8 bit RGB の PNG(画素 = [mm & 0xff, mm >> 8, 0])。CRC は読まないので 0。 */
function depthPng(mm: number): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.byteLength);
    new DataView(out.buffer).setUint32(0, data.byteLength);
    out.set(enc(type), 4);
    out.set(data, 8);
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, 2);
  new DataView(ihdr.buffer).setUint32(4, 2);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = [0, mm & 0xff, mm >> 8, 0, mm & 0xff, mm >> 8, 0];
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Uint8Array.from([...row, ...row]))), chunk('IEND', new Uint8Array(0))];
  return Uint8Array.from(parts.flatMap((x) => [...x]));
}

describe('UT-5513 panoDepth は写真と同じ目次から奥行きの段(エントリ 128〜159)の範囲だけを読み、ディスクキャッシュに載せる', () => {
  it('1 回目は段 4 の範囲を 1 本読み、開き直した 2 回目は probe だけ。キューブの型は null', async () => {
    const entries = headerEntries('equirect', [128, 256, 512, 1024]).map((e, i) => (i >= 128 ? depthPng(1000 + i) : e));
    const nvr = makeNvr(entries);
    const d = disk();
    const first = source({ [P1]: nvr });
    const s = new ViewerService({ createWorker: noWorker });
    s.siteOpened({ siteId: 7, handle: 5, source: first.src, pinned: null, offline: false, disk: d });
    const r = await s.panoDepth({ handle: 5, imageId: 1 });
    expect(r.ok && r.value !== null && [r.value.width, r.value.height, r.value.mm[0], r.value.mm[2]]).toEqual([16, 8, 1128, 1129]);
    const depthStart = 4 + entries.slice(0, 128).reduce((n, e) => n + e.byteLength, 0);
    expect(first.calls.filter((c) => c.startsWith(`range 1.nvr ${depthStart}+`))).toHaveLength(1);
    const second = source({ [P1]: nvr });
    s.siteOpened({ siteId: 7, handle: 6, source: second.src, pinned: null, offline: false, disk: d });
    expect((await s.panoDepth({ handle: 6, imageId: 1 })).ok).toBe(true);
    expect(second.calls).toEqual(['probe 1.nvr']);
    const cube = makeNvr(headerEntries('cubemap', [64, 128, 256, 512]));
    s.siteOpened({ siteId: 7, handle: 7, source: source({ [P1]: cube }).src, pinned: null, offline: false });
    expect(await s.panoDepth({ handle: 7, imageId: 1 })).toEqual({ ok: true, value: null });
  });
});

describe('UT-9555 正距円筒の応えは panoPatches が値を返すと patches を添え、null・空・deps が無いときは今と同じ(patches の鍵が無い。詳細設計 §73.14.2)', () => {
  const PATCHES = [{ region: 3, bytes: Uint8Array.from([0xff, 0xd8, 1]) }];
  it('UT-9555 a. 覚えているプレビューの地点は、どの段でも patches を添える。panoPatches には handle と imageId を渡す', async () => {
    const { src } = source({ [P1]: EQ });
    const asked: [number, number][] = [];
    const s = new ViewerService({ createWorker: noWorker, panoPatches: (handle, imageId) => (asked.push([handle, imageId]), PATCHES) });
    s.siteOpened({ siteId: 1, handle: 5, source: src, pinned: null, offline: false });
    for (const stage of ['coarse', 'medium', 'fine'] as const) {
      const r = await s.panoImage({ handle: 5, imageId: 1, stage });
      expect(r.ok && r.value.kind === 'tiles' && r.value.patches, stage).toEqual(PATCHES);
    }
    expect(asked).toEqual([
      [5, 1],
      [5, 1],
      [5, 1],
    ]);
  });
  it('UT-9555 b. null・空の列・deps が無い(IVION のサイトと同じ)ときは鍵ごと無く、応えは deps の無いときと同じ', async () => {
    const plain = new ViewerService({ createWorker: noWorker });
    plain.siteOpened({ siteId: 7, handle: 5, source: source({ [P1]: EQ }).src, pinned: null, offline: false });
    const base = await plain.panoImage({ handle: 5, imageId: 1, stage: 'medium' });
    expect(base.ok && Object.keys(base.value).sort()).toEqual(['columns', 'kind', 'level', 'rows', 'tileHeight', 'tileWidth', 'tiles']);
    for (const value of [null, []]) {
      const s = new ViewerService({ createWorker: noWorker, panoPatches: () => value });
      s.siteOpened({ siteId: 7, handle: 5, source: source({ [P1]: EQ }).src, pinned: null, offline: false });
      const r = await s.panoImage({ handle: 5, imageId: 1, stage: 'medium' });
      expect(r, JSON.stringify(value)).toEqual(base);
      expect(r.ok && 'patches' in r.value).toBe(false);
    }
  });
});

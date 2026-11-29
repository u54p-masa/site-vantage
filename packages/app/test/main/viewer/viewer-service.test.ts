// ViewerService(詳細設計 §21.3.1。単体試験仕様 test-unit/pano-map.yml)。通信の口・PIN の読み手・worker を偽物にする。
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import type { PanoRequest, PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { VIEWER_NVR_KEEP, ViewerService, type ViewerPinStore, type ViewerSource } from '../../../src/main/viewer/viewer-service.ts';
import { headerEntries, makeNvr } from '../ai/pano-fixtures.ts';

/** キューブの型の .nvr(段ごとの範囲の読みを使わず、全体を worker で組み直す経路。詳細設計 §43.4.2)。 */
const CUBE = makeNvr(headerEntries('cubemap', [64, 128, 256, 512]));
const lenByte = (b: Uint8Array): number => b.byteLength & 0xff;

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
const YAML = enc('resolution: 0.05\norigin: [0, 0, 0]\n');

const row = (id: number, datasetId = 1, extra: Record<string, unknown> = {}) => ({
  id,
  dataset_id: datasetId,
  storage_file_path: `7/datasets_web/p/pano/${id}.nvr`,
  hidden: false,
  scs_location: [id, 2, 1.5],
  scs_orientation: [1, 0, 0, 0],
  ...extra,
});

interface FakeSource extends ViewerSource {
  readonly calls: { api: string[]; fetch: string[]; ranges: { path: string; offset: number; size: number }[] };
}

function source(rows: unknown[], files: Record<string, Uint8Array> = {}): FakeSource {
  const calls = { api: [] as string[], fetch: [] as string[], ranges: [] as { path: string; offset: number; size: number }[] };
  const pathOf = (ref: DataRef): string => ('storagePath' in ref ? ref.storagePath : 'prefixPath' in ref ? ref.prefixPath : '');
  const nvr = (path: string): Uint8Array | undefined => files[path] ?? (path.endsWith('.nvr') ? CUBE : undefined);
  return {
    calls,
    readApi: async (kind) => {
      calls.api.push(kind);
      return enc(JSON.stringify(rows));
    },
    probe: async (_d, ref) => {
      const b = nvr(pathOf(ref));
      if (b === undefined) throw new IvionError('notFound', { status: 404 });
      return { size: b.byteLength, etag: null };
    },
    fetchTo: async (_d, ref, offset, size, sink: ByteSink) => {
      calls.fetch.push(pathOf(ref));
      calls.ranges.push({ path: pathOf(ref), offset, size });
      await sink.write(nvr(pathOf(ref))!.subarray(offset, offset + size));
      return { length: size, sha256: '', etag: null, total: size };
    },
    datasetViews: () => [
      { id: 1, label: 'a', streamable: true },
      { id: 2, label: 'b', streamable: true },
      { id: 3, label: 'c', streamable: false },
    ],
    gridmapPath: (id) => (id === 1 ? 'maps/m.png' : null),
  };
}

type Behaviour = 'ok' | 'fail' | 'silent';

function worker(behaviour: () => Behaviour = () => 'ok'): { readonly port: PanoWorkerPort; readonly posted: PanoRequest[]; created: number; terminated: number; crash(): void } {
  const listeners = new Map<string, ((v: unknown) => void)[]>();
  const posted: PanoRequest[] = [];
  const state = {
    posted,
    created: 0,
    terminated: 0,
    crash: () => for_(listeners.get('exit'), 1),
    port: {
      postMessage(message: PanoRequest) {
        posted.push(message);
        if (message.type !== 'viewPano') return;
        const b = behaviour();
        if (b === 'silent') return;
        const reply: PanoResponse = b === 'ok' ? { type: 'viewPano', requestId: message.requestId, jpeg: Uint8Array.from([message.nvr.byteLength]), width: message.width, height: message.width / 2 } : { type: 'failure', requestId: message.requestId, reason: 'panoCorrupt' };
        queueMicrotask(() => for_(listeners.get('message'), reply));
      },
      on(event: 'message' | 'error' | 'exit', listener: (v: unknown) => void) {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        return this;
      },
      async terminate() {
        state.terminated++;
        return 0;
      },
    } as PanoWorkerPort,
  };
  return state;
}
const for_ = (fns: ((v: unknown) => void)[] | undefined, v: unknown): void => fns?.forEach((f) => f(v));

function service(w = worker()) {
  let created = 0;
  const s = new ViewerService({ createWorker: () => (created++, w.port) });
  return { s, w, created: () => created };
}

const pinned = (over: Partial<ViewerPinStore> = {}): ViewerPinStore => ({ images: async () => null, pano: async () => null, gridmap: async () => null, tiledMaps: async () => null, tiledMap: async () => null, ...over });

describe('UT-2915 panoramas は接続中は images を 1 回だけ読み、撮影位置と向きの分かる表示できるデータセットの行を返す', () => {
  it('storagePath を出さず、データセットの絞り込みと行の読み方は listPanoramas のまま', async () => {
    const { s } = service();
    const src = source([row(1), row(2, 3), row(3, 1, { scs_location: null }), row(4, 2, { hidden: true })]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const a = await s.panoramas(5);
    const b = await s.panoramas(5);
    expect(a).toEqual(b);
    expect(a).toEqual({ ok: true, value: { reason: null, panos: [{ imageId: 1, datasetId: 1, position: [1, 2, 1.5], quaternion: [1, 0, 0, 0], hidden: false, floorZ: null }, { imageId: 4, datasetId: 2, position: [4, 2, 1.5], quaternion: [1, 0, 0, 0], hidden: true, floorZ: null }] } });
    expect(src.calls.api).toEqual(['images']);
    expect(JSON.stringify(a)).not.toContain('storage');
  });
});

describe('UT-2916 キャッシュから開いたサイトは PIN に残した images の本文を読み、無ければ notPinned', () => {
  it('a 本文があれば同じ読み方で返し、IVION の images を読まない', async () => {
    const { s } = service();
    const src = source([]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ images: async () => enc(JSON.stringify([{ ...row(8), storage_file_path: '8.nvr' }])) }), offline: true });
    const r = await s.panoramas(5);
    expect(r.ok && r.value.panos.map((p) => p.imageId)).toEqual([8]);
    expect(src.calls.api).toEqual([]);
  });
  it('b 本文が無い・PIN が無いと panos は空で reason が notPinned', async () => {
    const { s } = service();
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1)]), pinned: pinned(), offline: true });
    expect(await s.panoramas(5)).toEqual({ ok: true, value: { panos: [], reason: 'notPinned' } });
    s.siteOpened({ siteId: 7, handle: 6, source: source([row(1)]), pinned: null, offline: true });
    expect(await s.panoramas(6)).toEqual({ ok: true, value: { panos: [], reason: 'notPinned' } });
  });
});

describe('UT-2917 開いていない番号・閉じた後・読みの途中で閉じると aborted', () => {
  it('違う番号、siteClosed の後、読みの途中の閉じ', async () => {
    const { s } = service();
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1)]), pinned: null, offline: false });
    expect(await s.panoramas(6)).toEqual({ ok: false, error: { kind: 'aborted' } });
    const pending = s.panoramas(5);
    s.siteClosed();
    expect(await pending).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(await s.floorMaps(5)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-2918 panoImage は PIN の記録の .nvr を IVION より先に使い、キューブの型は worker で段の横幅の JPEG にする', () => {
  it('粗い 1,024・細かい 4,096 で worker へ写しを渡し、IVION から読まない', async () => {
    const { s, w } = service();
    const src = source([row(1)]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ pano: async (id) => (id === 1 ? CUBE : null) }), offline: false });
    const coarse = await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    const fine = await s.panoImage({ handle: 5, imageId: 1, stage: 'fine' });
    expect(coarse).toEqual({ ok: true, value: { kind: 'jpeg', level: null, jpeg: Uint8Array.from([lenByte(CUBE)]), width: 1024, height: 512 } });
    expect(fine.ok && fine.value.kind === 'jpeg' && fine.value.width).toBe(4096);
    expect(src.calls.fetch).toEqual([]);
    expect(w.posted.map((m) => (m.type === 'viewPano' ? m.width : 0))).toEqual([1024, 4096]);
  });
});

describe('UT-2919 PIN に無い .nvr は接続中だけ IVION から読み、キャッシュから開いたサイトでは offline', () => {
  it('a 接続中は fetchNvr、b オフラインは offline', async () => {
    const { s } = service();
    const src = source([row(1)]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned(), offline: false });
    expect((await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).ok).toBe(true);
    expect(new Set(src.calls.fetch)).toEqual(new Set(['7/datasets_web/p/pano/1.nvr']));
    s.siteOpened({ siteId: 7, handle: 6, source: source([]), pinned: pinned({ images: async () => enc(JSON.stringify([row(1)])) }), offline: true });
    expect(await s.panoImage({ handle: 6, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'offline' } });
  });
});

describe('UT-2920 一覧に無い画像は notFound', () => {
  it('撮影位置の無い行の画像と知らない ID', async () => {
    const { s } = service();
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1), row(2, 1, { scs_orientation: null })]), pinned: null, offline: false });
    expect(await s.panoImage({ handle: 5, imageId: 2, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await s.panoImage({ handle: 5, imageId: 99, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'notFound' } });
  });
});

describe('UT-2921 .nvr はメモリに 2 枚まで持ち、3 枚目で最も古いものを捨てる', () => {
  it('1・2・1・3・2 の順で読むと IVION から読むのは 1・2・3・2', async () => {
    expect(VIEWER_NVR_KEEP).toBe(2);
    const { s } = service();
    const src = source([row(1), row(2), row(3)]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    for (const id of [1, 2, 1, 3, 2]) expect((await s.panoImage({ handle: 5, imageId: id, stage: 'coarse' })).ok).toBe(true);
    // 全体の読み(先頭から全長)だけを数える(目次の末尾の読みは除く)。
    expect(src.calls.ranges.filter((r) => r.offset === 0 && r.size === CUBE.byteLength).map((r) => r.path.split('/').at(-1))).toEqual(['1.nvr', '2.nvr', '3.nvr', '2.nvr']);
  });
});

describe('UT-2922 worker の失敗は skipped(panoCorrupt)で、worker は 1 本を使い回す', () => {
  it('失敗の後も同じ worker で次を受ける', async () => {
    let n = 0;
    const { s, created } = service(worker(() => (n++ === 0 ? 'fail' : 'ok')));
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1)]), pinned: null, offline: false });
    expect(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect((await s.panoImage({ handle: 5, imageId: 1, stage: 'fine' })).ok).toBe(true);
    expect(created()).toBe(1);
  });
});

describe('UT-2923 floorMaps は PIN の置き方を先に使い、無ければ接続中だけ IVION から読み、結果を持つ', () => {
  it('a PIN にあれば IVION を読まず、2 度目は読み直さない', async () => {
    let reads = 0;
    const { s } = service();
    const src = source([], { 'maps/m.yaml': YAML, 'maps/m.png': PNG });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ gridmap: async (id) => (reads++, id === 1 ? { png: PNG, yaml: YAML } : null) }), offline: false });
    const r = await s.floorMaps(5);
    await s.floorMaps(5);
    expect(r).toEqual({ ok: true, value: { maps: [{ datasetId: 1, png: PNG, resolution: 0.05, origin: [0, 0, 0] }], skipped: [{ datasetId: 2, reason: 'noGridmap' }] } });
    expect(reads).toBe(2);
    expect(src.calls.fetch).toEqual([]);
  });
  it('b PIN に無ければ接続中は IVION から、オフラインは notPinned', async () => {
    const { s } = service();
    const src = source([], { 'maps/m.yaml': YAML, 'maps/m.png': PNG });
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    expect((await s.floorMaps(5)).ok).toBe(true);
    expect(src.calls.fetch).toEqual(['maps/m.yaml', 'maps/m.png']);
    s.siteOpened({ siteId: 7, handle: 6, source: src, pinned: pinned(), offline: true });
    expect(await s.floorMaps(6)).toEqual({ ok: true, value: { maps: [], skipped: [{ datasetId: 1, reason: 'notPinned' }, { datasetId: 2, reason: 'notPinned' }] } });
  });
});

describe('UT-2924 siteClosed は worker を止め、待っている写真の要求を aborted にする', () => {
  it('返事の無い worker の要求の途中で閉じる', async () => {
    const w = worker(() => 'silent');
    const { s } = service(w);
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1)]), pinned: null, offline: false });
    const pending = s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    await new Promise((r) => setTimeout(r, 0));
    s.siteClosed();
    expect(await pending).toEqual({ ok: false, error: { kind: 'aborted' } });
    expect(w.terminated).toBe(1);
  });
});

describe('UT-W1601 worker が落ちると待ちを解き、ログイン状態を失うと PIN だけを引く', () => {
  it('a worker の exit で aborted、次の要求で作り直す', async () => {
    const w = worker(() => 'silent');
    const { s, created } = service(w);
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1)]), pinned: null, offline: false });
    const pending = s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    await new Promise((r) => setTimeout(r, 0));
    w.crash();
    expect(await pending).toEqual({ ok: false, error: { kind: 'aborted' } });
    void s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    await new Promise((r) => setTimeout(r, 0));
    expect(created()).toBe(2);
  });
  it('b sessionLost の後は IVION から読まず、PIN に無い .nvr は offline', async () => {
    const { s } = service();
    const src = source([row(1)]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ images: async () => enc(JSON.stringify([row(1)])) }), offline: false });
    s.sessionLost();
    expect(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' })).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(src.calls.api).toEqual([]);
    s.sessionLost();
  });
});

/** カラーの地図の行(kke の tiled_maps の形)。四分木は根と子 1 つ(2 ノード)。 */
const tiledRow = (id: number) => ({ id, floor_id: 3000 + id, type: 'TILED_PYRAMID', outdoor: false, storage_file_path: `7/datasets_web/bundle_b/maps/building_1/maps-${id}.nvr`, map_size_m: 8, tile_size_px: 256, max_depth: 1, quadtree: '1', scs_location: [0, 0, 0], scs_orientation: [1, 0, 0, 0] });
const TILES = [Uint8Array.from([0x89, 1]), Uint8Array.from([0x89, 2])];

/** tiled_maps と bundle の下の .nvr を持つ偽の通信の口(images は空)。 */
function tiledSource(status: number | null = null, files: Record<string, Uint8Array> = {}): FakeSource {
  const base = source([]);
  const nvrOf = (ref: DataRef): Uint8Array | undefined => ('sitePath' in ref ? (files[ref.sitePath] ?? makeNvr(TILES)) : undefined);
  return {
    ...base,
    readApi: async (kind) => {
      base.calls.api.push(kind);
      if (kind !== 'tiled_maps') return enc('[]');
      if (status !== null) throw new IvionError(status === 404 ? 'notFound' : 'server', { status });
      return enc(JSON.stringify([tiledRow(1), tiledRow(2), tiledRow(3)]));
    },
    probe: async (_d, ref) => {
      const b = nvrOf(ref);
      if (b === undefined) throw new IvionError('notFound', { status: 404 });
      return { size: b.byteLength, etag: null };
    },
    fetchTo: async (_d, ref, offset, size, sink: ByteSink) => {
      base.calls.fetch.push('sitePath' in ref ? ref.sitePath : '');
      await sink.write(nvrOf(ref)!.subarray(offset, offset + size));
      return { length: size, sha256: '', etag: null, total: size };
    },
  };
}

/** 範囲の要求を記録する(どの地図の、どの位置から何バイト)。 */
const ranges = (src: FakeSource): string[] => src.calls.fetch;

/** tiled_maps と bundle の下の .nvr を持つ偽の通信の口(範囲を `<ファイル>@<位置>+<長さ>` で記録する)。 */
function rangeSource(files: Record<string, Uint8Array> = {}, failAt: number | null = null): FakeSource & { probes: number } {
  const base = tiledSource(null, files);
  const nvrOf = (ref: DataRef): Uint8Array => ('sitePath' in ref ? (files[ref.sitePath] ?? makeNvr(TILES)) : new Uint8Array(0));
  const out = {
    ...base,
    probes: 0,
    probe: async (_d: number, ref: DataRef) => {
      out.probes++;
      return { size: nvrOf(ref).byteLength, etag: null };
    },
    fetchTo: async (_d: number, ref: DataRef, offset: number, size: number, sink: ByteSink) => {
      base.calls.fetch.push(`${'sitePath' in ref ? ref.sitePath.slice(-10) : ''}@${offset}+${size}`);
      if (offset === failAt) throw new IvionError('network');
      await sink.write(nvrOf(ref).subarray(offset, offset + size));
      return { length: size, sha256: '', etag: null, total: size };
    },
  };
  return out;
}

/** 目次の要求(末尾 42 + 4 × 2 = 50 バイト)と、エントリ 0(位置 4・2 バイト)・エントリ 1(位置 6・2 バイト)。 */
const TAIL = (n: number) => `maps-${n}.nvr@${makeNvr(TILES).byteLength - 50}+50`;

describe('UT-4703 tiledMaps はカラーの地図の諸元をパス無しで返し、接続中は返す前に全階の目次の読みを始める。floorMaps は諸元を載せない', () => {
  it('a 諸元・目次の先読み・floorMaps', async () => {
    const { s } = service();
    const src = rangeSource();
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const r = await s.tiledMaps(5);
    expect(r.ok && r.value.map((t) => [t.id, t.floorId, t.depth])).toEqual([[1, '3001', 1], [2, '3002', 1], [3, '3003', 1]]);
    expect(JSON.stringify(r)).not.toContain('datasets_web');
    await new Promise((x) => setTimeout(x, 0));
    expect(src.probes).toBe(3);
    expect(ranges(src)).toEqual([TAIL(1), TAIL(2), TAIL(3)]);
    const f = await s.floorMaps(5);
    expect(f.ok && 'tiled' in f.value).toBe(false);
  });
  it('b オフラインは目次を読まない・c tiled_maps が 404・500 なら空', async () => {
    const { s } = service();
    const src = rangeSource();
    s.siteOpened({ siteId: 7, handle: 6, source: src, pinned: pinned({ tiledMaps: async () => enc(JSON.stringify([tiledRow(1)])) }), offline: true });
    const r = await s.tiledMaps(6);
    expect(r.ok && r.value.map((t) => t.id)).toEqual([1]);
    expect(src.probes).toBe(0);
    for (const status of [404, 500]) {
      s.siteOpened({ siteId: 7, handle: 5, source: tiledSource(status), pinned: null, offline: false });
      expect(await s.tiledMaps(5)).toEqual({ ok: true, value: [] });
    }
    expect(await s.tiledMaps(99)).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
});

describe('UT-4704 tiledMap は接続中、目次を 1 回だけ読み、求めたノードのエントリだけを範囲の要求で読んで持つ', () => {
  it('a 求めたノードだけ・2 度目は読まない・ノードの数以上は返さない', async () => {
    const { s } = service();
    const src = rangeSource();
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const r = await s.tiledMap({ handle: 5, mapId: 1, nodes: [1, 5] });
    expect(r.ok && r.value.tiles.map((t) => [t.node, ...t.png])).toEqual([[1, ...TILES[1]!]]);
    expect(ranges(src)).toEqual([TAIL(1), 'maps-1.nvr@6+2']);
    const again = await s.tiledMap({ handle: 5, mapId: 1, nodes: [0, 1] });
    expect(again.ok && again.value.tiles.map((t) => [t.node, ...t.png])).toEqual([[0, ...TILES[0]!], [1, ...TILES[1]!]]);
    expect(ranges(src)).toEqual([TAIL(1), 'maps-1.nvr@6+2', 'maps-1.nvr@4+2']);
    expect(src.probes).toBe(1);
  });
  it('b 同時の要求は同じエントリを 1 回だけ読む・同時 8 本まで', async () => {
    const big = Array.from({ length: 21 }, (_, k) => Uint8Array.from([0x89, k]));
    const file = '7/datasets_web/bundle_b/maps/building_1/maps-1.nvr';
    const { s } = service();
    const src = rangeSource({ [file]: makeNvr(big) });
    let running = 0;
    let peak = 0;
    const fetchTo = src.fetchTo;
    src.fetchTo = async (...a: Parameters<typeof fetchTo>) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((x) => setTimeout(x, 1));
      try {
        return await fetchTo(...a);
      } finally {
        running--;
      }
    };
    s.siteOpened({ siteId: 7, handle: 5, source: { ...src, readApi: async () => enc(JSON.stringify([{ ...tiledRow(1), max_depth: 2, quadtree: 'fffff' }])) }, pinned: null, offline: false });
    const nodes = Array.from({ length: 21 }, (_, k) => k);
    const [x, y] = await Promise.all([s.tiledMap({ handle: 5, mapId: 1, nodes }), s.tiledMap({ handle: 5, mapId: 1, nodes: [3] })]);
    expect(x.ok && x.value.tiles.length).toBe(21);
    expect(y.ok && y.value.tiles.map((t) => t.node)).toEqual([3]);
    expect(ranges(src).filter((f) => !f.endsWith('+126'))).toHaveLength(21);
    expect(peak).toBeLessThanOrEqual(8);
  });
  it('c 読めないエントリは返さず次に読み直す・目次が合わなければ skipped・通信の失敗は理由を返して次に読み直す', async () => {
    const { s } = service();
    const src = rangeSource({}, 6);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const r = await s.tiledMap({ handle: 5, mapId: 1, nodes: [0, 1] });
    expect(r.ok && r.value.tiles.map((t) => t.node)).toEqual([0]);
    await s.tiledMap({ handle: 5, mapId: 1, nodes: [1] });
    expect(ranges(src).filter((f) => f === 'maps-1.nvr@6+2')).toHaveLength(2);
    const bad = makeNvr(TILES);
    bad[bad.length - 1] = 0;
    s.siteOpened({ siteId: 7, handle: 6, source: rangeSource({ '7/datasets_web/bundle_b/maps/building_1/maps-1.nvr': bad }), pinned: null, offline: false });
    expect(await s.tiledMap({ handle: 6, mapId: 1, nodes: [0] })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    const flaky = rangeSource({}, makeNvr(TILES).byteLength - 50);
    s.siteOpened({ siteId: 7, handle: 7, source: flaky, pinned: null, offline: false });
    expect(await s.tiledMap({ handle: 7, mapId: 1, nodes: [0] })).toEqual({ ok: false, error: { kind: 'network' } });
    await s.tiledMap({ handle: 7, mapId: 1, nodes: [0] });
    expect(flaky.probes).toBe(2);
  });
});

describe('UT-4705 tiledMap は PIN にファイルがあれば範囲の要求をせずに分けて返し、オフラインで PIN に無ければ offline、2 階まで持つ', () => {
  it('a PIN・b オフライン・c 一覧に無い ID・閉じた番号・エントリの数の違い', async () => {
    const { s } = service();
    const src = rangeSource();
    let opened = 0;
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ tiledMap: async (id) => (opened++, id === 1 ? makeNvr(TILES) : id === 2 ? makeNvr([TILES[0]!]) : null) }), offline: false });
    const r = await s.tiledMap({ handle: 5, mapId: 1, nodes: [1, 0] });
    expect(r.ok && r.value.tiles.map((t) => [t.node, ...t.png])).toEqual([[1, ...TILES[1]!], [0, ...TILES[0]!]]);
    expect(ranges(src)).toEqual([]);
    expect(await s.tiledMap({ handle: 5, mapId: 2, nodes: [0] })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect(await s.tiledMap({ handle: 5, mapId: 99, nodes: [0] })).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await s.tiledMap({ handle: 9, mapId: 1, nodes: [0] })).toEqual({ ok: false, error: { kind: 'aborted' } });
    s.siteOpened({ siteId: 7, handle: 6, source: src, pinned: pinned({ tiledMaps: async () => enc(JSON.stringify([tiledRow(1), tiledRow(2)])), tiledMap: async (id) => (id === 1 ? makeNvr(TILES) : null) }), offline: true });
    expect((await s.tiledMap({ handle: 6, mapId: 1, nodes: [0] })).ok).toBe(true);
    expect(await s.tiledMap({ handle: 6, mapId: 2, nodes: [0] })).toEqual({ ok: false, error: { kind: 'offline' } });
  });
  it('d 3 階目で最も古い階を捨てる(PIN を読み直す)', async () => {
    const { s } = service();
    let opened = 0;
    s.siteOpened({ siteId: 7, handle: 5, source: rangeSource(), pinned: pinned({ tiledMap: async () => (opened++, makeNvr(TILES)) }), offline: false });
    for (const id of [1, 2, 1, 3, 2]) await s.tiledMap({ handle: 5, mapId: id, nodes: [0] });
    expect(opened).toBe(4);
  });
});

describe('UT-4338 panoDepth は写真と同じ順(PIN → IVION)で .nvr を引き、奥行きの段を mm にし、段が無ければ null', () => {
  it('a PIN の .nvr の奥行き・b 奥行きの段の無い .nvr・c オフラインで PIN に無い・d 知らない ID・e 開いていない番号', async () => {
    const { s } = service();
    const tile = makeNvr(Array.from({ length: 160 }, (_, i) => (i >= 128 ? pngTile() : new Uint8Array([1]))));
    s.siteOpened({ siteId: 7, handle: 5, source: source([row(1), row(2)]), pinned: pinned({ pano: async (id) => (id === 1 ? tile : null) }), offline: false });
    const a = await s.panoDepth({ handle: 5, imageId: 1 });
    expect(a.ok && a.value !== null && [a.value.width, a.value.height, a.value.mm[0]]).toEqual([8, 4, 1000]);
    expect(await s.panoDepth({ handle: 5, imageId: 2 })).toEqual({ ok: true, value: null });
    expect(await s.panoDepth({ handle: 5, imageId: 99 })).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await s.panoDepth({ handle: 4, imageId: 1 })).toEqual({ ok: false, error: { kind: 'aborted' } });
    s.siteOpened({ siteId: 7, handle: 6, source: source([]), pinned: pinned({ images: async () => enc(JSON.stringify([row(1)])) }), offline: true });
    expect(await s.panoDepth({ handle: 6, imageId: 1 })).toEqual({ ok: false, error: { kind: 'offline' } });
  });
});

/** 1 × 1 の RGB の PNG(値 1,000 mm = R 232・G 3)。 */
function pngTile(): Uint8Array {
  const chunk = (tag: string, data: Uint8Array): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(tag, 'ascii'), Buffer.from(data), Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from([0, 232, 3, 0]))), chunk('IEND', new Uint8Array())]));
}

describe('UT-9555 c. キューブの型の応えには patches を添えない(差し替えは worker の中で済ませ、JPEG だけを返す。詳細設計 §73.14.5)', () => {
  it('UT-9555 c. キューブの型', async () => {
    const w = worker();
    let asked = 0;
    const s = new ViewerService({ createWorker: () => w.port, panoPatches: () => (asked++, [{ region: 0, bytes: Uint8Array.from([1]) }]) });
    s.siteOpened({ siteId: 1, handle: 5, source: source([row(1)]), pinned: pinned({ pano: async (id) => (id === 1 ? CUBE : null) }), offline: false });
    const r = await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    expect(r).toEqual({ ok: true, value: { kind: 'jpeg', level: null, jpeg: Uint8Array.from([lenByte(CUBE)]), width: 1024, height: 512 } });
    expect(asked).toBe(1);
  });
});

describe('UT-9577 キューブの型は panoPatches が値を返すと worker の頼みに replace を写しで渡し、null・空・deps が無いときは replace の鍵を持たない(詳細設計 §73.14.5)', () => {
  const cubeSite = (s: ViewerService): void => s.siteOpened({ siteId: 1, handle: 5, source: source([row(1), row(2)]), pinned: pinned({ pano: async (id) => (id <= 2 ? CUBE : null) }), offline: false });
  it('a どの段でも、覚えている地点の頼みに同じ中身の replace を添える。panoPatches には handle と imageId を渡し、覚えのバイト列は写しを transfer して手放さない', async () => {
    const w = worker();
    const kept = [{ region: 3, bytes: Uint8Array.from([9, 8, 7]) }, { region: 47, bytes: Uint8Array.from([6]) }];
    const asked: [number, number][] = [];
    const transfers: ArrayBuffer[][] = [];
    const post = w.port.postMessage.bind(w.port);
    w.port.postMessage = ((message: PanoRequest, transfer: ArrayBuffer[]) => (transfers.push(transfer), post(message, transfer))) as typeof w.port.postMessage;
    const s = new ViewerService({ createWorker: () => w.port, panoPatches: (handle, imageId) => (asked.push([handle, imageId]), imageId === 1 ? kept : null) });
    cubeSite(s);
    for (const stage of ['coarse', 'medium', 'fine'] as const) {
      const r = await s.panoImage({ handle: 5, imageId: 1, stage });
      expect(r.ok && r.value.kind === 'jpeg' && !('patches' in r.value)).toBe(true);
    }
    expect(asked).toEqual([[5, 1], [5, 1], [5, 1]]);
    const views = w.posted.filter((m) => m.type === 'viewPano');
    expect(views.map((m) => [m.width, m.replace?.map((p) => [p.region, ...p.bytes])])).toEqual([
      [1024, [[3, 9, 8, 7], [47, 6]]],
      [2048, [[3, 9, 8, 7], [47, 6]]],
      [4096, [[3, 9, 8, 7], [47, 6]]],
    ]);
    for (const [i, m] of views.entries()) {
      expect(m.replace?.every((p, j) => p.bytes !== kept[j]?.bytes && p.bytes.buffer !== kept[j]?.bytes.buffer)).toBe(true);
      expect(transfers[i]).toEqual([m.nvr.buffer, ...(m.replace ?? []).map((p) => p.bytes.buffer)]);
    }
    expect(kept.map((p) => [...p.bytes])).toEqual([[9, 8, 7], [6]]);
  });
  it('b null・空の列・deps が無いときは頼みに replace の鍵が無く、応えは deps の無いときと同じ', async () => {
    const replies: unknown[] = [];
    const posted: PanoRequest[] = [];
    for (const deps of [{ panoPatches: () => null }, { panoPatches: () => [] }, {}]) {
      const w = worker();
      const s = new ViewerService({ createWorker: () => w.port, ...deps });
      cubeSite(s);
      replies.push(await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' }));
      posted.push(...w.posted);
    }
    expect(replies).toEqual([replies[2], replies[2], replies[2]]);
    expect(posted.map((m) => Object.keys(m).sort())).toEqual(Array.from({ length: 3 }, () => ['generation', 'nvr', 'requestId', 'type', 'width']));
  });
});

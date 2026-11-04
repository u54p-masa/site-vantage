// ViewerService(詳細設計 §21.3.1。単体試験仕様 test-unit/pano-map.yml)。通信の口・PIN の読み手・worker を偽物にする。
import { describe, expect, it } from 'vitest';
import type { PanoWorkerPort } from '../../../src/main/ai/ai-service.ts';
import type { PanoRequest, PanoResponse } from '../../../src/main/ai/pano-protocol.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { VIEWER_NVR_KEEP, ViewerService, type ViewerPinStore, type ViewerSource } from '../../../src/main/viewer/viewer-service.ts';
import { makeNvr } from '../ai/pano-fixtures.ts';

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
  readonly calls: { api: string[]; fetch: string[] };
}

function source(rows: unknown[], files: Record<string, Uint8Array> = {}): FakeSource {
  const calls = { api: [] as string[], fetch: [] as string[] };
  const pathOf = (ref: DataRef): string => ('storagePath' in ref ? ref.storagePath : 'prefixPath' in ref ? ref.prefixPath : '');
  const nvr = (path: string): Uint8Array | undefined => files[path] ?? (path.endsWith('.nvr') ? enc(`nvr:${path}`) : undefined);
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

describe('UT-2918 panoImage は PIN の記録の .nvr を IVION より先に使い、worker で段の横幅の JPEG にする', () => {
  it('粗い 1,024・細かい 4,096 で worker へ写しを渡し、IVION から読まない', async () => {
    const { s, w } = service();
    const src = source([row(1)]);
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ pano: async (id) => (id === 1 ? enc('pinned-nvr') : null) }), offline: false });
    const coarse = await s.panoImage({ handle: 5, imageId: 1, stage: 'coarse' });
    const fine = await s.panoImage({ handle: 5, imageId: 1, stage: 'fine' });
    expect(coarse).toEqual({ ok: true, value: { jpeg: Uint8Array.from([10]), width: 1024, height: 512 } });
    expect(fine.ok && fine.value.width).toBe(4096);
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
    expect(src.calls.fetch).toEqual(['7/datasets_web/p/pano/1.nvr']);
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
    expect(src.calls.fetch.map((p) => p.split('/').at(-1))).toEqual(['1.nvr', '2.nvr', '3.nvr', '2.nvr']);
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
    expect(r).toEqual({ ok: true, value: { maps: [{ datasetId: 1, png: PNG, resolution: 0.05, origin: [0, 0, 0] }], skipped: [{ datasetId: 2, reason: 'noGridmap' }], tiled: [] } });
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
    expect(await s.floorMaps(6)).toEqual({ ok: true, value: { maps: [], skipped: [{ datasetId: 1, reason: 'notPinned' }, { datasetId: 2, reason: 'notPinned' }], tiled: [] } });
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

describe('UT-2984 ViewerService は地図の一覧にカラーの地図の諸元を載せ、tiledMap は メモリ → PIN → IVION の順に引いて 2 階まで持つ', () => {
  it('a 諸元(パスを載せない)・b 2 階まで持つ', async () => {
    const { s } = service();
    const src = tiledSource();
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: null, offline: false });
    const r = await s.floorMaps(5);
    expect(r.ok && r.value.tiled.map((t) => [t.id, t.floorId, t.depth])).toEqual([[1, '3001', 1], [2, '3002', 1], [3, '3003', 1]]);
    expect(JSON.stringify(r)).not.toContain('datasets_web');
    for (const id of [1, 2, 3, 1]) {
      const t = await s.tiledMap({ handle: 5, mapId: id });
      expect(t.ok && t.value.tiles.map((x) => [...x])).toEqual(TILES.map((x) => [...x]));
    }
    expect(src.calls.fetch.map((f) => f.slice(-10))).toEqual(['maps-1.nvr', 'maps-2.nvr', 'maps-3.nvr', 'maps-1.nvr']);
    await s.tiledMap({ handle: 5, mapId: 1 });
    expect(src.calls.fetch).toHaveLength(4);
  });
  it('c PIN にあれば読まない・d オフラインで PIN に無ければ offline', async () => {
    const { s } = service();
    const src = tiledSource();
    const body = enc(JSON.stringify([tiledRow(1), tiledRow(2)]));
    s.siteOpened({ siteId: 7, handle: 5, source: src, pinned: pinned({ tiledMap: async (id) => (id === 1 ? makeNvr(TILES) : null) }), offline: false });
    expect((await s.tiledMap({ handle: 5, mapId: 1 })).ok).toBe(true);
    expect(src.calls.fetch).toEqual([]);
    const apis = src.calls.api.length;
    s.siteOpened({ siteId: 7, handle: 6, source: src, pinned: pinned({ tiledMaps: async () => body, tiledMap: async (id) => (id === 1 ? makeNvr(TILES) : null) }), offline: true });
    const r = await s.floorMaps(6);
    expect(r.ok && r.value.tiled.map((t) => t.id)).toEqual([1, 2]);
    expect((await s.tiledMap({ handle: 6, mapId: 1 })).ok).toBe(true);
    expect(await s.tiledMap({ handle: 6, mapId: 2 })).toEqual({ ok: false, error: { kind: 'offline' } });
    expect(src.calls.api).toHaveLength(apis);
  });
  it('e 一覧に無い ID・エントリの数の違い・閉じた番号', async () => {
    const { s } = service();
    s.siteOpened({ siteId: 7, handle: 5, source: tiledSource(null, { '7/datasets_web/bundle_b/maps/building_1/maps-2.nvr': makeNvr([TILES[0]!]) }), pinned: null, offline: false });
    expect(await s.tiledMap({ handle: 5, mapId: 99 })).toEqual({ ok: false, error: { kind: 'notFound' } });
    expect(await s.tiledMap({ handle: 5, mapId: 2 })).toEqual({ ok: false, error: { kind: 'skipped', reason: 'panoCorrupt' } });
    expect(await s.tiledMap({ handle: 9, mapId: 1 })).toEqual({ ok: false, error: { kind: 'aborted' } });
  });
  it('f tiled_maps が 404・500 なら空でグリッドマップは返す', async () => {
    for (const status of [404, 500]) {
      const { s } = service();
      s.siteOpened({ siteId: 7, handle: 5, source: tiledSource(status, { 'maps/m.yaml': YAML }), pinned: pinned({ gridmap: async (id) => (id === 1 ? { png: PNG, yaml: YAML } : null) }), offline: false });
      const r = await s.floorMaps(5);
      expect(r.ok && r.value.tiled).toEqual([]);
      expect(r.ok && r.value.maps.length).toBe(1);
    }
  });
});

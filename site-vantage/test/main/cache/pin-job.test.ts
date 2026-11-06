// pin-job.ts(詳細設計 §8.6.2・§8.6.3)。偽の PinSource と、mkdtemp の実フォルダの DiskCache で試す。
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import { fileRoute, json, type Route } from '../ivion-fake.ts';
import { siteFixture } from '../site-fixture.ts';
import { apiKey, cloudKey, mapKey, panoKey } from '../../../src/main/cache/cache-key.ts';
import { CacheWriteError, type DiskCache } from '../../../src/main/cache/disk-cache.ts';
import { cancelledState, parseLedger, serializeLedger, type PinRecord } from '../../../src/main/cache/pin-ledger.ts';
import { skipRefText } from '../../../src/shared/cache-api.ts';
import { PIN_JOB_CONCURRENCY, type PinJobCache, type PinJobContext, iconRefs, runPinJob } from '../../../src/main/cache/pin-job.ts';
import { IvionError } from '../../../src/main/ivion-client.ts';
import { MAX_CONCURRENT_READS, PIN_CONCURRENT_READS, PIN_INFLIGHT_BYTES, PIN_QUEUED_READS, ReadGate } from '../../../src/main/node-fetcher.ts';
import { useTmp } from '../helpers.ts';
import { GB, INSTANCE, NOW, SITE, context, fakeSource, type FakeDataset, type FakeLayer, jobCache, makePin, openCaches, sha, singleChunkLayer } from './pin-fixture.ts';
import { LEAF, NORMAL, PROXY, records } from './hierarchy-fixture.ts';

const tmp = useTmp();
const EMPTY = new Uint8Array(0);
const enc = (t: string): Uint8Array => new TextEncoder().encode(t);

interface Setup {
  readonly real: { cloud: DiskCache; pano: DiskCache };
  readonly pins: PinRecord[];
}

/** 両側の DiskCache と台帳の代わりの配列。 */
async function caches(limits?: { cloud: number; pano: number }): Promise<Setup> {
  const pins: PinRecord[] = [];
  const real = await openCaches(tmp(), () => pins, limits);
  return { real, pins };
}

const jobCaches = (s: Setup, over: { cloud?: Partial<PinJobCache>; pano?: Partial<PinJobCache> } = {}) => ({ cloud: jobCache(s.real.cloud, over.cloud), pano: jobCache(s.real.pano, over.pano) });

/** API の応答がすべて空(大きさ 0)のデータセット。 */
const bare = (d: FakeDataset): FakeDataset => ({ transform: EMPTY, metadata: EMPTY, visibilityMetadata: EMPTY, ...d });

/** 偽の PinSource の API の応答を空にする。 */
function emptyApis(src: ReturnType<typeof fakeSource>): void {
  src.state.apis.site_model = EMPTY;
  src.state.datasetsBody = EMPTY;
}

const ck = (datasetId: number, layer: 'cloud' | 'visibility', file: 'hierarchy' | 'octree', offset: number, size: number, version = 'v1') => cloudKey({ instanceId: INSTANCE, siteId: SITE, datasetId, version, layer, file, offset, size });

/** UT-470 のデータセット A(点群の塊 2 つ・ノード 3 つ、マスクの塊 1 つ・マスク 3 つ)と B(塊 1 つ・ノード 2 つ)。 */
function ut470(): { a: FakeDataset; b: FakeDataset; c: FakeDataset; chunkBytes: number; nodeBytes: number } {
  // 根: r(子 r0・r1)、r0(葉 11)、r1(PROXY → 2 つ目の塊)。2 つ目の塊: r1(葉 13)。
  const second = records([[LEAF, 0, 1, 30, 13]]);
  const root = records([
    [NORMAL, 0b11, 1, 0, 12],
    [LEAF, 0, 1, 12, 11],
    [PROXY, 0, 0, 66, second.byteLength],
  ]);
  const cloud: FakeLayer = { chunks: new Map([[0, root], [66, second]]), firstChunkSize: root.byteLength, hierarchySize: 1000, octreeSize: 1000 };
  const visibility = singleChunkLayer([21, 22, 23], 100);
  const b = singleChunkLayer([31, 32], 200);
  const chunkBytes = root.byteLength + second.byteLength + 66 + 44;
  const nodeBytes = 12 + 11 + 13 + 21 + 22 + 23 + 31 + 32;
  return { a: bare({ id: 1, cloud, visibility }), b: bare({ id: 2, cloud: b, visibilityMetadata: null }), c: { id: 3, streamable: false }, chunkBytes, nodeBytes };
}

/** すでにある記録を PIN 無しで書く。 */
async function preWrite(cache: DiskCache, key: ReturnType<typeof ck>, size: number): Promise<void> {
  const w = await cache.beginWrite(key, null);
  const bytes = new Uint8Array(size).fill(1);
  await w.write(bytes);
  await w.commit({ length: size, sha256: sha(bytes) });
}

describe('UT-470 点群の見積もりは表示できるデータセットの全塊と全ノード、可視性があれば全マスクの和', () => {
  it('見積もりと状態の順、C は開かない', async () => {
    const s = await caches();
    const { a, b, c, chunkBytes, nodeBytes } = ut470();
    const src = fakeSource([a, b, c]);
    emptyApis(src);
    const pin = makePin();
    s.pins.push(pin);
    await preWrite(s.real.cloud, ck(1, 'cloud', 'octree', 12, 11), 11);
    const { ctx, states } = context(pin, src.source, jobCaches(s), { siteBody: EMPTY });
    await runPinJob(ctx);
    expect(pin.estimateBytes).toEqual({ cloud: chunkBytes + nodeBytes, pano: 0 });
    expect(src.calls.opens).toEqual([1, 2]);
    expect(src.calls.chunks.some(([d]) => d === 3)).toBe(false);
    expect(states.slice(0, 3)).toEqual(['queued', 'estimating', 'fetching']);
  });
});

describe('UT-584 点群の側の見積もりに 2D マップの画像と API の応答を含める', () => {
  it('マップは A だけ probe し、本文の大きさを点群の側に足す', async () => {
    const s = await caches();
    const a: FakeDataset = { id: 1, cloud: singleChunkLayer([5]), gridmap: 'maps/map.2cm.png', transform: enc('t'.repeat(3)), metadata: enc('m'.repeat(4)) };
    const b: FakeDataset = { id: 2, cloud: singleChunkLayer([6]), transform: enc('t'.repeat(7)), metadata: enc('m'.repeat(8)) };
    const c: FakeDataset = { id: 3, cloud: singleChunkLayer([7]), gridmap: '../x.png', transform: enc('t'.repeat(9)), metadata: enc('m'.repeat(10)) };
    const src = fakeSource([a, b, c]);
    src.state.apis.site_model = enc('s'.repeat(17));
    src.state.datasetsBody = enc('d'.repeat(19));
    src.state.files.set('1|maps/map.2cm.png', { size: 100, etag: '"m1"' });
    const pin = makePin(false);
    s.pins.push(pin);
    const siteBody = enc('x'.repeat(23));
    const { ctx } = context(pin, src.source, jobCaches(s), { siteBody });
    await runPinJob(ctx);
    const cloudPart = 22 * 3 + 5 + 6 + 7;
    const bodies = 3 + 4 + 7 + 8 + 9 + 10 + 17 + 19 + 23;
    expect(pin.estimateBytes.cloud).toBe(cloudPart + 100 + bodies);
    expect(pin.estimateBytes.pano).toBe(0);
    // 置き方(.yaml)も probe する(無ければ残さずに続ける。詳細設計 §21.3.4)。
    expect(src.calls.probes).toEqual([[1, { prefixPath: 'maps/map.2cm.png' }], [1, { prefixPath: 'maps/map.2cm.yaml' }]]);
    expect(src.calls.apis).toEqual(['site_model', 'tiled_maps']);
    expect(pin.state).toBe('done');
  });
});

describe('UT-585 POI を含める PIN は 3 つの応答とインスタンスと同じオリジンのアイコンを点群の側で取る', () => {
  it('a と c を取り、b は飛ばし、再開でも includePois が真', async () => {
    const s = await caches();
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([5]), visibilityMetadata: null })]);
    emptyApis(src);
    const pois = enc(JSON.stringify([{ icon: null }, { icon: 'img/poi_navvis/c.png' }]));
    const types = enc(JSON.stringify([{ icon: 'img/poi_navvis/a.png' }, { icon: 'https://other.example/b.png' }]));
    const groups = enc('[{"g":1}]');
    Object.assign(src.state.apis, { pois, poi_types: types, poi_type_groups: groups });
    src.state.icons.set('img/poi_navvis/a.png', { size: 10, etag: '"a"' });
    src.state.icons.set('img/poi_navvis/c.png', { size: 20, etag: '"c"' });
    src.state.icons.set('https://other.example/b.png', null);
    const pin = makePin(true);
    s.pins.push(pin);
    const { ctx } = context(pin, src.source, jobCaches(s), { siteBody: EMPTY });
    const result = await runPinJob(ctx);
    expect(pin.estimateBytes.cloud).toBe(22 + 5 + pois.byteLength + types.byteLength + groups.byteLength + 10 + 20);
    expect(src.calls.iconProbes.sort()).toEqual(['https://other.example/b.png', 'img/poi_navvis/a.png', 'img/poi_navvis/c.png']);
    expect(src.calls.iconReads.sort()).toEqual(['img/poi_navvis/a.png', 'img/poi_navvis/c.png']);
    expect(result.skipped).toBe(1);
    expect(pin.pois?.icons.map((i) => i.ref).sort()).toEqual(['img/poi_navvis/a.png', 'img/poi_navvis/c.png']);
    // 中断にして再開する。
    pin.state = 'stopped';
    const again = context(pin, src.source, jobCaches(s), { siteBody: EMPTY });
    await runPinJob(again.ctx);
    expect(pin.includePois).toBe(true);
    expect(src.calls.apis.filter((k) => k === 'pois')).toHaveLength(2);
    expect(pin.state).toBe('done');
  });
});

describe('UT-471 取得は無い記録だけを取り、すでにある記録に PIN を足し、全部そろえば完了', () => {
  it('無い記録だけを取り、塊と応答は取り直さず、進捗が見積もりと件数にそろう', async () => {
    const s = await caches();
    const { a, b, c, chunkBytes, nodeBytes } = ut470();
    a.gridmap = 'maps/map.png';
    const src = fakeSource([a, b, c]);
    src.state.files.set('1|maps/map.png', { size: 50, etag: '"m"' });
    const pin = makePin();
    s.pins.push(pin);
    await preWrite(s.real.cloud, ck(1, 'cloud', 'octree', 12, 11), 11);
    const progress: number[] = [];
    const { ctx } = context(pin, src.source, jobCaches(s));
    const wrapped = { ...ctx, changed: () => void progress.push(s.real.cloud.pinProgress(pin.id).bytes) };
    await runPinJob(wrapped);
    // ノードとマスクは 8 つのうち、すでにある 1 つを除く 7 つ。マップの画像は 1 つ。
    const octree = src.calls.fetches.filter((f) => 'file' in f.ref);
    expect(octree).toHaveLength(7);
    expect(octree.some((f) => f.datasetId === 1 && f.offset === 12)).toBe(false);
    expect(src.calls.fetches.filter((f) => 'prefixPath' in f.ref)).toHaveLength(1);
    // 塊は見積もりで読んだ 4 つだけで、取得し直さない。API の応答は 1 回ずつ。
    expect(src.calls.chunks).toHaveLength(4);
    expect(src.calls.apis).toEqual(['site_model', 'tiled_maps']);
    // 全記録の pins にこの PIN がある。
    const keys = s.real.cloud.keysOfPin(pin.id);
    expect(keys).toContain(ck(1, 'cloud', 'octree', 12, 11).text);
    expect(keys).toContain(ck(1, 'cloud', 'hierarchy', 0, 66).text);
    for (const k of keys) expect(s.real.cloud.entry(k)?.pins).toContain(pin.id);
    // 進捗は増え、最後に見積もりと件数に一致する。
    expect(progress.at(-1)).toBe(pin.estimateBytes.cloud);
    expect(progress.at(-1)! > progress[0]!).toBe(true);
    expect(pin.estimateBytes.cloud).toBeGreaterThanOrEqual(chunkBytes + nodeBytes + 50);
    expect(s.real.cloud.pinProgress(pin.id).count).toBe(pin.itemCount);
    // 側ごとの件数: 点群の側はノードとマスクの 8 つ、パノラマ写真は無し。
    expect(pin.sideCounts).toEqual({ cloud: 8, pano: 0 });
    expect(s.real.cloud.pinProgress(pin.id).items).toBe(8);
    expect(pin.state).toBe('done');
    expect(pin.diff).toBeNull();
    expect(pin.checkedAt).toBe(NOW);
  });
});

describe('UT-472 容量不足は取得を始めず、足りない側ごとに shortage を置き、控えと記録を変えない', () => {
  it('a. 点群の側が足りない', async () => {
    const s = await caches({ cloud: 10, pano: 1 });
    // 塊 22 バイト + ノード = 7×10^9。
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([7 * GB - 22]), visibilityMetadata: null })]);
    emptyApis(src);
    const pin = makePin();
    s.pins.push(pin);
    const { ctx } = context(pin, src.source, jobCaches(s), { siteBody: EMPTY, otherPinned: { cloud: 4 * GB, pano: 0 } });
    await runPinJob(ctx);
    expect(pin.state).toBe('shortage');
    expect(pin.shortage).toEqual({ cloud: { neededBytes: 7 * GB, availableBytes: 6 * GB, recommendedBytes: 21 * GB, recommendedGb: 50 } });
    expect(src.calls.fetches).toEqual([]);
    expect(s.real.cloud.keysOfPin(pin.id)).toEqual([]);
    expect(s.real.cloud.usage().usedBytes).toBe(0);
    expect(pin.datasets).toEqual([]);
  });
  it('b. パノラマ写真の側が足りない', async () => {
    const s = await caches({ cloud: 10, pano: 1 });
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([5]), visibilityMetadata: null })]);
    src.state.images = [{ id: 1, datasetId: 1, storagePath: 'pano/1.nvr' }];
    src.state.files.set('1|pano/1.nvr', { size: 1.5 * GB, etag: '"e"' });
    const pin = makePin();
    s.pins.push(pin);
    const { ctx } = context(pin, src.source, jobCaches(s));
    await runPinJob(ctx);
    expect(pin.state).toBe('shortage');
    expect(pin.shortage).toEqual({ pano: { neededBytes: 1.5 * GB, availableBytes: GB, recommendedBytes: 2.5 * GB, recommendedGb: 5 } });
    expect(src.calls.fetches).toEqual([]);
    expect(pin.images).toEqual([]);
    expect(s.real.pano.usage().usedBytes).toBe(0);
  });
});

describe('UT-473 空きが両側の取得の残りの和に足りなければ reason diskFull で容量不足にする', () => {
  it('空き = 残り − 1', async () => {
    const s = await caches();
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([30]), visibilityMetadata: null })]);
    emptyApis(src);
    src.state.images = [{ id: 1, datasetId: 1, storagePath: 'pano/1.nvr' }];
    src.state.files.set('1|pano/1.nvr', { size: 40, etag: null });
    const pin = makePin();
    s.pins.push(pin);
    const remaining = 22 + 30 + 40;
    const { ctx } = context(pin, src.source, jobCaches(s, { cloud: { freeBytes: async () => remaining - 1 } }), { siteBody: EMPTY });
    await runPinJob(ctx);
    expect(pin.state).toBe('shortage');
    expect(pin.reason).toBe('diskFull');
    expect(src.calls.fetches).toEqual([]);
  });
});

describe('UT-474 パノラマ写真の対象はサイトのデータセットに属する正しい形の .nvr だけ', () => {
  it('前の 2 つだけを probe し、他の 5 つは飛ばす', async () => {
    const s = await caches();
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([5]), visibilityMetadata: null })]);
    const paths = ['pano/1.nvr', 'pano/sub-2/a_b.3.nvr', 'pano/a b.nvr', 'pano/1.jpg', 'pano//1.nvr', '/pano/1.nvr'];
    src.state.images = [...paths.map((p, i) => ({ id: i + 1, datasetId: 1, storagePath: p })), { id: 9, datasetId: 99, storagePath: 'pano/9.nvr' }];
    src.state.files.set('1|pano/1.nvr', { size: 100, etag: null });
    src.state.files.set('1|pano/sub-2/a_b.3.nvr', { size: 200, etag: null });
    const pin = makePin();
    s.pins.push(pin);
    const { ctx } = context(pin, src.source, jobCaches(s));
    const result = await runPinJob(ctx);
    expect(pin.estimateBytes.pano).toBe(300);
    expect(src.calls.probes.map(([, r]) => r)).toEqual([{ storagePath: 'pano/1.nvr' }, { storagePath: 'pano/sub-2/a_b.3.nvr' }]);
    expect(result.skipped).toBe(5);
    expect(src.calls.fetches.filter((f) => 'storagePath' in f.ref).map((f) => (f.ref as { storagePath: string }).storagePath).sort()).toEqual(['pano/1.nvr', 'pano/sub-2/a_b.3.nvr']);
  });
});

describe('UT-475 .nvr とマップの画像の取得の全長か ETag が probe と違えば invalid で中断', () => {
  it.each([
    ['a. 100・e1', { total: 100, etag: '"e1"' }, 'done', null],
    ['b. 101・e1', { total: 101, etag: '"e1"' }, 'stopped', 'invalid'],
    ['c. 100・e2', { total: 100, etag: '"e2"' }, 'stopped', 'invalid'],
  ] as const)('%s', async (_n, answer, state, reason) => {
    for (const which of ['pano', 'map'] as const) {
      const s = await caches();
      const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([5]), visibilityMetadata: null, ...(which === 'map' ? { gridmap: 'maps/m.png' } : {}) })]);
      if (which === 'pano') {
        src.state.images = [{ id: 1, datasetId: 1, storagePath: 'pano/1.nvr' }];
        src.state.files.set('1|pano/1.nvr', { size: 100, etag: '"e1"' });
      } else {
        src.state.files.set('1|maps/m.png', { size: 100, etag: '"e1"' });
      }
      src.state.fetchHook = (call) => ('file' in call.ref ? undefined : answer);
      const pin = makePin();
      s.pins.push(pin);
      const { ctx } = context(pin, src.source, jobCaches(s));
      await runPinJob(ctx);
      expect(pin.state, which).toBe(state);
      expect(pin.reason, which).toBe(reason);
      const key = which === 'pano' ? panoKey({ instanceId: INSTANCE, siteId: SITE, datasetId: 1, path: 'pano/1.nvr', etag: '"e1"', size: 100 }) : mapKey({ instanceId: INSTANCE, siteId: SITE, datasetId: 1, path: 'maps/m.png', etag: '"e1"', size: 100 });
      const cache = which === 'pano' ? s.real.pano : s.real.cloud;
      expect(cache.has(key.text), which).toBe(state === 'done');
    }
  });
});

describe('UT-476 取り消すと書き終えた記録を残して中断になり、再開は欠けた分だけを取る', () => {
  it('4 個を書いたところで取り消し、再開で残りの 6 個', async () => {
    const s = await caches();
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), visibilityMetadata: null })]);
    const pin = makePin();
    s.pins.push(pin);
    const { ctx, controller } = context(pin, src.source, jobCaches(s));
    let written = 0;
    src.state.fetchHook = async (_call, n) => {
      if (n <= 4) {
        written++;
        return;
      }
      if (written === 4 && n === 5) setTimeout(() => controller.abort(), 0);
      if (!controller.signal.aborted) await new Promise<void>((resolve) => controller.signal.addEventListener('abort', () => resolve(), { once: true }));
      throw new IvionError('aborted');
    };
    await expect(runPinJob(ctx)).rejects.toMatchObject({ kind: 'aborted' });
    // 取り消しは呼び手(CacheService)が状態を置く。
    pin.state = cancelledState(pin);
    expect(pin.state).toBe('stopped');
    expect(src.calls.signals.slice(4).every((sg) => sg.aborted)).toBe(true);
    const nodeKeys = s.real.cloud.keysOfPin(pin.id).filter((k) => k.includes('|octree|'));
    expect(nodeKeys).toHaveLength(4);
    // 再開。
    const before = src.calls.fetches.length;
    src.state.fetchHook = null;
    const again = context(pin, src.source, jobCaches(s));
    await runPinJob(again.ctx);
    expect(src.calls.fetches.length - before).toBe(6);
    expect(pin.state).toBe('done');
  });
});

describe('UT-477 取得の失敗は仕事を止めて中断にし、reason を置く', () => {
  it.each([
    ['a. network', () => new IvionError('network'), 'network'],
    ['b. forbidden', () => new IvionError('forbidden', { status: 403 }), 'forbidden'],
    ['c. ENOSPC', () => new CacheWriteError('diskFull'), 'diskFull'],
    ['d. EACCES', () => new CacheWriteError('diskError'), 'diskError'],
  ] as const)('%s', async (_n, error, reason) => {
    const s = await caches();
    const src = fakeSource([bare({ id: 1, cloud: singleChunkLayer([1, 2, 3, 4, 5, 6, 7, 8]), visibilityMetadata: null })]);
    const pin = makePin();
    s.pins.push(pin);
    const { ctx } = context(pin, src.source, jobCaches(s));
    // 4 本が同時に走る。1・2 本目は 4 本目が始まるまで待ってから書き終え、3 本目が失敗し、4 本目は書き終えない。
    let fourStarted!: () => void;
    const four = new Promise<void>((r) => (fourStarted = r));
    src.state.fetchHook = async (_call, n) => {
      if (n === 4) {
        fourStarted();
        await new Promise((r) => setTimeout(r, 5));
        throw new IvionError('aborted');
      }
      await four;
      if (n === 3) throw error();
      if (n > 4) throw new Error('4 本目より後は取らない');
    };
    await runPinJob(ctx);
    expect(pin.state).toBe('stopped');
    expect(pin.reason).toBe(reason);
    // 失敗の後は次の取得を出さない(同時に走っていた 4 本だけ)。
    expect(src.calls.fetches).toHaveLength(PIN_JOB_CONCURRENCY);
    const nodeKeys = s.real.cloud.keysOfPin(pin.id).filter((k) => k.includes('|octree|'));
    expect(nodeKeys).toHaveLength(2);
  });
});

/** 完了の PIN を作る(控えと記録がそろった状態)。 */
async function donePin(datasets: FakeDataset[], prepare?: (src: ReturnType<typeof fakeSource>) => void) {
  const s = await caches();
  const src = fakeSource(datasets);
  prepare?.(src);
  const pin = makePin();
  s.pins.push(pin);
  await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
  expect(pin.state).toBe('done');
  return { s, src, pin };
}

const snapshotOf = (pin: PinRecord) => JSON.stringify({ site: pin.site, datasets: pin.datasets, images: pin.images, pois: pin.pois, estimate: pin.estimateBytes });
const recordsOf = (s: Setup, pin: PinRecord) => JSON.stringify([s.real.cloud.keysOfPin(pin.id).sort(), s.real.pano.keysOfPin(pin.id).sort(), s.real.cloud.usage(), s.real.pano.usage()]);

describe('UT-478 見積もりと差分と検査の途中で止まったら控えと記録を変えない', () => {
  it.each([
    ['a. 塊の読みが network', 'chunk'],
    ['b. readApi が network', 'api'],
    ['c. 見積もりの途中で取り消す', 'abort'],
  ] as const)('%s', async (_n, how) => {
    const { s, src, pin } = await donePin([{ id: 1, cloud: singleChunkLayer([4, 5]) }]);
    const before = [snapshotOf(pin), recordsOf(s, pin)];
    pin.state = 'diff';
    const { ctx, controller } = context(pin, src.source, jobCaches(s));
    if (how === 'chunk') src.state.readChunkHook = () => Promise.reject(new IvionError('network'));
    if (how === 'api') src.state.apiHook = () => Promise.reject(new IvionError('network'));
    if (how === 'abort') src.state.readChunkHook = () => void controller.abort();
    if (how === 'abort') {
      await expect(runPinJob(ctx)).rejects.toMatchObject({ kind: 'aborted' });
      pin.state = cancelledState(pin);
    } else {
      await runPinJob(ctx);
      expect(pin.reason).toBe('network');
    }
    expect(pin.state).toBe('stopped');
    expect([snapshotOf(pin), recordsOf(s, pin)]).toEqual(before);
  });
});

describe('UT-479 取り直しは消えた分と変わった分の古い記録から所属を外して消し、新しい分を取る', () => {
  it('A の版 1・B・古い p1・古い site_model が消え、新しい分を取って完了', async () => {
    const a: FakeDataset = { id: 1, cloud: singleChunkLayer([4, 5]) };
    const b: FakeDataset = { id: 2, cloud: singleChunkLayer([6]) };
    const { s, src, pin } = await donePin([a, b], (x) => {
      x.state.images = [
        { id: 1, datasetId: 1, storagePath: 'pano/1.nvr' },
        { id: 2, datasetId: 1, storagePath: 'pano/2.nvr' },
      ];
      x.state.files.set('1|pano/1.nvr', { size: 10, etag: '"e1"' });
      x.state.files.set('1|pano/2.nvr', { size: 12, etag: '"f1"' });
      x.state.apis.site_model = enc('{"model":1}');
    });
    const oldA = ck(1, 'cloud', 'octree', 22 * 0 + 0, 4).text;
    const oldB = ck(2, 'cloud', 'octree', 0, 6).text;
    const oldP1 = panoKey({ instanceId: INSTANCE, siteId: SITE, datasetId: 1, path: 'pano/1.nvr', etag: '"e1"', size: 10 }).text;
    const oldModel = apiKey({ instanceId: INSTANCE, siteId: SITE, datasetId: null, kind: 'site_model', sha256: sha(enc('{"model":1}')) }).text;
    for (const k of [oldA, oldB, oldModel]) expect(s.real.cloud.has(k), k).toBe(true);
    expect(s.real.pano.has(oldP1)).toBe(true);
    // 現況: A が版 2、B が消え、p1 の ETag が変わり、site_model の本文が変わった。
    a.version = 'v2';
    src.state.datasets = [a];
    src.state.files.set('1|pano/1.nvr', { size: 10, etag: '"e2"' });
    src.state.apis.site_model = enc('{"model":2}');
    pin.state = 'diff';
    const before = src.calls.fetches.length;
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    for (const k of [oldA, oldB, oldModel]) expect(s.real.cloud.has(k), k).toBe(false);
    expect(s.real.pano.has(oldP1)).toBe(false);
    expect(s.real.cloud.has(ck(1, 'cloud', 'octree', 0, 4, 'v2').text)).toBe(true);
    expect(s.real.pano.has(panoKey({ instanceId: INSTANCE, siteId: SITE, datasetId: 1, path: 'pano/1.nvr', etag: '"e2"', size: 10 }).text)).toBe(true);
    expect(s.real.cloud.has(apiKey({ instanceId: INSTANCE, siteId: SITE, datasetId: null, kind: 'site_model', sha256: sha(enc('{"model":2}')) }).text)).toBe(true);
    const fetched = src.calls.fetches.slice(before);
    // A の 2 ノードと p1 だけ。p2 は変わらないので取らない。
    expect(fetched).toHaveLength(3);
    expect(fetched.some((f) => 'storagePath' in f.ref && f.ref.storagePath === 'pano/2.nvr')).toBe(false);
    expect(pin.state).toBe('done');
    expect(pin.datasets.map((d) => [d.datasetId, d.version])).toEqual([[1, 'v2']]);
  });
});

describe('UT-480 塊の合計が PIN の門の予算を超えたら unsupported、壊れたデータセットは飛ばす', () => {
  it('予算は 256 MiB', () => {
    expect(PIN_INFLIGHT_BYTES).toBe(256 * 1024 * 1024);
  });
  it.each([
    ['ちょうど', 0, 'done', null],
    ['+1', 1, 'stopped', 'unsupported'],
  ] as const)('a. 塊の合計が予算の%s', async (_n, over, state, reason) => {
    const s = await caches();
    const layer = singleChunkLayer([3, 4]);
    const src = fakeSource([{ id: 1, cloud: layer }, { id: 2, cloud: singleChunkLayer([5]) }]);
    const pin = makePin();
    s.pins.push(pin);
    const total = layer.firstChunkSize + 22;
    await runPinJob(context(pin, src.source, jobCaches(s), { chunkBudget: total - over }).ctx);
    expect(pin.state).toBe(state);
    expect(pin.reason).toBe(reason);
  });
  it('b. proxy が hierarchy.bin の外を指す A は飛ばし、B だけで見積もる', async () => {
    const s = await caches();
    const broken: FakeLayer = { chunks: new Map([[0, records([[NORMAL, 0b1, 1, 0, 3], [PROXY, 0, 0, 990, 22]])]]), firstChunkSize: 44, hierarchySize: 1000, octreeSize: 1000 };
    const src = fakeSource([bare({ id: 1, cloud: broken, visibilityMetadata: null }), bare({ id: 2, cloud: singleChunkLayer([5]), visibilityMetadata: null })]);
    emptyApis(src);
    const pin = makePin();
    s.pins.push(pin);
    const result = await runPinJob(context(pin, src.source, jobCaches(s), { siteBody: EMPTY }).ctx);
    expect(result.skipped).toBe(1);
    expect(pin.datasets.map((d) => d.datasetId)).toEqual([2]);
    expect(pin.estimateBytes.cloud).toBe(22 + 5);
  });
});

describe('UT-481 差分の確認は diff と checkedAt を書くだけで、記録を書かず消さない', () => {
  const datasets = (): FakeDataset[] => [
    { id: 1, cloud: singleChunkLayer([4]) },
    { id: 2, cloud: singleChunkLayer([5]) },
    { id: 3, cloud: singleChunkLayer([6]) },
    { id: 4, cloud: singleChunkLayer([7]), gridmap: 'maps/m.png' },
  ];
  const check = async (mutate: (src: ReturnType<typeof fakeSource>) => void) => {
    const { s, src, pin } = await donePin(datasets(), (x) => x.state.files.set('4|maps/m.png', { size: 9, etag: '"g1"' }));
    const before = recordsOf(s, pin);
    const fetches = src.calls.fetches.length;
    mutate(src);
    pin.checkFrom = 'done';
    pin.state = 'checking';
    await runPinJob(context(pin, src.source, jobCaches(s), { mode: 'check', now: () => NOW + 1 }).ctx);
    expect(recordsOf(s, pin)).toBe(before);
    expect(src.calls.fetches.length).toBe(fetches);
    return pin;
  };
  it('a. 現況が同じなら完了で diff が null', async () => {
    const pin = await check(() => undefined);
    expect(pin.state).toBe('done');
    expect(pin.diff).toBeNull();
    expect(pin.checkedAt).toBe(NOW + 1);
  });
  it('b. データセットの追加・変更・削除(UT-460 の形)', async () => {
    const pin = await check((src) => {
      const [a, b, c, d] = src.state.datasets;
      b!.version = 'v2';
      // C は塊の中身だけが変わる(全階層のハッシュ)。
      c!.cloud = singleChunkLayer([6], 100);
      src.state.datasets = [a!, b!, c!, { ...d!, streamable: false }, { id: 5, cloud: singleChunkLayer([8]) }];
    });
    expect(pin.state).toBe('diff');
    expect(pin.diff?.cloud.added.count).toBe(1);
    // D と、D の 2D マップの画像(別の項目。詳細設計 §8.6.3)が消える。
    expect(pin.diff?.cloud.removed).toEqual({ count: 2, bytes: 22 + 7 + 9 });
    expect(pin.diff?.cloud.changed.count).toBe(2);
    // 大きさは点群と可視性の記録の見積もり(E は 22 + 8)。
    expect(pin.diff?.cloud.added.bytes).toBe(30);
    expect(pin.diff?.pano.added.count).toBe(0);
  });
  it('c. 2D マップの画像と site_model の変更(UT-583 の形)', async () => {
    const pin = await check((src) => {
      src.state.files.set('4|maps/m.png', { size: 9, etag: '"g2"' });
      src.state.apis.site_model = enc('{"model":2}');
    });
    expect(pin.state).toBe('diff');
    expect(pin.diff?.cloud.changed.count).toBe(2);
    expect(pin.diff?.cloud.added.count).toBe(0);
    expect(pin.diff?.cloud.removed.count).toBe(0);
  });
});

describe('UT-482 確認で署名付き URL の発行が 403 のデータセットは削除と見なさない', () => {
  it.each(['done', 'diff'] as const)('確認の前が %s', async (from) => {
    const { s, src, pin } = await donePin([{ id: 1, cloud: singleChunkLayer([4]) }, { id: 2, cloud: singleChunkLayer([5]) }]);
    const previousDiff = from === 'diff' ? { cloud: { added: { count: 1, bytes: 1 }, changed: { count: 0, bytes: 0, oldBytes: 0 }, removed: { count: 0, bytes: 0 }, refetchBytes: 1, removeBytes: 0 }, pano: { added: { count: 0, bytes: 0 }, changed: { count: 0, bytes: 0, oldBytes: 0 }, removed: { count: 0, bytes: 0 }, refetchBytes: 0, removeBytes: 0 } } : null;
    pin.diff = previousDiff;
    pin.checkFrom = from;
    pin.state = 'checking';
    src.state.datasets[0]!.openError = new IvionError('forbidden', { status: 403 });
    await runPinJob(context(pin, src.source, jobCaches(s), { mode: 'check' }).ctx);
    expect(pin.state).toBe(from);
    expect(pin.reason).toBe('forbidden');
    expect(pin.diff).toEqual(previousDiff);
  });
});

describe('UT-483 仕事の通信は専用の門(実行 4 本・256 MiB・待ち 256 本)を通り、表示の門を使わない', () => {
  it('同時の取得は 4 本ちょうどで、表示の門は使わない', async () => {
    expect([PIN_CONCURRENT_READS, PIN_INFLIGHT_BYTES, PIN_QUEUED_READS]).toEqual([4, 256 * 1024 * 1024, 256]);
    expect(PIN_JOB_CONCURRENCY).toBe(PIN_CONCURRENT_READS);
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer(Array.from({ length: 300 }, () => 1)) }]);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    src.state.fetchHook = () => held;
    const pin = makePin();
    s.pins.push(pin);
    const display = new ReadGate();
    const job = runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    for (let i = 0; i < 50 && src.calls.active < 4; i++) await new Promise((r) => setTimeout(r, 2));
    expect(src.calls.active).toBe(4);
    // 表示の要求はすぐ走り、仕事で表示の門の実行と予約が増えていない。
    expect([display.active, display.inflightBytes, display.queued]).toEqual([0, 0, 0]);
    let ran = false;
    await display.run(10, new AbortController().signal, async () => void (ran = true));
    expect(ran).toBe(true);
    expect(MAX_CONCURRENT_READS).toBe(32);
    release();
    await job;
    expect(src.calls.maxActive).toBe(4);
    expect(pin.state).toBe('done');
  });
});

describe('UT-W213 PIN の仕事の任意のデータと応答の上限の分岐', () => {
  it('a. 同じオリジンの絶対 URL のアイコンは取り、別のオリジンは飛ばす', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'https://x.example/iv/img/a.png' }, { icon: 'https://other.example/b.png' }]));
    src.state.icons.set('https://x.example/iv/img/a.png', { size: 3, etag: null });
    src.state.icons.set('https://other.example/b.png', null);
    const pin = makePin(true);
    s.pins.push(pin);
    const result = await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(src.calls.iconReads).toEqual(['https://x.example/iv/img/a.png']);
    expect(result.skipped).toBe(1);
  });
  it('b. readApi の本文が上限を超えたら記録を書かずに中断(reason は response)', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    // SiteSession の readApi は 64 MiB を超える本文を invalid(response)で返す。
    src.state.apis.site_model = new IvionError('invalid', { reason: 'response' });
    const pin = makePin();
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('stopped');
    expect(pin.reason).toBe('response');
    expect(s.real.cloud.usage().usedBytes).toBe(0);
  });
  it('b. ちょうど 64 MiB の本文は受ける', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.site_model = new Uint8Array(64 * 1024 * 1024);
    const pin = makePin();
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('done');
  });
  it('c. 可視性の無いデータセットは visibility-metadata の記録を書かない', async () => {
    const { s, pin } = await donePin([{ id: 1, cloud: singleChunkLayer([4]) }]);
    const keys = s.real.cloud.keysOfPin(pin.id);
    expect(keys.some((k) => k.includes('|metadata|'))).toBe(true);
    expect(keys.some((k) => k.includes('|visibility-metadata|'))).toBe(false);
    expect(pin.datasets[0]!.visibilityMetadataSha).toBeNull();
  });
});


// ---- 実物の SiteSession(偽の fetch)の上の PIN ----

const MARK = { token: 'MARKTOKEN', sig: 'MARKSIGNED', prefix: 'MARKPREFIX', extra: 'MARKEXTRA' } as const;

/** 実物の SiteSession を PinSource にする。データセット 1 つ(可視性なし)・.nvr 1 枚・POI とアイコン。 */
function realSession() {
  const root = records([[LEAF, 0, 1, 0, 30]]);
  const hierarchy: Route = (c) => {
    if (c.init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Content-Length': String(root.byteLength), ETag: '"h"' } });
    const m = /^bytes=(\d+)-(\d+)$/.exec(new Headers(c.init.headers).get('Range') ?? '')!;
    const [s0, e0] = [Number(m[1]), Number(m[2])];
    return new Response(root.slice(s0, e0 + 1), { status: 206, headers: { 'Content-Range': `bytes ${s0}-${e0}/${root.byteLength}`, ETag: '"h"' } });
  };
  return siteFixture(
    {
      '/datasets': () => json([{ id: 1, name: 'n1', title: 'T1', storage_prefix: `${MARK.prefix}/p`, point_cloud_type: 'POTREE2', reference_system_id: 9, extra: MARK.extra, bounding_box_min: [0, 0, 0], bounding_box_max: [1, 1, 1] }]),
      'signed/url': () => json({ url: `https://cdn.example/base?sig=${MARK.sig}`, expires_at_millis: 9e15 }),
      'cloud/hierarchy.bin': hierarchy,
      'cloud/octree.bin': fileRoute(30, '"o"'),
      '/images': () => json([{ id: 1, dataset_id: 1, storage_file_path: `${SITE}/${MARK.prefix}/p/pano/1.nvr`, file_path: '1.nvr', hidden: false }]),
      '.nvr': fileRoute(40, '"n"'),
      site_model: () => json({ buildings: [] }),
      '/pois': () => json([{ id: 1, icon: 'img/poi/a.png' }]),
      '/poi_types': () => json([{ id: 2, icon: 'img/poi/b.png' }]),
      '/poi_type_groups': () => json([]),
      '/img/': fileRoute(5, '"i"'),
    },
    { cacheRoutes: true, instanceId: INSTANCE, accessToken: MARK.token },
  );
}

const SITE_BODY = enc(JSON.stringify({ id: SITE, name: 'サイト', description: '' }));

describe('UT-568 site_model の 404 は PIN を止めずに記録を持たず、控えの siteModelSha を null にする', () => {
  it('a. 取得は完了し、site_model の記録を書かない', async () => {
    const { s, pin } = await donePin([{ id: 1, cloud: singleChunkLayer([4]) }], (src) => {
      src.state.apis.site_model = new IvionError('notFound', { status: 404 });
    });
    expect(pin.site.siteModelSha).toBeNull();
    expect(pin.reason).toBeNull();
    expect(s.real.cloud.keysOfPin(pin.id).some((k) => k.includes('|site_model|'))).toBe(false);
  });
  it('b. 控えにあった site_model が 404 になったら差分の削除に数える', async () => {
    const { s, src, pin } = await donePin([{ id: 1, cloud: singleChunkLayer([4]) }]);
    expect(pin.site.siteModelSha).not.toBeNull();
    src.state.apis.site_model = new IvionError('notFound', { status: 404 });
    await runPinJob(context(pin, src.source, jobCaches(s), { mode: 'check' }).ctx);
    expect(pin.state).toBe('diff');
    expect(pin.diff?.cloud.removed.count).toBe(1);
    expect([pin.diff?.cloud.added.count, pin.diff?.cloud.changed.count]).toEqual([0, 0]);
  });
  it('c. 404 以外の失敗は従来どおり中断にする', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.site_model = new IvionError('server', { status: 500 });
    const pin = makePin();
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect([pin.state, pin.reason]).toEqual(['stopped', 'server']);
  });
});

describe('UT-599 取得の控えはオフライン用の記録を SHA-256 で指し、datasets の本文は表示に要る項目だけ', () => {
  it('控えの SHA-256 が記録の本文と一致し、datasets の本文に storage_prefix が無い', async () => {
    const s = await caches();
    const m = realSession();
    const pin = makePin();
    s.pins.push(pin);
    await runPinJob(context(pin, m.session, jobCaches(s), { siteBody: SITE_BODY }).ctx);
    expect(pin.state).toBe('done');
    const read = async (datasetId: number | null, kind: string, sha256: string | null) => {
      expect(sha256, kind).not.toBeNull();
      const key = apiKey({ instanceId: INSTANCE, siteId: SITE, datasetId, kind, sha256: sha256! });
      expect(s.real.cloud.entry(key.text)?.pins, kind).toContain(pin.id);
      const body = await s.real.cloud.get(key);
      expect(body, kind).not.toBeNull();
      expect(sha(body!), kind).toBe(sha256);
      return body!;
    };
    await read(null, 'site', pin.site.siteSha);
    const datasets = JSON.parse(new TextDecoder().decode(await read(null, 'datasets', pin.site.datasetsSha))) as Record<string, unknown>[];
    await read(null, 'site_model', pin.site.siteModelSha);
    const d = pin.datasets[0]!;
    await read(1, 'affine_ref_sys', d.transformSha);
    await read(1, 'metadata', d.metadataSha);
    for (const row of datasets) expect(Object.keys(row).every((k) => ['id', 'label', 'streamable', 'reason', 'contentBox', 'reference_system_id'].includes(k))).toBe(true);
    expect(JSON.stringify(datasets)).not.toContain(MARK.prefix);
    expect(JSON.stringify(datasets)).not.toContain(MARK.extra);
  });
});

describe('UT-484 PIN した後の cache/ の全ファイルにトークン・署名付き URL が無く、点群の側のファイルに storage_prefix が無い', () => {
  // storage_prefix は秘密ではない。.nvr のキーと控えは storage_file_path(<siteId>/<storage_prefix>/pano/<番号>.nvr。詳細設計 §8.2.1・§8.2.2)を持つので、
  // pano/index.json と pins.json には入ってよい。点群の側(cache/cloud の下)だけ prefix が無いことを見る。
  it('トークンと署名付き URL の目印がどのファイルにも無い(storage_prefix は点群の側だけ)', async () => {
    const dir = tmp();
    const settings = new SettingsStore(dir);
    const m = realSession();
    const service = new CacheService({ dir: join(dir, 'cache'), settings, send: () => undefined });
    service.bind({ instanceName: () => 'インスタンス', loggedIn: () => true, offline: () => false, openSource: () => m.session, siteBody: (_i, _s, name) => enc(JSON.stringify({ id: SITE, name, description: '' })) });
    const id = await service.createPin(INSTANCE, SITE, 'サイト名', true);
    await vi.waitFor(() => expect(service.pin(id)?.state).toBe('done'), { timeout: 5000 });
    await service.close();
    const files = (readdirSync(join(dir, 'cache'), { recursive: true }) as string[]).filter((f) => statSync(join(dir, 'cache', f)).isFile());
    expect(files).toContain('pins.json');
    for (const f of files) {
      const text = readFileSync(join(dir, 'cache', f)).toString('latin1');
      for (const mark of [MARK.token, MARK.sig]) {
        expect(f, f).not.toContain(mark);
        expect(text.includes(mark), `${f} ${mark}`).toBe(false);
      }
      if (f.startsWith('cloud')) {
        expect(f, f).not.toContain(MARK.prefix);
        expect(text.includes(MARK.prefix), f).toBe(false);
      }
    }
    const ledger = readFileSync(join(dir, 'cache', 'pins.json'), 'utf8');
    expect(ledger).toContain('サイト名');
    expect(ledger).not.toContain('インスタンス');
  });
});

describe('UT-5103 PIN のアイコンの参照は、icon が null・空の種別の代わりに既定の POI のアイコンを含め、POI の null は含めない(詳細設計 §8.6.2・§9.3.1)', () => {
  it('a〜c', () => {
    const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
    // a. 種別の null と空は既定の 1 つにまとまる。b. POI の null は足さない。c. 参照は昇順で重ならない
    const types = enc([{ id: 1, icon: 'img/poi_navvis/b.png' }, { id: 2, icon: null }, { id: 3, icon: '' }, { id: 4 }, 'x']);
    const pois = enc([{ id: 9, icon: null }, { id: 10, icon: 'img/poi_navvis/b.png' }, { id: 11, icon: 'poi/image/1/icon-a.png' }]);
    expect(iconRefs(types, pois)).toEqual(['img/poi_navvis/b.png', 'img/poi_navvis/generic_poi.png', 'poi/image/1/icon-a.png']);
    // 全部の種別に icon があれば既定は足さない
    expect(iconRefs(enc([{ id: 1, icon: 'img/poi_navvis/b.png' }]), enc([{ id: 9, icon: null }]))).toEqual(['img/poi_navvis/b.png']);
  });
});

describe('UT-6143 アイコンの probe の拒否・欠け・形の違いはそのアイコンだけを飛ばし、完了の行に飛ばした件数を置く', () => {
  it('a. 403・404・invalid のアイコンを飛ばし、残りを取って完了(skipped 3)', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'poi/image/1/a.png' }, { icon: 'poi/image/1/b.png' }, { icon: 'poi/image/1/c.png' }, { icon: 'img/poi_navvis/d.png' }]));
    src.state.icons.set('poi/image/1/a.png', new IvionError('forbidden', { status: 403 }));
    src.state.icons.set('poi/image/1/b.png', new IvionError('notFound', { status: 404 }));
    src.state.icons.set('poi/image/1/c.png', new IvionError('invalid', { reason: 'length' }));
    src.state.icons.set('img/poi_navvis/d.png', { size: 5, etag: '"d"' });
    const pin = makePin(true);
    s.pins.push(pin);
    const result = await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('done');
    expect(pin.reason).toBeNull();
    expect(result.skipped).toBe(3);
    expect(pin.skipped).toBe(3);
    expect(pin.pois?.icons.map((i) => i.ref)).toEqual(['img/poi_navvis/d.png']);
    expect(src.calls.iconReads).toEqual(['img/poi_navvis/d.png']);
  });
  it.each<[string, () => IvionError]>([
    ['b. network', () => new IvionError('network')],
    ['c. server', () => new IvionError('server', { status: 500 })],
  ])('%s のアイコンは仕事を止めて中断', async (_n, error) => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'poi/image/1/a.png' }]));
    src.state.icons.set('poi/image/1/a.png', error());
    const pin = makePin(true);
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('stopped');
    expect(pin.skipped).toBe(0);
  });
  it('d. 飛ばしが無ければ skipped は 0 に戻る', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    const pin = makePin(true);
    pin.skipped = 9;
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('done');
    expect(pin.skipped).toBe(0);
  });
});

describe('UT-6147 飛ばした資源は種類・クエリを除いた参照・理由を 50 件まで残し、data: のアイコンは数えない', () => {
  it('a. 別のオリジン・形の読めない参照・404・403 と一覧に無いデータセットのパノラマを残し、data: と取れるアイコンは数えない', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(
      JSON.stringify([
        { icon: 'data:image/png;base64,AAAA' },
        { icon: 'https://other.example/x.png?x_authorization=secret' },
        { icon: 'img/../bad.png' },
        { icon: 'img/poi_custom/missing.png?v=2' },
        { icon: 'poi/image/1/a.png' },
        { icon: 'img/poi_navvis/ok.png' },
      ]),
    );
    src.state.icons.set('data:image/png;base64,AAAA', 'data');
    src.state.icons.set('https://other.example/x.png?x_authorization=secret', 'outside');
    src.state.icons.set('img/../bad.png', 'unsafe');
    src.state.icons.set('img/poi_custom/missing.png?v=2', new IvionError('notFound', { status: 404 }));
    src.state.icons.set('poi/image/1/a.png', new IvionError('forbidden', { status: 403 }));
    src.state.icons.set('img/poi_navvis/ok.png', { size: 5, etag: '"ok"' });
    src.state.images.push({ id: 9, datasetId: 99, storagePath: '7/p/9.nvr' });
    const pin = makePin(true);
    s.pins.push(pin);
    const result = await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.state).toBe('done');
    expect(pin.skipped).toBe(5);
    const items = [...pin.skippedItems].sort((x, y) => x.ref.localeCompare(y.ref));
    expect(items).toEqual(
      [
        { kind: 'pano', ref: '9.nvr', reason: 'outside' },
        { kind: 'icon', ref: 'https://other.example/x.png', reason: 'outside' },
        { kind: 'icon', ref: 'img/../bad.png', reason: 'unsafe' },
        { kind: 'icon', ref: 'img/poi_custom/missing.png', reason: 'notFound' },
        { kind: 'icon', ref: 'poi/image/1/a.png', reason: 'forbidden' },
      ].sort((x, y) => x.ref.localeCompare(y.ref)),
    );
    expect(result.skippedItems).toEqual(pin.skippedItems);
    expect(JSON.stringify(pin.skippedItems)).not.toContain('secret');
    expect(pin.pois?.icons.map((i) => i.ref)).toEqual(['img/poi_navvis/ok.png']);
    expect(src.calls.iconReads).toEqual(['img/poi_navvis/ok.png']);
  });
  it('b. 60 件を飛ばすと件数は 60、残すのは 50 件。台帳に書いて読み直せ、形の違う項目は捨てる', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    const refs = Array.from({ length: 60 }, (_, i) => `https://other.example/${String(i).padStart(2, '0')}.png`);
    src.state.apis.poi_types = enc(JSON.stringify(refs.map((icon) => ({ icon }))));
    for (const r of refs) src.state.icons.set(r, 'outside');
    const pin = makePin(true);
    s.pins.push(pin);
    await runPinJob(context(pin, src.source, jobCaches(s)).ctx);
    expect(pin.skipped).toBe(60);
    expect(pin.skippedItems).toHaveLength(50);
    const text = serializeLedger([pin]);
    expect(parseLedger(text)?.[0]?.skippedItems).toEqual(pin.skippedItems);
    const broken = JSON.parse(text) as { pins: Record<string, unknown>[] };
    broken.pins[0]!['skippedItems'] = [{ kind: 'icon', ref: 'a.png', reason: 'notFound' }, { kind: 'x', ref: 'b', reason: 'notFound' }, { kind: 'icon', ref: 1, reason: 'notFound' }, { kind: 'icon', ref: 'c', reason: 'gone' }, 'z'];
    expect(parseLedger(JSON.stringify(broken))?.[0]?.skippedItems).toEqual([{ kind: 'icon', ref: 'a.png', reason: 'notFound' }]);
    delete broken.pins[0]!['skippedItems'];
    expect(parseLedger(JSON.stringify(broken))?.[0]?.skippedItems).toEqual([]);
  });
  it('c. skipRefText はクエリとフラグメントを除き、絶対 URL はオリジンとパスにし、256 字に切る', () => {
    expect(skipRefText('poi/image/1?x_authorization=t#f')).toBe('poi/image/1');
    expect(skipRefText('https://u:p@cdn.example/a/b.png?q=1')).toBe('https://cdn.example/a/b.png');
    expect(skipRefText('a'.repeat(300))).toHaveLength(256);
  });
});

describe('UT-6153 取得で飛ばしがあれば、終わりに詳細なログを 1 回分書いてパスを PIN に置き、中断でも理由と例外を書き、飛ばしが無ければ前のログを指さず、差分の確認でも同じ規則で書く', () => {
  type Written = Parameters<NonNullable<PinJobContext['writeLog']>>[0];
  const withLog = (ctx: PinJobContext, written: Written[], path: string | null = '/logs/a.json'): PinJobContext => ({ ...ctx, writeLog: async (input) => (written.push(input), path) });
  it('a. 飛ばしのある完了: アイコンの出どころ・解いた URL・状態・見出し・例外を件ごとに渡し、パスを skipLog に置く', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'img/poi_custom/missing.png' }, { icon: 'https://icons.example/a.png' }]));
    src.state.apis.pois = enc(JSON.stringify([{ icon: 'img/poi_custom/missing.png' }]));
    src.state.icons.set('img/poi_custom/missing.png', new IvionError('notFound', { status: 404 }));
    src.state.icons.set('https://icons.example/a.png', 'outside');
    const headers = { contentType: 'text/html', contentLength: '12', location: null };
    src.state.iconTraces.set('img/poi_custom/missing.png', { url: 'https://x.example/iv/img/poi_custom/missing.png', status: 404, headers });
    src.state.iconTraces.set('https://icons.example/a.png', { url: 'https://icons.example/a.png' });
    const pin = makePin(true);
    s.pins.push(pin);
    const written: Written[] = [];
    await runPinJob(withLog(context(pin, src.source, jobCaches(s)).ctx, written));
    expect(pin.state).toBe('done');
    expect(pin.skipLog).toBe('/logs/a.json');
    expect(written).toHaveLength(1);
    const w = written[0]!;
    expect(w).toMatchObject({ instanceUrl: 'https://x.example/iv', siteId: pin.siteId, state: 'done', skipped: 2 });
    expect(w.endedAt).toBeGreaterThanOrEqual(w.startedAt);
    expect([...w.traces].sort((x, y) => x.ref.localeCompare(y.ref))).toEqual([
      { kind: 'icon', from: ['poiType'], ref: 'https://icons.example/a.png', url: 'https://icons.example/a.png', reason: 'outside' },
      { kind: 'icon', from: ['poiType', 'poi'], ref: 'img/poi_custom/missing.png', url: 'https://x.example/iv/img/poi_custom/missing.png', reason: 'notFound', status: 404, headers, error: 'notFound 404' },
    ]);
  });
  it('b. 中断: それまでの件と理由・例外を書く。c. 飛ばしの無い完了: 書かず skipLog を null に戻す。d. 確認でも同じ規則で書く', async () => {
    const s = await caches();
    const src = fakeSource([{ id: 1, cloud: singleChunkLayer([4]) }]);
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'https://icons.example/a.png' }, { icon: 'poi/image/1/b.png' }]));
    src.state.icons.set('https://icons.example/a.png', 'outside');
    src.state.icons.set('poi/image/1/b.png', new IvionError('network'));
    const pin = makePin(true);
    s.pins.push(pin);
    const written: Written[] = [];
    await runPinJob(withLog(context(pin, src.source, jobCaches(s)).ctx, written, '/logs/b.json'));
    expect(pin.state).toBe('stopped');
    expect(pin.skipLog).toBe('/logs/b.json');
    expect(written[0]).toMatchObject({ state: 'stopped', skipped: 1, failure: { reason: 'network', error: 'network' } });
    expect(written[0]!.traces.map((t) => t.ref)).toEqual(['https://icons.example/a.png']);

    src.state.apis.poi_types = enc('[]');
    pin.state = 'stopped';
    const again: Written[] = [];
    await runPinJob(withLog(context(pin, src.source, jobCaches(s)).ctx, again));
    expect(pin.state).toBe('done');
    expect(again).toEqual([]);
    expect(pin.skipLog).toBeNull();

    pin.skipLog = '/logs/old.json';
    src.state.apis.poi_types = enc(JSON.stringify([{ icon: 'https://icons.example/a.png' }]));
    const checked: Written[] = [];
    await runPinJob(withLog({ ...context(pin, src.source, jobCaches(s)).ctx, mode: 'check' }, checked, '/logs/c.json'));
    expect(checked).toHaveLength(1);
    expect(checked[0]).toMatchObject({ state: 'checked', skipped: 1 });
    expect(checked[0]!.traces.map((t) => t.ref)).toEqual(['https://icons.example/a.png']);
    expect(pin.skipLog).toBe('/logs/c.json');
    expect(pin.skipped).toBe(1);
    expect(pin.skippedItems).toEqual([{ kind: 'icon', ref: 'https://icons.example/a.png', reason: 'outside' }]);
  });
});

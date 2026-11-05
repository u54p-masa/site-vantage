// DiskCache・CacheService のインスタンス単位・サイト単位の削除(詳細設計 §35.3)。DiskCache は偽のファイルの口、CacheService は一時フォルダの実物。
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CacheKey, cloudKey, panoKey } from '../../../src/main/cache/cache-key.ts';
import { CacheService, type CacheHost } from '../../../src/main/cache/cache-service.ts';
import { DiskCache } from '../../../src/main/cache/disk-cache.ts';
import type { PinJobContext } from '../../../src/main/cache/pin-job.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import type { PinSource } from '../../../src/main/site-session.ts';
import type { CacheView } from '../../../src/shared/cache-api.ts';
import { useTmp } from '../helpers.ts';
import { deferred, fakeFs } from './fake-fs.ts';

const tmp = useTmp();
beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => vi.restoreAllMocks());

const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const ck = (instanceId: string, siteId: number, offset: number, size = 4): CacheKey => cloudKey({ instanceId, siteId, datasetId: 1, version: 'v', layer: 'cloud', file: 'octree', offset, size });

async function write(cache: DiskCache, key: CacheKey, size: number, pinId: string | null): Promise<void> {
  const bytes = new Uint8Array(size).fill(3);
  const w = await cache.beginWrite(key, pinId);
  await w.write(bytes);
  await w.commit({ length: size, sha256: sha(bytes) });
}

async function openFake() {
  const f = fakeFs();
  const cache = await DiskCache.open({ dir: '/c/cloud', kind: 'cloud', fs: f.fs, now: Date.now, hasPin: () => true });
  await cache.setLimit(1e12);
  await cache.reconciled;
  return { f, cache };
}

describe('UT-4510 DiskCache の siteUsage と removeScope', () => {
  it('サイトごとの大きさ、サイト単位・インスタンス単位の削除、PIN した記録を残す・消す', async () => {
    const { cache } = await openFake();
    await write(cache, ck('A', 1, 0), 10, null);
    await write(cache, ck('A', 1, 10), 20, 'pin-1');
    await write(cache, ck('A', 2, 0), 30, null);
    await write(cache, ck('B', 1, 0), 40, null);
    expect(Object.fromEntries([...cache.siteUsage()].map(([k, v]) => [k, [v.usedBytes, v.pinnedBytes]]))).toEqual({ 'A|1': [30, 20], 'A|2': [30, 0], 'B|1': [40, 0] });
    const seen: number[] = [];
    // サイト単位で PIN を残す: PIN していない 10 だけ。
    expect(await cache.removeScope({ instanceId: 'A', siteId: 1 }, true, (n) => seen.push(n))).toEqual({ bytes: 10, count: 1 });
    expect(seen).toEqual([10]);
    expect(cache.has(ck('A', 1, 10).text)).toBe(true);
    // インスタンス単位で PIN も消す: 20 と 30。B は残る。
    expect(await cache.removeScope({ instanceId: 'A', siteId: null }, false)).toEqual({ bytes: 50, count: 2 });
    expect([...cache.siteUsage().keys()]).toEqual(['B|1']);
    expect(cache.usage().usedBytes).toBe(40);
    // 対象が無ければ 0。
    expect(await cache.removeScope({ instanceId: 'C', siteId: null }, false)).toEqual({ bytes: 0, count: 0 });
  });
});

describe('UT-4511 removeScope は書き込み中のファイルに触れず、選んだ後に書き直された記録を消さない', () => {
  it('a. 同じキーを書き直している最中の記録は残り、書き終えると新しい記録になる。b. 削除の後に書き終えた別のキーの記録は残る', async () => {
    const { f, cache } = await openFake();
    const busyKey = ck('A', 1, 0);
    await write(cache, busyKey, 10, null);
    await write(cache, ck('A', 1, 10), 10, null);
    // a. 書き直しを開いたまま削除する。
    const again = await cache.beginWrite(busyKey, null);
    // b. 別のキーの書き込みも開いたままにする(索引にまだ無い)。
    const late = ck('A', 1, 20);
    const lateWriter = await cache.beginWrite(late, null);
    const result = await cache.removeScope({ instanceId: 'A', siteId: 1 }, false);
    expect(result).toEqual({ bytes: 10, count: 1 });
    expect(cache.has(busyKey.text)).toBe(true);
    const bytes = new Uint8Array(12).fill(5);
    await again.write(bytes);
    await again.commit({ length: 12, sha256: sha(bytes) });
    await lateWriter.write(bytes);
    await lateWriter.commit({ length: 12, sha256: sha(bytes) });
    expect(cache.entry(busyKey.text)?.length).toBe(12);
    expect(cache.has(late.text)).toBe(true);
    expect(await cache.get(busyKey)).not.toBeNull();
    expect([...f.files.keys()].some((p) => p.endsWith('.tmp'))).toBe(false);
  });
  it('c. 消している間に読み終えていない記録の読みは null になる(ネットから読み直す)', async () => {
    const { f, cache } = await openFake();
    const key = ck('A', 1, 0);
    await write(cache, key, 10, null);
    const gate = deferred<void>();
    f.hold.readFile = (p) => (p.includes(key.hash) ? gate.promise : undefined);
    const reading = cache.get(key);
    await cache.removeScope({ instanceId: 'A', siteId: null }, false);
    gate.resolve();
    expect(await reading).toBeNull();
    expect(cache.has(key.text)).toBe(false);
  });
});

/** 呼ばれるたびに止まる偽の仕事(両側へ記録を 1 つずつ書いてから止まる)。 */
function heldJobs() {
  const runs: PinJobContext[] = [];
  const runJob = async (ctx: PinJobContext): Promise<void> => {
    runs.push(ctx);
    const bytes = new Uint8Array(10).fill(7);
    for (const [cache, key] of [
      [ctx.caches.cloud, ck(ctx.pin.instanceId, ctx.pin.siteId, 0, 10)],
      [ctx.caches.pano, panoKey({ instanceId: ctx.pin.instanceId, siteId: ctx.pin.siteId, datasetId: 1, path: 'pano/1.nvr', etag: null, size: 10 })],
    ] as const) {
      const w = await cache.beginWrite(key, ctx.pin.id);
      await w.write(bytes);
      await w.commit({ length: 10, sha256: sha(bytes) });
    }
    await new Promise<void>((_resolve, reject) => ctx.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  };
  return { runs, runJob };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 5));
};

function makeService(runJob?: (ctx: PinJobContext) => Promise<void>) {
  const dir = tmp();
  const settings = new SettingsStore(dir);
  const sent: CacheView[] = [];
  const svc = new CacheService({ dir: join(dir, 'cache'), settings, now: () => Date.now(), send: (v) => void sent.push(v), ...(runJob === undefined ? {} : { runJob }) });
  const host: CacheHost = { instanceName: () => 'Inst', loggedIn: () => true, offline: () => false, openSource: () => ({ close: () => undefined }) as unknown as PinSource, siteBody: () => new Uint8Array(0) };
  svc.bind(host);
  return { svc, sent };
}

describe('UT-4520 CacheService.deleteScope と siteUsage', () => {
  it('a. PIN を残すと PIN の行と記録と仕事はそのまま、PIN していない記録だけ消える', async () => {
    const jobs = heldJobs();
    const { svc } = makeService(jobs.runJob);
    await svc.ready;
    const pinId = await svc.createPin('A', 1, 's1', false);
    await flush();
    const cloud = svc.cloudCache()!;
    expect(await cloud.put(ck('A', 1, 100), new Uint8Array(5).fill(1))).toBe(true);
    expect(await cloud.put(ck('A', 2, 100), new Uint8Array(6).fill(1))).toBe(true);
    expect((await svc.siteUsage()).map((r) => [r.siteId, r.usedBytes, r.pinnedBytes])).toEqual([
      [1, 25, 20],
      [2, 6, 0],
    ]);
    const r = await svc.deleteScope({ instanceId: 'A', siteId: null, keepPins: true });
    expect(r).toMatchObject({ deletedBytes: 11, deletedCount: 2, removedPins: 0 });
    expect(svc.pin(pinId)).toBeDefined();
    expect(jobs.runs[0]!.signal.aborted).toBe(false);
    expect((await svc.siteUsage()).map((x) => [x.siteId, x.usedBytes])).toEqual([[1, 20]]);
  });
  it('b. PIN を消すと対象の仕事を止めて列から外し、行と記録を消す。他のインスタンス・サイトは残り、次の仕事が走る', async () => {
    const jobs = heldJobs();
    const { svc, sent } = makeService(jobs.runJob);
    await svc.ready;
    const a1 = await svc.createPin('A', 1, 's1', false);
    const a2 = await svc.createPin('A', 2, 's2', false);
    const b = await svc.createPin('B', 1, 'b1', false);
    await flush();
    expect(jobs.runs.map((r) => r.pin.id)).toEqual([a1]);
    const r = await svc.deleteScope({ instanceId: 'A', siteId: 1, keepPins: false });
    await flush();
    expect(r).toMatchObject({ deletedBytes: 20, deletedCount: 2, removedPins: 1 });
    expect(r.removedPinRecords.map((p) => p.id)).toEqual([a1]);
    expect(jobs.runs[0]!.signal.aborted).toBe(true);
    expect(svc.pin(a1)).toBeUndefined();
    expect(svc.pins.map((p) => p.id)).toEqual([a2, b]);
    expect(jobs.runs.map((x) => x.pin.id)).toEqual([a1, a2]);
    expect((await svc.siteUsage()).map((x) => `${x.instanceId}|${x.siteId}`)).toEqual(['A|2']);
    // 終われば cache:changed の deleting は null。
    await new Promise((r) => setTimeout(r, 300));
    expect(sent.at(-1)?.deleting).toBeNull();
  });
  it('c. 進行中の削除がある間の 2 つ目は busy', async () => {
    const { svc } = makeService();
    await svc.ready;
    const cloud = svc.cloudCache()!;
    for (let i = 0; i < 20; i++) await cloud.put(ck('A', 1, i), new Uint8Array(3).fill(1));
    const first = svc.deleteScope({ instanceId: 'A', siteId: null, keepPins: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(svc.deleting).toMatchObject({ instanceId: 'A', siteId: null, totalBytes: 60 });
    expect(svc.view().deleting).toMatchObject({ instanceId: 'A', siteId: null, totalBytes: 60 });
    await expect(svc.deleteScope({ instanceId: 'A', siteId: 1, keepPins: true })).rejects.toMatchObject({ kind: 'busy' });
    expect(await first).toMatchObject({ deletedBytes: 60, deletedCount: 20 });
    expect(svc.deleting).toBeNull();
  });
});

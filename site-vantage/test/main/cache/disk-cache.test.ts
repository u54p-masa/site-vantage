// disk-cache.ts(詳細設計 §8.2・§8.5・§8.6.1)。偽のファイルの口と時計で、書き込み・読み・突き合わせ・失敗・索引の書き込みを試す。
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { type CacheKey, cloudKey, objectPath, panoKey } from '../../../src/main/cache/cache-key.ts';
import { INDEX_FILE, type IndexEntry, TEMP_SUFFIX, serializeIndex } from '../../../src/main/cache/cache-index.ts';
import { DiskCache, type DiskCacheDeps, INDEX_DELAY_MS, WRITE_PAUSE_MS, nodeCacheFs } from '../../../src/main/cache/disk-cache.ts';
import { newPin, serializeLedger } from '../../../src/main/cache/pin-ledger.ts';
import { DEFAULT_SETTINGS, type AppSettings } from '../../../src/shared/bridge-api.ts';
import { type FakeFs, deferred, fakeFs, fsError, settleIo } from './fake-fs.ts';

const DIR = '/c/cloud';
const sha = (b: Uint8Array): string => createHash('sha256').update(b).digest('hex');
const key = (offset: number, instanceId = 'A'): CacheKey => cloudKey({ instanceId, siteId: 1, datasetId: 2, version: 'V', layer: 'cloud', file: 'octree', offset, size: 1 });
const bytes = (n: number, fill = 1): Uint8Array => new Uint8Array(n).fill(fill);
const rel = (k: CacheKey): string => `${k.hash.slice(0, 2)}/${k.hash}`;
const indexPath = join(DIR, INDEX_FILE);

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function open(f: FakeFs, over: Partial<DiskCacheDeps> = {}, limit = 1e12): Promise<DiskCache> {
  const cache = await DiskCache.open({ dir: DIR, kind: 'cloud', fs: f.fs, now: Date.now, ...over });
  await cache.setLimit(limit);
  await cache.reconciled;
  return cache;
}

const indexWrites = (f: FakeFs): number => f.calls.filter(([op, p]) => op === 'rename' && p === indexPath).length;
const indexOnDisk = (f: FakeFs): Record<string, IndexEntry> => (JSON.parse(Buffer.from(f.files.get(indexPath)!).toString('utf8')) as { entries: Record<string, IndexEntry> }).entries;
const temps = (f: FakeFs): string[] => [...f.files.keys()].filter((p) => p.endsWith(TEMP_SUFFIX));

describe('DiskCache', () => {
  it('UT-420 記録は一時ファイルへ書き切り、確かめてから置き換え、その後で索引に載せる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 5_000 });
    const f = fakeFs();
    const cache = await open(f);
    const k = key(0);
    const body = bytes(100, 7);
    const renamed = deferred();
    f.hold.rename = (p) => (p === objectPath(DIR, k.hash) ? renamed.promise : undefined);
    const writing = cache.put(k, body);
    await settleIo();
    // rename の前は索引に無い。
    expect(cache.has(k.text)).toBe(false);
    renamed.resolve();
    expect(await writing).toBe(true);
    const ops = f.calls.filter(([op]) => ['open', 'write', 'close', 'rename'].includes(op)).filter(([, p]) => p.includes(k.hash));
    expect(ops.map(([op]) => op)).toEqual(['open', 'write', 'close', 'rename']);
    expect(ops[0]![1].endsWith(TEMP_SUFFIX)).toBe(true);
    expect(ops[3]![1]).toBe(objectPath(DIR, k.hash));
    expect(cache.entry(k.text)).toEqual({ length: 100, sha256: sha(body), lastUsed: 5_000, pins: [] });
    expect(await cache.get(k)).toEqual(Buffer.from(body));
  });

  it('UT-421 読みで長さか SHA-256 が合わない・開けない記録は消して無いものとする', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 1_000 });
    const f = fakeFs();
    const cache = await open(f);
    const [a, b, c, d] = [key(1), key(2), key(3), key(4)];
    for (const k of [a, b, c, d]) await cache.put(k, bytes(10, 3));
    f.files.set(objectPath(DIR, a.hash), bytes(9, 3));
    const changed = bytes(10, 3);
    changed[5] = 4;
    f.files.set(objectPath(DIR, b.hash), changed);
    f.files.delete(objectPath(DIR, c.hash));
    vi.setSystemTime(9_000);
    for (const k of [a, b, c]) expect(await cache.get(k)).toBeNull();
    await settleIo();
    for (const k of [a, b, c]) expect(cache.has(k.text)).toBe(false);
    expect(cache.stats.corrupt).toBe(3);
    expect(f.files.has(objectPath(DIR, a.hash))).toBe(false);
    expect(f.files.has(objectPath(DIR, b.hash))).toBe(false);
    expect(f.calls.filter(([op, p]) => op === 'unlink' && (p === objectPath(DIR, a.hash) || p === objectPath(DIR, b.hash)))).toHaveLength(2);
    expect(await cache.get(d)).toEqual(Buffer.from(bytes(10, 3)));
    expect(cache.entry(d.text)?.lastUsed).toBe(9_000);
  });

  it('UT-422 起動時の突き合わせはフォルダの一覧だけで行い、終わるまで読み書きを止めない', async () => {
    const f = fakeFs();
    const [k1, k2, k3, n] = [key(1), key(2), key(3), key(9)];
    const entries = new Map<string, IndexEntry>([
      [k1.text, { length: 1, sha256: sha(bytes(1)), lastUsed: 1, pins: ['Q'] }],
      [k2.text, { length: 1, sha256: sha(bytes(1)), lastUsed: 1, pins: ['P'] }],
      [k3.text, { length: 1, sha256: sha(bytes(1)), lastUsed: 1, pins: [] }],
    ]);
    f.put(indexPath, serializeIndex({ entries }));
    for (const k of [k1, k3]) f.put(objectPath(DIR, k.hash), bytes(1));
    const temp = `${objectPath(DIR, k1.hash)}.zzz${TEMP_SUFFIX}`;
    const orphan = objectPath(DIR, 'e'.repeat(64));
    f.put(temp, 'x');
    f.put(orphan, 'x');
    const listing = deferred();
    f.hold.readdir = () => listing.promise;
    const missing: string[] = [];
    const cache = await DiskCache.open({ dir: DIR, kind: 'cloud', fs: f.fs, onMissing: (ids) => void missing.push(...ids) });
    await cache.setLimit(1e12);
    // 一覧を止めている間も書けて読める。
    expect(await cache.put(n, bytes(5, 9))).toBe(true);
    expect(await cache.get(n)).toEqual(Buffer.from(bytes(5, 9)));
    listing.resolve();
    await cache.reconciled;
    await settleIo();
    expect(f.files.has(temp)).toBe(false);
    expect(f.files.has(orphan)).toBe(false);
    expect(f.files.has(objectPath(DIR, n.hash))).toBe(true);
    expect(cache.has(k2.text)).toBe(false);
    expect(missing).toEqual(['P']);
    // 記録の中身は読まない(読んだのは索引と、試験が読んだ n だけ)。
    const reads = f.calls.filter(([op]) => op === 'readFile').map(([, p]) => p);
    expect(reads).toEqual([indexPath, objectPath(DIR, n.hash)]);
  });

  it('UT-423 読めない索引はその種類を空にして始め、indexReset を立てる', async () => {
    for (const broken of ['{broken', JSON.stringify({ version: 2, entries: {} })]) {
      const f = fakeFs();
      const cloudKeyA = key(1);
      const image = { imageId: 1, datasetId: 2, storage_file_path: '1/p/pano/1.nvr', etag: null, size: 3, complete: true };
      const pk = panoKey({ instanceId: 'A', siteId: 1, datasetId: 2, path: image.storage_file_path, etag: null, size: 3 });
      f.put('/c/cloud/index.json', serializeIndex({ entries: new Map([[cloudKeyA.text, { length: 1, sha256: sha(bytes(1)), lastUsed: 1, pins: [] }]]) }));
      f.put(objectPath('/c/cloud', cloudKeyA.hash), bytes(1));
      f.put('/c/pano/index.json', broken);
      f.put(objectPath('/c/pano', pk.hash), bytes(3));
      const pin = { ...newPin('P', 'A', 1, 'S', false), state: 'done' as const, images: [image] };
      f.put('/c/pins.json', serializeLedger([pin]));
      let settings: AppSettings = DEFAULT_SETTINGS;
      const service = new CacheService({ dir: '/c', fs: f.fs, send: () => undefined, settings: { get settings() { return settings; }, patch: (p) => (settings = { ...settings, ...p, cacheLimits: { ...settings.cacheLimits, ...p.cacheLimits } } as AppSettings) } });
      await service.ready;
      await settleIo();
      const view = service.view();
      expect(f.calls.some(([op, p]) => op === 'rm' && p === '/c/pano/objects')).toBe(true);
      expect(f.files.has(objectPath('/c/pano', pk.hash))).toBe(false);
      expect([view.pano.indexReset, view.pano.usedBytes, view.cloud.indexReset, view.cloud.usedBytes]).toEqual([true, 0, false, 1]);
      expect(service.pin('P')).toMatchObject({ state: 'stopped', reason: 'fileMissing' });
    }
    // c. 置き場を用意できない。
    const f = fakeFs();
    f.fail.mkdir = () => fsError('EACCES');
    const cache = await DiskCache.open({ dir: DIR, kind: 'cloud', fs: f.fs });
    await cache.setLimit(1e12);
    expect(cache.writeFailure).toBe('diskError');
    expect(cache.enabled).toBe(false);
    const before = f.calls.length;
    expect(await cache.put(key(1), bytes(1))).toBe(false);
    expect(await cache.get(key(1))).toBeNull();
    expect(f.calls.length).toBe(before);
  });

  it('UT-424 索引と台帳は一時ファイルと rename で書き、変化の種類ごとの間隔でまとめる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 0 });
    const f = fakeFs();
    const cache = await open(f, { hasPin: () => true });
    const k = key(1);
    await cache.put(k, bytes(4));
    await cache.flush();
    const cases: [string, () => Promise<unknown> | unknown, number][] = [
      ['a', () => cache.addMember(k.text, 'P'), INDEX_DELAY_MS.pin],
      ['b', () => cache.put(key(2), bytes(4)), INDEX_DELAY_MS.entries],
      ['c', () => cache.get(k), INDEX_DELAY_MS.lastUsed],
    ];
    for (const [name, change, delay] of cases) {
      const before = indexWrites(f);
      await change();
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(indexWrites(f), `${name} 1 ms 前`).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(indexWrites(f), `${name} ちょうど`).toBe(before + 1);
      const ops = f.calls.filter(([op, p]) => (op === 'open' && p.startsWith(`${indexPath}.`)) || (op === 'rename' && p === indexPath)).slice(-2);
      expect(ops.map(([op]) => op)).toEqual(['open', 'rename']);
    }
    // d. 終了の書き切りは待たない。
    await cache.get(k);
    const before = indexWrites(f);
    await cache.flush();
    expect(indexWrites(f)).toBe(before + 1);
  });

  it.each([
    ['ENOSPC', 'diskFull'],
    ['EDQUOT', 'diskFull'],
    ['EACCES', 'diskError'],
    ['EPERM', 'diskError'],
    ['EROFS', 'diskError'],
  ])('UT-425 書き込みの失敗を diskFull と diskError に分け、記録を残さない(%s)', async (code, kind) => {
    const f = fakeFs();
    const cache = await open(f);
    f.fail.write = () => fsError(code);
    let result: boolean | undefined;
    await expect((async () => (result = await cache.put(key(1), bytes(4))))()).resolves.toBe(false);
    expect(result).toBe(false);
    expect(cache.writeFailure).toBe(kind);
    expect(temps(f)).toEqual([]);
    expect(cache.has(key(1).text)).toBe(false);
    expect(cache.usage().usedBytes).toBe(0);
  });

  it('UT-426 消去は PIN していない記録だけを消す', async () => {
    const f = fakeFs();
    const cache = await open(f, { hasPin: () => true });
    const [a, b, c] = [key(1), key(2), key(3)];
    await cache.put(a, bytes(10));
    await cache.put(b, bytes(20));
    await cache.put(c, bytes(30));
    cache.addMember(c.text, 'P');
    await cache.clearUnpinned();
    expect([cache.has(a.text), cache.has(b.text), cache.has(c.text)]).toEqual([false, false, true]);
    expect([f.files.has(objectPath(DIR, a.hash)), f.files.has(objectPath(DIR, b.hash))]).toEqual([false, false]);
    expect(cache.usage()).toMatchObject({ usedBytes: 30, pinnedUsedBytes: 30 });
  });

  it('UT-427 インスタンスの削除はそのインスタンスの記録だけを消す', async () => {
    const f = fakeFs();
    const cache = await open(f, { hasPin: () => true });
    const [a1, a2, b1, b2] = [key(1, 'A'), key(2, 'A'), key(1, 'B'), key(2, 'B')];
    for (const k of [a1, a2, b1, b2]) await cache.put(k, bytes(4));
    cache.addMember(a1.text, 'P');
    cache.addMember(b1.text, 'Q');
    f.fail.unlink = (p) => (p === objectPath(DIR, a2.hash) ? fsError('EBUSY') : undefined);
    await expect(cache.removeInstance('A')).resolves.toBeUndefined();
    expect([cache.has(a1.text), cache.has(a2.text), cache.has(b1.text), cache.has(b2.text)]).toEqual([false, false, true, true]);
    expect(f.files.has(objectPath(DIR, a2.hash))).toBe(true);
    await cache.close();
    delete f.fail.unlink;
    const again = await open(f);
    await settleIo();
    expect(f.files.has(objectPath(DIR, a2.hash))).toBe(false);
    expect(again.has(b1.text)).toBe(true);
  });

  it('UT-428 記録と索引はアプリを作り直しても読める', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sv-cache-'));
    try {
      const dir = (kind: 'cloud' | 'pano') => join(root, 'cache', kind);
      const openReal = async (kind: 'cloud' | 'pano') => {
        const c = await DiskCache.open({ dir: dir(kind), kind, fs: nodeCacheFs, hasPin: () => true });
        await c.setLimit(1e12);
        await c.reconciled;
        return c;
      };
      const ck = key(1);
      const pk = panoKey({ instanceId: 'A', siteId: 1, datasetId: 2, path: '1/p/pano/1.nvr', etag: '"e"', size: 3 });
      const cloud = await openReal('cloud');
      const pano = await openReal('pano');
      await cloud.put(ck, bytes(5, 2));
      await pano.put(pk, bytes(3, 4));
      cloud.addMember(ck.text, 'P');
      await cloud.close();
      await pano.close();
      const cloud2 = await openReal('cloud');
      const pano2 = await openReal('pano');
      expect(await cloud2.get(ck)).toEqual(Buffer.from(bytes(5, 2)));
      expect(await pano2.get(pk)).toEqual(Buffer.from(bytes(3, 4)));
      expect(cloud2.entry(ck.text)?.pins).toEqual(['P']);
      const all = (readdirSync(root, { recursive: true }) as string[]).filter((p) => p.includes('objects/') && !p.endsWith('objects') && /[0-9a-f]{64}$/.test(p));
      expect(all.length).toBe(2);
      for (const p of all) expect(p.startsWith(join('cache', 'cloud')) || p.startsWith(join('cache', 'pano'))).toBe(true);
      expect(readFileSync(join(dir('cloud'), INDEX_FILE), 'utf8')).toContain(ck.text);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('UT-429 使用量は索引の length の合計で、PIN の使用量は PIN を含む記録の合計', async () => {
    const f = fakeFs();
    const cache = await open(f, { hasPin: () => true });
    const [a, b, c, d] = [key(1), key(2), key(3), key(4)];
    await cache.put(a, bytes(10));
    await cache.put(b, bytes(20));
    await cache.put(c, bytes(30));
    await cache.put(d, bytes(40));
    cache.addMember(c.text, 'P');
    cache.addMember(c.text, 'Q');
    cache.addMember(d.text, 'P');
    expect(cache.usage()).toMatchObject({ usedBytes: 100, pinnedUsedBytes: 70 });
  });

  it('UT-430 普段使いの書き込みの失敗は diskFull で 5 分、diskError で再起動まで書かない', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 0 });
    // a. diskFull は 5 分止める。
    const f = fakeFs();
    let changed = 0;
    const cache = await open(f, { onChanged: () => void changed++ });
    await cache.put(key(1), bytes(4));
    f.fail.write = () => fsError('ENOSPC');
    changed = 0;
    expect(await cache.put(key(2), bytes(4))).toBe(false);
    expect(cache.writeFailure).toBe('diskFull');
    expect(changed).toBeGreaterThan(0);
    delete f.fail.write;
    vi.setSystemTime(WRITE_PAUSE_MS - 1);
    const opens = f.calls.filter(([op]) => op === 'open').length;
    expect(await cache.put(key(3), bytes(4))).toBe(false);
    expect(f.calls.filter(([op]) => op === 'open').length).toBe(opens);
    expect(await cache.get(key(1))).toEqual(Buffer.from(bytes(4)));
    vi.setSystemTime(WRITE_PAUSE_MS);
    expect(await cache.put(key(3), bytes(4))).toBe(true);
    // b. diskError は再起動まで止める。
    const g = fakeFs();
    let changedB = 0;
    const other = await open(g, { onChanged: () => void changedB++ });
    await other.put(key(1), bytes(4));
    g.fail.write = () => fsError('EACCES');
    changedB = 0;
    expect(await other.put(key(2), bytes(4))).toBe(false);
    delete g.fail.write;
    vi.setSystemTime(WRITE_PAUSE_MS + 60 * 60 * 1000);
    expect(await other.put(key(3), bytes(4))).toBe(false);
    expect(other.writeFailure).toBe('diskError');
    expect(changedB).toBeGreaterThan(0);
    expect(await other.get(key(1))).toEqual(Buffer.from(bytes(4)));
  });

  it('UT-W201 rename と unlink の失敗の分岐', async () => {
    // a. 記録の rename が EACCES。
    const f = fakeFs();
    const cache = await open(f);
    f.fail.rename = (p) => (p === objectPath(DIR, key(1).hash) ? fsError('EACCES') : undefined);
    expect(await cache.put(key(1), bytes(4))).toBe(false);
    expect(cache.writeFailure).toBe('diskError');
    expect(cache.has(key(1).text)).toBe(false);
    // b. 追い出しの unlink が EBUSY。
    const g = fakeFs();
    const small = await open(g, {}, 10);
    await small.put(key(1), bytes(8));
    g.fail.unlink = () => fsError('EBUSY');
    await expect(small.setLimit(4)).resolves.toBeUndefined();
    expect(small.has(key(1).text)).toBe(false);
    // c. 書き込みの失敗の後始末の unlink も失敗し、次の起動で一時ファイルが消える。
    const h = fakeFs();
    const third = await open(h);
    h.fail.write = () => fsError('EIO');
    h.fail.unlink = () => fsError('EBUSY');
    expect(await third.put(key(1), bytes(4))).toBe(false);
    expect(temps(h)).toHaveLength(1);
    delete h.fail.write;
    delete h.fail.unlink;
    await third.close();
    await open(h);
    await settleIo();
    expect(temps(h)).toEqual([]);
  });

  it('UT-W206 索引の書き込みの間隔は短い方へ寄せる', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 0 });
    const f = fakeFs();
    const cache = await open(f, { hasPin: () => true });
    const k = key(1);
    await cache.put(k, bytes(4));
    await cache.flush();
    const before = indexWrites(f);
    await cache.get(k);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(indexWrites(f)).toBe(before);
    cache.addMember(k.text, 'P');
    // 書き込みの最中に記録を足す。
    const renaming = deferred();
    f.hold.rename = (p) => (p === indexPath ? renaming.promise : undefined);
    await vi.advanceTimersByTimeAsync(INDEX_DELAY_MS.pin);
    const n = key(2);
    await cache.put(n, bytes(4));
    renaming.resolve();
    await settleIo();
    expect(indexWrites(f)).toBe(before + 1);
    const first = indexOnDisk(f);
    expect(first[k.text]).toMatchObject({ pins: ['P'], lastUsed: 0 });
    expect(first[n.text]).toBeUndefined();
    delete f.hold.rename;
    await vi.advanceTimersByTimeAsync(INDEX_DELAY_MS.entries);
    await settleIo();
    expect(indexWrites(f)).toBe(before + 2);
    expect(indexOnDisk(f)[n.text]).toBeDefined();
  });

  it('UT-W207 キャッシュの I/O と SHA-256 はメインのイベントループを止める同期の呼び出しを使わない', () => {
    const dir = join(process.cwd(), 'src/main/cache');
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => join(dir, f));
    files.push(join(process.cwd(), 'src/main/site-session.ts'));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) expect(readFileSync(file, 'utf8'), file).not.toMatch(/\b\w+Sync\s*\(/);
  });
});

// 普段の表示のパノラマ写真と 2D マップの範囲の記録(詳細設計 §43.4.4。単体試験仕様 test-unit/pano-fast.yml)。本物の CacheService とディスクで見る。
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { mapKey, mapPartKey, panoKey, panoPartKey, parseKey } from '../../../src/main/cache/cache-key.ts';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const part = { datasetId: 3, path: '7/datasets_web/p/pano/1.nvr', etag: '"e|1"', size: 1000, offset: 4, length: 96 };

describe('UT-5520 panoPartKey・mapPartKey はファイルの要素を「パス#開始+長さ」にし、parseKey で読める', () => {
  it('pano と map のキー・範囲の違いで別のキー・読みの所属', () => {
    const id = { instanceId: 'i1', siteId: 7 };
    const k = panoPartKey({ ...id, ...part });
    expect(k).toEqual(panoKey({ ...id, ...part, path: `${part.path}#4+96` }));
    expect(panoPartKey({ ...id, ...part, offset: 5 }).text).not.toBe(k.text);
    expect(parseKey(k.text)).toMatchObject({ kind: 'pano', instanceId: 'i1', siteId: 7, datasetId: 3, path: `${part.path}#4+96` });
    const m = mapPartKey({ ...id, ...part, datasetId: 0 });
    expect(m).toEqual(mapKey({ ...id, ...part, datasetId: 0, path: `${part.path}#4+96` }));
    expect(parseKey(m.text)).toMatchObject({ kind: 'map', datasetId: 0 });
  });
});

function service(pano?: number) {
  const dir = tmp();
  const settings = new SettingsStore(dir);
  if (pano !== undefined) settings.patch({ cacheLimits: { pano } });
  return new CacheService({ dir: join(dir, 'cache'), settings, now: () => Date.now(), send: () => undefined });
}

describe('UT-5521 viewerDisk は pano をパノラマ写真の側、map を点群の側に書いて読み、キャッシュの削除で消える', () => {
  it('書く → 読む(hits)・同じキーを 2 度書かない・別のサイトは当たらない・サイト単位の削除', async () => {
    const svc = service();
    await svc.ready;
    const store = svc.viewerDisk('i1', 7);
    const bytes = Uint8Array.from({ length: 96 }, (_, i) => i);
    expect(await store.read('pano', part)).toBeNull();
    store.write('pano', part, bytes);
    store.write('pano', part, bytes);
    store.write('map', { ...part, datasetId: 0 }, bytes);
    await vi.waitFor(async () => expect([...((await store.read('pano', part)) ?? [])]).toEqual([...bytes]));
    expect([...((await store.read('map', { ...part, datasetId: 0 })) ?? [])]).toEqual([...bytes]);
    const stats = svc.stats();
    expect(stats.pano.writes).toBe(1);
    expect(stats.pano.fetches).toBe(1);
    expect(stats.pano.hits).toBeGreaterThanOrEqual(1);
    expect(stats.cloud.writes).toBe(1);
    expect(stats.pano.usedBytes).toBe(96);
    expect(await svc.viewerDisk('i1', 8).read('pano', part)).toBeNull();
    await svc.deleteScope({ instanceId: 'i1', siteId: 7, keepPins: false });
    expect(await store.read('pano', part)).toBeNull();
    expect(await store.read('map', { ...part, datasetId: 0 })).toBeNull();
    expect(svc.stats().pano.usedBytes).toBe(0);
    await svc.close();
  });
  it('側が無効なら読まず書かない', async () => {
    const svc = service(0);
    await svc.ready;
    const store = svc.viewerDisk('i1', 7);
    store.write('pano', part, new Uint8Array(96));
    await new Promise((r) => setTimeout(r, 20));
    expect(await store.read('pano', part)).toBeNull();
    expect(svc.stats().pano.writes).toBe(0);
    await svc.close();
  });
});

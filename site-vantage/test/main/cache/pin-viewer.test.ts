// パノラマの表示と 2D フロアマップのための PIN の足し分(詳細設計 §21.3.4。単体試験仕様 test-unit/pano-map.yml)。
// 仕事は本物の runPinJob を偽の PinSource(pin-fixture.ts)で流し、CacheService.viewerStore は本物の CacheService とディスクで読む。
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CacheService } from '../../../src/main/cache/cache-service.ts';
import { newPin, readPin } from '../../../src/main/cache/pin-ledger.ts';
import { viewImagesBody } from '../../../src/main/cache/pin-job.ts';
import { SettingsStore } from '../../../src/main/settings-store.ts';
import { useTmp } from '../helpers.ts';
import { INSTANCE, SITE, fakeSource, singleChunkLayer } from './pin-fixture.ts';

const tmp = useTmp();
const enc = (t: string): Uint8Array => new TextEncoder().encode(t);
const dec = (b: Uint8Array | null): string | null => (b === null ? null : new TextDecoder().decode(b));
const flush = async (): Promise<void> => {
  for (let i = 0; i < 200; i++) await new Promise((r) => setImmediate(r));
};

const IMAGES = [
  { id: 1, dataset_id: 1, storage_file_path: `${SITE}/PREFIX/p/pano/1.nvr`, file_path: '1.nvr', hidden: false, location: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 }, extra: 'x' },
  { id: 2, dataset_id: 1, storage_file_path: `${SITE}/PREFIX/p/pano/2.nvr`, hidden: true },
  { id: 3, dataset_id: 1 },
  'not a row',
];

describe('UT-2925 古い PIN の記録は imagesSha と gridmapYaml を持たずに読め、持てば読む', () => {
  it('無し・在り・形の違い', () => {
    const base = JSON.parse(JSON.stringify(newPin('p', INSTANCE, SITE, 's', false))) as Record<string, unknown>;
    const dataset = { datasetId: 1, version: 'v', hierarchyDigest: 'h', transformSha: 'a'.repeat(64), metadataSha: 'b'.repeat(64), visibilityMetadataSha: null, gridmap: { path: 'maps/m.png', etag: null, size: 3 }, bytes: 1, complete: true };
    const old = readPin({ ...base, datasets: [dataset] })!;
    expect(old.site.imagesSha).toBeUndefined();
    expect(old.datasets[0]!.gridmapYaml).toBeUndefined();
    const now = readPin({ ...base, site: { ...(base['site'] as object), imagesSha: 'c'.repeat(64) }, datasets: [{ ...dataset, gridmapYaml: { path: 'maps/m.yaml', etag: '"e"', size: 9 } }] })!;
    expect(now.site.imagesSha).toBe('c'.repeat(64));
    expect(now.datasets[0]!.gridmapYaml).toEqual({ path: 'maps/m.yaml', etag: '"e"', size: 9 });
    expect(readPin({ ...base, site: { ...(base['site'] as object), imagesSha: 'short' } })).toBeNull();
    expect(readPin({ ...base, datasets: [{ ...dataset, gridmapYaml: { path: 1 } }] })).toBeNull();
  });
});

describe('UT-2926 viewImagesBody は表示に要る項目だけへ削り、storage_file_path をファイル名だけにする', () => {
  it('削る・行でないものと storage_file_path の無い行を捨てる・読めない本文', () => {
    const out = JSON.parse(dec(viewImagesBody(enc(JSON.stringify(IMAGES))))!) as unknown[];
    expect(out).toEqual([
      { id: 1, dataset_id: 1, storage_file_path: '1.nvr', hidden: false, location: { x: 1, y: 2, z: 3 }, orientation: { x: 0, y: 0, z: 0, w: 1 } },
      { id: 2, dataset_id: 1, storage_file_path: '2.nvr', hidden: true },
    ]);
    expect(JSON.stringify(out)).not.toContain('PREFIX');
    expect(viewImagesBody(enc('{nope'))).toBeNull();
    expect(viewImagesBody(enc('{"a":1}'))).toBeNull();
  });
});

function serviceWith(src: ReturnType<typeof fakeSource>) {
  const dir = tmp();
  const svc = new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), now: () => Date.now(), send: () => undefined });
  svc.bind({ instanceName: () => 'Inst', loggedIn: () => true, offline: () => false, openSource: () => src.source, siteBody: () => enc('{"id":7,"name":"s","description":""}') });
  return svc;
}

describe('UT-2927 PIN は削った images の本文と、在ればグリッドマップの置き方を残し、viewerStore で読める', () => {
  it('images・.nvr・地図の 3 つを引き、無い画像と置き方の無いデータセットは null', async () => {
    const src = fakeSource([
      { id: 1, cloud: singleChunkLayer([5]), gridmap: 'maps/map.2cm.png' },
      { id: 2, cloud: singleChunkLayer([6]), gridmap: 'maps/other.png' },
    ]);
    src.state.apis.site_model = enc('[]');
    src.state.images = [{ id: 1, datasetId: 1, storagePath: 'pano/1.nvr' }];
    src.state.imagesBody = enc(JSON.stringify(IMAGES));
    src.state.files.set('1|pano/1.nvr', { size: 4, etag: '"n"' });
    src.state.files.set('1|maps/map.2cm.png', { size: 5, etag: '"p"' });
    src.state.files.set('1|maps/map.2cm.yaml', { size: 6, etag: '"y"' });
    src.state.files.set('2|maps/other.png', { size: 7, etag: null });
    const svc = serviceWith(src);
    await svc.ready;
    const id = await svc.createPin(INSTANCE, SITE, 's', false);
    for (let i = 0; i < 20 && svc.pin(id)!.state !== 'done'; i++) await flush();
    const pin = svc.pin(id)!;
    expect(pin.state).toBe('done');
    expect(pin.site.imagesSha).toMatch(/^[0-9a-f]{64}$/);
    expect(pin.datasets.find((d) => d.datasetId === 1)!.gridmapYaml).toEqual({ path: 'maps/map.2cm.yaml', etag: '"y"', size: 6 });
    expect(pin.datasets.find((d) => d.datasetId === 2)!.gridmapYaml).toBeUndefined();
    const store = svc.viewerStore(pin);
    expect(dec(await store.images())).toBe(dec(viewImagesBody(enc(JSON.stringify(IMAGES)))));
    // 偽の取得は位置の下位 8 ビットの並びを返す。
    expect([...(await store.pano(1))!]).toEqual([0, 1, 2, 3]);
    expect(await store.pano(9)).toBeNull();
    const map = await store.gridmap(1);
    expect(map?.png.byteLength).toBe(5);
    expect(map?.yaml.byteLength).toBe(6);
    expect(await store.gridmap(2)).toBeNull();
    expect(await store.gridmap(99)).toBeNull();
  });
});

describe('UT-2928 viewerStore は控えの無い・欠けた・古い PIN で null を返す', () => {
  it('imagesSha 無し・complete が偽の画像・キャッシュが開いていない', async () => {
    const dir = tmp();
    const svc = new CacheService({ dir: join(dir, 'cache'), settings: new SettingsStore(dir), now: () => Date.now(), send: () => undefined });
    const pin = { ...newPin('p', INSTANCE, SITE, 's', false), images: [{ imageId: 1, datasetId: 1, storage_file_path: 'pano/1.nvr', etag: null, size: 1, complete: false }] };
    // 開く前(キャッシュが無い)。
    const before = svc.viewerStore(pin);
    expect(await before.images()).toBeNull();
    expect(await before.gridmap(1)).toBeNull();
    await svc.ready;
    const store = svc.viewerStore(pin);
    expect(await store.images()).toBeNull();
    expect(await store.pano(1)).toBeNull();
  });
});

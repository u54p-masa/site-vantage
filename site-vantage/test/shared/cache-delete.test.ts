// cache-api.ts のインスタンス単位・サイト単位の削除の口(詳細設計 §35.2)。
import { describe, expect, it } from 'vitest';
import { apiKey, cloudKey, iconKey, mapKey, panoKey } from '../../src/main/cache/cache-key.ts';
import { keyInScope, parseCacheDeleteRequest, scopeOfKey, scopeUsage } from '../../src/shared/cache-api.ts';

describe('UT-4500 parseCacheDeleteRequest は形の正しい引数だけを通す', () => {
  it('正しい形と違う形', () => {
    expect(parseCacheDeleteRequest({ instanceId: 'a', siteId: null, keepPins: true })).toEqual({ instanceId: 'a', siteId: null, keepPins: true });
    expect(parseCacheDeleteRequest({ instanceId: 'a', siteId: 0, keepPins: false, extra: 1 })).toEqual({ instanceId: 'a', siteId: 0, keepPins: false });
    for (const bad of [null, undefined, [], 'a', { siteId: null, keepPins: true }, { instanceId: '', siteId: null, keepPins: true }, { instanceId: 'x'.repeat(129), siteId: null, keepPins: true }, { instanceId: 'a|b', siteId: null, keepPins: true }, { instanceId: 'a', siteId: -1, keepPins: true }, { instanceId: 'a', siteId: 1.5, keepPins: true }, { instanceId: 'a', siteId: '1', keepPins: true }, { instanceId: 'a', keepPins: true }, { instanceId: 'a', siteId: null }, { instanceId: 'a', siteId: null, keepPins: 1 }]) {
      expect(parseCacheDeleteRequest(bad), JSON.stringify(bad)).toBeNull();
    }
    expect(parseCacheDeleteRequest({ instanceId: 'x'.repeat(128), siteId: null, keepPins: true })).not.toBeNull();
  });
});

describe('UT-4501 scopeOfKey・keyInScope は 5 種類のキーのインスタンスとサイトを読む', () => {
  const id = { instanceId: 'inst-1', siteId: 7 };
  const keys = [
    cloudKey({ ...id, datasetId: 2, version: 'v', layer: 'cloud', file: 'octree', offset: 0, size: 1 }),
    panoKey({ ...id, datasetId: 2, path: 'p/1.nvr', etag: 'a|b', size: 3 }),
    mapKey({ ...id, datasetId: 2, path: 'map.png', etag: null, size: 3 }),
    apiKey({ ...id, datasetId: null, kind: 'datasets', sha256: 'f'.repeat(64) }),
    iconKey({ ...id, ref: 'icons/a.png', etag: null, size: 3 }),
  ];
  it('どれも同じインスタンスとサイトを返し、対象の照合は siteId が null ならインスタンス全体', () => {
    for (const k of keys) {
      expect(scopeOfKey(k.text), k.text).toEqual(id);
      expect(keyInScope(k.text, { instanceId: 'inst-1', siteId: null })).toBe(true);
      expect(keyInScope(k.text, { instanceId: 'inst-1', siteId: 7 })).toBe(true);
      expect(keyInScope(k.text, { instanceId: 'inst-1', siteId: 8 })).toBe(false);
      expect(keyInScope(k.text, { instanceId: 'inst-2', siteId: null })).toBe(false);
    }
  });
  it('読めないキーは null で、どの対象にも入らない', () => {
    for (const bad of ['', 'cloud', 'cloud|a', 'cloud||1|2', 'cloud|a|x|2', 'cloud|a|-1|2', `cloud|a|${'9'.repeat(20)}|2`]) {
      expect(scopeOfKey(bad), bad).toBeNull();
      expect(keyInScope(bad, { instanceId: 'a', siteId: null })).toBe(false);
    }
    expect(scopeOfKey('cloud|a|12')).toEqual({ instanceId: 'a', siteId: 12 });
  });
});

describe('UT-4502 scopeUsage はサイトごとの行を対象で足す', () => {
  it('インスタンス全体・サイト・該当なし', () => {
    const rows = [
      { instanceId: 'a', siteId: 1, usedBytes: 10, pinnedBytes: 4 },
      { instanceId: 'a', siteId: 2, usedBytes: 5, pinnedBytes: 0 },
      { instanceId: 'b', siteId: 1, usedBytes: 100, pinnedBytes: 100 },
    ];
    expect(scopeUsage(rows, { instanceId: 'a', siteId: null })).toEqual({ usedBytes: 15, pinnedBytes: 4 });
    expect(scopeUsage(rows, { instanceId: 'a', siteId: 2 })).toEqual({ usedBytes: 5, pinnedBytes: 0 });
    expect(scopeUsage(rows, { instanceId: 'c', siteId: null })).toEqual({ usedBytes: 0, pinnedBytes: 0 });
  });
});

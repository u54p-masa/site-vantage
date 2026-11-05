// cache-api.ts のサイトごとのダウンロードの口の検査(詳細設計 §49.2)。
import { describe, expect, it } from 'vitest';
import { parseCacheDownloadRequest } from '../../src/shared/cache-api.ts';

describe('UT-6100 parseCacheDownloadRequest は形の正しい引数だけを通し、余分なキーを落とす', () => {
  it('正しい形は { instanceId, siteId } だけを返し、128 字は通る。それ以外は null', () => {
    expect(parseCacheDownloadRequest({ instanceId: 'i1', siteId: 0 })).toEqual({ instanceId: 'i1', siteId: 0 });
    expect(parseCacheDownloadRequest({ instanceId: 'i1', siteId: 7, extra: 'x' })).toEqual({ instanceId: 'i1', siteId: 7 });
    expect(parseCacheDownloadRequest({ instanceId: 'a'.repeat(128), siteId: 1 })).toEqual({ instanceId: 'a'.repeat(128), siteId: 1 });
    const bad: unknown[] = [
      null,
      [],
      'i1',
      { siteId: 1 },
      { instanceId: '', siteId: 1 },
      { instanceId: 'a'.repeat(129), siteId: 1 },
      { instanceId: 'a|b', siteId: 1 },
      { instanceId: 3, siteId: 1 },
      { instanceId: 'i1', siteId: null },
      { instanceId: 'i1', siteId: -1 },
      { instanceId: 'i1', siteId: 1.5 },
      { instanceId: 'i1', siteId: '1' },
      { instanceId: 'i1' },
    ];
    for (const v of bad) expect(parseCacheDownloadRequest(v), JSON.stringify(v)).toBeNull();
  });
});

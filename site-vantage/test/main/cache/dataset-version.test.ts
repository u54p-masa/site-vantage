// dataset-version.ts(詳細設計 §8.2.3)。版と全階層のハッシュ。
import { describe, expect, it } from 'vitest';
import { type DigestChunk, type VersionInput, datasetVersion, hierarchyDigest } from '../../../src/main/cache/dataset-version.ts';

const b = (s: string): Uint8Array => new TextEncoder().encode(s);
const BASE: VersionInput = {
  cloudMetadata: b('{"a":1}'),
  visibilityMetadata: b('{"v":1}'),
  cloudRoot: b('root-c'),
  visibilityRoot: b('root-v'),
  cloudHierarchy: { size: 100, etag: '"h"' },
  cloudOctree: { size: 1000, etag: '"o"' },
  visibilityHierarchy: { size: 50, etag: '"vh"' },
  visibilityOctree: { size: 500, etag: '"vo"' },
};

describe('dataset-version', () => {
  it('UT-450 版は 16 進 64 桁で、入力の各要素の変化で変わる', async () => {
    const base = await datasetVersion(BASE);
    expect(base).toMatch(/^[0-9a-f]{64}$/);
    expect(await datasetVersion(BASE)).toBe(base);
    const variants: VersionInput[] = [
      { ...BASE, cloudMetadata: b('{"a":2}') },
      { ...BASE, visibilityMetadata: null },
      { ...BASE, cloudRoot: b('root-d') },
      { ...BASE, cloudOctree: { size: 1000, etag: '"o2"' } },
      { ...BASE, cloudHierarchy: { size: 101, etag: '"h"' } },
      { ...BASE, cloudOctree: { size: 1000, etag: null } },
    ];
    for (const v of variants) {
      const version = await datasetVersion(v);
      expect(version).toMatch(/^[0-9a-f]{64}$/);
      expect(version).not.toBe(base);
    }
  });

  it('UT-451 版の区切りは有無と長さを持ち、無しと空と境目のずれを取り違えない', async () => {
    expect(await datasetVersion({ ...BASE, visibilityMetadata: null })).not.toBe(await datasetVersion({ ...BASE, visibilityMetadata: new Uint8Array(0) }));
    expect(await datasetVersion({ ...BASE, cloudMetadata: b('ab'), cloudRoot: b('c') })).not.toBe(await datasetVersion({ ...BASE, cloudMetadata: b('a'), cloudRoot: b('bc') }));
    expect(await datasetVersion({ ...BASE, cloudOctree: { size: 1, etag: null } })).not.toBe(await datasetVersion({ ...BASE, cloudOctree: { size: 1, etag: '' } }));
  });

  it('UT-452 全階層のハッシュは層・offset の順に並べ、渡す順によらない', async () => {
    const chunks: DigestChunk[] = [
      { layer: 'cloud', offset: 0, size: 2, bytes: b('ab') },
      { layer: 'cloud', offset: 50, size: 2, bytes: b('cd') },
      { layer: 'visibility', offset: 0, size: 2, bytes: b('ef') },
    ];
    const base = await hierarchyDigest(chunks);
    expect(await hierarchyDigest([chunks[2]!, chunks[0]!, chunks[1]!])).toBe(base);
    expect(await hierarchyDigest([chunks[1]!, chunks[2]!, chunks[0]!])).toBe(base);
    const changed: DigestChunk[][] = [
      [{ ...chunks[0]!, bytes: b('ax') }, chunks[1]!, chunks[2]!],
      [chunks[0]!, { ...chunks[1]!, offset: 51 }, chunks[2]!],
      [chunks[0]!, { ...chunks[1]!, size: 3 }, chunks[2]!],
      [chunks[0]!, chunks[1]!, { ...chunks[2]!, layer: 'cloud', offset: 99 }],
      [chunks[0]!, chunks[1]!, { ...chunks[2]!, layer: 'cloud' }],
    ];
    for (const c of changed) expect(await hierarchyDigest(c)).not.toBe(base);
  });
});

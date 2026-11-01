// reader/thumbs-cache.ts(詳細設計 §2.33。test-unit/app-mask-thumbnails.yml の UT-1910〜UT-1912)。
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { THUMBS_CACHE_VERSION, decodeThumbsCache, encodeThumbsCache, readThumbsCache, thumbsCachePath, writeThumbsCache } from '../../src/reader/thumbs-cache.ts';

const source = { fileName: 's.bundle', size: 123, serial: 'S1' };
const entries = [
  { id: 'A', key: '["k1"]', bytes: new Uint8Array([0xff, 0xd8, 1, 2]) },
  { id: 'B', key: '["k2"]', bytes: new Uint8Array([0xff, 0xd8]) },
];

function withHeader(bytes: Buffer, edit: (header: Record<string, unknown>) => void): Buffer {
  const length = bytes.readUInt32LE(8);
  const header = JSON.parse(bytes.subarray(12, 12 + length).toString('utf8')) as Record<string, unknown>;
  edit(header);
  const next = Buffer.from(JSON.stringify(header), 'utf8');
  const prefix = Buffer.alloc(4);
  prefix.writeUInt32LE(next.length, 0);
  return Buffer.concat([bytes.subarray(0, 8), prefix, next, bytes.subarray(12 + length)]);
}

describe('UT-1910 符号化と復号の往復で id・鍵・JPEG がそろい、名前は .mask.json を除いて .thumbs.bin', () => {
  it('UT-1910 往復と名前', () => {
    const bytes = encodeThumbsCache(source, entries);
    expect(bytes.subarray(0, 8).toString('latin1')).toBe('BETHUMB\n');
    expect(decodeThumbsCache(bytes, source)).toEqual(entries);
    expect(decodeThumbsCache(encodeThumbsCache(source, []), source)).toEqual([]);
    expect(THUMBS_CACHE_VERSION).toBe(1);
    expect(thumbsCachePath('/d/s.mask.json')).toBe('/d/s.thumbs.bin');
    expect(thumbsCachePath('/d/s.json')).toBe('/d/s.json.thumbs.bin');
  });
});

describe('UT-1911 壊れた・合わないファイルは null(投げない)', () => {
  it('UT-1911 印・版・識別 3 つ・本体・長さ', () => {
    const good = encodeThumbsCache(source, entries);
    const flipped = Buffer.from(good);
    flipped[flipped.length - 1]! ^= 0xff;
    const badMagic = Buffer.from(good);
    badMagic[0] = 0;
    for (const bad of [
      new Uint8Array(0),
      new Uint8Array(5),
      badMagic,
      flipped,
      good.subarray(0, good.length - 1),
      Buffer.concat([good, Buffer.from([0])]),
      withHeader(good, (h) => (h['version'] = 2)),
      withHeader(good, (h) => ((h['source'] as Record<string, unknown>)['fileName'] = 'x')),
      withHeader(good, (h) => ((h['source'] as Record<string, unknown>)['size'] = 9)),
      withHeader(good, (h) => ((h['source'] as Record<string, unknown>)['serial'] = 'x')),
      withHeader(good, (h) => (h['entries'] = null)),
      Buffer.concat([good.subarray(0, 12), Buffer.from('{not json')]),
    ]) {
      expect(decodeThumbsCache(bad, source)).toBeNull();
    }
  });
});

describe('UT-1912 読み書きは隣のファイルへ行い、無い・読めないときは空、書けないときは投げて一時ファイルを残さない', () => {
  it('UT-1912 実ファイル', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'thumbs-'));
    try {
      const project = join(dir, 's.mask.json');
      expect(await readThumbsCache(project, source)).toEqual([]);
      await writeThumbsCache(project, source, entries);
      expect(readdirSync(dir)).toEqual(['s.thumbs.bin']);
      expect(await readThumbsCache(project, source)).toEqual(entries);
      expect(await readThumbsCache(project, { ...source, serial: 'other' })).toEqual([]);
      writeFileSync(join(dir, 's.thumbs.bin'), 'broken');
      expect(await readThumbsCache(project, source)).toEqual([]);
      expect(readFileSync(join(dir, 's.thumbs.bin'), 'utf8')).toBe('broken');
      await expect(writeThumbsCache(join(dir, 'none', 's.mask.json'), source, entries)).rejects.toThrow();
      expect(readdirSync(dir)).toEqual(['s.thumbs.bin']);
      // 名前を替えられない(同じ名前のフォルダがある)ときも一時ファイルを残さない。
      mkdirSync(join(dir, 'd.thumbs.bin'));
      await expect(writeThumbsCache(join(dir, 'd.mask.json'), source, entries)).rejects.toThrow();
      expect(readdirSync(dir).sort()).toEqual(['d.thumbs.bin', 's.thumbs.bin']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

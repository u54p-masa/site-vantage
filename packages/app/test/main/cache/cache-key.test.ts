// cache-key.ts(詳細設計 §8.2.1)。SHA-256 の期待値は node:crypto で求め、本体のコードを通さない。
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { apiKey, cloudKey, hashOfText, iconKey, mapKey, objectPath, panoKey } from '../../../src/main/cache/cache-key.ts';

// ID は数値で持つ(サイトとデータセットの ID は IVION の整数)。s1 = 11、d1 = 21 とする。
const BASE = { instanceId: 'i1', siteId: 11, datasetId: 21, version: 'V', layer: 'cloud', file: 'octree', offset: 100, size: 20 } as const;
const sha = (elements: readonly unknown[]): string => createHash('sha256').update(JSON.stringify(elements)).digest('hex');

describe('cache-key', () => {
  it('UT-400 点群のキーは 9 項目を | でつなぎ、層とファイルを区別する', () => {
    const texts = (
      [
        ['cloud', 'octree'],
        ['cloud', 'hierarchy'],
        ['visibility', 'octree'],
        ['visibility', 'hierarchy'],
      ] as const
    ).map(([layer, file]) => cloudKey({ ...BASE, layer, file }).text);
    expect(texts).toEqual(['cloud|i1|11|21|V|cloud|octree|100|20', 'cloud|i1|11|21|V|cloud|hierarchy|100|20', 'cloud|i1|11|21|V|visibility|octree|100|20', 'cloud|i1|11|21|V|visibility|hierarchy|100|20']);
    expect(new Set(texts.map((t) => t.split('|').length))).toEqual(new Set([9]));
  });

  it('UT-401 パノラマ写真のキーは ETag が無ければ - を置く', () => {
    const p = { instanceId: 'i1', siteId: 11, datasetId: 21, path: 'pano/3.nvr', size: 1234 };
    expect(panoKey({ ...p, etag: '"abc"' }).text).toBe('pano|i1|11|21|pano/3.nvr|"abc"|1234');
    expect(panoKey({ ...p, etag: null }).text).toBe('pano|i1|11|21|pano/3.nvr|-|1234');
  });

  it('UT-580 2D マップの画像・API の応答・POI のアイコンのキー', () => {
    const id = { instanceId: 'i1', siteId: 11 };
    const map = { ...id, datasetId: 21, path: 'maps/map.2cm.png', size: 50 };
    expect(mapKey({ ...map, etag: '"m"' }).text).toBe('map|i1|11|21|maps/map.2cm.png|"m"|50');
    expect(mapKey({ ...map, etag: null }).text).toBe('map|i1|11|21|maps/map.2cm.png|-|50');
    expect(apiKey({ ...id, datasetId: 21, kind: 'affine_ref_sys', sha256: 'h' }).text).toBe('api|i1|11|21|affine_ref_sys|h');
    for (const kind of ['site', 'datasets', 'site_model', 'pois']) expect(apiKey({ ...id, datasetId: null, kind, sha256: 'h' }).text).toBe(`api|i1|11|-|${kind}|h`);
    const icon = { ...id, ref: 'img/poi_navvis/access_steps.png', etag: null, size: 7 };
    expect(iconKey(icon).text).toBe('icon|i1|11|img/poi_navvis/access_steps.png|-|7');
    // 本文の SHA-256・ETag・大きさが違えば別のキー。
    expect(apiKey({ ...id, datasetId: 21, kind: 'affine_ref_sys', sha256: 'h2' }).text).not.toBe(apiKey({ ...id, datasetId: 21, kind: 'affine_ref_sys', sha256: 'h' }).text);
    expect(mapKey({ ...map, etag: '"m2"' }).hash).not.toBe(mapKey({ ...map, etag: '"m"' }).hash);
    expect(mapKey({ ...map, etag: '"m"', size: 51 }).hash).not.toBe(mapKey({ ...map, etag: '"m"' }).hash);
    expect(iconKey({ ...icon, etag: '"x"' }).hash).not.toBe(iconKey(icon).hash);
    expect(iconKey({ ...icon, size: 8 }).hash).not.toBe(iconKey(icon).hash);
  });

  it('UT-402 記録のファイル名はキーの SHA-256 で、IVION の値でパスを組まない', () => {
    // 型の外の値も、ファイル名にはハッシュしか現れないことを確かめる。
    const odd = ['d1', '../../x', 'a/b', 'C:\\x'];
    const keys = odd.map((d) => cloudKey({ ...BASE, datasetId: d as unknown as number }));
    keys.push(mapKey({ instanceId: 'i1', siteId: 11, datasetId: 21, path: '../x.png', etag: null, size: 1 }));
    for (const [i, key] of keys.entries()) {
      const elements = i < odd.length ? ['cloud', 'i1', 11, odd[i], 'V', 'cloud', 'octree', 100, 20] : ['map', 'i1', 11, 21, '../x.png', '-', 1];
      const h = sha(elements);
      expect(key.hash).toBe(h);
      expect(key.hash).toMatch(/^[0-9a-f]{64}$/);
      const path = objectPath('/c/cloud', key.hash);
      expect(path).toBe(`/c/cloud/objects/${h.slice(0, 2)}/${h}`);
      expect(path).not.toContain('..');
      for (const v of odd.slice(1)) expect(path).not.toContain(v);
      expect(path).not.toContain('x.png');
      // 索引のキーの文字列からファイル名を求め直せる(起動時の突き合わせ)。
      if (i === odd.length) expect(hashOfText(key.text)).toBe(h);
    }
    expect(hashOfText(cloudKey(BASE).text)).toBe(cloudKey(BASE).hash);
  });

  it('UT-403 キーの項目が 1 つでも違えば別の記録になる', () => {
    const base = cloudKey(BASE);
    const variants = [
      { instanceId: 'i2' },
      { siteId: 12 },
      { datasetId: 22 },
      { version: 'W' },
      { layer: 'visibility' as const },
      { file: 'hierarchy' as const },
      { offset: 101 },
      { size: 21 },
    ].map((over) => cloudKey({ ...BASE, ...over }));
    for (const v of variants) {
      expect(v.text).not.toBe(base.text);
      expect(v.hash).not.toBe(base.hash);
    }
    const p = { instanceId: 'i1', siteId: 11, datasetId: 21, path: 'pano/3.nvr', etag: '"abc"', size: 1234 };
    const pano = panoKey(p);
    for (const over of [{ path: 'pano/4.nvr' }, { etag: '"abd"' }, { etag: null }, { size: 1235 }]) {
      const v = panoKey({ ...p, ...over });
      expect(v.text).not.toBe(pano.text);
      expect(v.hash).not.toBe(pano.hash);
    }
  });
});

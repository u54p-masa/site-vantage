// gridmap.ts の置き方の読み取りと取り寄せ(詳細設計 §21.3.2。単体試験仕様 test-unit/pano-map.yml)。
import { describe, expect, it } from 'vitest';
import { IvionError } from '../../../src/main/ivion-client.ts';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { GRIDMAP_MAX_BYTES, GRIDMAP_YAML_MAX_BYTES, type GridmapSource, gridmapYamlPath, onlineGridmapReader, parseGridmapYaml, pinnedGridmapReader, readFloorMaps } from '../../../src/main/viewer/gridmap.ts';

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const YAML = enc('image: map.2cm.png\nresolution: 0.05\norigin: [-1.5, 2, 0.25]\n');

describe('UT-2905 gridmapYamlPath は .png を .yaml に替え、他は末尾に足す', () => {
  it('maps/map.2cm.png・maps/A.PNG・maps/map', () => {
    expect(gridmapYamlPath('maps/map.2cm.png')).toBe('maps/map.2cm.yaml');
    expect(gridmapYamlPath('maps/A.PNG')).toBe('maps/A.yaml');
    expect(gridmapYamlPath('maps/map')).toBe('maps/map.yaml');
  });
});

describe('UT-2906 parseGridmapYaml は resolution と origin の行を読み、注釈と他の行を無視する', () => {
  it('a 空白・注釈・指数・負の数', () => {
    expect(parseGridmapYaml('# map\nimage: a.png\nresolution:   2e-2  # m\norigin: [ -12.5 , 3.0, -0.5 ]\nnegate: 0\n')).toEqual({ resolution: 0.02, origin: [-12.5, 3, -0.5] });
  });
  it('b CRLF の改行', () => {
    expect(parseGridmapYaml('resolution: 0.05\r\norigin: [1, 2, 0]\r\n')).toEqual({ resolution: 0.05, origin: [1, 2, 0] });
  });
});

describe('UT-2907 parseGridmapYaml は置き方が欠ける・形が違うと null', () => {
  it('resolution 無し・origin 無し・要素 2 つ・数でない・resolution 0 と負', () => {
    for (const t of ['origin: [0, 0, 0]', 'resolution: 0.05', 'resolution: 0.05\norigin: [0, 0]', 'resolution: abc\norigin: [0, 0, 0]', 'resolution: 0\norigin: [0, 0, 0]', 'resolution: -0.05\norigin: [0, 0, 0]', 'resolution: 0.05\norigin: [0, x, 0]']) {
      expect(parseGridmapYaml(t)).toBeNull();
    }
  });
});

describe('UT-2908 readFloorMaps はデータセットの順に読み、置ける地図と外した理由を分ける', () => {
  it('置ける・noGridmap・置き方の形の違い・PNG でない・notPinned', async () => {
    const files: Record<number, Awaited<ReturnType<Parameters<typeof readFloorMaps>[1]['read']>>> = {
      1: { png: PNG, yaml: YAML },
      2: 'noGridmap',
      3: { png: PNG, yaml: enc('resolution: 0.05') },
      4: { png: enc('not png at all'), yaml: YAML },
      5: 'notPinned',
    };
    const r = await readFloorMaps([1, 2, 3, 4, 5], { read: async (id) => files[id]! });
    expect(r.maps).toEqual([{ datasetId: 1, png: PNG, resolution: 0.05, origin: [-1.5, 2, 0.25] }]);
    expect(r.skipped).toEqual([
      { datasetId: 2, reason: 'noGridmap' },
      { datasetId: 3, reason: 'noPlacement' },
      { datasetId: 4, reason: 'unreadable' },
      { datasetId: 5, reason: 'notPinned' },
    ]);
  });
});

/** 偽の接続中の口: パスごとの本文(無ければ 404)。 */
function source(paths: Record<number, string | null>, bodies: Record<string, Uint8Array | number | IvionError>): GridmapSource & { reads: string[] } {
  const reads: string[] = [];
  const bodyOf = (ref: DataRef): Uint8Array | number | IvionError => {
    const path = 'prefixPath' in ref ? ref.prefixPath : '';
    reads.push(path);
    return bodies[path] ?? new IvionError('notFound', { status: 404 });
  };
  return {
    reads,
    gridmapPath: (id) => paths[id] ?? null,
    probe: async (_id, ref) => {
      const b = bodyOf(ref);
      if (b instanceof IvionError) throw b;
      return { size: typeof b === 'number' ? b : b.byteLength, etag: null };
    },
    fetchTo: async (_id, ref, offset, size, sink: ByteSink) => {
      const b = bodies['prefixPath' in ref ? ref.prefixPath : ''] as Uint8Array;
      await sink.write(b.subarray(offset, offset + size));
      return { length: size, sha256: '', etag: null, total: b.byteLength };
    },
  };
}

describe('UT-2909 onlineGridmapReader は置き方を先に読み、読めたものだけ画像を読む', () => {
  it('a パスが無いと noGridmap で何も読まない', async () => {
    const s = source({}, {});
    expect(await onlineGridmapReader(s, new AbortController().signal).read(1)).toBe('noGridmap');
    expect(s.reads).toEqual([]);
  });
  it('b 置き方が 404 なら noPlacement で画像を読まない', async () => {
    const s = source({ 1: 'maps/map.2cm.png' }, { 'maps/map.2cm.png': PNG });
    expect(await onlineGridmapReader(s, new AbortController().signal).read(1)).toBe('noPlacement');
    expect(s.reads).toEqual(['maps/map.2cm.yaml']);
  });
  it('c 画像が 404 なら unreadable、両方あれば本文を返す', async () => {
    const s = source({ 1: 'maps/map.2cm.png', 2: 'maps/b.png' }, { 'maps/map.2cm.yaml': YAML, 'maps/b.yaml': YAML, 'maps/b.png': PNG });
    const reader = onlineGridmapReader(s, new AbortController().signal);
    expect(await reader.read(1)).toBe('unreadable');
    expect(await reader.read(2)).toEqual({ png: PNG, yaml: YAML });
  });
});

describe('UT-W1600 onlineGridmapReader の上限と取り消し', () => {
  it('a 置き方が 64 KiB を超える・画像が 32 MiB を超えると読まずに外す', async () => {
    const s = source({ 1: 'maps/a.png', 2: 'maps/b.png' }, { 'maps/a.yaml': GRIDMAP_YAML_MAX_BYTES + 1, 'maps/b.yaml': YAML, 'maps/b.png': GRIDMAP_MAX_BYTES + 1 });
    const reader = onlineGridmapReader(s, new AbortController().signal);
    expect(await reader.read(1)).toBe('noPlacement');
    expect(await reader.read(2)).toBe('unreadable');
  });
  it('b 取り消した後の失敗と aborted は投げる', async () => {
    const abort = new AbortController();
    abort.abort();
    const s = source({ 1: 'maps/a.png' }, {});
    await expect(onlineGridmapReader(s, abort.signal).read(1)).rejects.toMatchObject({ kind: 'aborted' });
    const s2 = source({ 1: 'maps/a.png' }, { 'maps/a.yaml': new IvionError('aborted') });
    await expect(onlineGridmapReader(s2, new AbortController().signal).read(1)).rejects.toMatchObject({ kind: 'aborted' });
  });
});

describe('UT-2910 pinnedGridmapReader は PIN に無ければ notPinned', () => {
  it('null は notPinned、在れば本文', async () => {
    const reader = pinnedGridmapReader({ gridmap: async (id) => (id === 1 ? { png: PNG, yaml: YAML } : null) });
    expect(await reader.read(1)).toEqual({ png: PNG, yaml: YAML });
    expect(await reader.read(2)).toBe('notPinned');
  });
});

// 2D フロアマップのタイル・目次とグリッドマップのディスクキャッシュ(詳細設計 §43.4.3。単体試験仕様 test-unit/pano-fast.yml)。通信の口とディスクキャッシュを偽物にする。
import { describe, expect, it } from 'vitest';
import type { ByteSink, DataRef } from '../../../src/main/site-session.ts';
import { onlineGridmapReader, type GridmapSource } from '../../../src/main/viewer/gridmap.ts';
import { fetchTiledEntry, readTiledIndex } from '../../../src/main/viewer/tiled-map.ts';
import type { ViewerDiskPart, ViewerDiskStore } from '../../../src/main/viewer/viewer-service.ts';
import { makeNvr } from '../ai/pano-fixtures.ts';

const ENTRIES = [Uint8Array.from([0x89, 1, 1]), new Uint8Array(0), Uint8Array.from([0x89, 3])];
const nvr = makeNvr(ENTRIES);
const signal = new AbortController().signal;
const pathOf = (ref: DataRef): string => ('sitePath' in ref ? ref.sitePath : 'prefixPath' in ref ? ref.prefixPath : 'storagePath' in ref ? ref.storagePath : '');

function fake(files: Record<string, Uint8Array>) {
  const calls: string[] = [];
  return {
    calls,
    probe: async (_d: number, ref: DataRef) => (calls.push(`probe ${pathOf(ref)}`), { size: files[pathOf(ref)]!.byteLength, etag: '"m"' }),
    fetchTo: async (_d: number, ref: DataRef, offset: number, size: number, sink: ByteSink) => {
      calls.push(`range ${pathOf(ref)} ${offset}+${size}`);
      await sink.write(files[pathOf(ref)]!.subarray(offset, offset + size));
      return { length: size, sha256: '', etag: '"m"', total: files[pathOf(ref)]!.byteLength };
    },
  };
}

function disk(): ViewerDiskStore & { readonly records: Map<string, Uint8Array> } {
  const records = new Map<string, Uint8Array>();
  const key = (side: string, p: ViewerDiskPart): string => `${side}|${p.datasetId}|${p.path}|${p.etag}|${p.size}|${p.offset}+${p.length}`;
  return { records, read: async (side, p) => records.get(key(side, p)) ?? null, write: (side, p, b) => void records.set(key(side, p), b.slice()) };
}

describe('UT-5530 カラーの地図の目次とエントリは、ディスクキャッシュにあれば読まず、無ければ読んで map の記録として書く', () => {
  it('1 回目は probe・末尾・エントリ、2 回目は probe だけ。引けた数を hit で数える', async () => {
    const row = { storagePath: '7/datasets_web/b/maps/building_1/maps-1.nvr', nodeCount: 3 };
    const d = disk();
    let hits = 0;
    const first = fake({ [row.storagePath]: nvr });
    const index = await readTiledIndex(first, row, signal, { store: d, hit: () => void hits++ });
    expect(index?.probe).toEqual({ size: nvr.byteLength, etag: '"m"' });
    expect([...(await fetchTiledEntry(first, row, index!, 2, signal, { store: d }))]).toEqual([0x89, 3]);
    expect(first.calls).toHaveLength(3);
    expect([...d.records.keys()].every((k) => k.startsWith(`map|0|${row.storagePath}|"m"|${nvr.byteLength}|`))).toBe(true);
    const second = fake({ [row.storagePath]: nvr });
    const again = await readTiledIndex(second, row, signal, { store: d, hit: () => void hits++ });
    expect([...(await fetchTiledEntry(second, row, again!, 2, signal, { store: d, hit: () => void hits++ }))]).toEqual([0x89, 3]);
    expect(second.calls).toEqual([`probe ${row.storagePath}`]);
    expect(hits).toBe(2);
    // 目次に probe が無い(今までの呼び方)ときはディスクキャッシュを使わない。
    const plain = fake({ [row.storagePath]: nvr });
    await fetchTiledEntry(plain, row, { offsets: index!.offsets, sizes: index!.sizes }, 0, signal, { store: d });
    expect(plain.calls).toHaveLength(1);
  });
});

describe('UT-5531 グリッドマップの置き方と画像は、ディスクキャッシュにあれば読まず、無ければ読んで書く', () => {
  it('1 回目は probe と全体、2 回目は probe だけ', async () => {
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]);
    const yaml = new TextEncoder().encode('resolution: 0.05\norigin: [0, 0, 0]\n');
    const files = { 'maps/m.png': png, 'maps/m.yaml': yaml };
    const d = disk();
    const src = (): GridmapSource & { calls: string[] } => ({ ...fake(files), gridmapPath: () => 'maps/m.png' });
    const a = src();
    const r1 = await onlineGridmapReader(a, signal, { store: d }).read(1);
    expect(typeof r1 === 'object' && [...r1.png]).toEqual([...png]);
    expect(a.calls.filter((c) => c.startsWith('range'))).toHaveLength(2);
    const b = src();
    let hits = 0;
    const r2 = await onlineGridmapReader(b, signal, { store: d, hit: () => void hits++ }).read(1);
    expect(typeof r2 === 'object' && [...r2.yaml]).toEqual([...yaml]);
    expect(b.calls).toEqual(['probe maps/m.yaml', 'probe maps/m.png']);
    expect(hits).toBe(2);
  });
});

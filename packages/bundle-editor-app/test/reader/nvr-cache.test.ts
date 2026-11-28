// reader/nvr-cache.ts(詳細設計 §4.21。test-unit/app-reader.yml の UT-463・UT-W117)。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bundle, BundleEditorError, ZipReader, type NvrArchive } from '@bundle-editor/core';
import { makeNvr } from '../../../core/test/synth/nvr.ts';
import { makeTempDir } from '../../../core/test/synth/util.ts';
import { NvrCache } from '../../src/reader/nvr-cache.ts';
import { makeViewerBundle } from '../synth/viewer.ts';
import { openViewer, valueOf, type Opened } from './helpers.ts';

let opened: Opened | null = null;
afterEach(async () => {
  vi.restoreAllMocks();
  await opened?.dispose();
  opened = null;
});

describe('UT-463 NvrCache は最近に使った 8 本を持ち、読み込み中の Promise を共有する', () => {
  it('UT-463 a 9 本目で最も古い 2 を捨て、1 は捨てない', async () => {
    const panoramas = Array.from({ length: 9 }, (_, i) => ({ name: String(i + 1).padStart(5, '0'), footprint: [i, 0, 0] as const }));
    opened = await openViewer({ datasets: [{ folder: 'ds', panoramas }] });
    const reads = vi.spyOn(ZipReader.prototype, 'readBuffer');
    const keys = panoramas.map((p) => `0/${p.name}`);
    const level = (k: string) => valueOf(opened!.reader.request('panoLevel', { pano: k, level: 0, regions: [0] }).response);
    const nvrReads = (): number => reads.mock.calls.filter((c) => String((c[0] as { name: string }).name).endsWith('.nvr')).length;
    for (const k of keys.slice(0, 8)) await level(k);
    await level(keys[0]!);
    await level(keys[8]!);
    const before = nvrReads();
    await level(keys[0]!);
    expect(nvrReads()).toBe(before);
    await level(keys[1]!);
    expect(nvrReads()).toBe(before + 1);
    expect(nvrReads()).toBe(10);
  });

  it('UT-463 b 同時に 2 回求めても解凍は 1 回で、同じ NvrArchive', async () => {
    let loads = 0;
    const archive = { format: 'equirect' } as never;
    const cache = new NvrCache(async () => {
      loads++;
      await new Promise((r) => setTimeout(r, 1));
      return archive;
    });
    const [a, b] = await Promise.all([cache.get('0/00005'), cache.get('0/00005')]);
    expect(loads).toBe(1);
    expect(a).toBe(b);
  });
});

describe('UT-W117 NvrCache は失敗を控えず、同時に待っていた全員に同じ失敗を返す', () => {
  it('UT-W117 a・b', async () => {
    const tmp = await makeTempDir('be-app-cache-');
    const path = await tmp.write('site.bundle', makeViewerBundle({ datasets: [{ folder: 'ds', panoramas: [{ name: '00000', nvr: makeNvr({ format: 'equirect', corrupt: 'hash' }).bytes }] }] }).bytes);
    const bundle = await Bundle.open(path);
    try {
      const reads = vi.spyOn(ZipReader.prototype, 'readBuffer');
      const cache = new NvrCache(() => bundle.openPanoramaNvr(0, 0));
      const results = await Promise.allSettled([cache.get('k'), cache.get('k')]);
      for (const r of results) {
        expect(r.status).toBe('rejected');
        const reason = (r as PromiseRejectedResult).reason as BundleEditorError;
        expect(reason).toBeInstanceOf(BundleEditorError);
        expect(reason.code).toBe('NVR_HASH');
      }
      expect(reads).toHaveBeenCalledTimes(1);
      await expect(cache.get('k')).rejects.toMatchObject({ code: 'NVR_HASH' });
      expect(reads).toHaveBeenCalledTimes(2);
    } finally {
      await bundle.close();
      await tmp.dispose();
    }
  });
});

describe('UT-W117 c 失敗した読み込みが既に追い出されていれば、後の同じ鍵の控えを消さない', () => {
  it('UT-W117 c 大きさ 1 で k の失敗の前に k2 が追い出し、k を読み直す', async () => {
    const loads: { key: string; settle: (v: NvrArchive | Error) => void }[] = [];
    const archive = { format: 'equirect' } as unknown as NvrArchive;
    const cache = new NvrCache(
      (key) => new Promise<NvrArchive>((resolve, reject) => loads.push({ key, settle: (v) => (v instanceof Error ? reject(v) : resolve(v)) })),
      1,
    );
    const first = cache.get('k');
    void cache.get('k2');
    expect(cache.keys()).toEqual(['k2']);
    const again = cache.get('k');
    expect(cache.keys()).toEqual(['k']);
    expect(loads.map((l) => l.key)).toEqual(['k', 'k2', 'k']);
    loads[1]!.settle(archive);
    loads[0]!.settle(new Error('boom'));
    await expect(first).rejects.toThrow('boom');
    // 1 回目の k の失敗は、2 回目の k の控えを消さない。
    expect(cache.keys()).toEqual(['k']);
    loads[2]!.settle(archive);
    expect(await again).toBe(archive);
    expect(cache.keys()).toEqual(['k']);
  });
});

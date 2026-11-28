// renderer/services/mask-thumb.service.ts(詳細設計 §4.74.2。test-unit/app-mask-thumbnails.yml の UT-1915〜UT-1921)。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Volume } from '@bundle-editor/core/geometry';
import type { ProjectValue } from '../../../src/renderer/edit/mask-ops.ts';
import { currentThumbKeys, THUMB_SIZE } from '../../../src/renderer/edit/mask-thumb.ts';
import { MaskThumbService, THUMB_DEBOUNCE_MS, THUMB_GAP_MS, THUMB_RETRY_MS, type MaskThumbDeps } from '../../../src/renderer/services/mask-thumb.service.ts';
import type { BundleSummary } from '../../../src/shared/summary.ts';
import { A, M, v0 } from '../edit/fixtures.ts';

const summary = { datasets: [{ folder: 'ds-a', position: 0, panoramaFormat: 'equirect' }], panoramas: [{ key: '0/00000', dataset: 0, index: 0, name: '00000' }] } as unknown as BundleSummary;
const only = (over: Partial<ProjectValue>): ProjectValue => ({ ...v0(), volumes: [], masks2d: [], ...over });
const JPEG = new Uint8Array([0xff, 0xd8]);

function make(value0: ProjectValue, over: Partial<MaskThumbDeps> = {}) {
  let value: ProjectValue | null = value0;
  let cloud = false;
  const request = vi.fn(async (op: string, _args: unknown, _priority: string): Promise<unknown> => (op === 'panoLevel' ? [] : op === 'thumbsRead' ? [] : undefined));
  const renderVolume = vi.fn((_v: Volume, _size: number): Uint8ClampedArray | null => new Uint8ClampedArray(4));
  const cropTiles = vi.fn(async () => new Uint8ClampedArray(4));
  const encode = vi.fn(async () => JPEG);
  const service = new MaskThumbService({
    value: () => value,
    summary: () => summary,
    client: () => ({ request }) as unknown as ReturnType<MaskThumbDeps['client']>,
    cloudMode: () => cloud,
    renderVolume,
    cropTiles,
    encode,
    ...over,
  });
  return {
    service,
    request,
    renderVolume,
    cropTiles,
    encode,
    setValue: (v: ProjectValue | null) => (value = v),
    setCloud: (c: boolean) => (cloud = c),
  };
}
const flush = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('UT-1915 変更から少し遅らせて 1 件ずつ作り、連続の変更はまとめる', () => {
  it('UT-1915 遅らせる・まとめる・間を空ける', async () => {
    const m2 = { ...M, id: 'M2' };
    const w = make(only({ masks2d: [M, m2] }));
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS - 1);
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS - 1);
    expect(w.encode).not.toHaveBeenCalled();
    await flush(1);
    expect(w.encode).toHaveBeenCalledTimes(1);
    expect([...w.service.urls().keys()]).toEqual(['M']);
    await flush(THUMB_GAP_MS);
    expect(w.encode).toHaveBeenCalledTimes(2);
    expect([...w.service.urls().keys()]).toEqual(['M', 'M2']);
    expect(w.service.urls().get('M')).toBe('data:image/jpeg;base64,/9g=');
    await flush(10_000);
    expect(w.encode).toHaveBeenCalledTimes(2);
  });
});

describe('UT-1916 Panoマスクは対象の地点の中段の要る区画だけを低い優先度で読み、地点が無ければ作らない', () => {
  it('UT-1916 読み方', async () => {
    const w = make(only({ masks2d: [M] }));
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    const calls = w.request.mock.calls.filter((c) => c[0] === 'panoLevel');
    expect(calls).toHaveLength(1);
    const args = calls[0]![1] as { pano: string; level: number; regions: number[] };
    expect([args.pano, args.level, calls[0]![2]]).toEqual(['0/00000', 1, 'map']);
    expect(args.regions.length).toBeGreaterThan(0);
    const missing = make(only({ masks2d: [{ ...M, target: { dataset: 'none', index: 0 } }] }));
    missing.service.sync();
    await flush(10_000);
    expect(missing.request).not.toHaveBeenCalled();
    expect(missing.service.urls().size).toBe(0);
  });

  it('UT-1916 読み取りの失敗はその鍵で諦め、形が変われば作り直す', async () => {
    const w = make(only({ masks2d: [M] }));
    w.request.mockRejectedValueOnce(new Error('x'));
    w.service.sync();
    await flush(10_000);
    expect(w.request).toHaveBeenCalledTimes(1);
    w.service.sync();
    await flush(10_000);
    expect(w.request).toHaveBeenCalledTimes(1);
    w.setValue(only({ masks2d: [{ ...M, target: { ...M.target, index: 0 }, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 } }] }));
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.request).toHaveBeenCalledTimes(2);
    expect(w.service.urls().size).toBe(1);
  });
});

describe('UT-1917 点群マスクは点群表示の間だけ作り、描けない間は見直す', () => {
  it('UT-1917 パノラマ表示では作らず、点群表示で作る。null は 1 秒後', async () => {
    const w = make(only({ volumes: [A] }));
    w.service.sync();
    await flush(10_000);
    expect(w.renderVolume).not.toHaveBeenCalled();
    w.setCloud(true);
    w.renderVolume.mockReturnValueOnce(null);
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.renderVolume).toHaveBeenCalledTimes(1);
    expect(w.renderVolume).toHaveBeenLastCalledWith(A, THUMB_SIZE);
    expect(w.service.urls().size).toBe(0);
    await flush(THUMB_RETRY_MS - 1);
    expect(w.renderVolume).toHaveBeenCalledTimes(1);
    await flush(1);
    expect(w.renderVolume).toHaveBeenCalledTimes(2);
    expect([...w.service.urls().keys()]).toEqual(['A']);
  });
});

describe('UT-1918 形を変えると画像を外して作り直し、名前と処理の変更では作り直さない。作っている間に変わった結果は捨てる', () => {
  it('UT-1918 鍵の照合', async () => {
    const w = make(only({ masks2d: [M] }));
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.encode).toHaveBeenCalledTimes(1);
    w.setValue(only({ masks2d: [{ ...M, name: '別名', panorama: { method: 'fill' } }] }));
    w.service.sync();
    await flush(10_000);
    expect(w.encode).toHaveBeenCalledTimes(1);
    expect(w.service.urls().size).toBe(1);
    w.setValue(only({ masks2d: [{ ...M, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 } }] }));
    w.service.sync();
    expect(w.service.urls().size).toBe(0);
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.service.urls().size).toBe(1);
    w.setValue(only({}));
    w.service.sync();
    expect(w.service.urls().size).toBe(0);
  });

  it('UT-1918 作っている間に形が変わると捨てる', async () => {
    let release: (b: Uint8Array) => void = () => undefined;
    const w = make(only({ masks2d: [M] }), { encode: () => new Promise((r) => (release = r)) });
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    w.setValue(only({ masks2d: [{ ...M, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 } }] }));
    release(JPEG);
    await flush(0);
    expect(w.service.urls().size).toBe(0);
  });
});

describe('UT-1919 キャッシュは id と鍵が合うものだけ使い、合わないものを作り直し、読み終えるまで作らない', () => {
  it('UT-1919 load', async () => {
    const value = only({ masks2d: [M, { ...M, id: 'M2' }] });
    const keys = currentThumbKeys(value);
    const w = make(value);
    let finish: (e: unknown) => void = () => undefined;
    w.request.mockImplementationOnce(() => new Promise((r) => (finish = r)));
    const loading = w.service.load('/d/s.mask.json');
    w.service.sync();
    await flush(10_000);
    expect(w.encode).not.toHaveBeenCalled();
    finish([
      { id: 'M', key: keys.get('M'), bytes: JPEG },
      { id: 'M2', key: 'old', bytes: JPEG },
      { id: 'gone', key: 'x', bytes: JPEG },
    ]);
    await loading;
    expect(w.request.mock.calls[0]!.slice(0, 2)).toEqual(['thumbsRead', { projectPath: '/d/s.mask.json' }]);
    expect([...w.service.urls().keys()]).toEqual(['M']);
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.encode).toHaveBeenCalledTimes(1);
    expect([...w.service.urls().keys()]).toEqual(['M', 'M2']);
  });

  it('UT-1919 読めなくても投げずに作る', async () => {
    const w = make(only({ masks2d: [M] }));
    w.request.mockRejectedValueOnce(new Error('x'));
    await w.service.load('/p');
    await flush(THUMB_DEBOUNCE_MS);
    expect(w.service.urls().size).toBe(1);
  });
});

describe('UT-1920 保存は今の形に合う画像だけを送り、失敗しても投げない', () => {
  it('UT-1920 save', async () => {
    const w = make(only({ masks2d: [M] }));
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    await w.service.save('/d/s.mask.json');
    const key = currentThumbKeys(only({ masks2d: [M] })).get('M');
    expect(w.request.mock.lastCall!.slice(0, 3)).toEqual(['thumbsSave', { projectPath: '/d/s.mask.json', entries: [{ id: 'M', key, bytes: JPEG }] }, 'current']);
    w.setValue(only({ masks2d: [{ ...M, shape: { type: 'rect', latMin: 1, latMax: 2, lonMin: 3, lonMax: 4 } }] }));
    expect(w.service.entries()).toEqual([]);
    w.request.mockRejectedValueOnce(new Error('EACCES'));
    await expect(w.service.save('/x')).resolves.toBeUndefined();
  });
});

describe('UT-1921 clear は持っている画像を捨て、途中の結果も入れない', () => {
  it('UT-1921 clear', async () => {
    let release: (b: Uint8Array) => void = () => undefined;
    const w = make(only({ masks2d: [M] }), { encode: () => new Promise((r) => (release = r)) });
    w.service.sync();
    await flush(THUMB_DEBOUNCE_MS);
    w.service.clear();
    release(JPEG);
    await flush(0);
    expect(w.service.urls().size).toBe(0);
  });
});

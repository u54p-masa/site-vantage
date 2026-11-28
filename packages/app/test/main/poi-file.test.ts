// POIツールの表のファイルの口(詳細設計 §26.2)。
import { describe, expect, it, vi } from 'vitest';
import { type PoiFileDeps, openPoiFile, savePoiFile } from '../../src/main/poi-file.ts';
import { POI_LIMITS } from '../../src/shared/poi-api.ts';

const deps = (over: Partial<PoiFileDeps> = {}): PoiFileDeps => ({
  pickOpen: vi.fn(async () => '/tmp/x/list.xlsx'),
  pickSave: vi.fn(async () => '/tmp/x/out'),
  size: vi.fn(async () => 10),
  read: vi.fn(async () => new Uint8Array([1, 2, 3])),
  write: vi.fn(async () => undefined),
  ...over,
});

describe('UT-3418 poi-file:open と poi-file:save は選んだファイルだけを読み書きする', () => {
  it('open: キャンセル・大きすぎる・正しい', async () => {
    const cancel = deps({ pickOpen: vi.fn(async () => null) });
    expect(await openPoiFile(cancel)).toBeNull();
    expect(cancel.read).not.toHaveBeenCalled();
    const big = deps({ size: vi.fn(async () => POI_LIMITS.openBytesMax + 1) });
    await expect(openPoiFile(big)).rejects.toMatchObject({ message: 'invalid' });
    expect(big.read).not.toHaveBeenCalled();
    expect(await openPoiFile(deps())).toEqual({ name: 'list.xlsx', bytes: new Uint8Array([1, 2, 3]) });
  });
  it('save: キャンセル・拡張子を足す・名前を返す', async () => {
    const bytes = new Uint8Array([9]);
    expect(await savePoiFile(deps({ pickSave: vi.fn(async () => null) }), { name: 'out.xlsx', extension: 'xlsx', bytes })).toBeNull();
    const d = deps();
    expect(await savePoiFile(d, { name: 'out.xlsx', extension: 'xlsx', bytes })).toBe('out.xlsx');
    expect(d.pickSave).toHaveBeenCalledWith('out.xlsx', 'xlsx');
    expect(d.write).toHaveBeenCalledWith('/tmp/x/out.xlsx', bytes);
    const named = deps({ pickSave: vi.fn(async () => '/tmp/x/a.CSV') });
    expect(await savePoiFile(named, { name: 'out.csv', extension: 'csv', bytes })).toBe('a.CSV');
  });
});

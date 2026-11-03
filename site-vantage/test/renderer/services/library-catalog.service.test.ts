// library-catalog.service.ts(詳細設計 §14.8.1、機能設計 §13.22)。
import { describe, expect, it } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import type { LibraryItem, LibraryListing, VersionedDto } from '../../../src/shared/model3d-api.ts';
import { LibraryCatalogService } from '../../../src/renderer/services/library-catalog.service.ts';
import { flush, storageHarness } from './model3d-fakes.ts';

const item = (id: string, title: string, categoryName = 'c'): VersionedDto<LibraryItem> => ({ id, version: `v-${id}`, writable: true, content: { categoryName, title, fileName: `${id}.glb`, thumbnailFileName: null, boundingBoxOriginCorrectionType: 'none' } });
const listing = (items: VersionedDto<LibraryItem>[], categories = ['c']): LibraryListing => ({ categories, items, unreadable: [], hiddenCount: 0, catalogVersion: 'cv' });

function harness() {
  const h = storageHarness();
  const lib = new LibraryCatalogService({ storage: h.storage, busy: h.busy, notices: h.notices });
  return { ...h, lib };
}

describe('library-catalog.service', () => {
  it('UT-1376 ライブラリの写しは取り直しの時機で読み、消えた選択を外し、カテゴリの削除を 1 件ずつ進める', async () => {
    const h = harness();
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('i2', 'B'), item('i1', 'A')])));
    // a. 変更の通知はタブを開くまで読まない。
    h.fireChanged({ area: 'library', ids: null });
    await flush();
    expect(h.bridge.libraryList).not.toHaveBeenCalled();
    await h.lib.tabOpened();
    expect(h.bridge.libraryList).toHaveBeenCalledTimes(1);
    expect(h.lib.items().map((i) => i.id)).toEqual(['i1', 'i2']);
    h.fireChanged({ area: 'library', ids: ['i1'] });
    await flush();
    expect(h.bridge.libraryList).toHaveBeenCalledTimes(2);
    h.fireChanged({ area: 'placements', handle: 1, ids: null });
    await flush();
    expect(h.bridge.libraryList).toHaveBeenCalledTimes(2);
    const registered = await h.lib.register({ content: item('n', 'N').content, createCategory: null, model: { name: 'n.glb', bytes: new Uint8Array(2) } });
    expect(registered.ok).toBe(true);
    expect(h.bridge.libraryList).toHaveBeenCalledTimes(3);
    expect(h.lib.selectedId()).toBe('item-new');
    // b. 選んだアイテムが消えた一覧 → 選択が外れる。
    h.lib.toggleSelect('i2');
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('i1', 'A')])));
    await h.lib.refresh();
    expect(h.lib.selectedId()).toBeNull();
    // c. 4 件のカテゴリを削除し、3 件目が conflict → 止まり、4 件目と category-remove を呼ばず「4 件中 2 件」。
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('d', 'D', 'x'), item('a', 'A', 'x'), item('c', 'C', 'x'), item('b', 'B', 'x')], ['x'])));
    await h.lib.refresh();
    h.bridge.libraryRemove.mockImplementation(async (id) => (id === 'c' ? err('conflict') : ok({ filesLeft: false })));
    const removed = await h.lib.removeCategory('x');
    expect(removed).toEqual(err('conflict'));
    expect(h.bridge.libraryRemove.mock.calls.map((c) => c[0])).toEqual(['a', 'b', 'c']);
    expect(h.bridge.categoryRemove).not.toHaveBeenCalled();
    expect(h.notices.of('app:model3d-category')).toMatchObject({ kind: 'categoryPartial', params: { deleted: 2, total: 4 } });
    expect(h.busy.canWrite()).toBe(true);
  });

  it('空のカテゴリはそのまま消し、取り直しの失敗は一覧の文言だけを替える', async () => {
    const h = harness();
    h.bridge.libraryList.mockResolvedValue(ok(listing([], ['e'])));
    await h.lib.tabOpened();
    h.lib.category.set('e');
    expect((await h.lib.removeCategory('e')).ok).toBe(true);
    expect(h.bridge.categoryRemove).toHaveBeenCalledWith('e');
    expect(h.lib.category()).toBeNull();
    h.bridge.libraryList.mockResolvedValue(err('network'));
    await h.lib.refresh();
    expect(h.lib.listState()).toBe('error');
    expect(h.lib.listError()).toBe('network');
    expect(h.notices.notices()).toEqual([]);
  });
});

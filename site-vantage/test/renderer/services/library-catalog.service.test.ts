// library-catalog.service.ts(詳細設計 §14.8.1、機能設計 §13.22)。
import { describe, expect, it } from 'vitest';
import { err, ok } from '../../../src/shared/result.ts';
import type { LibraryItem, LibraryListing, VersionedDto } from '../../../src/shared/model3d-api.ts';
import { LibraryCatalogService, NO_IMAGE_URL, libraryThumbnailSource } from '../../../src/renderer/services/library-catalog.service.ts';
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

  it('UT-1404 名前を変えたカテゴリで絞り込んでいれば、取り直しの後も新しい名前で絞り込む(E2E で見つけた戻り)', async () => {
    const h = harness();
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('i1', 'A', 'old')], ['old'])));
    await h.lib.tabOpened();
    h.lib.category.set('old');
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('i1', 'A', 'new')], ['new'])));
    expect((await h.lib.renameCategory('old', 'new')).ok).toBe(true);
    expect(h.bridge.categoryRename).toHaveBeenCalledWith('old', 'new');
    expect(h.lib.category()).toBe('new');
  });
});

describe('UT-1400 ライブラリのアイテムの画像は、サムネイル・既定の画像・拡張子のバッジの順に決まる', () => {
  it('無い・読めないサムネイルは既定の画像、読んでいる間と既定の画像を出せないときは拡張子のバッジ', () => {
    const withThumb = { ...item('t', 'T'), content: { ...item('t', 'T').content, thumbnailFileName: 'thumb.png' } };
    const none = item('n', 'N');
    const inputs = { thumbnailUrls: new Map([['t', 'blob:t']]), failed: new Set<string>(), noImageAvailable: true };
    expect(libraryThumbnailSource(withThumb, inputs)).toEqual({ kind: 'thumbnail', url: 'blob:t' });
    expect(libraryThumbnailSource(none, inputs)).toEqual({ kind: 'noimage', url: NO_IMAGE_URL });
    // 読んでいる間(URL がまだ無い)は拡張子のバッジ
    expect(libraryThumbnailSource(withThumb, { ...inputs, thumbnailUrls: new Map() })).toEqual({ kind: 'ext' });
    // 読めなかったサムネイルは既定の画像(MM は拡張子のバッジ)
    expect(libraryThumbnailSource(withThumb, { ...inputs, thumbnailUrls: new Map(), failed: new Set(['t']) })).toEqual({ kind: 'noimage', url: NO_IMAGE_URL });
    // 既定の画像を出せなければ拡張子のバッジ
    expect(libraryThumbnailSource(none, { ...inputs, noImageAvailable: false })).toEqual({ kind: 'ext' });
    // 既定の画像はアプリが持つ data: の SVG(CSP の img-src data: で出す)
    expect(NO_IMAGE_URL.startsWith('data:image/svg+xml')).toBe(true);
    expect(decodeURIComponent(NO_IMAGE_URL)).toContain('<svg');
  });
});

describe('UT-1403 アイテムとカテゴリの削除の通信の失敗は、帯の再試行で同じ引数のままやり直す', () => {
  it('アイテムの削除の再試行は同じアイテムを消し、カテゴリの削除の再試行は同じカテゴリを消す', async () => {
    const h = harness();
    h.bridge.libraryList.mockResolvedValue(ok(listing([item('i1', 'A')], ['c', 'e'])));
    await h.lib.tabOpened();
    h.bridge.libraryRemove.mockResolvedValueOnce(err('network'));
    await h.lib.removeItem('i1');
    expect(h.notices.action(h.notices.of('app:model3d-library')!)).toBe('retry');
    h.notices.retry('app:model3d-library');
    await flush();
    expect(h.bridge.libraryRemove).toHaveBeenCalledTimes(2);
    expect(h.bridge.libraryRemove.mock.calls[1]![0]).toBe('i1');
    expect(h.notices.of('app:model3d-library')).toBeNull();
    h.bridge.categoryRemove.mockResolvedValueOnce(err('rateLimited'));
    await h.lib.removeCategory('e');
    expect(h.notices.action(h.notices.of('app:model3d-category')!)).toBe('retry');
    h.notices.retry('app:model3d-category');
    await flush();
    expect(h.bridge.categoryRemove).toHaveBeenCalledTimes(2);
    expect(h.bridge.categoryRemove.mock.calls[1]![0]).toBe('e');
  });
});

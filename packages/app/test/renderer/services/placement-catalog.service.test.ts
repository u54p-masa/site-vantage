// placement-catalog.service.ts(詳細設計 §14.9.2・§14.9.3・§14.8.3)。
import { describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from '../../../src/shared/result.ts';
import type { PlacementListing, PlacementPutResult, PlacementRecord, VersionedDto } from '../../../src/shared/model3d-api.ts';
import { attributeOf, transformOf } from '../../../src/renderer/services/model3d-scene.service.ts';
import { samePlacementContent } from '../../../src/renderer/services/placement-catalog.service.ts';
import { catalogHarness, deferred, flush, openWith, placementInput, record, SITE_CTX, STATUS_A } from './model3d-fakes.ts';

type Harness = ReturnType<typeof catalogHarness>;

/** 行に未保存の変形を付ける。 */
function edit(h: Harness, id: string, x: number): void {
  h.scene.commit([{ id, transform: { position: { x, y: 0, z: 0 } } }]);
}

describe('placement-catalog.service', () => {
  it('UT-1369 一括の操作は 1 件ずつ run を呼び、1 件の失敗で止めず、排他は全体で 1 回', async () => {
    const h = catalogHarness();
    await openWith(h, [record('a'), record('b'), record('c')]);
    const acquire = vi.spyOn(h.busy, 'acquire');
    h.bridge.placementRemove.mockImplementation(async (_h, id) => (id === 'b' ? err('conflict') : ok({ filesLeft: id === 'c' })));
    const removed = await h.catalog.remove(['a', 'b', 'c']);
    expect(h.bridge.placementRemove).toHaveBeenCalledTimes(3);
    expect(removed).toEqual({ succeeded: 2, failed: 1, failedTitles: ['b'], filesLeft: 1, conflict: true });
    expect(h.notices.of('app:model3d-remove')).toMatchObject({ kind: 'bulkResult', params: { succeeded: 2, failed: 1, titles: 'b', filesLeft: 1 } });
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(h.scene.rows().map((r) => r.id)).toEqual(['b']);
    // 一括の複製: 1 件目が aborted。件数に数えず知らせない。
    await openWith(h, [record('a'), record('b'), record('c')]);
    acquire.mockClear();
    let n = 0;
    h.bridge.prepareCopy.mockImplementation(async () => (n++ === 0 ? err('aborted') : ok(undefined)));
    const run = vi.spyOn(h.storage, 'run');
    const dup = await h.catalog.duplicate(['a', 'b', 'c']);
    expect(run).toHaveBeenCalledTimes(3);
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(dup).toMatchObject({ succeeded: 2, failed: 0 });
    expect(h.notices.of('app:model3d-duplicate')).toBeNull();
  });

  it('UT-1370 一覧の読み直しの突き合わせ(新しい ID・版の変化・無くなった × 未保存の有無)', async () => {
    const h = catalogHarness();
    await openWith(h, [record('A'), record('B'), record('C'), record('D')]);
    h.scene.patchRow('A', { visible: true });
    edit(h, 'B', 3);
    edit(h, 'D', 4);
    h.scene.select('A');
    h.scene.setChecked(['A', 'B']);
    const report = vi.spyOn(h.notices, 'report');
    h.bridge.placementsList.mockResolvedValue(ok({ records: [record('A', 'v2', { position: { x: 9, y: 9, z: 9 } }), record('B', 'v2'), record('E')], unreadable: [] }));
    await h.catalog.refresh();
    const row = (id: string) => h.scene.row(id)!;
    // A: 記録を置き換え、変形を当て直す(ファイルは同じなので読み直さない)。
    expect(row('A').version).toBe('v2');
    expect(row('A').working.position).toEqual({ x: 9, y: 9, z: 9 });
    expect(h.loader.reload).not.toHaveBeenCalled();
    // B: 自分の変形と古い版を残す。
    expect(row('B')).toMatchObject({ version: 'v1', dirty: true, conflict: null });
    expect(row('B').working.position.x).toBe(3);
    // C: 一覧とシーンから消える。
    expect(h.scene.row('C')).toBeNull();
    expect(h.loader.release).toHaveBeenCalledWith('C');
    // D: シーンから外して解放し、競合の下書きの行。1 回知らせる。
    expect(h.loader.release).toHaveBeenCalledWith('D');
    expect(row('D')).toMatchObject({ conflict: { reason: 'removed', recordExists: false }, visible: false });
    expect(row('D').working.position.x).toBe(4);
    expect(report.mock.calls.filter((c) => c[0] === 'app:model3d-conflict')).toHaveLength(1);
    // E: 非表示・ロックで足す。
    expect(row('E')).toMatchObject({ visible: false, locked: true, dirty: false });
    // 残った行の選択・チェックを保つ。
    expect(h.scene.selectedId()).toBe('A');
    expect([...h.scene.checked()]).toEqual(['A', 'B']);
    expect(h.scene.rows().map((r) => r.id)).toEqual(['A', 'B', 'D', 'E']);
  });

  it('UT-1371 読み直しは 1 本に保って続きを 1 回だけにし、古い世代と別のサイトの応答を捨てる', async () => {
    const h = catalogHarness();
    await openWith(h, [record('a')]);
    h.bridge.placementsList.mockClear();
    const hold = deferred<Result<PlacementListing>>();
    h.bridge.placementsList.mockImplementationOnce(() => hold.promise);
    for (let i = 0; i < 5; i++) h.fireChanged({ area: 'placements', handle: SITE_CTX.handle, ids: null });
    // 違う handle の知らせは受けない。
    h.fireChanged({ area: 'placements', handle: 99, ids: null });
    hold.resolve(ok({ records: [record('a')], unreadable: [] }));
    await flush();
    expect(h.bridge.placementsList).toHaveBeenCalledTimes(2);
    // 保留中にサイトを替え、古い応答を返す。
    const old = deferred<Result<PlacementListing>>();
    h.bridge.placementsList.mockImplementationOnce(() => old.promise);
    void h.catalog.refresh();
    h.catalog.siteClosing();
    await openWith(h, [record('s2')], { ...SITE_CTX, handle: 8, siteId: 6 });
    old.resolve(ok({ records: [record('old')], unreadable: [] }));
    await flush();
    expect(h.scene.rows().map((r) => r.id)).toEqual(['s2']);
    // network では直前の一覧を残し、一覧の帯で知らせる。
    h.bridge.placementsList.mockResolvedValue(err('network'));
    await h.catalog.refresh();
    expect(h.scene.rows().map((r) => r.id)).toEqual(['s2']);
    expect(h.notices.of('model3d-list')?.kind).toBe('network');
    expect(h.catalog.listError()).toBe('network');
  });

  it('UT-1372 段 B では公開の後に読み直した中身が自分の書いた中身と違えば、その行を競合の下書きにする', async () => {
    const run = async (guarantee: 'A' | 'B', reread: (written: VersionedDto<PlacementRecord>) => VersionedDto<PlacementRecord>) => {
      const h = catalogHarness();
      h.storage.status.set({ ...STATUS_A, guarantee });
      await openWith(h, [record('a')]);
      edit(h, 'a', 2);
      const written = h.scene.row('a')!.working;
      h.bridge.placementGet.mockResolvedValue(ok(reread({ ...record('a', 'v3'), content: { ...record('a').content, ...written } })));
      await h.catalog.save();
      return { h, written };
    };
    // a. 正規化すると同じ(版は違う)。
    const a = await run('B', (v) => ({ ...v, content: { ...v.content, quaternion: { x: 0, y: 0, z: 0, w: 1.0000000001 } } }));
    expect(a.h.scene.row('a')).toMatchObject({ conflict: null, dirty: false, version: 'v2' });
    // b. 中身が違う → 競合の下書き。保存した中身を残す。
    const b = await run('B', (v) => ({ ...v, content: { ...v.content, title: 'other' } }));
    expect(b.h.scene.row('a')).toMatchObject({ conflict: { reason: 'overwritten', recordExists: true }, version: 'v3' });
    expect(b.h.scene.row('a')!.working).toEqual(b.written);
    // 段 A では読み直さず、競合の下書きにしない。
    const c = await run('A', (v) => ({ ...v, content: { ...v.content, title: 'other' } }));
    expect(c.h.scene.row('a')!.conflict).toBeNull();
    expect(c.h.bridge.placementGet).not.toHaveBeenCalled();
  });

  it('UT-1373 保存は読んだ記録に今の変形を重ねて読んだ版で書き、成功で印を外し、失敗で残す', async () => {
    const h = catalogHarness();
    await openWith(h, [record('a'), record('b'), record('c')]);
    for (const id of ['a', 'b', 'c']) h.scene.commit([{ id, transform: { position: { x: 1, y: 2, z: 3 }, scale: { x: 2, y: 2, z: 2 } } }]);
    const hold = deferred<void>();
    h.bridge.placementPut.mockImplementation(async (_h, id): Promise<Result<PlacementPutResult>> => {
      if (id === 'a') await hold.promise;
      return id === 'b' ? err('conflict') : ok({ id: id!, version: 'v2' });
    });
    const first = h.catalog.save();
    await flush();
    // 途中の 2 回目は走らない。
    expect(await h.catalog.save()).toBeNull();
    hold.resolve();
    const tally = await first;
    expect(h.bridge.placementPut).toHaveBeenCalledTimes(3);
    const [, id, content, version, opId] = h.bridge.placementPut.mock.calls[0]!;
    expect([id, version, opId]).toEqual(['a', 'v1', null]);
    expect(content.position).toEqual({ x: 1, y: 2, z: 3 });
    expect(attributeOf(content, 'mmviewScaleX')).toBe('2');
    expect(attributeOf(content, 'mmviewCadFilename')).toBe('a.glb');
    expect(h.scene.row('a')).toMatchObject({ dirty: false, version: 'v2' });
    expect(h.scene.row('c')).toMatchObject({ dirty: false, version: 'v2' });
    expect(h.scene.row('b')).toMatchObject({ dirty: true, version: 'v1' });
    expect(tally).toMatchObject({ succeeded: 2, failed: 1, conflict: true });
    expect(h.notices.of('app:model3d-save')).toMatchObject({ kind: 'saveResult', params: { conflict: 1, failed: 1 } });
  });

  it('UT-1374 キャンセルは記録を読み直して変形を戻し、記録が無ければ行を外す', async () => {
    const make = async () => {
      const h = catalogHarness();
      await openWith(h, [record('A'), record('B')]);
      edit(h, 'A', 5);
      edit(h, 'B', 6);
      h.scene.select('A');
      return h;
    };
    const a = await make();
    a.bridge.placementGet.mockResolvedValue(ok(record('A', 'v7', { position: { x: 7, y: 0, z: 0 } })));
    expect((await a.catalog.cancel('A')).ok).toBe(true);
    expect(a.scene.row('A')).toMatchObject({ version: 'v7', dirty: false });
    expect(transformOf(a.scene.row('A')!.working).position.x).toBe(7);
    expect(a.scene.row('B')!.dirty).toBe(true);
    const b = await make();
    b.bridge.placementGet.mockResolvedValue(err('notFound'));
    await b.catalog.cancel('A');
    expect(b.scene.row('A')).toBeNull();
    expect(b.notices.of('app:model3d-cancel')?.kind).toBe('cancelRemoved');
    expect(b.scene.row('B')!.dirty).toBe(true);
  });

  it('UT-1375 複製は属性・タイトル・預かりの欄を写して X と Y に +1 m ずらし、ファイルを今読んでいる元から写す', async () => {
    const h = catalogHarness();
    const lib = { name: 'mmviewSourceLibraryId', value: 'item-9' };
    await openWith(h, [
      record('a', 'v1', { held: { poiType: 3 }, hasIcon: true }),
      record('b', 'v1', { position: { x: 10, y: 20, z: 30 } }),
      record('c', 'v1', { attributes: [{ name: 'mmviewCadFilename', value: 'c.glb' }, lib] }),
    ]);
    h.scene.patchRow('a', { visible: true });
    h.scene.commit([{ id: 'a', transform: { position: { x: 1, y: 1, z: 1 }, scale: { x: 3, y: 3, z: 3 } } }]);
    h.scene.commit([{ id: 'b', transform: { position: { x: 99, y: 99, z: 99 } } }]);
    h.sources.set('a', { area: 'placementModel', handle: 7, id: 'a', name: 'a.glb' });
    h.sources.set('c', { area: 'library', itemId: 'item-9', name: 'c.glb' });
    h.bridge.fileStat.mockResolvedValue(ok({ size: 1, version: 'f' }));
    await h.catalog.duplicate(['a', 'b', 'c']);
    const puts = h.bridge.placementPut.mock.calls.map((c) => c[2]);
    expect(puts[0]!.position).toEqual({ x: 2, y: 2, z: 1 });
    expect(attributeOf(puts[0]!, 'mmviewScaleX')).toBe('3');
    expect(puts[0]!.held).toEqual({ poiType: 3 });
    expect(puts[0]!.title).toBe('a');
    expect(puts[1]!.position).toEqual({ x: 11, y: 21, z: 30 });
    expect(attributeOf(puts[2]!, 'mmviewSourceLibraryId')).toBe('item-9');
    const copies = h.bridge.prepareCopy.mock.calls.map((c) => [c[1], c[2]]);
    expect(copies).toEqual([
      [{ area: 'placementModel', handle: 7, id: 'a', name: 'a.glb' }, 'model'],
      [{ area: 'placementIcon', handle: 7, id: 'a' }, 'icon'],
      [{ area: 'placementModel', handle: 7, id: 'b', name: 'a.glb' }, 'model'],
      [{ area: 'library', itemId: 'item-9', name: 'c.glb' }, 'model'],
    ]);
    // 元は保存しない。
    expect(h.bridge.placementPut.mock.calls.every((c) => c[1] === null)).toBe(true);
    expect(h.scene.row('a')!.dirty).toBe(true);
  });

  it('UT-1384 他者の削除で競合の下書きになった行の「コピーとして保存」と「破棄」', async () => {
    const make = async () => {
      const h = catalogHarness();
      const lib = { name: 'mmviewSourceLibraryId', value: 'item-1' };
      await openWith(h, [record('x', 'v1', { attributes: [{ name: 'mmviewCadFilename', value: 'x.glb' }, lib] })]);
      edit(h, 'x', 8);
      h.bridge.placementsList.mockResolvedValue(ok({ records: [], unreadable: [] }));
      await h.catalog.refresh();
      expect(h.scene.row('x')!.conflict).toEqual({ reason: 'removed', recordExists: false });
      return h;
    };
    const place = { area: 'placementModel', handle: 7, id: 'x', name: 'x.glb' } as const;
    const item = { area: 'library', itemId: 'item-1', name: 'x.glb' } as const;
    // a. 配置の置き場で見つかる。
    const a = await make();
    expect(await a.catalog.checkConflictSource('x')).toEqual(place);
    a.bridge.placementGet.mockResolvedValue(err('notFound'));
    expect((await a.catalog.saveConflictCopy('x')).ok).toBe(true);
    expect(a.bridge.prepareCopy.mock.calls[0]![1]).toEqual(place);
    const content = a.bridge.placementPut.mock.calls[0]![2];
    expect(content.position.x).toBe(8);
    expect(a.bridge.placementPut.mock.calls[0]![1]).toBeNull();
    // b. 配置に無くアイテムで見つかる。
    const b = await make();
    b.bridge.fileStat.mockImplementation(async (ref) => (ref.area === 'library' ? ok({ size: 1, version: 'f' }) : err('notFound')));
    expect(await b.catalog.checkConflictSource('x')).toEqual(item);
    await b.catalog.saveConflictCopy('x');
    expect(b.bridge.prepareCopy.mock.calls[0]![1]).toEqual(item);
    // c. どちらも notFound → 押せない。
    const c = await make();
    c.bridge.fileStat.mockResolvedValue(err('notFound'));
    expect(await c.catalog.checkConflictSource('x')).toBeNull();
    expect(c.catalog.copySources().get('x')).toBeNull();
    // d. 破棄で記録が残っている → 今の記録で置き換える。
    const d = await make();
    d.bridge.placementGet.mockResolvedValue(ok(record('x', 'v5')));
    await d.catalog.discardConflict('x');
    expect(d.scene.row('x')).toMatchObject({ conflict: null, dirty: false, version: 'v5' });
    // e. 記録が無い → 行を消す。
    const e = await make();
    e.bridge.placementGet.mockResolvedValue(err('notFound'));
    await e.catalog.discardConflict('x');
    expect(e.scene.row('x')).toBeNull();
    // 下書きの行は変形を受けない。
    const f = await make();
    const before = f.scene.row('x')!.working;
    edit(f, 'x', 100);
    expect(f.scene.row('x')!.working).toBe(before);
  });

  it('UT-W841 突き合わせの分岐(表示中と非表示 × 版が同じ・版だけ・ファイル名・補正)', async () => {
    const h = catalogHarness();
    const ids = ['s1', 's2', 's3', 's4', 'h1', 'h2', 'h3', 'h4'];
    await openWith(h, ids.map((id) => record(id)));
    for (const id of ids.slice(0, 4)) h.scene.patchRow(id, { visible: true });
    const changed = (id: string): VersionedDto<PlacementRecord> => {
      const kind = id[1];
      if (kind === '1') return record(id);
      if (kind === '2') return record(id, 'v2', { position: { x: 1, y: 0, z: 0 } });
      if (kind === '3') return record(id, 'v2', { attributes: [{ name: 'mmviewCadFilename', value: 'b.glb' }] });
      return record(id, 'v2', { attributes: [{ name: 'mmviewCadFilename', value: 'a.glb' }, { name: 'mmviewUpCorrection', value: 'y-up' }] });
    };
    h.bridge.placementsList.mockResolvedValue(ok({ records: ids.map(changed), unreadable: [] }));
    await h.catalog.refresh();
    // ファイルか補正が変わった表示中の行だけ読み直す。
    expect(h.loader.reload.mock.calls.map((c) => c[0]).sort()).toEqual(['s3', 's4']);
    // 非表示の行は記録だけ置き換える。
    expect(h.scene.row('h3')!.version).toBe('v2');
    expect(attributeOf(h.scene.row('h3')!.working, 'mmviewCadFilename')).toBe('b.glb');
    expect(h.scene.row('s1')!.version).toBe('v1');
  });

  it('UT-W841 下書きの戻しの分岐(下書きの無い鍵・空の下書きの鍵では知らせない)', async () => {
    for (const drafts of [null, new Map()]) {
      const h = catalogHarness();
      const takeDrafts = vi.fn(() => drafts);
      h.catalog.setDraftSource({ takeDrafts });
      const report = vi.spyOn(h.notices, 'report');
      await openWith(h, [record('a')]);
      expect(takeDrafts).toHaveBeenCalledWith(SITE_CTX.instanceUrl, SITE_CTX.siteId);
      expect(report.mock.calls.filter((c) => c[0] === 'app:model3d-draft')).toEqual([]);
      expect(h.scene.unsavedCount()).toBe(0);
    }
  });

  it('正規化した中身の比べは属性の並びと預かりの欄のキーの順に依らない', () => {
    const a = placementInput({ attributes: [{ name: 'x', value: '1' }, { name: 'y', value: '2' }], held: { p: 1, q: { r: 2, s: 3 } } });
    const b = placementInput({ attributes: [{ name: 'y', value: '2' }, { name: 'x', value: '1' }], held: { q: { s: 3, r: 2 }, p: 1 } });
    expect(samePlacementContent(a, b)).toBe(true);
    expect(samePlacementContent(a, { ...b, description: 'd' })).toBe(false);
  });
});

describe('UT-1402 配置とキャンセルの通信の失敗は、帯の再試行で同じ引数のままやり直す', () => {
  it('配置の再試行は同じ要求で置き直し、キャンセルの再試行は記録を読み直す', async () => {
    const h = catalogHarness();
    await openWith(h, [record('A')]);
    h.bridge.placementPut.mockResolvedValueOnce(err('network'));
    const request = { content: placementInput({ title: 'new' }), source: { type: 'local' as const, name: 'a.glb', bytes: new Uint8Array(4) }, icon: null };
    const placed = await h.catalog.place(request);
    expect(placed.ok).toBe(false);
    const notice = h.notices.of('app:model3d-place')!;
    expect(notice.kind).toBe('network');
    expect(h.notices.action(notice)).toBe('retry');
    const place = vi.spyOn(h.catalog, 'place');
    h.notices.retry('app:model3d-place');
    expect(place).toHaveBeenCalledWith(request);
    expect(await place.mock.results[0]!.value).toEqual(ok('new-1'));
    expect(h.bridge.placementPut).toHaveBeenCalledTimes(2);
    expect(h.notices.of('app:model3d-place')).toBeNull();
    // キャンセル: 読み直しが network → 再試行で読み直して戻す
    edit(h, 'A', 5);
    h.bridge.placementGet.mockResolvedValueOnce(err('network'));
    await h.catalog.cancel('A');
    expect(h.notices.action(h.notices.of('app:model3d-cancel')!)).toBe('retry');
    h.bridge.placementGet.mockResolvedValueOnce(ok(record('A', 'v3')));
    const cancel = vi.spyOn(h.catalog, 'cancel');
    h.notices.retry('app:model3d-cancel');
    expect(cancel).toHaveBeenCalledWith('A');
    await cancel.mock.results[0]!.value;
    expect(h.scene.row('A')).toMatchObject({ version: 'v3', dirty: false });
    // 競合(conflict)は再試行を出さない
    h.bridge.placementPut.mockResolvedValueOnce(err('conflict'));
    await h.catalog.place(request);
    expect(h.notices.action(h.notices.of('app:model3d-place')!)).toBeNull();
  });
});

describe('UT-1590 アイコンを付けて置いた行は初めからアイコンを持ち、付けないで置いた行は持たない', () => {
  it('place の直後と、同じ版の読み直しの後の行の record.hasIcon', async () => {
    for (const [icon, expected] of [[{ type: 'bytes' as const, bytes: new Uint8Array([1, 2, 3]) }, true], [null, false]] as const) {
      const h = catalogHarness();
      await openWith(h, []);
      // 読み直しは同じ版(v2)を返す。版が同じなら記録を差し替えないので、置いた時点の hasIcon が残る。
      h.bridge.placementsList.mockResolvedValue(ok({ records: [record('new-1', 'v2')], unreadable: [] }));
      const placed = await h.catalog.place({ content: placementInput({ title: 'm' }), source: { type: 'local', name: 'a.glb', bytes: new Uint8Array(4) }, icon });
      expect(placed).toEqual(ok('new-1'));
      expect(h.scene.row('new-1')!.record.hasIcon).toBe(expected);
      await flush();
      expect(h.scene.row('new-1')!.record.hasIcon).toBe(expected);
    }
  });
});

// FaultyStorage の規則の当て方(詳細設計 §14.10・§14.11.2)。中身は偽の保存先の実物を使い、呼ばれた回数を spy で数える。
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { FaultyStorage, type FaultHooks } from '../../../src/main/model3d/faulty-storage.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type RecordId, type StorageChange } from '../../../src/main/model3d/storage-provider.ts';
import { S1, placementInput } from './storage-contract.ts';

const make = () => {
  const inner = new MemoryStorageProvider({ guarantee: 'A' });
  return { inner, faulty: new FaultyStorage(inner) };
};

async function failure(promise: Promise<unknown>): Promise<StorageError> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(StorageError);
    return e as StorageError;
  }
  throw new Error('expected failure');
}

describe('UT-W800 FaultyStorage の規則の当て方の分岐', () => {
  it('UT-W800 a. 名前の違う操作は中身をそのまま呼ぶ', async () => {
    const { inner, faulty } = make();
    const spy = vi.spyOn(inner, 'listPlacements');
    faulty.setRule({ op: 'getPlacement', kind: 'network' });
    expect(await faulty.listPlacements(S1)).toEqual({ records: [], unreadable: [] });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('UT-W800 b. 回数 2 は 2 回失敗し 3 回目から中身を呼ぶ', async () => {
    const { inner, faulty } = make();
    const spy = vi.spyOn(inner, 'listLibrary');
    faulty.setRule({ op: 'listLibrary', kind: 'network', times: 2 });
    expect((await failure(faulty.listLibrary())).kind).toBe('network');
    expect((await failure(faulty.listLibrary())).kind).toBe('network');
    expect(spy).not.toHaveBeenCalled();
    await faulty.listLibrary();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('UT-W800 c・d. 成立させてから応答を失う印は中身を呼んでから失敗し、印なしは中身を呼ばずに失敗する', async () => {
    const { inner, faulty } = make();
    const spy = vi.spyOn(inner, 'putPlacement');
    faulty.setRule({ op: 'putPlacement', kind: 'outcomeUnknown', times: 1, afterCommit: true });
    expect((await failure(faulty.putPlacement(S1, null, placementInput('c', null), null, null))).kind).toBe('outcomeUnknown');
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await inner.listPlacements(S1)).records).toHaveLength(1);
    faulty.setRule({ op: 'putPlacement', kind: 'network', times: 1 });
    expect((await failure(faulty.putPlacement(S1, null, placementInput('d', null), null, null))).kind).toBe('network');
    expect(spy).toHaveBeenCalledTimes(1);
    expect((await inner.listPlacements(S1)).records).toHaveLength(1);
  });

  it('UT-W800 c. 中身が失敗すれば印があっても中身の失敗を返す', async () => {
    const { faulty } = make();
    faulty.setRule({ op: 'getPlacement', kind: 'outcomeUnknown', afterCommit: true });
    expect((await failure(faulty.getPlacement(S1, randomUUID() as RecordId))).kind).toBe('notFound');
  });

  it('UT-W800 e. null で置き直した後は規則が効かない。回数 0 の規則も効かない', async () => {
    const { faulty } = make();
    faulty.setRule({ op: 'status', kind: 'network' });
    await failure(faulty.status());
    faulty.setRule(null);
    expect((await faulty.status()).state).toBe('ready');
    faulty.setRule({ op: 'status', kind: 'network', times: 0 });
    expect((await faulty.status()).state).toBe('ready');
  });

  it('UT-W800 f. rateLimited は retryAfterMs を持つ', async () => {
    const { faulty } = make();
    faulty.setRule({ op: 'recover', kind: 'rateLimited', retryAfterMs: 1500 });
    const e = await failure(faulty.recover());
    expect(e.retryAfterMs).toBe(1500);
    expect(e.toResultError()).toEqual({ kind: 'rateLimited', retryAfterMs: 1500 });
  });

  it('UT-W800 書き込みの手の write・finish・abort にも規則が当たる', async () => {
    const { faulty } = make();
    const op = randomUUID();
    const writer = await faulty.prepare(op, { kind: 'placements', scope: S1 }, 'model', 'm.glb', 4);
    faulty.setRule({ op: 'write', kind: 'reauthResumable', times: 1 });
    expect((await failure(writer.write(0, new Uint8Array(4)))).kind).toBe('reauthResumable');
    await writer.write(0, new Uint8Array(4));
    faulty.setRule({ op: 'finish', kind: 'network', times: 1 });
    await failure(writer.finish());
    expect(await writer.finish()).toBeNull();
    const converted = await faulty.writeConverted({ area: 'library', itemId: randomUUID() as RecordId, name: 'a.json' }, 1, { kind: 'absent' }).catch((e: unknown) => e);
    expect((converted as StorageError).kind).toBe('notFound');
    faulty.setRule({ op: 'abort', kind: 'network', times: 1 });
    const w2 = await faulty.prepare(op, { kind: 'placements', scope: S1 }, 'model', 'n.glb', 4);
    await failure(w2.abort());
    await w2.abort();
  });

  it('UT-W800 口の各操作を中身へ渡す', async () => {
    const { inner, faulty } = make();
    expect(faulty.isRecordId(randomUUID())).toBe(true);
    const off = faulty.onStatusChanged(() => {});
    off();
    await faulty.startAuth();
    await faulty.addCategory('A');
    await faulty.renameCategory('A', 'B');
    const item = await faulty.putItem(null, { categoryName: 'B', title: 't', fileName: 'm.glb', thumbnailFileName: null, boundingBoxOriginCorrectionType: 'none' }, null, null, null);
    expect(await faulty.removeItem(item.id, item.version)).toEqual({ filesLeft: false });
    await faulty.removeCategory('B');
    const put = await faulty.putPlacement(S1, null, placementInput('p', null), null, null);
    expect((await faulty.getPlacement(S1, put.id)).version).toBe(put.version);
    expect(await faulty.removePlacement(S1, put.id, put.version)).toEqual({ filesLeft: false });
    const op = randomUUID();
    expect(await faulty.queryOperation(op)).toEqual({ state: 'none' });
    await faulty.abortOperation(op);
    await expect(faulty.statFile({ area: 'placementIcon', scope: S1, id: put.id })).rejects.toMatchObject({ kind: 'notFound' });
    await expect(faulty.readFile({ area: 'placementIcon', scope: S1, id: put.id }, 0, 1, put.version)).rejects.toMatchObject({ kind: 'notFound' });
    await expect(faulty.prepareCopy(op, { area: 'placementIcon', scope: S1, id: put.id }, 'icon', 'i.png', () => {}, new AbortController().signal)).rejects.toMatchObject({ kind: 'notFound' });
    expect(await faulty.recover()).toEqual({ removed: 0, completed: 0 });
    const spy = vi.spyOn(inner, 'dispose');
    await faulty.dispose();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('UT-W800 知らせの落とし・再同期・止めた受け手', async () => {
    const { inner, faulty } = make();
    const events: StorageChange[] = [];
    const stopP = faulty.watch(S1, (c) => events.push(c));
    const stopL = faulty.watch('library', (c) => events.push(c));
    const put = await inner.putPlacement(S1, null, placementInput('p', null), null, null);
    const record = (await inner.getPlacement(S1, put.id)).content;
    faulty.dropChanges(1);
    await faulty.external().writePlacement(S1, { ...record, title: 'x' });
    expect(events).toEqual([]);
    await faulty.external().writePlacement(S1, { ...record, title: 'y' });
    expect(events).toEqual([{ area: 'placements', scope: S1, ids: [put.id] }]);
    faulty.resync();
    expect(events.slice(1)).toEqual([
      { area: 'placements', scope: S1, ids: null },
      { area: 'library', ids: null },
    ]);
    stopP();
    stopL();
    faulty.resync();
    expect(events).toHaveLength(3);
    faulty.dropChanges(-3);
    await faulty.external().writePlacement(S1, { ...record, title: 'z' });
    expect(events).toHaveLength(3);
  });

  it('UT-W800 内側の段の規則は差し込みへ渡し、null で外す。差し込みを持たない中身では割り込み・外の書き手・内側の段を使えない', async () => {
    const inner = new MemoryStorageProvider({ guarantee: 'B' });
    const hooks: Pick<FaultHooks, 'failInternal'> = { failInternal: vi.fn() };
    const faulty = new FaultyStorage(inner, { hooks });
    faulty.setRule({ op: 'removeArea', kind: 'storageUnavailable', times: 2 });
    expect(hooks.failInternal).toHaveBeenLastCalledWith('removeArea', 'storageUnavailable', 2);
    faulty.setRule(null);
    expect(hooks.failInternal).toHaveBeenLastCalledWith('removeArea', 'storageUnavailable', 0);
    expect(() => faulty.interleave('putPlacement', async () => {})).toThrow();
    expect(() => faulty.external()).toThrow();
    const bare = new FaultyStorage(inner, { hooks: {} });
    expect(() => bare.setRule({ op: 'move', kind: 'outcomeUnknown' })).toThrow();
    // 偽の保存先を包むときは中身の差し込みを使う。
    const own = new FaultyStorage(inner);
    own.setRule({ op: 'removeArea', kind: 'storageUnavailable', times: 1 });
    const op = randomUUID();
    const writer = await inner.prepare(op, { kind: 'placements', scope: S1 }, 'model', 'm.glb', 1);
    await writer.write(0, new Uint8Array(1));
    await writer.finish();
    const put = await inner.putPlacement(S1, null, placementInput('p'), null, op);
    expect(await own.removePlacement(S1, put.id, put.version)).toEqual({ filesLeft: true });
    const again = await inner.putPlacement(S1, null, placementInput('q', null), null, null);
    expect(await own.removePlacement(S1, again.id, again.version)).toEqual({ filesLeft: false });
  });
});

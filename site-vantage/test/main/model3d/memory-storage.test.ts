// MemoryStorageProvider の段 A と段 B の書き込み、操作の控えと回収の分岐(詳細設計 §14.1.1・§14.3.5)。
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MemoryStorageProvider, convertedNameOf } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type Area, type RecordId, type StorageErrorKind, type Version } from '../../../src/main/model3d/storage-provider.ts';
import { S1, itemInput, placementInput, writeAll } from './storage-contract.ts';

const DAY = 24 * 60 * 60 * 1000;
const P1: Area = { kind: 'placements', scope: S1 };

async function kindOf(promise: Promise<unknown>): Promise<StorageErrorKind> {
  try {
    await promise;
  } catch (e) {
    expect(e).toBeInstanceOf(StorageError);
    return (e as StorageError).kind;
  }
  throw new Error('expected failure');
}

const clockAt = (start: number) => {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};

describe.each(['A', 'B'] as const)('UT-W801 MemoryStorageProvider 段 %s の書き込みの分岐', (guarantee) => {
  it(`UT-W801 新規・版の一致・版の不一致・ID が無い更新`, async () => {
    const s = new MemoryStorageProvider({ guarantee });
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    expect(await kindOf(s.putPlacement(S1, null, placementInput('b', null), put.version, null))).toBe('conflict');
    const next = await s.putPlacement(S1, put.id, placementInput('a2', null), put.version, null);
    expect(next.version).not.toBe(put.version);
    expect(await kindOf(s.putPlacement(S1, put.id, placementInput('a3', null), put.version, null))).toBe('conflict');
    expect(await kindOf(s.putPlacement(S1, put.id, placementInput('a3', null), null, null))).toBe('conflict');
    expect(await kindOf(s.putPlacement(S1, randomUUID() as RecordId, placementInput('x', null), next.version, null))).toBe('notFound');
    expect(await kindOf(s.removePlacement(S1, randomUUID() as RecordId, next.version))).toBe('notFound');
    expect(await kindOf(s.removePlacement(S1, put.id, put.version))).toBe('conflict');
    expect((await s.getPlacement(S1, put.id)).content).toMatchObject({ title: 'a2', held: { poiTypeId: 7 } });
  });

  it('UT-W801 更新は預かりの欄と作った時刻を保存先の今の値で置き換える', async () => {
    const clock = clockAt(1_000_000);
    const s = new MemoryStorageProvider({ guarantee, now: clock.now });
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    clock.advance(5000);
    await s.putPlacement(S1, put.id, { ...placementInput('b', null), held: { other: 1 } }, put.version, null);
    const now = (await s.getPlacement(S1, put.id)).content;
    expect(now.held).toEqual({ poiTypeId: 7, visibilityGroups: ['g1'] });
    expect(now.createdAt).toBe(new Date(1_000_000).toISOString());
    expect(now.updatedAt).toBe(new Date(1_005_000).toISOString());
  });

  it('UT-W801 操作 ID の 2 回目の公開は前の結果を返す(配置とアイテム)', async () => {
    const s = new MemoryStorageProvider({ guarantee });
    const op = randomUUID();
    const first = await s.putPlacement(S1, null, placementInput('a', null), null, op);
    expect(await s.putPlacement(S1, null, placementInput('a', null), null, op)).toEqual(first);
    expect((await s.listPlacements(S1)).records).toHaveLength(1);
    const op2 = randomUUID();
    const item = await s.putItem(null, itemInput('i', 'C'), null, 'C', op2);
    expect(await s.putItem(null, itemInput('i', 'C'), null, 'C', op2)).toEqual(item);
    // 別の種類の公開に同じ操作 ID を使うのは形の誤り。
    await expect(s.putItem(null, itemInput('i', 'C'), null, 'C', op)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
  });

  it('UT-W801 Promise.all の同じ版の 2 回の保存', async () => {
    const s = new MemoryStorageProvider({ guarantee });
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    const results = await Promise.allSettled([
      s.putPlacement(S1, put.id, placementInput('x', null), put.version, null),
      s.putPlacement(S1, put.id, placementInput('y', null), put.version, null),
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    // 段 A は照合と書き込みの間に他の呼び出しを挟まず、段 B は照合の後に譲るので両方が通る。
    expect(fulfilled).toHaveLength(guarantee === 'A' ? 1 : 2);
  });

  it('UT-W801 段 A は呼んだ同期の区間で書き終え、段 B は照合の後に await を 1 回挟んで書く', async () => {
    const s = new MemoryStorageProvider({ guarantee });
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    let interleaved = false;
    s.setInterleave('putPlacement', async () => {
      interleaved = true;
    });
    const pending = s.putPlacement(S1, put.id, placementInput('b', null), put.version, null);
    const during = (await s.listPlacements(S1)).records[0]?.content.title;
    await pending;
    expect(during).toBe(guarantee === 'A' ? 'b' : 'a');
    expect(interleaved).toBe(guarantee === 'B');
    // 割り込みは 1 回だけ。2 回目の段 B は既定の 1 回の譲りだけ。
    interleaved = false;
    const latest = await s.getPlacement(S1, put.id);
    await s.putPlacement(S1, put.id, placementInput('c', null), latest.version, null);
    expect(interleaved).toBe(false);
  });

  it('UT-W801 アイテムと削除の段 B の割り込み', async () => {
    const s = new MemoryStorageProvider({ guarantee });
    await s.addCategory('C');
    const p = await s.putItem(null, itemInput('p', 'C'), null, null, null);
    const calls: string[] = [];
    for (const op of ['putItem', 'removeItem', 'removePlacement'] as const) s.setInterleave(op, async () => void calls.push(op));
    const edited = await s.putItem(p.id, itemInput('p2', 'C'), p.version, null, null);
    await s.removeItem(p.id, edited.version);
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    await s.removePlacement(S1, put.id, put.version);
    expect(calls).toEqual(guarantee === 'B' ? ['putItem', 'removeItem', 'removePlacement'] : []);
    expect(await kindOf(s.putItem(randomUUID() as RecordId, itemInput('x', 'C'), p.version, null, null))).toBe('notFound');
    expect(await kindOf(s.removeItem(randomUUID() as RecordId, p.version))).toBe('notFound');
  });
});

describe('UT-W801 MemoryStorageProvider の目録・ファイル・書き込みの手の分岐', () => {
  it('UT-W801 カテゴリの名前・知らないカテゴリ・グループのアイテム', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A' });
    expect((await s.listLibrary()).catalogVersion).toBeNull();
    expect(await kindOf(s.renameCategory('A', 'B'))).toBe('notFound');
    expect(await kindOf(s.removeCategory('A'))).toBe('notFound');
    await expect(s.addCategory('  ')).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.putItem(null, itemInput('x', 'C'), null, '', null)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    expect(await kindOf(s.putItem(null, itemInput('x', 'Z'), null, null, null))).toBe('conflict');
    expect(await kindOf(s.putItem(null, itemInput('x', 'Z'), 'v' as Version, 'Z', null))).toBe('conflict');
    await s.addCategory(' A ');
    expect((await s.listLibrary()).categories).toEqual(['A']);
    await s.putItem(null, itemInput('g', 'A', 'group_manifest.json'), null, null, null);
    const list = await s.listLibrary();
    expect(list.items).toEqual([]);
    expect(list.hiddenCount).toBe(1);
  });

  it('UT-W801 書き込みの手の順と冪等と取りやめ・置き場と役割の組', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A', maxFileBytes: 10 });
    const op = randomUUID();
    const w = await s.prepare(op, P1, 'model', 'm.glb', 4);
    await expect(w.write(1, new Uint8Array(1))).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(w.write(0, new Uint8Array(0))).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(w.write(0, new Uint8Array(5))).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await w.write(0, new Uint8Array(2));
    await expect(w.finish()).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await w.abort();
    await w.abort();
    expect(await kindOf(w.write(2, new Uint8Array(2)))).toBe('aborted');
    expect(await kindOf(w.finish())).toBe('aborted');
    expect(await kindOf(s.prepare(op, P1, 'model', 'big.glb', 11))).toBe('noSpace');
    await expect(s.prepare(op, P1, 'model', 'a/b', 1)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.prepare(op, P1, 'model', 'm.glb', 0)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.prepare(op, P1, 'thumbnail', 't.png', 1)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.prepare(op, { kind: 'library' }, 'icon', 'i.png', 1)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    expect(await kindOf(s.prepare(op, { kind: 'library' }, 'model', 'm.glb', 1))).toBe('conflict');
    // 置き換えた準備の古い手は確定できない。
    const old = await s.prepare(op, P1, 'model', 'n.glb', 1);
    const fresh = await s.prepare(op, P1, 'model', 'n.glb', 1);
    await old.write(0, new Uint8Array(1));
    expect(await kindOf(old.finish())).toBe('aborted');
    await old.abort();
    await fresh.write(0, new Uint8Array([7]));
    expect(await fresh.finish()).toBeNull();
    const put = await s.putPlacement(S1, null, placementInput('a', 'n.glb'), null, op);
    expect(await kindOf(s.prepare(op, P1, 'model', 'x.glb', 1))).toBe('conflict');
    await expect(s.putPlacement({ ...S1, siteId: 9 }, null, placementInput('a', null), null, op)).resolves.toEqual(put);
    const other = randomUUID();
    await s.prepare(other, P1, 'model', 'x.glb', 1);
    await expect(s.putItem(null, itemInput('i', 'C'), null, 'C', other)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
  });

  it('UT-W801 読む範囲と変換結果の名前と持ち主', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A', maxFileBytes: 100 });
    const op = randomUUID();
    await writeAll(s, op, P1, 'model', 'm.step', new Uint8Array([1, 2, 3]));
    const put = await s.putPlacement(S1, null, placementInput('a', 'm.step'), null, op);
    const ref = { area: 'placementModel', scope: S1, id: put.id, name: 'm.step' } as const;
    const { version } = await s.statFile(ref);
    expect(await s.readFile(ref, 1, 5, version)).toEqual(new Uint8Array([2, 3]));
    await expect(s.readFile(ref, -1, 1, version)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.readFile(ref, 0, 0, version)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.writeConverted({ area: 'placementIcon', scope: S1, id: put.id }, 1, { kind: 'absent' })).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.writeConverted(ref, 1, { kind: 'absent' })).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    await expect(s.writeConverted({ ...ref, name: 'm.json' }, 0, { kind: 'absent' })).rejects.toMatchObject({ name: 'InvalidArgumentError' });
    expect(await kindOf(s.writeConverted({ ...ref, name: 'm.json' }, 101, { kind: 'absent' }))).toBe('noSpace');
    expect(await kindOf(s.writeConverted({ ...ref, id: randomUUID() as RecordId, name: 'm.json' }, 1, { kind: 'absent' }))).toBe('notFound');
    // 手を開いた後に他者が置いたら、確定で条件を確かめ直して conflict。
    const w = await s.writeConverted({ ...ref, name: 'm.json' }, 1, { kind: 'absent' });
    await s.external().writeFile({ ...ref, name: 'm.json' }, new Uint8Array([9]));
    await w.write(0, new Uint8Array([1]));
    expect(await kindOf(w.finish())).toBe('conflict');
    expect(convertedNameOf('a.b.step')).toBe('a.b.json');
    expect(convertedNameOf('noext')).toBe('noext.json');
    expect(s.isRecordId(put.id)).toBe(true);
    expect(s.isRecordId(put.id.toUpperCase())).toBe(false);
    const off = s.onStatusChanged(() => {});
    off();
    await s.startAuth();
    await s.dispose();
  });

  it('UT-W801 写しの行き先は公開で決まり、サムネイルとアイコンの区分を確かめる', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A' });
    const op = randomUUID();
    await writeAll(s, op, { kind: 'library' }, 'model', 'm.glb', new Uint8Array(5));
    await writeAll(s, op, { kind: 'library' }, 'thumbnail', 't.png', new Uint8Array(3));
    const item = await s.putItem(null, itemInput('i', 'C', 'm.glb', 't.png'), null, 'C', op);
    const copy = randomUUID();
    const signal = new AbortController().signal;
    await s.prepareCopy(copy, { area: 'library', itemId: item.id, name: 'm.glb' }, 'model', 'm.glb', () => {}, signal);
    await s.prepareCopy(copy, { area: 'library', itemId: item.id, name: 't.png' }, 'icon', 'icon.png', () => {}, signal);
    const put = await s.putPlacement(S1, null, placementInput('a', 'm.glb'), null, copy);
    expect((await s.statFile({ area: 'placementIcon', scope: S1, id: put.id })).size).toBe(3);
    const aborted = new AbortController();
    aborted.abort();
    expect(await kindOf(s.prepareCopy(randomUUID(), { area: 'library', itemId: item.id, name: 'm.glb' }, 'model', 'x.glb', () => {}, aborted.signal))).toBe('aborted');
    const thumb = randomUUID();
    await s.prepareCopy(thumb, { area: 'library', itemId: item.id, name: 't.png' }, 'thumbnail', 't2.png', () => {}, signal);
    await expect(s.putPlacement(S1, null, placementInput('b', null), null, thumb)).rejects.toMatchObject({ name: 'InvalidArgumentError' });
  });
});

describe('UT-W802 MemoryStorageProvider の操作の控えと回収の分岐', () => {
  it('UT-W802 準備のまま・公開の途中・済み・移しの途中の控えを 24 時間の前後で回収に通す', async () => {
    const clock = clockAt(10 * DAY);
    const s = new MemoryStorageProvider({ guarantee: 'A', now: clock.now });
    // 準備のまま
    const preparing = randomUUID();
    await writeAll(s, preparing, P1, 'model', 'p.glb', new Uint8Array(1));
    // 公開の途中(新規でファイルを移す前に終わった)
    const publishing = randomUUID();
    await writeAll(s, publishing, P1, 'model', 'q.glb', new Uint8Array(1));
    s.failInternal('move', 'outcomeUnknown', 1);
    expect(await kindOf(s.putPlacement(S1, null, placementInput('q', 'q.glb'), null, publishing))).toBe('outcomeUnknown');
    // 済み
    const done = randomUUID();
    await writeAll(s, done, P1, 'model', 'r.glb', new Uint8Array(1));
    const r = await s.putPlacement(S1, null, placementInput('r', 'r.glb'), null, done);
    // 移しの途中(更新で記録を書いた後に終わった)
    const moving = randomUUID();
    await writeAll(s, moving, P1, 'model', 's.glb', new Uint8Array([5]));
    s.failInternal('move', 'outcomeUnknown', 1);
    expect(await kindOf(s.putPlacement(S1, r.id, placementInput('r2', 's.glb'), r.version, moving))).toBe('outcomeUnknown');
    expect(await s.queryOperation(publishing)).toEqual({ state: 'prepared' });
    const movingState = await s.queryOperation(moving);
    expect(movingState.state).toBe('done');
    // 移しの途中の再送は同じ結果を返して移しを終える。
    expect(await s.abortOperation(moving)).toBeUndefined();

    clock.advance(DAY);
    expect(await s.recover()).toEqual({ removed: 0, completed: 1 });
    expect(await s.queryOperation(moving)).toEqual(movingState);
    expect((await s.statFile({ area: 'placementModel', scope: S1, id: r.id, name: 's.glb' })).size).toBe(1);
    await expect(s.statFile({ area: 'placementModel', scope: S1, id: r.id, name: 'r.glb' })).rejects.toMatchObject({ kind: 'notFound' });

    clock.advance(1);
    expect(await s.recover()).toEqual({ removed: 3, completed: 0 });
    for (const op of [preparing, publishing, done]) expect(await s.queryOperation(op)).toEqual({ state: 'none' });
    expect(await s.queryOperation(moving)).toEqual(movingState);
    clock.advance(DAY);
    expect(await s.recover()).toEqual({ removed: 1, completed: 0 });
    expect(await s.queryOperation(moving)).toEqual({ state: 'none' });
  });

  it('UT-W802 移しの途中の公開の再送は前の結果を返す', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A' });
    const r = await s.putPlacement(S1, null, placementInput('r', null), null, null);
    const op = randomUUID();
    await writeAll(s, op, P1, 'model', 's.glb', new Uint8Array(1));
    s.failInternal('move', 'outcomeUnknown', 1);
    await kindOf(s.putPlacement(S1, r.id, placementInput('r2', 's.glb'), r.version, op));
    const again = await s.putPlacement(S1, r.id, placementInput('r2', 's.glb'), r.version, op);
    expect(await s.queryOperation(op)).toEqual({ state: 'done', ...again });
    s.failInternal('move', 'outcomeUnknown', 0);
  });

  it('UT-W802 参照されない置き場・アイコン・ファイル、ライブラリの置き場', async () => {
    const clock = clockAt(10 * DAY);
    const s = new MemoryStorageProvider({ guarantee: 'B', now: clock.now });
    const ext = s.external();
    const orphan = randomUUID() as RecordId;
    await ext.writeFile({ area: 'placementIcon', scope: S1, id: orphan }, new Uint8Array(1));
    await ext.writeFile({ area: 'library', itemId: orphan, name: 'x.glb' }, new Uint8Array(1));
    const r = await s.putPlacement(S1, null, placementInput('r', 'm.glb'), null, null);
    await ext.writeFile({ area: 'placementModel', scope: S1, id: r.id, name: 'm.glb' }, new Uint8Array(1));
    await ext.writeFile({ area: 'placementModel', scope: S1, id: r.id, name: 'stray.glb' }, new Uint8Array(1));
    const op = randomUUID();
    await writeAll(s, op, { kind: 'library' }, 'model', 'm.glb', new Uint8Array(1));
    const item = await s.putItem(null, itemInput('i', 'C', 'm.glb'), null, 'C', op);
    await ext.writeFile({ area: 'library', itemId: item.id, name: 'stray.png' }, new Uint8Array(1));
    clock.advance(DAY);
    expect(await s.recover()).toEqual({ removed: 0, completed: 0 });
    clock.advance(1);
    // 古い済みの控え 1・置き場の外のアイコン 1・ライブラリの置き場 1・参照されないファイル 2
    expect(await s.recover()).toEqual({ removed: 5, completed: 0 });
    expect((await s.statFile({ area: 'placementModel', scope: S1, id: r.id, name: 'm.glb' })).size).toBe(1);
    await expect(s.statFile({ area: 'placementModel', scope: S1, id: r.id, name: 'stray.glb' })).rejects.toMatchObject({ kind: 'notFound' });
    await expect(s.statFile({ area: 'library', itemId: item.id, name: 'stray.png' })).rejects.toMatchObject({ kind: 'notFound' });
    await expect(s.statFile({ area: 'placementIcon', scope: S1, id: orphan })).rejects.toMatchObject({ kind: 'notFound' });
  });

  it('UT-W802 外の書き手の目録と記録の削除は知らせる', async () => {
    const s = new MemoryStorageProvider({ guarantee: 'A' });
    const events: unknown[] = [];
    s.watch('library', (c) => events.push(c));
    s.watch(S1, (c) => events.push(c));
    const p = await s.putItem(null, itemInput('p', 'C'), null, 'C', null);
    const q = await s.putItem(null, itemInput('q', 'C'), null, null, null);
    await s.external().writeCatalog((c) => {
      c.items = c.items.filter((i) => i.itemId !== q.id).map((i) => (i.itemId === p.id ? { ...i, title: 'p2' } : i));
      c.items.push({ itemId: randomUUID(), ...itemInput('n', 'C') });
    });
    const put = await s.putPlacement(S1, null, placementInput('a', null), null, null);
    await s.external().removePlacement(S1, put.id);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ area: 'library' });
    expect((events[0] as { ids: string[] }).ids).toHaveLength(3);
    expect(events[1]).toEqual({ area: 'placements', scope: S1, ids: [put.id] });
    const list = await s.listLibrary();
    expect(list.items.find((i) => i.id === p.id)?.content.title).toBe('p2');
    expect(list.items.find((i) => i.id === p.id)?.version).not.toBe(p.version);
  });
});

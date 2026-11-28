// 保存先の口の共通の試験の束(詳細設計 §14.11.2、機能設計 §13.6.4)。保存先を作る関数を受けて同じ試験を流す。
// 新しい保存先はこの束を通してから種類の表(機能設計 §13.4)へ足す。
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaultyStorage } from '../../../src/main/model3d/faulty-storage.ts';
import {
  STORAGE_ERROR_KINDS,
  StorageError,
  type Area,
  type FileRef,
  type FileRole,
  type LibraryItemInput,
  type OperationId,
  type PlacementInput,
  type PlacementScope,
  type RecordId,
  type StorageChange,
  type StorageErrorKind,
  type StorageProvider,
  type Version,
} from '../../../src/main/model3d/storage-provider.ts';

export const MIB = 1024 * 1024;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** 保存先に渡す時計。試験が進める。 */
export interface ContractClock {
  now(): number;
  advance(ms: number): void;
}

export interface ContractHarness {
  /** 試験の対象(構成により包みか中身)。 */
  readonly storage: StorageProvider;
  /** 中身(状態の値の比べに使う)。 */
  readonly inner: StorageProvider;
  /** 差し込みに使う包み。包みの構成では storage と同じ。 */
  readonly faulty: FaultyStorage;
  /** 束の外の書き手の変更が知らせに届くまで待つ(保存先の通知の期限)。 */
  settle(): Promise<void>;
  /** 失敗の直列化に現れてはいけない目印(ローカルは置き場の根のパス)。 */
  readonly marker: string | null;
  dispose(): Promise<void>;
}

export interface ContractConfig {
  readonly name: string;
  readonly guarantee: 'A' | 'B';
  create(clock: ContractClock): Promise<ContractHarness>;
}

export const S1: PlacementScope = { instanceUrl: 'https://ivion.example.com', siteId: 1 };
export const S2: PlacementScope = { instanceUrl: 'https://ivion.example.com', siteId: 2 };

export function bytes(size: number, seed = 1): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += 1) out[i] = (i * 31 + seed * 7 + (i >>> 13)) & 0xff;
  return out;
}

/** 記録の中身。model を渡すと属性にそのファイル名を持つ(回収と更新の参照)。 */
export function placementInput(title: string, model: string | null = 'm.glb'): PlacementInput {
  return {
    title,
    description: '',
    position: { x: 1, y: 2, z: 3 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 },
    attributes: [{ name: 'RvcPoiModel', value: 'mmview' }, ...(model === null ? [] : [{ name: 'mmviewCadFilename', value: model }])],
    held: { poiTypeId: 7, visibilityGroups: ['g1'] },
  };
}

export function itemInput(title: string, categoryName: string, fileName = 'm.glb', thumbnailFileName: string | null = null): LibraryItemInput {
  return { categoryName, title, fileName, thumbnailFileName, boundingBoxOriginCorrectionType: 'none' };
}

const newOp = (): OperationId => randomUUID();
const modelRef = (scope: PlacementScope, id: RecordId, name: string): FileRef => ({ area: 'placementModel', scope, id, name });
const iconRef = (scope: PlacementScope, id: RecordId): FileRef => ({ area: 'placementIcon', scope, id });
const libRef = (itemId: RecordId, name: string): FileRef => ({ area: 'library', itemId, name });
const placements = (scope: PlacementScope): Area => ({ kind: 'placements', scope });
const LIBRARY: Area = { kind: 'library' };

export async function writeAll(s: StorageProvider, op: OperationId, area: Area, role: FileRole, name: string, data: Uint8Array, chunk = 16 * MIB): Promise<Version | null> {
  const writer = await s.prepare(op, area, role, name, data.length);
  for (let at = 0; at < data.length; at += chunk) await writer.write(at, data.subarray(at, Math.min(data.length, at + chunk)));
  return writer.finish();
}

export async function readAll(s: StorageProvider, ref: FileRef): Promise<Uint8Array> {
  const { size, version } = await s.statFile(ref);
  const out = new Uint8Array(size);
  for (let at = 0; at < size; at += 16 * MIB) out.set(await s.readFile(ref, at, Math.min(16 * MIB, size - at), version), at);
  return out;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && Buffer.from(a).equals(Buffer.from(b));

/** モデル(とアイコン)を準備して新規に公開する。 */
async function place(s: StorageProvider, scope: PlacementScope, title: string, options: { model?: string; data?: Uint8Array; icon?: Uint8Array } = {}) {
  const op = newOp();
  const model = options.model ?? 'm.glb';
  const data = options.data ?? bytes(1024, title.length);
  await writeAll(s, op, placements(scope), 'model', model, data);
  if (options.icon !== undefined) await writeAll(s, op, placements(scope), 'icon', 'icon.png', options.icon);
  const put = await s.putPlacement(scope, null, placementInput(title, model), null, op);
  return { ...put, op, model, data };
}

async function addItem(s: StorageProvider, title: string, category: string, options: { model?: string; data?: Uint8Array; create?: boolean } = {}) {
  const op = newOp();
  const model = options.model ?? 'm.glb';
  const data = options.data ?? bytes(1024, title.length);
  await writeAll(s, op, LIBRARY, 'model', model, data);
  const put = await s.putItem(null, itemInput(title, category, model), null, options.create === true ? category : null, op);
  return { ...put, op, model, data };
}

/** 束の試験を 1 つの構成に当てる。登録した試験の件数を読む関数を返す(UT-1200。describe の本体は集める段で走るので、件数は試験の中で読む)。 */
export function runStorageContract(config: ContractConfig): () => number {
  let count = 0;
  const failures: unknown[] = [];
  const markers: string[] = [];
  let clock: ContractClock;
  let h: ContractHarness;

  const test = (title: string, fn: () => Promise<void>, timeout = 60_000): void => {
    count += 1;
    it(title, fn, timeout);
  };

  /** 失敗を待ち、種別を確かめ、UT-1225 のために集める。 */
  async function expectKind(promise: Promise<unknown> | (() => Promise<unknown>), kind: StorageErrorKind): Promise<StorageError> {
    let error: unknown;
    try {
      await (typeof promise === 'function' ? promise() : promise);
    } catch (e) {
      error = e;
    }
    if (error === undefined) throw new Error(`expected ${kind} but succeeded`);
    failures.push(error);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).kind).toBe(kind);
    return error as StorageError;
  }

  describe(`保存先の共通の試験: ${config.name}`, () => {
    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
      let t = Math.floor(Date.now());
      clock = { now: () => t, advance: (ms) => (t += ms) };
      h = await config.create(clock);
      if (h.marker !== null) markers.push(h.marker);
    });
    afterEach(async () => {
      h.faulty.setRule(null);
      await h.dispose();
      vi.useRealTimers();
    });

    test('UT-1200 状態の段が構成どおりで、包みは中身の値をそのまま返す', async () => {
      const status = await h.storage.status();
      const inner = await h.inner.status();
      expect(status.state).toBe('ready');
      expect(status.guarantee).toBe(config.guarantee);
      expect({ ...status, freeBytes: null }).toEqual({ ...inner, freeBytes: null });
      expect(await h.faulty.status()).toMatchObject({ guarantee: inner.guarantee, type: inner.type });
    });

    test('UT-1201 準備して公開すると記録とファイルが一緒に見え、公開の前は見えない', async () => {
      const s = h.storage;
      const op = newOp();
      const model = bytes(20 * MIB, 3);
      const icon = bytes(2000, 9);
      expect(await writeAll(s, op, placements(S1), 'model', 'm.glb', model)).toBeNull();
      expect(await writeAll(s, op, placements(S1), 'icon', 'icon.png', icon)).toBeNull();
      expect((await s.listPlacements(S1)).records).toEqual([]);
      const put = await s.putPlacement(S1, null, placementInput('one'), null, op);
      const list = await s.listPlacements(S1);
      expect(list.records.map((r) => [r.id, r.version])).toEqual([[put.id, put.version]]);
      expect(list.records[0]?.content.hasIcon).toBe(true);
      expect((await s.statFile(modelRef(S1, put.id, 'm.glb'))).size).toBe(20 * MIB);
      expect(same(await readAll(s, modelRef(S1, put.id, 'm.glb')), model)).toBe(true);
      expect(same(await readAll(s, iconRef(S1, put.id)), icon)).toBe(true);
    });

    test('UT-1202 公開の応答を失っても照会が済みを返し、同じ操作 ID の再送は 2 件目を作らない', async () => {
      const f = h.faulty;
      const op = newOp();
      await writeAll(f, op, placements(S1), 'model', 'm.glb', bytes(4096));
      f.setRule({ op: 'putPlacement', kind: 'outcomeUnknown', times: 1, afterCommit: true });
      await expectKind(f.putPlacement(S1, null, placementInput('lost'), null, op), 'outcomeUnknown');
      const state = await f.queryOperation(op);
      expect(state.state).toBe('done');
      if (state.state !== 'done') return;
      const again = await f.putPlacement(S1, null, placementInput('lost'), null, op);
      expect(again).toEqual({ id: state.id, version: state.version });
      expect((await f.listPlacements(S1)).records).toHaveLength(1);
    });

    test('UT-1203 アイテムの登録の応答を失っても、アイテムとカテゴリを二重に作らない', async () => {
      const f = h.faulty;
      const op = newOp();
      await writeAll(f, op, LIBRARY, 'model', 'm.glb', bytes(4096));
      await writeAll(f, op, LIBRARY, 'thumbnail', 't.png', bytes(512));
      const item = itemInput('item', '新規', 'm.glb', 't.png');
      f.setRule({ op: 'putItem', kind: 'outcomeUnknown', times: 1, afterCommit: true });
      await expectKind(f.putItem(null, item, null, '新規', op), 'outcomeUnknown');
      const state = await f.queryOperation(op);
      expect(state.state).toBe('done');
      if (state.state !== 'done') return;
      const again = await f.putItem(null, item, null, '新規', op);
      const list = await f.listLibrary();
      expect(again).toEqual({ id: state.id, version: state.version, catalogVersion: list.catalogVersion, categoryCreated: true });
      expect(list.items).toHaveLength(1);
      expect(list.categories.filter((c) => c === '新規')).toHaveLength(1);
    });

    test('UT-1204 準備の確定の応答を失ったら照会は準備のままで、同じ段のやり直しで 1 件だけ成り立つ', async () => {
      const f = h.faulty;
      const op = newOp();
      const first = bytes(3000, 1);
      const second = bytes(3000, 2);
      const writer = await f.prepare(op, placements(S1), 'model', 'm.glb', first.length);
      await writer.write(0, first);
      f.setRule({ op: 'finish', kind: 'outcomeUnknown', times: 1, afterCommit: true });
      await expectKind(writer.finish(), 'outcomeUnknown');
      expect(await f.queryOperation(op)).toEqual({ state: 'prepared' });
      expect(await writeAll(f, op, placements(S1), 'model', 'm.glb', second)).toBeNull();
      const put = await f.putPlacement(S1, null, placementInput('retry'), null, op);
      expect(same(await readAll(f, modelRef(S1, put.id, 'm.glb')), second)).toBe(true);
      expect((await f.listPlacements(S1)).records).toHaveLength(1);
    });

    test('UT-1205 同じ offset の塊の再送は冪等', async () => {
      const s = h.storage;
      const op = newOp();
      const data = bytes(3 * MIB, 5);
      const writer = await s.prepare(op, placements(S1), 'model', 'm.glb', data.length);
      await writer.write(0, data.subarray(0, MIB));
      await writer.write(0, data.subarray(0, MIB));
      await writer.write(MIB, data.subarray(MIB, 3 * MIB));
      await writer.finish();
      const put = await s.putPlacement(S1, null, placementInput('idem'), null, op);
      const read = await readAll(s, modelRef(S1, put.id, 'm.glb'));
      expect(read.length).toBe(3 * MIB);
      expect(same(read, data)).toBe(true);
    });

    test('UT-1206 照会は none・prepared・done を返し、取りやめで none に戻る', async () => {
      const s = h.storage;
      expect(await s.queryOperation(newOp())).toEqual({ state: 'none' });
      const op = newOp();
      await writeAll(s, op, placements(S1), 'model', 'm.glb', bytes(100));
      expect(await s.queryOperation(op)).toEqual({ state: 'prepared' });
      const put = await s.putPlacement(S1, null, placementInput('q'), null, op);
      expect(await s.queryOperation(op)).toEqual({ state: 'done', id: put.id, version: put.version });
      const other = newOp();
      await writeAll(s, other, placements(S1), 'model', 'm.glb', bytes(100));
      await s.abortOperation(other);
      expect(await s.queryOperation(other)).toEqual({ state: 'none' });
      await s.abortOperation(op);
      expect(await s.queryOperation(op)).toEqual({ state: 'done', id: put.id, version: put.version });
      await expect(s.abortOperation(newOp())).resolves.toBeUndefined();
    });

    test('UT-1207 操作の結果は 24 時間覚え、過ぎた後の回収で忘れる', async () => {
      const s = h.storage;
      const a = await place(s, S1, 'a');
      clock.advance(DAY);
      await s.recover();
      expect(await s.queryOperation(a.op)).toEqual({ state: 'done', id: a.id, version: a.version });
      expect((await s.putPlacement(S1, null, placementInput('a'), null, a.op)).id).toBe(a.id);
      const b = await place(s, S1, 'b');
      clock.advance(DAY + 1);
      await s.recover();
      expect(await s.queryOperation(b.op)).toEqual({ state: 'none' });
    });

    test('UT-1208 同じ版の 2 回の保存: 段 A は 2 回目が conflict で上書きしない', async () => {
      const s = h.storage;
      const r = await place(s, S1, 'base');
      const v = (await s.getPlacement(S1, r.id)).version;
      const settled = await Promise.allSettled([
        s.putPlacement(S1, r.id, placementInput('X'), v, null),
        s.putPlacement(S1, r.id, placementInput('Y'), v, null),
      ]);
      const ok = settled.flatMap((x, i) => (x.status === 'fulfilled' ? [{ title: i === 0 ? 'X' : 'Y', ...x.value }] : []));
      const now = await s.getPlacement(S1, r.id);
      if (config.guarantee === 'A') {
        expect(ok).toHaveLength(1);
        const rejected = settled.find((x) => x.status === 'rejected');
        if (rejected?.status === 'rejected') await expectKind(Promise.reject(rejected.reason), 'conflict');
        expect(now.content.title).toBe(ok[0]?.title);
        expect(now.version).toBe(ok[0]?.version);
      } else {
        // 段 B は読み比べと書き込みの間に他者の保存が入りうる(要件 §7.2 の例外)。
        expect(ok.map((o) => o.title)).toContain(now.content.title);
      }
      const v2 = now.version;
      const first = await s.putPlacement(S1, r.id, placementInput('X2'), v2, null);
      await expectKind(s.putPlacement(S1, r.id, placementInput('Y2'), v2, null), 'conflict');
      const after = await s.getPlacement(S1, r.id);
      expect(after.content.title).toBe('X2');
      expect(after.version).toBe(first.version);
    });

    test('UT-1209 段 B では読み比べと書き込みの間の他者の保存を上書きし、読み直しで違いが見つかる', async () => {
      const f = h.faulty;
      const r = await place(f, S1, 'base');
      const v = (await f.getPlacement(S1, r.id)).version;
      if (config.guarantee === 'B') {
        let y: { id: RecordId; version: Version } | null = null;
        f.interleave('putPlacement', async () => {
          y = await f.putPlacement(S1, r.id, placementInput('Y'), v, null);
        });
        const x = await f.putPlacement(S1, r.id, placementInput('X'), v, null);
        expect(x.id).toBe(r.id);
        expect(y).not.toBeNull();
        const now = (await f.getPlacement(S1, r.id)).content.title;
        expect(['X', 'Y']).toContain(now);
        expect([now !== 'X', now !== 'Y'].filter(Boolean)).toHaveLength(1);
      } else {
        // 段 A は読み比べと書き込みを分けないので割り込めない。後の保存は conflict。
        await f.putPlacement(S1, r.id, placementInput('X'), v, null);
        await expectKind(f.putPlacement(S1, r.id, placementInput('Y'), v, null), 'conflict');
        expect((await f.getPlacement(S1, r.id)).content.title).toBe('X');
      }
    });

    test('UT-1210 目録の別のアイテムの同時の保存は両方成り立ち、他のアイテムの版を変えない', async () => {
      const s = h.storage;
      await s.addCategory('C');
      const p = await s.putItem(null, itemInput('P', 'C', 'p.glb'), null, null, null);
      const q = await s.putItem(null, itemInput('Q', 'C', 'q.glb'), null, null, null);
      const before = await s.listLibrary();
      await Promise.all([
        s.putItem(p.id, itemInput('P2', 'C', 'p.glb'), p.version, null, null),
        s.putItem(q.id, itemInput('Q2', 'C', 'q.glb'), q.version, null, null),
      ]);
      const mid = await s.listLibrary();
      expect(mid.items.map((i) => i.content.title).sort()).toEqual(['P2', 'Q2']);
      expect(mid.catalogVersion).not.toBe(before.catalogVersion);
      const p2 = mid.items.find((i) => i.id === p.id);
      const q2 = mid.items.find((i) => i.id === q.id);
      await s.putItem(p.id, itemInput('P3', 'C', 'p.glb'), p2?.version as Version, null, null);
      const after = await s.listLibrary();
      expect(after.items.find((i) => i.id === q.id)?.version).toBe(q2?.version);
      expect(after.items.find((i) => i.id === p.id)?.content.title).toBe('P3');
    });

    test('UT-1211 同じアイテムの同じ版の 2 回の保存は 2 回目が conflict', async () => {
      const s = h.storage;
      await s.addCategory('C');
      const p = await s.putItem(null, itemInput('P', 'C'), null, null, null);
      await s.putItem(p.id, itemInput('P1', 'C'), p.version, null, null);
      await expectKind(s.putItem(p.id, itemInput('P2', 'C'), p.version, null, null), 'conflict');
      expect((await s.listLibrary()).items.find((i) => i.id === p.id)?.content.title).toBe('P1');
    });

    test('UT-1212 削除は読んだ版を確かめ、古い版では消さない', async () => {
      const s = h.storage;
      const r = await place(s, S1, 'r');
      const updated = await s.putPlacement(S1, r.id, placementInput('r2'), r.version, null);
      await expectKind(s.removePlacement(S1, r.id, r.version), 'conflict');
      expect((await s.getPlacement(S1, r.id)).content.title).toBe('r2');
      expect(await s.removePlacement(S1, r.id, updated.version)).toEqual({ filesLeft: false });
      await expectKind(s.getPlacement(S1, r.id), 'notFound');
      await expectKind(s.statFile(modelRef(S1, r.id, 'm.glb')), 'notFound');

      const item = await addItem(s, 'i', 'C', { create: true });
      const edited = await s.putItem(item.id, itemInput('i2', 'C'), item.version, null, null);
      await expectKind(s.removeItem(item.id, item.version), 'conflict');
      expect((await s.listLibrary()).items).toHaveLength(1);
      expect(await s.removeItem(item.id, edited.version)).toEqual({ filesLeft: false });
      expect((await s.listLibrary()).items).toHaveLength(0);
      await expectKind(s.statFile(libRef(item.id, 'm.glb')), 'notFound');
    });

    test('UT-1213 準備の途中の reauthResumable の後、startAuth して同じ操作 ID で続けて公開できる', async () => {
      const f = h.faulty;
      const op = newOp();
      const data = bytes(32 * MIB, 11);
      const writer = await f.prepare(op, placements(S1), 'model', 'm.glb', data.length);
      await writer.write(0, data.subarray(0, 16 * MIB));
      f.setRule({ op: 'write', kind: 'reauthResumable', times: 1 });
      await expectKind(writer.write(16 * MIB, data.subarray(16 * MIB)), 'reauthResumable');
      await f.startAuth();
      expect(await f.queryOperation(op)).toEqual({ state: 'prepared' });
      await writer.write(16 * MIB, data.subarray(16 * MIB));
      await writer.finish();
      const put = await f.putPlacement(S1, null, placementInput('auth'), null, op);
      expect(same(await readAll(f, modelRef(S1, put.id, 'm.glb')), data)).toBe(true);
    });

    test('UT-1214 知らせを落としても、全件の照合の知らせの後の一覧で他者の変更が見える', async () => {
      const f = h.faulty;
      const r = await place(f, S1, 'before');
      const events: StorageChange[] = [];
      const stop = f.watch(S1, (c) => events.push(c));
      f.dropChanges(1000);
      const current = await f.getPlacement(S1, r.id);
      await f.external().writePlacement(S1, { ...current.content, title: 'outside' });
      await h.settle();
      expect(events).toEqual([]);
      f.dropChanges(0);
      f.resync();
      expect(events[0]).toMatchObject({ area: 'placements', ids: null });
      const list = await f.listPlacements(S1);
      const now = list.records.find((x) => x.id === r.id);
      expect(now?.content.title).toBe('outside');
      expect(now?.version).not.toBe(current.version);
      stop();
    });

    test('UT-1215 自分の書き込みは知らせず、他者の書き込みは範囲と ID を付けて知らせる', async () => {
      const s = h.storage;
      const ext = h.faulty.external();
      const r = await place(s, S1, 'r');
      const s2 = await place(s, S2, 's2');
      const placementsEvents: StorageChange[] = [];
      const libraryEvents: StorageChange[] = [];
      const stopP = s.watch(S1, (c) => placementsEvents.push(c));
      const stopL = s.watch('library', (c) => libraryEvents.push(c));
      await h.settle();
      placementsEvents.length = 0;
      libraryEvents.length = 0;
      // a. 自分の書き込み
      await place(s, S1, 'mine');
      await h.settle();
      expect(placementsEvents).toEqual([]);
      // b. 外の書き手が S1 を変える
      const current = await s.getPlacement(S1, r.id);
      await ext.writePlacement(S1, { ...current.content, title: 'outside' });
      await h.settle();
      const hit = placementsEvents.find((e) => e.area === 'placements' && e.ids !== null && e.ids.includes(r.id));
      expect(hit).toMatchObject({ area: 'placements', scope: { instanceUrl: S1.instanceUrl, siteId: S1.siteId } });
      // c. 外の書き手が S2 を変える
      placementsEvents.length = 0;
      const other = await s.getPlacement(S2, s2.id);
      await ext.writePlacement(S2, { ...other.content, title: 'outside2' });
      await h.settle();
      expect(placementsEvents).toEqual([]);
      // d. 外の書き手が目録を変える
      await ext.writeCatalog((c) => {
        c.categories.push('外');
      });
      await h.settle();
      expect(libraryEvents.some((e) => e.area === 'library')).toBe(true);
      // e. 止めた後
      stopP();
      stopL();
      placementsEvents.length = 0;
      libraryEvents.length = 0;
      await ext.writePlacement(S1, { ...current.content, title: 'after-stop' });
      await h.settle();
      expect(placementsEvents).toEqual([]);
      expect(libraryEvents).toEqual([]);
    });

    test('UT-1216 回収は古い準備と参照されない置き場を消し、新しいものを残し、移しの途中を前へ進める', async () => {
      const f = h.faulty;
      const ext = f.external();
      // a・c: 25 時間前
      const opA = newOp();
      await writeAll(f, opA, placements(S1), 'model', 'a.glb', bytes(100));
      const orphanC = randomUUID() as RecordId;
      await ext.writeFile(modelRef(S1, orphanC, 'c.glb'), bytes(100));
      clock.advance(DAY);
      // b・d・e: 1 時間前
      const opB = newOp();
      await writeAll(f, opB, placements(S1), 'model', 'b.glb', bytes(100));
      const orphanD = randomUUID() as RecordId;
      await ext.writeFile(modelRef(S1, orphanD, 'd.glb'), bytes(100));
      const e = await place(f, S1, 'e', { model: 'old.glb' });
      const opE = newOp();
      const fresh = bytes(200, 4);
      await writeAll(f, opE, placements(S1), 'model', 'new.glb', fresh);
      f.setRule({ op: 'move', kind: 'outcomeUnknown' });
      await expect(f.putPlacement(S1, e.id, placementInput('e2', 'new.glb'), e.version, opE)).rejects.toBeDefined();
      f.setRule(null);
      clock.advance(HOUR);
      const result = await f.recover();
      expect(result).toEqual({ removed: 2, completed: 1 });
      expect(await f.queryOperation(opA)).toEqual({ state: 'none' });
      expect(await f.queryOperation(opB)).toEqual({ state: 'prepared' });
      await expectKind(f.statFile(modelRef(S1, orphanC, 'c.glb')), 'notFound');
      expect((await f.statFile(modelRef(S1, orphanD, 'd.glb'))).size).toBe(100);
      const state = await f.queryOperation(opE);
      expect(state.state).toBe('done');
      expect((await f.getPlacement(S1, e.id)).content.title).toBe('e2');
      expect(same(await readAll(f, modelRef(S1, e.id, 'new.glb')), fresh)).toBe(true);
      await expectKind(f.statFile(modelRef(S1, e.id, 'old.glb')), 'notFound');
    });

    test('UT-1217 準備へ写すは進みを知らせ、取り消しで aborted になって書きかけを残さない', async () => {
      const s = h.storage;
      const data = bytes(40 * MIB, 13);
      const item = await addItem(s, 'big', 'C', { model: 'big.glb', data, create: true });
      const from = libRef(item.id, 'big.glb');
      // a. 最後まで写して公開する
      const op = newOp();
      const progress: [number, number][] = [];
      await s.prepareCopy(op, from, 'model', 'big.glb', (done, total) => progress.push([done, total]), new AbortController().signal);
      expect(progress.length).toBeGreaterThan(0);
      for (let i = 1; i < progress.length; i += 1) expect(progress[i]?.[0]).toBeGreaterThanOrEqual(progress[i - 1]?.[0] ?? 0);
      expect(progress.at(-1)).toEqual([data.length, data.length]);
      const put = await s.putPlacement(S1, null, placementInput('copied', 'big.glb'), null, op);
      expect(same(await readAll(s, modelRef(S1, put.id, 'big.glb')), data)).toBe(true);
      // b. 進みの 2 回目で取り消す
      const op2 = newOp();
      const controller = new AbortController();
      let calls = 0;
      await expectKind(
        s.prepareCopy(op2, from, 'model', 'big.glb', () => {
          calls += 1;
          if (calls === 2) controller.abort();
        }, controller.signal),
        'aborted',
      );
      expect(['none', 'prepared']).toContain((await s.queryOperation(op2)).state);
      const put2 = await s.putPlacement(S1, null, placementInput('partial', 'big.glb'), null, op2);
      await expectKind(s.statFile(modelRef(S1, put2.id, 'big.glb')), 'notFound');
    }, 120_000);

    test('UT-1218 読む途中で版が変わったら conflict で、継ぎ合わせない', async () => {
      const s = h.storage;
      const first = bytes(20 * MIB, 21);
      const r = await place(s, S1, 'r', { data: first });
      const ref = modelRef(S1, r.id, 'm.glb');
      const stat = await s.statFile(ref);
      expect(same(await s.readFile(ref, 0, 16 * MIB, stat.version), first.subarray(0, 16 * MIB))).toBe(true);
      const op = newOp();
      const second = bytes(20 * MIB, 22);
      await writeAll(s, op, placements(S1), 'model', 'm.glb', second);
      await s.putPlacement(S1, r.id, placementInput('r2'), r.version, op);
      await expectKind(s.readFile(ref, 16 * MIB, 4 * MIB, stat.version), 'conflict');
      const now = await s.statFile(ref);
      const head = await s.readFile(ref, 0, 16 * MIB, now.version);
      const tail = await s.readFile(ref, 16 * MIB, 4 * MIB, now.version);
      const joined = new Uint8Array(20 * MIB);
      joined.set(head, 0);
      joined.set(tail, 16 * MIB);
      expect(same(joined, second)).toBe(true);
    });

    test('UT-1219 変換結果の書き込みは条件を確かめ、finish が版を返す', async () => {
      const s = h.storage;
      const r = await place(s, S1, 'r', { model: 'm.step' });
      const ref = modelRef(S1, r.id, 'm.json');
      const write = async (data: Uint8Array, condition: Parameters<StorageProvider['writeConverted']>[2]): Promise<Version | null> => {
        const writer = await s.writeConverted(ref, data.length, condition);
        await writer.write(0, data);
        return writer.finish();
      };
      // a. 無いときに absent
      const a = bytes(500, 1);
      const va = await write(a, { kind: 'absent' });
      expect(va).not.toBeNull();
      expect((await s.statFile(ref)).version).toBe(va);
      expect(same(await readAll(s, ref), a)).toBe(true);
      // b. 有るときに absent
      await expectKind(() => write(bytes(500, 2), { kind: 'absent' }), 'conflict');
      expect(same(await readAll(s, ref), a)).toBe(true);
      // d. 今の版で match
      const d = bytes(600, 4);
      const vd = await write(d, { kind: 'match', version: va as Version });
      expect(vd).not.toBeNull();
      expect(same(await readAll(s, ref), d)).toBe(true);
      // c. 古い版で match
      await expectKind(() => write(bytes(500, 3), { kind: 'match', version: va as Version }), 'conflict');
      expect(same(await readAll(s, ref), d)).toBe(true);
    });

    test('UT-1220 更新の公開は参照されなくなった旧ファイルとその変換結果を消す', async () => {
      const s = h.storage;
      const writeJson = async (ref: FileRef): Promise<void> => {
        const writer = await s.writeConverted(ref, 10, { kind: 'absent' });
        await writer.write(0, bytes(10));
        await writer.finish();
      };
      const r = await place(s, S1, 'r', { model: 'a.step' });
      await writeJson(modelRef(S1, r.id, 'a.json'));
      const op = newOp();
      await writeAll(s, op, placements(S1), 'model', 'b.glb', bytes(300));
      await s.putPlacement(S1, r.id, placementInput('r2', 'b.glb'), r.version, op);
      expect((await s.statFile(modelRef(S1, r.id, 'b.glb'))).size).toBe(300);
      await expectKind(s.statFile(modelRef(S1, r.id, 'a.step')), 'notFound');
      await expectKind(s.statFile(modelRef(S1, r.id, 'a.json')), 'notFound');

      const item = await addItem(s, 'i', 'C', { model: 'a.step', create: true });
      await writeJson(libRef(item.id, 'a.json'));
      const op2 = newOp();
      await writeAll(s, op2, LIBRARY, 'model', 'b.glb', bytes(300));
      await s.putItem(item.id, itemInput('i2', 'C', 'b.glb'), item.version, null, op2);
      expect((await s.statFile(libRef(item.id, 'b.glb'))).size).toBe(300);
      await expectKind(s.statFile(libRef(item.id, 'a.step')), 'notFound');
      await expectKind(s.statFile(libRef(item.id, 'a.json')), 'notFound');
    });

    test('UT-1221 記録を消したときに置き場が残れば filesLeft が真で、回収が後で消す', async () => {
      const f = h.faulty;
      const r = await place(f, S1, 'r', { icon: bytes(50) });
      f.setRule({ op: 'removeArea', kind: 'storageUnavailable' });
      expect(await f.removePlacement(S1, r.id, r.version)).toEqual({ filesLeft: true });
      f.setRule(null);
      await expectKind(f.getPlacement(S1, r.id), 'notFound');
      clock.advance(25 * HOUR);
      await f.recover();
      await expectKind(f.statFile(modelRef(S1, r.id, 'm.glb')), 'notFound');
      await expectKind(f.statFile(iconRef(S1, r.id)), 'notFound');
    });

    test('UT-1222 カテゴリの追加・名前の変更・削除の結果', async () => {
      const f = h.faulty;
      await f.addCategory('A');
      // a. 既存の名前を追加
      await expectKind(f.addCategory('A'), 'conflict');
      // b. アイテム 2 件のカテゴリ A を B へ
      const x = await f.putItem(null, itemInput('x', 'A'), null, null, null);
      const y = await f.putItem(null, itemInput('y', 'A'), null, null, null);
      await f.renameCategory('A', 'B');
      let list = await f.listLibrary();
      expect(list.items.filter((i) => i.id === x.id || i.id === y.id).map((i) => i.content.categoryName)).toEqual(['B', 'B']);
      expect(list.categories).not.toContain('A');
      expect(list.categories).toContain('B');
      // c. 既にある名前へ変える
      await f.addCategory('C');
      await expectKind(f.renameCategory('C', 'B'), 'conflict');
      // d. アイテムを含むカテゴリを消す
      await expectKind(f.removeCategory('B'), 'conflict');
      // e. 空のカテゴリを消す
      await f.addCategory('E');
      await f.removeCategory('E');
      expect((await f.listLibrary()).categories).not.toContain('E');
      // f. 既にあるカテゴリを作るアイテムの保存
      expect((await f.putItem(null, itemInput('f', 'B'), null, 'B', null)).categoryCreated).toBe(false);
      // g. 新しいカテゴリを作る保存の公開を conflict で失敗させる
      const op = newOp();
      await writeAll(f, op, LIBRARY, 'model', 'g.glb', bytes(100));
      f.setRule({ op: 'putItem', kind: 'conflict', times: 1 });
      await expectKind(f.putItem(null, itemInput('g', 'G', 'g.glb'), null, 'G', op), 'conflict');
      list = await f.listLibrary();
      expect(list.categories).not.toContain('G');
      expect(list.items.map((i) => i.content.title)).not.toContain('g');
    });

    test('UT-1223 1 ファイルの上限を超える準備は noSpace', async () => {
      const s = h.storage;
      const { maxFileBytes } = await s.status();
      const writer = await s.prepare(newOp(), placements(S1), 'model', 'big.glb', maxFileBytes);
      await writer.abort();
      await expectKind(s.prepare(newOp(), placements(S1), 'model', 'big.glb', maxFileBytes + 1), 'noSpace');
    });

    test('UT-1224 見つからない ID とファイルは notFound', async () => {
      const s = h.storage;
      const r = await place(s, S1, 'r');
      const missing = randomUUID() as RecordId;
      expect(s.isRecordId(missing)).toBe(true);
      await expectKind(s.getPlacement(S1, missing), 'notFound');
      await expectKind(s.putPlacement(S1, missing, placementInput('x'), r.version, null), 'notFound');
      await expectKind(s.statFile(modelRef(S1, r.id, 'none.glb')), 'notFound');
      await expectKind(s.readFile(modelRef(S1, r.id, 'none.glb'), 0, 10, r.version), 'notFound');
    });

    test('UT-1226 保存先が返す ID は isRecordId が真で、一覧の記録はどれも同じ範囲のもの', async () => {
      const s = h.storage;
      const a = await place(s, S1, 'a');
      const b = await place(s, S2, 'b');
      const item = await s.putItem(null, itemInput('i', 'C'), null, 'C', null);
      for (const id of [a.id, b.id, item.id]) expect(s.isRecordId(id)).toBe(true);
      const list = await s.listPlacements(S1);
      expect(list.records.map((r) => r.id)).toEqual([a.id]);
      expect(list.records.every((r) => r.content.siteId === S1.siteId)).toBe(true);
      expect(s.isRecordId('')).toBe(false);
    });

    // 束の最後に置く(それまでの失敗を集めて見る)。
    test('UT-1225 失敗は StorageError の種別だけを持ち、原文とパスを持たない', async () => {
      expect(failures.length).toBeGreaterThan(10);
      for (const e of failures) {
        expect(e).toBeInstanceOf(StorageError);
        const error = e as StorageError;
        expect(error.message).toBe(error.kind);
        expect(STORAGE_ERROR_KINDS).toContain(error.kind);
        const text = `${JSON.stringify(error)} ${String(error)} ${error.stack ?? ''} ${JSON.stringify(error.toResultError())}`;
        for (const marker of markers) expect(text).not.toContain(marker);
        expect(text).not.toMatch(/\bE(NOENT|ACCES|PERM|EXIST|NOTEMPTY|NOSPC|BUSY|ISDIR|NOTDIR|XDEV)\b/);
      }
    });
  });

  return () => count;
}

/** 束の外の書き手の変更を待つ(ローカルの 5 秒の照合)。偽の保存先は同期で知らせるので待たない。 */
export async function settleTimers(periodMs: number): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await vi.advanceTimersByTimeAsync(periodMs);
    await sleep(30);
  }
}

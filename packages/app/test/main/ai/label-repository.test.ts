// main/ai/label-repository.ts のラベルの記録の読み書き(詳細設計 §15.8.1・§15.8.4、機能設計 §14.10)。
// 保存先の口はメモリの保存先を失敗の包み(FaultyStorage)で包み、操作ごとに失敗を差し込む。ローカルの保存先でも置き換えの順を 1 本通す。
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { LabelRepository, POINTS_FILE_NAME, zlibZip } from '../../../src/main/ai/label-repository.ts';
import { FaultyStorage } from '../../../src/main/model3d/faulty-storage.ts';
import { LocalStorageProvider } from '../../../src/main/model3d/local-storage.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import type { PlacementScope, RecordId, StorageProvider } from '../../../src/main/model3d/storage-provider.ts';
import type { LabelSaveRequest } from '../../../src/shared/ai-api.ts';
import { encodeLabelPoints } from '../../../src/shared/label-codec.ts';
import { useTmp } from '../helpers.ts';

const tmp = useTmp();
const A: PlacementScope = { instanceUrl: 'https://a.example.com', siteId: 1 };
const A2: PlacementScope = { instanceUrl: 'https://a.example.com', siteId: 2 };
const B: PlacementScope = { instanceUrl: 'https://b.example.com', siteId: 1 };

type Body = LabelSaveRequest['record'];
const body = (over: Partial<Body> = {}): Body => ({
  schemaVersion: 1,
  name: 'A',
  color: 0,
  createdAt: '2026-11-03T10:00:00.000Z',
  method: 'word',
  prompt: 'pipe',
  samPrompt: 'pipe',
  models: [{ id: 'facebook/sam3.1', revision: 'abc' }],
  tier: 2,
  precision: 'fp16',
  form: 'native',
  conditions: { radius: 15, ratio: 0.5, threshold: 0.5 },
  panoramas: [{ imageId: 10, radius: 15 }],
  skipped: { panoNetwork: 1 },
  datasets: { '3': { metadataSha256: 'a'.repeat(64), hierarchySha256: 'b'.repeat(64), octreeLength: 100 }, '4': null },
  pointCount: 3,
  bounds: { min: [0, 0, 0], max: [1, 2, 3] },
  ...over,
});
const pointsOf = (count = 3): Promise<Uint8Array> => encodeLabelPoints([{ dataset: 3, nodes: [{ name: 'r0', indices: Uint32Array.from({ length: count }, (_, i) => i * 2) }] }], zlibZip);

function setup() {
  const inner = new MemoryStorageProvider({ guarantee: 'A' });
  const storage = new FaultyStorage(inner);
  return { inner, storage, repo: new LabelRepository(storage) };
}
async function saveOk(repo: LabelRepository, scope: PlacementScope, over: Partial<Body> = {}, replaceId: string | null = null): Promise<string> {
  const result = await repo.save(scope, { record: body(over), points: await pointsOf(over.pointCount ?? 3), replaceId });
  if (!result.ok) throw new Error(`save failed: ${result.error.kind}`);
  return result.value.id;
}
/** 保存先の操作の順を控える(実物のメソッドを見張るだけで、口を生やさない)。 */
function recordOps(storage: StorageProvider): string[] {
  const ops: string[] = [];
  for (const name of ['writeLabelFile', 'putLabel', 'removeLabel'] as const) {
    const original = storage[name].bind(storage) as (...args: unknown[]) => Promise<void>;
    vi.spyOn(storage, name).mockImplementation(async (...args: unknown[]) => {
      ops.push(`${name}:${String(args[1])}`);
      return original(...args);
    });
  }
  return ops;
}

describe('label-repository', () => {
  it('UT-1760 置き換えは 新しいファイル → 新しい記録 → 古い記録の削除 の順', async () => {
    const { storage, repo } = setup();
    const old = await saveOk(repo, A);
    const ops = recordOps(storage);
    const id = await saveOk(repo, A, { createdAt: '2026-11-03T11:00:00.000Z' }, old);
    expect(ops).toEqual([`writeLabelFile:${id}`, `putLabel:${id}`, `removeLabel:${old}`]);
    const list = await repo.list(A);
    expect(list.ok && list.value.map((r) => [r.id, r.name, r.readable])).toEqual([[id, 'A', true]]);
  });

  it('UT-1760 ローカルの保存先でも同じ順で置き換わり、読み込みが点の指しを返す', async () => {
    const local = await LocalStorageProvider.create({ root: join(tmp(), 'model3d'), statfs: async () => ({ bavail: 1024 ** 3, bsize: 4096 }) });
    const repo = new LabelRepository(local);
    const old = await saveOk(repo, A);
    const id = await saveOk(repo, A, { createdAt: '2026-11-03T11:00:00.000Z' }, old);
    const list = await repo.list(A);
    expect(list.ok && list.value.map((r) => r.id)).toEqual([id]);
    const loaded = await repo.load(A, id);
    expect(loaded.ok && [...loaded.value]).toEqual([...(await pointsOf())]);
    expect((await repo.removeInstance(A.instanceUrl)).ok).toBe(true);
    expect(await repo.list(A)).toEqual({ ok: true, value: [] });
    await local.dispose();
  });

  describe('UT-1761 新しい側で失敗したら書いた分を消して古い記録に触れず、古い記録を消せなければ superseded', () => {
    for (const op of ['writeLabelFile', 'putLabel'] as const) {
      it(`${op === 'writeLabelFile' ? 'a. ファイルの書く' : 'b. 新しい記録の保存'}が失敗`, async () => {
        const { inner, storage, repo } = setup();
        const old = await saveOk(repo, A);
        storage.setRule({ op, kind: 'noSpace', times: 1, afterCommit: op === 'writeLabelFile' });
        const result = await repo.save(A, { record: body({ createdAt: '2026-11-03T11:00:00.000Z' }), points: await pointsOf(), replaceId: old });
        expect(result).toEqual({ ok: false, error: { kind: 'noSpace' } });
        const raw = await inner.listLabels(A);
        expect(raw.records.map((r) => r.id)).toEqual([old]);
        expect(raw.records[0]!.files.map((f) => f.name)).toEqual([POINTS_FILE_NAME]);
        expect((raw.records[0]!.content as { superseded?: boolean }).superseded).toBeUndefined();
      });
    }
    it('c. old の削除が失敗', async () => {
      const { inner, storage, repo } = setup();
      const old = await saveOk(repo, A);
      storage.setRule({ op: 'removeLabel', kind: 'storageUnavailable', times: 1 });
      const result = await repo.save(A, { record: body({ createdAt: '2026-11-03T11:00:00.000Z' }), points: await pointsOf(), replaceId: old });
      expect(result.ok).toBe(true);
      const oldRaw = (await inner.getLabel(A, old as RecordId)).content as { superseded?: boolean };
      expect(oldRaw.superseded).toBe(true);
      const list = await repo.list(A);
      expect(list.ok && list.value.map((r) => r.id)).toEqual([result.ok ? result.value.id : '']);
      // 一覧のときに superseded の記録は消える。
      expect((await inner.listLabels(A)).records).toHaveLength(1);
    });
  });

  describe('UT-1762 一覧のときに superseded の記録と、同じ名前の古いほうを消す', () => {
    it('a. superseded の記録 1 件と通常 1 件', async () => {
      const { inner, repo } = setup();
      const keep = await saveOk(repo, A, { name: 'keep' });
      const gone = await saveOk(repo, A, { name: 'gone' });
      const raw = (await inner.getLabel(A, gone as RecordId)).content as Record<string, unknown>;
      await inner.putLabel(A, gone as RecordId, { ...raw, superseded: true });
      const list = await repo.list(A);
      expect(list.ok && list.value.map((r) => r.id)).toEqual([keep]);
      expect((await inner.listLabels(A)).records.map((r) => r.id)).toEqual([keep]);
    });
    it('b. superseded を書けずに同じ名前の記録が 2 件', async () => {
      const { inner, repo } = setup();
      const older = await saveOk(repo, A, { name: 'X', createdAt: '2026-11-03T09:00:00.000Z' });
      // 同じ名前は保存で弾くので、保存先へ直接置く。
      const newer = inner.newLabelId();
      const raw = (await inner.getLabel(A, older as RecordId)).content as Record<string, unknown>;
      await inner.writeLabelFile(A, newer, POINTS_FILE_NAME, await inner.readLabelFile(A, older as RecordId, POINTS_FILE_NAME));
      await inner.putLabel(A, newer, { ...raw, createdAt: '2026-11-03T12:00:00.000Z' });
      const list = await repo.list(A);
      expect(list.ok && list.value.map((r) => r.id)).toEqual([newer]);
      expect((await inner.listLabels(A)).records.map((r) => r.id)).toEqual([newer]);
    });
  });

  it('UT-1763 読めない記録は一覧に読めないとして出し、削除だけを受ける', async () => {
    const { inner, repo } = setup();
    const base = await saveOk(repo, A, { name: 'base' });
    const raw = (await inner.getLabel(A, base as RecordId)).content as Record<string, unknown>;
    const points = await inner.readLabelFile(A, base as RecordId, POINTS_FILE_NAME);
    await repo.remove(A, base);
    const plant = async (content: unknown, withFile: boolean): Promise<RecordId> => {
      const id = inner.newLabelId();
      if (withFile) await inner.writeLabelFile(A, id, POINTS_FILE_NAME, points);
      await inner.putLabel(A, id, content);
      return id;
    };
    const ids = {
      schema: await plant({ ...raw, name: 'a', schemaVersion: 2, createdAt: '2026-11-03T01:00:00.000Z' }, true),
      shape: await plant({ ...raw, name: 5, createdAt: '2026-11-03T02:00:00.000Z' }, true),
      pointsMissing: await plant({ ...raw, name: 'c', createdAt: '2026-11-03T03:00:00.000Z' }, false),
    };
    const list = await repo.list(A);
    expect(list.ok && list.value.map((r) => [r.id, r.readable, r.reason])).toEqual([
      [ids.schema, false, 'schema'],
      [ids.shape, false, 'shape'],
      [ids.pointsMissing, false, 'pointsMissing'],
    ]);
    for (const id of Object.values(ids)) {
      expect(await repo.load(A, id)).toEqual({ ok: false, error: { kind: 'corrupt' } });
      expect(await repo.rename(A, id, 'new name')).toEqual({ ok: false, error: { kind: 'corrupt' } });
      expect(await repo.remove(A, id)).toEqual({ ok: true, value: undefined });
    }
    expect(await repo.list(A)).toEqual({ ok: true, value: [] });
  });

  it('UT-1764 記録の検証と同じ名前', async () => {
    const { repo } = setup();
    const save = async (over: Partial<Body>) => repo.save(A, { record: body(over), points: await pointsOf(), replaceId: null });
    expect((await save({ name: 'あ'.repeat(64), color: 0 })).ok).toBe(true);
    expect((await save({ name: 'b', color: 11 })).ok).toBe(true);
    expect(await save({ name: 'あ'.repeat(65) })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await save({ name: 'c', color: 12 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await save({ name: 'c', color: -1 })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await save({ name: 'b' })).toEqual({ ok: false, error: { kind: 'duplicate' } });
    const c = await save({ name: 'c' });
    const cid = c.ok ? c.value.id : '';
    expect(await repo.rename(A, cid, ' b ')).toEqual({ ok: false, error: { kind: 'duplicate' } });
    expect(await repo.rename(A, cid, 'c')).toEqual({ ok: true, value: undefined });
    expect(await repo.rename(A, cid, '   ')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
    expect(await repo.rename(A, cid, ' d ')).toEqual({ ok: true, value: undefined });
    const list = await repo.list(A);
    expect(list.ok && list.value.find((r) => r.id === cid)?.name).toBe('d');
  });

  it('UT-1765 インスタンスの削除でその範囲のラベルを全部消す', async () => {
    const { inner, repo } = setup();
    const a1 = await saveOk(repo, A);
    const a2 = await saveOk(repo, A2);
    const b1 = await saveOk(repo, B);
    expect((await repo.removeInstance(A.instanceUrl)).ok).toBe(true);
    expect(await repo.list(A)).toEqual({ ok: true, value: [] });
    expect(await repo.list(A2)).toEqual({ ok: true, value: [] });
    await expect(inner.readLabelFile(A, a1 as RecordId, POINTS_FILE_NAME)).rejects.toMatchObject({ kind: 'notFound' });
    await expect(inner.readLabelFile(A2, a2 as RecordId, POINTS_FILE_NAME)).rejects.toMatchObject({ kind: 'notFound' });
    const listB = await repo.list(B);
    expect(listB.ok && listB.value.map((r) => r.id)).toEqual([b1]);
    expect((await repo.load(B, b1)).ok).toBe(true);
  });

  describe('UT-W953 label-repository の分岐', () => {
    it('保存先の各操作の失敗は Result で返し、例外を外へ出さない', async () => {
      const { storage, repo } = setup();
      const id = await saveOk(repo, A);
      for (const [op, call] of [
        ['listLabels', () => repo.list(A)],
        ['getLabel', () => repo.load(A, id)],
        ['readLabelFile', () => repo.load(A, id)],
        ['putLabel', () => repo.rename(A, id, 'Z')],
        ['removeLabel', () => repo.remove(A, id)],
        ['removeLabelInstance', () => repo.removeInstance(A.instanceUrl)],
        ['listLabels', async () => repo.save(A, { record: body({ name: 'Q' }), points: await pointsOf(), replaceId: null })],
      ] as const) {
        storage.setRule({ op, kind: 'network', times: 1 });
        expect(await call()).toEqual({ ok: false, error: { kind: 'network' } });
      }
    });
    it('形の誤り・壊れた点の指し・無い置き換え・中身の食い違い', async () => {
      const { inner, repo } = setup();
      const id = await saveOk(repo, A);
      const points = await pointsOf();
      expect(await repo.load(A, 'not-an-id')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.remove(A, 'not-an-id')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.save(A, { record: body({ name: 'P', pointCount: 4 }), points, replaceId: null })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.save(A, { record: body({ name: 'P' }), points: points.subarray(0, 5), replaceId: null })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.save(A, { record: body({ name: 'P' }), points, replaceId: 'bad' })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.save(A, { record: body({ name: 'P' }), points, replaceId: inner.newLabelId() })).toEqual({ ok: false, error: { kind: 'notFound' } });
      expect(await repo.save(A, { record: { ...body({ name: 'P' }), method: 'other' } as unknown as Body, points, replaceId: null })).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
      expect(await repo.load(A, inner.newLabelId())).toEqual({ ok: false, error: { kind: 'notFound' } });
      // 大きさが同じで中身の違うファイルは SHA-256 で読めないにする。
      const tampered = points.slice();
      tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 0xff;
      await inner.writeLabelFile(A, id as RecordId, POINTS_FILE_NAME, tampered);
      expect(await repo.load(A, id)).toEqual({ ok: false, error: { kind: 'corrupt' } });
    });
    it('予期しない例外は storageUnavailable に写す', async () => {
      const { storage, repo } = setup();
      vi.spyOn(storage, 'listLabels').mockRejectedValue(new Error('boom'));
      expect(await repo.list(A)).toEqual({ ok: false, error: { kind: 'storageUnavailable' } });
    });
  });
});

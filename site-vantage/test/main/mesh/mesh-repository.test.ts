// mesh-repository.ts(詳細設計 §17.4.5・§17.2.4)。メモリの保存先と失敗の差し込みで確かめる。
import { describe, expect, it, vi } from 'vitest';
import { FaultyStorage } from '../../../src/main/model3d/faulty-storage.ts';
import { MemoryStorageProvider } from '../../../src/main/model3d/memory-storage.ts';
import { StorageError, type FileWriter, type PlacementScope, type RecordId, type StorageProvider } from '../../../src/main/model3d/storage-provider.ts';
import { type MeshArrays } from '../../../src/main/mesh/mesh-arrays.ts';
import { writeMeshGlb } from '../../../src/main/mesh/mesh-glb.ts';
import { MESH_IO_CHUNK, MeshRepository, decodeMarks, encodeMarks, type MeshSaveInput } from '../../../src/main/mesh/mesh-repository.ts';
import { BOX, cubeMesh, pointedRecord, recordBase, savedRecord } from './mesh-fixture.ts';
import { MemoryWorkFiles, buildWork } from '../mesh-tiled/tiled-files-fixture.ts';

const SCOPE: PlacementScope = { instanceUrl: 'https://ivion.example', siteId: 7 };
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const OP = '33333333-3333-4333-8333-333333333333';

function seqUuid(): () => string {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

function setup(over: { maxFileBytes?: number; wrap?: (s: StorageProvider) => StorageProvider } = {}) {
  const inner = new MemoryStorageProvider({ guarantee: 'A', ...(over.maxFileBytes === undefined ? {} : { maxFileBytes: over.maxFileBytes }) });
  const storage = over.wrap ? over.wrap(inner) : inner;
  const repo = new MeshRepository(storage, { uuid: seqUuid(), now: () => new Date('2026-11-03T12:00:00.000Z') });
  return { inner, storage, repo };
}

function saveInput(over: Partial<MeshSaveInput> = {}): MeshSaveInput & { work: MeshArrays[] } {
  const work: MeshArrays[] = [];
  return {
    name: '部屋A',
    overwrite: false,
    mesh: cubeMesh(),
    deleted: [],
    pointed: [],
    base: recordBase(),
    writeWork: async (m) => void work.push(m),
    ...over,
    work,
  };
}

async function putFiles(storage: StorageProvider, files: Record<string, Uint8Array>, content: unknown): Promise<RecordId> {
  const op = crypto.randomUUID();
  for (const [name, bytes] of Object.entries(files)) {
    const w = await storage.prepare(op, { kind: 'results', scope: SCOPE }, name === 'marks.bin' ? 'marks' : 'model', name, bytes.length);
    await w.write(0, bytes);
    await w.finish();
  }
  return (await storage.putResult(SCOPE, null, content, ['mesh.glb', 'marks.bin'], null, op)).id;
}

describe('mesh-repository', () => {
  it('UT-2076 印のファイル marks.bin の並びと、面の数が 4 の倍数でないときの詰め', () => {
    const marks = new Uint8Array([1, 2, 4, 8, 15]);
    const distances = new Float32Array([0.5, 1, 1.5, 2, 2.5]);
    const bytes = encodeMarks(marks, distances, [[0, 4], [2]]);
    const dv = new DataView(bytes.buffer);
    expect([...bytes.subarray(0, 4)]).toEqual([0x53, 0x56, 0x4d, 0x4b]);
    expect([dv.getUint32(4, true), dv.getUint32(8, true), dv.getUint32(12, true)]).toEqual([1, 5, 2]);
    expect([...bytes.subarray(16, 24)]).toEqual([1, 2, 4, 8, 15, 0, 0, 0]);
    expect([0, 1, 2, 3, 4].map((i) => dv.getFloat32(24 + 4 * i, true))).toEqual([0.5, 1, 1.5, 2, 2.5]);
    expect([44, 48, 52, 56, 60].map((at) => dv.getUint32(at, true))).toEqual([2, 0, 4, 1, 2]);
    expect(bytes.length).toBe(64);
    expect(decodeMarks(bytes)).toEqual({ marks, distances, pointed: [[0, 4], [2]] });
    // 長さの合わない・面の外を指すものは読まない。
    expect(decodeMarks(bytes.subarray(0, 63))).toBeNull();
    const bad = bytes.slice();
    new DataView(bad.buffer).setUint32(48, 9, true);
    expect(decodeMarks(bad)).toBeNull();
  });

  it('UT-2078 保存は compactMesh から GLB と印を作って結果の置き場の prepare に書き、putResult で成立させ、作業を作り直した結果に替える', async () => {
    const { storage, repo } = setup();
    const prepare = vi.spyOn(storage, 'prepare');
    const put = vi.spyOn(storage, 'putResult');
    const input = saveInput({ deleted: [3], pointed: [{ id: P1, faces: [3, 4] }], base: recordBase([pointedRecord(P1)]) });
    const r = await repo.save(SCOPE, input);
    expect(r.ok).toBe(true);
    if (!r.ok || r.value.state !== 'saved') throw new Error('not saved');
    const v = r.value;
    expect(typeof v.resultId).toBe('string');
    expect(typeof v.version).toBe('string');
    expect(v.mesh.faces.length / 3).toBe(11);
    expect(v.mesh.marks.length).toBe(11);
    expect(v.mesh.distances.length).toBe(11);
    expect(v.pointed).toEqual([{ id: P1, faces: [3] }]);
    expect(v.glb).toEqual(writeMeshGlb(v.mesh, BOX.size));
    expect(decodeMarks(v.marks)!.marks).toEqual(v.mesh.marks);
    const ops = new Set(prepare.mock.calls.map((c) => c[0]));
    expect(ops.size).toBe(1);
    expect(prepare.mock.calls.map((c) => [c[1], c[2], c[3]])).toEqual([
      [{ kind: 'results', scope: SCOPE }, 'model', 'mesh.glb'],
      [{ kind: 'results', scope: SCOPE }, 'marks', 'marks.bin'],
    ]);
    expect(put.mock.calls[0]![3]).toEqual(['mesh.glb', 'marks.bin']);
    expect(put.mock.calls[0]![5]).toBe([...ops][0]);
    expect(v.record.format).toBe('sv-mesh');
    expect(v.record.files).toEqual({ mesh: 'mesh.glb', marks: 'marks.bin', faces: 11, vertices: v.mesh.vertices.length / 3 });
    expect(v.record.stats.faces.manual).toBe(1);
    expect(v.record.stats.faces.current).toBe(11);
    expect(v.record.savedAt).toBe('2026-11-03T12:00:00.000Z');
    expect(input.work).toHaveLength(1);
    expect(input.work[0]!.faces.length / 3).toBe(11);
    // 読み戻しで同じ記録・面・印・指摘。
    const loaded = await repo.load(SCOPE, v.resultId);
    expect(loaded.ok && loaded.value.record).toEqual(v.record);
    expect(loaded.ok && loaded.value.pointed).toEqual([{ id: P1, faces: [3] }]);
  });

  it('UT-2079 保存の tooLarge・nameTaken・上書き・競合', async () => {
    // a. GLB が 1 ファイルの上限を 1 バイト超える
    {
      const glbLen = writeMeshGlb(cubeMesh(), BOX.size).length;
      const { storage, repo } = setup({ maxFileBytes: glbLen - 1 });
      const prepare = vi.spyOn(storage, 'prepare');
      const input = saveInput();
      expect(await repo.save(SCOPE, input)).toEqual({ ok: false, error: { kind: 'mesh', reason: 'tooLarge' } });
      expect(prepare).not.toHaveBeenCalled();
      expect(input.work).toHaveLength(0);
    }
    const { storage, repo } = setup();
    const first = await repo.save(SCOPE, saveInput());
    if (!first.ok || first.value.state !== 'saved') throw new Error('not saved');
    // b. 同じ名前の記録があり overwrite 偽
    {
      const prepare = vi.spyOn(storage, 'prepare');
      const input = saveInput({ name: '部屋A' });
      expect(await repo.save(SCOPE, input)).toEqual({ ok: true, value: { state: 'nameTaken' } });
      expect(prepare).not.toHaveBeenCalled();
      expect(input.work).toHaveLength(0);
      prepare.mockRestore();
    }
    // c. overwrite 真は読んだ版を添えて上書きし、記録が 1 つ
    const put = vi.spyOn(storage, 'putResult');
    const c = await repo.save(SCOPE, saveInput({ overwrite: true, deleted: [0] }));
    expect(c.ok && c.value.state === 'saved' && c.value.resultId).toBe(first.value.resultId);
    expect(put.mock.calls[0]![1]).toBe(first.value.resultId);
    expect(put.mock.calls[0]![4]).toBe(first.value.version);
    expect((await storage.listResults(SCOPE)).records).toHaveLength(1);
    // d. 上書きの間に別の書き手が版を進める → 保存の失敗で作業が変わらない
    const firstId = first.value.resultId as RecordId;
    const now = (await storage.getResult(SCOPE, firstId)).version;
    vi.spyOn(storage, 'prepare').mockImplementationOnce(async (...args) => {
      await storage.putResult(SCOPE, firstId, (await storage.getResult(SCOPE, firstId)).content.content, ['mesh.glb', 'marks.bin'], now, null);
      return (MemoryStorageProvider.prototype.prepare as (...a: typeof args) => Promise<FileWriter>).apply(storage, args);
    });
    const d = saveInput({ overwrite: true, deleted: [1] });
    expect(await repo.save(SCOPE, d)).toEqual({ ok: false, error: { kind: 'conflict' } });
    expect(d.work).toHaveLength(0);
  });

  it('UT-2080 一覧は listResults の format が sv-mesh の記録を保存した日時の新しい順に返し、読めない記録を readable 偽にする', async () => {
    const { storage, repo } = setup();
    const glb = writeMeshGlb(cubeMesh(), BOX.size);
    const marks = encodeMarks(new Uint8Array(12), new Float32Array(12), []);
    const a = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': marks }, savedRecord('A', '2026-11-01T00:00:00.000Z'));
    const b = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': marks }, savedRecord('B', '2026-11-03T00:00:00.000Z'));
    const c = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': marks }, { ...savedRecord('C', '2026-11-02T00:00:00.000Z'), version: 2 });
    const d = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': marks }, { name: 'X' });
    await storage.putPlacement(SCOPE, null, { title: 'P', description: '', position: { x: 0, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, attributes: [], held: {} }, null, null);
    const listResults = storage.listResults.bind(storage);
    const broken = '44444444-4444-4444-8444-444444444444' as RecordId;
    vi.spyOn(storage, 'listResults').mockImplementation(async (s) => {
      const l = await listResults(s);
      return { records: l.records, unreadable: [...l.unreadable, { id: broken, kind: 'corrupt' }] };
    });
    const r = await repo.list(SCOPE);
    if (!r.ok) throw new Error('list failed');
    expect(r.value.slice(0, 3)).toEqual([
      { id: b, name: 'B', faces: 12, savedAt: '2026-11-03T00:00:00.000Z', readable: true, kind: 'mesh' },
      { id: c, name: 'C', faces: 0, savedAt: '2026-11-02T00:00:00.000Z', readable: false, kind: 'mesh' },
      { id: a, name: 'A', faces: 12, savedAt: '2026-11-01T00:00:00.000Z', readable: true, kind: 'mesh' },
    ]);
    expect(r.value.slice(3).sort((x, y) => x.id.localeCompare(y.id))).toEqual(
      [
        { id: d, name: 'X', faces: 0, savedAt: '', readable: false },
        { id: broken, name: '', faces: 0, savedAt: '', readable: false },
      ].sort((x, y) => x.id.localeCompare(y.id)),
    );
    expect(r.value).toHaveLength(5);
    // 配置の記録は結果の置き場に出ず、結果は配置の一覧に出ない。
    expect((await storage.listPlacements(SCOPE)).records).toHaveLength(1);
  });

  it('UT-2081 開き直しは GLB と印を 16 MiB ずつ読んで面の数を照合し、新しい作業の置き場へ写す配列を返す', async () => {
    // a. GLB が 40 MiB を超える面の数(頂点 3・面 3,500,000)
    {
      const { storage, repo } = setup();
      const m = 3_500_000;
      const faces = new Uint32Array(3 * m);
      for (let f = 0; f < m; f++) faces.set([0, 1, 2], 3 * f);
      const big: MeshArrays = { vertices: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), colors: new Uint8Array(9), faces, marks: new Uint8Array(m).fill(1), distances: new Float32Array(m) };
      const saved = await repo.save(SCOPE, saveInput({ mesh: big }));
      if (!saved.ok || saved.value.state !== 'saved') throw new Error('not saved');
      expect(saved.value.glb.length).toBeGreaterThan(40 * 1024 * 1024);
      const read = vi.spyOn(storage, 'readFile');
      const getResult = vi.spyOn(storage, 'getResult');
      const savedId = saved.value.resultId;
      const r = await repo.load(SCOPE, savedId);
      if (!r.ok) throw new Error('load failed');
      expect(getResult).toHaveBeenCalledTimes(1);
      const glbReads = read.mock.calls.filter((c) => (c[0] as { name: string }).name === 'mesh.glb');
      expect(glbReads).toHaveLength(3);
      expect(glbReads.every((c) => c[2] <= MESH_IO_CHUNK)).toBe(true);
      expect(read.mock.calls.every((c) => c[0].area === 'result' && (c[0] as { scope: PlacementScope }).scope === SCOPE && (c[0] as { id: string }).id === savedId)).toBe(true);
      expect(r.value.mesh.faces.length / 3).toBe(m);
      expect(Buffer.from(r.value.mesh.marks).equals(Buffer.from(big.marks))).toBe(true);
      expect(Buffer.from(r.value.mesh.faces.buffer).equals(Buffer.from(big.faces.buffer))).toBe(true);
      expect(r.value.record).toEqual(saved.value.record);
    }
    const { storage, repo } = setup();
    const glb = writeMeshGlb(cubeMesh(), BOX.size);
    // b. 印のファイルの面の数が GLB と違う
    const b = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': encodeMarks(new Uint8Array(11), new Float32Array(11), []) }, savedRecord('B', '2026-11-03T00:00:00.000Z'));
    expect(await repo.load(SCOPE, b)).toEqual({ ok: false, error: { kind: 'corrupt' } });
    // c. marks.bin が無い
    const c = await putFiles(storage, { 'mesh.glb': glb }, savedRecord('C', '2026-11-03T00:00:00.000Z'));
    expect(await repo.load(SCOPE, c)).toEqual({ ok: false, error: { kind: 'corrupt' } });
    // d. 記録のデータセットが今のサイトに無くても出す(サイトを照合しない)
    const dRecord = savedRecord('D', '2026-11-03T00:00:00.000Z', { datasets: [{ id: 999, name: 'gone', version: null }], pointed: [pointedRecord(P2)] });
    const d = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': encodeMarks(new Uint8Array(12), new Float32Array(12), [[5, 6]]) }, dRecord);
    const dr = await repo.load(SCOPE, d);
    expect(dr.ok && dr.value.pointed).toEqual([{ id: P2, faces: [5, 6] }]);
    expect(dr.ok && dr.value.record.datasets).toEqual([{ id: 999, name: 'gone', version: null }]);
    // 形の合わない記録・ID は読まない。
    const e = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': encodeMarks(new Uint8Array(12), new Float32Array(12), []) }, { ...savedRecord('E', '2026-11-03T00:00:00.000Z'), version: 2 });
    expect(await repo.load(SCOPE, e)).toEqual({ ok: false, error: { kind: 'corrupt' } });
    expect(await repo.load(SCOPE, 'not-an-id')).toEqual({ ok: false, error: { kind: 'invalidArgument' } });
  }, 60_000);

  it('UT-2082 削除は読んだ版を添えて removeResult し、ファイルが残れば filesLeft を返す', async () => {
    const { inner, storage, repo } = setup();
    const remove = vi.spyOn(storage, 'removeResult');
    const a = await repo.save(SCOPE, saveInput({ name: 'A' }));
    if (!a.ok || a.value.state !== 'saved') throw new Error('not saved');
    expect(await repo.remove(SCOPE, a.value.resultId)).toEqual({ ok: true, value: { filesLeft: false } });
    expect(remove.mock.calls[0]![2]).toBe(a.value.version);
    expect((await repo.list(SCOPE)).ok && ((await repo.list(SCOPE)) as { value: unknown[] }).value).toEqual([]);
    // b. mesh.glb の削除に失敗する差し込み
    const b = await repo.save(SCOPE, saveInput({ name: 'B' }));
    if (!b.ok || b.value.state !== 'saved') throw new Error('not saved');
    inner.failInternal('removeArea', 'storageUnavailable', 1);
    expect(await repo.remove(SCOPE, b.value.resultId)).toEqual({ ok: true, value: { filesLeft: true } });
    expect((await storage.listResults(SCOPE)).records).toHaveLength(0);
    expect(await repo.remove(SCOPE, b.value.resultId)).toEqual({ ok: false, error: { kind: 'notFound' } });
  });

  it('UT-2083 記録はトークン・署名付き URL・ファイルの URL・パス・推論の部品の鍵を持たず、自分の書き込みの変更の知らせを送らない', async () => {
    const marks = ['TOKEN_MARK_7f3a', 'https://signed.example/x?X-Amz-Signature=SIG_MARK', '/home/userdata/USERDATA_MARK', 'KEY_MARK_91c2'];
    const { storage, repo } = setup();
    const changes: unknown[] = [];
    storage.watch(SCOPE, (c) => changes.push(c));
    storage.watch('library', (c) => changes.push(c));
    const workPath = `${marks[2]}/mesh-work/x/mesh.svf`;
    let wrote = '';
    const input = saveInput({ writeWork: async () => void (wrote = workPath) });
    const saved = await repo.save(SCOPE, input);
    if (!saved.ok || saved.value.state !== 'saved') throw new Error('not saved');
    await repo.save(SCOPE, saveInput({ overwrite: true, deleted: [2] }));
    const entry = await storage.getResult(SCOPE, saved.value.resultId as RecordId);
    const text = JSON.stringify(entry.content) + new TextDecoder('latin1').decode(saved.value.marks);
    for (const m of marks) expect(text).not.toContain(m);
    expect(Object.keys(entry.content.content as object).sort()).toEqual(['box', 'conditions', 'datasets', 'files', 'format', 'inference', 'name', 'panoramas', 'pointed', 'ranAt', 'savedAt', 'stats', 'version']);
    expect(wrote).toBe(workPath);
    await repo.remove(SCOPE, saved.value.resultId);
    expect(changes).toEqual([]);
  });

  it('UT-W1126 mesh-repository の保存の段ごとの失敗の分岐', async () => {
    // a. mesh.glb の書き込みが失敗 b. marks.bin の書き込みが失敗
    for (const target of ['mesh.glb', 'marks.bin']) {
      const { inner, repo } = setup({
        wrap: (s) => {
          const prepare = s.prepare.bind(s);
          s.prepare = async (op, area, role, name, total) => {
            const w = await prepare(op, area, role, name, total);
            return name === target ? { write: async () => Promise.reject(new StorageError('noSpace')), finish: () => w.finish(), abort: () => w.abort() } : w;
          };
          return s;
        },
      });
      const input = saveInput({ deleted: [1] });
      expect(await repo.save(SCOPE, input)).toEqual({ ok: false, error: { kind: 'noSpace' } });
      expect(input.work).toHaveLength(0);
      expect((await inner.listResults(SCOPE)).records).toHaveLength(0);
    }
    // c. putResult が失敗 → 準備は保存先の回収の対象のまま(操作は prepared)
    const inner = new MemoryStorageProvider({ guarantee: 'A' });
    const faulty = new FaultyStorage(inner);
    const repo = new MeshRepository(faulty, { uuid: () => OP });
    faulty.setRule({ op: 'putResult', kind: 'storageUnavailable', times: 1 });
    const input = saveInput({ deleted: [1] });
    expect(await repo.save(SCOPE, input)).toEqual({ ok: false, error: { kind: 'storageUnavailable' } });
    expect(input.work).toHaveLength(0);
    expect(await inner.queryOperation(OP)).toEqual({ state: 'prepared' });
  });

  it('UT-2503 mesh-repository の一覧は format が sv-mesh-tiled の記録も種類とタイルの数を持つ行にし、mesh:delete は両方の種類を消せる', async () => {
    const { storage, repo } = setup();
    const glb = writeMeshGlb(cubeMesh(), BOX.size);
    const marks = encodeMarks(new Uint8Array(12), new Float32Array(12), []);
    const single = await putFiles(storage, { 'mesh.glb': glb, 'marks.bin': marks }, savedRecord('A', '2026-11-01T00:00:00.000Z'));
    // 4 タイルの目録(A1・B1 が済み、A2・B2 は飛ばした)。
    const tiled = buildWork({ A1: {}, B1: {} }, new MemoryWorkFiles()).manifest;
    const { work: _w, ...content } = { ...tiled, tiles: tiled.tiles.map(({ src: _s, ...t }) => t), name: 'T', savedAt: '2026-11-02T00:00:00.000Z' };
    const op = crypto.randomUUID();
    const tiledId = (await storage.putResult(SCOPE, null, content, [], null, op)).id;
    const unknown = (await storage.putResult(SCOPE, null, { format: 'other', name: 'U' }, [], null, crypto.randomUUID())).id;
    const r = await repo.list(SCOPE);
    if (!r.ok) throw new Error('list failed');
    const faces = tiled.tiles.reduce((s, t) => s + (t.levels?.[0].faces ?? 0), 0);
    expect(r.value).toEqual([
      { id: tiledId, name: 'T', faces, savedAt: '2026-11-02T00:00:00.000Z', readable: true, kind: 'meshTiled', tiles: 4 },
      { id: single, name: 'A', faces: 12, savedAt: '2026-11-01T00:00:00.000Z', readable: true, kind: 'mesh' },
      { id: unknown, name: 'U', faces: 0, savedAt: '', readable: false },
    ]);
    // 形の合わない sv-mesh-tiled は種類を持つ読めない行。
    const broken = (await storage.putResult(SCOPE, null, { format: 'sv-mesh-tiled', name: 'X' }, [], null, crypto.randomUUID())).id;
    const r2 = await repo.list(SCOPE);
    expect(r2.ok && r2.value.find((x) => x.id === broken)).toEqual({ id: broken, name: 'X', faces: 0, savedAt: '', readable: false, kind: 'meshTiled' });
    // mesh:delete は両方の種類を removeResult で消す。
    const remove = vi.spyOn(storage, 'removeResult');
    expect(await repo.remove(SCOPE, tiledId)).toEqual({ ok: true, value: { filesLeft: false } });
    expect(await repo.remove(SCOPE, single)).toEqual({ ok: true, value: { filesLeft: false } });
    expect(remove.mock.calls.map((c) => c[1])).toEqual([tiledId, single]);
    const after = await repo.list(SCOPE);
    expect(after.ok && after.value.some((x) => x.kind === 'meshTiled' && x.readable)).toBe(false);
  });
});
